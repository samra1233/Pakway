import { getApps, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import type Stripe from 'stripe';
import { computeExpectedStripeCents, validateStripePaymentIntentConfirmation, type FirestoreOrderSnapshot } from './stripeHelpers.ts';

export function paymentStore(projectId: string, databaseId = '(default)') {
  const name = 'pakway-payments-' + projectId;
  const app = getApps().find(a => a.name === name) ?? initializeApp({ projectId }, name);
  return getFirestore(app, databaseId);
}

// This receipt is derived only from a succeeded provider intent retrieved by the server.
function receiptImage(pi: Stripe.PaymentIntent, title: string, paidAt: string) {
  const charge = typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
  const details = charge?.payment_method_details?.card;
  const esc = (text: string) => text.replace(/[&<>"']/g, char => '&#' + char.charCodeAt(0) + ';');
  const rows = [
    ['Order Reference', '#' + pi.metadata.orderId + ' · ' + title.slice(0,38)],
    ['Payment Method', (details?.brand ?? 'Card').toUpperCase() + ' •••• ' + (details?.last4 ?? '****')],
    ['Stripe Intent ID', pi.id], ['Escrow Timestamp', paidAt], ['Verification', 'Confirmed server-side via Stripe API'],
  ];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="440" font-family="sans-serif"><rect width="760" height="440" fill="white"/><rect width="760" height="118" fill="#0f172a"/><text x="36" y="44" fill="#34d399" font-weight="bold">PAKWAY ESCROW · STRIPE VERIFIED RECEIPT</text><text x="36" y="86" fill="white" font-size="28" font-weight="bold">${(pi.amount_received / 100).toFixed(2)} USD Paid</text><text x="540" y="82" fill="#10b981">STATUS: SUCCEEDED</text>${rows.map(([k,v],i) => `<text x="36" y="${170+50*i}" fill="#64748b">${k}</text><text x="240" y="${170+50*i}" font-family="monospace" fill="#0f172a">${esc(v)}</text><path d="M36 ${186+50*i}h688" stroke="#e2e8f0"/>`).join('')}</svg>`;
  return { name: 'Stripe_Receipt_' + pi.id + '.svg', type: 'image/svg+xml', size: Buffer.byteLength(svg), dataUrl: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'), uploadedAt: paidAt };
}

export async function settleCardPayment(store: ReturnType<typeof paymentStore>, pi: Stripe.PaymentIntent, uid?: string) {
  const { orderId, buyerUid } = pi.metadata;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(orderId || '') || (uid && uid !== buyerUid)) throw new Error('Payment owner or order mismatch.');
  const orderRef = store.collection('orders').doc(orderId);
  const paidAt = new Date(((typeof pi.latest_charge === 'object' && pi.latest_charge?.created) || pi.created) * 1000).toISOString();
  const charge = typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
  const card = charge?.payment_method_details?.card;
  const meta = { paymentIntentId: pi.id, paymentStatus: pi.status, amountReceivedUSD: pi.amount_received/100,
    cardBrand: card?.brand?.toUpperCase() ?? 'CARD', cardLast4: card?.last4 ?? '****', paidAt };
  await store.runTransaction(async tx => {
    const order = (await tx.get(orderRef)).data();
    if (!order || order.buyerUid !== buyerUid || !order.assignedRiderUid || order.assignedRiderUid !== pi.metadata.assignedRiderUid) throw new Error('Payment order or rider changed.');
    validateStripePaymentIntentConfirmation({ paymentIntent: pi, orderId, buyerUid, expectedCents: Math.round(order.lockedPriceUSD * 100) });
    if (order.stripePaymentIntentId === pi.id && order.stripePaymentStatus === 'succeeded') return;
    computeExpectedStripeCents(order as FirestoreOrderSnapshot, buyerUid);
    tx.update(orderRef, { status: 'Payment SS Uploaded - Pending Admin Verification', paymentMethod: 'stripe',
      paymentSuccess: false, stripePaymentIntentId: pi.id, stripePaymentStatus: pi.status, stripeCardBrand: meta.cardBrand,
      stripeCardLast4: meta.cardLast4, ...(charge?.receipt_url ? {stripeReceiptUrl:charge.receipt_url}:{}),
      paymentScreenshot: receiptImage(pi,String(order.title),paidAt), bankRefNumber: 'Stripe ' + pi.id, serverUpdatedAt: FieldValue.serverTimestamp() });
  });
  return meta;
}
