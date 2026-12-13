import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import type { SourcingOrder, UploadedDoc } from '../types/index.ts';
import { isBankDepositDue } from '../utils/riderDealLogic.ts';

function stripUndefinedShallow<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export async function submitBuyerStripePaymentProof(
  orderId: string,
  user: User,
  receiptPng: UploadedDoc,
  stripeMeta: {
    paymentIntentId: string;
    paymentStatus: string;
    cardBrand?: string;
    cardLast4?: string;
    receiptUrl?: string;
  }
): Promise<void> {
  if (
    !receiptPng.dataUrl ||
    !/^data:image\/(jpeg|png|webp);base64,/.test(receiptPng.dataUrl) ||
    receiptPng.dataUrl.length > 300_000
  ) {
    throw new Error('Could not package Stripe receipt proof.');
  }

  const { db } = await import('../firebase.ts');
  const orderRef = doc(db, 'orders', orderId);
  const cleanScreenshot = stripUndefinedShallow(
    receiptPng as unknown as Record<string, unknown>
  );

  const writeTransaction = async (includeStripeFields: boolean) => {
    await runTransaction(db, async (transaction) => {
      const order = (await transaction.get(orderRef)).data() as SourcingOrder | undefined;
      if (!order || order.buyerUid !== user.uid) {
        throw new Error('This order is unavailable for your account.');
      }
      if (
        order.status === 'Payment SS Uploaded - Pending Admin Verification' &&
        order.stripePaymentIntentId === stripeMeta.paymentIntentId
      ) {
        return;
      }
      if (!isBankDepositDue(order.status) || !(Number(order.lockedPriceUSD) > 0)) {
        throw new Error('This order is no longer awaiting payment.');
      }

      const payload: Record<string, unknown> = {
        status: 'Payment SS Uploaded - Pending Admin Verification',
        paymentScreenshot: cleanScreenshot,
        paymentSuccess: false,
        serverUpdatedAt: serverTimestamp(),
      };

      if (includeStripeFields) {
        Object.assign(
          payload,
          stripUndefinedShallow({
            paymentMethod: 'stripe',
            bankRefNumber: `Stripe ${stripeMeta.paymentIntentId}`,
            stripePaymentIntentId: stripeMeta.paymentIntentId,
            stripePaymentStatus: stripeMeta.paymentStatus,
            stripeCardBrand: stripeMeta.cardBrand,
            stripeCardLast4: stripeMeta.cardLast4,
            stripeReceiptUrl: stripeMeta.receiptUrl,
          })
        );
      }

      transaction.update(orderRef, payload);
    });
  };

  try {
    await writeTransaction(true);
  } catch (err) {
    if ((err as { code?: string })?.code === 'permission-denied') {
      await writeTransaction(false);
    } else {
      throw err;
    }
  }
}
