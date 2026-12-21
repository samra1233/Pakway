import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeExpectedStripeCents,
  parseFirestoreOrderDocument,
  validateStripePaymentIntentConfirmation,
} from './stripeHelpers.ts';

test('parseFirestoreOrderDocument extracts typed order fields safely', () => {
  const parsed = parseFirestoreOrderDocument('ORD-101', {
    fields: {
      id: { stringValue: 'ORD-101' },
      buyerUid: { stringValue: 'buyer-1' },
      assignedRiderUid: { stringValue: 'rider-1' },
      status: { stringValue: 'Deal Locked - Awaiting Bank Deposit' },
      lockedPriceUSD: { doubleValue: 68.25 },
      title: { stringValue: '3pc Lawn Suit' },
    },
  });

  assert.deepEqual(parsed, {
    id: 'ORD-101',
    buyerUid: 'buyer-1',
    assignedRiderUid: 'rider-1',
    status: 'Deal Locked - Awaiting Bank Deposit',
    lockedPriceUSD: 68.25,
    title: '3pc Lawn Suit',
  });
});

test('computeExpectedStripeCents enforces ownership, status, rider and converts USD to cents', () => {
  const cents = computeExpectedStripeCents(
    {
      id: 'ORD-101',
      buyerUid: 'buyer-1',
      assignedRiderUid: 'rider-1',
      status: 'Deal Locked - Awaiting Bank Deposit',
      lockedPriceUSD: 68.25,
      title: 'Suit',
    },
    'buyer-1'
  );
  assert.equal(cents, 6825);

  assert.throws(
    () =>
      computeExpectedStripeCents(
        {
          id: 'ORD-101',
          buyerUid: 'buyer-1',
          assignedRiderUid: 'rider-1',
          status: 'Deal Locked - Awaiting Bank Deposit',
          lockedPriceUSD: 68.25,
          title: 'Suit',
        },
        'other-buyer'
      ),
    /does not belong/
  );

  assert.throws(
    () =>
      computeExpectedStripeCents(
        {
          id: 'ORD-101',
          buyerUid: 'buyer-1',
          assignedRiderUid: 'rider-1',
          status: 'Pending Admin Review',
          lockedPriceUSD: 68.25,
          title: 'Suit',
        },
        'buyer-1'
      ),
    /not awaiting payment/
  );
});

test('validateStripePaymentIntentConfirmation rejects mismatched order, buyer, currency, or partial payment', () => {
  assert.doesNotThrow(() =>
    validateStripePaymentIntentConfirmation({
      paymentIntent: {
        id: 'pi_123',
        status: 'succeeded',
        amount_received: 6825,
        currency: 'usd',
        metadata: { orderId: 'ORD-101', buyerUid: 'buyer-1' },
      },
      orderId: 'ORD-101',
      buyerUid: 'buyer-1',
      expectedCents: 6825,
    })
  );

  assert.throws(
    () =>
      validateStripePaymentIntentConfirmation({
        paymentIntent: {
          id: 'pi_123',
          status: 'requires_payment_method',
          amount_received: 0,
          currency: 'usd',
          metadata: { orderId: 'ORD-101', buyerUid: 'buyer-1' },
        },
        orderId: 'ORD-101',
        buyerUid: 'buyer-1',
        expectedCents: 6825,
      }),
    /not completed yet/
  );

  assert.throws(
    () =>
      validateStripePaymentIntentConfirmation({
        paymentIntent: {
          id: 'pi_123',
          status: 'succeeded',
          amount_received: 5000,
          currency: 'usd',
          metadata: { orderId: 'ORD-101', buyerUid: 'buyer-1' },
        },
        orderId: 'ORD-101',
        buyerUid: 'buyer-1',
        expectedCents: 6825,
      }),
    /does not match the locked order total/
  );
});
