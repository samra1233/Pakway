import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { auth, db } from '../firebase.ts';
import type { SourcingOrder, UploadedDoc } from '../types/index.ts';

export async function updateRiderPurchase(order: SourcingOrder, user: User, next: 'Vendor Receipt Uploaded' | 'Purchased - Awaiting PakWay House Handover' | 'Submitted to PakWay House', receipt?: UploadedDoc) {
  const ref = doc(db, 'orders', order.id);
  await runTransaction(db, async tx => {
    const current = (await tx.get(ref)).data() as SourcingOrder | undefined;
    if (!current || current.assignedRiderUid !== user.uid) throw new Error('Open your assigned order to continue.');
    if (current.status === next) return;
    const expected = next === 'Vendor Receipt Uploaded'
      ? ['Payment Verified - Proceed with Purchase & Dispatch', 'Payment Verified - Ready to Purchase & Ship']
      : next === 'Purchased - Awaiting PakWay House Handover'
        ? ['Vendor Receipt Uploaded', 'Vendor Details Sent to Admin', 'Product Funds Confirmed']
        : next === 'Submitted to PakWay House' ? ['Purchased - Awaiting PakWay House Handover'] : [];
    if (current.status !== order.status || !expected.includes(current.status)) throw new Error('The order changed. Check its current step and try again.');
    if (next === 'Vendor Receipt Uploaded' && !receipt?.dataUrl) {
      throw new Error('Attach the vendor price receipt before submitting this step.');
    }
    tx.update(ref, { status: next, serverUpdatedAt: serverTimestamp(),
      ...(next === 'Vendor Receipt Uploaded' && receipt ? { vendorReceipt: receipt } : {}),
      ...(next === 'Purchased - Awaiting PakWay House Handover' ? { purchasedAt: serverTimestamp() } : {}),
      ...(next === 'Submitted to PakWay House' ? { pakwaySubmittedAt: serverTimestamp() } : {}),
    });
  });
}

export async function confirmVendorTransfer(shown: SourcingOrder) {
  const admin = auth.currentUser;
  if (!admin) throw new Error('Sign in as Admin to record the vendor transfer.');
  const ref = doc(db, 'orders', shown.id);
  await runTransaction(db, async tx => {
    const order = (await tx.get(ref)).data() as SourcingOrder | undefined;
    if (order?.status === 'Product Funds Confirmed') return;
    if (order?.status !== 'Vendor Details Sent to Admin' && order?.status !== 'Vendor Receipt Uploaded') {
      throw new Error('Wait for the rider to send the vendor details and proof.');
    }
    if (order.productAmountUSD !== shown.productAmountUSD || order.assignedRiderUid !== shown.assignedRiderUid) {
      throw new Error('The order details changed. Reopen it before confirming the transfer.');
    }
    tx.update(ref, { status: 'Product Funds Confirmed', vendorPaidBy: admin.uid,
      vendorPaidAt: serverTimestamp(), serverUpdatedAt: serverTimestamp() });
  });
}

export async function confirmParcelReceived(orderId: string, buyer: User) {
  const ref = doc(db, 'orders', orderId);
  await runTransaction(db, async tx => {
    const order = (await tx.get(ref)).data() as SourcingOrder | undefined;
    if (!order || order.buyerUid !== buyer.uid) throw new Error('This order is unavailable.');
    if (order.status === 'Delivered') return;
    if (!['Submitted to PakWay House', 'Purchased & In Transit via GENX'].includes(order.status)) throw new Error('Wait until the parcel has been handed over.');
    tx.update(ref, { status: 'Delivered', serverUpdatedAt: serverTimestamp() });
  });
}
