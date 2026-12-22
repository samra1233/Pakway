/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  Clock,
  DollarSign,
  ExternalLink,
  Eye,
  FileCheck,
  Image as ImageIcon,
  Landmark,
  Link2,
  Lock,
  LogOut,
  MapPin,
  MessageSquare,
  Package,
  Receipt,
  RefreshCw,
  Send,
  ShieldCheck,
  ShoppingBag,
  Store,
  Truck,
  Upload,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import {
  SourcingOrder,
  RiderProfile,
  ChatMessage,
  Page,
  PakwayHouseConfig,
  RiderServiceFeeConfig,
  RiderServiceFeeTier,
  UploadedDoc,
  RiderPayoutAccount,
  RiderWithdrawalRequest,
} from '../types/index.ts';
import { RiderPurchaseSteps } from './RiderPurchaseSteps.tsx';
import { PakWayLogo } from './PakWayLogo.tsx';
import {
  calculateDynamicRiderOffer,
  extractRiderBaseCity,
  filterOrdersByRiderCity,
  isOrderEligibleForRiderMarketplace,
  isActiveAssignedOrderForRider,
} from '../utils/rider-order-logic.ts';
import {
  resolveOrderAutomaticRiderTier,
  isRiderProductPriceLocked,
  hasCustomerPaidForOrder,
  getRiderPayoutUSD,
} from '../utils/riderDealLogic.ts';
import {
  formatSourceRequestPrice,
  getSourceRequestItems,
  orderCustomerName,
  sanitizeSafeHttpUrl,
} from '../utils/sourceRequestDetails.ts';

import { compressImageFileToDataUrl } from '../utils/imageCompression.ts';
import {
  hasRiderSubmittedKycDocs,
  RIDER_CITY_HUB,
  RIDER_ADDRESS_MAX_LENGTH,
  isRiderApprovedForPortal,
} from '../utils/auth-validation.ts';

import {
  claimMarketplaceOrder,
  lockOrderProductPrice,
  saveRiderPayoutAccount,
  requestOrderWithdrawal,
  sendOrderChatMessage,
  subscribeToRiderWithdrawalsForRider,
} from '../services/firestoreSync.ts';
import { auth } from '../firebase.ts';

interface RiderDashboardProps {
  rider: RiderProfile;
  orders: SourcingOrder[];
  onOrdersChange: React.Dispatch<React.SetStateAction<SourcingOrder[]>>;
  riderFeeConfig: RiderServiceFeeConfig;
  pakwayHouseConfig?: PakwayHouseConfig;
  onUpdateRiderProfile?: (updated: RiderProfile) => Promise<void> | void;
  onLogout: () => void;
  onSwitchPortal?: (page: Page) => void;
}

/**
 * Strictly separated pages inside the Rider Portal so NO functions are mixed on a single page:
 * 1. 'city-orders'       -> Step 1: Available Orders in Rider's Own City Only
 * 2. 'buyer-chat'        -> Step 2: Dedicated Live Buyer Chat & Dynamic 5% Bill Offer Page
 * 3. 'purchase-dispatch' -> Step 3: Dedicated Escrow Verified · Shop Receipt Upload & Cargo Handover Page
 * 4. 'earnings-kyc'      -> Step 4: Dedicated Rider Earnings Ledger & Verified KYC Documents Page
 */
type RiderSubPage =
  | 'city-orders'
  | 'buyer-chat'
  | 'purchase-dispatch'
  | 'earnings-kyc'
  | 'profile-kyc';

const PKR_PER_USD = 278;

// All waste/seed orders removed — Rider only sees real Admin-approved orders!
const ALL_CITY_MARKETPLACE_ORDERS: SourcingOrder[] = [];

export const RiderDashboard: React.FC<RiderDashboardProps> = ({
  rider,
  orders,
  onOrdersChange,
  riderFeeConfig,
  pakwayHouseConfig,
  onUpdateRiderProfile,
  onLogout,
}) => {
  const activeHubName = pakwayHouseConfig?.hubName?.trim() || 'PakWay House, Jallo';
  // Determine Rider's assigned city & KYC approval state
  const isRiderApproved = isRiderApprovedForPortal(rider);
  const hasSubmittedKycDocuments = hasRiderSubmittedKycDocs(rider);
  const hasConfiguredCity = Boolean(rider.city && rider.city.trim());
  const baseCityKey = hasConfiguredCity
    ? extractRiderBaseCity(rider.city)
    : '';
  const displayCityName = baseCityKey
    ? baseCityKey.charAt(0).toUpperCase() + baseCityKey.slice(1)
    : 'Lahore';

  const riderDisplayName =
    rider.fullName?.trim() || rider.email?.trim() || 'Rider Profile';
  const riderInitials = riderDisplayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join('') || 'R';

  // Active sub-page so ONLY ONE function is displayed per page (approved riders start on Step 1)
  const [subPage, setSubPage] = useState<RiderSubPage>('city-orders');
  const [isEditingGateKyc, setIsEditingGateKyc] = useState<boolean>(
    () => !hasSubmittedKycDocuments || rider.kycStatus === 'Rejected'
  );

  // Editable Rider Profile & KYC Form State
  const [riderProfileDraft, setRiderProfileDraft] = useState({
    fullName: rider.fullName || '',
    email: rider.email || '',
    phone: rider.phone || '',
    cnicNumber: rider.cnicNumber || '',
    homeAddress: rider.homeAddress || '',
    vehicleType: rider.vehicleType || 'motorcycle',
    vehicleModel: rider.vehicleModel || '',
    registrationPlate: rider.registrationPlate || '',
    cnicFrontUrl: rider.cnicFrontUrl || '',
      cnicFrontDataUrl: rider.cnicFrontDataUrl || '',
    cnicBackUrl: rider.cnicBackUrl || '',
      cnicBackDataUrl: rider.cnicBackDataUrl || '',
    licenseUrl: rider.licenseUrl || '',
      licenseDataUrl: rider.licenseDataUrl || '',
  });
  const [isSavingRiderProfile, setIsSavingRiderProfile] = useState(false);
  const [riderProfileError, setRiderProfileError] = useState('');
  const cnicFrontInputRef = useRef<HTMLInputElement | null>(null);
  const cnicBackInputRef = useRef<HTMLInputElement | null>(null);
  const licenseInputRef = useRef<HTMLInputElement | null>(null);
  const [payoutAccountDraft, setPayoutAccountDraft] = useState<RiderPayoutAccount>({
    method: rider.payoutAccount?.method || 'bank',
    accountTitle: rider.payoutAccount?.accountTitle || '',
    accountNumber: rider.payoutAccount?.accountNumber || '',
    bankName: rider.payoutAccount?.bankName || '',
  });
  const [savedPayoutAccount, setSavedPayoutAccount] = useState<RiderPayoutAccount | undefined>(rider.payoutAccount);
  const [savingPayoutAccount, setSavingPayoutAccount] = useState(false);
  const [payoutAccountError, setPayoutAccountError] = useState('');

  useEffect(() => {
    setRiderProfileDraft({
      fullName: rider.fullName || '',
      email: rider.email || '',
      phone: rider.phone || '',
      cnicNumber: rider.cnicNumber || '',
      homeAddress: rider.homeAddress || '',
      vehicleType: rider.vehicleType || 'motorcycle',
      vehicleModel: rider.vehicleModel || '',
      registrationPlate: rider.registrationPlate || '',
      cnicFrontUrl: rider.cnicFrontUrl || '',
      cnicFrontDataUrl: rider.cnicFrontDataUrl || '',
      cnicBackUrl: rider.cnicBackUrl || '',
      cnicBackDataUrl: rider.cnicBackDataUrl || '',
      licenseUrl: rider.licenseUrl || '',
      licenseDataUrl: rider.licenseDataUrl || '',
    });
    if (rider.kycStatus === 'Rejected') {
      setIsEditingGateKyc(true);
    }
    if (rider.payoutAccount) {
      setPayoutAccountDraft(rider.payoutAccount);
      setSavedPayoutAccount(rider.payoutAccount);
    }
  }, [rider]);

  const [inspectedOrderId, setInspectedOrderId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [claimingOrderId, setClaimingOrderId] = useState<string | null>(null);
  const [selectedRiderFeeTier, setSelectedRiderFeeTier] =
    useState<RiderServiceFeeTier>('regular-per-order');
  const [inlineOrderPriceInputs, setInlineOrderPriceInputs] = useState<
    Record<string, string>
  >({});
  const [previewImageModal, setPreviewImageModal] = useState<{
    title: string;
    fileName: string;
    dataUrl?: string;
  } | null>(null);
  const [riderWithdrawalRequests, setRiderWithdrawalRequests] = useState<RiderWithdrawalRequest[]>([]);

  useEffect(() => {
    if (!rider.uid) {
      setRiderWithdrawalRequests([]);
      return;
    }
    return subscribeToRiderWithdrawalsForRider(
      rider.uid,
      (items) => setRiderWithdrawalRequests(items),
      () => {}
    );
  }, [rider.uid]);

  // Strictly filter all orders so ONLY real Admin-approved orders in Rider's city are visible!
  const sharedApprovedOrders = orders.filter(
    (o) =>
      o.status !== 'Pending Admin Review' &&
      o.status !== 'Rejected by Admin' &&
      (isOrderEligibleForRiderMarketplace(o, rider.uid) ||
        (Boolean(rider.uid) && o.assignedRiderUid === rider.uid))
  );

  const cityOnlyOrders = hasConfiguredCity
    ? filterOrdersByRiderCity(sharedApprovedOrders, rider.city)
    : [];

  const myOrders = sharedApprovedOrders.filter(
    (order) => Boolean(rider.uid) && order.assignedRiderUid === rider.uid
  );
  const busy = myOrders.some((order) =>
    isActiveAssignedOrderForRider(order, rider.uid)
  );
  const visibleCityRequests = busy
    ? myOrders.filter((order) => isActiveAssignedOrderForRider(order, rider.uid))
    : cityOnlyOrders.filter((order) =>
        isOrderEligibleForRiderMarketplace(order, rider.uid)
      );
  const [withdrawing, setWithdrawing] = useState<string | null>(null);

  const assignedOrders = myOrders;
  const primaryCityOrder =
    assignedOrders.find((order) =>
      isActiveAssignedOrderForRider(order, rider.uid)
    ) || null;

  // Page 2 State: Active Deal ID in Live Chat
  const [activeChatOrderId, setActiveChatOrderId] = useState<string | null>(
    primaryCityOrder ? primaryCityOrder.id : null
  );

  const activeOrderObj =
    (activeChatOrderId
      ? assignedOrders.find(
          (order) =>
            order.id === activeChatOrderId &&
            isActiveAssignedOrderForRider(order, rider.uid)
        ) || primaryCityOrder
      : primaryCityOrder) || null;

  const inspectedRiderOrder =
    cityOnlyOrders.find((o) => o.id === inspectedOrderId) ||
    sharedApprovedOrders.find((o) => o.id === inspectedOrderId) ||
    null;

  // NOTE: Customer address details are NEVER exposed on the Rider Dashboard!
  const activeChatDeal = {
    buyerName: activeOrderObj ? orderCustomerName(activeOrderObj) : 'Customer',
    buyerLocation: activeOrderObj?.buyerCountry || 'Overseas',
    itemShortTitle: activeOrderObj
      ? activeOrderObj.title.split('(')[0].trim()
      : 'No Active Order',
    itemFullTitle: activeOrderObj?.title || 'No Active Order Selected',
    targetMarket: activeOrderObj?.targetMarket || 'Lahore',
    quantity: activeOrderObj?.quantity || 0,
    offerSent: Boolean(
      activeOrderObj?.riderQuotedProductPriceUSD ||
        activeOrderObj?.productAmountUSD ||
        activeOrderObj?.lockedPriceUSD
    ),
    lastSentTotalUSD: activeOrderObj?.lockedPriceUSD,
  };

  const chatMessages: ChatMessage[] = activeOrderObj?.chatMessages || [];
  const [chatInput, setChatInput] = useState<string>('');
  const [chatAttachmentDraft, setChatAttachmentDraft] = useState<UploadedDoc | null>(null);
  const [readingChatAttachment, setReadingChatAttachment] = useState(false);
  const chatFileInputRef = useRef<HTMLInputElement>(null);

  // Dynamic 5% Bill Generation Input (Negotiated Product Price in USD)
  const [negotiatedProductPriceInput, setNegotiatedProductPriceInput] =
    useState<string>('');

  const triggerToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 5500);
  };

  const handleSavePayoutAccount = async (event: React.FormEvent) => {
    event.preventDefault();
    setPayoutAccountError('');
    const account = {
      ...payoutAccountDraft,
      accountTitle: payoutAccountDraft.accountTitle.trim(),
      accountNumber: payoutAccountDraft.accountNumber.trim().replace(/\s+/g, ''),
      method: 'bank' as const,
      bankName: payoutAccountDraft.bankName?.trim(),
    };
    if (!account.accountTitle || account.accountTitle.length < 2 || !account.accountNumber || account.accountNumber.length < 6 || !account.bankName) {
      setPayoutAccountError('Enter bank name, account holder name and IBAN or account number.');
      return;
    }
    if (!rider.uid) {
      setPayoutAccountError('Your Rider account could not be verified. Sign in again and retry.');
      return;
    }
    setSavingPayoutAccount(true);
    try {
      const saved = await saveRiderPayoutAccount(rider.uid, account);
      setSavedPayoutAccount(saved);
      setPayoutAccountDraft(saved);
      triggerToast('Payout account saved securely.');
    } catch (error) {
      setPayoutAccountError(error instanceof Error ? error.message : 'Could not save payout account. Please retry.');
    } finally {
      setSavingPayoutAccount(false);
    }
  };

  const navigateToRiderPage = (targetPage: RiderSubPage) => {
    setSubPage(targetPage);
    window.scrollTo(0, 0);
  };

  // Live calculation of the 5% Bill Breakdown from Negotiated Product Price + Admin-Fixed Rider Service Fee
  const parsedProductPrice = parseFloat(negotiatedProductPriceInput);
  const validProductPrice =
    !Number.isNaN(parsedProductPrice) && parsedProductPrice >= 0
      ? parsedProductPrice
      : activeOrderObj?.riderQuotedProductPriceUSD ||
        activeOrderObj?.productAmountUSD ||
        0;

  const activeTier: RiderServiceFeeTier =
    activeOrderObj?.riderFeeTier || selectedRiderFeeTier || 'regular-per-order';
  const adminFixedRiderFeeUSD =
    activeTier === 'extra-full-day'
      ? riderFeeConfig.extraFullDayFeeUSD
      : riderFeeConfig.regularPerOrderFeeUSD;

  const billBreakdown = calculateDynamicRiderOffer(
    validProductPrice,
    adminFixedRiderFeeUSD
  );

  // =====================================================================
  // PAGE 1 -> PAGE 2 HANDLER: PICK ORDER & OPEN SEPARATE BUYER CHAT PAGE
  // (No automatic fake chat messages — starts clean!)
  // =====================================================================
  const handleClaimRequestAndOpenChatPage = async (order: SourcingOrder) => {
    if (claimingOrderId) return;
    if (!isRiderApproved) {
      triggerToast(
        rider.kycStatus === 'Rejected'
          ? 'Your Rider KYC was rejected. Please update your KYC details in Step 4 and wait for Admin approval.'
          : 'Your Rider account is awaiting Admin KYC approval. You can claim orders once Admin approves your KYC.'
      );
      return;
    }

    const user = auth.currentUser;
    if (!user) return;
    const needsClaim = order.assignedRiderUid !== user.uid;
    if (needsClaim && busy) {
      triggerToast('Finish your active order before claiming another.');
      return;
    }
    if (needsClaim) {
      setClaimingOrderId(order.id);
      try {
        await claimMarketplaceOrder(order.id, user, rider);
      } catch (error) {
        const code = (error as { code?: string }).code;
        triggerToast(code === 'permission-denied'
          ? 'Claim denied. Check your active order and KYC status, then refresh the marketplace.'
          : error instanceof Error ? error.message : 'Claim failed. Please try again.');

        return;
      } finally {
        setClaimingOrderId(null);
      }
    }

    setActiveChatOrderId(order.id);
    setSelectedRiderFeeTier(order.riderFeeTier || 'regular-per-order');
    setNegotiatedProductPriceInput(
      order.riderQuotedProductPriceUSD
        ? String(order.riderQuotedProductPriceUSD)
        : order.productAmountUSD
        ? String(order.productAmountUSD)
        : order.estimatedPriceUSD
        ? String(order.estimatedPriceUSD)
        : ''
    );

    setInspectedOrderId(null);
    setChatInput('');
    if (hasCustomerPaidForOrder(order)) {
      navigateToRiderPage('purchase-dispatch');
      return;
    }
    navigateToRiderPage('buyer-chat');
    triggerToast(
      `Opened chat with ${orderCustomerName(order)} for ${order.title}.`
    );
  };

  const [savingProductPrice, setSavingProductPrice] = useState(false);

  const saveFinalProductPrice = async (order: SourcingOrder, priceUSD: number) => {
    if (savingProductPrice) return;
    if (!isRiderApproved) {
      triggerToast('Admin KYC approval is required before locking product prices.');
      return;
    }
    const user = auth.currentUser;
    if (!user || user.uid !== order.assignedRiderUid) {
      triggerToast('Open an order assigned to you before locking its price.');
      return;
    }

    setSavingProductPrice(true);
    try {
      const savedPrice = await lockOrderProductPrice(order.id, user, priceUSD);
      setActiveChatOrderId(order.id);
      setNegotiatedProductPriceInput(String(savedPrice));
      triggerToast(`Product Price Final ($${savedPrice.toFixed(2)} USD) locked and sent to the customer.`);
    } catch (error) {
      const code = (error as { code?: string }).code;
      triggerToast(code === 'permission-denied'
        ? 'Firebase denied the price update. Check that this order is assigned to you and your Rider KYC is approved.'
        : error instanceof Error ? error.message : 'Could not save the product price. Please retry.');
    } finally {
      setSavingProductPrice(false);
    }
  };

  const handleSendInlineProductPrice = (order: SourcingOrder) => {
    const price = inlineOrderPriceInputs[order.id] ??
      order.riderQuotedProductPriceUSD ??
      order.productAmountUSD ??
      0;
    void saveFinalProductPrice(order, Number(price));
  };

  // =====================================================================
  // PAGE 2 HANDLERS: LIVE CHAT & PRODUCT PRICE QUOTE TO BUYER
  // =====================================================================
  const [sendingChat, setSendingChat] = useState(false);
  const [chatError, setChatError] = useState('');
  const chatFeed = useRef<HTMLDivElement>(null);
  const latestMessage = activeOrderObj?.chatMessages?.at(-1)?.id;
  React.useEffect(() => {
    if (chatFeed.current) chatFeed.current.scrollTop = chatFeed.current.scrollHeight;
  }, [latestMessage, subPage]);
  React.useEffect(() => {
    setChatError('');
    setChatInput('');
    setChatAttachmentDraft(null);
  }, [activeOrderObj?.id, activeOrderObj?.assignedRiderUid]);

  const handleChatImageSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setChatError('Attach a JPG, PNG or WebP image.');
      return;
    }
    setReadingChatAttachment(true);
    setChatError('');
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      if (!/^data:image\/(jpeg|png|webp);base64,/.test(dataUrl) || dataUrl.length > 300000) {
        throw new Error('Choose a smaller image for chat.');
      }
      setChatAttachmentDraft({
        name: file.name.slice(0, 200),
        size: file.size,
        type: dataUrl.slice(5, dataUrl.indexOf(';')),
        dataUrl,
        uploadedAt: new Date().toISOString(),
      });
    } catch (error) {
      setChatError(error instanceof Error ? error.message : 'Could not attach this image.');
    } finally {
      setReadingChatAttachment(false);
    }
  };

  const sendChat = async (prompt?: string) => {
    if (sendingChat) return;
    const order = activeOrderObj;
    if (!order?.assignedRiderUid) {
      setChatError('Open a claimed order to send a message.');
      return;
    }
    const text = (prompt ?? chatInput).trim();
    const attachment = prompt ? undefined : chatAttachmentDraft || undefined;
    if (!text && !attachment) return;
    setSendingChat(true);
    setChatError('');
    try {
      await sendOrderChatMessage(order.id, order.assignedRiderUid, {
        id: crypto.randomUUID?.() ?? Date.now() + '-' + Math.random().toString(36).slice(2), senderRole: 'rider', senderName: rider.fullName || 'Rider',
        text: text || 'Shared a photo', attachment,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });
      if (!prompt) {
        setChatInput('');
        setChatAttachmentDraft(null);
      }
    } catch (error) {
      setChatError(error instanceof Error ? error.message : 'Message could not be sent. Please retry.');
    } finally {
      setSendingChat(false);
    }
  };
  const handleSendChatMessage = (event: React.FormEvent) => {
    event.preventDefault();
    void sendChat();
  };

  const handleSendFinalProductOffer = () => {
    if (!activeOrderObj) {
      triggerToast('No active order selected.');
      return;
    }
    void saveFinalProductPrice(activeOrderObj, validProductPrice);
  };

  // =====================================================================
  // PAGE 3 HANDLERS: SHOP PURCHASE RECEIPT UPLOAD & CARGO HANDOVER
  // =====================================================================
  const riderCompletedStatuses = new Set([
    'Submitted to PakWay House',
    'Purchased & In Transit via GENX',
    'Delivered',
  ]);
  const completedRiderOrders = myOrders.filter((order) =>
    riderCompletedStatuses.has(order.status)
  );
  const handedOverOrders = myOrders.filter(
    (order) => order.status === 'Submitted to PakWay House'
  );
  const eligibleOrders = completedRiderOrders.filter(
    (order) => !order.withdrawal && (order.riderServiceFeeUSD || 0) > 0
  );
  const withdrawalHistory = completedRiderOrders.filter((order) => Boolean(order.withdrawal));
  const serviceCents = (order: SourcingOrder) => Math.round((order.riderServiceFeeUSD || 0) * 100);
  const earnedCents = completedRiderOrders.reduce((sum, order) => sum + serviceCents(order), 0);
  const availableCents = eligibleOrders.reduce((sum, order) => sum + serviceCents(order), 0);
  const withdrawalFeeCents = eligibleOrders.reduce(
    (sum, order) => sum + Math.round(serviceCents(order) / 20),
    0
  );
  const availableNetCents = availableCents - withdrawalFeeCents;
  const pendingNetCents = withdrawalHistory.reduce(
    (sum, order) => sum + (order.withdrawal?.status === 'Requested' ? order.withdrawal.netCents : 0),
    0
  );
  const paidNetCents = withdrawalHistory.reduce(
    (sum, order) => sum + (order.withdrawal?.status === 'Paid' ? order.withdrawal.netCents : 0),
    0
  );

  const kycInputClass =
    'w-full px-4 py-3 rounded-2xl bg-white/85 hover:bg-white border border-emerald-900/12 focus:border-emerald-600 focus:bg-white focus:ring-4 focus:ring-emerald-500/12 text-sm font-medium text-slate-900 placeholder:text-slate-400 transition-all outline-none shadow-2xs';

  const handleKycFileSelect = (
    field: 'cnicFrontUrl' | 'cnicBackUrl' | 'licenseUrl',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp', 'application/pdf'].includes(file.type)) {
      setRiderProfileError('Choose a JPG, PNG, WebP or PDF document.');
      return;
    }
    compressImageFileToDataUrl(file).then(dataUrl => {
      if (!dataUrl || dataUrl.length > 240000) { setRiderProfileError('Choose a smaller KYC file.'); return; }
      setRiderProfileDraft(prev => ({ ...prev, [field]: file.name, [field.replace('Url', 'DataUrl')]: dataUrl }));
    }).catch(() => setRiderProfileError('Could not read the KYC file.'));
  };

  const handleSaveRiderKycProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setRiderProfileError('');

    if (
      !riderProfileDraft.fullName.trim() ||
      !riderProfileDraft.phone.trim() ||
      !riderProfileDraft.cnicNumber.trim() ||
      !riderProfileDraft.homeAddress.trim()
    ) {
      setRiderProfileError(
        'Please complete your Full Name, Phone Number, CNIC Number, and Home Address.'
      );
      return;
    }

    if (
      !riderProfileDraft.cnicFrontUrl.trim() ||
      !riderProfileDraft.cnicBackUrl.trim() ||
      !riderProfileDraft.licenseUrl.trim()
    ) {
      setRiderProfileError(
        'All 3 KYC documents (CNIC Front, CNIC Back, and Driving License) must be uploaded before submitting for Admin approval.'
      );
      return;
    }

    setIsSavingRiderProfile(true);
    try {
      const documentsChanged = (['cnicFrontDataUrl', 'cnicBackDataUrl', 'licenseDataUrl'] as const)
        .some(key => riderProfileDraft[key] !== (rider[key] || ''));
      const updatedRider: RiderProfile = {
        ...rider,
        fullName: riderProfileDraft.fullName.trim(),
        email: riderProfileDraft.email.trim() || rider.email,
        phone: riderProfileDraft.phone.trim(),
        city: RIDER_CITY_HUB,
        cnicNumber: riderProfileDraft.cnicNumber.trim(),
        homeAddress: riderProfileDraft.homeAddress.trim(),
        vehicleType: riderProfileDraft.vehicleType as 'motorcycle' | 'car' | 'van',
        vehicleModel: riderProfileDraft.vehicleModel.trim() || undefined,
        registrationPlate: riderProfileDraft.registrationPlate.trim() || undefined,
        cnicFrontUrl: riderProfileDraft.cnicFrontUrl.trim(),
        cnicFrontDataUrl: riderProfileDraft.cnicFrontDataUrl || undefined,
        cnicBackUrl: riderProfileDraft.cnicBackUrl.trim(),
        cnicBackDataUrl: riderProfileDraft.cnicBackDataUrl || undefined,
        licenseUrl: riderProfileDraft.licenseUrl.trim(),
        licenseDataUrl: riderProfileDraft.licenseDataUrl || undefined,
        profileCompleted: true,
        kycStatus:
          rider.kycStatus === 'KYC Verified' && !documentsChanged
            ? 'KYC Verified'
            : 'Pending Verification',
      };
      await onUpdateRiderProfile?.(updatedRider);
      setIsEditingGateKyc(false);
      triggerToast(
        updatedRider.kycStatus === 'KYC Verified'
          ? 'Your Rider profile details have been updated.'
          : 'KYC details submitted! Access unlocks automatically once Admin verifies your account.'
      );
    } catch (err) {
      setRiderProfileError(
        err instanceof Error
          ? err.message
          : 'Could not save Rider KYC profile right now.'
      );
    } finally {
      setIsSavingRiderProfile(false);
    }
  };

  const renderRiderKycFormCard = (showStepOneShortcut: boolean) => {
    const kycUploadSlots: {
      field: 'cnicFrontUrl' | 'cnicBackUrl' | 'licenseUrl';
      ref: React.RefObject<HTMLInputElement | null>;
      label: string;
      placeholder: string;
    }[] = [
      {
        field: 'cnicFrontUrl',
        ref: cnicFrontInputRef,
        label: 'NADRA CNIC Front',
        placeholder: 'Upload CNIC Front',
      },
      {
        field: 'cnicBackUrl',
        ref: cnicBackInputRef,
        label: 'NADRA CNIC Back',
        placeholder: 'Upload CNIC Back',
      },
      {
        field: 'licenseUrl',
        ref: licenseInputRef,
        label: 'Driving License / Police Cert.',
        placeholder: 'Upload Driving License',
      },
    ];

    return (
      <div className="rounded-3xl liquid-glass-panel p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-900/10 pb-5">
          <div>
            <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900">
              Rider KYC &amp; Profile Verification
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              Provide accurate CNIC details, mobile number, home address, vehicle info, and all 3 KYC document scans for Admin review.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold ${
              rider.kycStatus === 'KYC Verified'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : rider.kycStatus === 'Rejected'
                ? 'bg-rose-50 border-rose-200 text-rose-700'
                : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{rider.kycStatus}</span>
          </span>
        </div>

        {riderProfileError && (
          <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs sm:text-sm font-medium text-rose-700 flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{riderProfileError}</span>
          </div>
        )}

        <form onSubmit={handleSaveRiderKycProfile} className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                Full Name (as per CNIC) <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="Enter your full name"
                value={riderProfileDraft.fullName}
                onChange={(e) =>
                  setRiderProfileDraft((prev) => ({
                    ...prev,
                    fullName: e.target.value,
                  }))
                }
                className={kycInputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                WhatsApp / Phone Number <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="e.g. 0300 1234567"
                value={riderProfileDraft.phone}
                onChange={(e) =>
                  setRiderProfileDraft((prev) => ({
                    ...prev,
                    phone: e.target.value,
                  }))
                }
                className={kycInputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                Email Address
              </label>
              <input
                type="email"
                placeholder="your.email@example.com"
                value={riderProfileDraft.email}
                onChange={(e) =>
                  setRiderProfileDraft((prev) => ({
                    ...prev,
                    email: e.target.value,
                  }))
                }
                className={kycInputClass}
              />
            </div>

            <div>
              <label htmlFor="rider-assigned-city" className="block text-xs font-semibold text-slate-700 mb-2">
                Assigned City
              </label>
              <input id="rider-assigned-city" readOnly value={RIDER_CITY_HUB} className={kycInputClass} />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                CNIC Number <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="35202-1234567-1"
                value={riderProfileDraft.cnicNumber}
                onChange={(e) =>
                  setRiderProfileDraft((prev) => ({
                    ...prev,
                    cnicNumber: e.target.value,
                  }))
                }
                className={`${kycInputClass} font-mono font-semibold`}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                Vehicle Type
              </label>
              <select
                value={riderProfileDraft.vehicleType}
                onChange={(e) =>
                  setRiderProfileDraft((prev) => ({
                    ...prev,
                    vehicleType: e.target.value as 'motorcycle' | 'car' | 'van',
                  }))
                }
                className={kycInputClass}
              >
                <option value="motorcycle">Motorcycle</option>
                <option value="car">Car</option>
                <option value="van">Cargo Van</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                Home Address <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="House no., street, area"
                autoComplete="street-address"
                maxLength={RIDER_ADDRESS_MAX_LENGTH}
                value={riderProfileDraft.homeAddress}
                onChange={(e) =>
                  setRiderProfileDraft((prev) => ({
                    ...prev,
                    homeAddress: e.target.value,
                  }))
                }
                className={kycInputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                Vehicle Model &amp; Plate
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  placeholder="Honda CD-70"
                  value={riderProfileDraft.vehicleModel}
                  onChange={(e) =>
                    setRiderProfileDraft((prev) => ({
                      ...prev,
                      vehicleModel: e.target.value,
                    }))
                  }
                  className={kycInputClass}
                />
                <input
                  type="text"
                  placeholder="LEB-24-4921"
                  value={riderProfileDraft.registrationPlate}
                  onChange={(e) =>
                    setRiderProfileDraft((prev) => ({
                      ...prev,
                      registrationPlate: e.target.value,
                    }))
                  }
                  className={`${kycInputClass} font-mono font-semibold`}
                />
              </div>
            </div>
          </div>

          {/* Mandatory KYC Document Uploads */}
          <div className="pt-4 border-t border-emerald-900/10 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                Mandatory KYC Document Scans <span className="text-rose-500">*</span>
              </span>
              <span className="text-[11px] text-slate-500">
                PNG, JPG, WEBP or PDF · Reviewed by PakWay Admin
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {kycUploadSlots.map((slot) => {
                const fileName = riderProfileDraft[slot.field];
                return (
                  <div key={slot.field}>
                    <input
                      ref={slot.ref}
                      type="file"
                      accept=".png,.jpg,.jpeg,.webp,.pdf"
                      className="hidden"
                      onChange={(e) => handleKycFileSelect(slot.field, e)}
                    />
                    <button
                      type="button"
                      onClick={() => slot.ref.current?.click()}
                      className={`w-full p-4 rounded-2xl border text-left transition-all cursor-pointer flex items-center justify-between gap-3 ${
                        fileName
                          ? 'bg-emerald-50/85 border-emerald-300/90 text-slate-900 shadow-xs'
                          : 'liquid-glass-well hover:bg-white/90 border-dashed border-emerald-900/20 text-slate-700'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-slate-500">
                          {slot.label}
                        </div>
                        <div className="text-xs font-bold truncate mt-0.5">
                          {fileName || slot.placeholder}
                        </div>
                      </div>
                      {fileName ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <Upload className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pt-2 flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={isSavingRiderProfile}
              className="px-6 py-3.5 rounded-2xl liquid-glass-btn-primary font-display text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-60"
            >
              {isSavingRiderProfile
                ? 'Saving KYC Profile...'
                : rider.kycStatus === 'KYC Verified'
                ? 'Save Rider Profile Changes'
                : 'Submit KYC Application for Admin Approval'}
            </button>

            {!isRiderApproved && hasSubmittedKycDocuments && rider.kycStatus !== 'Rejected' && (
              <button
                type="button"
                onClick={() => setIsEditingGateKyc(false)}
                className="px-5 py-3.5 rounded-2xl liquid-glass-btn-secondary text-xs font-semibold cursor-pointer"
              >
                Cancel Edit
              </button>
            )}

            {showStepOneShortcut && isRiderApproved && (
              <button
                type="button"
                onClick={() => navigateToRiderPage('city-orders')}
                className="px-5 py-3.5 rounded-2xl liquid-glass-btn-secondary text-xs font-semibold cursor-pointer"
              >
                Back to City Orders
              </button>
            )}
          </div>
        </form>
      </div>
    );
  };

  const stepNavigationItems: {
    id: RiderSubPage;
    stepNumber: string;
    title: string;
    subtitle: string;
    badge: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    {
      id: 'city-orders',
      stepNumber: '01',
      title: `${displayCityName} Orders`,
      subtitle: 'Browse local requests',
      badge: `${visibleCityRequests.length}`,
      icon: Store,
    },
    {
      id: 'buyer-chat',
      stepNumber: '02',
      title: 'Buyer Chat & Price',
      subtitle: 'Agree on the final price',
      badge: activeOrderObj ? orderCustomerName(activeOrderObj) : 'Idle',
      icon: MessageSquare,
    },
    {
      id: 'purchase-dispatch',
      stepNumber: '03',
      title: 'Purchase & Handover',
      subtitle: `Drop off at ${activeHubName}`,
      badge: activeOrderObj
        ? activeOrderObj.purchaseReceipt
          ? 'Ready'
          : 'Active'
        : handedOverOrders.length > 0
          ? 'Handover done'
          : '0',
      icon: Receipt,
    },
    {
      id: 'earnings-kyc',
      stepNumber: '04',
      title: 'Earnings & Withdraw',
      subtitle: 'Balance and payout requests',
      badge: `$${(earnedCents / 100).toFixed(0)}`,
      icon: Wallet,
    },
    {
      id: 'profile-kyc',
      stepNumber: '05',
      title: 'Profile & KYC',
      subtitle: 'Identity and verification',
      badge: rider.kycStatus === 'KYC Verified' ? 'Verified' : 'Review',
      icon: UserCheck,
    },
  ];

  // =========================================================================
  // MANDATORY LOCKED GATE: NO RIDER DASHBOARD ACCESS UNTIL KYC UPLOADED & ADMIN APPROVED
  // =========================================================================
  if (!isRiderApproved) {
    const showKycFormInGate =
      !hasSubmittedKycDocuments ||
      rider.kycStatus === 'Rejected' ||
      isEditingGateKyc;

    return (
      <div className="min-h-screen liquid-glass-canvas text-slate-900 font-sans relative overflow-x-hidden">
        <header className="sticky top-0 z-40 liquid-glass-navbar">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 h-20 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 shrink-0">
              <PakWayLogo size="md" />
              <div className="h-5 w-px bg-emerald-900/15 hidden sm:block" />
              <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full liquid-glass-subcard text-xs font-semibold text-slate-700">
                <Lock className="w-3.5 h-3.5 text-amber-600" />
                <span>Rider Verification Gate</span>
              </span>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <span
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-xs font-semibold ${
                  rider.kycStatus === 'Rejected'
                    ? 'bg-rose-50/90 border-rose-200 text-rose-700'
                    : 'bg-amber-50/90 border-amber-200 text-amber-800'
                }`}
              >
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span>{rider.kycStatus}</span>
              </span>
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl liquid-glass-btn-danger text-xs font-semibold cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </header>

        <AnimatePresence>
          {toastMessage && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="max-w-4xl mx-auto px-4 sm:px-6 pt-5"
            >
              <div className="px-4 py-3.5 rounded-2xl bg-slate-900 text-white shadow-lg flex items-center justify-between gap-4">
                <div className="flex items-center gap-2.5 text-xs sm:text-sm font-medium">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>{toastMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setToastMessage(null)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                  aria-label="Close notification"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <main className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-6">
          {/* Executive Status Banner */}
          <div className="rounded-3xl liquid-glass-emerald text-white p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
            <div className="space-y-2 max-w-2xl">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/15 border border-white/25 text-[11px] font-semibold tracking-wide text-amber-200">
                <Lock className="w-3.5 h-3.5" />
                <span>
                  {!hasSubmittedKycDocuments
                    ? 'Step 1 of 2 · KYC Submission Required'
                    : rider.kycStatus === 'Rejected'
                    ? 'KYC Rejected · Resubmission Required'
                    : 'Step 2 of 2 · Awaiting PakWay Admin Approval'}
                </span>
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
                {!hasSubmittedKycDocuments
                  ? 'Complete Rider KYC to Unlock Portal'
                  : rider.kycStatus === 'Rejected'
                  ? 'Update Your KYC Documents'
                  : 'Rider Portal Locked Pending Admin Review'}
              </h1>
              <p className="text-xs sm:text-sm text-emerald-50/90 leading-relaxed">
                {!hasSubmittedKycDocuments
                  ? 'Riders must complete identity verification (CNIC Front, CNIC Back, Driving License, phone, and home address) and receive Admin approval before accessing City Orders or Buyer Chat.'
                  : rider.kycStatus === 'Rejected'
                  ? 'Your previous KYC review was rejected by Admin. Correct your details and re-upload clear document scans below for approval.'
                  : 'Your KYC documents have been submitted to PakWay Admin. City Orders, Buyer Chat, Cargo Dispatch, and Earnings remain locked until Admin approves your account.'}
              </p>
            </div>

            <div className="shrink-0 rounded-2xl bg-white/15 border border-white/25 px-5 py-4 text-left sm:text-right">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-100/80">
                Account Status
              </div>
              <div className="font-display text-sm sm:text-base font-bold text-white mt-0.5">
                {!hasSubmittedKycDocuments ? 'KYC Incomplete' : rider.kycStatus}
              </div>
              <div className="text-[11px] text-emerald-200 mt-1">
                Auto-unlocks on Admin approval
              </div>
            </div>
          </div>

          {showKycFormInGate ? (
            renderRiderKycFormCard(false)
          ) : (
            <div className="rounded-3xl liquid-glass-panel p-6 sm:p-8 space-y-6">
              {/* 3-Step Approval Timeline */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="rounded-2xl bg-emerald-50/85 border border-emerald-200/80 p-4 space-y-1">
                  <div className="flex items-center gap-2 text-xs font-bold text-emerald-800">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>1. KYC Submitted</span>
                  </div>
                  <p className="text-xs text-slate-600">
                    CNIC, license &amp; hub details received.
                  </p>
                </div>

                <div className="rounded-2xl bg-amber-50/85 border border-amber-200/80 p-4 space-y-1">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                    <Clock className="w-4 h-4 text-amber-600" />
                    <span>2. Admin Review</span>
                  </div>
                  <p className="text-xs text-slate-600">
                    PakWay Admin is verifying your documents.
                  </p>
                </div>

                <div className="rounded-2xl liquid-glass-well p-4 space-y-1">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
                    <Lock className="w-4 h-4 text-slate-400" />
                    <span>3. Portal Unlocks</span>
                  </div>
                  <p className="text-xs text-slate-500">
                    City orders &amp; escrow payout access opens live.
                  </p>
                </div>
              </div>

              {/* Submitted Rider Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-emerald-900/10 text-xs">
                <div className="p-4 rounded-2xl liquid-glass-well space-y-1">
                  <span className="text-[11px] font-semibold text-slate-500 block">
                    Applicant &amp; Contact
                  </span>
                  <div className="font-bold text-slate-900">{riderDisplayName}</div>
                  <div className="text-slate-600 font-mono">
                    {rider.phone || 'Phone pending'}
                  </div>
                </div>

                <div className="p-4 rounded-2xl liquid-glass-well space-y-1">
                  <span className="text-[11px] font-semibold text-slate-500 block">
                    City Hub &amp; Vehicle
                  </span>
                  <div className="font-bold text-slate-900">
                    {rider.city || 'City Hub Pending'}
                  </div>
                  <div className="text-slate-600 capitalize">
                    {rider.vehicleType}
                    {rider.registrationPlate ? ` · ${rider.registrationPlate}` : ''}
                  </div>
                </div>

                <div className="p-4 rounded-2xl liquid-glass-well space-y-1">
                  <span className="text-[11px] font-semibold text-slate-500 block">
                    Uploaded KYC Files
                  </span>
                  <div className="text-slate-800 font-medium truncate">
                    Front: {rider.cnicFrontUrl || 'Missing'}
                  </div>
                  <div className="text-slate-800 font-medium truncate">
                    Back: {rider.cnicBackUrl || 'Missing'} · Lic: {rider.licenseUrl || 'Missing'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-emerald-900/10">
                <button
                  type="button"
                  onClick={() => setIsEditingGateKyc(true)}
                  className="px-5 py-2.5 rounded-2xl liquid-glass-btn-secondary text-xs font-semibold cursor-pointer"
                >
                  Edit / Update KYC Details
                </button>
                <span className="text-xs text-slate-500">
                  Keep this window open or log back in — dashboard opens once Admin approves.
                </span>
              </div>
            </div>
          )}
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen liquid-glass-canvas text-slate-900 font-sans relative overflow-x-hidden selection:bg-emerald-500/20 selection:text-emerald-950">
      {/* ================================================================= */}
      {/* TOP NAVIGATION BAR */}
      {/* ================================================================= */}
      <header className="sticky top-0 z-40 liquid-glass-navbar">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-20 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 shrink-0">
            <PakWayLogo size="md" />
            <div className="h-5 w-px bg-emerald-900/15 hidden sm:block" />
            <div className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full liquid-glass-subcard text-xs font-semibold text-slate-700 whitespace-nowrap">
              <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>{displayCityName} Hub</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => navigateToRiderPage('earnings-kyc')}
              className="hidden md:flex items-center gap-2.5 px-3.5 py-1.5 rounded-2xl liquid-glass-subcard hover:bg-white text-xs font-semibold text-slate-800 whitespace-nowrap cursor-pointer transition-all"
            >
              <div className="w-6 h-6 rounded-lg bg-emerald-700 text-white flex items-center justify-center font-mono text-[11px] font-bold shadow-2xs">
                {riderInitials}
              </div>
              <span className="font-bold text-slate-900">{riderDisplayName}</span>
            </button>

            <button
              type="button"
              onClick={() => navigateToRiderPage('profile-kyc')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-emerald-50/90 hover:bg-emerald-100/90 border border-emerald-200/80 text-xs font-semibold text-emerald-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              <span className="hidden sm:inline">KYC Verified</span>
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl liquid-glass-btn-danger text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span>Log Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* ================================================================= */}
      {/* TOAST FEEDBACK BANNER */}
      {/* ================================================================= */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="relative z-30 max-w-6xl mx-auto px-4 sm:px-6 pt-5"
          >
            <div className="px-4 py-3.5 rounded-2xl bg-slate-900/95 text-white shadow-lg flex items-center justify-between gap-4 border border-white/10">
              <div className="flex items-center gap-2.5 text-xs sm:text-sm font-medium">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{toastMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => setToastMessage(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
                aria-label="Close notification"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* STEP-BY-STEP WORKSPACE */}
      {/* ================================================================= */}
      <main className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-8">
        <nav
          aria-label="Rider Portal Pages"
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 rounded-3xl liquid-glass-panel p-2"
        >
          {stepNavigationItems.map((item) => {
            const Icon = item.icon;
            const isActive = subPage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                aria-label={`${item.stepNumber} ${item.title}, ${item.subtitle}, ${item.badge}`}
                onClick={() => navigateToRiderPage(item.id)}
                className={`group flex min-w-0 flex-col items-stretch rounded-2xl p-3 text-left sm:px-4 sm:py-3.5 cursor-pointer transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 ${
                  isActive
                    ? 'liquid-glass-emerald text-white'
                    : 'liquid-glass-subcard text-slate-900 hover:bg-white/90 hover:border-emerald-300/80'
                }`}
              >
                <span className="flex items-center gap-2">
                  <span
                    className={`grid size-7 shrink-0 place-items-center rounded-xl sm:size-8 ${
                      isActive ? 'bg-white/20 text-emerald-100' : 'liquid-glass-orb text-emerald-800'
                    }`}
                  >
                    <Icon className="size-4 sm:size-[18px]" />
                  </span>
                  <span className={`hidden shrink-0 sm:inline text-[10px] font-bold tracking-[0.12em] ${isActive ? 'text-emerald-200' : 'text-slate-500'}`}>
                    STEP {item.stepNumber}
                  </span>
                  <span
                    title={item.badge}
                    className={`ml-auto min-w-0 truncate rounded-full px-2.5 py-0.5 text-center text-[11px] font-semibold leading-4 tabular-nums ${
                      isActive
                        ? 'bg-white/20 text-white'
                        : 'bg-white/90 text-slate-700 ring-1 ring-inset ring-emerald-900/12'
                    }`}
                  >
                    {item.badge}
                  </span>
                </span>
                <span className="mt-2 font-display text-[13px] font-bold leading-snug sm:text-[15px]">
                  {item.title}
                </span>
                <span className={`mt-0.5 hidden text-xs leading-4 sm:block ${isActive ? 'text-emerald-100/90' : 'text-slate-600'}`}>
                  {item.subtitle}
                </span>
              </button>
            );
          })}
        </nav>

        {/* =============================================================== */}
        {/* PAGE 1: 'city-orders' (ONLY AVAILABLE ORDERS IN RIDER'S CITY) */}
        {/* =============================================================== */}
        {subPage === 'city-orders' && (
          <motion.section
            key="rider-page-city-orders"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            aria-label={`Available ${displayCityName} Orders Page`}
            className="space-y-6"
          >
            {/* Clean Uncluttered Page 1 Header */}
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-emerald-900/10 pb-5">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700">
                  <Store className="w-3.5 h-3.5" />
                  <span>Step 1 · City Marketplace · Addresses Protected</span>
                </div>
                <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
                  Available Orders in {displayCityName}
                </h1>
              </div>

              <span className="inline-flex items-center gap-2 px-4 py-2 rounded-full liquid-glass-subcard text-xs font-semibold text-slate-700 self-start sm:self-auto">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>{busy ? 'Active assignment' : visibleCityRequests.length + ' available requests'}</span>
              </span>
            </div>

            {/* Clean List of City Orders */}
            <div className="grid grid-cols-1 gap-5">
              {visibleCityRequests.length === 0 ? (
                <div className="rounded-3xl liquid-glass-panel p-12 text-center space-y-3">
                  <div className="w-14 h-14 rounded-2xl liquid-glass-orb flex items-center justify-center mx-auto">
                    <Store className="w-7 h-7 text-emerald-600" />
                  </div>
                  <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900">
                    No Approved {displayCityName} Orders Yet
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
                    When an overseas Buyer submits a {displayCityName} sourcing request and PakWay Admin approves it, it will appear here in real time.
                  </p>
                </div>
              ) : (
                visibleCityRequests.map((order) => {
                  const isClaimed = Boolean(rider.uid) && order.assignedRiderUid === rider.uid;
                  const orderItems = getSourceRequestItems(order);
                  const autoTierInfo = resolveOrderAutomaticRiderTier(
                    order,
                    riderFeeConfig
                  );
                  const firstAttachedImg =
                    orderItems.find((i) => i.sourceImage)?.sourceImage ||
                    order.sourceImage;
                  const itemLinks = orderItems
                    .map((i) => ({ title: i.title, url: sanitizeSafeHttpUrl(i.productUrl) }))
                    .filter((entry): entry is { title: string; url: string } => Boolean(entry.url));
                  const inlinePriceValue =
                    inlineOrderPriceInputs[order.id] ??
                    (order.riderQuotedProductPriceUSD
                      ? String(order.riderQuotedProductPriceUSD)
                      : order.productAmountUSD
                      ? String(order.productAmountUSD)
                      : '');

                  return (
                    <div
                      key={order.id} data-testid={`order-${order.id}`}
                      className="rounded-3xl liquid-glass-card p-6 sm:p-7 space-y-5"
                    >
                      {/* Clean Header Meta Strip */}
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-900/10 pb-4">
                        <div className="flex flex-wrap items-center gap-2.5 text-xs">
                          <span title={orderCustomerName(order)} className="px-3 py-1 rounded-xl bg-emerald-900 text-white font-mono font-bold max-w-full truncate shadow-2xs">
                            {orderCustomerName(order)}
                          </span>
                          <span className="text-slate-500 font-medium">
                            {order.createdAt}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                            <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                            <span>{order.targetMarket}</span>
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-3 py-1 rounded-full text-[11px] font-semibold border ${
                              autoTierInfo.tier === 'extra-full-day'
                                ? 'bg-amber-50/90 border-amber-200/80 text-amber-800'
                                : 'bg-emerald-50/90 border-emerald-200/80 text-emerald-800'
                            }`}
                          >
                            {autoTierInfo.tierTitle} · $
                            {autoTierInfo.riderFeeUSD.toFixed(2)}
                          </span>
                          <span className="inline-flex items-center px-3 py-1 rounded-full liquid-glass-well text-[11px] font-semibold text-slate-700">
                            {order.riderQuotedProductPriceUSD
                              ? `Final: $${order.riderQuotedProductPriceUSD.toFixed(2)} USD`
                              : isClaimed
                              ? 'Active in Chat'
                              : 'Ready for Quote'}
                          </span>
                        </div>
                      </div>

                      {/* Clean Product Overview + Primary Controls */}
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                        <div className="space-y-2.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            {orderItems.map((it, idx) => (
                              <span
                                key={it.id || idx}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl liquid-glass-well text-[11px] font-semibold text-slate-800"
                              >
                                <span className="font-mono text-emerald-700 font-bold">
                                  #{idx + 1}
                                </span>
                                <span>
                                  {it.productType || 'Product'}: {it.title}
                                </span>
                                <span className="text-slate-500 font-mono">
                                  ×{it.quantity || 1}
                                </span>
                                {it.priceKnown && typeof it.estimatedPriceUSD === 'number' && (
                                  <span className="text-emerald-800 font-bold">
                                    Buyer estimate: ${formatSourceRequestPrice(it.estimatedPriceUSD)}
                                  </span>
                                )}
                              </span>
                            ))}
                            {firstAttachedImg && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewImageModal({
                                    title: order.title,
                                    fileName: firstAttachedImg.name,
                                    dataUrl: firstAttachedImg.dataUrl,
                                  })
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-50/90 hover:bg-emerald-100 border border-emerald-200/80 text-[11px] font-semibold text-emerald-800 cursor-pointer transition-colors"
                              >
                                <ImageIcon className="w-3.5 h-3.5 text-emerald-600" />
                                <span>View Reference Image</span>
                              </button>
                            )}
                            {itemLinks.map((entry, linkIdx) => (
                              <a
                                key={`${entry.url}-${linkIdx}`}
                                href={entry.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-white/90 hover:bg-emerald-50 border border-emerald-200/80 text-[11px] font-semibold text-emerald-700 transition-colors"
                              >
                                <Link2 className="w-3.5 h-3.5" />
                                <span>{itemLinks.length > 1 ? `Link #${linkIdx + 1}` : 'Product Link'}</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            ))}
                          </div>

                          <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900">
                            {order.title}
                          </h2>

                          <p className="text-xs sm:text-sm text-slate-600 line-clamp-2 leading-relaxed">
                            {orderItems
                              .map(
                                (it, i) =>
                                  `Item #${i + 1} (${it.productType || 'Item'}): ${it.details}`
                              )
                              .join(' · ')}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setInspectedOrderId(order.id)}
                            className="px-4 py-2.5 rounded-2xl liquid-glass-btn-secondary font-display text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                          >
                            <Eye className="w-4 h-4 text-slate-500 shrink-0" />
                            <span>Order Detail</span>
                          </button>

                          <button
                            type="button"
                            disabled={!isRiderApproved || Boolean(claimingOrderId)}
                            onClick={() =>
                              handleClaimRequestAndOpenChatPage(order)
                            }
                            className={`px-5 py-2.5 rounded-2xl font-display text-xs sm:text-sm font-semibold transition-all inline-flex items-center gap-2 ${
                              isRiderApproved
                                ? 'liquid-glass-btn-primary text-white cursor-pointer'
                                : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                            }`}
                          >
                            {isRiderApproved ? (
                              <MessageSquare className="w-4 h-4 shrink-0" />
                            ) : (
                              <Lock className="w-4 h-4 shrink-0" />
                            )}
                            <span>
                              {claimingOrderId === order.id ? 'Claiming…' : isClaimed
                                ? (hasCustomerPaidForOrder(order) ? 'Open Purchase & Handover' : 'Open Buyer Chat →')
                                : 'Claim & Open Chat'}
                            </span>
                          </button>
                        </div>
                      </div>

                      {/* Clean Bottom Price / Handover Action Footer */}
                      {!isClaimed ? null : hasCustomerPaidForOrder(order) ? (
                        <RiderPurchaseSteps key={order.id} order={order} pakwayHouseConfig={pakwayHouseConfig} />
                      ) : isRiderProductPriceLocked(order) ? (
                        <div className="rounded-2xl liquid-glass-well px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="space-y-0.5 max-w-md">
                            <div className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                              <Lock className="w-3.5 h-3.5 text-emerald-700" />
                              <span>Product Price Final Locked</span>
                            </div>
                            <p className="text-xs text-slate-600">
                              Price is locked and sent to the Buyer — awaiting escrow deposit.
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                            <div className="px-4 py-2 rounded-xl bg-white/95 border border-emerald-200/90 font-mono text-sm font-bold text-slate-900">
                              $
                              {(
                                order.riderQuotedProductPriceUSD ||
                                order.productAmountUSD ||
                                0
                              ).toFixed(2)}{' '}
                              USD
                            </div>
                            <span className="px-3.5 py-2 rounded-xl bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Locked</span>
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="rounded-2xl liquid-glass-well px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div className="space-y-0.5 max-w-md">
                            <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                              <DollarSign className="w-3.5 h-3.5 text-emerald-600" />
                              <span>Set Product Price Final ($ USD)</span>
                            </div>
                            <p className="text-xs text-slate-500">
                              Enter confirmed shop product cost and lock it for Customer payment.
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                            <div className="relative w-44">
                              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-xs font-bold text-slate-500">
                                $ USD
                              </span>
                              <input
                                type="number"
                                min="1"
                                step="0.01"
                                aria-label={`Product Price in USD for ${orderCustomerName(order)} · ${order.title}`}
                                placeholder="0.00"
                                value={inlinePriceValue}
                                onChange={(e) =>
                                  setInlineOrderPriceInputs((prev) => ({
                                    ...prev,
                                    [order.id]: e.target.value,
                                  }))
                                }
                                className="w-full pl-14 pr-3 py-2.5 rounded-2xl bg-white/95 border border-emerald-900/15 focus:border-emerald-600 focus:ring-4 focus:ring-emerald-500/12 font-mono text-sm font-bold text-slate-900 outline-none transition-all"
                              />
                            </div>

                            <button
                              type="button"
                              disabled={!isRiderApproved || savingProductPrice}
                              onClick={() => handleSendInlineProductPrice(order)}
                              className="px-4 py-2.5 rounded-2xl liquid-glass-btn-primary font-display text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              <span>Lock Product Price</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </motion.section>
        )}

        {/* =============================================================== */}
        {/* PAGE 2: 'buyer-chat' (SEPARATE LIVE CHAT & PRODUCT PRICE PAGE) */}
        {/* =============================================================== */}
        {subPage === 'buyer-chat' && (
          <motion.section
            key="rider-page-buyer-chat"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            aria-label="Live Buyer Chat and Fixed Product Price Page"
            className="space-y-6"
          >
            {/* Clean Breadcrumb Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => navigateToRiderPage('city-orders')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl liquid-glass-btn-secondary text-xs font-semibold cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-emerald-600" />
                <span>Back to {displayCityName} Orders</span>
              </button>

              <button
                type="button"
                onClick={() => navigateToRiderPage('purchase-dispatch')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl liquid-glass-subcard hover:bg-white text-xs font-semibold text-emerald-800 cursor-pointer transition-colors"
              >
                <span>Step 3 · Purchase &amp; Handover</span>
                <ArrowRight className="w-3.5 h-3.5 text-emerald-700" />
              </button>
            </div>

            {/* Clean Order Header Strip */}
            <div className="rounded-3xl liquid-glass-panel p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
              <div className="space-y-2 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="px-3 py-1 rounded-full bg-amber-50/90 border border-amber-200/80 font-semibold text-amber-800">
                    Step 2 · Buyer Chat &amp; Rate Lock
                  </span>
                  <span className="font-mono font-semibold text-slate-600 wrap-anywhere">
                    {activeChatDeal.buyerName} · {activeChatDeal.targetMarket} (Qty {activeChatDeal.quantity})
                  </span>
                </div>
                <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
                  {activeChatDeal.itemFullTitle}
                </h1>
                {activeOrderObj && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {(activeOrderObj.items && activeOrderObj.items.length > 0
                      ? activeOrderObj.items
                      : [
                          {
                            id: 'active-item-1',
                            productType: 'Sourcing Item',
                            title: activeOrderObj.title,
                            details: activeOrderObj.description,
                            targetMarket: activeOrderObj.targetMarket,
                            quantity: activeOrderObj.quantity,
                            priceKnown: false,
                          },
                        ]
                    ).map((it, idx) => (
                      <span
                        key={it.id || idx}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl liquid-glass-well text-xs font-medium text-slate-800"
                      >
                        <span className="font-mono font-bold text-emerald-700">
                          #{idx + 1}
                        </span>
                        <span>
                          {it.productType}: {it.title}
                        </span>
                        <span className="text-slate-500 font-mono">
                          ×{it.quantity || 1}
                        </span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                {activeOrderObj && (
                  <button
                    type="button"
                    onClick={() => setInspectedOrderId(activeOrderObj.id)}
                    className="px-4 py-2.5 rounded-2xl liquid-glass-btn-secondary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 text-slate-500" />
                    <span>Order Detail</span>
                  </button>
                )}

                {(activeOrderObj?.sourceImage ||
                  activeOrderObj?.items?.find((i) => i.sourceImage)?.sourceImage) && (
                  <button
                    type="button"
                    onClick={() => {
                      const img =
                        activeOrderObj?.items?.find((i) => i.sourceImage)
                          ?.sourceImage || activeOrderObj?.sourceImage;
                      if (img) {
                        setPreviewImageModal({
                          title: activeChatDeal.itemFullTitle,
                          fileName: img.name,
                          dataUrl: img.dataUrl,
                        });
                      }
                    }}
                    className="px-3.5 py-2.5 rounded-2xl bg-emerald-50/90 hover:bg-emerald-100 border border-emerald-200/80 text-xs font-semibold text-emerald-800 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-emerald-600" />
                    <span>View Image</span>
                  </button>
                )}

                <div className="text-left sm:text-right pl-3 border-l border-emerald-900/12">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Product Price Final
                  </div>
                  <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    ${billBreakdown.productPriceUSD.toFixed(2)} USD
                  </div>
                </div>
              </div>
            </div>

            {/* Dedicated 12-Col Chat & Quote Layout */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left 7 Cols: Live Chat Panel */}
              <div className="lg:col-span-7 rounded-3xl liquid-glass-panel overflow-hidden flex flex-col">
                <div className="px-6 py-4 bg-white/75 border-b border-emerald-900/10 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="relative shrink-0">
                      <div className="w-10 h-10 rounded-full bg-emerald-800 text-white font-display text-sm font-bold flex items-center justify-center shadow-xs">
                        {(activeChatDeal.buyerName || 'B').charAt(0).toUpperCase()}
                      </div>
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white absolute bottom-0 right-0" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 truncate">
                          {activeChatDeal.buyerName}
                        </h2>
                        <span className="text-[11px] font-medium text-slate-400 shrink-0">
                          · {activeChatDeal.buyerLocation}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 truncate">
                        Negotiate item specs &amp; shop rate for {activeChatDeal.itemFullTitle}
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50/90 border border-emerald-200/70 text-[11px] font-semibold text-emerald-800 shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    <span>{displayCityName} Live</span>
                  </span>
                </div>

                {/* Chat Message Feed */}
                <div ref={chatFeed} role="log" aria-label="Order conversation" className="h-[clamp(19rem,45vh,32rem)] overflow-y-auto bg-emerald-50/35 p-5 sm:p-6 space-y-4">
                  {chatMessages.length === 0 ? (
                    <div className="rounded-3xl liquid-glass-card p-7 text-center space-y-2.5 my-4">
                      <div className="w-11 h-11 rounded-2xl liquid-glass-orb text-emerald-700 flex items-center justify-center mx-auto">
                        <MessageSquare className="w-5 h-5" />
                      </div>
                      <div className="font-display text-sm sm:text-base font-bold text-slate-900">
                        Start Messaging Your Buyer
                      </div>
                      <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                        Confirm shop availability and exact pricing here, then lock the shop rate on the right panel.
                      </p>
                    </div>
                  ) : (
                    chatMessages.map((msg) => {
                      const isRider = msg.senderRole === 'rider';
                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${
                            isRider ? 'items-end' : 'items-start'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mb-1 px-1">
                            <span className="font-semibold text-slate-700">
                              {isRider ? 'You (Rider)' : msg.senderName}
                            </span>
                            <span>·</span>
                            <span>{msg.timestamp}</span>
                          </div>
                          <div
                            className={`max-w-[82%] rounded-2xl px-4 py-3 text-xs sm:text-sm leading-relaxed ${
                              isRider
                                ? 'bg-emerald-800 text-white rounded-br-sm shadow-sm'
                                : 'bg-white/95 border border-emerald-900/12 text-slate-800 rounded-bl-sm shadow-2xs'
                            }`}
                          >
                            <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                            {msg.attachment?.dataUrl?.startsWith('data:image/') && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewImageModal({
                                    title: isRider ? 'Rider Shared Image' : 'Buyer Shared Image',
                                    fileName: msg.attachment!.name,
                                    dataUrl: msg.attachment!.dataUrl,
                                  })
                                }
                                className="mt-2.5 block rounded-xl overflow-hidden border border-black/10 cursor-pointer"
                              >
                                <img
                                  src={msg.attachment.dataUrl}
                                  alt={msg.attachment.name}
                                  className="max-h-48 w-auto object-contain bg-slate-100"
                                />
                              </button>
                            )}
                            {msg.proposedPriceUSD !== undefined && (
                              <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white/15 border border-white/25 font-mono text-xs font-bold text-emerald-100 tabular-nums">
                                <span>
                                  Fixed Rate Sent: ${msg.proposedPriceUSD.toFixed(2)} USD
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Message Composer */}
                {chatError && <p role="alert" className="px-5 py-2 text-xs font-semibold text-rose-700 bg-rose-50 border-t border-rose-100">{chatError}</p>}
                <div className="p-4 bg-white/75 border-t border-emerald-900/10 space-y-2.5">
                  {chatAttachmentDraft && (
                    <div className="flex items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900">
                      <span className="flex min-w-0 items-center gap-2 truncate"><ImageIcon className="size-4 shrink-0 text-emerald-700" />Attached: {chatAttachmentDraft.name}</span>
                      <button type="button" onClick={() => setChatAttachmentDraft(null)} className="shrink-0 cursor-pointer text-rose-700">Remove</button>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      'Item verified available in Lahore market',
                      'Checking shop rate — sharing final USD price shortly',
                      'Please confirm preferred size or color',
                    ].map((quickReply) => (
                      <button
                        key={quickReply}
                        type="button"
                        disabled={sendingChat}
                        onClick={() => setChatInput(quickReply)}
                        className="px-3 py-1 rounded-full liquid-glass-well hover:bg-emerald-50 text-[11px] font-medium text-slate-600 hover:text-emerald-800 transition-colors cursor-pointer"
                      >
                        {quickReply}
                      </button>
                    ))}
                  </div>
                  <form
                    onSubmit={handleSendChatMessage}
                    className="flex items-center gap-2 bg-white/90 border border-emerald-900/15 focus-within:bg-white focus-within:border-emerald-600 focus-within:ring-4 focus-within:ring-emerald-500/10 rounded-2xl p-1.5 transition-all"
                  >
                    <input ref={chatFileInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={handleChatImageSelect} className="hidden" />
                    <button
                      type="button"
                      disabled={sendingChat || readingChatAttachment}
                      onClick={() => chatFileInputRef.current?.click()}
                      aria-label="Attach photo in chat"
                      title="Attach photo"
                      className="shrink-0 rounded-xl border border-emerald-900/12 bg-white p-2.5 text-slate-600 transition-colors hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-60"
                    >
                      {readingChatAttachment ? <RefreshCw className="size-4 animate-spin" /> : <ImageIcon className="size-4" />}
                    </button>
                    <input
                      type="text"
                      disabled={sendingChat || readingChatAttachment}
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      placeholder="Message your buyer…"
                      aria-label="Chat message to buyer"
                      className="flex-1 px-3 py-2 bg-transparent text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none"
                    />
                    <button
                      type="submit"
                      disabled={sendingChat || readingChatAttachment || (!chatInput.trim() && !chatAttachmentDraft)}
                      className="px-4 py-2.5 rounded-xl liquid-glass-btn-primary disabled:opacity-60 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Send</span>
                    </button>
                  </form>
                </div>
              </div>

              {/* Right 5 Cols: Rate Lock / Payment Handover Card */}
              <div className="lg:col-span-5 rounded-3xl liquid-glass-panel p-6 space-y-5">
                {activeOrderObj && hasCustomerPaidForOrder(activeOrderObj) ? (
                  <RiderPurchaseSteps key={activeOrderObj.id} order={activeOrderObj} pakwayHouseConfig={pakwayHouseConfig} />
                ) : activeOrderObj &&
                  isRiderProductPriceLocked(activeOrderObj) ? (
                  <>
                    <div className="border-b border-emerald-900/10 pb-4 space-y-1">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                        <Lock className="w-3.5 h-3.5" />
                        <span>Rate Locked (Not Editable)</span>
                      </span>
                      <h2 className="font-display text-lg font-bold text-slate-900">
                        Product Price Locked for Buyer
                      </h2>
                      <p className="text-xs text-slate-500 leading-relaxed">
                        Final product rate is sent and locked. Once Admin verifies the payment, send the vendor details and proof to arrange the purchase.
                      </p>
                    </div>

                    <div className="p-4 rounded-2xl bg-emerald-50/85 border border-emerald-200/80 flex items-center justify-between">
                      <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900">
                        <Lock className="w-4 h-4 text-emerald-700" />
                        <span>Locked Product Price</span>
                      </div>
                      <span className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                        $
                        {(
                          activeOrderObj.riderQuotedProductPriceUSD ||
                          activeOrderObj.productAmountUSD ||
                          0
                        ).toFixed(2)}{' '}
                        USD
                      </span>
                    </div>

                    <div className="rounded-2xl liquid-glass-well p-4 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between font-mono text-slate-600">
                        <span className="font-sans">Rider Service Fee:</span>
                        <span className="font-bold text-slate-800">
                          +${billBreakdown.fixedRiderFeeUSD.toFixed(2)} USD
                        </span>
                      </div>
                      <div className="flex items-center justify-between font-mono text-slate-600">
                        <span className="font-sans">
                          PKR Equivalent (1 USD = 278 PKR):
                        </span>
                        <span className="font-bold text-slate-800">
                          Rs{' '}
                          {Math.round(
                            (activeOrderObj.riderQuotedProductPriceUSD ||
                              activeOrderObj.productAmountUSD ||
                              0) * PKR_PER_USD
                          ).toLocaleString()}{' '}
                          PKR
                        </span>
                      </div>
                    </div>

                    <div className="w-full py-3.5 px-5 rounded-2xl liquid-glass-emerald text-white font-display text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 select-none">
                      <Lock className="w-4 h-4 text-emerald-200 shrink-0" />
                      <span>
                        Price Locked ($
                        {(
                          activeOrderObj.riderQuotedProductPriceUSD ||
                          activeOrderObj.productAmountUSD ||
                          0
                        ).toFixed(2)}{' '}
                        USD)
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="border-b border-emerald-900/10 pb-4 space-y-1">
                      <span className="text-xs font-semibold text-emerald-700 block">
                        Final Shop Product Rate
                      </span>
                      <h2 className="font-display text-lg font-bold text-slate-900">
                        Lock Product Price for Customer
                      </h2>
                      <p className="text-xs text-slate-500 leading-relaxed">
                        Enter the confirmed shop <strong>Product Price ($ USD)</strong> and lock it so the Customer can pay.
                      </p>
                    </div>

                    <div className="space-y-2">
                      <label
                        htmlFor="negotiated-product-price-input"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        Product Price Final ($ USD){' '}
                        <span className="text-rose-500">*</span>
                      </label>
                      <div className="relative">
                        <DollarSign className="w-4 h-4 text-emerald-600 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          id="negotiated-product-price-input"
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="0.00"
                          value={negotiatedProductPriceInput}
                          onChange={(e) =>
                            setNegotiatedProductPriceInput(e.target.value)
                          }
                          className="w-full pl-9 pr-4 py-3 rounded-2xl bg-white/90 focus:bg-white border border-emerald-900/15 focus:border-emerald-600 focus:ring-4 focus:ring-emerald-500/12 font-mono text-lg font-bold text-slate-900 tabular-nums transition-all outline-none"
                        />
                      </div>
                    </div>

                    <div className="rounded-2xl liquid-glass-well p-4 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between font-mono">
                        <span className="font-sans font-semibold text-slate-700">
                          Product Price Final:
                        </span>
                        <span className="text-base font-bold text-slate-900">
                          ${billBreakdown.productPriceUSD.toFixed(2)} USD
                        </span>
                      </div>
                      <div className="flex items-center justify-between font-mono text-slate-600">
                        <span className="font-sans">
                          Auto-Applied Rider Fee:
                        </span>
                        <span className="font-bold text-slate-800">
                          ${billBreakdown.fixedRiderFeeUSD.toFixed(2)} USD
                        </span>
                      </div>
                      <div className="flex items-center justify-between font-mono text-slate-600">
                        <span className="font-sans">
                          PKR Equivalent (1 USD = 278 PKR):
                        </span>
                        <span className="font-bold text-slate-800">
                          Rs{' '}
                          {Math.round(
                            billBreakdown.productPriceUSD * PKR_PER_USD
                          ).toLocaleString()}{' '}
                          PKR
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={savingProductPrice}
                      onClick={handleSendFinalProductOffer}
                      className="w-full py-3.5 px-5 rounded-2xl liquid-glass-btn-primary font-display text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>
                        Lock Product Price Final
                        {billBreakdown.productPriceUSD > 0
                          ? ` ($${billBreakdown.productPriceUSD.toFixed(2)} USD)`
                          : ''}
                      </span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </motion.section>
        )}

        {/* =============================================================== */}
        {/* PAGE 3: 'purchase-dispatch' (SEPARATE ESCROW & RECEIPT PAGE) */}
        {/* =============================================================== */}
        {subPage === 'purchase-dispatch' && (
          <motion.section
            key="rider-page-purchase-dispatch"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            aria-label="Purchase and PakWay House Handover"
            className="space-y-6"
          >
            {/* Clean Breadcrumb Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => navigateToRiderPage('buyer-chat')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl liquid-glass-btn-secondary text-xs font-semibold cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-emerald-600" />
                <span>Back to Buyer Chat &amp; Rate Lock</span>
              </button>

              <button
                type="button"
                onClick={() => navigateToRiderPage('earnings-kyc')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl liquid-glass-subcard hover:bg-white text-xs font-semibold text-emerald-800 cursor-pointer transition-colors"
              >
                <span>Step 4 · Earnings &amp; Withdrawals</span>
                <ArrowRight className="w-3.5 h-3.5 text-emerald-700" />
              </button>
            </div>

            {/* Executive Emerald Liquid Glass Banner */}
            <div className="rounded-3xl liquid-glass-emerald text-white p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="space-y-2 max-w-2xl">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/15 border border-white/25 text-[11px] font-semibold text-emerald-100">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Step 3 · Product Funds &amp; Handover</span>
                </div>
                <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
                  Purchase &amp; {activeHubName} Handover
                </h1>
                <p className="text-xs sm:text-sm text-emerald-50/90 leading-relaxed">
                  Send the vendor details and proof to Admin. Once Admin pays the vendor, record the purchase and deliver the parcel to {activeHubName}.
                </p>
              </div>

              <div className="rounded-2xl bg-white/15 border border-white/25 px-5 py-4 text-left md:text-right shrink-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-100/80">
                  Product &amp; service subtotal
                </div>
                <div className="font-mono text-2xl font-bold text-white tabular-nums mt-0.5">
                  ${billBreakdown.subtotalUSD.toFixed(2)} USD
                </div>
                <div className="text-xs text-emerald-100 mt-0.5">
                  ${billBreakdown.productPriceUSD.toFixed(2)} Item + $
                  {billBreakdown.fixedRiderFeeUSD.toFixed(2)} Rider Fee
                </div>
              </div>
            </div>

            {!activeOrderObj ? (
              <div className="rounded-3xl liquid-glass-panel p-12 text-center space-y-3">
                <div className="w-14 h-14 rounded-2xl liquid-glass-orb flex items-center justify-center mx-auto">
                  <Receipt className="w-7 h-7 text-emerald-600" />
                </div>
                <div className="font-display text-lg font-bold text-slate-900">
                  {handedOverOrders.length > 0
                    ? 'PakWay House handover complete'
                    : 'No Escrow Orders Pending Dispatch'}
                </div>
                <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
                  {handedOverOrders.length > 0
                    ? 'Your rider work is complete for the handed-over parcel. You are available to claim a new order from City Orders. The customer can track the parcel, contact NexGen, and close their order after confirming receipt.'
                    : 'Once an Admin-approved customer order is funded in escrow, it will appear here for purchase and submission to PakWay House.'}
                </p>
              </div>
            ) : (
              <div className="rounded-3xl liquid-glass-panel p-6 sm:p-8 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-900/10 pb-4">
                  <div>
                    <span className="font-mono text-xs font-semibold text-emerald-700">
                      Active Order · {orderCustomerName(activeOrderObj)}
                    </span>
                    <h2 className="font-display text-xl font-bold text-slate-900 mt-0.5">
                      {activeOrderObj.title}
                    </h2>
                    <p className="text-xs text-slate-500 mt-1">
                      Destination:{' '}
                      <span className="font-semibold text-slate-800">
                        {activeOrderObj.buyerCountry || 'Overseas'}
                      </span>{' '}
                      · Market: <span className="font-semibold text-slate-800">{activeOrderObj.targetMarket}</span>
                    </p>
                  </div>

                  <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-emerald-50/90 border border-emerald-200/80 text-xs font-semibold text-emerald-800">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>{activeOrderObj.status}</span>
                  </span>
                </div>

                <RiderPurchaseSteps key={activeOrderObj.id} order={activeOrderObj} pakwayHouseConfig={pakwayHouseConfig} />
              </div>
            )}
          </motion.section>
        )}

        {/* =============================================================== */}
        {/* PAGE 4: 'earnings-kyc' (RIDER EARNINGS & WITHDRAWALS) */}
        {/* =============================================================== */}
        {subPage === 'earnings-kyc' && (
          <motion.section
            key="rider-page-earnings-kyc"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            aria-label="Rider Earnings and Withdrawals Page"
            className="space-y-6"
          >
            {/* Clean Breadcrumb Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => navigateToRiderPage('city-orders')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl liquid-glass-btn-secondary text-xs font-semibold cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-emerald-600" />
                <span>Back to {displayCityName} Orders</span>
              </button>

              <span className="px-3.5 py-1.5 rounded-full liquid-glass-subcard text-xs font-semibold text-emerald-800">
                Step 4 · {displayCityName} Earnings &amp; Withdrawals
              </span>
            </div>

            <section className="rounded-3xl liquid-glass-panel p-5 sm:p-7 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                    <Wallet className="h-4 w-4" /> Rider balance
                  </div>
                  <h2 className="mt-1 font-display text-xl sm:text-2xl font-extrabold text-slate-900">Earnings &amp; withdrawals</h2>
                  <p className="mt-1 max-w-2xl text-sm text-slate-600">Your service fee is earned when the parcel is submitted to PakWay House. Each request deducts a 5% withdrawal fee and appears in the Admin Rider Withdrawals ledger with your saved bank account details.</p>
                </div>
                <span className="rounded-full border border-emerald-200 bg-emerald-50/90 px-3 py-1.5 text-xs font-semibold text-emerald-800">5% withdrawal fee</span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {[
                  { label: 'Total earned', cents: earnedCents, note: 'Completed Rider work' },
                  { label: 'Available to withdraw', cents: availableCents, note: 'Before withdrawal fee' },
                  { label: '5% fee', cents: withdrawalFeeCents, note: 'On available earnings' },
                  { label: 'Net available', cents: availableNetCents, note: 'After the 5% fee' },
                  { label: 'Pending payout', cents: pendingNetCents, note: 'Waiting for Admin to pay' },
                  { label: 'Paid out', cents: paidNetCents, note: 'Admin marked as paid' },
                ].map((item, index) => (
                  <div key={item.label} className={`rounded-2xl p-4 sm:p-5 ${index === 1 ? 'liquid-glass-emerald text-white' : 'liquid-glass-well'}`}>
                    <p className={`text-xs font-semibold ${index === 1 ? 'text-emerald-100' : 'text-slate-500'}`}>{item.label}</p>
                    <p className={`mt-2 font-mono text-2xl font-extrabold tabular-nums ${index === 1 ? 'text-white' : 'text-slate-900'}`}>${(item.cents / 100).toFixed(2)}</p>
                    <p className={`mt-1 text-xs ${index === 1 ? 'text-emerald-100/90' : 'text-slate-500'}`}>{item.note}</p>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-3xl liquid-glass-panel p-5 sm:p-7 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-emerald-900/10 pb-4">
                <div>
                  <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900">Payout account</h2>
                  <p className="mt-1 text-sm text-slate-600">Add the bank account where PakWay Admin should send your payout. It is attached automatically to every withdrawal request.</p>
                </div>
                <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${savedPayoutAccount ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800' : 'border-amber-200 bg-amber-50/90 text-amber-800'}`}>
                  {savedPayoutAccount ? 'Account saved' : 'Account required'}
                </span>
              </div>
              {savedPayoutAccount && (
                <div className="rounded-2xl liquid-glass-well p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl liquid-glass-orb flex items-center justify-center text-emerald-700 shrink-0">
                      <Landmark className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="font-bold text-slate-900">{savedPayoutAccount.bankName || 'Bank Account'} · {savedPayoutAccount.accountTitle}</div>
                      <div className="font-mono text-emerald-800 font-semibold mt-0.5">{savedPayoutAccount.accountNumber}</div>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">Active Payout Destination</span>
                </div>
              )}
              <form onSubmit={(event) => void handleSavePayoutAccount(event)} className="grid gap-4 md:grid-cols-2">
                <label className="space-y-1.5 text-xs font-semibold text-slate-700">
                  Bank name
                  <input aria-label="Bank name" className={kycInputClass} maxLength={100} value={payoutAccountDraft.bankName || ''} onChange={(event) => setPayoutAccountDraft((old) => ({ ...old, bankName: event.target.value }))} placeholder="Enter your bank name" />
                </label>
                <label className="space-y-1.5 text-xs font-semibold text-slate-700">
                  Account holder name
                  <input aria-label="Account holder name" className={kycInputClass} maxLength={120} value={payoutAccountDraft.accountTitle} onChange={(event) => setPayoutAccountDraft((old) => ({ ...old, accountTitle: event.target.value }))} placeholder="Name shown on payout account" />
                </label>
                <label className="space-y-1.5 text-xs font-semibold text-slate-700 md:col-span-2">
                  IBAN / account number
                  <input aria-label="IBAN or account number" className={kycInputClass} maxLength={64} value={payoutAccountDraft.accountNumber} onChange={(event) => setPayoutAccountDraft((old) => ({ ...old, accountNumber: event.target.value }))} placeholder="PK00 XXXX 0000 0000 0000 0000" />
                </label>
                {payoutAccountError && <p role="alert" className="md:col-span-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{payoutAccountError}</p>}
                <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-slate-500">You can update these details before submitting a payout request.</p>
                  <button type="submit" disabled={savingPayoutAccount} className="rounded-2xl liquid-glass-btn-primary px-5 py-3 text-sm font-bold text-white disabled:cursor-wait disabled:opacity-60 cursor-pointer">
                    {savingPayoutAccount ? 'Saving account…' : savedPayoutAccount ? 'Update payout account' : 'Save payout account'}
                  </button>
                </div>
              </form>
            </section>

            <section className="rounded-3xl liquid-glass-panel p-5 sm:p-7 space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-2 border-b border-emerald-900/10 pb-4">
                <div>
                  <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900">Ready to withdraw</h2>
                  <p className="mt-1 text-sm text-slate-600">Choose an earned order. The amount shown on the button is your payout after the 5% fee.</p>
                </div>
                <span className="rounded-full liquid-glass-well px-3 py-1 text-xs font-semibold text-slate-700">{eligibleOrders.length} available</span>
              </div>
              {eligibleOrders.length > 0 && !savedPayoutAccount && (
                <div className="rounded-2xl border border-amber-200/90 bg-amber-50/90 px-4 py-3 text-xs sm:text-sm font-medium text-amber-900">
                  Save your bank payout account details above first to enable withdrawal requests.
                </div>
              )}
              {eligibleOrders.length === 0 ? (
                <div className="rounded-2xl liquid-glass-well border-dashed border-emerald-900/20 px-5 py-8 text-center">
                  <p className="font-semibold text-slate-800">No earnings ready to withdraw yet</p>
                  <p className="mt-1 text-sm text-slate-500">Earnings become available after you hand over a parcel to PakWay House.</p>
                </div>
              ) : (
                <div className="grid gap-3 xl:grid-cols-2">
                  {eligibleOrders.map((order) => {
                    const gross = serviceCents(order);
                    const fee = Math.round(gross / 20);
                    const net = gross - fee;
                    return (
                      <article key={order.id} className="rounded-3xl liquid-glass-card p-5 flex flex-col justify-between gap-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-emerald-700">{orderCustomerName(order)} · {order.targetMarket}</p>
                            <h3 className="mt-1 break-words font-bold text-slate-900">{order.title}</h3>
                            <p className="mt-1 text-xs text-slate-500">PakWay House handover complete</p>
                          </div>
                          <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50/90 px-3 py-1 text-[11px] font-semibold text-emerald-800">Available</span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 rounded-2xl liquid-glass-well p-3 text-xs tabular-nums">
                          <div><p className="text-slate-500">Earned</p><p className="mt-1 font-mono font-bold text-slate-900">${(gross / 100).toFixed(2)}</p></div>
                          <div><p className="text-slate-500">5% fee</p><p className="mt-1 font-mono font-bold text-rose-700">−${(fee / 100).toFixed(2)}</p></div>
                          <div><p className="text-slate-500">You receive</p><p className="mt-1 font-mono font-bold text-emerald-800">${(net / 100).toFixed(2)}</p></div>
                        </div>
                        <button
                          type="button"
                          disabled={Boolean(withdrawing) || !savedPayoutAccount}
                          className={`w-full rounded-2xl liquid-glass-btn-primary px-4 py-3 text-sm font-bold text-white disabled:opacity-60 ${withdrawing === order.id ? 'disabled:cursor-wait' : 'disabled:cursor-not-allowed'} cursor-pointer`}
                          onClick={async () => {
                            setWithdrawing(order.id);
                            try {
                              await requestOrderWithdrawal(order);
                              triggerToast('Payout request saved. It is now in your withdrawal history.');
                            } catch (error) {
                              let message = error instanceof Error ? error.message : 'Payout request could not be saved. Refresh your earnings and try again.';
                              try {
                                const parsed = JSON.parse(message) as { error?: string };
                                if (typeof parsed.error === 'string' && parsed.error.trim()) {
                                  message = parsed.error;
                                }
                              } catch {
                                // Keep plain error message.
                              }
                              if (/permission/i.test(message)) {
                                message = 'Permission denied while submitting withdrawal request. Ensure your KYC is verified and try again.';
                              }
                              triggerToast(message);
                            } finally { setWithdrawing(null); }
                          }}>
                          {withdrawing === order.id ? 'Submitting request…' : !savedPayoutAccount ? 'Save payout account first' : `Request payout · $${(net / 100).toFixed(2)}`}
                        </button>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="rounded-3xl liquid-glass-panel p-5 sm:p-7 space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-2 border-b border-emerald-900/10 pb-4">
                <div>
                  <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900">Withdrawal history</h2>
                  <p className="mt-1 text-sm text-slate-600">Payout requests include the destination bank account and cannot be submitted twice.</p>
                </div>
                <span className="rounded-full liquid-glass-well px-3 py-1 text-xs font-semibold text-slate-700">{withdrawalHistory.length} requests</span>
              </div>
              {withdrawalHistory.length === 0 ? (
                <p className="rounded-2xl liquid-glass-well px-4 py-6 text-center text-sm text-slate-500">Your payout requests will appear here.</p>
              ) : (
                <div className="space-y-3">
                  {withdrawalHistory.map((order) => {
                    const matchedWithdrawal = riderWithdrawalRequests.find((w) => w.orderId === order.id);
                    const acct = matchedWithdrawal?.payoutAccount ?? savedPayoutAccount;
                    return (
                      <div key={order.id} className="grid gap-3 rounded-2xl liquid-glass-well p-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center border border-emerald-200/70">
                        <div className="min-w-0 space-y-1">
                          <p className="break-words font-semibold text-slate-900">{orderCustomerName(order)} · {order.title}</p>
                          <p className="text-xs text-slate-600 tabular-nums">Earned ${(order.withdrawal!.grossCents / 100).toFixed(2)} · 5% fee −${(order.withdrawal!.feeCents / 100).toFixed(2)}</p>
                          {acct && (
                            <p className="text-[11px] font-medium text-emerald-800 font-mono truncate">
                              {acct.bankName || 'Bank'} · {acct.accountTitle} · {acct.accountNumber}
                            </p>
                          )}
                        </div>
                        <div className="sm:text-right tabular-nums">
                          <p className="text-[11px] text-slate-500">Net payout</p>
                          <strong className="font-mono text-base text-emerald-800">${(order.withdrawal!.netCents / 100).toFixed(2)}</strong>
                        </div>
                        <span className={`w-fit rounded-full border bg-white/95 px-3 py-1 text-xs font-semibold whitespace-nowrap ${order.withdrawal!.status === 'Paid' ? 'border-emerald-300 text-emerald-800' : 'border-amber-300 text-amber-800'}`}>{order.withdrawal!.status}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="rounded-3xl liquid-glass-panel overflow-hidden">
              <div className="p-5 sm:p-7 border-b border-emerald-900/10">
                <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900">Completed order history</h2>
                <p className="mt-1 text-sm text-slate-500">Rider earnings are the service fee credited after handover. Product cost is paid separately to the vendor.</p>
              </div>
              <div className="space-y-3 p-4 sm:p-6">
                {completedRiderOrders.length === 0 ? (
                  <div className="rounded-2xl liquid-glass-well border-dashed border-emerald-900/20 p-8 text-center text-sm text-slate-500">Completed Rider orders will appear here after PakWay House handover.</div>
                ) : completedRiderOrders.map((order) => {
                  const matchedWithdrawal = riderWithdrawalRequests.find((w) => w.orderId === order.id);
                  const acct = matchedWithdrawal?.payoutAccount ?? savedPayoutAccount;
                  return (
                    <article key={order.id} className="grid gap-3 rounded-2xl liquid-glass-subcard p-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:p-5">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-emerald-700">{orderCustomerName(order)} · {order.targetMarket}</p>
                        <h3 className="mt-1 break-words font-bold text-slate-900">{order.title}</h3>
                        <p className="mt-1 text-xs text-slate-500">{order.status}</p>
                        {order.withdrawal && acct && (
                          <p className="mt-1 text-[11px] font-mono text-emerald-800 truncate">
                            {acct.bankName || 'Bank'} · {acct.accountNumber}
                          </p>
                        )}
                      </div>
                      <div className="sm:text-right tabular-nums"><p className="text-xs text-slate-500">Your service fee</p><p className="mt-1 font-mono font-bold text-slate-900">${(serviceCents(order) / 100).toFixed(2)}</p></div>
                      <span className={`w-fit rounded-full border px-3 py-1 text-xs font-semibold whitespace-nowrap ${order.withdrawal?.status === 'Paid' ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800' : order.withdrawal ? 'border-amber-200 bg-amber-50/90 text-amber-800' : 'border-emerald-200 bg-emerald-50/90 text-emerald-800'}`}>
                        {order.withdrawal ? `Payout ${order.withdrawal.status}` : 'Ready to withdraw'}
                      </span>
                    </article>
                  );
                })}
              </div>
            </section>

          </motion.section>
        )}

        {subPage === 'profile-kyc' && (
          <motion.section
            key="rider-page-profile-kyc"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            aria-label="Rider Profile and KYC Page"
            className="space-y-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button type="button" onClick={() => navigateToRiderPage('city-orders')} className="inline-flex items-center gap-2 rounded-2xl liquid-glass-btn-secondary px-4 py-2 text-xs font-semibold cursor-pointer">
                <ArrowLeft className="h-3.5 w-3.5 text-emerald-600" /> Back to {displayCityName} Orders
              </button>
              <span className="rounded-full liquid-glass-subcard px-3.5 py-1.5 text-xs font-semibold text-emerald-800">Step 5 · Rider Profile &amp; KYC</span>
            </div>

            {renderRiderKycFormCard(true)}
            <div className="rounded-3xl liquid-glass-panel p-6 sm:p-7">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-900/10 pb-4">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">Verified KYC Documents ({riderDisplayName})</h2>
                  <p className="mt-0.5 text-xs text-slate-500">PakWay identity verification for {displayCityName} Hub</p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50/90 px-3 py-1.5 text-xs font-semibold text-emerald-800">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" /> {rider.kycStatus}
                </span>
              </div>
              <div className="mt-5 grid grid-cols-1 gap-4 text-xs sm:grid-cols-3">
                <div className="space-y-1 rounded-2xl liquid-glass-well p-4">
                  <div className="text-[11px] font-semibold uppercase text-slate-500">NADRA Smart CNIC (Front)</div>
                  <div className="truncate font-mono font-bold text-slate-900">{rider.cnicFrontUrl || 'Not uploaded yet'}</div>
                  <div className="text-slate-500">{rider.cnicNumber ? `CNIC: ${rider.cnicNumber}` : 'CNIC Recorded'}</div>
                </div>
                <div className="space-y-1 rounded-2xl liquid-glass-well p-4">
                  <div className="text-[11px] font-semibold uppercase text-slate-500">NADRA Smart CNIC (Back)</div>
                  <div className="truncate font-mono font-bold text-slate-900">{rider.cnicBackUrl || 'Not uploaded yet'}</div>
                  <div className="truncate text-slate-500">{rider.homeAddress || `Hub: ${displayCityName}`}</div>
                </div>
                <div className="space-y-1 rounded-2xl liquid-glass-well p-4">
                  <div className="text-[11px] font-semibold uppercase text-slate-500">Driving License</div>
                  <div className="truncate font-mono font-bold text-slate-900">{rider.licenseUrl || 'Not uploaded yet'}</div>
                  <div className="text-slate-500">{rider.vehicleModel ? `${rider.vehicleModel}${rider.registrationPlate ? ` (${rider.registrationPlate})` : ''}` : `Vehicle: ${rider.vehicleType}`}</div>
                </div>
              </div>
            </div>
          </motion.section>
        )}
      </main>

      {/* ================================================================= */}
      {/* MODAL 1: STRUCTURED CUSTOMER ORDER DETAIL MODAL (RIDER VIEW)       */}
      {/* (Shows Aligned Product Form, Product Type, Specs, Image & Price Final — NO Customer Address!) */}
      {/* ================================================================= */}
      <AnimatePresence>
        {inspectedRiderOrder && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setInspectedOrderId(null)}
            className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm p-4 sm:p-6 flex items-center justify-center"
          >
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-6xl max-h-[94dvh] flex flex-col rounded-3xl liquid-glass-panel border-emerald-200/90 shadow-2xl overflow-hidden"
            >
              {/* Modal Top Header */}
              <div className="px-6 py-4 liquid-glass-emerald text-white flex items-center justify-between gap-4 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <span title={orderCustomerName(inspectedRiderOrder)} className="px-3 py-1 rounded-xl bg-white/15 border border-white/25 font-mono text-xs font-extrabold text-white shrink-0 max-w-[45%] truncate">
                    {orderCustomerName(inspectedRiderOrder)}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-200">
                      Customer Sourcing Order Detail · Rider Portal
                    </div>
                    <h3 className="font-display text-base sm:text-lg font-extrabold text-white truncate">
                      {inspectedRiderOrder.title}
                    </h3>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 border border-white/20 text-[11px] font-bold text-emerald-50">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-200" />
                    <span>Customer Delivery Address Hidden</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setInspectedOrderId(null)}
                    aria-label="Close Order Detail Modal"
                    className="p-2 rounded-xl bg-white/15 hover:bg-white/25 text-white cursor-pointer transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Modal Scrollable Body */}
              <div className="p-5 sm:p-6 overflow-y-auto flex-1 space-y-5 bg-emerald-50/40">
                {(() => {
                  const productList = getSourceRequestItems(inspectedRiderOrder);

                  const modalAutoTier = resolveOrderAutomaticRiderTier(
                    inspectedRiderOrder,
                    riderFeeConfig
                  );
                  const modalPriceDraft =
                    inlineOrderPriceInputs[inspectedRiderOrder.id] ??
                    (inspectedRiderOrder.riderQuotedProductPriceUSD
                      ? String(inspectedRiderOrder.riderQuotedProductPriceUSD)
                      : inspectedRiderOrder.productAmountUSD
                      ? String(inspectedRiderOrder.productAmountUSD)
                      : '');
                  const modalProdUSD =
                    Number(modalPriceDraft) > 0
                      ? Number(modalPriceDraft)
                      : inspectedRiderOrder.riderQuotedProductPriceUSD ||
                        inspectedRiderOrder.productAmountUSD ||
                        0;
                  const modalRiderTotalUSD = getRiderPayoutUSD(inspectedRiderOrder, modalProdUSD, modalAutoTier.riderFeeUSD);

                  return (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                      {/* LEFT 7 COLS: STRUCTURED CUSTOMER REQUESTED PRODUCT SPECIFICATION CARDS */}
                      <div className="lg:col-span-7 rounded-3xl liquid-glass-card p-5 sm:p-6 space-y-4 min-w-0">
                        <div className="space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-900/10 pb-3">
                            <div className="flex items-center gap-2">
                              <ShoppingBag className="w-4 h-4 text-emerald-600 shrink-0" />
                              <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-950">
                                Requested items (
                                {productList.length}{' '}
                                {productList.length === 1
                                  ? 'Product'
                                  : 'Products'}
                                )
                              </span>
                            </div>
                            <span className="px-3 py-1 rounded-full bg-emerald-100/90 border border-emerald-300/80 text-[11px] font-extrabold text-emerald-900 whitespace-nowrap">
                              Total Qty: {inspectedRiderOrder.quantity} ·{' '}
                              {inspectedRiderOrder.targetMarket}
                            </span>
                          </div>

                          <div className="space-y-4">
                            {productList.map((item, i) => {
                              const safeUrl = sanitizeSafeHttpUrl(item.productUrl);
                              return (
                                <div
                                  key={item.id || i}
                                  className="p-4 sm:p-5 rounded-3xl liquid-glass-well space-y-3"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-900/10 pb-2.5">
                                    <div className="flex items-center gap-2">
                                      <span className="w-6 h-6 rounded-lg bg-emerald-700 text-white font-mono text-xs font-bold flex items-center justify-center">
                                        #{i + 1}
                                      </span>
                                      <span className="font-display text-sm font-extrabold text-slate-900">
                                        Product #{i + 1} Specification
                                      </span>
                                    </div>
                                    <span className="px-2.5 py-0.5 rounded-full bg-white/95 border border-emerald-900/10 font-mono text-[11px] font-bold text-slate-700 whitespace-nowrap">
                                      {item.priceKnown && typeof item.estimatedPriceUSD === 'number'
                                        ? `Customer Price Idea: $${formatSourceRequestPrice(item.estimatedPriceUSD)} USD`
                                        : 'Price Open · Rider Sets Product Price Final'}
                                    </span>
                                  </div>

                                  {/* Clean 2x2 Aligned Form Grid */}
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    <div className="p-3 rounded-2xl bg-white/90 border border-emerald-900/10">
                                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                        Product Type
                                      </div>
                                      <div className="text-xs sm:text-sm font-extrabold text-emerald-900 mt-0.5">
                                        {item.productType || 'Sourcing Product'}
                                      </div>
                                    </div>

                                    <div className="p-3 rounded-2xl bg-white/90 border border-emerald-900/10">
                                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                        Product Name
                                      </div>
                                      <div className="text-xs sm:text-sm font-extrabold text-slate-900 mt-0.5">
                                        {item.title}
                                      </div>
                                    </div>

                                    <div className="p-3 rounded-2xl bg-white/90 border border-emerald-900/10">
                                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                        Target Market / City
                                      </div>
                                      <div className="text-xs sm:text-sm font-extrabold text-emerald-800 mt-0.5 flex items-center gap-1">
                                        <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                        <span>
                                          {item.targetMarket ||
                                            inspectedRiderOrder.targetMarket ||
                                            'Lahore'}
                                        </span>
                                      </div>
                                    </div>

                                    <div className="p-3 rounded-2xl bg-white/90 border border-emerald-900/10">
                                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                        Requested Quantity
                                      </div>
                                      <div className="font-mono text-xs sm:text-sm font-extrabold text-slate-900 mt-0.5">
                                        {item.quantity || 1}{' '}
                                        {(item.quantity || 1) === 1
                                          ? 'Unit'
                                          : 'Units'}
                                      </div>
                                    </div>
                                  </div>

                                  {safeUrl && (
                                    <div className="p-3 rounded-2xl bg-white/95 border border-emerald-200/80 flex flex-wrap items-center justify-between gap-2">
                                      <div className="min-w-0 flex-1">
                                        <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">
                                          Source Product URL Link
                                        </div>
                                        <div className="text-xs font-medium text-slate-700 truncate mt-0.5">
                                          {safeUrl}
                                        </div>
                                      </div>
                                      <a
                                        href={safeUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-xs font-bold text-emerald-800 inline-flex items-center gap-1.5 shrink-0 transition-colors"
                                      >
                                        <Link2 className="w-3.5 h-3.5" />
                                        <span>Open Link</span>
                                        <ExternalLink className="w-3 h-3" />
                                      </a>
                                    </div>
                                  )}

                                  {/* Proper Product Detail & Specifications Box */}
                                  <div className="p-3 rounded-2xl bg-white/90 border border-emerald-900/10 space-y-1">
                                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                      Buyer notes
                                    </div>
                                    <p className="text-xs sm:text-sm font-semibold text-slate-800 leading-relaxed">
                                      {item.details}
                                    </p>
                                  </div>

                                  {/* Attached Source Product Image (Click to Open Full Image) */}
                                  {item.sourceImage ? (
                                    <div
                                      onClick={() =>
                                        setPreviewImageModal({
                                          title: `Product #${i + 1}: ${item.title} (${item.productType || 'Product'})`,
                                          fileName: item.sourceImage!.name,
                                          dataUrl: item.sourceImage!.dataUrl,
                                        })
                                      }
                                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-2xl bg-emerald-50/90 hover:bg-emerald-100/80 border border-emerald-300/80 cursor-pointer transition-all group"
                                    >
                                      <div className="flex items-center gap-3 min-w-0">
                                        {item.sourceImage.dataUrl ? (
                                          <img
                                            src={item.sourceImage.dataUrl}
                                            alt={item.sourceImage.name}
                                            className="w-14 h-14 rounded-xl object-cover border-2 border-emerald-400 group-hover:scale-105 transition-transform shrink-0"
                                          />
                                        ) : (
                                          <div className="w-14 h-14 rounded-xl bg-emerald-100 flex items-center justify-center text-emerald-700 shrink-0">
                                            <ImageIcon className="w-6 h-6" />
                                          </div>
                                        )}
                                        <div className="min-w-0 space-y-0.5">
                                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800">
                                            Attached Source Product Image
                                          </div>
                                          <div className="text-xs sm:text-sm font-extrabold text-slate-900 truncate">
                                            {item.sourceImage.name}
                                          </div>
                                          <div className="text-[11px] font-bold text-emerald-700">
                                            Click Here to Open Full-Size Image Preview
                                          </div>
                                        </div>
                                      </div>

                                      <button
                                        type="button"
                                        className="px-4 py-2 rounded-xl liquid-glass-btn-primary text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
                                      >
                                        <Eye className="w-3.5 h-3.5" />
                                        <span>Open Image</span>
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="px-3.5 py-2.5 rounded-2xl bg-white/90 border border-emerald-900/10 text-xs font-semibold text-slate-500 flex items-center justify-between">
                                      <span>Attached Source Product Image:</span>
                                      <span>No Reference Image Attached (Optional)</span>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {/* RIGHT 5 COLS: RIDER SERVICE FEE TIER + PRODUCT PRICE FINAL CARD (NO CUSTOMER ADDRESS!) */}
                      <div className="lg:col-span-5 rounded-3xl liquid-glass-card p-5 sm:p-6 space-y-4 min-w-0">
                        <div className="space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-900/10 pb-3">
                            <div className="flex items-center gap-2">
                              <DollarSign className="w-4 h-4 text-emerald-600 shrink-0" />
                              <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-950">
                                Pricing &amp; service fee
                              </span>
                            </div>
                            <span className="px-3 py-0.5 rounded-full bg-emerald-100/90 border border-emerald-300/80 text-[11px] font-extrabold text-emerald-900 whitespace-nowrap">
                              {inspectedRiderOrder.buyerCountry || 'Overseas Buyer'}
                            </span>
                          </div>

                          {/* Order Overview Grid (No Street Address or Phone!) */}
                          <div className="grid grid-cols-2 gap-2.5">
                            <div className="p-3 rounded-2xl liquid-glass-well">
                              <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                Customer Name
                              </div>
                              <div className="text-xs sm:text-sm font-extrabold text-slate-900 mt-0.5">
                                {orderCustomerName(inspectedRiderOrder)}
                              </div>
                            </div>

                            <div className="p-3 rounded-2xl liquid-glass-well">
                              <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                Sourcing Market
                              </div>
                              <div className="text-xs sm:text-sm font-extrabold text-emerald-900 mt-0.5">
                                {inspectedRiderOrder.targetMarket}
                              </div>
                            </div>
                          </div>

                          {/* Auto-Applied Rider Service Fee Tier Box */}
                          <div
                            className={`p-3.5 rounded-2xl border space-y-1 ${
                              modalAutoTier.tier === 'extra-full-day'
                                ? 'bg-amber-50/90 border-amber-300 text-amber-950'
                                : 'bg-emerald-50/90 border-emerald-300 text-emerald-950'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10px] font-extrabold uppercase tracking-wider">
                                Auto-Applied Rider Service Tier
                              </span>
                              <span className="font-mono text-sm font-extrabold">
                                +${modalAutoTier.riderFeeUSD.toFixed(2)} USD
                              </span>
                            </div>
                            <div className="font-display text-xs sm:text-sm font-extrabold">
                              {modalAutoTier.tierTitle}
                            </div>
                            <p className="text-[11px] font-medium opacity-85">
                              {modalAutoTier.tierDescription}
                            </p>
                          </div>

                          {/* Product Price Final (Locked once set) OR Buy & Handover to Cargo Submit inside Modal */}
                          {!inspectedRiderOrder.assignedRiderUid ? <p className="rounded-2xl liquid-glass-well p-4 text-sm text-slate-600">Claim this request to discuss the price with the buyer.</p> : hasCustomerPaidForOrder(inspectedRiderOrder) ? (
                            <RiderPurchaseSteps key={inspectedRiderOrder.id} order={inspectedRiderOrder} pakwayHouseConfig={pakwayHouseConfig} />
                          ) : isRiderProductPriceLocked(inspectedRiderOrder) ? (
                            <div className="p-4 rounded-2xl bg-emerald-50/90 border border-emerald-300 space-y-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-extrabold text-emerald-950 flex items-center gap-1.5">
                                  <Lock className="w-3.5 h-3.5 text-emerald-700" />
                                  <span>Product Price Final Locked</span>
                                </span>
                                <span className="px-2.5 py-0.5 rounded-full bg-emerald-700 text-white text-[10px] font-extrabold uppercase">
                                  Not Editable
                                </span>
                              </div>

                              <div className="p-3 rounded-xl bg-white/95 border border-emerald-300 flex items-center justify-between">
                                <span className="text-xs font-bold text-slate-700">
                                  Locked Product Price:
                                </span>
                                <span className="font-mono text-base font-extrabold text-emerald-900">
                                  ${modalProdUSD.toFixed(2)} USD
                                </span>
                              </div>

                              <div className="w-full py-2.5 px-4 rounded-xl liquid-glass-emerald text-white font-display text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 select-none">
                                <Lock className="w-4 h-4 shrink-0" />
                                <span>
                                  Product Price Final Locked ($
                                  {modalProdUSD.toFixed(2)} USD) ✓
                                </span>
                              </div>
                            </div>
                          ) : (
                            <div className="p-4 rounded-2xl liquid-glass-well space-y-3">
                              <div className="flex items-center justify-between gap-2">
                                <label
                                  htmlFor="modal-rider-product-price-final"
                                  className="text-xs font-extrabold text-slate-900"
                                >
                                  Product Price Final ($ USD){' '}
                                  <span className="text-rose-600">*</span>
                                </label>
                              </div>

                              <div className="relative">
                                <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs font-extrabold text-emerald-800">
                                  $ USD
                                </span>
                                <input
                                  id="modal-rider-product-price-final"
                                  type="number"
                                  min="1"
                                  step="0.01"
                                  placeholder="Enter shop product price..."
                                  value={modalPriceDraft}
                                  onChange={(e) =>
                                    setInlineOrderPriceInputs((prev) => ({
                                      ...prev,
                                      [inspectedRiderOrder.id]: e.target.value,
                                    }))
                                  }
                                  className="w-full pl-14 pr-3 py-2.5 rounded-2xl bg-white/95 border border-emerald-500/40 focus:border-emerald-600 font-mono text-base font-extrabold text-slate-900 outline-none"
                                />
                              </div>

                              <div className="pt-2 border-t border-emerald-900/10 space-y-1.5 text-xs">
                                <div className="flex justify-between text-slate-600">
                                  <span>Shop Product Price Final:</span>
                                  <span className="font-mono font-bold text-slate-900">
                                    ${modalProdUSD.toFixed(2)} USD
                                  </span>
                                </div>
                                <div className="flex justify-between text-slate-600">
                                  <span>Auto-Applied Rider Tier Fee:</span>
                                  <span className="font-mono font-bold text-emerald-800">
                                    +${modalAutoTier.riderFeeUSD.toFixed(2)} USD
                                  </span>
                                </div>
                                <div className="flex justify-between pt-1.5 border-t border-emerald-900/10 font-extrabold text-slate-900">
                                  <span>Your Total Rider Payout:</span>
                                  <span className="font-mono text-emerald-800">
                                    ${modalRiderTotalUSD.toFixed(2)} USD (PKR{' '}
                                    {Math.round(
                                      modalRiderTotalUSD * PKR_PER_USD
                                    ).toLocaleString()}
                                    )
                                  </span>
                                </div>
                              </div>

                              <button
                                type="button"
                                disabled={savingProductPrice}
                                onClick={() =>
                                  handleSendInlineProductPrice(
                                    inspectedRiderOrder
                                  )
                                }
                                className="w-full py-3 px-4 rounded-2xl liquid-glass-btn-primary text-white font-display text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
                              >
                                <CheckCircle2 className="w-4 h-4 shrink-0" />
                                <span>Lock Product Price Final</span>
                              </button>
                            </div>
                          )}

                          {/* Privacy Shield Card */}
                          <div className="p-3.5 rounded-2xl bg-emerald-50/85 border border-emerald-200/80 text-[11px] font-semibold text-emerald-950 flex items-start gap-2">
                            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            <span>
                              Customer delivery address is strictly confidential
                              and managed by PakWay Admin &amp; NexGen Worldwide Logistic Services. You
                              only source the product and upload the shop
                              receipt.
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Modal Fixed Footer */}
              <div className="px-6 py-4 bg-white/85 border-t border-emerald-900/10 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setInspectedOrderId(null)}
                  className="px-4 py-2.5 rounded-2xl liquid-glass-btn-secondary text-xs font-extrabold text-slate-800 cursor-pointer"
                >
                  Close Detail
                </button>

                <button
                  type="button"
                  disabled={Boolean(claimingOrderId) || (busy && !inspectedRiderOrder.assignedRiderUid)}
                  onClick={() => handleClaimRequestAndOpenChatPage(inspectedRiderOrder)}
                  className="px-5 py-2.5 rounded-2xl liquid-glass-btn-primary text-white font-display text-xs sm:text-sm font-extrabold inline-flex items-center gap-2 cursor-pointer"
                >
                  <MessageSquare className="w-4 h-4" />
                  <span>{claimingOrderId ? 'Claiming…' : inspectedRiderOrder.assignedRiderUid ? 'Open buyer chat' : 'Claim & open chat'}</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* FULL-SCREEN PRODUCT IMAGE PREVIEW MODAL (WHEN RIDER CLICKS PRODUCT IMAGE) */}
      {/* ================================================================= */}
      <AnimatePresence>
        {previewImageModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setPreviewImageModal(null)}
            className="fixed inset-0 z-[60] bg-slate-950/75 backdrop-blur-sm p-4 sm:p-6 flex items-center justify-center"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl rounded-3xl liquid-glass-panel border-emerald-300/60 shadow-2xl overflow-hidden"
            >
              <div className="px-6 py-4 liquid-glass-emerald text-white flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-200">
                    Attached Product Reference Image
                  </div>
                  <h3 className="font-display text-base sm:text-lg font-extrabold text-white truncate">
                    {previewImageModal.title}
                  </h3>
                  <p className="text-xs text-emerald-100/80 truncate">
                    {previewImageModal.fileName}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewImageModal(null)}
                  className="p-2 rounded-xl bg-white/15 hover:bg-white/25 text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 bg-emerald-50/40 flex flex-col items-center justify-center">
                {previewImageModal.dataUrl ? (
                  <img
                    src={previewImageModal.dataUrl}
                    alt={previewImageModal.fileName}
                    className="max-h-[65vh] w-auto rounded-2xl object-contain border border-emerald-200 shadow-md"
                  />
                ) : (
                  <div className="py-12 px-6 text-center space-y-2">
                    <ImageIcon className="w-12 h-12 text-emerald-600 mx-auto" />
                    <div className="font-display text-base font-extrabold text-slate-900">
                      {previewImageModal.fileName}
                    </div>
                    <p className="text-xs text-slate-600">
                      Reference image attached to sourcing order.
                    </p>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
