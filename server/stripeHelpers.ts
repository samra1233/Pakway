export interface FirestoreOrderSnapshot {
  id: string;
  buyerUid: string;
  assignedRiderUid: string;
  status: string;
  lockedPriceUSD: number;
  title: string;
  stripePaymentStatus?: string;
}

const DEPOSIT_DUE_STATUSES = new Set([
  'Deal Locked - Awaiting Bank Deposit',
  'Deal Done - Awaiting Payment',
  'Payment Rejected by Admin',
]);

export function readFirestoreTypedValue(val: unknown): unknown {
  if (!val || typeof val !== 'object') return undefined;
  const v = val as Record<string, unknown>;
  if ('stringValue' in v) return String(v.stringValue ?? '');
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('nullValue' in v) return null;
  if ('mapValue' in v) {
    const fields = (v.mapValue as { fields?: Record<string, unknown> })?.fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, fv] of Object.entries(fields)) {
      out[k] = readFirestoreTypedValue(fv);
    }
    return out;
  }
  if ('arrayValue' in v) {
    const values = (v.arrayValue as { values?: unknown[] })?.values || [];
    return values.map(readFirestoreTypedValue);
  }
  return undefined;
}

export function parseFirestoreOrderDocument(
  orderId: string,
  docJson: { fields?: Record<string, unknown> } | null | undefined
): FirestoreOrderSnapshot | null {
  const fields = docJson?.fields;
  if (!fields) return null;

  return {
    id: String(readFirestoreTypedValue(fields.id) || orderId),
    buyerUid: String(readFirestoreTypedValue(fields.buyerUid) || ''),
    assignedRiderUid: String(readFirestoreTypedValue(fields.assignedRiderUid) || ''),
    status: String(readFirestoreTypedValue(fields.status) || ''),
    lockedPriceUSD: Number(readFirestoreTypedValue(fields.lockedPriceUSD) || 0),
    title: String(readFirestoreTypedValue(fields.title) || `Order #${orderId}`),
    ...(fields.stripePaymentStatus ? { stripePaymentStatus: String(readFirestoreTypedValue(fields.stripePaymentStatus)) } : {}),
  };
}

export function computeExpectedStripeCents(order: FirestoreOrderSnapshot, callerUid: string): number {
  if (!order.buyerUid || order.buyerUid !== callerUid) {
    throw new Error('This order does not belong to your signed-in account.');
  }
  if (!order.assignedRiderUid) {
    throw new Error('No verified Rider is currently assigned to this order.');
  }
  if (order.stripePaymentStatus === 'succeeded') {
    throw new Error('Your card payment was received. Admin must review the existing receipt.');
  }
  if (!DEPOSIT_DUE_STATUSES.has(order.status)) {
    throw new Error(`Order is not awaiting payment (current status: ${order.status}).`);
  }
  if (!Number.isFinite(order.lockedPriceUSD) || order.lockedPriceUSD <= 0) {
    throw new Error('Locked order total must be greater than $0.00 USD before paying.');
  }
  return Math.round(order.lockedPriceUSD * 100);
}

export function validateStripePaymentIntentConfirmation(params: {
  paymentIntent: {
    id: string;
    status: string;
    amount_received?: number;
    amount?: number;
    currency?: string;
    metadata?: Record<string, string>;
  };
  orderId: string;
  buyerUid: string;
  expectedCents: number;
}): void {
  const { paymentIntent, orderId, buyerUid, expectedCents } = params;
  if (paymentIntent.status !== 'succeeded') {
    throw new Error(`Stripe payment is not completed yet (status: ${paymentIntent.status}).`);
  }
  if (paymentIntent.metadata?.orderId !== orderId) {
    throw new Error('Stripe PaymentIntent order reference mismatch.');
  }
  if (paymentIntent.metadata?.buyerUid !== buyerUid) {
    throw new Error('Stripe PaymentIntent buyer mismatch.');
  }
  if ((paymentIntent.currency || '').toLowerCase() !== 'usd') {
    throw new Error('Unexpected Stripe currency; expected USD.');
  }
  const paidCents = paymentIntent.amount_received;
  if (!Number.isSafeInteger(expectedCents) || expectedCents <= 0 || paidCents !== expectedCents) {
    throw new Error('Paid Stripe amount does not match the locked order total.');
  }
}
