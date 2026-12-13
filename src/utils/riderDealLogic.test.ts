import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateRiderSelectionAccess,
  lockRiderForOrderChat,
  calculateCustomerDealBreakdown,
  releaseRiderOnDealNotMade,
  getRiderFixedProductPriceFields,
  reportRiderPriceScamToAdmin,
  resolvePriceScamIssueByAdmin,
  resolveAutomaticRiderFeeTier,
  resolveOrderAutomaticRiderTier,
  isRiderProductPriceLocked,
  hasCustomerPaidForOrder,
  isOrderPaymentVerifiedByAdmin,
} from './riderDealLogic.ts';
import type { VerifiedRiderChoice } from './riderDealLogic.ts';
import type { SourcingOrder, RiderServiceFeeConfig } from '../types/index.ts';

const feeConfig: RiderServiceFeeConfig = {
  regularPerOrderFeeUSD: 15,
  extraFullDayFeeUSD: 35,
  updatedAt: 'Fixed by Admin',
};

const rider1: VerifiedRiderChoice = {
  id: 'rider-1',
  name: 'Tariq Mehmood',
  city: 'Lahore Hub (Liberty & Gulberg)',
  specialty: 'Designer Lawn, Bridal & Custom Tailoring',
  rating: 4.9,
  completedOrders: 128,
  badge: 'Online · Liberty Market, Lahore',
};

const rider2: VerifiedRiderChoice = {
  id: 'rider-2',
  name: 'Usman Ali',
  city: 'Lahore Hub (Anarkali & Old City)',
  specialty: 'Velvet Shawls, Jewelry & Traditional Wear',
  rating: 4.9,
  completedOrders: 94,
  badge: 'Online · Anarkali Bazaar, Lahore',
};

const baseOrder: SourcingOrder = {
  id: 'PW-5767',
  title: 'Bridal Dress (Dress)',
  description: 'Bridal dress from Liberty Market',
  targetMarket: 'Lahore',
  quantity: 1,
  destinationAddress: 'London, UK',
  status: 'Approved - Live in Rider Marketplace',
  createdAt: 'Just now',
};

test('locks order to selected rider and blocks switching to another rider during active chat', () => {
  const { updatedOrder, blockedByActiveRider } = lockRiderForOrderChat(
    baseOrder,
    rider1,
    feeConfig
  );
  assert.equal(blockedByActiveRider, undefined);
  assert.equal(updatedOrder.assignedRiderId, 'rider-1');
  assert.equal(updatedOrder.assignedRiderName, 'Tariq Mehmood');
  assert.equal(updatedOrder.status, 'In Chat & Price Negotiation');

  // Check access for Rider 1 (allowed, active) vs Rider 2 (locked)
  const accessRider1 = evaluateRiderSelectionAccess(updatedOrder, rider1);
  assert.equal(accessRider1.canOpenChat, true);
  assert.equal(accessRider1.isCurrentActiveRider, true);
  assert.equal(accessRider1.isLockedByAnotherRider, false);

  const accessRider2 = evaluateRiderSelectionAccess(updatedOrder, rider2);
  assert.equal(accessRider2.canOpenChat, false);
  assert.equal(accessRider2.isCurrentActiveRider, false);
  assert.equal(accessRider2.isLockedByAnotherRider, true);
  assert.equal(accessRider2.activeRiderName, 'Tariq Mehmood');

  // Attempting to lock Rider 2 while Rider 1 is active is blocked
  const attemptRider2 = lockRiderForOrderChat(updatedOrder, rider2, feeConfig);
  assert.equal(attemptRider2.blockedByActiveRider, 'Tariq Mehmood');
  assert.equal(attemptRider2.updatedOrder.assignedRiderId, 'rider-1');
});

test('releases active rider when Deal Not Made is clicked and unlocks selecting another rider', () => {
  const { updatedOrder } = lockRiderForOrderChat(baseOrder, rider1, feeConfig);
  const releasedOrder = releaseRiderOnDealNotMade({ ...updatedOrder, assignedRiderUid: 'rider-1' });
  assert.equal(releasedOrder.assignedRiderUid, undefined);

  assert.equal(releasedOrder.status, 'Approved - Live in Rider Marketplace');
  assert.equal(releasedOrder.assignedRiderId, undefined);
  assert.equal(releasedOrder.assignedRiderName, undefined);
  assert.deepEqual(releasedOrder.declinedRiderIds, ['rider-1']);
  assert.deepEqual(releasedOrder.declinedRiderNames, ['Tariq Mehmood']);

  // Now Rider 2 can be selected freely
  const accessRider2AfterRelease = evaluateRiderSelectionAccess(
    releasedOrder,
    rider2
  );
  assert.equal(accessRider2AfterRelease.canOpenChat, true);
  assert.equal(accessRider2AfterRelease.isLockedByAnotherRider, false);

  // Rider 1 is marked as previously declined (Deal Not Made)
  const accessRider1AfterRelease = evaluateRiderSelectionAccess(
    releasedOrder,
    rider1
  );
  assert.equal(accessRider1AfterRelease.wasPreviouslyDeclined, true);
});

test('calculates customer deal breakdown with Admin-fixed Rider Fee and 5% PakWay fee', () => {
  const regularBreakdown = calculateCustomerDealBreakdown(
    80,
    'regular-per-order',
    feeConfig
  );
  assert.equal(regularBreakdown.productPriceUSD, 80);
  assert.equal(regularBreakdown.riderFeeUSD, 15);
  assert.equal(regularBreakdown.subtotalUSD, 95);
  assert.equal(regularBreakdown.pakwayFeeUSD, 4.75);
  assert.equal(regularBreakdown.grandTotalUSD, 99.75);

  const fullDayBreakdown = calculateCustomerDealBreakdown(
    80,
    'extra-full-day',
    feeConfig
  );
  assert.equal(fullDayBreakdown.riderFeeUSD, 35);
  assert.equal(fullDayBreakdown.subtotalUSD, 115);
  assert.equal(fullDayBreakdown.pakwayFeeUSD, 5.75);
  assert.equal(fullDayBreakdown.grandTotalUSD, 120.75);
});

test('automatically assigns Regular Rider Tier for 1 product and Extra Rider Tier for 2+ products in Request Source', () => {
  const singleProductTier = resolveAutomaticRiderFeeTier(1, feeConfig);
  assert.equal(singleProductTier.tier, 'regular-per-order');
  assert.equal(singleProductTier.riderFeeUSD, 15);
  assert.equal(singleProductTier.productCount, 1);

  const twoProductTier = resolveAutomaticRiderFeeTier(2, feeConfig);
  assert.equal(twoProductTier.tier, 'extra-full-day');
  assert.equal(twoProductTier.riderFeeUSD, 35);
  assert.equal(twoProductTier.productCount, 2);

  const multiProductOrder: SourcingOrder = {
    ...baseOrder,
    items: [
      {
        id: 'item-1',
        productType: 'Dress',
        title: 'Mehndi Dress',
        details: 'Green silk dress',
        targetMarket: 'Lahore',
        quantity: 1,
        priceKnown: false,
      },
      {
        id: 'item-2',
        productType: 'Footwear',
        title: 'Khussa Footwear',
        details: 'Handcrafted golden khussa',
        targetMarket: 'Lahore',
        quantity: 1,
        priceKnown: false,
      },
    ],
  };

  const resolvedMultiOrder = resolveOrderAutomaticRiderTier(
    multiProductOrder,
    feeConfig
  );
  assert.equal(resolvedMultiOrder.tier, 'extra-full-day');
  assert.equal(resolvedMultiOrder.riderFeeUSD, 35);
});

test('rider sets fixed product price, customer reports scam price to Admin, and Admin resolves issue', () => {
  const quotedOrder: SourcingOrder = {
    ...baseOrder,
    status: 'In Chat & Price Negotiation',
    assignedRiderName: 'Tariq Mehmood',
    ...getRiderFixedProductPriceFields(450),
  };
  assert.equal(quotedOrder.riderQuotedProductPriceUSD, 450);
  assert.equal(quotedOrder.productAmountUSD, 450);
  assert.equal(quotedOrder.status, 'In Chat & Price Negotiation');

  // Customer sees $450 is a scam/wrong price and transfers issue to Admin
  const disputedOrder = reportRiderPriceScamToAdmin(
    quotedOrder,
    'Shop price is only $80, Rider quoted $450 scam price',
    '14:25',
    80
  );
  assert.equal(
    disputedOrder.status,
    'Price Scam Issue - Transferred to Admin'
  );
  assert.equal(disputedOrder.priceScamIssue?.reported, true);
  assert.equal(disputedOrder.priceScamIssue?.accusedRiderName, 'Tariq Mehmood');
  assert.equal(disputedOrder.priceScamIssue?.scamProductPriceUSD, 450);
  assert.equal(disputedOrder.priceScamIssue?.status, 'Pending Admin Action');

  // Admin resolves the scam issue and re-opens the order for the customer
  const resolvedOrder = resolvePriceScamIssueByAdmin(disputedOrder);
  assert.equal(resolvedOrder.status, 'Approved - Live in Rider Marketplace');
  assert.equal(resolvedOrder.assignedRiderName, undefined);
  assert.equal(resolvedOrder.riderQuotedProductPriceUSD, undefined);
  assert.equal(
    resolvedOrder.priceScamIssue?.status,
    'Resolved by Admin - Scam Price Cleared'
  );
});

test('keeps the Rider price locked and recognizes verified payments throughout fulfillment', () => {
  assert.equal(isRiderProductPriceLocked(baseOrder), false);

  const lockedOrder: SourcingOrder = {
    ...baseOrder,
    status: 'In Chat & Price Negotiation',
    assignedRiderName: 'Tariq Mehmood',
    ...getRiderFixedProductPriceFields(120),
  };
  assert.equal(isRiderProductPriceLocked(lockedOrder), true);
  assert.equal(lockedOrder.riderQuotedProductPriceUSD, 120);

  assert.equal(lockedOrder.productAmountUSD, 120);
  assert.equal(isRiderProductPriceLocked({ ...lockedOrder, productPriceFinalizedByCustomer: undefined }), true);
  assert.equal(isRiderProductPriceLocked({ ...baseOrder, riderQuotedProductPriceUSD: 0 }), false);

  // Customer pays -> hasCustomerPaidForOrder becomes true, but Admin verification is still pending
  const paidOrder: SourcingOrder = {
    ...lockedOrder,
    status: 'Payment SS Uploaded - Pending Admin Verification',
    paymentSuccess: true,
  };
  assert.equal(hasCustomerPaidForOrder(paidOrder), true);
  assert.equal(isOrderPaymentVerifiedByAdmin(paidOrder), false);

  // Admin verifies payment -> Rider handover unlocks and persists trackingNumber & receipt
  const adminVerifiedOrder: SourcingOrder = {
    ...paidOrder,
    status: 'Payment Verified - Proceed with Purchase & Dispatch',
  };
  assert.equal(isOrderPaymentVerifiedByAdmin(adminVerifiedOrder), true);

  for (const status of ['Vendor Details Sent to Admin', 'Product Funds Confirmed',
    'Purchased - Awaiting PakWay House Handover', 'Submitted to PakWay House',
    'Purchased & In Transit via GENX', 'Delivered'] as const) {
    assert.equal(isOrderPaymentVerifiedByAdmin({ ...adminVerifiedOrder, status }), true);
  }

});



