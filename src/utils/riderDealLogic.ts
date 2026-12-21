import type {
  SourcingOrder,
  RiderServiceFeeConfig,
  RiderServiceFeeTier,
} from '../types/index.ts';

export interface VerifiedRiderChoice {
  id: string;
  name: string;
  city: string;
  specialty: string;
  rating: number;
  completedOrders: number;
  badge: string;
}

export const PKR_PER_USD_RATE = 278;

/**
 * Checks whether a customer can select a specific rider from the Rider List
 * for a given order, enforcing the rule:
 * "Once the customer starts chatting with one rider, they cannot switch to
 * another rider until the deal is either confirmed or marked 'Deal Not Made'."
 */
export function evaluateRiderSelectionAccess(
  order: SourcingOrder,
  rider: VerifiedRiderChoice
): {
  canOpenChat: boolean;
  isCurrentActiveRider: boolean;
  isLockedByAnotherRider: boolean;
  wasPreviouslyDeclined: boolean;
  activeRiderName?: string;
} {
  const hasActiveRiderChat = Boolean(
    order.assignedRiderName &&
      (order.status === 'In Chat & Price Negotiation' ||
        order.status === 'Quote Received - Action Required' ||
        order.status === 'Deal Locked - Awaiting Bank Deposit' ||
        order.status === 'Deal Done - Awaiting Payment')
  );

  const isCurrentActiveRider =
    hasActiveRiderChat &&
    (order.assignedRiderId === rider.id ||
      order.assignedRiderName === rider.name);

  const isLockedByAnotherRider =
    hasActiveRiderChat && !isCurrentActiveRider;

  const wasPreviouslyDeclined = Boolean(
    order.declinedRiderIds?.includes(rider.id) ||
      order.declinedRiderNames?.includes(rider.name)
  );

  return {
    canOpenChat: !isLockedByAnotherRider,
    isCurrentActiveRider,
    isLockedByAnotherRider,
    wasPreviouslyDeclined,
    activeRiderName: hasActiveRiderChat ? order.assignedRiderName : undefined,
  };
}

/**
 * Automatically determines the Rider Service Fee Tier from the number of products
 * requested in the Customer's Request Source form:
 * - 1 Product in Request Source -> Regular Rider Service Fee Tier ('regular-per-order')
 * - 2 or More Products in Request Source -> Extra Rider Service Fee Tier ('extra-full-day')
 */
export function resolveAutomaticRiderFeeTier(
  productItemCount: number,
  riderFeeConfig: RiderServiceFeeConfig
): {
  tier: RiderServiceFeeTier;
  riderFeeUSD: number;
  productCount: number;
  tierTitle: string;
  tierDescription: string;
} {
  const cleanCount = Math.max(1, Math.floor(productItemCount || 1));
  const isMultiProduct = cleanCount > 1;
  const tier: RiderServiceFeeTier = isMultiProduct
    ? 'extra-full-day'
    : 'regular-per-order';
  const riderFeeUSD = isMultiProduct
    ? riderFeeConfig.extraFullDayFeeUSD
    : riderFeeConfig.regularPerOrderFeeUSD;

  return {
    tier,
    riderFeeUSD,
    productCount: cleanCount,
    tierTitle: isMultiProduct
      ? `Extra Rider Tier (${cleanCount} Products)`
      : 'Regular Rider Tier (1 Product)',
    tierDescription: isMultiProduct
      ? `Automatically applied because your Request Source contains ${cleanCount} separate products.`
      : 'Automatically applied because your Request Source contains 1 single product.',
  };
}

/**
 * Resolves the automatic Rider Service Fee Tier for an existing SourcingOrder
 * based on the number of items in `order.items`.
 */
export function resolveOrderAutomaticRiderTier(
  order: SourcingOrder,
  riderFeeConfig: RiderServiceFeeConfig
) {
  const itemCount =
    order.items && order.items.length > 0
      ? order.items.length
      : order.riderFeeTier === 'extra-full-day'
      ? 2
      : 1;
  return resolveAutomaticRiderFeeTier(itemCount, riderFeeConfig);
}

/**
 * Locks an order to the chosen rider when the customer starts or resumes chat.
 * If another rider is already active in chat, returns the order unchanged with lockedError.
 */
export function lockRiderForOrderChat(
  order: SourcingOrder,
  rider: VerifiedRiderChoice,
  riderFeeConfig: RiderServiceFeeConfig
): {
  updatedOrder: SourcingOrder;
  blockedByActiveRider?: string;
} {
  const access = evaluateRiderSelectionAccess(order, rider);
  if (access.isLockedByAnotherRider) {
    return {
      updatedOrder: order,
      blockedByActiveRider: access.activeRiderName,
    };
  }

  const autoTierInfo = resolveOrderAutomaticRiderTier(order, riderFeeConfig);

  const isSwitchingFromNoRider =
    order.assignedRiderId !== rider.id &&
    order.assignedRiderName !== rider.name;

  return {
    updatedOrder: {
      ...order,
      status:
        order.status === 'Deal Locked - Awaiting Bank Deposit'
          ? order.status
          : 'In Chat & Price Negotiation',
      assignedRiderId: rider.id,
      assignedRiderName: rider.name,
      assignedRiderCity: rider.city,
      assignedRiderRating: rider.rating,
      riderFeeTier: autoTierInfo.tier,
      riderServiceFeeUSD: autoTierInfo.riderFeeUSD,
      chatMessages: isSwitchingFromNoRider ? [] : order.chatMessages || [],
    },
  };
}

/**
 * Calculates the itemized Escrow Bill for the Customer + Rider deal.
 */
export function calculateCustomerDealBreakdown(
  productPriceUSD: number,
  tier: RiderServiceFeeTier,
  riderFeeConfig: RiderServiceFeeConfig
) {
  const productCents = Math.round(Math.max(0, productPriceUSD) * 100);
  const riderCents = Math.round(100 * (
    tier === 'extra-full-day'
      ? riderFeeConfig.extraFullDayFeeUSD
      : riderFeeConfig.regularPerOrderFeeUSD
  ));
  const subtotalCents = productCents > 0 ? productCents + riderCents : 0;
  const platformCents = Math.round(subtotalCents / 20);
  const totalCents = subtotalCents + platformCents;

  return {
    productPriceUSD: productCents / 100,
    riderFeeUSD: riderCents / 100,
    subtotalUSD: subtotalCents / 100,
    pakwayFeeUSD: platformCents / 100,
    grandTotalUSD: totalCents / 100,
    grandTotalPKR: Math.round(totalCents * PKR_PER_USD_RATE / 100),
  };
}

export function isBankDepositDue(status: SourcingOrder['status']): boolean {
  return status === 'Deal Locked - Awaiting Bank Deposit' ||
    status === 'Deal Done - Awaiting Payment' ||
    status === 'Payment Rejected by Admin';
}

export function getRiderPayoutUSD(order: SourcingOrder, productUSD: number, serviceFeeUSD: number): number {
  const legacyCargo = !order.vendorPaidAt && (order.status === 'Purchased & In Transit via GENX' || order.status === 'Delivered');
  return legacyCargo ? Number((productUSD + serviceFeeUSD).toFixed(2)) : serviceFeeUSD;
}

export function isPaymentReviewPending(status: SourcingOrder['status']): boolean {
  return status === 'Payment SS Uploaded - Pending Admin Verification' ||
    status === 'Payment Under Admin Review';
}

/**
 * Releases the current rider when the customer clicks "Deal Not Made — Switch to Another Rider",
 * recording the rider in `declinedRiderIds`/`declinedRiderNames`, clearing the active chat & unconfirmed price,
 * and returning the order status to `'Approved - Live in Rider Marketplace'` so another rider can be chosen.
 */
export function releaseRiderOnDealNotMade(order: SourcingOrder): SourcingOrder {
  const prevId = order.assignedRiderUid || order.assignedRiderId;
  const prevName = order.assignedRiderName;

  const nextDeclinedIds = prevId
    ? Array.from(new Set([...(order.declinedRiderIds || []), prevId]))
    : order.declinedRiderIds || [];
  const nextDeclinedNames = prevName
    ? Array.from(new Set([...(order.declinedRiderNames || []), prevName]))
    : order.declinedRiderNames || [];

  return {
    ...order,
    status: 'Approved - Live in Rider Marketplace',
    assignedRiderUid: undefined,
    assignedRiderId: undefined,
    assignedRiderName: undefined,
    assignedRiderCity: undefined,
    assignedRiderRating: undefined,
    declinedRiderIds: nextDeclinedIds,
    declinedRiderNames: nextDeclinedNames,
    riderQuotedProductPriceUSD: undefined,
    productPriceFinalizedByCustomer: false,
    productAmountUSD: undefined,
    proposedPriceUSD: undefined,
    lockedPriceUSD: undefined,
    lockedPricePKR: undefined,
    chatMessages: [],
  };
}

/**
 * Returns true if the Rider has already finalized and locked the Product Price Final
 * for this order so it cannot be edited further from the Rider side.
 */
export function isRiderProductPriceLocked(order: SourcingOrder): boolean {
  return (order.riderQuotedProductPriceUSD ?? 0) > 0 ||
    Boolean(order.productPriceFinalizedByCustomer && (order.productAmountUSD ?? 0) > 0);
}

/**
 * Returns true once the Customer has submitted payment / payment proof for the order.
 */
export function hasCustomerPaidForOrder(order: SourcingOrder): boolean {
  return Boolean(
    order.paymentSuccess ||
      order.paymentScreenshot ||
      order.status === 'Payment SS Uploaded - Pending Admin Verification' ||
      order.status === 'Payment Verified - Proceed with Purchase & Dispatch' ||
      order.status === 'Payment Verified - Ready to Purchase & Ship' ||
      order.status === 'Vendor Receipt Uploaded' ||
      order.status === 'Vendor Details Sent to Admin' ||
    order.status === 'Product Funds Confirmed' ||
    order.status === 'Purchased - Awaiting PakWay House Handover' ||
    order.status === 'Submitted to PakWay House' ||
    order.status === 'Purchased & In Transit via GENX' ||
      order.status === 'Delivered'
  );
}

/**
 * Returns true only after Admin has verified the Customer's payment proof
 * (or the parcel has already been dispatched / delivered).
 */
export function isOrderPaymentVerifiedByAdmin(order: SourcingOrder): boolean {
  return (
    order.status === 'Payment Verified - Proceed with Purchase & Dispatch' ||
    order.status === 'Payment Verified - Ready to Purchase & Ship' ||
    order.status === 'Vendor Receipt Uploaded' ||
    order.status === 'Vendor Details Sent to Admin' ||
    order.status === 'Product Funds Confirmed' ||
    order.status === 'Purchased - Awaiting PakWay House Handover' ||
    order.status === 'Submitted to PakWay House' ||
    order.status === 'Purchased & In Transit via GENX' ||
    order.status === 'Delivered'
  );
}

export function getRiderFixedProductPriceFields(priceUSD: number) {
  const roundedPrice = Number(priceUSD.toFixed(2));
  if (!Number.isFinite(priceUSD) || roundedPrice < 0.01 || priceUSD > 1_000_000) {
    throw new Error('Enter a product price between $0.01 and $1,000,000 USD.');
  }

  return {
    riderQuotedProductPriceUSD: roundedPrice,
    productAmountUSD: roundedPrice,
    productPriceFinalizedByCustomer: true,
  };
}

/**
 * Customer reports that the Rider gave a wrong / scam product price ("ghalt price" / "scam price")
 * and transfers the issue to Admin.
 */
export function reportRiderPriceScamToAdmin(
  order: SourcingOrder,
  reason: string,
  reportedAt: string = 'Just now',
  customerExpectedPriceUSD?: number
): SourcingOrder {
  const accusedRider =
    order.assignedRiderName || 'Assigned Lahore Rider';
  const scamPriceUSD =
    order.riderQuotedProductPriceUSD ?? order.productAmountUSD ?? 0;

  const nextDeclinedNames = Array.from(
    new Set([...(order.declinedRiderNames || []), accusedRider])
  );

  return {
    ...order,
    status: 'Price Scam Issue - Transferred to Admin',
    declinedRiderNames: nextDeclinedNames,
    priceScamIssue: {
      reported: true,
      reportedAt,
      accusedRiderName: accusedRider,
      scamProductPriceUSD: scamPriceUSD,
      customerExpectedPriceUSD,
      reason:
        reason.trim() ||
        'Rider quoted a wrong/scam product price higher than actual shop rate.',
      status: 'Pending Admin Action',
    },
    productPriceFinalizedByCustomer: false,
    lockedPriceUSD: undefined,
    lockedPricePKR: undefined,
  };
}

/**
 * Admin resolves a transferred Price Scam Issue by clearing the Rider's scam quote,
 * removing the accused Rider from the order, and re-opening the order for the Customer.
 */
export function resolvePriceScamIssueByAdmin(
  order: SourcingOrder,
  resolutionNote: string = 'Scam price cleared & offending Rider removed by Admin. Order re-opened for fair Rider quote.'
): SourcingOrder {
  return {
    ...order,
    status: 'Approved - Live in Rider Marketplace',
    assignedRiderUid: undefined,
    assignedRiderId: undefined,
    assignedRiderName: undefined,
    assignedRiderCity: undefined,
    assignedRiderRating: undefined,
    declinedRiderIds: order.assignedRiderUid
      ? [...new Set([...(order.declinedRiderIds || []), order.assignedRiderUid])]
      : order.declinedRiderIds,
    chatMessages: [],
    riderQuotedProductPriceUSD: undefined,
    productAmountUSD: undefined,
    proposedPriceUSD: undefined,
    lockedPriceUSD: undefined,
    lockedPricePKR: undefined,
    productPriceFinalizedByCustomer: false,
    priceScamIssue: order.priceScamIssue
      ? {
          ...order.priceScamIssue,
          status: 'Resolved by Admin - Scam Price Cleared',
          adminResolutionNote: resolutionNote,
        }
      : undefined,
  };
}

