export type Page = 'landing' | 'auth' | 'customer-dashboard' | 'rider-dashboard' | 'admin-dashboard';

export type AuthRole = 'buyer' | 'rider' | 'admin';

export type AuthMode = 'signup' | 'login';

export interface UploadedDoc {
  name: string;
  size: number;
  type: string;
  dataUrl?: string;
  uploadedAt: string;
}

export interface ChatMessage {
  id: string;
  senderRole: 'buyer' | 'rider' | 'system';
  senderName: string;
  text: string;
  timestamp: string;
  proposedPriceUSD?: number;
  attachment?: UploadedDoc;
}

export type OrderStatus =
  | 'Pending Admin Review'
  | 'Approved - Live in Rider Marketplace'
  | 'In Chat & Price Negotiation'
  | 'Price Scam Issue - Transferred to Admin'
  | 'Deal Locked - Awaiting Bank Deposit'
  | 'Payment SS Uploaded - Pending Admin Verification'
  | 'Payment Verified - Proceed with Purchase & Dispatch'
  | 'Vendor Receipt Uploaded'
  | 'Vendor Details Sent to Admin'
  | 'Product Funds Confirmed'
  | 'Purchased - Awaiting PakWay House Handover'
  | 'Submitted to PakWay House'
  | 'Purchased & In Transit via GENX'
  | 'Delivered'
  | 'Rejected by Admin'
  | 'Payment Rejected by Admin'
  // Legacy aliases kept for backwards compatibility
  | 'Awaiting Rider Quote'
  | 'Quote Received - Action Required'
  | 'Deal Done - Awaiting Payment'
  | 'Payment Under Admin Review'
  | 'Payment Verified - Ready to Purchase & Ship';

export interface PriceScamIssueReport {
  reported: boolean;
  reportedAt: string;
  accusedRiderName: string;
  scamProductPriceUSD: number;
  customerExpectedPriceUSD?: number;
  reason: string;
  status: 'Pending Admin Action' | 'Resolved by Admin - Scam Price Cleared';
  adminResolutionNote?: string;
}

export interface OrderQuote {
  riderName: string;
  riderCity: string;
  riderRating: number;
  itemCostPKR: number;
  shippingCostPKR: number; // GENX Global Express
  shopperFeePKR: number;
  totalPKR: number;
  totalApproxUSD: number;
  totalApproxGBP: number;
  note: string;
  quotedAt: string;
}

export interface SourcingProductItem {
  id: string;
  productType: string;
  title: string;
  details: string;
  productUrl?: string;
  targetMarket: string;
  quantity: number;
  priceKnown: boolean;
  estimatedPriceUSD?: number;
  sourceImage?: UploadedDoc;
}

export interface SourcingOrderDeliveryDetails {
  fullName: string;
  phone: string;
  streetAddress: string;
  aptSuite?: string;
  city: string;
  stateProvince: string;
  postalCode: string;
  country: string;
}

export type RiderServiceFeeTier = 'regular-per-order' | 'extra-full-day';

export interface RiderServiceFeeConfig {
  regularPerOrderFeeUSD: number;
  extraFullDayFeeUSD: number;
  updatedAt?: string;
}

export interface PakwayHouseConfig {
  hubName: string;
  streetAddress: string;
  city: string;
  contactPhone?: string;
  instructions?: string;
  updatedAt?: string;
}

export type RiderPayoutMethod = 'bank';

export interface RiderPayoutAccount {
  method: RiderPayoutMethod;
  accountTitle: string;
  accountNumber: string;
  bankName?: string;
}

export interface RiderWithdrawalRequest {
  id: string;
  orderId: string;
  riderUid: string;
  riderName: string;
  buyerName: string;
  title: string;
  targetMarket: string;
  payoutAccount: RiderPayoutAccount;
  grossCents: number;
  feeCents: number;
  netCents: number;
  status: 'Requested' | 'Paid';
  requestedAt?: unknown;
  paidAt?: unknown;
  paidBy?: string;
}

export interface SourcingOrder {
  withdrawal?: {
    grossCents: number;
    feeCents: number;
    netCents: number;
    status: 'Requested' | 'Paid';
    requestedAt?: unknown;
    paidAt?: unknown;
    paidBy?: string;
  };
  id: string;
  title: string;
  description: string;
  targetMarket: string;
  quantity: number;
  refLinkOrImage?: string;
  sourceImage?: UploadedDoc;
  destinationAddress: string;
  deliveryDetails?: SourcingOrderDeliveryDetails;
  buyerName?: string;
  buyerCountry?: string;
  status: OrderStatus;
  createdAt: string;
  // Multi-product items added via '+' button
  items?: SourcingProductItem[];
  priceKnown?: boolean;
  estimatedPriceUSD?: number;
  // Assigned rider & live chat lock fields
  assignedRiderId?: string;
  assignedRiderName?: string;
  assignedRiderCity?: string;
  assignedRiderRating?: number;
  declinedRiderIds?: string[];
  declinedRiderNames?: string[];
  riderFeeTier?: RiderServiceFeeTier;
  riderQuotedProductPriceUSD?: number;
  productPriceFinalizedByCustomer?: boolean;
  productAmountUSD?: number;
  riderServiceFeeUSD?: number;
  pakwayServiceFeeUSD?: number; // 5% on (productAmountUSD + riderServiceFeeUSD)
  proposedPriceUSD?: number;
  lockedPriceUSD?: number;
  lockedPricePKR?: number;
  priceScamIssue?: PriceScamIssueReport;
  chatMessages?: ChatMessage[];
  paymentScreenshot?: UploadedDoc;
  bankRefNumber?: string;
  paymentSuccess?: boolean;
  paymentMethod?: 'bank' | 'stripe';
  stripePaymentIntentId?: string;
  stripePaymentStatus?: string;
  stripeCardBrand?: string;
  stripeCardLast4?: string;
  stripeReceiptUrl?: string;
  // Legacy / shared quote & dispatch fields
  quote?: OrderQuote;
  depositSlip?: UploadedDoc;
  purchaseReceipt?: UploadedDoc;
  vendorReceipt?: UploadedDoc;
  trackingNumber?: string;
  dispatchedAt?: string;
  pakwaySubmittedAt?: unknown;
  vendorPaidBy?: string;
  vendorPaidAt?: unknown;
  // Firebase Firestore sync metadata
  buyerUid?: string;
  assignedRiderUid?: string;
  marketplaceOpen?: boolean;
  serverCreatedAt?: unknown;
  serverUpdatedAt?: unknown;
}

export interface RiderProfile {
  uid?: string;
  email?: string;
  fullName: string;
  phone: string;
  city: string;
  rating: number;
  completedDeliveries: number;
  totalEarningsPKR: number;
  vehicleType: 'motorcycle' | 'car' | 'van';
  vehicleModel?: string;
  registrationPlate?: string;
  cnicNumber?: string;
  homeAddress?: string;
  kycStatus: 'KYC Verified' | 'Pending Verification' | 'Rejected';
  cnicFrontUrl?: string;
  cnicFrontDataUrl?: string;
  cnicBackUrl?: string;
  cnicBackDataUrl?: string;
  licenseUrl?: string;
  licenseDataUrl?: string;
  payoutAccount?: RiderPayoutAccount;
  nadraVerifiedDate?: string;
  profileCompleted?: boolean;
  isDeleted?: boolean;
}

export interface CustomerProfile {
  uid?: string;
  fullName: string;
  email: string;
  phone?: string;
  country: string;
  streetAddress?: string;
  aptSuite?: string;
  shippingAddress: string;
  city: string;
  stateProvince: string;
  postalCode: string;
  idDocumentName?: string;
  idDocumentUrl?: string;
  profileCompleted?: boolean;
  isBlocked?: boolean;
  isDeleted?: boolean;
  verificationStatus: 'Verified Buyer' | 'Pending Admin Verification' | 'Rejected by Admin' | 'Blocked by Admin' | 'Deleted by Admin';
}

export interface AdminManagedUserProfile {
  uid: string;
  role: 'buyer' | 'rider' | 'admin';
  fullName: string;
  email?: string;
  phone?: string;
  country?: string;
  city?: string;
  streetAddress?: string;
  aptSuite?: string;
  stateProvince?: string;
  postalCode?: string;
  shippingAddress?: string;
  verificationStatus: string;
  profileCompleted?: boolean;
  isBlocked?: boolean;
  isDeleted?: boolean;
  sessionStatus?: 'online' | 'offline';
  activePortal?: 'buyer' | 'rider' | 'admin';
  idDocumentName?: string;
  idDocumentUrl?: string;
  vehicleType?: string;
  vehicleModel?: string;
  registrationPlate?: string;
  cnicNumber?: string;
  homeAddress?: string;
  cnicFrontName?: string;
  cnicFrontDataUrl?: string;
  cnicBackName?: string;
  cnicBackDataUrl?: string;
  licenseName?: string;
  licenseDataUrl?: string;
  payoutAccount?: RiderPayoutAccount;
}

export interface BuyerSignupData {
  fullName: string;
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
  country: string;
  streetAddress: string;
  city: string;
  stateProvince: string;
  postalCode: string;
  idDocument: UploadedDoc | null;
}

export interface RiderSignupData {
  fullName: string;
  email?: string;
  phone: string;
  password: string;
  confirmPassword: string;
  homeAddress: string;
  vehicleType: 'motorcycle' | 'car' | 'van';
  cnicFront: UploadedDoc | null;
  cnicBack: UploadedDoc | null;
  licenseDoc: UploadedDoc | null;
}

export interface LoginData {
  identifier: string; // email or phone
  password: string;
  rememberMe: boolean;
}

export interface AdminLoginData {
  email: string;
  password: string;
  securityPin: string;
}

export interface ValidationResult {
  isValid: boolean;
  errors: Record<string, string>;
}

export interface AdminShopArticleItem {
  id: string;
  shopName: string;
  articleName: string;
  category: string;
  description: string;
  city: string;
  pricePKR: string;
  priceUSD: string;
  rating: string;
  imageUrl: string;
  createdAt?: string;
}

