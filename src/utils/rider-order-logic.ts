/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface QuoteCalculationInput {
  itemCostPKR: number;
  shippingCostPKR: number;
  shopperFeePKR: number;
}

export interface QuoteCalculationResult {
  totalPKR: number;
  totalApproxUSD: number;
  totalApproxGBP: number;
}

// Approximate current exchange rates for overseas calculations
const PKR_PER_USD = 278;
const PKR_PER_GBP = 358;

export function calculateOrderQuote(input: QuoteCalculationInput): QuoteCalculationResult {
  const item = Math.max(0, Number(input.itemCostPKR) || 0);
  const shipping = Math.max(0, Number(input.shippingCostPKR) || 0);
  const fee = Math.max(0, Number(input.shopperFeePKR) || 0);

  const totalPKR = item + shipping + fee;
  const totalApproxUSD = Math.round(totalPKR / PKR_PER_USD);
  const totalApproxGBP = Math.round(totalPKR / PKR_PER_GBP);

  return {
    totalPKR,
    totalApproxUSD,
    totalApproxGBP,
  };
}

export interface RiderQuoteValidationInput {
  itemCostPKR: number;
  shippingCostPKR: number;
  shopperFeePKR: number;
  note: string;
}

export function validateRiderQuote(input: RiderQuoteValidationInput): { isValid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};

  if (!input.itemCostPKR || input.itemCostPKR <= 0) {
    errors.itemCostPKR = 'Please specify the estimated local purchase cost in PKR.';
  }

  if (!input.shippingCostPKR || input.shippingCostPKR <= 0) {
    errors.shippingCostPKR = 'Please specify the NexGen Worldwide Logistic Services air cargo cost.';
  }

  if (!input.shopperFeePKR || input.shopperFeePKR < 1000) {
    errors.shopperFeePKR = 'Shopper inspection fee must be at least Rs 1,000 PKR.';
  }

  if (!input.note || input.note.trim().length < 10) {
    errors.note = 'Please provide a clear note to the buyer (at least 10 characters).';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export interface GenxDispatchValidationInput {
  trackingNumber: string;
  receiptName?: string;
}

export function validateGenxDispatch(input: GenxDispatchValidationInput): { isValid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};

  const tracking = input.trackingNumber ? input.trackingNumber.trim() : '';
  if (!tracking) {
    errors.trackingNumber = 'NexGen Worldwide Logistic Services Air Waybill (AWB) tracking number is required.';
  } else if (!/^(NXG|GX)-[A-Z0-9]{5,15}(-PK)?$/i.test(tracking)) {
    errors.trackingNumber = 'Tracking format should follow NexGen Worldwide Logistic Services pattern (e.g. NXG-98214-PK or GX-10924).';
  }

  if (!input.receiptName) {
    errors.receipt = 'Please attach the official bazaar purchase store receipt / bill.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export interface DynamicRiderOfferBreakdown {
  productPriceUSD: number;
  fixedRiderFeeUSD: number;
  subtotalUSD: number;
  pakwayPlatformFeeUSD: number;
  totalBuyerPayableUSD: number;
  totalBuyerPayablePKR: number;
}

export function calculateDynamicRiderOffer(
  negotiatedProductPriceUSD: number,
  fixedRiderFeeUSD = 15
): DynamicRiderOfferBreakdown {
  const productPriceUSD = Math.max(
    0,
    Number((Number(negotiatedProductPriceUSD) || 0).toFixed(2))
  );
  const riderFee = Math.max(0, Number(fixedRiderFeeUSD.toFixed(2)));
  const subtotalUSD = Number((productPriceUSD + riderFee).toFixed(2));
  const pakwayPlatformFeeUSD = Number((subtotalUSD * 0.05).toFixed(2));
  const totalBuyerPayableUSD = Number(
    (subtotalUSD + pakwayPlatformFeeUSD).toFixed(2)
  );
  const totalBuyerPayablePKR = Math.round(totalBuyerPayableUSD * PKR_PER_USD);

  return {
    productPriceUSD,
    fixedRiderFeeUSD: riderFee,
    subtotalUSD,
    pakwayPlatformFeeUSD,
    totalBuyerPayableUSD,
    totalBuyerPayablePKR,
  };
}

const CITY_MARKET_KEYWORDS: Record<string, string[]> = {
  lahore: [
    'lahore',
    'liberty',
    'anarkali',
    'gulberg',
    'akbari',
    'ichhra',
    'azam cloth',
    'packages mall',
    'emporium',
  ],
  karachi: [
    'karachi',
    'tariq road',
    'clifton',
    'zainab market',
    'saddar',
    'bolton',
    'dolmen',
  ],
  sialkot: ['sialkot', 'paris road', 'sialkot sports', 'export zone'],
  peshawar: ['peshawar', 'namak mandi', 'qissa khwani', 'khyber bazaar', 'charsadda'],
  islamabad: [
    'islamabad',
    'rawalpindi',
    'f-6',
    'f-7',
    'jinnah super',
    'centaurus',
    'raja bazaar',
  ],
  multan: ['multan', 'hussain agahi', 'cantt multan'],
  faisalabad: ['faisalabad', 'clock tower', 'karkhana bazaar', 'd ground'],
};

export function extractRiderBaseCity(riderCityInput: string): string {
  const normalized = (riderCityInput || 'lahore').toLowerCase().trim();
  if (normalized.includes('lahore')) return 'lahore';
  if (normalized.includes('karachi')) return 'karachi';
  if (normalized.includes('sialkot')) return 'sialkot';
  if (normalized.includes('peshawar')) return 'peshawar';
  if (normalized.includes('islamabad') || normalized.includes('rawalpindi')) {
    return 'islamabad';
  }
  if (normalized.includes('multan')) return 'multan';
  if (normalized.includes('faisalabad')) return 'faisalabad';
  return normalized.replace(/\s*hub\s*$/i, '').trim() || 'lahore';
}

export function doesOrderMatchRiderCity(
  targetMarket: string,
  riderCity: string
): boolean {
  const baseCity = extractRiderBaseCity(riderCity);
  const marketLower = (targetMarket || '').toLowerCase();
  const keywords = CITY_MARKET_KEYWORDS[baseCity] || [baseCity];
  return keywords.some((kw) => marketLower.includes(kw));
}

export function filterOrdersByRiderCity<T extends { targetMarket: string }>(
  orders: T[],
  riderCity: string
): T[] {
  return orders.filter((order) =>
    doesOrderMatchRiderCity(order.targetMarket, riderCity)
  );
}

/**
 * Unverified customer requests ('Pending Admin Review' or 'Rejected by Admin')
 * must NEVER appear in the Rider marketplace. Only explicitly Admin-approved
 * open orders can list for Riders.
 */
export function isOrderEligibleForRiderMarketplace(
  order: {
    status: string;
    marketplaceOpen?: boolean;
    assignedRiderUid?: string;
    declinedRiderIds?: string[];
  },
  riderUid?: string
): boolean {
  if (order.status !== 'Approved - Live in Rider Marketplace') return false;
  if (order.marketplaceOpen !== true) return false;
  if (order.assignedRiderUid) return false;
  if (riderUid && order.declinedRiderIds?.includes(riderUid)) return false;
  return true;
}

/**
 * Only assigned orders that have passed Admin request verification and are still
 * in progress belong in a Rider's active workspace.
 */
export function isActiveAssignedOrderForRider(
  order: {
    status: string;
    assignedRiderUid?: string;
  },
  riderUid?: string
): boolean {
  if (!riderUid || order.assignedRiderUid !== riderUid) return false;
  return (
    order.status !== 'Pending Admin Review' &&
    order.status !== 'Rejected by Admin' &&
    order.status !== 'Submitted to PakWay House' &&
    order.status !== 'Delivered'
  );
}


