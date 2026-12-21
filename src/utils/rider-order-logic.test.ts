/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { test } from 'node:test';
import assert from 'node:assert';
import {
  calculateOrderQuote,
  validateRiderQuote,
  validateGenxDispatch,
  calculateDynamicRiderOffer,
  filterOrdersByRiderCity,
  doesOrderMatchRiderCity,
  isOrderEligibleForRiderMarketplace,
  isActiveAssignedOrderForRider,
} from './rider-order-logic.ts';

test('calculateOrderQuote sums item, shipping, and shopper fee with USD and GBP conversions', () => {
  const result = calculateOrderQuote({
    itemCostPKR: 34500,
    shippingCostPKR: 14500,
    shopperFeePKR: 5000,
  });

  assert.strictEqual(result.totalPKR, 54000);
  assert.strictEqual(result.totalApproxUSD, Math.round(54000 / 278));
  assert.strictEqual(result.totalApproxGBP, Math.round(54000 / 358));
});

test('calculateOrderQuote handles zero or negative values safely', () => {
  const result = calculateOrderQuote({
    itemCostPKR: -50,
    shippingCostPKR: 0,
    shopperFeePKR: 1000,
  });

  assert.strictEqual(result.totalPKR, 1000);
});

test('validateRiderQuote flags missing item cost, shipping, minimum fee, and note length', () => {
  const invalid = validateRiderQuote({
    itemCostPKR: 0,
    shippingCostPKR: 0,
    shopperFeePKR: 500,
    note: 'Hi',
  });

  assert.strictEqual(invalid.isValid, false);
  assert.ok(invalid.errors.itemCostPKR);
  assert.ok(invalid.errors.shippingCostPKR);
  assert.ok(invalid.errors.shopperFeePKR);
  assert.ok(invalid.errors.note);

  const valid = validateRiderQuote({
    itemCostPKR: 12000,
    shippingCostPKR: 6500,
    shopperFeePKR: 2500,
    note: 'Visited Liberty Market shop #4. Verified genuine leather and in-stock.',
  });

  assert.strictEqual(valid.isValid, true);
  assert.strictEqual(Object.keys(valid.errors).length, 0);
});

test('validateGenxDispatch checks valid GENX AWB format and receipt presence', () => {
  const missing = validateGenxDispatch({
    trackingNumber: '',
  });

  assert.strictEqual(missing.isValid, false);
  assert.ok(missing.errors.trackingNumber);
  assert.ok(missing.errors.receipt);

  const valid = validateGenxDispatch({
    trackingNumber: 'GX-98421-PK',
    receiptName: 'mariab_store_invoice.jpg',
  });

  assert.strictEqual(valid.isValid, true);
  assert.strictEqual(Object.keys(valid.errors).length, 0);
});

test('calculateDynamicRiderOffer computes $50 product + $15 rider fee = $65 subtotal + $3.25 (5%) = $68.25 total', () => {
  const breakdown = calculateDynamicRiderOffer(50, 15);
  assert.strictEqual(breakdown.productPriceUSD, 50);
  assert.strictEqual(breakdown.fixedRiderFeeUSD, 15);
  assert.strictEqual(breakdown.subtotalUSD, 65);
  assert.strictEqual(breakdown.pakwayPlatformFeeUSD, 3.25);
  assert.strictEqual(breakdown.totalBuyerPayableUSD, 68.25);
});

test('filterOrdersByRiderCity strictly returns only orders belonging to the rider city', () => {
  const sampleOrders = [
    { id: '1', targetMarket: 'Liberty Market, Lahore' },
    { id: '2', targetMarket: 'Anarkali Bazaar, Lahore' },
    { id: '3', targetMarket: 'Sialkot Sports Hub, Sialkot' },
    { id: '4', targetMarket: 'Tariq Road, Karachi' },
  ];

  const lahoreOnly = filterOrdersByRiderCity(sampleOrders, 'Lahore Hub');
  assert.strictEqual(lahoreOnly.length, 2);
  assert.deepStrictEqual(
    lahoreOnly.map((o) => o.id),
    ['1', '2']
  );

  const sialkotOnly = filterOrdersByRiderCity(sampleOrders, 'Sialkot');
  assert.strictEqual(sialkotOnly.length, 1);
  assert.strictEqual(sialkotOnly[0].id, '3');

  assert.strictEqual(
    doesOrderMatchRiderCity('Sialkot Sports Hub', 'Lahore Hub'),
    false
  );
});

test('rider marketplace visibility excludes unverified or rejected requests until Admin approves', () => {
  assert.strictEqual(
    isOrderEligibleForRiderMarketplace(
      { status: 'Pending Admin Review', marketplaceOpen: false },
      'rider-1'
    ),
    false
  );
  assert.strictEqual(
    isOrderEligibleForRiderMarketplace(
      { status: 'Pending Admin Review', marketplaceOpen: true },
      'rider-1'
    ),
    false
  );
  assert.strictEqual(
    isOrderEligibleForRiderMarketplace(
      { status: 'Rejected by Admin', marketplaceOpen: true },
      'rider-1'
    ),
    false
  );
  assert.strictEqual(
    isOrderEligibleForRiderMarketplace(
      {
        status: 'Approved - Live in Rider Marketplace',
        marketplaceOpen: true,
        declinedRiderIds: ['rider-1'],
      },
      'rider-1'
    ),
    false
  );
  assert.strictEqual(
    isOrderEligibleForRiderMarketplace(
      {
        status: 'Approved - Live in Rider Marketplace',
        marketplaceOpen: true,
      },
      'rider-1'
    ),
    true
  );

  assert.strictEqual(
    isActiveAssignedOrderForRider(
      { status: 'Pending Admin Review', assignedRiderUid: 'rider-1' },
      'rider-1'
    ),
    false
  );
  assert.strictEqual(
    isActiveAssignedOrderForRider(
      { status: 'Submitted to PakWay House', assignedRiderUid: 'rider-1' },
      'rider-1'
    ),
    false
  );
  assert.strictEqual(
    isActiveAssignedOrderForRider(
      { status: 'Payment Verified - Proceed with Purchase & Dispatch', assignedRiderUid: 'rider-1' },
      'rider-1'
    ),
    true
  );
});


