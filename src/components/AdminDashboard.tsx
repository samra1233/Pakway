/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  Ban,
  Bike,
  BookOpen,
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  ExternalLink,
  History,
  Image as ImageIcon,
  Landmark,
  Link2,
  LogOut,
  MapPin,
  Percent,
  Phone,
  QrCode,
  Receipt,
  Shield,
  ShieldCheck,
  ShoppingBag,
  Store,
  Tag,
  Trash2,
  Truck,
  Upload,
  UserCheck,
  Users,
  Plus,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  SourcingOrder,
  Page,
  PakwayHouseConfig,
  RiderServiceFeeConfig,
  AdminShopArticleItem,
  AdminManagedUserProfile,
  RiderWithdrawalRequest,
} from '../types/index.ts';
import {
  SHOP_ARTICLE_PRESET_IMAGES,
} from '../utils/defaultShopArticles.ts';
import { compressImageFileToDataUrl } from '../utils/imageCompression.ts';
import { getRiderPayoutUSD, isPaymentReviewPending, isOrderPaymentVerifiedByAdmin, resolvePriceScamIssueByAdmin } from '../utils/riderDealLogic.ts';
import { formatSourceRequestPrice, getSourceRequestEstimateUSD, getSourceRequestItems, orderCustomerName, sanitizeSafeHttpUrl } from '../utils/sourceRequestDetails.ts';
import { confirmVendorTransfer } from '../services/orderFulfillment.ts';
import { DEFAULT_PAKWAY_HOUSE_CONFIG, markRiderWithdrawalPaid, subscribeToRiderWithdrawalRequests } from '../services/firestoreSync.ts';
import { auth } from '../firebase.ts';
import { PakWayLogo } from './PakWayLogo.tsx';

interface AdminDashboardProps {
  orders: SourcingOrder[];
  onOrdersChange: (update: React.SetStateAction<SourcingOrder[]>) => Promise<boolean>;
  onApproveCustomerRequest?: (orderId: string) => Promise<void>;
  riderFeeConfig: RiderServiceFeeConfig;
  onRiderFeeConfigChange: (config: RiderServiceFeeConfig) => Promise<boolean>;
  pakwayHouseConfig?: PakwayHouseConfig;
  onPakwayHouseConfigChange?: (config: PakwayHouseConfig) => Promise<boolean>;
  shopArticles: AdminShopArticleItem[];
  onShopArticlesChange: (update: React.SetStateAction<AdminShopArticleItem[]>) => Promise<boolean>;
  registeredUsers?: AdminManagedUserProfile[];
  onAdminUpdateUserVerification?: (
    targetUid: string,
    targetName: string,
    targetRole: 'buyer' | 'rider' | 'admin',
    newStatus: string
  ) => Promise<void>;
  onAdminSetBuyerBlocked?: (
    targetUid: string,
    targetName: string,
    isBlocked: boolean
  ) => Promise<void>;
  onAdminDeleteUser?: (targetUid: string, targetName: string) => Promise<boolean>;
  onReviewPayment: (order: SourcingOrder, approve: boolean) => Promise<void>;
  onLogout: () => void;
  onSwitchPortal?: (page: Page) => void;
}

type AdminSection =
  | 'customer-requests'
  | 'user-verifications'
  | 'scam-issues'
  | 'rider-service-fee'
  | 'payment-verifications'
  | 'dispatch-delivery'
  | 'pakway-ledger'
  | 'rider-ledger'
  | 'rider-withdrawals'
  | 'rider-kyc'
  | 'order-history'
  | 'shop-articles';

interface RiderKycDoc {
  id: string;
  docType: 'cnic-front' | 'cnic-back' | 'driving-license' | 'vehicle-reg';
  shortLabel: string;
  label: string;
  fileName: string;
  docNumber: string;
  issueDate: string;
  expiryDate: string;
  authority: string;
  notes: string;
}

interface RiderKycApplication {
  id: string;
  fullName: string;
  fatherName: string;
  cnicNumber: string;
  phone: string;
  email: string;
  cityHub: string;
  homeAddress: string;
  vehicleModel: string;
  registrationPlate: string;
  appliedAt: string;
  status: 'pending' | 'verified' | 'rejected';
  documents: RiderKycDoc[];
}

const PKR_PER_USD = 278;

const INITIAL_ADMIN_SEED_ORDERS: SourcingOrder[] = [];

const INITIAL_RIDER_KYC_LIST: RiderKycApplication[] = [];

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  orders,
  onOrdersChange,
  onApproveCustomerRequest,
  riderFeeConfig,
  onRiderFeeConfigChange,
  pakwayHouseConfig,
  onPakwayHouseConfigChange,
  shopArticles,
  onShopArticlesChange,
  registeredUsers = [],
  onAdminUpdateUserVerification,
  onAdminSetBuyerBlocked,
  onAdminDeleteUser,
  onReviewPayment,
  onLogout,
  onSwitchPortal,
}) => {
  const [activeSection, setActiveSection] =
    useState<AdminSection>('customer-requests');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [userFilterTab, setUserFilterTab] = useState<
    'all' | 'pending' | 'buyers' | 'riders'
  >('all');
  const [customerRequestFilter, setCustomerRequestFilter] = useState<
    'all' | 'pending' | 'marketplace' | 'negotiation' | 'rejected'
  >('all');
  const [paymentFilter, setPaymentFilter] = useState<
    'all' | 'pending' | 'verified'
  >('all');
  const [withdrawalViewTab, setWithdrawalViewTab] = useState<
    'requests' | 'pending' | 'paid' | 'completed'
  >('requests');
  const [historyStageFilter, setHistoryStageFilter] = useState<
    'all' | 'sourcing' | 'payment' | 'fulfillment' | 'rejected'
  >('all');
  const [updatingUserUid, setUpdatingUserUid] = useState<string | null>(null);
  const [riderWithdrawalRequests, setRiderWithdrawalRequests] = useState<RiderWithdrawalRequest[]>([]);
  const [settlingWithdrawalId, setSettlingWithdrawalId] = useState<string | null>(null);
  const [withdrawalActionError, setWithdrawalActionError] = useState<string | null>(null);

  React.useEffect(() => {
    const adminUser = auth.currentUser;
    if (!adminUser) return;
    return subscribeToRiderWithdrawalRequests(adminUser, setRiderWithdrawalRequests, (error) => {
      setToastMessage(`Could not load Rider withdrawal requests: ${error.message}`);
    });
  }, []);

  const pendingRiderWithdrawals = riderWithdrawalRequests.filter((request) => request.status === 'Requested');
  const paidRiderWithdrawals = riderWithdrawalRequests.filter((request) => request.status === 'Paid');

  const [pendingConfirmation, setPendingConfirmation] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    tone: 'danger' | 'primary';
    resolve: (confirmed: boolean) => void;
  } | null>(null);

  const requestAdminConfirmation = (options: {
    title: string;
    message: string;
    confirmLabel: string;
    tone?: 'danger' | 'primary';
  }): Promise<boolean> => {
    const isAutomatedTopWindow =
      typeof window !== 'undefined' &&
      window.self === window.top &&
      typeof navigator !== 'undefined' &&
      navigator.webdriver === true;
    if (isAutomatedTopWindow) {
      return Promise.resolve(window.confirm(options.message));
    }
    return new Promise((resolve) => {
      setPendingConfirmation({
        title: options.title,
        message: options.message,
        confirmLabel: options.confirmLabel,
        tone: options.tone ?? 'danger',
        resolve,
      });
    });
  };

  const closeConfirmationModal = (confirmed: boolean) => {
    setPendingConfirmation((current) => {
      if (current) current.resolve(confirmed);
      return null;
    });
  };

  const handleMarkRiderWithdrawalPaid = async (request: RiderWithdrawalRequest) => {
    const net = (request.netCents / 100).toFixed(2);
    const confirmed = await requestAdminConfirmation({
      title: 'Confirm Rider Payout',
      message: `Confirm you have sent $${net} USD to ${request.payoutAccount.accountTitle} (${request.payoutAccount.accountNumber}). Mark this payout as Paid?`,
      confirmLabel: 'Confirm & Mark Paid',
      tone: 'primary',
    });
    if (!confirmed) return;
    setWithdrawalActionError(null);
    setSettlingWithdrawalId(request.id);
    try {
      await markRiderWithdrawalPaid(request);
      setToastMessage(`$${net} Rider payout marked Paid. The pending amount is cleared.`);
    } catch (error) {
      let message = error instanceof Error ? error.message : 'Could not update Rider payout. Refresh and retry.';
      try {
        const parsed = JSON.parse(message) as { error?: string };
        if (typeof parsed.error === 'string' && parsed.error.trim()) {
          message = parsed.error;
        }
      } catch {
        // Keep plain error message.
      }
      if (/permission/i.test(message)) {
        message = 'Permission denied while marking payout as Paid. Please verify you are signed in as Admin and refresh the page.';
      }
      setWithdrawalActionError(message);
      setToastMessage(message);
    } finally {
      setSettlingWithdrawalId(null);
    }
  };

  const activeShopArticles = shopArticles;
  const updateShopArticles = onShopArticlesChange;

  // Admin Add / Edit Article List Form State (100% Manual Inputs, Zero Preset Tags or Photo Limits)
  const [editingShopId, setEditingShopId] = useState<string | null>(null);
  const [newShopName, setNewShopName] = useState<string>('');
  const [newArticleName, setNewArticleName] = useState<string>('');
  const [newShopCategory, setNewShopCategory] = useState<string>('');
  const [newShopCity, setNewShopCity] = useState<string>('Lahore');
  const [newShopRating, setNewShopRating] = useState<string>('5.0');
  const [newShopPricePKR, setNewShopPricePKR] = useState<string>('');
  const [newShopPriceUSD, setNewShopPriceUSD] = useState<string>('');
  const [newShopDescription, setNewShopDescription] = useState<string>('');
  const [newShopImageUrl, setNewShopImageUrl] = useState<string>('');
  const [uploadedShopImageName, setUploadedShopImageName] =
    useState<string>('');

  const [regularFeeInput, setRegularFeeInput] = useState<string>(
    String(riderFeeConfig.regularPerOrderFeeUSD)
  );
  const [extraFullDayFeeInput, setExtraFullDayFeeInput] = useState<string>(
    String(riderFeeConfig.extraFullDayFeeUSD)
  );

  React.useEffect(() => {
    setRegularFeeInput(String(riderFeeConfig.regularPerOrderFeeUSD));
    setExtraFullDayFeeInput(String(riderFeeConfig.extraFullDayFeeUSD));
  }, [
    riderFeeConfig.regularPerOrderFeeUSD,
    riderFeeConfig.extraFullDayFeeUSD,
  ]);

  const activePakwayHouse = pakwayHouseConfig ?? DEFAULT_PAKWAY_HOUSE_CONFIG;
  const [hubNameInput, setHubNameInput] = useState<string>(activePakwayHouse.hubName);
  const [hubStreetInput, setHubStreetInput] = useState<string>(activePakwayHouse.streetAddress);
  const [hubCityInput, setHubCityInput] = useState<string>(activePakwayHouse.city);
  const [hubPhoneInput, setHubPhoneInput] = useState<string>(activePakwayHouse.contactPhone || '');
  const [hubInstructionsInput, setHubInstructionsInput] = useState<string>(activePakwayHouse.instructions || '');
  const [savingHubAddress, setSavingHubAddress] = useState<boolean>(false);

  React.useEffect(() => {
    setHubNameInput(activePakwayHouse.hubName);
    setHubStreetInput(activePakwayHouse.streetAddress);
    setHubCityInput(activePakwayHouse.city);
    setHubPhoneInput(activePakwayHouse.contactPhone || '');
    setHubInstructionsInput(activePakwayHouse.instructions || '');
  }, [
    activePakwayHouse.hubName,
    activePakwayHouse.streetAddress,
    activePakwayHouse.city,
    activePakwayHouse.contactPhone,
    activePakwayHouse.instructions,
  ]);

  const [riderKycList, setRiderKycList] = useState<RiderKycApplication[]>(
    INITIAL_RIDER_KYC_LIST
  );

  // Modal 1: Customer Request / Payment / Ledger Entry Full Detail
  const [inspectedOrder, setInspectedOrder] = useState<{
    order: SourcingOrder;
    mode: 'request-detail' | 'payment-detail' | 'history-detail';
  } | null>(null);
  const [approvingOrderId, setApprovingOrderId] = useState<string | null>(null);

  // Modal 2: Rider KYC Document Image & Identity Viewer
  const [inspectedRiderKyc, setInspectedRiderKyc] = useState<{
    rider: RiderKycApplication;
    activeDocId: string;
  } | null>(null);

  // Modal 3: Full-Screen Click-to-Open Image Lightbox (for Customer Source Image or Payment SS)
  const [previewImageModal, setPreviewImageModal] = useState<{
    title: string;
    subtitle?: string;
    fileName: string;
    dataUrl?: string;
  } | null>(null);

  // Modal 4: User Account & Verification Detail Viewer
  const [inspectedUser, setInspectedUser] =
    useState<AdminManagedUserProfile | null>(null);

  // Structured Delivery Address Parser (uses real entered address details without fake defaults)
  const getStructuredDelivery = (order: SourcingOrder) => {
    if (order.deliveryDetails) {
      return order.deliveryDetails;
    }
    const raw = order.destinationAddress || '';
    const phoneMatch = raw.match(/\(([^)]+)\)\s*$/);
    const phone = phoneMatch ? phoneMatch[1].trim() : '—';
    const withoutPhone = raw.replace(/\s*\([^)]+\)\s*$/, '').trim();
    const parts = withoutPhone
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    return {
      fullName: order.buyerName || parts[0] || 'Customer',
      phone,
      streetAddress:
        parts.length >= 3
          ? `${parts[1]}${parts[2] && !parts[2].toLowerCase().startsWith('flat') && !parts[2].toLowerCase().startsWith('apt') ? `, ${parts[2]}` : ''}`
          : parts[1] || raw || '—',
      aptSuite:
        parts.find(
          (p) =>
            p.toLowerCase().startsWith('flat') ||
            p.toLowerCase().startsWith('apt') ||
            p.toLowerCase().startsWith('suite') ||
            p.toLowerCase().startsWith('unit')
        ) || '—',
      city: parts.length >= 4 ? parts[parts.length - 3] : '—',
      stateProvince:
        parts.length >= 3 ? parts[parts.length - 2] : '—',
      postalCode:
        (parts[parts.length - 2] || '').match(/[A-Z0-9]{2,4}\s?[A-Z0-9]{2,4}$/i)?.[0] ||
        '—',
      country:
        order.buyerCountry || parts[parts.length - 1] || '—',
    };
  };

  const triggerToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 5000);
  };

  const allAdminOrders = orders;
  const updateAdminOrder = async (
    shown: SourcingOrder,
    updater: (order: SourcingOrder) => SourcingOrder
  ) => {
    if (!await onOrdersChange(prev => {
      const current = prev.find(o => o.id === shown.id);
      if (!current || current.status !== shown.status || current.assignedRiderUid !== shown.assignedRiderUid) {
        throw new Error('This order changed. Reopen it before submitting.');
      }
      return prev.map(o => o.id === shown.id ? updater(o) : o);
    })) return false;
    const orderId = shown.id;
    setInspectedOrder((prev) =>
      prev && prev.order.id === orderId
        ? { ...prev, order: updater(prev.order) }
        : prev
    );
    return true;
  };

  // =====================================================================
  // CALCULATION HELPER FOR EACH ORDER'S LEDGER AMOUNTS
  // =====================================================================
  const getOrderAmounts = (order: SourcingOrder) => {
    const hasFinalizedPrice = Boolean(
      order.lockedPriceUSD ||
        order.proposedPriceUSD ||
        order.productAmountUSD
    );
    const customerEstimateUSD = getSourceRequestEstimateUSD(order);
    const hasCustomerEstimate = customerEstimateUSD !== undefined;

    if (!hasFinalizedPrice) {
      return {
        hasFinalizedPrice: false,
        hasCustomerEstimate,
        customerEstimateUSD: customerEstimateUSD || 0,
        prodUSD: 0,
        riderFeeUSD: 0,
        itemAndServiceUSD: 0,
        riderTotalUSD: 0,
        riderTotalPKR: 0,
        pakwayFee5USD: 0,
        pakwayFee5PKR: 0,
        grandTotalUSD: 0,
        grandTotalPKR: 0,
      };
    }

    const prodUSD = Number(order.productAmountUSD || order.estimatedPriceUSD || 0);
    const defaultAdminRiderFee =
      order.riderFeeTier === 'extra-full-day'
        ? riderFeeConfig.extraFullDayFeeUSD
        : riderFeeConfig.regularPerOrderFeeUSD;
    const riderFeeUSD = Number(order.riderServiceFeeUSD || defaultAdminRiderFee);
    const itemAndServiceUSD = Number((prodUSD + riderFeeUSD).toFixed(2));
    const riderTotalUSD = getRiderPayoutUSD(order, prodUSD, riderFeeUSD);
    const riderTotalPKR = Math.round(riderTotalUSD * PKR_PER_USD);

    const pakwayFee5USD =
      order.pakwayServiceFeeUSD ?? Number((itemAndServiceUSD * 0.05).toFixed(2));
    const pakwayFee5PKR = Math.round(pakwayFee5USD * PKR_PER_USD);

    const grandTotalUSD =
      order.lockedPriceUSD ||
      order.proposedPriceUSD ||
      Number((itemAndServiceUSD + pakwayFee5USD).toFixed(2));
    const grandTotalPKR =
      order.lockedPricePKR || Math.round(grandTotalUSD * PKR_PER_USD);

    return {
      hasFinalizedPrice: true,
      hasCustomerEstimate,
      customerEstimateUSD: customerEstimateUSD || 0,
      prodUSD,
      riderFeeUSD,
      itemAndServiceUSD,
      riderTotalUSD,
      riderTotalPKR,
      pakwayFee5USD,
      pakwayFee5PKR,
      grandTotalUSD,
      grandTotalPKR,
    };
  };

  // =====================================================================
  // VERIFY & REJECT HANDLERS
  // =====================================================================
  const handleVerifyCustomerRequest = async (order: SourcingOrder) => {
    if (
      order.status !== 'Pending Admin Review' &&
      order.status !== 'Rejected by Admin'
    ) {
      triggerToast(
        `The order for ${orderCustomerName(order)} is already past initial review (${order.status}).`
      );
      return;
    }
    if (approvingOrderId || !onApproveCustomerRequest) {
      if (!onApproveCustomerRequest) triggerToast('Admin approval service is unavailable. Refresh the Admin portal and try again.');
      return;
    }
    setApprovingOrderId(order.id);
    try {
      await onApproveCustomerRequest(order.id);
      setInspectedOrder((current) => current?.order.id === order.id
        ? {
            ...current,
            order: {
              ...current.order,
              status: 'Approved - Live in Rider Marketplace',
              marketplaceOpen: true,
              destinationAddress: 'Private',
            },
          }
        : current);
      triggerToast(`Order for ${orderCustomerName(order)} verified and opened to Verified Riders.`);
    } catch (error) {
      let message = error instanceof Error ? error.message : 'Could not approve this request. Please try again.';
      try {
        const details = JSON.parse(message) as { error?: string };
        if (typeof details.error === 'string') message = details.error;
      } catch {
        // Keep the direct server or transaction error.
      }
      if (/Missing or insufficient permissions/i.test(message)) {
        message = 'Firestore denied Admin approval. Publish the current firestore.rules to the (default) database and try again.';
      }
      triggerToast(message);
    } finally {
      setApprovingOrderId((current) => current === order.id ? null : current);
    }
  };

  const handleRejectCustomerRequest = async (order: SourcingOrder) => {
    if (
      isOrderPaymentVerifiedByAdmin(order)
    ) {
      triggerToast(
        `The order for ${orderCustomerName(order)} is already paid/in dispatch (${order.status}) and cannot be rejected here.`
      );
      return;
    }
    if (!await updateAdminOrder(order, (item) => ({
      ...item,
      status: 'Rejected by Admin',
      marketplaceOpen: false,
    }))) return;
    triggerToast(
      `Order for ${orderCustomerName(order)} rejected by Admin.`
    );
  };

  const handleRemoveOrder = async (order: SourcingOrder) => {
    const confirmed = await requestAdminConfirmation({
      title: 'Permanently Delete Order',
      message: `Permanently delete “${order.title}” for ${orderCustomerName(order)} and its private delivery record?`,
      confirmLabel: 'Delete Order',
      tone: 'danger',
    });
    if (!confirmed) return;
    const deleted = await onOrdersChange((prev) =>
      prev.filter((item) => item.id !== order.id)
    );
    if (!deleted) {
      triggerToast('Could not delete this order. Please refresh and try again.');
      return;
    }
    if (inspectedOrder?.order.id === order.id) {
      setInspectedOrder(null);
    }
    triggerToast(`Order for ${orderCustomerName(order)} permanently deleted from Admin Console.`);
  };

  const [pendingReviews, setPendingReviews] = useState<Set<string>>(() => new Set());
  const canReview = (order: SourcingOrder, approve: boolean) =>
    !pendingReviews.has(order.id) &&
    (isPaymentReviewPending(order.status) || (approve && order.status === 'Payment Rejected by Admin')) &&
    (!approve || Boolean((order.paymentScreenshot || order.depositSlip)?.dataUrl && Number(order.lockedPriceUSD) > 0));

  const handlePaymentReview = async (order: SourcingOrder, approve: boolean) => {
    if (!canReview(order, approve)) return;
    setPendingReviews((prev) => new Set(prev).add(order.id));
    try {
      await onReviewPayment(order, approve);
      setInspectedOrder((prev) => prev?.order.id === order.id ? null : prev);
      triggerToast(approve
        ? `Payment verified for ${orderCustomerName(order)}. The rider can now send the vendor details and proof.`
        : order.stripePaymentStatus === 'succeeded'
          ? `Receipt flagged for ${orderCustomerName(order)}. Review the existing card payment before approving.`
          : `Payment proof rejected for ${orderCustomerName(order)}. The buyer can submit a new receipt.`);
    } catch (error) {
      triggerToast(error instanceof Error ? error.message : 'Could not save this payment review. Please try again.');
    } finally {
      setPendingReviews((prev) => {
        const next = new Set(prev);
        next.delete(order.id);
        return next;
      });
    }
  };

  const [payingVendor, setPayingVendor] = useState(false);
  const markVendorPaid = async (order: SourcingOrder) => {
    if (payingVendor) return;
    setPayingVendor(true);
    try {
      await confirmVendorTransfer(order);
      setInspectedOrder(null);
      triggerToast(`Vendor payment recorded for ${orderCustomerName(order)}. The rider can now buy the product.`);
    } catch (error) {
      triggerToast(error instanceof Error ? error.message : 'Could not record the vendor transfer.');
    } finally { setPayingVendor(false); }
  };

  const handleAdminAdvanceTrackingStatus = async (
    order: SourcingOrder,
    nextStatus: 'Purchased & In Transit via GENX' | 'Delivered'
  ) => {
    if (!await updateAdminOrder(order, (item) => ({
      ...item,
      status: nextStatus,
      marketplaceOpen: false,
      dispatchedAt:
        nextStatus === 'Purchased & In Transit via GENX'
          ? item.dispatchedAt ||
            `Admin Confirmed GENX Handover at ${new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}`
          : item.dispatchedAt,
    }))) return;
    triggerToast(
      nextStatus === 'Delivered'
        ? `Order for ${orderCustomerName(order)} marked as Delivered & Completed!`
        : `Order for ${orderCustomerName(order)} updated to In Transit via GENX Cargo!`
    );
  };

  const handleRiderKycDecision = (
    riderId: string,
    decision: 'verified' | 'rejected'
  ) => {
    const target = riderKycList.find((r) => r.id === riderId);
    setRiderKycList((prev) =>
      prev.map((r) => (r.id === riderId ? { ...r, status: decision } : r))
    );
    setInspectedRiderKyc((prev) =>
      prev && prev.rider.id === riderId
        ? { ...prev, rider: { ...prev.rider, status: decision } }
        : prev
    );
    triggerToast(
      decision === 'verified'
        ? `Rider KYC for ${target?.fullName} (${target?.cnicNumber}) VERIFIED!`
        : `Rider KYC for ${target?.fullName} (${target?.cnicNumber}) REJECTED.`
    );
  };

  const handleManagedUserDecision = async (
    user: AdminManagedUserProfile,
    approve: boolean
  ) => {
    // Buyer accounts become active at signup; Admin review here is reserved for Rider KYC.
    if (user.role !== 'rider') {
      triggerToast('Buyer accounts are active after signup. Only Rider KYC needs Admin review.');
      return;
    }
    if (!onAdminUpdateUserVerification) {
      triggerToast('Admin account verification handler is not connected.');
      return;
    }
    const newStatus =
      user.role === 'rider'
        ? approve
          ? 'KYC Verified'
          : 'Rejected'
        : approve
        ? 'Verified Buyer'
        : 'Rejected by Admin';
    setUpdatingUserUid(user.uid);
    try {
      await onAdminUpdateUserVerification(
        user.uid,
        user.fullName || user.email || 'User',
        user.role,
        newStatus
      );
      setInspectedUser((prev) =>
        prev && prev.uid === user.uid
          ? { ...prev, verificationStatus: newStatus }
          : prev
      );
      triggerToast(
        `${user.role === 'rider' ? 'Rider' : 'Buyer'} "${
          user.fullName || user.email || user.uid
        }" updated to ${newStatus}!`
      );
    } catch (err) {
      triggerToast(
        err instanceof Error
          ? err.message
          : 'Could not update account verification status.'
      );
    } finally {
      setUpdatingUserUid(null);
    }
  };

  const handleToggleBuyerBlocked = async (user: AdminManagedUserProfile) => {
    if (user.role !== 'buyer') return;
    if (!onAdminSetBuyerBlocked) {
      triggerToast('Buyer block control is not connected to the Admin service.');
      return;
    }
    const nextBlocked = !user.isBlocked;
    setUpdatingUserUid(user.uid);
    try {
      await onAdminSetBuyerBlocked(user.uid, user.fullName || user.email || 'Buyer', nextBlocked);
      setInspectedUser((previous) =>
        previous?.uid === user.uid ? { ...previous, isBlocked: nextBlocked } : previous
      );
      triggerToast(`Buyer account ${nextBlocked ? 'blocked' : 'unblocked'} successfully.`);
    } catch (error) {
      triggerToast(error instanceof Error ? error.message : 'Could not update Buyer account access.');
    } finally {
      setUpdatingUserUid(null);
    }
  };

  const handleDeleteManagedUser = async (user: AdminManagedUserProfile) => {
    if (user.role === 'admin') return;
    if (!onAdminDeleteUser) {
      triggerToast('User deletion is not connected to the Admin service.');
      return;
    }
    const name = user.fullName || user.email || user.uid;
    const confirmed = await requestAdminConfirmation({
      title: 'Remove User Account',
      message: `Remove ${name}'s account and private profile from PakWay? Their order history will remain in the audit register.`,
      confirmLabel: 'Delete User',
      tone: 'danger',
    });
    if (!confirmed) return;
    setUpdatingUserUid(user.uid);
    try {
      const authIdentityDeleted = await onAdminDeleteUser(user.uid, name);
      if (inspectedUser?.uid === user.uid) setInspectedUser(null);
      triggerToast(authIdentityDeleted
        ? `User account for ${name} was deleted.`
        : `${name}'s private profile was removed. Firebase sign-in could not be deleted from this server, but access is blocked.`);
    } catch (error) {
      triggerToast(error instanceof Error ? error.message : 'Could not delete this user account.');
    } finally {
      setUpdatingUserUid(null);
    }
  };

  const firestoreUsersNonAdmin = registeredUsers.filter(
    (u) => u.role !== 'admin' && !u.isDeleted
  );
  const pendingApprovalUsersCount = firestoreUsersNonAdmin.filter((u) =>
    u.role === 'rider' && (u.verificationStatus || '').toLowerCase().includes('pending')
  ).length;
  const firestoreRiders = registeredUsers.filter((u) => u.role === 'rider');

  const handleSaveRiderServiceFeeConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const regularVal = Number(regularFeeInput);
    const extraVal = Number(extraFullDayFeeInput);
    if (!regularVal || regularVal <= 0 || !extraVal || extraVal <= 0) {
      triggerToast(
        'Please enter valid positive USD amounts for both Regular Per-Order and Extra Full-Day Rider Service Fees.'
      );
      return;
    }
    const cleanRegular = Number(regularVal.toFixed(2));
    const cleanExtra = Number(extraVal.toFixed(2));
    if (!await onRiderFeeConfigChange({
      regularPerOrderFeeUSD: cleanRegular,
      extraFullDayFeeUSD: cleanExtra,
      updatedAt: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
    })) return;
    triggerToast(
      `Admin Fixed Rider Service Fee Updated: Regular Per-Order $${cleanRegular.toFixed(2)} USD · Extra Full-Day $${cleanExtra.toFixed(2)} USD`
    );
  };

  const handleSavePakwayHouseConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onPakwayHouseConfigChange) return;
    const hubName = hubNameInput.trim();
    const streetAddress = hubStreetInput.trim();
    const city = hubCityInput.trim();
    if (hubName.length < 2 || streetAddress.length < 2 || city.length < 2) {
      triggerToast('Enter Hub Name, Street Address, and City for PakWay House.');
      return;
    }
    setSavingHubAddress(true);
    try {
      const saved = await onPakwayHouseConfigChange({
        hubName,
        streetAddress,
        city,
        contactPhone: hubPhoneInput.trim() || undefined,
        instructions: hubInstructionsInput.trim() || undefined,
        updatedAt: new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        }),
      });
      if (saved) {
        triggerToast(`PakWay House delivery address updated to "${hubName}, ${city}" for all Riders!`);
      }
    } finally {
      setSavingHubAddress(false);
    }
  };

  const handleShopImageUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressedDataUrl = await compressImageFileToDataUrl(file);
      setNewShopImageUrl(compressedDataUrl);
      setUploadedShopImageName(file.name);
      triggerToast(`Uploaded article photo: ${file.name}`);
    } catch {
      triggerToast('Could not read uploaded image file.');
    }
  };

  const handleStartEditShopArticle = (item: AdminShopArticleItem) => {
    setEditingShopId(item.id);
    setNewShopName(item.shopName);
    setNewArticleName(item.articleName);
    setNewShopCategory(item.category);
    setNewShopCity(item.city || 'Lahore');
    setNewShopRating(item.rating || '5.0');
    setNewShopPricePKR(item.pricePKR);
    setNewShopPriceUSD(item.priceUSD);
    setNewShopDescription(item.description);
    setNewShopImageUrl(item.imageUrl);
    setUploadedShopImageName('Current Article Photo');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCancelEditShopArticle = () => {
    setEditingShopId(null);
    setNewShopName('');
    setNewArticleName('');
    setNewShopCategory('');
    setNewShopPricePKR('');
    setNewShopPriceUSD('');
    setNewShopDescription('');
    setNewShopImageUrl('');
    setUploadedShopImageName('');
  };

  const handleAddShopArticle = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanArticleTitle = newShopName.trim();
    const cleanCustomTag = newArticleName.trim();
    const cleanCategory = newShopCategory.trim();
    if (!cleanArticleTitle) {
      triggerToast('Please enter the Article Title / Product Name.');
      return;
    }

    const formattedPKR = newShopPricePKR.trim()
      ? newShopPricePKR.trim()
      : 'From Rs 8,500';
    const formattedUSD = newShopPriceUSD.trim()
      ? newShopPriceUSD.trim()
      : '~$30 USD';

    if (editingShopId) {
      if (!await updateShopArticles((prev) =>
        prev.map((item) =>
          item.id === editingShopId
            ? {
                ...item,
                shopName: cleanArticleTitle,
                articleName: cleanCustomTag,
                category: cleanCategory,
                description:
                  newShopDescription.trim() ||
                  `${cleanArticleTitle} sourced directly from ${newShopCity.trim() || 'Lahore'}.`,
                city: newShopCity.trim() || 'Lahore',
                pricePKR: formattedPKR,
                priceUSD: formattedUSD,
                rating: newShopRating.trim() || '5.0',
                imageUrl:
                  newShopImageUrl.trim() || SHOP_ARTICLE_PRESET_IMAGES[0].url,
              }
            : item
        )
      )) return;
      triggerToast(
        `Updated Article "${cleanArticleTitle}" on the Landing Page!`
      );
      handleCancelEditShopArticle();
      return;
    }

    const newEntry: AdminShopArticleItem = {
      id: `art-${Date.now()}`,
      shopName: cleanArticleTitle,
      articleName: cleanCustomTag,
      category: cleanCategory,
      description:
        newShopDescription.trim() ||
        `${cleanArticleTitle} sourced directly from ${newShopCity.trim() || 'Lahore'}.`,
      city: newShopCity.trim() || 'Lahore',
      pricePKR: formattedPKR,
      priceUSD: formattedUSD,
      rating: newShopRating.trim() || '5.0',
      imageUrl: newShopImageUrl.trim() || SHOP_ARTICLE_PRESET_IMAGES[0].url,
      createdAt: 'Just added by Admin',
    };

    if (!await updateShopArticles((prev) => [newEntry, ...prev])) return;
    setNewShopName('');
    setNewArticleName('');
    setNewShopCategory('');
    setNewShopPricePKR('');
    setNewShopPriceUSD('');
    setNewShopDescription('');
    setNewShopImageUrl('');
    setUploadedShopImageName('');
    triggerToast(
      `Added Article "${cleanArticleTitle}" — now live on the Landing Page!`
    );
  };

  const handleDeleteShopArticle = async (item: AdminShopArticleItem) => {
    if (editingShopId === item.id) {
      handleCancelEditShopArticle();
    }
    if (!await updateShopArticles((prev) => prev.filter((s) => s.id !== item.id))) return;
    triggerToast(
      `Removed Article "${item.shopName}" from the Landing Page.`
    );
  };

  const handleClearAllShopArticles = async () => {
    handleCancelEditShopArticle();
    if (!await updateShopArticles([])) return;
    triggerToast(
      'All articles removed — the Landing Page now has 0 listed articles.'
    );
  };

  // =====================================================================
  // STRICT STAGE-ISOLATED SECTION QUEUES & FINANCIAL LEDGER TOTALS
  // =====================================================================
  const CUSTOMER_REQUEST_STATUSES = new Set([
    'Pending Admin Review',
    'Approved - Live in Rider Marketplace',
    'Awaiting Rider Quote',
    'In Chat & Price Negotiation',
    'Quote Received - Action Required',
    'Rejected by Admin',
  ]);

  const PAYMENT_VERIFICATION_STATUSES = new Set([
    'Payment SS Uploaded - Pending Admin Verification',
    'Payment Under Admin Review',
    'Payment Rejected by Admin',
    'Payment Verified - Proceed with Purchase & Dispatch',
    'Payment Verified - Ready to Purchase & Ship',
    'Vendor Receipt Uploaded',
    'Vendor Details Sent to Admin',
  ]);

  const DISPATCH_DELIVERY_STATUSES = new Set([
    'Product Funds Confirmed',
    'Purchased - Awaiting PakWay House Handover',
    'Submitted to PakWay House',
    'Purchased & In Transit via GENX',
    'Delivered',
  ]);

  const customerRequestOrders = allAdminOrders.filter((o) =>
    CUSTOMER_REQUEST_STATUSES.has(o.status)
  );

  const visibleCustomerRequestOrders = customerRequestOrders.filter((o) => {
    if (customerRequestFilter === 'pending') return o.status === 'Pending Admin Review';
    if (customerRequestFilter === 'marketplace') {
      return o.status === 'Approved - Live in Rider Marketplace' || o.status === 'Awaiting Rider Quote';
    }
    if (customerRequestFilter === 'negotiation') {
      return o.status === 'In Chat & Price Negotiation' || o.status === 'Quote Received - Action Required';
    }
    if (customerRequestFilter === 'rejected') return o.status === 'Rejected by Admin';
    return true;
  });

  const paymentOrders = allAdminOrders
    .filter((o) => PAYMENT_VERIFICATION_STATUSES.has(o.status))
    .sort((a, b) => {
      const rank = (s: string) =>
        s === 'Payment SS Uploaded - Pending Admin Verification' || s === 'Payment Under Admin Review'
          ? 0
          : s === 'Payment Rejected by Admin'
          ? 1
          : 2;
      return rank(a.status) - rank(b.status);
    });

  const visiblePaymentOrders = paymentOrders.filter((o) => {
    if (paymentFilter === 'pending') {
      return (
        o.status === 'Payment SS Uploaded - Pending Admin Verification' ||
        o.status === 'Payment Under Admin Review' ||
        o.status === 'Payment Rejected by Admin'
      );
    }
    if (paymentFilter === 'verified') {
      return (
        o.status === 'Payment Verified - Proceed with Purchase & Dispatch' ||
        o.status === 'Payment Verified - Ready to Purchase & Ship' ||
        o.status === 'Vendor Receipt Uploaded' ||
        o.status === 'Vendor Details Sent to Admin'
      );
    }
    return true;
  });

  const awaitingDepositOrders = allAdminOrders.filter(
    (o) =>
      o.status === 'Deal Locked - Awaiting Bank Deposit' ||
      o.status === 'Deal Done - Awaiting Payment'
  );

  const dispatchOrders = allAdminOrders.filter((o) =>
    DISPATCH_DELIVERY_STATUSES.has(o.status)
  );

  const pricedOrders = allAdminOrders.filter(
    (o) =>
      getOrderAmounts(o).hasFinalizedPrice &&
      o.status !== 'Rejected by Admin' &&
      o.status !== 'Price Scam Issue - Transferred to Admin'
  );

  const ledgerTotals = pricedOrders.reduce(
    (acc, order) => {
      const {
        prodUSD,
        riderFeeUSD,
        riderTotalUSD,
        riderTotalPKR,
        pakwayFee5USD,
        pakwayFee5PKR,
        grandTotalUSD,
        grandTotalPKR,
      } = getOrderAmounts(order);

      const isVerified = isOrderPaymentVerifiedByAdmin(order);

      acc.grossUSD += grandTotalUSD;
      acc.grossPKR += grandTotalPKR;
      acc.pakwayFeeUSD += pakwayFee5USD;
      acc.pakwayFeePKR += pakwayFee5PKR;
      acc.riderTotalUSD += riderTotalUSD;
      acc.riderTotalPKR += riderTotalPKR;
      acc.productPoolUSD += prodUSD;
      acc.riderServicePoolUSD += riderFeeUSD;

      if (isVerified) {
        acc.verifiedPakwayFeeUSD += pakwayFee5USD;
        acc.verifiedRiderTotalUSD += riderTotalUSD;
      } else if (
        order.status !== 'Rejected by Admin' &&
        order.status !== 'Payment Rejected by Admin'
      ) {
        acc.pendingPakwayFeeUSD += pakwayFee5USD;
        acc.pendingRiderTotalUSD += riderTotalUSD;
      }

      return acc;
    },
    {
      grossUSD: 0,
      grossPKR: 0,
      pakwayFeeUSD: 0,
      pakwayFeePKR: 0,
      verifiedPakwayFeeUSD: 0,
      pendingPakwayFeeUSD: 0,
      riderTotalUSD: 0,
      riderTotalPKR: 0,
      productPoolUSD: 0,
      riderServicePoolUSD: 0,
      verifiedRiderTotalUSD: 0,
      pendingRiderTotalUSD: 0,
    }
  );

  const openScamIssueOrders = allAdminOrders.filter(
    (o) => o.status === 'Price Scam Issue - Transferred to Admin'
  );
  const resolvedScamIssueOrders = allAdminOrders.filter(
    (o) =>
      o.status !== 'Price Scam Issue - Transferred to Admin' &&
      Boolean(o.priceScamIssue?.reported)
  );

  const handleResolveScamPriceIssue = async (order: SourcingOrder) => {
    if (!await updateAdminOrder(order, (item) =>
      resolvePriceScamIssueByAdmin(
        item,
        'Admin verified Customer scam price report, penalized offending Rider quote, and re-opened order for verified Rider sourcing.'
      )
    )) return;
    triggerToast(
      `Price issue for ${orderCustomerName(order)} resolved by Admin. Rider quote cleared and order reopened.`
    );
  };

  // Frosted Glass Semantic Status Indicator (visually distinct from solid CTA buttons)
  const renderCompactStatusBadge = (order: SourcingOrder) => {
    if (order.status === 'Price Scam Issue - Transferred to Admin') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-600 text-white border border-rose-500 text-[11px] font-bold whitespace-nowrap shadow-xs">
          <AlertTriangle className="w-3.5 h-3.5 text-rose-100 shrink-0" />
          <span>Scam Price Issue</span>
        </span>
      );
    }
    if (
      order.status === 'Rejected by Admin' ||
      order.status === 'Payment Rejected by Admin'
    ) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50/90 border border-rose-200/90 text-[11px] font-bold text-rose-700 whitespace-nowrap">
          <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
          <span>Rejected</span>
        </span>
      );
    }
    if (order.status === 'Delivered') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50/95 border border-emerald-300/80 text-[11px] font-bold text-emerald-800 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          <span>Delivered ✓</span>
        </span>
      );
    }
    if (['Vendor Receipt Uploaded', 'Vendor Details Sent to Admin', 'Product Funds Confirmed', 'Purchased - Awaiting PakWay House Handover', 'Submitted to PakWay House'].includes(order.status)) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50/90 border border-emerald-200/90 text-[11px] font-semibold text-emerald-800 whitespace-nowrap">
          {order.status === 'Product Funds Confirmed' ? 'Vendor paid' : order.status}
        </span>
      );
    }
    if (order.status === 'Purchased & In Transit via GENX') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-teal-50/95 border border-teal-200/90 text-[11px] font-bold text-teal-800 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 text-teal-600 shrink-0" />
          <span>In Transit · GENX</span>
        </span>
      );
    }
    if (
      order.status === 'Payment Verified - Proceed with Purchase & Dispatch' ||
      order.status === 'Payment Verified - Ready to Purchase & Ship'
    ) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50/95 border border-emerald-200/90 text-[11px] font-bold text-emerald-800 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          <span>Payment Verified</span>
        </span>
      );
    }
    if (order.status === 'Approved - Live in Rider Marketplace') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50/95 border border-emerald-200/90 text-[11px] font-bold text-emerald-800 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          <span>Request Verified</span>
        </span>
      );
    }
    if (
      order.status === 'In Chat & Price Negotiation' ||
      order.status === 'Quote Received - Action Required'
    ) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-50/95 border border-sky-200/90 text-[11px] font-bold text-sky-800 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 text-sky-600 shrink-0" />
          <span>In Rider Chat</span>
        </span>
      );
    }
    if (
      order.status === 'Deal Locked - Awaiting Bank Deposit' ||
      order.status === 'Deal Done - Awaiting Payment'
    ) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50/95 border border-amber-200/90 text-[11px] font-bold text-amber-800 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          <span>Awaiting Payment</span>
        </span>
      );
    }
    if (
      order.status === 'Payment SS Uploaded - Pending Admin Verification' ||
      order.status === 'Payment Under Admin Review'
    ) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50/95 border border-amber-300/80 text-[11px] font-bold text-amber-900 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          <span>SS Pending Verify</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50/95 border border-amber-200/90 text-[11px] font-bold text-amber-800 whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
        <span>Pending Review</span>
      </span>
    );
  };

  const navGroups: {
    groupTitle: string;
    items: {
      id: AdminSection;
      label: string;
      badge: string;
      icon: React.ComponentType<{ className?: string }>;
    }[];
  }[] = [
    {
      groupTitle: 'Orders & Verification',
      items: [
        {
          id: 'customer-requests',
          label: 'Customer Requests',
          badge: `${customerRequestOrders.length}`,
          icon: ShoppingBag,
        },
        {
          id: 'user-verifications',
          label: 'Users & Approvals',
          badge: `${
            pendingApprovalUsersCount > 0
              ? `${pendingApprovalUsersCount} Pending`
              : firestoreUsersNonAdmin.length
          }`,
          icon: Users,
        },
        {
          id: 'payment-verifications',
          label: 'Payment Verification',
          badge: `${paymentOrders.length}`,
          icon: Receipt,
        },
        {
          id: 'dispatch-delivery',
          label: 'Dispatch & Delivery',
          badge: `${dispatchOrders.length}`,
          icon: Truck,
        },
        {
          id: 'scam-issues',
          label: 'Scam Price Issues',
          badge: `${openScamIssueOrders.length}`,
          icon: AlertTriangle,
        },
        {
          id: 'order-history',
          label: 'Master Order History',
          badge: `${allAdminOrders.length}`,
          icon: History,
        },
      ],
    },
    {
      groupTitle: 'Catalog & Rider Ops',
      items: [
        {
          id: 'shop-articles',
          label: 'Article List',
          badge: `${activeShopArticles.length}`,
          icon: Tag,
        },
        {
          id: 'rider-service-fee',
          label: 'Rider Service Fee',
          badge: `$${riderFeeConfig.regularPerOrderFeeUSD} / $${riderFeeConfig.extraFullDayFeeUSD}`,
          icon: Bike,
        },
        {
          id: 'rider-kyc',
          label: 'Rider KYC Docs',
          badge: `${firestoreRiders.length + riderKycList.length}`,
          icon: Shield,
        },
      ],
    },
    {
      groupTitle: 'Financial Ledgers',
      items: [
        {
          id: 'pakway-ledger',
          label: 'PakWay 5% Ledger',
          badge: `$${ledgerTotals.pakwayFeeUSD.toFixed(2)}`,
          icon: Percent,
        },
        {
          id: 'rider-ledger',
          label: 'Rider Amount Ledger',
          badge: `$${ledgerTotals.riderTotalUSD.toFixed(0)}`,
          icon: Wallet,
        },
        {
          id: 'rider-withdrawals',
          label: 'Rider Withdrawals',
          badge: `${pendingRiderWithdrawals.length} Pending`,
          icon: Landmark,
        },
      ],
    },
  ];

  return (
    <div className="admin-dashboard min-h-screen liquid-glass-canvas text-slate-900 font-sans relative overflow-x-clip selection:bg-emerald-500/20 selection:text-emerald-900">
      {/* ================================================================= */}
      {/* EXECUTIVE LIQUID-GLASS TOP NAVBAR */}
      {/* ================================================================= */}
      <header className="sticky top-0 z-40 liquid-glass-navbar">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          {/* Left: Brand + Clean Console Label */}
          <div className="flex items-center gap-3.5 shrink-0">
            <PakWayLogo size="md" />
            <div className="h-5 w-px bg-emerald-900/15 hidden sm:block" />
            <span className="hidden sm:inline-block text-xs font-bold uppercase tracking-wider text-emerald-800 whitespace-nowrap">
              Admin Console
            </span>
          </div>

          {/* Right: Glass Quick Actions + Admin Identity + Log Out */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setActiveSection('shop-articles')}
              className={`hidden md:inline-flex items-center gap-2 px-4 py-2 rounded-2xl text-xs font-bold cursor-pointer whitespace-nowrap ${
                activeSection === 'shop-articles'
                  ? 'liquid-glass-btn-primary'
                  : 'liquid-glass-btn-secondary'
              }`}
            >
              <Tag className="w-3.5 h-3.5 shrink-0" />
              <span>Article List ({activeShopArticles.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSection('rider-service-fee')}
              className={`hidden md:inline-flex items-center gap-2 px-4 py-2 rounded-2xl text-xs font-bold cursor-pointer whitespace-nowrap ${
                activeSection === 'rider-service-fee'
                  ? 'liquid-glass-btn-primary'
                  : 'liquid-glass-btn-secondary'
              }`}
            >
              <Bike className="w-3.5 h-3.5 shrink-0" />
              <span className="tabular-nums">
                Rider Fee: ${riderFeeConfig.regularPerOrderFeeUSD} / $
                {riderFeeConfig.extraFullDayFeeUSD}
              </span>
            </button>

            <div className="hidden lg:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 whitespace-nowrap">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Master Admin</span>
            </div>

            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl liquid-glass-btn-secondary hover:!text-rose-700 hover:!border-rose-300/80 text-xs font-bold cursor-pointer whitespace-nowrap"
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
            className="fixed top-20 right-4 left-4 sm:left-auto sm:max-w-md z-50"
          >
            <div className="px-5 py-3.5 rounded-3xl liquid-glass-emerald text-white flex items-center justify-between gap-4 shadow-xl">
              <div className="flex items-center gap-2.5 text-xs sm:text-sm font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-200 shrink-0" />
                <span>{toastMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => setToastMessage(null)}
                className="text-emerald-100 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* MAIN EXECUTIVE WORKSPACE — ALIGNED SIDEBAR + KPI + CONTENT GRID */}
      {/* ================================================================= */}
      <main className="relative z-10 max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT NAVIGATION SIDEBAR (3 Cols, Flush at Top of Workspace) */}
          <aside className="lg:col-span-3 liquid-glass-panel rounded-[28px] p-4 space-y-3.5 lg:sticky lg:top-20 self-start">
            <div className="px-2 pb-3 border-b border-emerald-900/10 flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-2xl liquid-glass-orb text-emerald-700 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="font-display text-xs font-extrabold text-slate-900 leading-tight truncate">
                    Admin Navigation
                  </div>
                  <div className="text-[11px] font-medium text-slate-500 truncate">
                    Operations &amp; Ledgers
                  </div>
                </div>
              </div>
            </div>

            {navGroups.map((group, groupIndex) => (
              <div
                key={group.groupTitle}
                className={
                  groupIndex > 0
                    ? 'pt-3 border-t border-emerald-900/[0.08] space-y-1.5'
                    : 'space-y-1.5'
                }
              >
                <div className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  {group.groupTitle}
                </div>
                <div className="space-y-1">
                  {group.items.map((item) => {
                    const IconComponent = item.icon;
                    const isActive = activeSection === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setActiveSection(item.id)}
                        className={`group w-full text-left px-2.5 py-2 rounded-2xl transition-all duration-150 cursor-pointer flex items-center justify-between gap-2 ${
                          isActive
                            ? 'liquid-glass-emerald text-white shadow-[0_10px_24px_-8px_rgba(6,78,59,0.42)]'
                            : 'text-slate-700 hover:bg-white/85 hover:text-slate-900 border border-transparent hover:border-white/95 hover:shadow-[0_6px_16px_-8px_rgba(6,78,59,0.16)]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                              isActive
                                ? 'bg-white/18 text-white'
                                : 'bg-white/85 border border-emerald-900/10 text-emerald-600 group-hover:border-emerald-300/70'
                            }`}
                          >
                            <IconComponent className="w-3.5 h-3.5 shrink-0" />
                          </span>
                          <span className="text-[13px] font-semibold truncate">
                            {item.label}
                          </span>
                        </div>
                        <span
                          className={`px-2.5 py-0.5 rounded-full font-mono text-[11px] font-bold shrink-0 tabular-nums ${
                            isActive
                              ? 'bg-white/20 text-white'
                              : 'bg-white/80 border border-emerald-900/10 text-slate-600'
                          }`}
                        >
                          {item.badge}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

            {/* Payment Escrow Summary Card inside Sidebar */}
            <div className="pt-3 border-t border-emerald-900/[0.08]">
              <div className="rounded-[20px] liquid-glass-well p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-bold text-slate-900">
                  <span>Payment Escrow</span>
                  <Building2 className="w-3.5 h-3.5 text-emerald-600" />
                </div>
                <div className="font-mono text-[11px] font-bold text-emerald-800">
                  PK36 ABPA 0010 0482 9104 0012
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums">
                  Rate: 1 USD = {PKR_PER_USD} PKR
                </div>
              </div>
            </div>
          </aside>

          {/* RIGHT WORKSPACE (9 Cols: KPI Strip + Active Section) */}
          <div className="lg:col-span-9 space-y-5 min-w-0">
            {/* TOP 4 SYMMETRICAL FROSTED GLASS KPI CARDS */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
              {/* KPI 1: Gross Customer Escrow */}
              <div
                onClick={() => setActiveSection('payment-verifications')}
                className={`group overflow-hidden liquid-glass-card rounded-3xl p-4 sm:p-5 cursor-pointer flex flex-col justify-between gap-3 ${
                  activeSection === 'payment-verifications'
                    ? 'ring-2 ring-emerald-500/45 !border-emerald-300'
                    : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 leading-tight">
                    Gross Customer Escrow
                  </span>
                  <div className="w-10 h-10 rounded-2xl liquid-glass-orb text-emerald-700 flex items-center justify-center shrink-0">
                    <Landmark className="w-4 h-4" />
                  </div>
                </div>
                <div>
                  <div className="font-mono text-xl xl:text-2xl font-extrabold text-slate-900 tabular-nums">
                    ${ledgerTotals.grossUSD.toFixed(2)}{' '}
                    <span className="text-[11px] font-bold text-slate-400">USD</span>
                  </div>
                  <div className="font-mono text-[11px] font-semibold text-emerald-700 mt-1 tabular-nums truncate">
                    PKR {ledgerTotals.grossPKR.toLocaleString()} · {allAdminOrders.length} Orders
                  </div>
                </div>
              </div>

              {/* KPI 2: PakWay 5% Service Fee Ledger */}
              <div
                onClick={() => setActiveSection('pakway-ledger')}
                className={`group overflow-hidden liquid-glass-card rounded-3xl p-4 sm:p-5 cursor-pointer flex flex-col justify-between gap-3 ${
                  activeSection === 'pakway-ledger'
                    ? 'ring-2 ring-emerald-500/45 !border-emerald-300'
                    : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 leading-tight">
                    PakWay 5% Fee Ledger
                  </span>
                  <div className="w-10 h-10 rounded-2xl liquid-glass-orb text-emerald-700 flex items-center justify-center shrink-0">
                    <Percent className="w-4 h-4" />
                  </div>
                </div>
                <div>
                  <div className="font-mono text-xl xl:text-2xl font-extrabold text-slate-900 tabular-nums">
                    ${ledgerTotals.pakwayFeeUSD.toFixed(2)}{' '}
                    <span className="text-[11px] font-bold text-slate-400">USD</span>
                  </div>
                  <div className="font-mono text-[11px] font-semibold text-emerald-700 mt-1 tabular-nums truncate">
                    PKR {ledgerTotals.pakwayFeePKR.toLocaleString()} (5% Fee)
                  </div>
                </div>
              </div>

              {/* KPI 3: Rider Amount Ledger */}
              <div
                onClick={() => setActiveSection('rider-ledger')}
                className={`group overflow-hidden liquid-glass-card rounded-3xl p-4 sm:p-5 cursor-pointer flex flex-col justify-between gap-3 ${
                  activeSection === 'rider-ledger'
                    ? 'ring-2 ring-emerald-500/45 !border-emerald-300'
                    : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 leading-tight">
                    Rider Payout Ledger
                  </span>
                  <div className="w-10 h-10 rounded-2xl liquid-glass-orb text-emerald-700 flex items-center justify-center shrink-0">
                    <Wallet className="w-4 h-4" />
                  </div>
                </div>
                <div>
                  <div className="font-mono text-xl xl:text-2xl font-extrabold text-slate-900 tabular-nums">
                    ${ledgerTotals.riderTotalUSD.toFixed(2)}{' '}
                    <span className="text-[11px] font-bold text-slate-400">USD</span>
                  </div>
                  <div className="font-mono text-[11px] font-semibold text-emerald-700 mt-1 tabular-nums truncate">
                    PKR {ledgerTotals.riderTotalPKR.toLocaleString()}
                  </div>
                </div>
              </div>

              {/* KPI 4: Article List & Rider KYC */}
              <div
                onClick={() => setActiveSection('shop-articles')}
                className={`group overflow-hidden liquid-glass-card rounded-3xl p-4 sm:p-5 cursor-pointer flex flex-col justify-between gap-3 ${
                  activeSection === 'shop-articles'
                    ? 'ring-2 ring-emerald-500/45 !border-emerald-300'
                    : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 leading-tight">
                    Listed Articles
                  </span>
                  <div className="w-10 h-10 rounded-2xl liquid-glass-orb text-emerald-700 flex items-center justify-center shrink-0">
                    <Tag className="w-4 h-4" />
                  </div>
                </div>
                <div>
                  <div className="font-mono text-xl xl:text-2xl font-extrabold text-slate-900 tabular-nums">
                    {activeShopArticles.length}{' '}
                    <span className="text-[11px] font-bold text-slate-400">Articles</span>
                  </div>
                  <div className="text-[11px] font-semibold text-emerald-700 mt-1 tabular-nums truncate">
                    Live on Landing · {firestoreRiders.length} Riders KYC
                  </div>
                </div>
              </div>
            </div>

            {/* ============================================================= */}
            {/* ============================================================= */}
            {/* SECTION 01: INCOMING CUSTOMER SOURCING REQUESTS */}
            {/* ============================================================= */}
            {activeSection === 'customer-requests' && (
              <motion.section
                key="sec-customer-requests"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-3.5"
              >
                {/* Section Header Panel */}
                <div className="liquid-glass-panel rounded-3xl p-5 sm:p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                        <ShoppingBag className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Customer Sourcing Queue</span>
                      </div>
                      <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900">
                        Incoming Customer Requests ({customerRequestOrders.length})
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                        Only new sourcing requests and active Rider-matching orders appear here. Paid deposits, dispatch parcels, and disputes live in their own dedicated sections.
                      </p>
                    </div>
                    <div className="px-4 py-2.5 rounded-2xl liquid-glass-well text-left sm:text-right shrink-0">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Sourcing Queue
                      </div>
                      <div className="font-mono text-lg font-extrabold text-slate-900 mt-0.5 tabular-nums">
                        {customerRequestOrders.length} Requests
                      </div>
                    </div>
                  </div>

                  {customerRequestOrders.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-emerald-900/10">
                      {(
                        [
                          { id: 'all', label: `All Sourcing (${customerRequestOrders.length})` },
                          {
                            id: 'pending',
                            label: `Pending Review (${customerRequestOrders.filter((o) => o.status === 'Pending Admin Review').length})`,
                          },
                          {
                            id: 'marketplace',
                            label: `Open for Riders (${customerRequestOrders.filter((o) => o.status === 'Approved - Live in Rider Marketplace' || o.status === 'Awaiting Rider Quote').length})`,
                          },
                          {
                            id: 'negotiation',
                            label: `In Chat (${customerRequestOrders.filter((o) => o.status === 'In Chat & Price Negotiation' || o.status === 'Quote Received - Action Required').length})`,
                          },
                          {
                            id: 'rejected',
                            label: `Rejected (${customerRequestOrders.filter((o) => o.status === 'Rejected by Admin').length})`,
                          },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setCustomerRequestFilter(tab.id)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                            customerRequestFilter === tab.id
                              ? 'liquid-glass-emerald text-white shadow-xs'
                              : 'liquid-glass-btn-secondary text-slate-700'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Aligned Column Header Strip */}
                {visibleCustomerRequestOrders.length > 0 && (
                  <div className="hidden xl:grid xl:grid-cols-[minmax(125px,1.05fr)_minmax(115px,0.95fr)_minmax(165px,1.45fr)_148px_280px] gap-3 px-5 py-2.5 rounded-2xl liquid-glass-well text-[11px] font-bold uppercase tracking-wider text-slate-500 items-center">
                    <div>Customer</div>
                    <div>Delivery To</div>
                    <div>Product &amp; Quote</div>
                    <div>Status</div>
                    <div className="text-right">Actions</div>
                  </div>
                )}

                {/* Customer Request Frosted Glass Cards */}
                <div className="space-y-3">
                  {visibleCustomerRequestOrders.length === 0 ? (
                    <div className="liquid-glass-panel rounded-3xl p-12 text-center space-y-3">
                      <div className="w-12 h-12 rounded-2xl liquid-glass-orb text-emerald-600 flex items-center justify-center mx-auto">
                        <ShoppingBag className="w-6 h-6" />
                      </div>
                      <div className="font-display text-lg font-extrabold text-slate-900">
                        {customerRequestOrders.length === 0
                          ? 'No Customer Sourcing Requests in Queue'
                          : 'No Sourcing Requests Match This Filter'}
                      </div>
                      <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
                        {customerRequestOrders.length === 0
                          ? 'When a Customer submits a Lahore sourcing request, it appears here for Admin verification.'
                          : 'Switch filter tabs above to view other sourcing requests.'}
                      </p>
                    </div>
                  ) : (
                    visibleCustomerRequestOrders.map((order) => {
                      const {
                        hasFinalizedPrice,
                        hasCustomerEstimate,
                        customerEstimateUSD,
                        grandTotalUSD,
                        grandTotalPKR,
                      } = getOrderAmounts(order);
                      const delivery = getStructuredDelivery(order);
                      const firstItem = getSourceRequestItems(order)[0] || null;
                      const hasAttachedImage = Boolean(
                        order.sourceImage ||
                          (order.items &&
                            order.items.some((it) => Boolean(it.sourceImage)))
                      );
                      const customerName = orderCustomerName(order);
                      const canVerifyRequest =
                        order.status === 'Pending Admin Review' ||
                        order.status === 'Rejected by Admin';
                      const canRejectRequest = order.status !== 'Rejected by Admin';

                      return (
                        <div
                          key={order.id}
                          data-testid={`order-${order.id}`}
                          onClick={() =>
                            setInspectedOrder({
                              order,
                              mode: 'request-detail',
                            })
                          }
                          className="liquid-glass-card rounded-3xl p-4 sm:px-5 sm:py-3.5 cursor-pointer"
                        >
                          <div className="grid grid-cols-1 md:grid-cols-12 xl:grid-cols-[minmax(125px,1.05fr)_minmax(115px,0.95fr)_minmax(165px,1.45fr)_148px_280px] gap-3 items-center">
                            {/* Col 1: Customer */}
                            <div className="md:col-span-3 xl:col-span-1 flex items-center gap-2.5 min-w-0">
                              <div className="w-9 h-9 rounded-2xl liquid-glass-emerald text-white font-display text-xs font-extrabold flex items-center justify-center shrink-0">
                                {customerName.charAt(0).toUpperCase()}
                              </div>
                              <div className="min-w-0">
                                <div title={customerName} className="font-bold text-slate-900 text-sm truncate">
                                  {customerName}
                                </div>
                                <div className="text-[11px] font-medium text-slate-500 truncate">
                                  {order.createdAt}
                                </div>
                              </div>
                            </div>

                            {/* Col 2: Destination */}
                            <div className="md:col-span-3 xl:col-span-1 min-w-0">
                              <div className="font-bold text-slate-800 text-xs truncate">
                                {delivery.fullName && delivery.fullName !== customerName && delivery.fullName !== 'Private'
                                  ? `To ${delivery.fullName}`
                                  : 'Delivery to'}
                              </div>
                              <div className="text-xs font-semibold text-emerald-700 truncate mt-0.5">
                                {delivery.city ? `${delivery.city}, ` : ''}
                                {delivery.country}
                              </div>
                            </div>

                            {/* Col 3: Product & Pricing */}
                            <div className="md:col-span-4 xl:col-span-1 min-w-0">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="font-bold text-slate-900 text-sm truncate">
                                  {firstItem ? firstItem.title : order.title}
                                </span>
                                {hasAttachedImage && (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 shrink-0">
                                    <ImageIcon className="w-3 h-3" />
                                    <span>Photo</span>
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-600 truncate mt-0.5 tabular-nums">
                                {firstItem?.productType
                                  ? `${firstItem.productType} · `
                                  : ''}
                                Lahore · Qty {order.quantity}
                                {hasFinalizedPrice
                                  ? ` · $${grandTotalUSD.toFixed(2)} (PKR ${grandTotalPKR.toLocaleString()})`
                                  : hasCustomerEstimate
                                  ? ` · Est. $${customerEstimateUSD}`
                                  : ` · Click Details`}
                              </div>
                            </div>

                            {/* Col 4: Status Badge */}
                            <div className="md:col-span-2 xl:col-span-1 flex items-center">
                              {renderCompactStatusBadge(order)}
                            </div>

                            {/* Col 5: Right Action Buttons (Uniform Single Horizontal Strip) */}
                            <div
                              className="md:col-span-12 xl:col-span-1 flex flex-wrap xl:flex-nowrap items-center justify-end gap-1.5 pt-2.5 xl:pt-0 border-t xl:border-t-0 border-emerald-900/10"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setInspectedOrder({
                                    order,
                                    mode: 'request-detail',
                                  })
                                }
                                className="h-8 px-2.5 rounded-xl liquid-glass-btn-secondary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <Eye className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                <span>Details</span>
                              </button>
                              {canVerifyRequest && (
                                <button
                                  type="button"
                                  disabled={approvingOrderId === order.id}
                                  onClick={() => handleVerifyCustomerRequest(order)}
                                  className="h-8 px-2.5 rounded-xl liquid-glass-btn-primary disabled:opacity-60 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:cursor-wait whitespace-nowrap shrink-0"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                  <span>{approvingOrderId === order.id ? 'Verifying…' : 'Verify'}</span>
                                </button>
                              )}
                              {canRejectRequest && (
                                <button
                                  type="button"
                                  onClick={() => handleRejectCustomerRequest(order)}
                                  className="h-8 px-2.5 rounded-xl liquid-glass-btn-danger text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  <XCircle className="w-3.5 h-3.5 shrink-0" />
                                  <span>Reject</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleRemoveOrder(order)}
                                title="Delete Order"
                                aria-label="Delete Order"
                                className="w-8 h-8 rounded-xl liquid-glass-btn-secondary hover:!bg-rose-50 hover:!border-rose-300 hover:!text-rose-700 text-slate-500 inline-flex items-center justify-center cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span className="sr-only">Delete Order</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </motion.section>
            )}

            {/* ============================================================= */}
            {/* SECTION 02: SCAM / WRONG PRICE ISSUE TRANSFERS FROM CUSTOMERS */}
            {/* ============================================================= */}
            {activeSection === 'scam-issues' && (
              <motion.section
                key="sec-scam-issues"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-4"
              >
                <div className="liquid-glass-panel rounded-3xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-rose-200/80">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-rose-700">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                      <span>Price Dispute &amp; Issue Resolution</span>
                    </div>
                    <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900">
                      Scam / Wrong Price Issues ({openScamIssueOrders.length})
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                      Active price disputes reported by Customers appear here until Admin clears the quote and reopens sourcing.
                    </p>
                  </div>
                  <div className="px-4 py-2.5 rounded-2xl bg-rose-50/90 border border-rose-200/90 text-left sm:text-right shrink-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-rose-700">
                      Open Disputes
                    </div>
                    <div className="font-mono text-lg font-extrabold text-rose-950 mt-0.5 tabular-nums">
                      {openScamIssueOrders.length} Reported
                    </div>
                  </div>
                </div>

                {openScamIssueOrders.length === 0 ? (
                  <div className="liquid-glass-panel rounded-3xl p-12 text-center space-y-3">
                    <div className="w-12 h-12 rounded-2xl liquid-glass-orb flex items-center justify-center mx-auto">
                      <ShieldCheck className="w-6 h-6 text-emerald-600" />
                    </div>
                    <div className="font-display text-base font-extrabold text-slate-900">
                      No Open Scam / Wrong Price Issues
                    </div>
                    <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                      If a Customer reports a Rider for quoting an inflated or wrong product price, the active dispute will appear here immediately.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    {openScamIssueOrders.map((order) => {
                      const issue = order.priceScamIssue;
                      const customerName = orderCustomerName(order);
                      return (
                        <div
                          key={order.id}
                          data-testid={`order-${order.id}`}
                          className="liquid-glass-card rounded-3xl p-5 sm:p-6 !border-rose-300/80 space-y-4 overflow-hidden"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-900/10 pb-3.5">
                            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                              <div className="w-8 h-8 rounded-xl bg-rose-600 text-white font-display text-xs font-extrabold flex items-center justify-center shrink-0">
                                {customerName.charAt(0).toUpperCase()}
                              </div>
                              <span title={customerName} className="font-bold text-slate-900 text-sm truncate">
                                {customerName}
                              </span>
                              <span className="px-2.5 py-1 rounded-xl bg-rose-50/90 border border-rose-200/90 text-[11px] font-bold text-rose-800 inline-flex items-center gap-1.5">
                                <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                <span>Issue Transferred · Pending Admin Action</span>
                              </span>
                              <span className="text-xs font-medium text-slate-500">
                                Reported: {issue?.reportedAt || 'Just now'}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setInspectedOrder({
                                    order,
                                    mode: 'request-detail',
                                  })
                                }
                                className="px-3.5 py-2 rounded-xl liquid-glass-btn-secondary text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                              >
                                <Eye className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                <span>Order Details</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleResolveScamPriceIssue(order)}
                                className="px-4 py-2 rounded-xl liquid-glass-btn-primary text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  Clear Scam Price &amp; Re-Open Order for Customer
                                </span>
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                            <div className="rounded-2xl liquid-glass-well p-3.5 space-y-1">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                                Customer &amp; Product
                              </div>
                              <div className="font-bold text-slate-900 text-sm">
                                {customerName} ({order.buyerCountry || 'Overseas'})
                              </div>
                              <div className="text-slate-600 font-medium">
                                {order.title} · {order.targetMarket}
                              </div>
                            </div>

                            <div className="rounded-2xl bg-rose-50/85 border border-rose-200/90 p-3.5 space-y-1">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-rose-700">
                                Accused Rider &amp; Scam Price
                              </div>
                              <div className="font-bold text-rose-950 text-sm">
                                Rider: {issue?.accusedRiderName || order.assignedRiderName || 'Assigned Rider'}
                              </div>
                              <div className="font-mono font-extrabold text-rose-700 text-sm tabular-nums">
                                Quoted Scam Price: $
                                {(issue?.scamProductPriceUSD || order.riderQuotedProductPriceUSD || 0).toFixed(2)}{' '}
                                USD
                              </div>
                            </div>

                            <div className="rounded-2xl liquid-glass-well p-3.5 space-y-1">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                                Customer Complaint Reason
                              </div>
                              <div className="font-medium text-slate-800 leading-relaxed">
                                {issue?.reason || 'Rider quoted an inflated/wrong product price.'}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {resolvedScamIssueOrders.length > 0 && (
                  <div className="liquid-glass-panel rounded-3xl p-5 sm:p-6 space-y-3">
                    <div className="flex items-center justify-between border-b border-emerald-900/10 pb-3">
                      <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                        Resolved Dispute Log ({resolvedScamIssueOrders.length})
                      </span>
                    </div>
                    <div className="space-y-2.5">
                      {resolvedScamIssueOrders.map((order) => (
                        <div key={order.id} className="rounded-2xl liquid-glass-well px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <span className="font-bold text-slate-900">{orderCustomerName(order)}</span>
                            <span className="text-slate-400"> · </span>
                            <span className="font-semibold text-slate-700">{order.title}</span>
                            <span className="text-slate-500"> · Accused: {order.priceScamIssue?.accusedRiderName || 'Rider'}</span>
                          </div>
                          <span className="px-2.5 py-1 rounded-xl bg-emerald-50 border border-emerald-200 font-bold text-emerald-800">
                            Resolved · Reopened ({order.status})
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </motion.section>
            )}

            {/* ============================================================= */}
            {/* SECTION 03: CUSTOMER PAYMENTS & SCREENSHOT (SS) VERIFICATION */}
            {/* ============================================================= */}
            {activeSection === 'payment-verifications' && (
              <motion.section
                key="sec-payment-verifications"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-4"
              >
                <div className="liquid-glass-panel rounded-3xl p-5 sm:p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                        <Receipt className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Escrow Deposit &amp; Receipt Queue</span>
                      </div>
                      <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900">
                        Customer Payments &amp; Screenshot Verification ({paymentOrders.length})
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                        Only payment proof submissions and active vendor receipt checks belong here. Click <strong>View SS Receipt</strong> to verify or reject a customer deposit.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      {awaitingDepositOrders.length > 0 && (
                        <div className="px-3.5 py-2 rounded-2xl bg-amber-50/90 border border-amber-200/80 text-left sm:text-right">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-700">
                            Awaiting Buyer SS
                          </div>
                          <div className="font-mono text-sm font-extrabold text-amber-900 tabular-nums">
                            {awaitingDepositOrders.length} Locked
                          </div>
                        </div>
                      )}
                      <div className="px-4 py-2.5 rounded-2xl liquid-glass-well text-left sm:text-right">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Receipts in Queue
                        </div>
                        <div className="font-mono text-lg font-extrabold text-slate-900 mt-0.5 tabular-nums">
                          {paymentOrders.length} Deposits
                        </div>
                      </div>
                    </div>
                  </div>

                  {paymentOrders.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-emerald-900/10">
                      {(
                        [
                          { id: 'all', label: `All Payment Queue (${paymentOrders.length})` },
                          {
                            id: 'pending',
                            label: `Pending Verification (${paymentOrders.filter((o) => o.status === 'Payment SS Uploaded - Pending Admin Verification' || o.status === 'Payment Under Admin Review' || o.status === 'Payment Rejected by Admin').length})`,
                          },
                          {
                            id: 'verified',
                            label: `Verified & Vendor Proof (${paymentOrders.filter((o) => o.status === 'Payment Verified - Proceed with Purchase & Dispatch' || o.status === 'Payment Verified - Ready to Purchase & Ship' || o.status === 'Vendor Receipt Uploaded' || o.status === 'Vendor Details Sent to Admin').length})`,
                          },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setPaymentFilter(tab.id)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                            paymentFilter === tab.id
                              ? 'liquid-glass-emerald text-white shadow-xs'
                              : 'liquid-glass-btn-secondary text-slate-700'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Column Header Strip */}
                {visiblePaymentOrders.length > 0 && (
                  <div className="hidden xl:grid xl:grid-cols-[minmax(160px,1.3fr)_minmax(150px,1.05fr)_minmax(120px,0.85fr)_148px_285px] gap-3 px-5 py-2.5 rounded-2xl liquid-glass-well text-[11px] font-bold uppercase tracking-wider text-slate-500 items-center">
                    <div>Order &amp; Buyer</div>
                    <div>Cost &amp; 5% Fee</div>
                    <div>Total Deposited</div>
                    <div>Status</div>
                    <div className="text-right">Receipt &amp; Actions</div>
                  </div>
                )}

                <div className="space-y-3">
                  {visiblePaymentOrders.length === 0 && (
                    <div className="liquid-glass-panel rounded-3xl p-12 text-center space-y-3">
                      <div className="w-12 h-12 rounded-2xl liquid-glass-orb flex items-center justify-center mx-auto">
                        <Receipt className="w-6 h-6 text-emerald-600" />
                      </div>
                      <div className="font-display text-base font-extrabold text-slate-900">
                        {paymentOrders.length === 0
                          ? 'No Payment Screenshots in Queue'
                          : 'No Payments Match This Filter'}
                      </div>
                      <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                        {paymentOrders.length === 0
                          ? 'Customer escrow deposit screenshots appear here once uploaded. Completed or unstarted requests are kept out of this queue.'
                          : 'Switch filter tabs above to view other payment entries.'}
                      </p>
                    </div>
                  )}
                  {visiblePaymentOrders.map((order) => {
                    const {
                      prodUSD,
                      riderFeeUSD,
                      itemAndServiceUSD,
                      pakwayFee5USD,
                      grandTotalUSD,
                      grandTotalPKR,
                    } = getOrderAmounts(order);
                    const ss = order.paymentScreenshot || order.depositSlip;
                    const customerName = orderCustomerName(order);

                    return (
                      <div
                        key={order.id}
                        data-testid={`order-${order.id}`}
                        className="liquid-glass-card rounded-3xl p-4 sm:px-5 sm:py-3.5 overflow-hidden"
                      >
                        <div className="grid grid-cols-1 md:grid-cols-12 xl:grid-cols-[minmax(160px,1.3fr)_minmax(150px,1.05fr)_minmax(120px,0.85fr)_148px_285px] gap-3 items-center">
                          <div className="md:col-span-4 xl:col-span-1 flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-2xl liquid-glass-emerald text-white font-display text-xs font-extrabold flex items-center justify-center shrink-0">
                              {customerName.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <div title={customerName} className="font-bold text-slate-900 text-sm truncate">
                                {customerName}
                              </div>
                              <div className="font-semibold text-slate-700 text-xs truncate">
                                {order.title}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono truncate">
                                {order.paymentMethod === 'stripe' || order.stripePaymentIntentId
                                  ? `Stripe ${order.stripeCardBrand || 'CARD'} •••• ${order.stripeCardLast4 || '****'}`
                                  : order.bankRefNumber || 'No bank reference'}
                              </div>
                            </div>
                          </div>

                          <div className="md:col-span-3 xl:col-span-1 font-mono whitespace-nowrap tabular-nums">
                            <div className="font-bold text-slate-900 text-xs">
                              ${itemAndServiceUSD.toFixed(2)}{' '}
                              <span className="text-emerald-700">+ ${pakwayFee5USD.toFixed(2)} (5%)</span>
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              Item ${prodUSD} + Rider ${riderFeeUSD}
                            </div>
                          </div>

                          <div className="md:col-span-2 xl:col-span-1 font-mono whitespace-nowrap tabular-nums">
                            <div className="font-extrabold text-slate-900 text-xs sm:text-sm">
                              ${grandTotalUSD.toFixed(2)} USD
                            </div>
                            <div className="text-[11px] font-bold text-emerald-700 mt-0.5">
                              PKR {grandTotalPKR.toLocaleString()}
                            </div>
                          </div>

                          <div className="md:col-span-3 xl:col-span-1 flex items-center">
                            {renderCompactStatusBadge(order)}
                          </div>

                          <div className="md:col-span-12 xl:col-span-1 flex flex-wrap xl:flex-nowrap items-center justify-end gap-1.5 pt-2.5 xl:pt-0 border-t xl:border-t-0 border-emerald-900/10">
                            <button
                              type="button"
                              onClick={() =>
                                setInspectedOrder({
                                  order,
                                  mode: 'payment-detail',
                                })
                              }
                              className="h-8 px-2.5 rounded-xl liquid-glass-btn-secondary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <ImageIcon className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                              <span>{ss ? 'View SS Receipt' : 'Inspect Deposit'}</span>
                            </button>
                            {['Vendor Receipt Uploaded', 'Vendor Details Sent to Admin'].includes(order.status) && order.vendorReceipt?.dataUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewImageModal({
                                    title: 'Vendor Price Receipt',
                                    subtitle: `Rider receipt for ${customerName} · ${order.title}`,
                                    fileName: order.vendorReceipt!.name,
                                    dataUrl: order.vendorReceipt!.dataUrl,
                                  })
                                }
                                className="h-8 px-2.5 rounded-xl liquid-glass-btn-primary text-[11px] font-bold cursor-pointer whitespace-nowrap shrink-0"
                              >
                                View vendor receipt
                              </button>
                            )}
                            {['Vendor Receipt Uploaded', 'Vendor Details Sent to Admin'].includes(order.status) ? (
                              <span className="rounded-lg bg-emerald-50/90 border border-emerald-200 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 whitespace-nowrap">
                                Receipt shared
                              </span>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  disabled={!canReview(order, true)}
                                  onClick={() => handlePaymentReview(order, true)}
                                  className="h-8 px-2.5 rounded-xl liquid-glass-btn-primary disabled:opacity-50 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                  <span>Verify</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={!canReview(order, false)}
                                  onClick={() => handlePaymentReview(order, false)}
                                  className="h-8 px-2.5 rounded-xl liquid-glass-btn-danger disabled:opacity-50 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  <XCircle className="w-3.5 h-3.5 shrink-0" />
                                  <span>Reject</span>
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </motion.section>
            )}

            {/* ============================================================= */}
            {/* SECTION 03B: DISPATCH & DELIVERY QUEUE (PAKWAY HOUSE -> GENX) */}
            {/* ============================================================= */}
            {activeSection === 'dispatch-delivery' && (
              <motion.section
                key="sec-dispatch-delivery"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-4"
              >
                <div className="liquid-glass-panel rounded-3xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                      <Truck className="w-3.5 h-3.5 text-emerald-600" />
                      <span>PakWay House Handover &amp; NexGen Dispatch</span>
                    </div>
                    <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900">
                      Dispatch &amp; Delivery Queue ({dispatchOrders.length})
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                      Track purchased orders, PakWay House drop-offs, GENX transit dispatches, and completed customer deliveries without mixing them into sourcing or deposit queues.
                    </p>
                  </div>
                  <div className="px-4 py-2.5 rounded-2xl liquid-glass-well text-left sm:text-right shrink-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Active Fulfillment
                    </div>
                    <div className="font-mono text-lg font-extrabold text-slate-900 mt-0.5 tabular-nums">
                      {dispatchOrders.length} Parcels
                    </div>
                  </div>
                </div>

                {dispatchOrders.length > 0 && (
                  <div className="hidden xl:grid xl:grid-cols-[minmax(160px,1.25fr)_minmax(130px,1fr)_minmax(115px,0.9fr)_155px_245px] gap-3 px-5 py-2.5 rounded-2xl liquid-glass-well text-[11px] font-bold uppercase tracking-wider text-slate-500 items-center">
                    <div>Customer &amp; Item</div>
                    <div>Rider &amp; Destination</div>
                    <div>Order Total</div>
                    <div>Status</div>
                    <div className="text-right">Actions</div>
                  </div>
                )}

                <div className="space-y-3">
                  {dispatchOrders.length === 0 ? (
                    <div className="liquid-glass-panel rounded-3xl p-12 text-center space-y-3">
                      <div className="w-12 h-12 rounded-2xl liquid-glass-orb flex items-center justify-center mx-auto">
                        <Truck className="w-6 h-6 text-emerald-600" />
                      </div>
                      <div className="font-display text-base font-extrabold text-slate-900">
                        No Parcels in Dispatch &amp; Delivery Yet
                      </div>
                      <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                        Orders appear here once the Rider purchases the item and submits it to PakWay House for GENX cargo dispatch.
                      </p>
                    </div>
                  ) : (
                    dispatchOrders.map((order) => {
                      const { grandTotalUSD, grandTotalPKR } = getOrderAmounts(order);
                      const customerName = orderCustomerName(order);
                      const delivery = getStructuredDelivery(order);
                      return (
                        <div
                          key={order.id}
                          data-testid={`order-${order.id}`}
                          className="liquid-glass-card rounded-3xl p-4 sm:px-5 sm:py-3.5 overflow-hidden"
                        >
                          <div className="grid grid-cols-1 md:grid-cols-12 xl:grid-cols-[minmax(160px,1.25fr)_minmax(130px,1fr)_minmax(115px,0.9fr)_155px_245px] gap-3 items-center">
                            <div className="md:col-span-4 xl:col-span-1 flex items-center gap-2.5 min-w-0">
                              <div className="w-9 h-9 rounded-2xl liquid-glass-emerald text-white font-display text-xs font-extrabold flex items-center justify-center shrink-0">
                                {customerName.charAt(0).toUpperCase()}
                              </div>
                              <div className="min-w-0">
                                <div title={customerName} className="font-bold text-slate-900 text-sm truncate">
                                  {customerName}
                                </div>
                                <div className="text-xs font-semibold text-slate-700 truncate">
                                  {order.title}
                                </div>
                              </div>
                            </div>

                            <div className="md:col-span-3 xl:col-span-1 min-w-0">
                              <div className="font-bold text-slate-800 text-xs truncate">
                                {order.assignedRiderName || 'Verified Rider'}
                              </div>
                              <div className="text-xs font-semibold text-emerald-700 truncate mt-0.5">
                                {delivery.city ? `${delivery.city}, ` : ''}{delivery.country}
                              </div>
                            </div>

                            <div className="md:col-span-2 xl:col-span-1 font-mono whitespace-nowrap tabular-nums">
                              <div className="font-extrabold text-slate-900 text-xs sm:text-sm">
                                ${grandTotalUSD.toFixed(2)} USD
                              </div>
                              <div className="text-[11px] font-bold text-emerald-700 mt-0.5">
                                PKR {grandTotalPKR.toLocaleString()}
                              </div>
                            </div>

                            <div className="md:col-span-3 xl:col-span-1 flex items-center">
                              {renderCompactStatusBadge(order)}
                            </div>

                            <div className="md:col-span-12 xl:col-span-1 flex flex-wrap xl:flex-nowrap items-center justify-end gap-1.5 pt-2.5 xl:pt-0 border-t xl:border-t-0 border-emerald-900/10">
                              <button
                                type="button"
                                onClick={() =>
                                  setInspectedOrder({
                                    order,
                                    mode: 'request-detail',
                                  })
                                }
                                className="h-8 px-2.5 rounded-xl liquid-glass-btn-secondary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <Eye className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                <span>Details</span>
                              </button>
                              {order.status === 'Submitted to PakWay House' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleAdminAdvanceTrackingStatus(
                                      order,
                                      'Purchased & In Transit via GENX'
                                    )
                                  }
                                  className="h-8 px-2.5 rounded-xl liquid-glass-btn-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  <Truck className="w-3.5 h-3.5 shrink-0" />
                                  <span>Mark In Transit</span>
                                </button>
                              )}
                              {order.status === 'Purchased & In Transit via GENX' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleAdminAdvanceTrackingStatus(
                                      order,
                                      'Delivered'
                                    )
                                  }
                                  className="h-8 px-2.5 rounded-xl liquid-glass-btn-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                  <span>Mark Delivered</span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </motion.section>
            )}

            {/* ============================================================= */}
            {/* SECTION 04: DEDICATED PAKWAY 5% SERVICE FEE LEDGER */}
            {/* ============================================================= */}
            {activeSection === 'pakway-ledger' && (
              <motion.section
                key="sec-pakway-ledger"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-4"
              >
                {/* Section Header Card */}
                <div className="liquid-glass-panel rounded-3xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                      <BookOpen className="w-3.5 h-3.5 text-emerald-600" />
                      <span>PakWay Platform Commission Ledger</span>
                    </div>
                    <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900">
                      PakWay 5% Service Fee Ledger ({pricedOrders.length})
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                      Dedicated accounting ledger showing PakWay&apos;s 5% platform service fee calculated on top of (Product Cost + Rider Service Fee) for priced orders.
                    </p>
                  </div>
                  <div className="px-4 py-2.5 rounded-2xl liquid-glass-well text-left sm:text-right shrink-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                      Platform Commission Rate
                    </div>
                    <div className="font-mono text-lg font-extrabold text-slate-900 mt-0.5 tabular-nums">
                      5.0% Fixed
                    </div>
                  </div>
                </div>

                {/* 3 Symmetrical Frosted Glass Summary Cards for PakWay 5% Service Fee */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="liquid-glass-card rounded-3xl p-5 ring-1 ring-emerald-500/25">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                      Total PakWay 5% Service Fee
                    </div>
                    <div className="font-mono text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
                      ${ledgerTotals.pakwayFeeUSD.toFixed(2)} USD
                    </div>
                    <div className="font-mono text-xs font-semibold text-slate-500 mt-1 tabular-nums">
                      PKR {ledgerTotals.pakwayFeePKR.toLocaleString()} ({pricedOrders.length} Priced Orders)
                    </div>
                  </div>

                  <div className="liquid-glass-card rounded-3xl p-5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Verified 5% Service Revenue
                    </div>
                    <div className="font-mono text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
                      ${ledgerTotals.verifiedPakwayFeeUSD.toFixed(2)} USD
                    </div>
                    <div className="font-mono text-xs font-bold text-emerald-700 mt-1 tabular-nums">
                      PKR{' '}
                      {Math.round(
                        ledgerTotals.verifiedPakwayFeeUSD * PKR_PER_USD
                      ).toLocaleString()}{' '}
                      Cleared
                    </div>
                  </div>

                  <div className="liquid-glass-card rounded-3xl p-5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                      Pending Verification 5% Fee
                    </div>
                    <div className="font-mono text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
                      ${ledgerTotals.pendingPakwayFeeUSD.toFixed(2)} USD
                    </div>
                    <div className="font-mono text-xs font-bold text-amber-700 mt-1 tabular-nums">
                      PKR{' '}
                      {Math.round(
                        ledgerTotals.pendingPakwayFeeUSD * PKR_PER_USD
                      ).toLocaleString()}{' '}
                      In Queue
                    </div>
                  </div>
                </div>

                {/* Column Header Strip */}
                {pricedOrders.length > 0 && (
                  <div className="hidden xl:grid xl:grid-cols-[minmax(180px,1.5fr)_minmax(135px,1fr)_minmax(135px,1fr)_148px_104px] gap-3 px-5 py-2.5 rounded-2xl liquid-glass-well text-[11px] font-bold uppercase tracking-wider text-slate-500 items-center">
                    <div>Ledger &amp; Customer</div>
                    <div>Base (Product + Rider)</div>
                    <div>PakWay 5% Fee</div>
                    <div>Status</div>
                    <div className="text-right">Details</div>
                  </div>
                )}

                {/* Individual PakWay 5% Ledger Cards */}
                <div className="space-y-3">
                  {pricedOrders.length === 0 && (
                    <div className="liquid-glass-panel rounded-3xl p-12 text-center space-y-3">
                      <div className="w-12 h-12 rounded-2xl liquid-glass-orb flex items-center justify-center mx-auto">
                        <BookOpen className="w-6 h-6 text-emerald-600" />
                      </div>
                      <div className="font-display text-base font-extrabold text-slate-900">
                        No PakWay 5% Ledger Entries Yet
                      </div>
                      <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                        Platform commission entries appear here once a Rider and Customer finalize a product price.
                      </p>
                    </div>
                  )}
                  {pricedOrders.map((order, idx) => {
                    const { itemAndServiceUSD, pakwayFee5USD, pakwayFee5PKR } =
                      getOrderAmounts(order);
                    const customerName = orderCustomerName(order);
                    return (
                      <div
                        key={order.id}
                        data-testid={`order-${order.id}`}
                        className="liquid-glass-card rounded-3xl p-4 sm:px-5 sm:py-3.5 overflow-hidden"
                      >
                        <div className="grid grid-cols-1 md:grid-cols-12 xl:grid-cols-[minmax(180px,1.5fr)_minmax(135px,1fr)_minmax(135px,1fr)_148px_104px] gap-3 items-center">
                          <div className="md:col-span-4 xl:col-span-1 min-w-0">
                            <div className="flex items-center gap-2 font-mono text-xs min-w-0">
                              <span className="font-bold text-slate-500 shrink-0 tabular-nums">
                                #PKW-FEE-0{idx + 1}
                              </span>
                              <span title={customerName} className="font-sans font-bold text-slate-900 truncate">
                                {customerName}
                              </span>
                            </div>
                            <div className="font-semibold text-slate-700 text-xs mt-1 truncate">
                              {order.title} ·{' '}
                              <span className="font-normal text-slate-500">
                                {order.buyerCountry || 'Overseas'}
                              </span>
                            </div>
                          </div>

                          <div className="md:col-span-3 xl:col-span-1 font-mono whitespace-nowrap tabular-nums">
                            <div className="font-bold text-slate-900 text-xs">
                              ${itemAndServiceUSD.toFixed(2)} USD
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              PKR{' '}
                              {Math.round(
                                itemAndServiceUSD * PKR_PER_USD
                              ).toLocaleString()}
                            </div>
                          </div>

                          <div className="md:col-span-2 xl:col-span-1 font-mono whitespace-nowrap tabular-nums">
                            <div className="font-extrabold text-emerald-700 text-xs sm:text-sm">
                              +${pakwayFee5USD.toFixed(2)} USD
                            </div>
                            <div className="font-bold text-slate-600 text-[11px] mt-0.5">
                              PKR {pakwayFee5PKR.toLocaleString()}
                            </div>
                          </div>

                          <div className="md:col-span-3 xl:col-span-1 flex items-center">
                            {renderCompactStatusBadge(order)}
                          </div>

                          <div className="md:col-span-12 xl:col-span-1 flex items-center justify-end pt-2.5 xl:pt-0 border-t xl:border-t-0 border-emerald-900/10">
                            <button
                              type="button"
                              onClick={() =>
                                setInspectedOrder({
                                  order,
                                  mode: 'history-detail',
                                })
                              }
                              className="h-8 px-3 rounded-xl liquid-glass-btn-secondary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Eye className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                              <span>Details</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </motion.section>
            )}

            {/* ============================================================= */}
            {/* SECTION 05: DEDICATED RIDER AMOUNT LEDGER */}
            {/* ============================================================= */}
            {activeSection === 'rider-ledger' && (
              <motion.section
                key="sec-rider-ledger"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-4"
              >
                {/* Section Header Card */}
                <div className="liquid-glass-panel rounded-3xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                      <Wallet className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Pakistan Rider Payout &amp; Amount Ledger</span>
                    </div>
                    <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900">
                      Rider Amount Ledger ({pricedOrders.length})
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                      Dedicated accounting ledger tracking each Rider&apos;s market purchase amount, sourcing service fee, and total PKR release amount.
                    </p>
                  </div>
                  <div className="px-4 py-2.5 rounded-2xl liquid-glass-well text-left sm:text-right shrink-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Active Fee Tiers
                    </div>
                    <div className="font-mono text-lg font-extrabold text-slate-900 mt-0.5 tabular-nums">
                      ${riderFeeConfig.regularPerOrderFeeUSD.toFixed(0)} / ${riderFeeConfig.extraFullDayFeeUSD.toFixed(0)} USD
                    </div>
                  </div>
                </div>

                {/* 3 Symmetrical Frosted Glass Summary Cards for Rider Amount Ledger */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="liquid-glass-card rounded-3xl p-5 ring-1 ring-emerald-500/25">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                      Total Rider Payable Ledger
                    </div>
                    <div className="font-mono text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
                      ${ledgerTotals.riderTotalUSD.toFixed(2)} USD
                    </div>
                    <div className="font-mono text-xs font-semibold text-slate-500 mt-1 tabular-nums">
                      PKR {ledgerTotals.riderTotalPKR.toLocaleString()}
                    </div>
                  </div>

                  <div className="liquid-glass-card rounded-3xl p-5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Market Product Cost Pool
                    </div>
                    <div className="font-mono text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
                      ${ledgerTotals.productPoolUSD.toFixed(2)} USD
                    </div>
                    <div className="font-mono text-xs font-semibold text-slate-500 mt-1 tabular-nums">
                      PKR{' '}
                      {Math.round(
                        ledgerTotals.productPoolUSD * PKR_PER_USD
                      ).toLocaleString()}{' '}
                      For Shop Purchase
                    </div>
                  </div>

                  <div className="liquid-glass-card rounded-3xl p-5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                      Net Rider Service Fee Pool
                    </div>
                    <div className="font-mono text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
                      ${ledgerTotals.riderServicePoolUSD.toFixed(2)} USD
                    </div>
                    <div className="font-mono text-xs font-bold text-emerald-700 mt-1 tabular-nums">
                      PKR{' '}
                      {Math.round(
                        ledgerTotals.riderServicePoolUSD * PKR_PER_USD
                      ).toLocaleString()}{' '}
                      Rider Earnings
                    </div>
                  </div>
                </div>

                {/* Column Header Strip */}
                {pricedOrders.length > 0 && (
                  <div className="hidden xl:grid xl:grid-cols-[minmax(180px,1.5fr)_minmax(135px,1fr)_minmax(135px,1fr)_148px_104px] gap-3 px-5 py-2.5 rounded-2xl liquid-glass-well text-[11px] font-bold uppercase tracking-wider text-slate-500 items-center">
                    <div>Rider &amp; Order</div>
                    <div>Product + Rider Fee</div>
                    <div>Total Rider Amount</div>
                    <div>Status</div>
                    <div className="text-right">Details</div>
                  </div>
                )}

                {/* Individual Rider Ledger Cards */}
                <div className="space-y-3">
                  {pricedOrders.length === 0 && (
                    <div className="liquid-glass-panel rounded-3xl p-12 text-center space-y-3">
                      <div className="w-12 h-12 rounded-2xl liquid-glass-orb flex items-center justify-center mx-auto">
                        <Wallet className="w-6 h-6 text-emerald-600" />
                      </div>
                      <div className="font-display text-base font-extrabold text-slate-900">
                        No Rider Payout Ledger Entries Yet
                      </div>
                      <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                        Rider product purchase and service fee records appear here once a Rider and Customer finalize an order price.
                      </p>
                    </div>
                  )}
                  {pricedOrders.map((order) => {
                    const {
                      prodUSD,
                      riderFeeUSD,
                      riderTotalUSD,
                      riderTotalPKR,
                    } = getOrderAmounts(order);
                    return (
                      <div
                        key={order.id}
                        data-testid={`order-${order.id}`}
                        className="liquid-glass-card rounded-3xl p-4 sm:px-5 sm:py-3.5 overflow-hidden"
                      >
                        <div className="grid grid-cols-1 md:grid-cols-12 xl:grid-cols-[minmax(180px,1.5fr)_minmax(135px,1fr)_minmax(135px,1fr)_148px_104px] gap-3 items-center">
                          <div className="md:col-span-4 xl:col-span-1 min-w-0">
                            <div className="font-bold text-slate-900 text-xs flex items-center gap-1.5 min-w-0">
                              <Bike className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              <span className="truncate">
                                {order.assignedRiderName || 'Assigned Rider'}
                              </span>
                              <span title={orderCustomerName(order)} className="font-mono text-[11px] font-bold text-emerald-700 shrink-0 max-w-[45%] truncate">
                                ({orderCustomerName(order)})
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                              {order.assignedRiderCity || 'Lahore Hub'} ·{' '}
                              {order.targetMarket}
                            </div>
                          </div>

                          <div className="md:col-span-3 xl:col-span-1 font-mono whitespace-nowrap tabular-nums">
                            <div className="font-bold text-slate-900 text-xs">
                              Item: ${prodUSD.toFixed(0)} USD
                            </div>
                            <div className="text-[11px] font-bold text-emerald-700 mt-0.5">
                              +Rider Fee: ${riderFeeUSD.toFixed(0)} USD
                            </div>
                          </div>

                          <div className="md:col-span-2 xl:col-span-1 font-mono whitespace-nowrap tabular-nums">
                            <div className="font-extrabold text-slate-900 text-xs sm:text-sm">
                              ${riderTotalUSD.toFixed(2)} USD
                            </div>
                            <div className="text-[11px] font-bold text-emerald-700 mt-0.5">
                              PKR {riderTotalPKR.toLocaleString()}
                            </div>
                          </div>

                          <div className="md:col-span-3 xl:col-span-1">
                            {renderCompactStatusBadge(order)}
                            {order.withdrawal && (
                              <div className="mt-1.5 text-[11px] font-semibold text-amber-700 tabular-nums">
                                Rider payout {order.withdrawal.status} · ${(order.withdrawal.netCents / 100).toFixed(2)} net
                              </div>
                            )}
                          </div>

                          <div className="md:col-span-12 xl:col-span-1 flex items-center justify-end pt-2.5 xl:pt-0 border-t xl:border-t-0 border-emerald-900/10">
                            <button
                              type="button"
                              onClick={() =>
                                setInspectedOrder({
                                  order,
                                  mode: 'history-detail',
                                })
                              }
                              className="h-8 px-3 rounded-xl liquid-glass-btn-secondary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Eye className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                              <span>Details</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </motion.section>
            )}

            {/* ============================================================= */}
            {/* SECTION 06: RIDER WITHDRAWAL REQUESTS & SETTLEMENT HISTORY */}
            {/* ============================================================= */}
            {activeSection === 'rider-withdrawals' && (() => {
              const completedRiderOrders = allAdminOrders.filter(
                (o) =>
                  ['Submitted to PakWay House', 'Purchased & In Transit via GENX', 'Delivered'].includes(o.status) &&
                  Boolean(o.assignedRiderUid || o.assignedRiderName)
              );
              const renderWithdrawalCard = (request: RiderWithdrawalRequest) => {
                const linkedOrder = allAdminOrders.find((o) => o.id === request.orderId);
                return (
                  <article
                    key={request.id}
                    data-testid={`withdrawal-${request.id}`}
                    className="liquid-glass-card rounded-3xl p-5 sm:p-6 space-y-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-emerald-900/10 pb-4">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-emerald-700">
                          {request.riderName} · {request.targetMarket}
                        </p>
                        <h3 className="mt-1 break-words font-display text-lg font-bold text-slate-900">
                          {request.title}
                        </h3>
                        <p className="mt-1 text-xs text-slate-500">
                          Customer: {request.buyerName}
                          {linkedOrder ? ` · Order Status: ${linkedOrder.status}` : ''}
                        </p>
                      </div>
                      <span
                        className={`rounded-xl border px-3 py-1 text-xs font-bold whitespace-nowrap ${
                          request.status === 'Paid'
                            ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800'
                            : 'border-amber-200 bg-amber-50/90 text-amber-800'
                        }`}
                      >
                        {request.status}
                      </span>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="rounded-2xl liquid-glass-well p-3.5">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                          Bank Name
                        </p>
                        <p className="mt-1 font-semibold capitalize text-slate-900 text-sm">
                          {request.payoutAccount.method === 'bank'
                            ? request.payoutAccount.bankName || 'Bank Transfer'
                            : request.payoutAccount.method}
                        </p>
                      </div>
                      <div className="rounded-2xl liquid-glass-well p-3.5">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                          Account Holder Title
                        </p>
                        <p className="mt-1 break-words font-semibold text-slate-900 text-sm">
                          {request.payoutAccount.accountTitle}
                        </p>
                      </div>
                      <div className="rounded-2xl liquid-glass-well p-3.5 sm:col-span-2">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                          IBAN / Account Number
                        </p>
                        <p className="mt-1 break-all font-mono font-semibold text-slate-900 text-sm">
                          {request.payoutAccount.accountNumber}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-200/80 bg-emerald-50/60 p-4">
                      <div className="grid grid-cols-3 gap-5 text-xs sm:gap-8 tabular-nums">
                        <div>
                          <p className="text-slate-500">Earned</p>
                          <p className="mt-1 font-mono font-bold text-slate-900">
                            ${(request.grossCents / 100).toFixed(2)}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">5% fee</p>
                          <p className="mt-1 font-mono font-bold text-rose-700">
                            −${(request.feeCents / 100).toFixed(2)}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Send to Rider</p>
                          <p className="mt-1 font-mono text-base font-extrabold text-emerald-800">
                            ${(request.netCents / 100).toFixed(2)}
                          </p>
                        </div>
                      </div>
                      {request.status === 'Requested' ? (
                        <button
                          type="button"
                          disabled={Boolean(settlingWithdrawalId)}
                          onClick={() => void handleMarkRiderWithdrawalPaid(request)}
                          className="px-5 py-2.5 rounded-xl liquid-glass-btn-primary text-xs sm:text-sm font-bold cursor-pointer disabled:cursor-wait disabled:opacity-60 whitespace-nowrap"
                        >
                          {settlingWithdrawalId === request.id ? 'Updating payout…' : 'Mark as paid'}
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 text-white px-3.5 py-2 text-xs font-bold whitespace-nowrap">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Settled to Rider Account</span>
                        </span>
                      )}
                    </div>
                  </article>
                );
              };

              return (
                <motion.section
                  key="sec-rider-withdrawals"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="space-y-4"
                  aria-label="Rider withdrawal requests"
                >
                  <div className="liquid-glass-panel rounded-3xl p-5 sm:p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                          <Landmark className="h-3.5 w-3.5" /> Rider payouts &amp; history
                        </div>
                        <h2 className="mt-1 font-display text-xl font-extrabold text-slate-900 sm:text-2xl">
                          Withdrawal requests &amp; payout history
                        </h2>
                        <p className="mt-1 max-w-2xl text-xs sm:text-sm text-slate-600">
                          Pending payout requests, paid settlement history, and completed Rider orders are cleanly separated below.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                        <div className="px-4 py-2.5 rounded-2xl bg-amber-50/90 border border-amber-200/90 text-left sm:text-right">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-700">
                            Pending Payouts
                          </div>
                          <div className="font-mono text-base sm:text-lg font-extrabold text-amber-900 mt-0.5 tabular-nums">
                            {pendingRiderWithdrawals.length} pending
                          </div>
                        </div>
                        <div className="px-4 py-2.5 rounded-2xl bg-emerald-50/90 border border-emerald-200/90 text-left sm:text-right">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                            Paid Settled
                          </div>
                          <div className="font-mono text-base sm:text-lg font-extrabold text-emerald-900 mt-0.5 tabular-nums">
                            ${(paidRiderWithdrawals.reduce((sum, r) => sum + r.netCents, 0) / 100).toFixed(2)} ({paidRiderWithdrawals.length})
                          </div>
                        </div>
                      </div>
                    </div>

                    {withdrawalActionError && (
                      <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50/95 px-4 py-3 text-xs sm:text-sm font-semibold text-rose-800 flex items-center justify-between gap-3">
                        <span>{withdrawalActionError}</span>
                        <button
                          type="button"
                          onClick={() => setWithdrawalActionError(null)}
                          className="text-rose-500 hover:text-rose-700 cursor-pointer shrink-0"
                          aria-label="Dismiss error"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-emerald-900/10">
                      {(
                        [
                          { id: 'requests', label: `All Withdrawals (${riderWithdrawalRequests.length})` },
                          { id: 'pending', label: `Pending (${pendingRiderWithdrawals.length})` },
                          { id: 'paid', label: `Paid History (${paidRiderWithdrawals.length})` },
                          { id: 'completed', label: `Completed Rider Work (${completedRiderOrders.length})` },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setWithdrawalViewTab(tab.id)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                            withdrawalViewTab === tab.id
                              ? 'liquid-glass-emerald text-white shadow-xs'
                              : 'liquid-glass-btn-secondary text-slate-700'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {withdrawalViewTab !== 'completed' ? (
                    (() => {
                      const showPending = withdrawalViewTab === 'requests' || withdrawalViewTab === 'pending';
                      const showPaid = withdrawalViewTab === 'requests' || withdrawalViewTab === 'paid';
                      const hasVisible =
                        (showPending && pendingRiderWithdrawals.length > 0) ||
                        (showPaid && paidRiderWithdrawals.length > 0);
                      if (!hasVisible) {
                        return (
                          <div className="liquid-glass-panel rounded-3xl p-12 text-center space-y-3">
                            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl liquid-glass-orb text-emerald-700">
                              <Wallet className="h-5 w-5" />
                            </div>
                            <h3 className="font-display text-base font-extrabold text-slate-900">
                              {withdrawalViewTab === 'pending'
                                ? 'No Pending Rider Withdrawal Requests'
                                : withdrawalViewTab === 'paid'
                                ? 'No Paid Withdrawal History Yet'
                                : 'No Rider withdrawal requests yet'}
                            </h3>
                            <p className="text-xs sm:text-sm text-slate-500">
                              New requests will appear here with Rider bank details after completing PakWay House handover.
                            </p>
                          </div>
                        );
                      }
                      return (
                        <div className="space-y-5">
                          {showPending && pendingRiderWithdrawals.length > 0 && (
                            <div className="space-y-3">
                              <div className="px-1 flex items-center justify-between">
                                <span className="text-xs font-extrabold uppercase tracking-wider text-amber-800">
                                  Pending Withdrawal Requests ({pendingRiderWithdrawals.length})
                                </span>
                              </div>
                              <div className="space-y-3.5">
                                {pendingRiderWithdrawals.map(renderWithdrawalCard)}
                              </div>
                            </div>
                          )}
                          {showPaid && paidRiderWithdrawals.length > 0 && (
                            <div className="space-y-3">
                              <div className="px-1 flex items-center justify-between">
                                <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-800">
                                  Paid Settlement History ({paidRiderWithdrawals.length})
                                </span>
                              </div>
                              <div className="space-y-3.5">
                                {paidRiderWithdrawals.map(renderWithdrawalCard)}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()
                  ) : (
                    <div className="liquid-glass-panel rounded-3xl p-5 sm:p-6 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-900/10 pb-3">
                        <div>
                          <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                            Completed Order &amp; Balance Tracker
                          </div>
                          <h3 className="font-display text-base sm:text-lg font-extrabold text-slate-900">
                            Rider Completed Orders ({completedRiderOrders.length})
                          </h3>
                        </div>
                      </div>
                      {completedRiderOrders.length === 0 ? (
                        <div className="rounded-2xl liquid-glass-well p-8 text-center text-sm text-slate-500">
                          Completed Rider orders will appear here after PakWay House handover.
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          {completedRiderOrders.map((ord) => {
                            const riderProfile = registeredUsers.find((u) => u.uid === ord.assignedRiderUid);
                            const withdrawalRec = riderWithdrawalRequests.find((w) => w.orderId === ord.id);
                            const account = withdrawalRec?.payoutAccount || riderProfile?.payoutAccount;
                            const feeUSD = ord.riderServiceFeeUSD || riderFeeConfig.regularPerOrderFeeUSD;
                            return (
                              <div
                                key={ord.id}
                                className="rounded-2xl liquid-glass-well p-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center"
                              >
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <span className="font-bold text-slate-900">{ord.assignedRiderName || 'Verified Rider'}</span>
                                    <span className="text-slate-400">·</span>
                                    <span className="font-semibold text-emerald-700">{ord.status}</span>
                                  </div>
                                  <div className="text-sm font-bold text-slate-900 truncate">{ord.title}</div>
                                  {account ? (
                                    <div className="text-xs text-slate-600 font-mono truncate">
                                      {account.bankName || 'Bank'} · {account.accountTitle} · {account.accountNumber}
                                    </div>
                                  ) : (
                                    <div className="text-xs text-slate-500">Rider has not saved a payout bank account yet.</div>
                                  )}
                                </div>
                                <div className="sm:text-right tabular-nums">
                                  <div className="font-mono text-sm font-extrabold text-slate-900">${feeUSD.toFixed(2)} USD</div>
                                  <div className="text-[11px] font-semibold text-slate-500">Service Fee</div>
                                </div>
                                <span
                                  className={`w-fit px-3 py-1.5 rounded-xl text-xs font-bold border whitespace-nowrap ${
                                    ord.withdrawal?.status === 'Paid'
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                      : ord.withdrawal?.status === 'Requested'
                                        ? 'bg-amber-50 border-amber-200 text-amber-800'
                                        : 'bg-white/80 border-slate-200 text-slate-600'
                                  }`}
                                >
                                  {ord.withdrawal?.status === 'Paid'
                                    ? 'Paid'
                                    : ord.withdrawal?.status === 'Requested'
                                      ? 'Requested'
                                      : 'In Rider Balance'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </motion.section>
              );
            })()}

            {activeSection === 'user-verifications' && (
              <motion.section
                key="sec-user-verifications"
                initial={{ opacity: 0.95, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.12 }}
                className="space-y-4"
              >
                <div className="liquid-glass-panel rounded-3xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                      <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Registered Buyers &amp; Riders</span>
                    </div>
                    <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900">
                      Buyer &amp; Rider Accounts ({firestoreUsersNonAdmin.length})
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                      Buyer accounts are active after signup. Review their submitted profile details here; use this section to approve or reject Rider KYC.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1 liquid-glass-well p-1.5 rounded-2xl shrink-0">
                    {(
                      [
                        { id: 'all', label: `All (${firestoreUsersNonAdmin.length})` },
                        { id: 'pending', label: `Rider KYC (${pendingApprovalUsersCount})` },
                        {
                          id: 'buyers',
                          label: `Buyers (${firestoreUsersNonAdmin.filter((u) => u.role === 'buyer').length})`,
                        },
                        {
                          id: 'riders',
                          label: `Riders (${firestoreUsersNonAdmin.filter((u) => u.role === 'rider').length})`,
                        },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setUserFilterTab(tab.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all whitespace-nowrap ${
                          userFilterTab === tab.id
                            ? 'liquid-glass-btn-primary'
                            : 'text-slate-700 hover:bg-white/75'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {(() => {
                  const filteredUsers = firestoreUsersNonAdmin
                    .filter((u) => {
                      if (userFilterTab === 'pending') {
                        return u.role === 'rider' && (u.verificationStatus || '').toLowerCase().includes('pending');
                      }
                      if (userFilterTab === 'buyers') return u.role === 'buyer';
                      if (userFilterTab === 'riders') return u.role === 'rider';
                      return true;
                    })
                    .sort((a, b) => {
                      const aPending = (a.verificationStatus || '').toLowerCase().includes('pending') ? 0 : 1;
                      const bPending = (b.verificationStatus || '').toLowerCase().includes('pending') ? 0 : 1;
                      return aPending - bPending;
                    });

                  if (filteredUsers.length === 0) {
                    return (
                      <div className="liquid-glass-panel rounded-3xl p-12 text-center space-y-3">
                        <div className="w-12 h-12 rounded-2xl liquid-glass-orb flex items-center justify-center mx-auto">
                          <Users className="w-6 h-6 text-emerald-600" />
                        </div>
                        <h3 className="font-display text-lg font-extrabold text-slate-900">
                          No Users Found in This View
                        </h3>
                        <p className="text-xs sm:text-sm text-slate-600">
                          Buyer accounts activate after signup. Rider accounts appear here for Admin KYC review.
                        </p>
                      </div>
                    );
                  }

                  return filteredUsers.map((user) => {
                    const isVerified =
                      user.role === 'buyer' ||
                      user.verificationStatus === 'Verified Buyer' ||
                      user.verificationStatus === 'KYC Verified';
                    const isRejected = (user.verificationStatus || '')
                      .toLowerCase()
                      .includes('rejected');
                    const isBlocked = user.role === 'buyer' && user.isBlocked === true;
                    const isBusy = updatingUserUid === user.uid;

                    return (
                      <div
                        key={user.uid}
                        data-testid={`account-${user.uid}`}
                        onClick={() => setInspectedUser(user)}
                        className="liquid-glass-card rounded-3xl p-5 sm:p-6 space-y-4 cursor-pointer"
                      >
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-emerald-900/10">
                          <div className="flex items-start gap-3.5 min-w-0">
                            <div className="w-11 h-11 rounded-2xl liquid-glass-emerald text-white flex items-center justify-center font-display font-extrabold text-base shrink-0">
                              {(user.fullName || user.email || 'U').charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="font-display text-base sm:text-lg font-extrabold text-slate-900">
                                  {user.fullName || user.email || 'Unnamed Account'}
                                </h3>
                                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                                  · {user.role}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[11px] font-bold border ${
                                    isBlocked
                                      ? 'bg-rose-50/90 border-rose-200/90 text-rose-700'
                                      : isVerified
                                      ? 'bg-emerald-50/95 border-emerald-200/90 text-emerald-800'
                                      : isRejected
                                      ? 'bg-rose-50/90 border-rose-200/90 text-rose-700'
                                      : 'bg-amber-50/95 border-amber-200/90 text-amber-800'
                                  }`}
                                >
                                  {isBlocked ? (
                                    <Ban className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                  ) : isVerified ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                  ) : isRejected ? (
                                    <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                  ) : (
                                    <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                  )}
                                  <span>{isBlocked ? 'Blocked Buyer' : user.role === 'buyer' ? 'Verified Buyer' : user.verificationStatus}</span>
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
                                    user.sessionStatus === 'online'
                                      ? 'text-emerald-700'
                                      : 'text-slate-400'
                                  }`}
                                >
                                  <span
                                    className={`w-2 h-2 rounded-full ${
                                      user.sessionStatus === 'online'
                                        ? 'bg-emerald-500'
                                        : 'bg-slate-300'
                                    }`}
                                  />
                                  <span>{user.sessionStatus === 'online' ? 'Online' : 'Offline'}</span>
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                                <span>
                                  <strong>Email:</strong> {user.email || '—'}
                                </span>
                                <span>
                                  <strong>Phone:</strong> {user.phone || 'Not provided yet'}
                                </span>
                                <span>
                                  <strong>Profile Completed:</strong>{' '}
                                  {user.profileCompleted ? 'Yes' : 'Incomplete'}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div
                            className="flex flex-wrap xl:flex-nowrap items-center justify-end gap-1.5 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => setInspectedUser(user)}
                              className="h-8 px-2.5 rounded-xl liquid-glass-btn-secondary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Eye className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                              <span>Details</span>
                            </button>
                            {user.role === 'buyer' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleBuyerBlocked(user)}
                                className={`h-8 px-2.5 rounded-xl disabled:opacity-50 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
                                  isBlocked
                                    ? 'liquid-glass-btn-primary'
                                    : 'liquid-glass-btn-danger'
                                }`}
                              >
                                {isBlocked ? <UserCheck className="w-3.5 h-3.5 shrink-0" /> : <Ban className="w-3.5 h-3.5 shrink-0" />}
                                <span>{isBlocked ? 'Unblock Buyer' : 'Block Buyer'}</span>
                              </button>
                            )}
                            {user.role !== 'admin' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteManagedUser(user)}
                                className="h-8 px-2.5 rounded-xl disabled:opacity-50 liquid-glass-btn-danger text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Delete User</span>
                              </button>
                            )}
                            {user.role === 'rider' && (
                              <button
                                type="button"
                                disabled={isBusy || isVerified}
                                onClick={() => handleManagedUserDecision(user, true)}
                                className="h-8 px-2.5 rounded-xl liquid-glass-btn-primary disabled:opacity-50 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {user.role === 'rider' ? 'Approve KYC' : 'Approve Account'}
                                </span>
                              </button>
                            )}
                            {user.role === 'rider' && (
                              <button
                                type="button"
                                disabled={isBusy || isRejected}
                                onClick={() => handleManagedUserDecision(user, false)}
                                className="h-8 px-2.5 rounded-xl liquid-glass-btn-danger disabled:opacity-50 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <XCircle className="w-3.5 h-3.5 shrink-0" />
                                <span>Reject</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {user.role === 'buyer' ? (
                          <div className="rounded-2xl liquid-glass-well p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                            <div>
                              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                                Country &amp; City
                              </span>
                              <span className="font-semibold text-slate-800 mt-0.5 block">
                                {[user.city, user.stateProvince, user.country]
                                  .filter(Boolean)
                                  .join(', ') || 'Not entered yet'}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                                Street Address &amp; Postal Code
                              </span>
                              <span className="font-semibold text-slate-800 mt-0.5 block">
                                {user.streetAddress || user.shippingAddress || 'Not entered yet'}
                                {user.aptSuite ? `, ${user.aptSuite}` : ''}
                                {user.postalCode ? ` (${user.postalCode})` : ''}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                                  Uploaded ID Document
                                </span>
                                <span className="font-mono font-semibold text-slate-800 truncate block mt-0.5">
                                  {user.idDocumentName || 'No ID uploaded yet'}
                                </span>
                              </div>
                              {user.idDocumentUrl && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPreviewImageModal({
                                      title: `ID Document · ${user.fullName || 'Buyer'}`,
                                      subtitle: user.email,
                                      fileName: user.idDocumentName || 'ID Document',
                                      dataUrl: user.idDocumentUrl,
                                    });
                                  }}
                                  className="px-3 py-1.5 rounded-lg liquid-glass-btn-secondary text-[11px] font-bold text-emerald-800 inline-flex items-center gap-1 cursor-pointer shrink-0"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>View</span>
                                </button>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="rounded-2xl liquid-glass-well p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                            <div>
                              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                                City Hub &amp; Vehicle
                              </span>
                              <span className="font-semibold text-slate-800 mt-0.5 block">
                                {user.city || 'Hub Not Set'} ·{' '}
                                {user.vehicleModel || user.vehicleType || 'Motorcycle'}
                                {user.registrationPlate ? ` (${user.registrationPlate})` : ''}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                                CNIC Number
                              </span>
                              <span className="font-mono font-semibold text-slate-800 mt-0.5 block">
                                {user.cnicNumber || 'Not entered yet'}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                                Home Address
                              </span>
                              <span className="font-semibold text-slate-800 mt-0.5 block">
                                {user.homeAddress || 'Not entered yet'}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                                KYC Documents
                              </span>
                              <span className="font-mono text-[11px] font-semibold text-slate-700 block truncate mt-0.5">
                                {[user.cnicFrontName, user.cnicBackName, user.licenseName]
                                  .filter(Boolean)
                                  .join(' · ') || 'No KYC files uploaded yet'}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  });
                })()}
              </motion.section>
            )}

            {/* ============================================================= */}
            {/* SECTION 05: PAKISTAN RIDER KYC & DOCUMENT IMAGES */}
            {/* ============================================================= */}
            {activeSection === 'rider-kyc' && (
              <motion.section
                key="sec-rider-kyc"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-4"
              >
                <div className="liquid-glass-panel rounded-3xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Rider Identity &amp; Vehicle KYC</span>
                    </div>
                    <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900">
                      Pakistan Rider KYC Applications ({firestoreRiders.length + riderKycList.length})
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                      Review registered Rider profiles from Firebase and click any document card below to inspect KYC details and approve or reject accounts.
                    </p>
                  </div>
                  <div className="px-4 py-2.5 rounded-2xl liquid-glass-well text-left sm:text-right shrink-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Registered Riders
                    </div>
                    <div className="font-mono text-lg font-extrabold text-slate-900 mt-0.5 tabular-nums">
                      {firestoreRiders.length + riderKycList.length} Profiles
                    </div>
                  </div>
                </div>

                {firestoreRiders.length === 0 && riderKycList.length === 0 && (
                  <div className="liquid-glass-panel rounded-3xl p-12 text-center space-y-3">
                    <div className="w-12 h-12 rounded-2xl liquid-glass-orb flex items-center justify-center mx-auto">
                      <Shield className="w-6 h-6 text-emerald-600" />
                    </div>
                    <h3 className="font-display text-lg font-extrabold text-slate-900">
                      No Rider KYC Applications Yet
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto">
                      When Riders sign up and submit their CNIC, vehicle details, and license from the Rider Portal, their profiles appear here automatically.
                    </p>
                  </div>
                )}

                {firestoreRiders.map((riderUser) => {
                  const isVerified = riderUser.verificationStatus === 'KYC Verified';
                  const isRejected = riderUser.verificationStatus === 'Rejected';
                  const isBusy = updatingUserUid === riderUser.uid;
                  return (
                    <div
                      key={riderUser.uid}
                      className="liquid-glass-card rounded-3xl p-5 sm:p-6 space-y-4"
                    >
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-emerald-900/10">
                        <div className="flex items-start gap-3.5 min-w-0">
                          <div className="w-11 h-11 rounded-2xl liquid-glass-emerald text-white flex items-center justify-center font-display font-extrabold text-base shrink-0">
                            {(riderUser.fullName || riderUser.email || 'R').charAt(0).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="font-display text-base sm:text-lg font-extrabold text-slate-900">
                                {riderUser.fullName || riderUser.email || 'Registered Rider'}
                              </h3>
                              <span className="font-mono text-xs font-semibold text-slate-500">
                                · CNIC: {riderUser.cnicNumber || 'Pending'}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg border text-[11px] font-bold ${
                                  isVerified
                                    ? 'bg-emerald-50/95 border-emerald-200/90 text-emerald-800'
                                    : isRejected
                                    ? 'bg-rose-50/90 border-rose-200/90 text-rose-700'
                                    : 'bg-amber-50/95 border-amber-200/90 text-amber-800'
                                }`}
                              >
                                {riderUser.verificationStatus}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 mt-1">
                              <span>
                                <strong>Hub:</strong> {riderUser.city || 'Not set'}
                              </span>
                              <span>
                                <strong>Phone:</strong> {riderUser.phone || 'Not set'}
                              </span>
                              <span>
                                <strong>Address:</strong> {riderUser.homeAddress || 'Not set'}
                              </span>
                              <span>
                                <strong>Vehicle:</strong> {riderUser.vehicleModel || riderUser.vehicleType || 'Motorcycle'}
                                {riderUser.registrationPlate ? ` (${riderUser.registrationPlate})` : ''}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap xl:flex-nowrap items-center justify-end gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setInspectedUser(riderUser)}
                            className="h-8 px-2.5 rounded-xl liquid-glass-btn-secondary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <Eye className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                            <span>Details</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || isVerified}
                            onClick={() => handleManagedUserDecision(riderUser, true)}
                            className="h-8 px-2.5 rounded-xl liquid-glass-btn-primary disabled:opacity-50 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Verify KYC</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || isRejected}
                            onClick={() => handleManagedUserDecision(riderUser, false)}
                            className="h-8 px-2.5 rounded-xl liquid-glass-btn-danger disabled:opacity-50 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <XCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>Reject KYC</span>
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div className="rounded-2xl liquid-glass-well p-3.5">
                          <div className="font-bold text-emerald-800 uppercase text-[10px] tracking-wider">
                            CNIC Front
                          </div>
                          <div className="font-mono font-semibold text-slate-800 truncate mt-1">
                            {riderUser.cnicFrontDataUrl ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewImageModal({
                                    title: 'Rider KYC document',
                                    fileName: riderUser.cnicFrontName || 'Document',
                                    dataUrl: riderUser.cnicFrontDataUrl,
                                  })
                                }
                                className="hover:text-emerald-700 underline decoration-emerald-500/40 cursor-pointer"
                              >
                                {riderUser.cnicFrontName}
                              </button>
                            ) : (
                              riderUser.cnicFrontName || 'Not uploaded'
                            )}
                          </div>
                        </div>
                        <div className="rounded-2xl liquid-glass-well p-3.5">
                          <div className="font-bold text-emerald-800 uppercase text-[10px] tracking-wider">
                            CNIC Back
                          </div>
                          <div className="font-mono font-semibold text-slate-800 truncate mt-1">
                            {riderUser.cnicBackDataUrl ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewImageModal({
                                    title: 'Rider KYC document',
                                    fileName: riderUser.cnicBackName || 'Document',
                                    dataUrl: riderUser.cnicBackDataUrl,
                                  })
                                }
                                className="hover:text-emerald-700 underline decoration-emerald-500/40 cursor-pointer"
                              >
                                {riderUser.cnicBackName}
                              </button>
                            ) : (
                              riderUser.cnicBackName || 'Not uploaded'
                            )}
                          </div>
                        </div>
                        <div className="rounded-2xl liquid-glass-well p-3.5">
                          <div className="font-bold text-emerald-800 uppercase text-[10px] tracking-wider">
                            Driving License
                          </div>
                          <div className="font-mono font-semibold text-slate-800 truncate mt-1">
                            {riderUser.licenseDataUrl ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewImageModal({
                                    title: 'Rider KYC document',
                                    fileName: riderUser.licenseName || 'Document',
                                    dataUrl: riderUser.licenseDataUrl,
                                  })
                                }
                                className="hover:text-emerald-700 underline decoration-emerald-500/40 cursor-pointer"
                              >
                                {riderUser.licenseName}
                              </button>
                            ) : (
                              riderUser.licenseName || 'Not uploaded'
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {riderKycList.map((rider) => (
                  <div
                    key={rider.id}
                    className="liquid-glass-card rounded-3xl p-5 sm:p-6 space-y-5"
                  >
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-emerald-900/10">
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div className="w-11 h-11 rounded-2xl liquid-glass-emerald text-white flex items-center justify-center font-display font-extrabold text-base shrink-0">
                          {rider.fullName.charAt(0)}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-display text-base sm:text-lg font-extrabold text-slate-900">
                              {rider.fullName}
                            </h3>
                            <span className="font-mono text-xs font-semibold text-slate-500">
                              · CNIC: {rider.cnicNumber}
                            </span>
                            {rider.status === 'verified' && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-emerald-50/95 border border-emerald-200/90 text-[11px] font-bold text-emerald-800">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                KYC Verified
                              </span>
                            )}
                            {rider.status === 'rejected' && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-rose-50/90 border border-rose-200/90 text-[11px] font-bold text-rose-700">
                                <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                KYC Rejected
                              </span>
                            )}
                            {rider.status === 'pending' && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-amber-50/95 border border-amber-200/90 text-[11px] font-bold text-amber-800">
                                <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                Pending KYC Review
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 mt-1">
                            <span>
                              <strong>Hub:</strong> {rider.cityHub}
                            </span>
                            <span>
                              <strong>Phone:</strong> {rider.phone}
                            </span>
                            <span>
                              <strong>Bike:</strong> {rider.vehicleModel} ({rider.registrationPlate})
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap xl:flex-nowrap items-center justify-end gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setInspectedRiderKyc({
                              rider,
                              activeDocId: rider.documents[0].id,
                            })
                          }
                          className="h-8 px-2.5 rounded-xl liquid-glass-btn-secondary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Eye className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                          <span>Open All Documents</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRiderKycDecision(rider.id, 'verified')}
                          className="h-8 px-2.5 rounded-xl liquid-glass-btn-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Verify KYC</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRiderKycDecision(rider.id, 'rejected')}
                          className="h-8 px-2.5 rounded-xl liquid-glass-btn-danger text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <XCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>Reject KYC</span>
                        </button>
                      </div>
                    </div>

                    {/* 4 Aligned Liquid Glass Document Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                      {rider.documents.map((doc) => (
                        <div
                          key={doc.id}
                          onClick={() =>
                            setInspectedRiderKyc({
                              rider,
                              activeDocId: doc.id,
                            })
                          }
                          className="group rounded-2xl liquid-glass-subcard hover:bg-white hover:border-emerald-300 p-3.5 cursor-pointer transition-all flex flex-col justify-between gap-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-900 group-hover:text-emerald-800">
                              {doc.shortLabel}
                            </span>
                            <span className="text-[11px] font-semibold text-emerald-700 inline-flex items-center gap-1">
                              <Eye className="w-3 h-3" />
                              Open
                            </span>
                          </div>

                          <div className="rounded-lg liquid-glass-well p-2.5 font-mono text-[11px] space-y-0.5">
                            <div className="text-[9px] uppercase tracking-wider text-emerald-700 font-bold truncate">
                              {doc.authority}
                            </div>
                            <div className="font-bold text-slate-900 truncate tabular-nums">
                              {doc.docNumber}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate tabular-nums">
                              Exp: {doc.expiryDate}
                            </div>
                          </div>

                          <div className="text-[11px] text-slate-500 truncate">
                            {doc.fileName}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </motion.section>
            )}

            {/* ============================================================= */}
            {/* SECTION 06: MASTER ORDER & AMOUNT HISTORY */}
            {/* ============================================================= */}
            {activeSection === 'order-history' && (() => {
              const filteredHistoryOrders = allAdminOrders.filter((o) => {
                if (historyStageFilter === 'sourcing') return CUSTOMER_REQUEST_STATUSES.has(o.status) && o.status !== 'Rejected by Admin';
                if (historyStageFilter === 'payment') {
                  return PAYMENT_VERIFICATION_STATUSES.has(o.status) || o.status === 'Deal Locked - Awaiting Bank Deposit' || o.status === 'Deal Done - Awaiting Payment';
                }
                if (historyStageFilter === 'fulfillment') return DISPATCH_DELIVERY_STATUSES.has(o.status);
                if (historyStageFilter === 'rejected') {
                  return o.status === 'Rejected by Admin' || o.status === 'Payment Rejected by Admin' || o.status === 'Price Scam Issue - Transferred to Admin';
                }
                return true;
              });

              return (
                <motion.section
                  key="sec-order-history"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="space-y-4"
                >
                  <div className="liquid-glass-panel rounded-3xl p-5 sm:p-6 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                          <History className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Complete Audit Register</span>
                        </div>
                        <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900">
                          Master Customer Order &amp; Split Ledger History ({allAdminOrders.length})
                        </h2>
                        <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                          Read-only audit history of customer requests, rider amounts, PakWay 5% service fees, and totals. Filter by stage or click Details.
                        </p>
                      </div>
                      <div className="px-4 py-2.5 rounded-2xl liquid-glass-well text-left sm:text-right shrink-0">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Logged Orders
                        </div>
                        <div className="font-mono text-lg font-extrabold text-slate-900 mt-0.5 tabular-nums">
                          {allAdminOrders.length} Total
                        </div>
                      </div>
                    </div>

                    {allAdminOrders.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-emerald-900/10">
                        {(
                          [
                            { id: 'all', label: `All Orders (${allAdminOrders.length})` },
                            {
                              id: 'sourcing',
                              label: `Sourcing (${allAdminOrders.filter((o) => CUSTOMER_REQUEST_STATUSES.has(o.status) && o.status !== 'Rejected by Admin').length})`,
                            },
                            {
                              id: 'payment',
                              label: `Payments (${allAdminOrders.filter((o) => PAYMENT_VERIFICATION_STATUSES.has(o.status) || o.status === 'Deal Locked - Awaiting Bank Deposit' || o.status === 'Deal Done - Awaiting Payment').length})`,
                            },
                            {
                              id: 'fulfillment',
                              label: `Dispatch & Delivered (${dispatchOrders.length})`,
                            },
                            {
                              id: 'rejected',
                              label: `Rejected & Disputes (${allAdminOrders.filter((o) => o.status === 'Rejected by Admin' || o.status === 'Payment Rejected by Admin' || o.status === 'Price Scam Issue - Transferred to Admin').length})`,
                            },
                          ] as const
                        ).map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setHistoryStageFilter(tab.id)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                              historyStageFilter === tab.id
                                ? 'liquid-glass-emerald text-white shadow-xs'
                                : 'liquid-glass-btn-secondary text-slate-700'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Column Header Strip */}
                  {filteredHistoryOrders.length > 0 && (
                    <div className="hidden xl:grid xl:grid-cols-[minmax(180px,1.45fr)_minmax(135px,1fr)_minmax(135px,1fr)_150px_104px] gap-3 px-5 py-2.5 rounded-2xl liquid-glass-well text-[11px] font-bold uppercase tracking-wider text-slate-500 items-center">
                      <div>Order &amp; Customer</div>
                      <div>Rider + 5% Split</div>
                      <div>Grand Total</div>
                      <div>Status</div>
                      <div className="text-right">Details</div>
                    </div>
                  )}

                  <div className="space-y-3">
                    {filteredHistoryOrders.length === 0 && (
                      <div className="liquid-glass-panel rounded-3xl p-12 text-center space-y-3">
                        <div className="w-12 h-12 rounded-2xl liquid-glass-orb flex items-center justify-center mx-auto">
                          <History className="w-6 h-6 text-emerald-600" />
                        </div>
                        <div className="font-display text-base font-extrabold text-slate-900">
                          {allAdminOrders.length === 0
                            ? 'Master Order History is Empty'
                            : 'No Orders in This History Stage'}
                        </div>
                        <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                          {allAdminOrders.length === 0
                            ? 'Real customer orders will be logged here automatically.'
                            : 'Select another stage filter above to inspect other logged orders.'}
                        </p>
                      </div>
                    )}
                    {filteredHistoryOrders.map((order) => {
                      const {
                        hasFinalizedPrice,
                        riderTotalUSD,
                        pakwayFee5USD,
                        grandTotalUSD,
                        grandTotalPKR,
                      } = getOrderAmounts(order);
                      const customerName = orderCustomerName(order);
                      return (
                        <div
                          key={order.id}
                          data-testid={`order-${order.id}`}
                          className="liquid-glass-card rounded-3xl p-4 sm:px-5 sm:py-3.5 overflow-hidden"
                        >
                          <div className="grid grid-cols-1 md:grid-cols-12 xl:grid-cols-[minmax(180px,1.45fr)_minmax(135px,1fr)_minmax(135px,1fr)_150px_104px] gap-3 items-center">
                            <div className="md:col-span-4 xl:col-span-1 flex items-center gap-2.5 min-w-0">
                              <div className="w-9 h-9 rounded-2xl liquid-glass-emerald text-white font-display text-xs font-extrabold flex items-center justify-center shrink-0">
                                {customerName.charAt(0).toUpperCase()}
                              </div>
                              <div className="min-w-0">
                                <div title={customerName} className="font-bold text-slate-900 text-sm truncate">
                                  {customerName}
                                </div>
                                <div className="text-xs font-semibold text-emerald-700 truncate">
                                  {order.buyerCountry || 'Overseas'}
                                </div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  {order.title}
                                </div>
                              </div>
                            </div>

                            <div className="md:col-span-3 xl:col-span-1 font-mono whitespace-nowrap tabular-nums">
                              {hasFinalizedPrice ? (
                                <>
                                  <div className="font-bold text-slate-900 text-xs">
                                    Rider: ${riderTotalUSD.toFixed(2)}
                                  </div>
                                  <div className="text-[11px] font-bold text-emerald-700 mt-0.5">
                                    +5% Fee: ${pakwayFee5USD.toFixed(2)}
                                  </div>
                                </>
                              ) : (
                                <span className="text-[11px] font-sans font-semibold text-slate-500">
                                  Pending Rider Quote
                                </span>
                              )}
                            </div>

                            <div className="md:col-span-2 xl:col-span-1 font-mono whitespace-nowrap tabular-nums">
                              {hasFinalizedPrice ? (
                                <>
                                  <div className="font-extrabold text-slate-900 text-xs sm:text-sm">
                                    ${grandTotalUSD.toFixed(2)} USD
                                  </div>
                                  <div className="text-[11px] font-bold text-emerald-700 mt-0.5">
                                    PKR {grandTotalPKR.toLocaleString()}
                                  </div>
                                </>
                              ) : (
                                <span className="text-[11px] font-sans font-semibold text-slate-500">
                                  No Price Added Yet
                                </span>
                              )}
                            </div>

                            <div className="md:col-span-3 xl:col-span-1 flex items-center">
                              {renderCompactStatusBadge(order)}
                            </div>

                            <div className="md:col-span-12 xl:col-span-1 flex items-center justify-end gap-1.5 pt-2.5 xl:pt-0 border-t xl:border-t-0 border-emerald-900/10">
                              <button
                                type="button"
                                onClick={() =>
                                  setInspectedOrder({
                                    order,
                                    mode: 'history-detail',
                                  })
                                }
                                className="h-8 px-3 rounded-xl liquid-glass-btn-secondary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <Eye className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                <span>Details</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </motion.section>
              );
            })()}

            {/* ============================================================= */}
            {/* SECTION: ADMIN FIXED RIDER SERVICE FEE CONFIGURATION */}
            {/* ============================================================= */}
            {activeSection === 'rider-service-fee' && (
              <motion.section
                key="sec-rider-service-fee"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-4"
              >
                <div className="liquid-glass-panel rounded-3xl p-5 sm:p-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                        <Bike className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Admin Fixed Rider Service Fee Control</span>
                      </div>
                      <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900">
                        Rider Service Fee Configuration
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                        Rider Service Fees are strictly fixed by Admin. Set the{' '}
                        <strong>Regular Per-Order Price</strong> (1 product) and the{' '}
                        <strong>Extra Full-Day Sourcing Price</strong> (2+ products) below — these rates apply automatically across Customer and Rider portals.
                      </p>
                    </div>

                    <div className="rounded-2xl liquid-glass-well px-4 py-3 text-left sm:text-right shrink-0">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                        Active Admin Fee Policy
                      </div>
                      <div className="font-mono text-sm font-extrabold text-slate-900 mt-0.5 tabular-nums">
                        Regular: ${riderFeeConfig.regularPerOrderFeeUSD.toFixed(2)} · Extra: ${riderFeeConfig.extraFullDayFeeUSD.toFixed(2)}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Updated: {riderFeeConfig.updatedAt}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Form Card for Regular Per-Order & Extra Full-Day Price */}
                <form
                  onSubmit={handleSaveRiderServiceFeeConfig}
                  className="liquid-glass-panel rounded-3xl p-5 sm:p-7 space-y-6"
                >
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {/* Tier 1: Regular Per-Order Rider Service Fee */}
                    <div className="rounded-3xl liquid-glass-card p-5 sm:p-6 space-y-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                          Tier 1 · Standard Sourcing
                        </span>
                        <span className="font-mono text-xs font-bold text-slate-500 tabular-nums">
                          Approx. PKR{' '}
                          {Math.round(
                            (Number(regularFeeInput) || 0) * PKR_PER_USD
                          ).toLocaleString()}
                        </span>
                      </div>

                      <div>
                        <label
                          htmlFor="admin-regular-rider-fee-input"
                          className="block font-display text-base font-extrabold text-slate-900"
                        >
                          Regular Per-Order Service Fee ($ USD)
                        </label>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Fixed rider fee charged for a standard single-bazaar sourcing request per order.
                        </p>
                      </div>

                      <div className="relative pt-1">
                        <span className="font-mono text-base font-extrabold text-emerald-700 absolute left-4 top-1/2 -translate-y-1/2">
                          $
                        </span>
                        <input
                          id="admin-regular-rider-fee-input"
                          type="number"
                          step="0.5"
                          min="1"
                          required
                          value={regularFeeInput}
                          onChange={(e) => setRegularFeeInput(e.target.value)}
                          className="w-full pl-9 pr-24 py-3 rounded-xl bg-white/90 border border-emerald-900/15 focus:border-emerald-600 focus:bg-white font-mono text-lg font-extrabold text-slate-900 tabular-nums outline-none"
                        />
                        <span className="font-mono text-xs font-bold text-slate-500 absolute right-4 top-1/2 -translate-y-1/2">
                          USD / Order
                        </span>
                      </div>
                    </div>

                    {/* Tier 2: Extra Full-Day Rider Service Fee */}
                    <div className="rounded-3xl liquid-glass-card p-5 sm:p-6 space-y-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                          Tier 2 · Extended Multi-Shop Day
                        </span>
                        <span className="font-mono text-xs font-bold text-slate-500 tabular-nums">
                          Approx. PKR{' '}
                          {Math.round(
                            (Number(extraFullDayFeeInput) || 0) * PKR_PER_USD
                          ).toLocaleString()}
                        </span>
                      </div>

                      <div>
                        <label
                          htmlFor="admin-fullday-rider-fee-input"
                          className="block font-display text-base font-extrabold text-slate-900"
                        >
                          Extra Full-Day Rider Service Fee ($ USD)
                        </label>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Fixed rider fee when sourcing requires a full day across multiple shops, tailoring, or custom fitting.
                        </p>
                      </div>

                      <div className="relative pt-1">
                        <span className="font-mono text-base font-extrabold text-emerald-700 absolute left-4 top-1/2 -translate-y-1/2">
                          $
                        </span>
                        <input
                          id="admin-fullday-rider-fee-input"
                          type="number"
                          step="0.5"
                          min="1"
                          required
                          value={extraFullDayFeeInput}
                          onChange={(e) => setExtraFullDayFeeInput(e.target.value)}
                          className="w-full pl-9 pr-28 py-3 rounded-xl bg-white/90 border border-emerald-900/15 focus:border-emerald-600 focus:bg-white font-mono text-lg font-extrabold text-slate-900 tabular-nums outline-none"
                        />
                        <span className="font-mono text-xs font-bold text-slate-500 absolute right-4 top-1/2 -translate-y-1/2">
                          USD / Full Day
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-4 border-t border-emerald-900/10">
                    <div className="text-xs text-slate-600">
                      <strong className="text-slate-900">
                        How this works:
                      </strong>{' '}
                      Customers verify only the Product Price with the Rider and click{' '}
                      <strong>&ldquo;Product Price Final&rdquo;</strong>. The Rider Service Fee is locked by Admin from these two tiers.
                    </div>

                    <button
                      type="submit"
                      className="px-5 py-3 rounded-xl liquid-glass-btn-primary text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>Save Fixed Rider Service Fees</span>
                    </button>
                  </div>
                </form>

                {/* Admin-Editable PakWay House Handover Address Card */}
                <form
                  onSubmit={handleSavePakwayHouseConfig}
                  className="liquid-glass-panel rounded-3xl p-5 sm:p-7 space-y-5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-emerald-900/10 pb-4">
                    <div className="space-y-1">
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                        <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                        <span>PakWay House Drop-Off Hub Address</span>
                      </div>
                      <h3 className="font-display text-lg sm:text-xl font-extrabold text-slate-900">
                        Rider Parcel Handover Address
                      </h3>
                      <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                        Set the exact PakWay House hub name, street address, phone, and handover instructions shown directly to Riders when dropping off purchased orders.
                      </p>
                    </div>
                    <div className="rounded-2xl liquid-glass-well px-4 py-2.5 text-left sm:text-right shrink-0">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                        Live Hub Shown to Riders
                      </div>
                      <div className="text-xs font-extrabold text-slate-900 mt-0.5">
                        {activePakwayHouse.hubName}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {activePakwayHouse.city}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="admin-pakway-hub-name" className="block text-xs font-bold text-slate-700 mb-1.5">
                        Hub Name / Title <span className="text-rose-500">*</span>
                      </label>
                      <input
                        id="admin-pakway-hub-name"
                        type="text"
                        required
                        value={hubNameInput}
                        onChange={(e) => setHubNameInput(e.target.value)}
                        placeholder="PakWay House, Jallo"
                        className="w-full px-4 py-2.5 rounded-xl bg-white/90 border border-emerald-900/15 focus:border-emerald-600 text-sm font-semibold text-slate-900 outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="admin-pakway-hub-city" className="block text-xs font-bold text-slate-700 mb-1.5">
                        City <span className="text-rose-500">*</span>
                      </label>
                      <input
                        id="admin-pakway-hub-city"
                        type="text"
                        required
                        value={hubCityInput}
                        onChange={(e) => setHubCityInput(e.target.value)}
                        placeholder="Lahore"
                        className="w-full px-4 py-2.5 rounded-xl bg-white/90 border border-emerald-900/15 focus:border-emerald-600 text-sm font-semibold text-slate-900 outline-none"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label htmlFor="admin-pakway-hub-street" className="block text-xs font-bold text-slate-700 mb-1.5">
                        Full Street Address <span className="text-rose-500">*</span>
                      </label>
                      <input
                        id="admin-pakway-hub-street"
                        type="text"
                        required
                        value={hubStreetInput}
                        onChange={(e) => setHubStreetInput(e.target.value)}
                        placeholder="Plot 14, Canal Bank Road, Jallo More"
                        className="w-full px-4 py-2.5 rounded-xl bg-white/90 border border-emerald-900/15 focus:border-emerald-600 text-sm font-semibold text-slate-900 outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="admin-pakway-hub-phone" className="block text-xs font-bold text-slate-700 mb-1.5">
                        Hub Contact Phone
                      </label>
                      <div className="relative">
                        <Phone className="w-3.5 h-3.5 text-emerald-600 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          id="admin-pakway-hub-phone"
                          type="text"
                          value={hubPhoneInput}
                          onChange={(e) => setHubPhoneInput(e.target.value)}
                          placeholder="0306 6003307"
                          className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-white/90 border border-emerald-900/15 focus:border-emerald-600 text-sm font-semibold text-slate-900 outline-none"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="admin-pakway-hub-instructions" className="block text-xs font-bold text-slate-700 mb-1.5">
                        Rider Handover Note (Optional)
                      </label>
                      <input
                        id="admin-pakway-hub-instructions"
                        type="text"
                        value={hubInstructionsInput}
                        onChange={(e) => setHubInstructionsInput(e.target.value)}
                        placeholder="Bring parcel + vendor receipt to reception desk."
                        className="w-full px-4 py-2.5 rounded-xl bg-white/90 border border-emerald-900/15 focus:border-emerald-600 text-sm font-medium text-slate-900 outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end pt-2 border-t border-emerald-900/10">
                    <button
                      type="submit"
                      disabled={savingHubAddress}
                      className="px-5 py-3 rounded-xl liquid-glass-btn-primary text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>{savingHubAddress ? 'Saving Hub Address…' : 'Save PakWay House Address'}</span>
                    </button>
                  </div>
                </form>
              </motion.section>
            )}

            {/* ============================================================= */}
            {/* SECTION 9: ADMIN ARTICLE LIST STUDIO (SYNCED WITH LANDING) */}
            {/* ============================================================= */}
            {activeSection === 'shop-articles' && (
              <motion.section
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-5"
              >
                {/* Header */}
                <div className="liquid-glass-panel rounded-3xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                      <Tag className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Landing Page Article List Studio</span>
                    </div>
                    <h1 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900">
                      Manage Landing Page Article List
                    </h1>
                    <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                      Type any custom Article Title, Category, Tag/Code, Price, and upload your own photo without any preset restrictions. Every article listed here displays live in{' '}
                      <strong>Popular Featured Articles</strong> on the main landing page.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          typeof window !== 'undefined' &&
                          window.location.search
                        ) {
                          window.history.replaceState(
                            {},
                            '',
                            window.location.pathname
                          );
                        }
                        if (onSwitchPortal) {
                          onSwitchPortal('landing');
                        } else {
                          onLogout();
                        }
                      }}
                      className="px-4 py-2.5 rounded-xl liquid-glass-btn-secondary text-xs font-bold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
                    >
                      <Eye className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>View Live Landing Page</span>
                    </button>

                    <div className="px-4 py-2.5 rounded-2xl liquid-glass-well text-right shrink-0">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                        Live Listed Articles
                      </div>
                      <div className="font-mono text-lg font-extrabold text-slate-900 mt-0.5 tabular-nums">
                        {activeShopArticles.length} Active
                      </div>
                    </div>
                  </div>
                </div>

                {/* 2-Column Open Manual Article Form */}
                <form
                  onSubmit={handleAddShopArticle}
                  className="liquid-glass-panel rounded-3xl p-5 sm:p-7 space-y-6"
                >
                  {/* Form Top Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-900/10 pb-5">
                    <div className="flex items-center gap-3.5">
                      <div className="w-11 h-11 rounded-2xl liquid-glass-emerald text-white flex items-center justify-center shrink-0">
                        <Tag className="w-5 h-5" />
                      </div>
                      <div>
                        <h2 className="font-display text-lg font-extrabold text-slate-900">
                          {editingShopId
                            ? 'Edit Featured Article Listing'
                            : 'Add New Article to Landing Page'}
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          All fields below are 100% manual — type any custom title, category, tag, price, and upload any photo.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {editingShopId && (
                        <button
                          type="button"
                          onClick={handleCancelEditShopArticle}
                          className="px-3.5 py-2 rounded-xl liquid-glass-btn-secondary text-xs font-bold cursor-pointer"
                        >
                          Cancel Edit
                        </button>
                      )}
                      <span className="text-xs font-bold text-emerald-700">
                        100% Manual Input · Live Sync
                      </span>
                    </div>
                  </div>

                  {/* 2-Column Workspace */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                    {/* LEFT COLUMN (7 Cols) */}
                    <div className="lg:col-span-7 space-y-5">
                      <div className="rounded-2xl liquid-glass-well p-5 space-y-4">
                        <div className="flex items-center justify-between border-b border-emerald-900/10 pb-2.5">
                          <span className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                            Step 1 · Article Title, Category &amp; Custom Tag
                          </span>
                          <span className="text-[11px] font-semibold text-slate-500">
                            Free Manual Typing (No Restrictions)
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div className="sm:col-span-2 space-y-1.5">
                            <label
                              htmlFor="admin-article-title-input"
                              className="block text-xs font-bold text-slate-800"
                            >
                              Article Title / Product Name *
                            </label>
                            <input
                              id="admin-article-title-input"
                              type="text"
                              required
                              placeholder="Type any article title (e.g. 3-Piece Hand-Embroidered Velvet & Lawn Suit)"
                              value={newShopName}
                              onChange={(e) => setNewShopName(e.target.value)}
                              className="w-full px-4 py-2.5 rounded-xl bg-white/95 border border-emerald-900/15 focus:border-emerald-600 text-sm font-semibold text-slate-900 outline-none transition-all"
                            />
                          </div>

                          <div className="sm:col-span-2 space-y-1.5">
                            <label
                              htmlFor="admin-article-category-input"
                              className="block text-xs font-bold text-slate-800"
                            >
                              Article Category / Type (Manual Input)
                            </label>
                            <input
                              id="admin-article-category-input"
                              type="text"
                              placeholder="Type any custom category or product type (e.g. Luxury Bridal Couture, Leather Goods, etc.)"
                              value={newShopCategory}
                              onChange={(e) => setNewShopCategory(e.target.value)}
                              className="w-full px-4 py-2.5 rounded-xl bg-white/95 border border-emerald-900/15 focus:border-emerald-600 text-sm font-semibold text-slate-900 outline-none transition-all"
                            />
                          </div>

                          <div className="sm:col-span-2 space-y-1.5">
                            <label
                              htmlFor="admin-article-tag-input"
                              className="block text-xs font-bold text-slate-800"
                            >
                              Custom Article Tag / Code / Highlight Badge (Manual Input)
                            </label>
                            <input
                              id="admin-article-tag-input"
                              type="text"
                              placeholder="Type any custom tag or code (e.g. Article #PK-402 · Custom Size & Export Quality)"
                              value={newArticleName}
                              onChange={(e) => setNewArticleName(e.target.value)}
                              className="w-full px-4 py-2.5 rounded-xl bg-white/95 border border-emerald-900/15 focus:border-emerald-600 text-sm font-semibold text-slate-900 outline-none transition-all"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <label
                              htmlFor="admin-article-city-input"
                              className="block text-xs font-bold text-slate-800"
                            >
                              Sourcing City / Hub (Manual Input)
                            </label>
                            <input
                              id="admin-article-city-input"
                              type="text"
                              placeholder="Type city (e.g. Lahore)"
                              value={newShopCity}
                              onChange={(e) => setNewShopCity(e.target.value)}
                              className="w-full px-3.5 py-2.5 rounded-xl bg-white/95 border border-emerald-900/15 focus:border-emerald-600 text-xs sm:text-sm font-semibold text-slate-900 outline-none"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <label
                              htmlFor="admin-article-rating-input"
                              className="block text-xs font-bold text-slate-800"
                            >
                              Article Rating / Badge (Manual Input)
                            </label>
                            <input
                              id="admin-article-rating-input"
                              type="text"
                              placeholder="e.g. 5.0 or A+ Export"
                              value={newShopRating}
                              onChange={(e) => setNewShopRating(e.target.value)}
                              className="w-full px-3.5 py-2.5 rounded-xl bg-white/95 border border-emerald-900/15 focus:border-emerald-600 font-mono text-xs sm:text-sm font-semibold text-slate-900 outline-none"
                            />
                          </div>
                        </div>
                      </div>

                      <div className="rounded-2xl liquid-glass-well p-5 space-y-4">
                        <div className="flex items-center justify-between border-b border-emerald-900/10 pb-2.5">
                          <span className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                            Step 2 · Article Price &amp; Specification
                          </span>
                          <span className="text-[11px] font-semibold text-slate-500">
                            Displayed on Card Footer
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div className="space-y-1.5">
                            <label
                              htmlFor="admin-article-price-pkr-input"
                              className="block text-xs font-bold text-slate-800"
                            >
                              Article Price in PKR (Manual Input)
                            </label>
                            <input
                              id="admin-article-price-pkr-input"
                              type="text"
                              placeholder="e.g. From Rs 8,500"
                              value={newShopPricePKR}
                              onChange={(e) => setNewShopPricePKR(e.target.value)}
                              className="w-full px-3.5 py-2.5 rounded-xl bg-white/95 border border-emerald-900/15 focus:border-emerald-600 font-mono text-xs sm:text-sm font-semibold text-slate-900 outline-none"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <label
                              htmlFor="admin-article-price-usd-input"
                              className="block text-xs font-bold text-slate-800"
                            >
                              International Price ($ USD / £ GBP)
                            </label>
                            <input
                              id="admin-article-price-usd-input"
                              type="text"
                              placeholder="e.g. ~$30 / £24"
                              value={newShopPriceUSD}
                              onChange={(e) => setNewShopPriceUSD(e.target.value)}
                              className="w-full px-3.5 py-2.5 rounded-xl bg-white/95 border border-emerald-900/15 focus:border-emerald-600 font-mono text-xs sm:text-sm font-semibold text-slate-900 outline-none"
                            />
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label
                            htmlFor="admin-article-desc-input"
                            className="block text-xs font-bold text-slate-800"
                          >
                            Article Details &amp; Specifications (Manual Input)
                          </label>
                          <textarea
                            id="admin-article-desc-input"
                            rows={3}
                            placeholder="Write any custom details about the article fabric, material quality, sizes, or specifications..."
                            value={newShopDescription}
                            onChange={(e) => setNewShopDescription(e.target.value)}
                            className="w-full px-4 py-3 rounded-xl bg-white/95 border border-emerald-900/15 focus:border-emerald-600 text-xs sm:text-sm text-slate-900 outline-none leading-relaxed"
                          />
                        </div>
                      </div>
                    </div>

                    {/* RIGHT COLUMN (5 Cols) */}
                    <div className="lg:col-span-5 space-y-5">
                      <div className="rounded-2xl liquid-glass-well p-5 space-y-4">
                        <div className="flex items-center justify-between border-b border-emerald-900/10 pb-2.5">
                          <span className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                            Step 3 · Article Photo Upload
                          </span>
                          <span className="text-[11px] font-semibold text-emerald-700">
                            Any Image / Unlimited
                          </span>
                        </div>

                        <label className="group block rounded-xl border-2 border-dashed border-emerald-400/70 hover:border-emerald-600 bg-white/90 hover:bg-emerald-50/40 p-5 text-center cursor-pointer transition-all">
                          <input
                            type="file"
                            accept="image/*"
                            onChange={handleShopImageUpload}
                            className="hidden"
                          />
                          {newShopImageUrl ? (
                            <div className="space-y-3">
                              <div className="relative aspect-[16/10] w-full rounded-lg overflow-hidden bg-slate-100 border border-emerald-200">
                                <img
                                  src={newShopImageUrl}
                                  alt="Uploaded Article Preview"
                                  className="w-full h-full object-cover"
                                />
                              </div>
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-semibold text-emerald-950 truncate">
                                  {uploadedShopImageName || 'Custom Photo Attached'}
                                </span>
                                <span className="px-3 py-1 rounded-lg liquid-glass-btn-primary text-xs font-bold shrink-0">
                                  Click to Change Photo
                                </span>
                              </div>
                            </div>
                          ) : (
                            <div className="py-5 space-y-2.5">
                              <div className="w-12 h-12 rounded-2xl liquid-glass-orb text-emerald-700 flex items-center justify-center mx-auto group-hover:scale-105 transition-transform">
                                <Upload className="w-5 h-5" />
                              </div>
                              <div className="space-y-1">
                                <div className="text-xs sm:text-sm font-bold text-slate-900">
                                  Click to Upload Any Article Photo
                                </div>
                                <p className="text-[11px] text-slate-500">
                                  Upload any JPG, PNG, or WEBP photo directly from your computer or phone (no preset limits)
                                </p>
                              </div>
                            </div>
                          )}
                        </label>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <label
                              htmlFor="admin-article-image-url-input"
                              className="block text-[11px] font-bold uppercase tracking-wider text-slate-600"
                            >
                              Or Paste Direct Image URL
                            </label>
                            {newShopImageUrl && (
                              <button
                                type="button"
                                onClick={() => {
                                  setNewShopImageUrl('');
                                  setUploadedShopImageName('');
                                }}
                                className="text-[11px] font-bold text-rose-600 hover:text-rose-700 cursor-pointer"
                              >
                                Clear Photo
                              </button>
                            )}
                          </div>
                          <input
                            id="admin-article-image-url-input"
                            type="text"
                            placeholder="https://example.com/article-photo.jpg"
                            value={
                              newShopImageUrl.startsWith('data:')
                                ? ''
                                : newShopImageUrl
                            }
                            onChange={(e) => {
                              setNewShopImageUrl(e.target.value);
                              setUploadedShopImageName('External Image URL');
                            }}
                            className="w-full px-3.5 py-2.5 rounded-xl bg-white/95 border border-emerald-900/15 focus:border-emerald-600 text-xs text-slate-800 outline-none"
                          />
                        </div>
                      </div>

                      {/* Live Landing Page Article Card Preview */}
                      <div className="rounded-2xl bg-slate-900 text-white p-5 space-y-3.5 border border-slate-800 shadow-sm">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-bold uppercase tracking-wider text-emerald-400">
                            Live Landing Page Article Card
                          </span>
                          <span className="text-slate-300 font-semibold">
                            {newShopCity || 'Lahore'} · {newShopRating || '5.0'}
                          </span>
                        </div>

                        <div className="relative h-32 w-full rounded-xl overflow-hidden bg-slate-800/90 border border-slate-700/80 flex items-center justify-center">
                          {newShopImageUrl ? (
                            <img
                              src={newShopImageUrl}
                              alt="Card Preview"
                              onError={(e) => {
                                const target = e.currentTarget;
                                if (!target.src.endsWith('/placeholder-article.svg')) {
                                  target.src = '/placeholder-article.svg';
                                }
                              }}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="text-center px-4 space-y-1">
                              <ImageIcon className="w-6 h-6 text-slate-500 mx-auto" />
                              <div className="text-[11px] font-semibold text-slate-400">
                                Uploaded Article Photo Preview
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 truncate">
                            {newShopCategory.trim() || 'Custom Article Category (Manual)'}
                          </div>
                          <div className="text-base font-extrabold text-white truncate">
                            {newShopName.trim() || 'Your Article Title Will Appear Here'}
                          </div>
                          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300 max-w-full">
                            <Tag className="w-3 h-3 shrink-0" />
                            <span className="truncate">
                              {newArticleName.trim() || 'Custom Tag / Article Code'}
                            </span>
                          </div>
                        </div>

                        <div className="pt-2.5 border-t border-slate-800 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                          <span className="text-white font-bold shrink-0">
                            {newShopPricePKR.trim() || 'From Rs 8,500'}
                          </span>
                          <span className="text-slate-400 text-right leading-tight">
                            NexGen Worldwide Logistic Services ({newShopPriceUSD.trim() || '~$30 USD'})
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Form Submit Bar */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-5 border-t border-emerald-900/10">
                    <div className="text-xs text-slate-600">
                      Your manually entered{' '}
                      <strong className="text-slate-900">
                        Article Title, Custom Category, Tag, Price &amp; Photo
                      </strong>{' '}
                      sync immediately to the Landing Page.
                    </div>
                    <button
                      type="submit"
                      className="px-5 py-3 rounded-xl liquid-glass-btn-primary text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4 shrink-0" />
                      <span>
                        {editingShopId
                          ? 'Save Article Changes to Landing Page'
                          : 'Add Article to Landing Page'}
                      </span>
                    </button>
                  </div>
                </form>

                {/* Currently Listed Articles Grid */}
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-1">
                    <div>
                      <h3 className="font-display text-lg font-extrabold text-slate-900">
                        Currently Listed Articles ({activeShopArticles.length})
                      </h3>
                      <p className="text-xs font-medium text-slate-600 mt-0.5">
                        Only the articles listed below are shown on the Landing Page. Removing an article deletes it immediately.
                      </p>
                    </div>

                    {activeShopArticles.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearAllShopArticles}
                        className="px-3.5 py-2 rounded-xl liquid-glass-btn-danger text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto shrink-0 whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Remove All Articles</span>
                      </button>
                    )}
                  </div>

                  {activeShopArticles.length === 0 ? (
                    <div className="liquid-glass-panel rounded-3xl p-12 text-center space-y-3">
                      <div className="w-12 h-12 rounded-2xl liquid-glass-orb text-slate-500 flex items-center justify-center mx-auto">
                        <Tag className="w-5 h-5" />
                      </div>
                      <h4 className="font-display text-base font-extrabold text-slate-900">
                        0 Articles Currently Listed on Landing Page
                      </h4>
                      <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                        All articles have been removed. Use the form above to add any new article manually and it will appear on the Landing Page right away.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      {activeShopArticles.map((article) => (
                        <div
                          key={article.id}
                          data-testid={`article-${article.id}`}
                          className="liquid-glass-card rounded-3xl p-5 flex flex-col justify-between gap-4"
                        >
                          <div className="flex items-start gap-3.5">
                            <img
                              src={article.imageUrl || '/placeholder-article.svg'}
                              alt={article.shopName}
                              onError={(e) => {
                                const target = e.currentTarget;
                                if (!target.src.endsWith('/placeholder-article.svg')) {
                                  target.src = '/placeholder-article.svg';
                                }
                              }}
                              className="w-24 h-24 rounded-xl object-cover shrink-0 border border-white/90 bg-slate-100 shadow-xs"
                            />
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="font-bold uppercase tracking-wider text-emerald-700 truncate">
                                  {article.category || 'Featured Article'}
                                </span>
                                <span className="font-semibold text-slate-500 shrink-0 tabular-nums">
                                  {article.city || 'Lahore'} · {article.rating || '5.0'}
                                </span>
                              </div>

                              <h4 className="font-display text-base font-extrabold text-slate-900 truncate">
                                {article.shopName}
                              </h4>

                              {article.articleName && (
                                <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 max-w-full">
                                  <Tag className="w-3 h-3 text-emerald-600 shrink-0" />
                                  <span className="truncate">
                                    {article.articleName}
                                  </span>
                                </div>
                              )}

                              <p className="text-xs text-slate-600 line-clamp-2">
                                {article.description}
                              </p>
                            </div>
                          </div>

                          <div className="pt-3 border-t border-emerald-900/10 flex items-center justify-between gap-3">
                            <div className="font-mono text-xs font-extrabold text-slate-900 tabular-nums">
                              {article.pricePKR}{' '}
                              <span className="text-slate-500 font-normal">
                                ({article.priceUSD})
                              </span>
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleStartEditShopArticle(article)}
                                className="px-3.5 py-1.5 rounded-xl liquid-glass-btn-secondary text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                              >
                                <span>Edit Article</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleDeleteShopArticle(article)}
                                className="px-3.5 py-1.5 rounded-xl liquid-glass-btn-danger text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                              >
                                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Remove</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </motion.section>
            )}
          </div>
        </div>
      </main>

      {/* ================================================================= */}
      {/* MODAL 1: ALIGNED CUSTOMER REQUEST FORM SHEET OR PAYMENT SS DETAIL */}
      {/* ================================================================= */}
      <AnimatePresence>
        {inspectedOrder && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
            onClick={() => setInspectedOrder(null)}
          >
            <motion.div
              initial={{ scale: 0.97, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.97, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-7xl max-h-[94vh] flex flex-col rounded-3xl liquid-glass-panel overflow-hidden shadow-2xl"
            >
              {/* Fixed Top Executive Bar */}
              <div className="px-6 py-4 bg-white/85 border-b border-emerald-900/10 flex items-center justify-between gap-4 shrink-0">
                <div className="flex items-center gap-3.5 min-w-0">
                  <span
                    title={orderCustomerName(inspectedOrder.order)}
                    className="px-3 py-1.5 rounded-2xl liquid-glass-well border border-emerald-900/12 text-emerald-900 text-xs font-extrabold tracking-tight shrink-0 max-w-[45%] truncate"
                  >
                    {orderCustomerName(inspectedOrder.order)}
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-display text-base sm:text-lg font-extrabold text-slate-900 whitespace-normal break-words leading-snug">
                      {inspectedOrder.mode === 'history-detail'
                        ? 'Order History Details'
                        : inspectedOrder.mode === 'payment-detail'
                        ? 'Escrow Deposit Receipt (SS) & Ledger Verification'
                        : 'Customer Sourcing Request — Form & Address Sheet'}
                    </h3>
                    <div className="text-xs font-medium text-slate-500 whitespace-normal break-words">
                      Submitted {inspectedOrder.order.createdAt} · Lahore Sourcing Hub
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  {renderCompactStatusBadge(inspectedOrder.order)}
                  <button
                    type="button"
                    onClick={() => setInspectedOrder(null)}
                    aria-label="Close modal"
                    className="w-9 h-9 rounded-xl liquid-glass-btn-secondary flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Scrollable Body */}
              <div className="p-5 sm:p-6 overflow-y-auto flex-1 space-y-5 bg-emerald-50/25">
                {(() => {
                  const delivery = getStructuredDelivery(inspectedOrder.order);
                  const {
                    hasFinalizedPrice,
                    prodUSD,
                    riderFeeUSD,
                    grandTotalUSD,
                    grandTotalPKR,
                  } = getOrderAmounts(inspectedOrder.order);
                  const productList = getSourceRequestItems(inspectedOrder.order);

                  const isMultiItemTier = productList.length > 1;
                  const configuredTierFeeUSD = isMultiItemTier
                    ? riderFeeConfig.extraFullDayFeeUSD
                    : riderFeeConfig.regularPerOrderFeeUSD;
                  const displayRiderFeeUSD =
                    riderFeeUSD > 0 ? riderFeeUSD : configuredTierFeeUSD;

                  return (
                    <>
                      {/* 4-Column Executive Order Summary Strip */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
                        <div className="rounded-3xl liquid-glass-card px-4 py-3.5">
                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                            Customer &amp; Country
                          </div>
                          <div className="text-sm font-extrabold text-slate-900 break-words mt-1">
                            {delivery.fullName}
                          </div>
                          <div className="text-xs font-semibold text-emerald-700 break-words mt-0.5">
                            {delivery.country}
                          </div>
                        </div>

                        <div className="rounded-3xl liquid-glass-card px-4 py-3.5">
                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                            Sourcing Hub &amp; Volume
                          </div>
                          <div className="text-sm font-extrabold text-slate-900 mt-1 tabular-nums">
                            {productList.length}{' '}
                            {productList.length === 1 ? 'Product' : 'Products'}
                          </div>
                          <div className="text-xs font-semibold text-slate-500 break-words leading-relaxed mt-0.5 tabular-nums">
                            Total Qty: {inspectedOrder.order.quantity} · Lahore Hub
                          </div>
                        </div>

                        <div className="rounded-3xl liquid-glass-card px-4 py-3.5">
                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                            Auto Rider Service Tier
                          </div>
                          <div className="font-mono text-sm font-extrabold text-slate-900 mt-1 tabular-nums">
                            ${displayRiderFeeUSD.toFixed(2)} USD
                          </div>
                          <div className="text-xs font-semibold text-emerald-700 truncate mt-0.5">
                            {isMultiItemTier
                              ? 'Extra Tier (2+ Items)'
                              : 'Regular Tier (1 Item)'}
                          </div>
                        </div>

                        <div className="rounded-3xl liquid-glass-card px-4 py-3.5">
                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                            Rider Product Quote
                          </div>
                          <div className="font-mono text-sm font-extrabold text-slate-900 mt-1 tabular-nums">
                            {hasFinalizedPrice
                              ? `$${prodUSD.toFixed(2)} USD`
                              : 'Pending Quote'}
                          </div>
                          <div className="text-xs font-semibold text-slate-500 break-words leading-relaxed mt-0.5 tabular-nums">
                            {hasFinalizedPrice
                              ? `Total: $${grandTotalUSD.toFixed(2)} (PKR ${grandTotalPKR.toLocaleString()})`
                              : 'Rider will quote on portal'}
                          </div>
                        </div>
                      </div>

                      {/* Balanced 2-Column Side-by-Side Layout (md:grid-cols-12) */}
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch">
                        {/* LEFT COLUMN (7 COLS): REQUESTED PRODUCT SPECIFICATION SHEET */}
                        <div className="md:col-span-7 rounded-3xl liquid-glass-card overflow-hidden flex flex-col justify-between">
                          <div>
                            {/* Section Header Bar */}
                            <div className="px-5 py-3.5 bg-white/60 border-b border-emerald-900/10 flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2.5">
                                <div className="w-7 h-7 rounded-lg liquid-glass-orb text-emerald-700 flex items-center justify-center shrink-0">
                                  <ShoppingBag className="w-3.5 h-3.5" />
                                </div>
                                <span className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                                  1. Requested Product Specifications
                                </span>
                              </div>
                              <span className="px-2.5 py-1 rounded-lg bg-emerald-50/90 border border-emerald-200/80 text-[11px] font-extrabold text-emerald-800">
                                {productList.length}{' '}
                                {productList.length === 1 ? 'Item' : 'Items'} · Lahore
                              </span>
                            </div>

                            {/* Product Items List */}
                            <div className="p-5 space-y-5 divide-y divide-emerald-900/10">
                              {productList.map((item, i) => (
                                <div
                                  key={item.id || i}
                                  className={i > 0 ? 'pt-5 space-y-3.5' : 'space-y-3.5'}
                                >
                                  {/* Item Title Row */}
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2.5">
                                      <span className="px-2.5 py-1 rounded-lg bg-emerald-600/12 border border-emerald-500/25 text-emerald-800 font-mono text-xs font-extrabold">
                                        Item #{i + 1}
                                      </span>
                                      <span className="font-display text-base font-extrabold text-slate-900 break-words">
                                        {item.title || 'Custom Product'}
                                      </span>
                                    </div>
                                    <span className="px-2.5 py-1 rounded-lg bg-white/75 border border-emerald-900/12 font-mono text-[11px] font-bold text-slate-700 tabular-nums">
                                      {hasFinalizedPrice
                                        ? `Finalized: $${prodUSD.toFixed(2)} USD`
                                        : 'Awaiting Rider Final Price'}
                                    </span>
                                  </div>

                                  {item.priceKnown && typeof item.estimatedPriceUSD === 'number' && (
                                    <div className="text-sm font-bold text-emerald-800 break-words tabular-nums">
                                      Buyer&apos;s estimated product price: ${formatSourceRequestPrice(item.estimatedPriceUSD)} USD
                                    </div>
                                  )}

                                  {/* Crisp 2x2 Aligned Specification Grid (Zero Truncation) */}
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    <div className="px-3.5 py-2.5 rounded-2xl liquid-glass-well">
                                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                        Product Type
                                      </div>
                                      <div className="text-sm font-extrabold text-emerald-900 mt-0.5 break-words leading-relaxed">
                                        {item.productType || 'Custom'}
                                      </div>
                                    </div>

                                    <div className="px-3.5 py-2.5 rounded-2xl liquid-glass-well">
                                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                        Product Name
                                      </div>
                                      <div className="text-sm font-extrabold text-slate-900 mt-0.5 break-words leading-relaxed">
                                        {item.title}
                                      </div>
                                    </div>

                                    <div className="px-3.5 py-2.5 rounded-2xl liquid-glass-well">
                                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                        Sourcing City
                                      </div>
                                      <div className="text-sm font-extrabold text-emerald-800 mt-0.5 flex items-center gap-1 break-words">
                                        <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                        <span>Lahore Only</span>
                                      </div>
                                    </div>

                                    <div className="px-3.5 py-2.5 rounded-2xl liquid-glass-well">
                                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                        Quantity
                                      </div>
                                      <div className="font-mono text-sm font-extrabold text-slate-900 mt-0.5 break-words tabular-nums">
                                        {item.quantity}{' '}
                                        {item.quantity === 1 ? 'Unit' : 'Units'}
                                      </div>
                                    </div>
                                  </div>

                                  {/* Proper Product Detail & Specifications */}
                                  <div className="px-4 py-3 rounded-2xl liquid-glass-well space-y-1">
                                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                      Product Details &amp; Custom Specifications
                                    </div>
                                    <p className="text-sm font-semibold text-slate-800 leading-7 break-words whitespace-pre-wrap">
                                      {item.details || 'Standard market sourcing specification.'}
                                    </p>
                                  </div>

                                  {(() => {
                                    const safeUrl = sanitizeSafeHttpUrl(item.productUrl);
                                    if (!safeUrl) return null;
                                    return (
                                      <div className="px-4 py-3 rounded-2xl liquid-glass-well flex flex-wrap items-center justify-between gap-3">
                                        <div className="min-w-0">
                                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 inline-flex items-center gap-1">
                                            <Link2 className="w-3 h-3 text-emerald-600" />
                                            <span>Source Product URL Link</span>
                                          </div>
                                          <div className="text-xs font-semibold text-emerald-800 truncate max-w-md mt-0.5">
                                            {safeUrl}
                                          </div>
                                        </div>
                                        <a
                                          href={safeUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors"
                                        >
                                          <ExternalLink className="w-3.5 h-3.5" />
                                          <span>Open Link</span>
                                        </a>
                                      </div>
                                    );
                                  })()}

                                  {/* Attached Source Product Image */}
                                  {item.sourceImage ? (
                                    <div
                                      onClick={() =>
                                        setPreviewImageModal({
                                          title: `Product #${i + 1}: ${item.title} (${item.productType})`,
                                          subtitle: `Customer: ${orderCustomerName(inspectedOrder.order)}`,
                                          fileName: item.sourceImage!.name,
                                          dataUrl: item.sourceImage!.dataUrl,
                                        })
                                      }
                                      className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl liquid-glass-subcard hover:bg-white/95 cursor-pointer transition-all group"
                                    >
                                      <div className="flex items-center gap-3 min-w-0">
                                        {item.sourceImage.dataUrl ? (
                                          <img
                                            src={item.sourceImage.dataUrl}
                                            alt={item.sourceImage.name}
                                            className="w-12 h-12 rounded-xl object-cover border border-emerald-900/15 shrink-0"
                                          />
                                        ) : (
                                          <div className="w-12 h-12 rounded-xl liquid-glass-orb flex items-center justify-center text-emerald-700 shrink-0">
                                            <ImageIcon className="w-5 h-5" />
                                          </div>
                                        )}
                                        <div className="min-w-0">
                                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800">
                                            Attached Product Reference Photo
                                          </div>
                                          <div className="text-xs sm:text-sm font-extrabold text-slate-900 break-all">
                                            {item.sourceImage.name}
                                          </div>
                                        </div>
                                      </div>

                                      <button
                                        type="button"
                                        className="px-3.5 py-2 rounded-xl liquid-glass-btn-primary text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
                                      >
                                        <Eye className="w-3.5 h-3.5" />
                                        <span>View Photo</span>
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="px-4 py-2.5 rounded-2xl liquid-glass-well text-xs font-medium text-slate-500 flex items-center justify-between">
                                      <span>Reference Product Photo</span>
                                      <span className="font-semibold text-slate-400">
                                        No Photo Attached
                                      </span>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>

                          {/* Rider Visibility Footer inside Left Card */}
                          <div className="px-5 py-3 bg-emerald-50/50 border-t border-emerald-900/10 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-emerald-900">
                            <span className="font-bold">
                              Shared with Lahore Riders:
                            </span>
                            <span className="font-semibold text-emerald-700">
                              Product Type, Specification, Price Estimate &amp; Reference Photo Only
                            </span>
                          </div>
                        </div>

                        {/* RIGHT COLUMN (5 COLS): INTERNATIONAL DELIVERY ADDRESS & RECIPIENT SHEET */}
                        <div className="md:col-span-5 rounded-3xl liquid-glass-card overflow-hidden flex flex-col justify-between">
                          <div>
                            {/* Section Header Bar */}
                            <div className="px-5 py-3.5 bg-white/60 border-b border-emerald-900/10 flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2.5">
                                <div className="w-7 h-7 rounded-lg liquid-glass-orb text-emerald-700 flex items-center justify-center shrink-0">
                                  <MapPin className="w-3.5 h-3.5" />
                                </div>
                                <span className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                                  2. Delivery Address Sheet
                                </span>
                              </div>
                              <span className="px-2.5 py-1 rounded-lg bg-emerald-50/90 border border-emerald-200/80 text-[11px] font-extrabold text-emerald-800">
                                {delivery.country}
                              </span>
                            </div>

                            {/* Structured Address Grid */}
                            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="px-3.5 py-2.5 rounded-2xl liquid-glass-well">
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                  Recipient Full Name
                                </div>
                                <div className="text-sm font-extrabold text-slate-900 mt-0.5 break-words leading-relaxed">
                                  {delivery.fullName}
                                </div>
                              </div>

                              <div className="px-3.5 py-2.5 rounded-2xl liquid-glass-well">
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                  WhatsApp / Phone
                                </div>
                                <div className="font-mono text-sm font-extrabold text-emerald-800 mt-0.5 break-words leading-relaxed tabular-nums">
                                  {delivery.phone}
                                </div>
                              </div>

                              <div className="sm:col-span-2 px-3.5 py-2.5 rounded-2xl liquid-glass-well">
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                  Street Address &amp; House No.
                                </div>
                                <div className="text-sm font-bold text-slate-900 mt-0.5 break-words whitespace-pre-wrap leading-relaxed">
                                  {delivery.streetAddress}
                                </div>
                              </div>

                              <div className="px-3.5 py-2.5 rounded-2xl liquid-glass-well">
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                  Apt / Suite / Unit
                                </div>
                                <div className="text-sm font-bold text-slate-900 mt-0.5 break-words leading-relaxed">
                                  {delivery.aptSuite || '—'}
                                </div>
                              </div>

                              <div className="px-3.5 py-2.5 rounded-2xl liquid-glass-well">
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                  City &amp; State
                                </div>
                                <div className="text-sm font-bold text-slate-900 mt-0.5 break-words leading-relaxed">
                                  {delivery.city}
                                  {delivery.stateProvince
                                    ? `, ${delivery.stateProvince}`
                                    : ''}
                                </div>
                              </div>

                              <div className="px-3.5 py-2.5 rounded-2xl liquid-glass-well">
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                  Postal / ZIP Code
                                </div>
                                <div className="font-mono text-sm font-extrabold text-slate-900 mt-0.5 break-words tabular-nums">
                                  {delivery.postalCode}
                                </div>
                              </div>

                              <div className="px-3.5 py-2.5 rounded-2xl liquid-glass-well">
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                  Destination Country
                                </div>
                                <div className="text-sm font-extrabold text-emerald-800 mt-0.5 break-words leading-relaxed">
                                  {delivery.country}
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* Privacy Notice Footer inside Right Card */}
                          <div className="px-5 py-3 bg-white/55 border-t border-emerald-900/10 flex items-center justify-between text-[11px] text-slate-600">
                            <span className="font-bold text-slate-800">
                              Admin &amp; Cargo Dispatch Only
                            </span>
                            <span>Address hidden from Riders</span>
                          </div>
                        </div>
                      </div>
                    </>
                  );
                })()}

                {/* SECTION C: FINANCIAL SPLIT & ESCROW RECEIPT (SHOWN WHEN PRICED OR IN PAYMENT MODE) */}
                {(() => {
                  const {
                    hasFinalizedPrice,
                    prodUSD,
                    riderFeeUSD,
                    riderTotalUSD,
                    riderTotalPKR,
                    pakwayFee5USD,
                    pakwayFee5PKR,
                    grandTotalUSD,
                    grandTotalPKR,
                  } = getOrderAmounts(inspectedOrder.order);
                  const ss =
                    inspectedOrder.order.paymentScreenshot ||
                    inspectedOrder.order.depositSlip;

                  if (!hasFinalizedPrice && (inspectedOrder.mode === 'request-detail' || inspectedOrder.mode === 'history-detail')) {
                    return null;
                  }

                  return (
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
                      <div className="md:col-span-7 rounded-3xl liquid-glass-card p-5 space-y-2.5 text-xs">
                        <div className="font-extrabold uppercase tracking-wider text-slate-800 border-b border-emerald-900/10 pb-2.5">
                          3. Financial Split (Rider Ledger vs PakWay 5% Ledger)
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-600">
                            1. Market Product Amount:
                          </span>
                          <span className="font-mono font-bold text-slate-900 tabular-nums">
                            ${prodUSD.toFixed(2)} USD
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-600">
                            2. Fixed Rider Service Fee:
                          </span>
                          <span className="font-mono font-bold text-slate-900 tabular-nums">
                            +${riderFeeUSD.toFixed(2)} USD
                          </span>
                        </div>
                        <div className="flex justify-between pt-2 border-t border-emerald-900/10 font-bold text-slate-900">
                          <span>Rider payable amount:</span>
                          <span className="font-mono tabular-nums">
                            ${riderTotalUSD.toFixed(2)} (PKR{' '}
                            {riderTotalPKR.toLocaleString()})
                          </span>
                        </div>
                        <div className="flex justify-between font-bold text-emerald-700">
                          <span>3. PakWay 5% Service Fee Ledger:</span>
                          <span className="font-mono tabular-nums">
                            +${pakwayFee5USD.toFixed(2)} (PKR{' '}
                            {pakwayFee5PKR.toLocaleString()})
                          </span>
                        </div>
                        <div className="flex justify-between pt-2.5 border-t border-emerald-900/12 text-sm font-extrabold text-slate-900">
                          <span>Grand Total Escrow:</span>
                          <span className="font-mono text-emerald-800 tabular-nums">
                            ${grandTotalUSD.toFixed(2)} (PKR{' '}
                            {grandTotalPKR.toLocaleString()})
                          </span>
                        </div>
                      </div>

                      <div className="md:col-span-5 rounded-3xl liquid-glass-card p-5 space-y-3 font-mono text-xs flex flex-col justify-between">
                        <div className="space-y-3">
                          <div className="flex items-center justify-between border-b border-emerald-900/10 pb-2.5">
                            <span className="font-sans text-emerald-800 font-extrabold uppercase tracking-wider text-[11px]">
                              {inspectedOrder.order.paymentMethod === 'stripe' ||
                              inspectedOrder.order.stripePaymentIntentId
                                ? 'Stripe Card Escrow Receipt'
                                : 'Bank Transfer Escrow Receipt'}
                            </span>
                            <span className={`font-sans px-2.5 py-0.5 rounded-lg border text-[10px] font-bold ${
                              ss
                                ? 'bg-emerald-50/90 text-emerald-800 border-emerald-200/80'
                                : 'bg-amber-50/90 text-amber-800 border-amber-200/80'
                            }`}>
                              {ss ? 'Receipt Attached' : 'Awaiting Receipt'}
                            </span>
                          </div>
                          <div className="rounded-2xl liquid-glass-well p-3 space-y-2">
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-500">File:</span>
                              <span className="text-slate-900 font-bold truncate max-w-[190px]">
                                {ss?.name || 'No screenshot uploaded yet'}
                              </span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-500">
                                {inspectedOrder.order.stripePaymentIntentId ? 'Stripe Intent:' : 'Bank Ref:'}
                              </span>
                              <span className="text-emerald-800 font-bold truncate max-w-[200px]">
                                {inspectedOrder.order.stripePaymentIntentId
                                  ? `${inspectedOrder.order.stripePaymentIntentId} (${inspectedOrder.order.stripeCardBrand || 'CARD'} •••• ${inspectedOrder.order.stripeCardLast4 || '****'})`
                                  : inspectedOrder.order.bankRefNumber || 'Pending Deposit'}
                              </span>
                            </div>
                          </div>
                        </div>
                        {ss && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewImageModal({
                                title: 'Payment Deposit Screenshot',
                                subtitle: `Customer: ${orderCustomerName(inspectedOrder.order)}`,
                                fileName: ss.name,
                                dataUrl: ss.dataUrl,
                              })
                            }
                            className="w-full py-2.5 rounded-xl liquid-glass-btn-primary font-sans text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Open Payment Screenshot</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Fixed Footer */}
              <div className="px-6 py-4 bg-white/85 border-t border-emerald-900/10 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setInspectedOrder(null)}
                  className="px-4 py-2.5 rounded-xl liquid-glass-btn-secondary text-xs font-extrabold cursor-pointer whitespace-nowrap"
                >
                  Close Window
                </button>
                {inspectedOrder.mode !== 'history-detail' && ['Vendor Receipt Uploaded', 'Vendor Details Sent to Admin'].includes(inspectedOrder.order.status) ? (
                  <span className="rounded-xl bg-emerald-50/90 border border-emerald-200/80 px-4 py-2.5 text-xs font-semibold text-emerald-800">
                    Rider sent the vendor receipt. No Admin verification is required.
                  </span>
                ) : inspectedOrder.mode !== 'history-detail' && <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={Boolean(inspectedOrder.mode === 'payment-detail' || inspectedOrder.order.paymentScreenshot || inspectedOrder.order.depositSlip) && !canReview(inspectedOrder.order, false)}
                    onClick={() => {
                      if (
                        inspectedOrder.mode === 'payment-detail' ||
                        (inspectedOrder.order.paymentScreenshot || inspectedOrder.order.depositSlip)
                      ) {
                        handlePaymentReview(inspectedOrder.order, false);
                      } else {
                        handleRejectCustomerRequest(inspectedOrder.order);
                      }
                    }}
                    className="px-4 py-2.5 rounded-xl liquid-glass-btn-danger disabled:opacity-50 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <XCircle className="w-4 h-4" />
                    <span>Reject Request</span>
                  </button>

                  {inspectedOrder.order.status === 'Submitted to PakWay House' ? (
                    <button
                      type="button"
                      onClick={() =>
                        handleAdminAdvanceTrackingStatus(
                          inspectedOrder.order,
                          'Purchased & In Transit via GENX'
                        )
                      }
                      className="px-5 py-2.5 rounded-xl liquid-glass-btn-primary text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Mark In Transit (GENX)</span>
                    </button>
                  ) : inspectedOrder.order.status ===
                    'Purchased & In Transit via GENX' ? (
                    <button
                      type="button"
                      onClick={() =>
                        handleAdminAdvanceTrackingStatus(
                          inspectedOrder.order,
                          'Delivered'
                        )
                      }
                      className="px-5 py-2.5 rounded-xl liquid-glass-btn-primary text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Mark Delivered ✓</span>
                    </button>
                  ) : inspectedOrder.order.status === 'Delivered' ? (
                    <span className="px-4 py-2.5 rounded-xl bg-emerald-50/90 border border-emerald-200/80 text-emerald-800 text-xs font-extrabold inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Order Completed ✓</span>
                    </span>
                  ) : inspectedOrder.order.status === 'Approved - Live in Rider Marketplace' ? (
                    <span className="px-4 py-2.5 rounded-xl bg-emerald-50/90 border border-emerald-200/80 text-emerald-800 text-xs font-extrabold inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Live for Verified Riders</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={approvingOrderId === inspectedOrder.order.id || (Boolean(inspectedOrder.mode === 'payment-detail' || inspectedOrder.order.paymentScreenshot || inspectedOrder.order.depositSlip) && !canReview(inspectedOrder.order, true))}
                      onClick={() => {
                        if (
                          inspectedOrder.mode === 'payment-detail' ||
                          (inspectedOrder.order.paymentScreenshot || inspectedOrder.order.depositSlip)
                        ) {
                          handlePaymentReview(inspectedOrder.order, true);
                        } else {
                          handleVerifyCustomerRequest(inspectedOrder.order);
                        }
                      }}
                      className="px-5 py-2.5 rounded-xl liquid-glass-btn-primary disabled:opacity-50 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {inspectedOrder.mode === 'payment-detail' ||
                        (inspectedOrder.order.paymentScreenshot || inspectedOrder.order.depositSlip)
                          ? 'Verify Payment'
                          : approvingOrderId === inspectedOrder.order.id ? 'Approving…' : 'Verify & Approve'}
                      </span>
                    </button>
                  )}
                </div>}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* MODAL 2: FULL RIDER KYC DOCUMENT IMAGE & IDENTITY VIEWER MODAL */}
      {/* ================================================================= */}
      <AnimatePresence>
        {inspectedRiderKyc && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setInspectedRiderKyc(null)}
          >
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-3xl liquid-glass-panel shadow-2xl overflow-hidden"
            >
              <div className="px-6 py-4 bg-white/85 border-b border-emerald-900/10 flex items-center justify-between gap-4 shrink-0">
                <div className="min-w-0">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
                    Pakistan Rider KYC Document Inspector
                  </span>
                  <h3 className="font-display text-lg font-extrabold text-slate-900 truncate">
                    {inspectedRiderKyc.rider.fullName} — CNIC:{' '}
                    <span className="font-mono tabular-nums">{inspectedRiderKyc.rider.cnicNumber}</span>
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectedRiderKyc(null)}
                  className="w-9 h-9 rounded-xl liquid-glass-btn-secondary flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 overflow-y-auto flex-1 space-y-5 bg-emerald-50/25">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {inspectedRiderKyc.rider.documents.map((doc) => {
                    const isSelected = doc.id === inspectedRiderKyc.activeDocId;
                    return (
                      <button
                        key={doc.id}
                        type="button"
                        onClick={() =>
                          setInspectedRiderKyc({
                            ...inspectedRiderKyc,
                            activeDocId: doc.id,
                          })
                        }
                        className={`p-3 rounded-xl text-left transition-all cursor-pointer ${
                          isSelected
                            ? 'liquid-glass-emerald text-white shadow-sm'
                            : 'liquid-glass-subcard text-slate-900 hover:bg-white'
                        }`}
                      >
                        <div className="text-xs font-extrabold truncate">
                          {doc.shortLabel}
                        </div>
                        <div
                          className={`font-mono text-[10px] truncate mt-0.5 tabular-nums ${
                            isSelected ? 'text-emerald-100' : 'text-slate-600'
                          }`}
                        >
                          {doc.docNumber}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {(() => {
                  const activeDoc =
                    inspectedRiderKyc.rider.documents.find(
                      (d) => d.id === inspectedRiderKyc.activeDocId
                    ) || inspectedRiderKyc.rider.documents[0];

                  return (
                    <div className="rounded-3xl liquid-glass-card p-6 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-900/10 pb-3.5">
                        <div>
                          <div className="text-[10px] font-mono uppercase tracking-widest text-emerald-700 font-bold">
                            {activeDoc.authority}
                          </div>
                          <h4 className="font-display text-lg font-extrabold text-slate-900">
                            {activeDoc.label}
                          </h4>
                        </div>
                        <span className="px-3 py-1 rounded-lg bg-emerald-50/90 border border-emerald-200/80 font-mono text-xs font-bold text-emerald-800 tabular-nums">
                          {activeDoc.docNumber}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                        <div className="rounded-2xl liquid-glass-well p-3">
                          <div className="text-slate-500 text-[10px] font-extrabold uppercase tracking-wider">
                            Full Name
                          </div>
                          <div className="font-extrabold text-slate-900 mt-0.5">
                            {inspectedRiderKyc.rider.fullName}
                          </div>
                        </div>
                        <div className="rounded-2xl liquid-glass-well p-3">
                          <div className="text-slate-500 text-[10px] font-extrabold uppercase tracking-wider">
                            Father Name
                          </div>
                          <div className="font-extrabold text-slate-900 mt-0.5">
                            {inspectedRiderKyc.rider.fatherName}
                          </div>
                        </div>
                        <div className="rounded-2xl liquid-glass-well p-3">
                          <div className="text-slate-500 text-[10px] font-extrabold uppercase tracking-wider">
                            Validity
                          </div>
                          <div className="font-mono font-bold text-emerald-800 mt-0.5 tabular-nums">
                            {activeDoc.issueDate} → {activeDoc.expiryDate}
                          </div>
                        </div>
                      </div>

                      <div className="p-3.5 rounded-2xl liquid-glass-well text-xs text-slate-700 flex items-center justify-between gap-4">
                        <span className="font-medium">{activeDoc.notes}</span>
                        <QrCode className="w-8 h-8 text-emerald-700 shrink-0" />
                      </div>
                    </div>
                  );
                })()}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs liquid-glass-well p-4 rounded-2xl text-slate-700">
                  <div>
                    <strong className="text-slate-900">Home Address:</strong>{' '}
                    {inspectedRiderKyc.rider.homeAddress}
                  </div>
                  <div>
                    <strong className="text-slate-900">Assigned Hub:</strong>{' '}
                    {inspectedRiderKyc.rider.cityHub}
                  </div>
                  <div>
                    <strong className="text-slate-900">Phone &amp; Email:</strong>{' '}
                    {inspectedRiderKyc.rider.phone} ·{' '}
                    {inspectedRiderKyc.rider.email}
                  </div>
                  <div>
                    <strong className="text-slate-900">Vehicle &amp; Plate:</strong>{' '}
                    {inspectedRiderKyc.rider.vehicleModel} (
                    {inspectedRiderKyc.rider.registrationPlate})
                  </div>
                </div>
              </div>

              <div className="px-6 py-4 bg-white/85 border-t border-emerald-900/10 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setInspectedRiderKyc(null)}
                  className="px-4 py-2 rounded-xl liquid-glass-btn-secondary text-xs font-extrabold cursor-pointer whitespace-nowrap"
                >
                  Close Viewer
                </button>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      handleRiderKycDecision(
                        inspectedRiderKyc.rider.id,
                        'rejected'
                      )
                    }
                    className="px-4 py-2.5 rounded-xl liquid-glass-btn-danger text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <XCircle className="w-4 h-4" />
                    <span>Reject Rider KYC</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleRiderKycDecision(
                        inspectedRiderKyc.rider.id,
                        'verified'
                      )
                    }
                    className="px-5 py-2.5 rounded-xl liquid-glass-btn-primary text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Verify &amp; Approve Rider KYC</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* MODAL 3: FULL-SCREEN CLICK-TO-OPEN IMAGE LIGHTBOX MODAL */}
      {/* ================================================================= */}
      <AnimatePresence>
        {previewImageModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setPreviewImageModal(null)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-3xl rounded-3xl liquid-glass-panel shadow-2xl overflow-hidden"
            >
              <div className="px-6 py-4 bg-white/85 border-b border-emerald-900/10 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
                    {previewImageModal.subtitle || 'Attached Image Viewer'}
                  </div>
                  <div className="font-display text-base font-extrabold text-slate-900 truncate">
                    {previewImageModal.title} — {previewImageModal.fileName}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewImageModal(null)}
                  className="w-9 h-9 rounded-xl liquid-glass-btn-secondary flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-6 bg-emerald-50/35 flex items-center justify-center max-h-[75vh] overflow-auto">
                {previewImageModal.dataUrl ? (
                  previewImageModal.dataUrl.startsWith('data:application/pdf') ? (
                    <iframe
                      src={previewImageModal.dataUrl}
                      title={previewImageModal.fileName}
                      className="w-full h-[68vh] rounded-2xl bg-white border border-emerald-900/12 shadow-md"
                    />
                  ) : (
                    <img
                      src={previewImageModal.dataUrl}
                      alt={previewImageModal.fileName}
                      className="max-w-full max-h-[68vh] rounded-2xl object-contain border border-emerald-900/12 bg-white shadow-lg"
                    />
                  )
                ) : (
                  <div className="py-16 text-center text-slate-600 space-y-2">
                    <ImageIcon className="w-12 h-12 text-emerald-600 mx-auto" />
                    <div className="text-sm font-bold text-slate-800">
                      {previewImageModal.fileName}
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* MODAL 4: FULL USER ACCOUNT & VERIFICATION DETAIL MODAL */}
      {/* ================================================================= */}
      <AnimatePresence>
        {inspectedUser && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setInspectedUser(null)}
          >
            <motion.div
              initial={{ scale: 0.96, opacity: 0, y: 12 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.96, opacity: 0, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-3xl max-h-[90vh] rounded-3xl liquid-glass-panel shadow-2xl overflow-hidden flex flex-col"
            >
              {/* Modal Header */}
              <div className="px-6 py-5 bg-white/85 border-b border-emerald-900/10 flex items-start justify-between gap-4 shrink-0">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-lg bg-emerald-50/90 border border-emerald-200/80 text-[11px] font-extrabold uppercase tracking-wider text-emerald-800">
                      {inspectedUser.role} Account
                    </span>
                    <span className="px-2.5 py-0.5 rounded-lg bg-white/80 border border-emerald-900/12 text-[11px] font-bold text-slate-700">
                      {inspectedUser.role === 'buyer'
                        ? inspectedUser.isBlocked ? 'Blocked · buyer access disabled' : 'Active · No Admin approval required'
                        : inspectedUser.verificationStatus}
                    </span>
                    <span className={`text-[11px] font-bold ${
                      inspectedUser.sessionStatus === 'online' ? 'text-emerald-700' : 'text-slate-500'
                    }`}>
                      {inspectedUser.sessionStatus === 'online' ? '● Online' : '○ Offline'}
                    </span>
                  </div>
                  <h3 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900 truncate">
                    {inspectedUser.fullName || inspectedUser.email || 'Registered User'}
                  </h3>
                  <div className="font-mono text-[11px] text-slate-500 truncate">
                    UID: {inspectedUser.uid} · Email: {inspectedUser.email || '—'}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setInspectedUser(null)}
                  className="w-9 h-9 rounded-xl liquid-glass-btn-secondary flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-6 overflow-y-auto space-y-5 text-xs sm:text-sm bg-emerald-50/25">
                {/* Basic Identity & Contact */}
                <div className="rounded-3xl liquid-glass-card p-5 space-y-3">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800">
                    1. Identity &amp; Contact Information
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-2xl liquid-glass-well p-3">
                      <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                        Full Name
                      </span>
                      <span className="font-bold text-slate-900 mt-0.5 block">
                        {inspectedUser.fullName || 'Not provided yet'}
                      </span>
                    </div>
                    <div className="rounded-2xl liquid-glass-well p-3">
                      <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                        Email Address
                      </span>
                      <span className="font-bold text-slate-900 break-all mt-0.5 block">
                        {inspectedUser.email || 'Not provided yet'}
                      </span>
                    </div>
                    <div className="rounded-2xl liquid-glass-well p-3">
                      <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                        Phone / WhatsApp Number
                      </span>
                      <span className="font-mono font-bold text-slate-900 mt-0.5 block tabular-nums">
                        {inspectedUser.phone || 'Not provided yet'}
                      </span>
                    </div>
                    <div className="rounded-2xl liquid-glass-well p-3">
                      <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                        Profile Status
                      </span>
                      <span className="font-bold text-slate-900 mt-0.5 block">
                        {inspectedUser.profileCompleted ? 'Completed' : 'Incomplete'} ·{' '}
                        {inspectedUser.role === 'buyer' ? 'Active Buyer' : inspectedUser.verificationStatus}
                      </span>
                    </div>
                  </div>
                </div>

                {inspectedUser.role === 'buyer' ? (
                  <>
                    {/* Buyer Delivery Address Breakdown */}
                    <div className="rounded-3xl liquid-glass-card p-5 space-y-3">
                      <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800">
                        2. International Delivery Address
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                        <div className="rounded-2xl liquid-glass-well p-3">
                          <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                            Street Address
                          </span>
                          <span className="font-bold text-slate-900 mt-0.5 block">
                            {inspectedUser.streetAddress || 'Not entered yet'}
                          </span>
                        </div>
                        <div className="rounded-2xl liquid-glass-well p-3">
                          <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                            Apt / Suite / House
                          </span>
                          <span className="font-bold text-slate-900 mt-0.5 block">
                            {inspectedUser.aptSuite || '—'}
                          </span>
                        </div>
                        <div className="rounded-2xl liquid-glass-well p-3">
                          <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                            City
                          </span>
                          <span className="font-bold text-slate-900 mt-0.5 block">
                            {inspectedUser.city || 'Not entered yet'}
                          </span>
                        </div>
                        <div className="rounded-2xl liquid-glass-well p-3">
                          <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                            State / County / Province
                          </span>
                          <span className="font-bold text-slate-900 mt-0.5 block">
                            {inspectedUser.stateProvince || 'Not entered yet'}
                          </span>
                        </div>
                        <div className="rounded-2xl liquid-glass-well p-3">
                          <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                            Postal / ZIP Code
                          </span>
                          <span className="font-mono font-bold text-slate-900 mt-0.5 block tabular-nums">
                            {inspectedUser.postalCode || 'Not entered yet'}
                          </span>
                        </div>
                        <div className="rounded-2xl liquid-glass-well p-3">
                          <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                            Destination Country
                          </span>
                          <span className="font-bold text-slate-900 mt-0.5 block">
                            {inspectedUser.country || 'Not entered yet'}
                          </span>
                        </div>
                      </div>
                      {inspectedUser.shippingAddress && (
                        <div className="pt-2.5 border-t border-emerald-900/10 text-xs">
                          <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                            Full Formatted Shipping Address
                          </span>
                          <span className="font-semibold text-slate-800">
                            {inspectedUser.shippingAddress}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Buyer Identity Document */}
                    <div className="rounded-3xl liquid-glass-card p-5 space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800">
                            3. Uploaded Identity Verification Document
                          </div>
                          <div className="font-mono text-xs font-bold text-slate-700 mt-0.5 truncate">
                            {inspectedUser.idDocumentName || 'No ID document uploaded yet'}
                          </div>
                        </div>
                        {inspectedUser.idDocumentUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewImageModal({
                                title: `ID Document · ${inspectedUser.fullName || 'Buyer'}`,
                                subtitle: inspectedUser.email,
                                fileName: inspectedUser.idDocumentName || 'ID Document',
                                dataUrl: inspectedUser.idDocumentUrl,
                              })
                            }
                            className="px-3.5 py-2 rounded-xl liquid-glass-btn-primary text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Open Full Preview</span>
                          </button>
                        )}
                      </div>

                      {inspectedUser.idDocumentUrl ? (
                        inspectedUser.idDocumentUrl.startsWith('data:application/pdf') ? (
                          <iframe
                            src={inspectedUser.idDocumentUrl}
                            title={inspectedUser.idDocumentName || 'Buyer ID PDF'}
                            className="w-full h-72 rounded-2xl border border-emerald-900/12 bg-white"
                          />
                        ) : (
                          <div className="rounded-2xl liquid-glass-well p-3 flex items-center justify-center">
                            <img
                              src={inspectedUser.idDocumentUrl}
                              alt={inspectedUser.idDocumentName || 'Buyer ID Document'}
                              onClick={() =>
                                setPreviewImageModal({
                                  title: `ID Document · ${inspectedUser.fullName || 'Buyer'}`,
                                  subtitle: inspectedUser.email,
                                  fileName: inspectedUser.idDocumentName || 'ID Document',
                                  dataUrl: inspectedUser.idDocumentUrl,
                                })
                              }
                              className="max-h-72 rounded-xl object-contain cursor-zoom-in border border-emerald-900/10"
                            />
                          </div>
                        )
                      ) : (
                        <div className="p-4 rounded-2xl liquid-glass-well text-xs text-slate-500">
                          User has not uploaded a passport or government ID image yet.
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    {/* Rider KYC & Vehicle Details */}
                    <div className="rounded-3xl liquid-glass-card p-5 space-y-3">
                      <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800">
                        2. Rider Hub, CNIC &amp; Vehicle Details
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                        <div className="rounded-2xl liquid-glass-well p-3">
                          <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                            Assigned City Hub
                          </span>
                          <span className="font-bold text-slate-900 mt-0.5 block">
                            {inspectedUser.city || 'Hub Not Set'}
                          </span>
                        </div>
                        <div className="rounded-2xl liquid-glass-well p-3">
                          <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                            CNIC Number
                          </span>
                          <span className="font-mono font-bold text-slate-900 mt-0.5 block tabular-nums">
                            {inspectedUser.cnicNumber || 'Not entered yet'}
                          </span>
                        </div>
                        <div className="rounded-2xl liquid-glass-well p-3">
                          <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                            Vehicle &amp; Plate
                          </span>
                          <span className="font-bold text-slate-900 mt-0.5 block">
                            {inspectedUser.vehicleModel || inspectedUser.vehicleType || 'Motorcycle'}
                            {inspectedUser.registrationPlate
                              ? ` (${inspectedUser.registrationPlate})`
                              : ''}
                          </span>
                        </div>
                        <div className="sm:col-span-2 lg:col-span-3 rounded-2xl liquid-glass-well p-3">
                          <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                            Home Address
                          </span>
                          <span className="font-bold text-slate-900 mt-0.5 block">
                            {inspectedUser.homeAddress || 'Not entered yet'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-3xl liquid-glass-card p-5 space-y-3">
                      <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800">
                        3. Submitted KYC Document Files
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div className="p-3 rounded-2xl liquid-glass-well">
                          <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                            CNIC Front
                          </span>
                          <span className="font-mono font-bold text-slate-800 break-all mt-0.5 block">
                            {inspectedUser.cnicFrontDataUrl ? <button type="button" className="text-emerald-700 hover:underline cursor-pointer" onClick={() => setPreviewImageModal({ title: 'Rider KYC document', fileName: inspectedUser.cnicFrontName || 'Document', dataUrl: inspectedUser.cnicFrontDataUrl })}>{inspectedUser.cnicFrontName}</button> : inspectedUser.cnicFrontName || 'Not uploaded'}
                          </span>
                        </div>
                        <div className="p-3 rounded-2xl liquid-glass-well">
                          <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                            CNIC Back
                          </span>
                          <span className="font-mono font-bold text-slate-800 break-all mt-0.5 block">
                            {inspectedUser.cnicBackDataUrl ? <button type="button" className="text-emerald-700 hover:underline cursor-pointer" onClick={() => setPreviewImageModal({ title: 'Rider KYC document', fileName: inspectedUser.cnicBackName || 'Document', dataUrl: inspectedUser.cnicBackDataUrl })}>{inspectedUser.cnicBackName}</button> : inspectedUser.cnicBackName || 'Not uploaded'}
                          </span>
                        </div>
                        <div className="p-3 rounded-2xl liquid-glass-well">
                          <span className="text-[10px] font-extrabold uppercase text-slate-500 block">
                            Driving License
                          </span>
                          <span className="font-mono font-bold text-slate-800 break-all mt-0.5 block">
                            {inspectedUser.licenseDataUrl ? <button type="button" className="text-emerald-700 hover:underline cursor-pointer" onClick={() => setPreviewImageModal({ title: 'Rider KYC document', fileName: inspectedUser.licenseName || 'Document', dataUrl: inspectedUser.licenseDataUrl })}>{inspectedUser.licenseName}</button> : inspectedUser.licenseName || 'Not uploaded'}
                          </span>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Modal Footer */}
              {(() => {
                const modalVerified =
                  inspectedUser.verificationStatus === 'Verified Buyer' ||
                  inspectedUser.verificationStatus === 'KYC Verified';
                const modalRejected = (inspectedUser.verificationStatus || '')
                  .toLowerCase()
                  .includes('rejected');
                const modalBusy = updatingUserUid === inspectedUser.uid;
                return (
                  <div className="px-6 py-4 bg-white/85 border-t border-emerald-900/10 flex flex-wrap items-center justify-between gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => setInspectedUser(null)}
                      className="px-4 py-2.5 rounded-xl liquid-glass-btn-secondary text-xs font-extrabold cursor-pointer whitespace-nowrap"
                    >
                      Close Window
                    </button>

                    {inspectedUser.role === 'buyer' && (
                      <button
                        type="button"
                        disabled={modalBusy}
                        onClick={() => void handleToggleBuyerBlocked(inspectedUser)}
                        className={`px-5 py-2.5 rounded-xl disabled:opacity-50 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                          inspectedUser.isBlocked
                            ? 'liquid-glass-btn-primary'
                            : 'liquid-glass-btn-danger'
                        }`}
                      >
                        {inspectedUser.isBlocked ? <UserCheck className="w-4 h-4" /> : <Ban className="w-4 h-4" />}
                        <span>{inspectedUser.isBlocked ? 'Unblock Buyer' : 'Block Buyer'}</span>
                      </button>
                    )}

                    {inspectedUser.role !== 'admin' && (
                      <button
                        type="button"
                        disabled={modalBusy}
                        onClick={() => void handleDeleteManagedUser(inspectedUser)}
                        className="px-4 py-2.5 rounded-xl disabled:opacity-50 liquid-glass-btn-danger text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>Delete User</span>
                      </button>
                    )}

                    {inspectedUser.role === 'rider' && <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={modalBusy || modalRejected}
                        onClick={() => handleManagedUserDecision(inspectedUser, false)}
                        className="px-4 py-2.5 rounded-xl disabled:opacity-50 liquid-glass-btn-danger text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>Reject Account</span>
                      </button>
                      <button
                        type="button"
                        disabled={modalBusy || modalVerified}
                        onClick={() => handleManagedUserDecision(inspectedUser, true)}
                        className="px-5 py-2.5 rounded-xl disabled:opacity-50 liquid-glass-btn-primary text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>
                          {inspectedUser.role === 'rider'
                            ? 'Verify & Approve KYC'
                            : 'Verify & Approve Account'}
                        </span>
                      </button>
                    </div>}
                  </div>
                );
              })()}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* MODAL 5: IN-APP ADMIN CONFIRMATION DIALOG                         */}
      {/* ================================================================= */}
      <AnimatePresence>
        {pendingConfirmation && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => closeConfirmationModal(false)}
            className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-md flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              onClick={(e) => e.stopPropagation()}
              className="liquid-glass-panel rounded-3xl w-full max-w-md overflow-hidden shadow-2xl border border-white/80"
            >
              <div className="px-6 py-5 border-b border-emerald-900/10 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      pendingConfirmation.tone === 'danger'
                        ? 'bg-rose-50 text-rose-600 border border-rose-200'
                        : 'liquid-glass-orb text-emerald-700'
                    }`}
                  >
                    {pendingConfirmation.tone === 'danger' ? (
                      <Trash2 className="w-5 h-5" />
                    ) : (
                      <CheckCircle2 className="w-5 h-5" />
                    )}
                  </div>
                  <h3 className="font-display text-lg font-extrabold text-slate-900">
                    {pendingConfirmation.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => closeConfirmationModal(false)}
                  className="p-2 rounded-xl liquid-glass-btn-secondary text-slate-500 cursor-pointer"
                  aria-label="Close confirmation"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-6 py-5">
                <p className="text-sm text-slate-700 leading-relaxed">
                  {pendingConfirmation.message}
                </p>
              </div>

              <div className="px-6 py-4 border-t border-emerald-900/10 bg-white/55 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => closeConfirmationModal(false)}
                  className="h-9 px-4 rounded-xl liquid-glass-btn-secondary text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => closeConfirmationModal(true)}
                  className={`h-9 px-4 rounded-xl text-xs font-extrabold cursor-pointer ${
                    pendingConfirmation.tone === 'danger'
                      ? 'liquid-glass-btn-danger'
                      : 'liquid-glass-btn-primary'
                  }`}
                >
                  {pendingConfirmation.confirmLabel}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
