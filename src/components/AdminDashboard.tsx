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
  History,
  Image as ImageIcon,
  Landmark,
  LogOut,
  MapPin,
  Percent,
  QrCode,
  Receipt,
  Shield,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Tag,
  Trash2,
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
import { formatSourceRequestPrice, getSourceRequestEstimateUSD, getSourceRequestItems, orderCustomerName } from '../utils/sourceRequestDetails.ts';
import { confirmVendorTransfer } from '../services/orderFulfillment.ts';
import { markRiderWithdrawalPaid, subscribeToRiderWithdrawalRequests } from '../services/firestoreSync.ts';
import { auth } from '../firebase.ts';
import { PakWayLogo } from './PakWayLogo.tsx';

interface AdminDashboardProps {
  orders: SourcingOrder[];
  onOrdersChange: (update: React.SetStateAction<SourcingOrder[]>) => Promise<boolean>;
  onApproveCustomerRequest?: (orderId: string) => Promise<void>;
  riderFeeConfig: RiderServiceFeeConfig;
  onRiderFeeConfigChange: (config: RiderServiceFeeConfig) => Promise<boolean>;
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
  const [updatingUserUid, setUpdatingUserUid] = useState<string | null>(null);
  const [riderWithdrawalRequests, setRiderWithdrawalRequests] = useState<RiderWithdrawalRequest[]>([]);
  const [settlingWithdrawalId, setSettlingWithdrawalId] = useState<string | null>(null);

  React.useEffect(() => {
    const adminUser = auth.currentUser;
    if (!adminUser) return;
    return subscribeToRiderWithdrawalRequests(adminUser, setRiderWithdrawalRequests, (error) => {
      setToastMessage(`Could not load Rider withdrawal requests: ${error.message}`);
    });
  }, []);

  const pendingRiderWithdrawals = riderWithdrawalRequests.filter((request) => request.status === 'Requested');

  const handleMarkRiderWithdrawalPaid = async (request: RiderWithdrawalRequest) => {
    const net = (request.netCents / 100).toFixed(2);
    if (!window.confirm(`Confirm you have sent $${net} USD to ${request.payoutAccount.accountTitle} (${request.payoutAccount.accountNumber}). Mark this payout as Paid?`)) return;
    setSettlingWithdrawalId(request.id);
    try {
      await markRiderWithdrawalPaid(request);
      setToastMessage(`$${net} Rider payout marked Paid. The pending amount is cleared.`);
    } catch (error) {
      setToastMessage(error instanceof Error ? error.message : 'Could not update Rider payout. Refresh and retry.');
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
    if (!window.confirm(`Permanently delete “${order.title}” for ${orderCustomerName(order)} and its private delivery record?`)) return;
    if (!await onOrdersChange(prev => prev.filter(item => item.id !== order.id))) return;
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
    if (!window.confirm(`Remove ${name}'s account and private profile from PakWay? Their order history will remain in the audit register.`)) return;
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
  // FINANCIAL LEDGER TOTALS
  // =====================================================================
  const paymentOrders = allAdminOrders.filter(
    (o) =>
      Boolean(o.paymentScreenshot) ||
      Boolean(o.depositSlip) ||
      Boolean(o.paymentSuccess) ||
      Boolean(o.lockedPriceUSD) ||
      o.status === 'Payment SS Uploaded - Pending Admin Verification' ||
      o.status === 'Payment Verified - Proceed with Purchase & Dispatch' ||
      o.status === 'Payment Rejected by Admin' ||
      o.status === 'Purchased & In Transit via GENX' ||
      o.status === 'Delivered'
  );

  const pricedOrders = allAdminOrders.filter(
    (o) => getOrderAmounts(o).hasFinalizedPrice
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

  const scamIssueOrders = allAdminOrders.filter(
    (o) =>
      o.status === 'Price Scam Issue - Transferred to Admin' ||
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

  // Liquid Glass Status Badge
  const renderCompactStatusBadge = (order: SourcingOrder) => {
    if (order.status === 'Price Scam Issue - Transferred to Admin') {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-rose-600 text-white border border-rose-500 text-[11px] font-extrabold whitespace-nowrap shadow-xs">
          <AlertTriangle className="w-3.5 h-3.5 text-rose-200 shrink-0" />
          <span>Scam Price Issue</span>
        </span>
      );
    }
    if (
      order.status === 'Rejected by Admin' ||
      order.status === 'Payment Rejected by Admin'
    ) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-rose-500/15 backdrop-blur-md border border-rose-300/80 text-[11px] font-extrabold text-rose-800 whitespace-nowrap shadow-2xs">
          <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
          <span>Rejected</span>
        </span>
      );
    }
    if (order.status === 'Delivered') {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-600 text-white text-[11px] font-extrabold whitespace-nowrap shadow-2xs">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>Delivered ✓</span>
        </span>
      );
    }
    if (['Vendor Receipt Uploaded', 'Vendor Details Sent to Admin', 'Product Funds Confirmed', 'Purchased - Awaiting PakWay House Handover', 'Submitted to PakWay House'].includes(order.status)) {
      return <span className="rounded-xl bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">{order.status === 'Product Funds Confirmed' ? 'Vendor paid' : order.status}</span>;
    }
    if (order.status === 'Purchased & In Transit via GENX') {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-teal-500/15 border border-teal-300/80 text-[11px] font-extrabold text-teal-900 whitespace-nowrap shadow-2xs">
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
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/15 backdrop-blur-md border border-emerald-300/80 text-[11px] font-extrabold text-emerald-900 whitespace-nowrap shadow-2xs">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          <span>Payment Verified</span>
        </span>
      );
    }
    if (order.status === 'Approved - Live in Rider Marketplace') {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/15 backdrop-blur-md border border-emerald-300/80 text-[11px] font-extrabold text-emerald-900 whitespace-nowrap shadow-2xs">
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
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-sky-50 border border-sky-200 text-[11px] font-extrabold text-sky-900 whitespace-nowrap shadow-2xs">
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
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-extrabold text-amber-900 whitespace-nowrap shadow-2xs">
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
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-amber-500/15 backdrop-blur-md border border-amber-300/80 text-[11px] font-extrabold text-amber-900 whitespace-nowrap shadow-2xs">
          <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          <span>SS Pending Verify</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-amber-500/15 backdrop-blur-md border border-amber-300/80 text-[11px] font-extrabold text-amber-900 whitespace-nowrap shadow-2xs">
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
          badge: `${allAdminOrders.length}`,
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
          id: 'scam-issues',
          label: 'Scam Price Issues',
          badge: `${scamIssueOrders.length}`,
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
    <div className="admin-dashboard min-h-screen liquid-glass-canvas text-slate-900 font-sans relative overflow-x-hidden selection:bg-emerald-500/20 selection:text-emerald-900">
      <style>{`
        .admin-dashboard [class*="rounded-3xl"][class*="bg-white"] {
          border-color: rgba(226, 232, 240, 0.82);
          background-image: linear-gradient(145deg, rgba(255, 255, 255, 0.98), rgba(248, 250, 252, 0.84));
          box-shadow: 0 14px 34px -26px rgba(15, 23, 42, 0.42);
          transition: box-shadow 180ms ease, border-color 180ms ease;
        }
        .admin-dashboard [class*="rounded-2xl"][class*="bg-white"][class*="border"] {
          border-color: rgba(226, 232, 240, 0.86);
          box-shadow: 0 8px 22px -20px rgba(15, 23, 42, 0.38);
        }
        .admin-dashboard [class*="rounded-3xl"][class*="bg-white"]:hover {
          border-color: rgba(110, 231, 183, 0.8);
          box-shadow: 0 18px 38px -28px rgba(15, 23, 42, 0.46);
        }
      `}</style>
      {/* ================================================================= */}
      {/* EXECUTIVE TOP NAVBAR — CLEAN, SPACIOUS, ZERO CLUTTER */}
      {/* ================================================================= */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-xl border-b border-white/80 shadow-[0_8px_24px_-18px_rgba(15,23,42,0.4)]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 h-18 flex items-center justify-between gap-4">
          {/* Left: Brand + Executive Admin Badge */}
          <div className="flex items-center gap-3.5 shrink-0">
            <PakWayLogo size="md" />
            <div className="h-5 w-px bg-slate-200 hidden sm:block" />
            <div className="hidden sm:inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200/80 text-xs font-bold text-emerald-900 whitespace-nowrap">
              <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Executive Admin Portal</span>
            </div>
          </div>

          {/* Right: Focused Quick Actions + Admin Profile + Log Out */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setActiveSection('shop-articles')}
              className={`hidden md:inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeSection === 'shop-articles'
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                  : 'bg-slate-50 hover:bg-emerald-50/60 border-slate-200/90 text-slate-800'
              }`}
            >
              <Tag className="w-3.5 h-3.5 shrink-0" />
              <span>Article List ({activeShopArticles.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSection('rider-service-fee')}
              className={`hidden md:inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeSection === 'rider-service-fee'
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                  : 'bg-slate-50 hover:bg-emerald-50/60 border-slate-200/90 text-slate-800'
              }`}
            >
              <Bike className="w-3.5 h-3.5 shrink-0" />
              <span>
                Rider Fee: ${riderFeeConfig.regularPerOrderFeeUSD} / $
                {riderFeeConfig.extraFullDayFeeUSD}
              </span>
            </button>

            <div className="hidden lg:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200/80 text-xs font-bold text-slate-800 whitespace-nowrap">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Master Admin</span>
            </div>

            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-rose-50 border border-slate-200/90 hover:border-rose-300 text-xs font-bold text-slate-700 hover:text-rose-700 transition-all cursor-pointer whitespace-nowrap"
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
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="relative z-30 max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 pt-5"
          >
            <div className="px-5 py-3.5 rounded-2xl bg-emerald-700 text-white shadow-md flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5 text-xs sm:text-sm font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                <span>{toastMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => setToastMessage(null)}
                className="text-emerald-200 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* MAIN EXECUTIVE WORKSPACE — BREATHABLE SPACING & ALIGNED GRID */}
      {/* ================================================================= */}
      <main className="relative z-10 max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-8 space-y-8">
        {/* TOP 4 SYMMETRICAL EXECUTIVE KPI CARDS */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 items-stretch">
          {/* KPI 1: Gross Customer Escrow */}
          <div
            onClick={() => setActiveSection('payment-verifications')}
            className={`group relative overflow-hidden rounded-3xl p-6 cursor-pointer flex flex-col justify-between gap-4 transition-all duration-200 bg-gradient-to-br from-white via-white to-emerald-50/50 border border-white shadow-[0_12px_30px_-18px_rgba(15,23,42,0.26)] hover:-translate-y-0.5 hover:shadow-[0_18px_34px_-18px_rgba(15,23,42,0.34)] ${
              activeSection === 'payment-verifications'
                ? 'border-emerald-600 ring-2 ring-emerald-600/15'
                : 'border-slate-200/90 hover:border-emerald-300'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Gross Customer Escrow
              </span>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200/60 text-emerald-700 flex items-center justify-center shrink-0">
                <Landmark className="w-4 h-4" />
              </div>
            </div>
            <div>
              <div className="font-mono text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums">
                ${ledgerTotals.grossUSD.toFixed(2)}{' '}
                <span className="text-xs font-bold text-slate-400">USD</span>
              </div>
              <div className="font-mono text-xs font-semibold text-emerald-700 mt-1.5">
                PKR {ledgerTotals.grossPKR.toLocaleString()} ·{' '}
                {allAdminOrders.length} Orders
              </div>
            </div>
          </div>

          {/* KPI 2: PakWay 5% Service Fee Ledger */}
          <div
            onClick={() => setActiveSection('pakway-ledger')}
            className={`group relative overflow-hidden rounded-3xl p-6 cursor-pointer flex flex-col justify-between gap-4 transition-all duration-200 bg-gradient-to-br from-white via-white to-emerald-50/50 border border-white shadow-[0_12px_30px_-18px_rgba(15,23,42,0.26)] hover:-translate-y-0.5 hover:shadow-[0_18px_34px_-18px_rgba(15,23,42,0.34)] ${
              activeSection === 'pakway-ledger'
                ? 'border-emerald-600 ring-2 ring-emerald-600/15'
                : 'border-slate-200/90 hover:border-emerald-300'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                PakWay 5% Fee Ledger
              </span>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200/60 text-emerald-700 flex items-center justify-center shrink-0">
                <Percent className="w-4 h-4" />
              </div>
            </div>
            <div>
              <div className="font-mono text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums">
                ${ledgerTotals.pakwayFeeUSD.toFixed(2)}{' '}
                <span className="text-xs font-bold text-slate-400">USD</span>
              </div>
              <div className="font-mono text-xs font-semibold text-emerald-700 mt-1.5">
                PKR {ledgerTotals.pakwayFeePKR.toLocaleString()} (5% Platform
                Fee)
              </div>
            </div>
          </div>

          {/* KPI 3: Rider Amount Ledger */}
          <div
            onClick={() => setActiveSection('rider-ledger')}
            className={`group relative overflow-hidden rounded-3xl p-6 cursor-pointer flex flex-col justify-between gap-4 transition-all duration-200 bg-gradient-to-br from-white via-white to-emerald-50/50 border border-white shadow-[0_12px_30px_-18px_rgba(15,23,42,0.26)] hover:-translate-y-0.5 hover:shadow-[0_18px_34px_-18px_rgba(15,23,42,0.34)] ${
              activeSection === 'rider-ledger'
                ? 'border-emerald-600 ring-2 ring-emerald-600/15'
                : 'border-slate-200/90 hover:border-emerald-300'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Rider Payout Ledger
              </span>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200/60 text-emerald-700 flex items-center justify-center shrink-0">
                <Wallet className="w-4 h-4" />
              </div>
            </div>
            <div>
              <div className="font-mono text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums">
                ${ledgerTotals.riderTotalUSD.toFixed(2)}{' '}
                <span className="text-xs font-bold text-slate-400">USD</span>
              </div>
              <div className="font-mono text-xs font-semibold text-emerald-700 mt-1.5">
                PKR {ledgerTotals.riderTotalPKR.toLocaleString()}
              </div>
            </div>
          </div>

          {/* KPI 4: Article List & Rider KYC */}
          <div
            onClick={() => setActiveSection('shop-articles')}
            className={`group relative overflow-hidden rounded-3xl p-6 cursor-pointer flex flex-col justify-between gap-4 transition-all duration-200 bg-gradient-to-br from-white via-white to-emerald-50/50 border border-white shadow-[0_12px_30px_-18px_rgba(15,23,42,0.26)] hover:-translate-y-0.5 hover:shadow-[0_18px_34px_-18px_rgba(15,23,42,0.34)] ${
              activeSection === 'shop-articles'
                ? 'border-emerald-600 ring-2 ring-emerald-600/15'
                : 'border-slate-200/90 hover:border-emerald-300'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Listed Articles
              </span>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200/60 text-emerald-700 flex items-center justify-center shrink-0">
                <Tag className="w-4 h-4" />
              </div>
            </div>
            <div>
              <div className="font-mono text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums">
                {activeShopArticles.length}{' '}
                <span className="text-xs font-bold text-slate-400">Articles</span>
              </div>
              <div className="text-xs font-semibold text-emerald-700 mt-1.5">
                Live on Landing Page · {firestoreRiders.length} Riders KYC
              </div>
            </div>
          </div>
        </div>

        {/* =============================================================== */}
        {/* TWO-COLUMN ALIGNED WORKSPACE: LEFT NAVIGATION + RIGHT CONTENT */}
        {/* =============================================================== */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* LEFT NAVIGATION SIDEBAR (3 Cols) — GROUPED, CLEAN, SINGLE-ROW */}
          <aside className="lg:col-span-3 bg-white/95 rounded-3xl border border-white shadow-[0_16px_42px_-28px_rgba(15,23,42,0.34)] ring-1 ring-slate-200/70 p-5 space-y-6 lg:sticky lg:top-24">
            {navGroups.map((group) => (
              <div key={group.groupTitle} className="space-y-1.5">
                <div className="px-3 text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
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
                        className={`w-full text-left px-3.5 py-2.5 rounded-xl transition-colors duration-150 cursor-pointer flex items-center justify-between gap-2.5 ${
                          isActive
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <IconComponent
                            className={`w-4 h-4 shrink-0 ${
                              isActive ? 'text-white' : 'text-emerald-600'
                            }`}
                          />
                          <span className="text-[13px] font-bold truncate">
                            {item.label}
                          </span>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-lg font-mono text-[11px] font-bold shrink-0 ${
                            isActive
                              ? 'bg-white/20 text-white'
                              : 'bg-slate-100 text-slate-700'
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
            <div className="pt-4 border-t border-slate-100">
              <div className="rounded-2xl bg-gradient-to-br from-slate-50 to-emerald-50/70 border border-white shadow-inner ring-1 ring-slate-200/70 p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-extrabold text-slate-900">
                  <span>Payment Escrow</span>
                  <Building2 className="w-3.5 h-3.5 text-emerald-600" />
                </div>
                <div className="font-mono text-[11px] font-bold text-emerald-800">
                  PK36 ABPA 0010 0482 9104 0012
                </div>
                <div className="text-[11px] text-slate-500">
                  Rate: 1 USD = {PKR_PER_USD} PKR
                </div>
              </div>
            </div>
          </aside>

          {/* RIGHT WORKSPACE (9 Cols) */}
          <div className="lg:col-span-9 space-y-6">
            {/* ============================================================= */}
            {/* SECTION 01: INCOMING CUSTOMER SOURCING REQUESTS */}
            {/* ============================================================= */}
            {activeSection === 'customer-requests' && (
              <motion.section
                key="sec-customer-requests"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-5"
              >
                {/* Section Header Card */}
                <div className="bg-gradient-to-br from-white via-white to-emerald-50/40 rounded-3xl border border-white shadow-[0_14px_36px_-24px_rgba(15,23,42,0.32)] ring-1 ring-slate-200/65 p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-700">
                      <ShoppingBag className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Customer Sourcing Queue</span>
                    </div>
                    <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900">
                      Incoming Customer Requests ({allAdminOrders.length})
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600">
                      Click any request row or <strong>Details</strong> to
                      inspect product specifications &amp; delivery address, or
                      approve it for Riders.
                    </p>
                  </div>
                </div>

                {/* Customer Request Summary Cards */}
                <div className="space-y-3">
                  {allAdminOrders.length === 0 ? (
                    <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-12 text-center space-y-3">
                      <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200/60 text-emerald-600 flex items-center justify-center mx-auto">
                        <ShoppingBag className="w-6 h-6" />
                      </div>
                      <div className="font-display text-lg font-extrabold text-slate-900">
                        No Customer Sourcing Orders Yet
                      </div>
                      <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
                        When a Customer submits a Lahore sourcing request, it
                        will appear here for Admin verification.
                      </p>
                    </div>
                  ) : (
                    allAdminOrders.map((order) => {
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

                      return (
                        <div
                          key={order.id} data-testid={`order-${order.id}`}
                          onClick={() =>
                            setInspectedOrder({
                              order,
                              mode: 'request-detail',
                            })
                          }
                          className="bg-gradient-to-br from-white via-white to-slate-50/60 rounded-2xl border border-white hover:border-emerald-300 ring-1 ring-slate-200/70 hover:ring-emerald-200 shadow-[0_10px_28px_-22px_rgba(15,23,42,0.42)] hover:shadow-[0_16px_32px_-22px_rgba(15,23,42,0.44)] p-4 sm:p-5 cursor-pointer transition-all duration-200"
                        >
                          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                            {/* Customer, destination and product summary */}
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center flex-1 min-w-0">
                              <div className="sm:col-span-3 flex sm:block items-center justify-between min-w-0">
                                <span title={orderCustomerName(order)} className="inline-block max-w-full truncate px-2.5 py-1 rounded-lg bg-emerald-950 text-white font-mono text-xs font-extrabold">
                                  {orderCustomerName(order)}
                                </span>
                                <div className="text-[11px] font-semibold text-slate-500 sm:mt-1 truncate">
                                  {order.createdAt}
                                </div>
                              </div>

                              {/* Customer & Destination Summary */}
                              <div className="sm:col-span-4 min-w-0">
                                <div className="font-extrabold text-slate-900 text-sm truncate">
                                  {delivery.fullName && delivery.fullName !== orderCustomerName(order) && delivery.fullName !== 'Private'
                                    ? `To ${delivery.fullName}` : 'Delivery to'}
                                </div>
                                <div className="text-xs font-semibold text-emerald-700 truncate mt-0.5">
                                  {delivery.city ? `${delivery.city}, ` : ''}
                                  {delivery.country}
                                </div>
                              </div>

                              {/* Product Summary */}
                              <div className="sm:col-span-5 min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="font-extrabold text-slate-900 text-sm truncate">
                                    {firstItem ? firstItem.title : order.title}
                                  </span>
                                  {hasAttachedImage && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[10px] font-extrabold text-emerald-800 shrink-0">
                                      <ImageIcon className="w-3 h-3" />
                                      <span>Photo</span>
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs text-slate-500 truncate mt-0.5">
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
                            </div>

                            {/* Right Status Badge + Action Buttons */}
                            <div
                              className="flex flex-wrap items-center lg:justify-end gap-2 shrink-0 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-100"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {renderCompactStatusBadge(order)}
                              <button
                                type="button"
                                onClick={() =>
                                  setInspectedOrder({
                                    order,
                                    mode: 'request-detail',
                                  })
                                }
                                className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                              >
                                <Eye className="w-3.5 h-3.5 text-emerald-700" />
                                <span>Details</span>
                              </button>
                              {(order.status === 'Pending Admin Review' ||
                                order.status === 'Rejected by Admin') && (
                                <button
                                  type="button"
                                  disabled={approvingOrderId === order.id}
                                  onClick={() => handleVerifyCustomerRequest(order)}
                                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-bold text-xs inline-flex items-center gap-1 cursor-pointer disabled:cursor-wait shadow-2xs transition-colors"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>{approvingOrderId === order.id ? 'Verifying…' : 'Verify'}</span>
                                </button>
                              )}
                              {(order.status === 'Payment SS Uploaded - Pending Admin Verification' ||
                                order.status === 'Payment Under Admin Review' ||
                                order.status === 'Payment Rejected by Admin') && (
                                <button
                                  type="button"
                                  disabled={!canReview(order, true)}
                                  onClick={() => handlePaymentReview(order, true)}
                                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs inline-flex items-center gap-1 cursor-pointer shadow-2xs transition-colors"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Verify Payment</span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isPaymentReviewPending(order.status) && !canReview(order, false)}
                                onClick={() => isPaymentReviewPending(order.status) ? handlePaymentReview(order, false) : handleRejectCustomerRequest(order)}
                                className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold text-xs inline-flex items-center gap-1 cursor-pointer transition-colors"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Reject</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveOrder(order)}
                                title="Delete Order"
                                aria-label="Delete Order"
                                className="p-1.5 rounded-xl bg-slate-100 hover:bg-rose-600 hover:text-white text-slate-600 font-bold text-xs inline-flex items-center justify-center cursor-pointer transition-colors"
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
                className="space-y-5"
              >
                <div className="bg-white rounded-3xl border border-rose-200/90 shadow-2xs p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-rose-700">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                      <span>Price Dispute &amp; Issue Resolution</span>
                    </div>
                    <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900">
                      Scam / Wrong Price Issues ({scamIssueOrders.length})
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                      When a Customer reports a Rider for quoting an inflated or wrong product price, the transferred dispute appears here for immediate Admin resolution.
                    </p>
                  </div>
                  <div className="px-4 py-2.5 rounded-2xl bg-rose-50 border border-rose-200/80 text-right shrink-0">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-rose-700">
                      Open Disputes
                    </div>
                    <div className="font-mono text-lg font-extrabold text-rose-950 mt-0.5">
                      {scamIssueOrders.length} Reported
                    </div>
                  </div>
                </div>

                {scamIssueOrders.length === 0 ? (
                  <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-10 text-center space-y-2.5">
                    <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200/70 flex items-center justify-center mx-auto">
                      <ShieldCheck className="w-6 h-6 text-emerald-600" />
                    </div>
                    <div className="font-display text-base font-extrabold text-slate-900">
                      No Scam / Wrong Price Issues Reported
                    </div>
                    <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                      If a Customer reports a Rider for quoting a wrong or scam product price, the transferred issue will appear here immediately.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    {scamIssueOrders.map((order) => {
                      const issue = order.priceScamIssue;
                      return (
                        <div
                          key={order.id} data-testid={`order-${order.id}`}
                          className="liquid-glass-card rounded-3xl p-5 sm:p-6 border-2 border-rose-400/70 space-y-4 overflow-hidden"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-900/10 pb-3.5">
                            <div className="flex flex-wrap items-center gap-2.5">
                              <span title={orderCustomerName(order)} className="px-3 py-1 rounded-xl bg-rose-600 text-white font-mono text-xs font-extrabold max-w-full truncate">
                                {orderCustomerName(order)}
                              </span>
                              <span className="px-3 py-1 rounded-full bg-rose-100 border border-rose-300 text-xs font-extrabold text-rose-900 inline-flex items-center gap-1.5">
                                <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                                <span>
                                  {issue?.status === 'Resolved by Admin - Scam Price Cleared'
                                    ? 'Resolved by Admin'
                                    : 'Issue Transferred · Pending Admin Action'}
                                </span>
                              </span>
                              <span className="text-xs font-bold text-slate-600">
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
                                className="px-3 py-1.5 rounded-xl liquid-glass-subcard hover:bg-white text-slate-900 font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5 text-emerald-700" />
                                <span>Order Details</span>
                              </button>

                              {issue?.status !==
                                'Resolved by Admin - Scam Price Cleared' && (
                                <button
                                  type="button"
                                  onClick={() => handleResolveScamPriceIssue(order)}
                                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-display text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                                >
                                  <CheckCircle2 className="w-4 h-4" />
                                  <span>
                                    Clear Scam Price &amp; Re-Open Order for Customer
                                  </span>
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                            <div className="rounded-2xl bg-white/90 border border-slate-200/90 p-3.5 space-y-1">
                              <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                Customer &amp; Product
                              </div>
                              <div className="font-extrabold text-slate-900 text-sm">
                                {orderCustomerName(order)} ({order.buyerCountry || 'Overseas'})
                              </div>
                              <div className="text-slate-700 font-semibold">
                                {order.title} · {order.targetMarket}
                              </div>
                            </div>

                            <div className="rounded-2xl bg-rose-50/90 border border-rose-200 p-3.5 space-y-1">
                              <div className="text-[10px] font-extrabold uppercase tracking-wider text-rose-800">
                                Accused Rider &amp; Scam Price
                              </div>
                              <div className="font-extrabold text-rose-950 text-sm">
                                Rider: {issue?.accusedRiderName || order.assignedRiderName || 'Assigned Rider'}
                              </div>
                              <div className="font-mono font-extrabold text-rose-700 text-sm">
                                Quoted Scam Price: $
                                {(issue?.scamProductPriceUSD || order.riderQuotedProductPriceUSD || 0).toFixed(2)}{' '}
                                USD
                              </div>
                            </div>

                            <div className="rounded-2xl bg-white/90 border border-slate-200/90 p-3.5 space-y-1">
                              <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                Customer Complaint Reason
                              </div>
                              <div className="font-semibold text-slate-800 leading-relaxed">
                                {issue?.reason || 'Rider quoted an inflated/wrong product price.'}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </motion.section>
            )}

            {/* ============================================================= */}
            {/* SECTION 02: CUSTOMER PAYMENTS & SCREENSHOT (SS) VERIFICATION */}
            {/* ============================================================= */}
            {activeSection === 'payment-verifications' && (
              <motion.section
                key="sec-payment-verifications"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-5"
              >
                <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
                      <Receipt className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Escrow Deposit &amp; Receipt Queue</span>
                    </div>
                    <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900">
                      Customer Payments &amp; Screenshot Verification ({paymentOrders.length})
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                      Click <strong>View SS Receipt</strong> on any entry to inspect the bank deposit screenshot and verify or reject the payment.
                    </p>
                  </div>
                  <div className="px-4 py-2.5 rounded-2xl bg-slate-50 border border-slate-200/80 text-right shrink-0">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                      Receipts in Queue
                    </div>
                    <div className="font-mono text-lg font-extrabold text-slate-900 mt-0.5">
                      {paymentOrders.length} Deposits
                    </div>
                  </div>
                </div>

                {/* Column Header Strip */}
                <div className="hidden md:grid md:grid-cols-12 gap-4 px-6 py-3 rounded-2xl bg-slate-100/90 border border-slate-200/80 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  <div className="col-span-2">Order &amp; Buyer</div>
                  <div className="col-span-2">Rider &amp; Product</div>
                  <div className="col-span-2">PakWay 5% Fee</div>
                  <div className="col-span-2">Total Deposited</div>
                  <div className="col-span-2">Payment SS &amp; Status</div>
                  <div className="col-span-2 text-right">Verify · Reject</div>
                </div>

                <div className="space-y-3.5">
                  {paymentOrders.length === 0 && (
                    <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-10 text-center space-y-2.5">
                      <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200/70 flex items-center justify-center mx-auto">
                        <Receipt className="w-6 h-6 text-emerald-600" />
                      </div>
                      <div className="font-display text-base font-extrabold text-slate-900">
                        No Payment Screenshots in Queue
                      </div>
                      <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                        Customer escrow deposit screenshots will appear here once uploaded.
                      </p>
                    </div>
                  )}
                  {paymentOrders.map((order) => {
                    const {
                      prodUSD,
                      riderFeeUSD,
                      itemAndServiceUSD,
                      pakwayFee5USD,
                      grandTotalUSD,
                      grandTotalPKR,
                    } = getOrderAmounts(order);
                    const ss = order.paymentScreenshot || order.depositSlip;

                    return (
                      <div
                        key={order.id} data-testid={`order-${order.id}`}
                        className="liquid-glass-card rounded-3xl p-4 sm:p-5 overflow-hidden"
                      >
                        <div className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white to-transparent" />
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                          <div className="md:col-span-2 min-w-0">
                            <span title={orderCustomerName(order)} className="inline-block max-w-full truncate px-2.5 py-0.5 rounded-lg bg-emerald-900 text-white font-mono text-xs font-extrabold">
                              {orderCustomerName(order)}
                            </span>
                            <div className="font-bold text-slate-900 text-xs mt-1 truncate">
                              {order.title}
                            </div>
                            <div className="text-[11px] text-slate-600 font-mono truncate">
                              {order.paymentMethod === 'stripe' || order.stripePaymentIntentId
                                ? `Stripe ${order.stripeCardBrand || 'CARD'} •••• ${order.stripeCardLast4 || '****'}`
                                : order.bankRefNumber || 'No bank reference'}
                            </div>
                          </div>

                          <div className="md:col-span-2 font-mono whitespace-nowrap">
                            <div className="font-bold text-slate-900 text-xs">
                              ${itemAndServiceUSD.toFixed(2)} USD
                            </div>
                            <div className="text-[11px] text-slate-600">
                              Item ${prodUSD} + Rider ${riderFeeUSD}
                            </div>
                          </div>

                          <div className="md:col-span-2 font-mono whitespace-nowrap">
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-300/80 font-extrabold text-emerald-900 text-xs">
                              +${pakwayFee5USD.toFixed(2)} USD
                            </span>
                            <div className="text-[11px] text-slate-600 mt-0.5">
                              5% Service Fee
                            </div>
                          </div>

                          <div className="md:col-span-2 font-mono whitespace-nowrap">
                            <div className="font-extrabold text-slate-900 text-xs sm:text-sm">
                              ${grandTotalUSD.toFixed(2)} USD
                            </div>
                            <div className="text-[11px] font-extrabold text-emerald-800">
                              PKR {grandTotalPKR.toLocaleString()}
                            </div>
                          </div>

                          <div className="md:col-span-2 space-y-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setInspectedOrder({
                                  order,
                                  mode: 'payment-detail',
                                })
                              }
                              className="px-2.5 py-1 rounded-xl liquid-glass-subcard hover:bg-white text-emerald-950 font-bold text-[11px] inline-flex items-center gap-1.5 cursor-pointer transition-all whitespace-nowrap"
                            >
                              <ImageIcon className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                              <span>
                                {ss ? 'View SS Receipt' : 'Inspect Deposit'}
                              </span>
                            </button>
                            <div>{renderCompactStatusBadge(order)}</div>
                          </div>

                          <div className="md:col-span-2 flex items-center md:justify-end gap-1.5 whitespace-nowrap">
                            {['Vendor Receipt Uploaded', 'Vendor Details Sent to Admin'].includes(order.status) && order.vendorReceipt?.dataUrl && (
                              <button type="button" onClick={() => setPreviewImageModal({
                                title: 'Vendor Price Receipt',
                                subtitle: `Rider receipt for ${orderCustomerName(order)} · ${order.title}`,
                                fileName: order.vendorReceipt!.name,
                                dataUrl: order.vendorReceipt!.dataUrl,
                              })} className="rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white">
                                View vendor receipt
                              </button>
                            )}
                            {['Vendor Receipt Uploaded', 'Vendor Details Sent to Admin'].includes(order.status) ? (
                              <span className="rounded-xl bg-emerald-50 px-3 py-1.5 text-[11px] font-semibold text-emerald-800">
                                Receipt shared · no review required
                              </span>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  disabled={!canReview(order, true)}
                                  onClick={() => handlePaymentReview(order, true)}
                                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer shadow-xs transition-all"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Verify</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={!canReview(order, false)}
                                  onClick={() => handlePaymentReview(order, false)}
                                  className="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-300/80 text-rose-800 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer transition-all"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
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
            {/* SECTION 03: DEDICATED PAKWAY 5% SERVICE FEE LEDGER */}
            {/* ============================================================= */}
            {activeSection === 'pakway-ledger' && (
              <motion.section
                key="sec-pakway-ledger"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-5"
              >
                {/* Section Header Card */}
                <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
                      <BookOpen className="w-3.5 h-3.5 text-emerald-600" />
                      <span>PakWay Platform Commission Ledger</span>
                    </div>
                    <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900">
                      PakWay 5% Service Fee Ledger ({pricedOrders.length})
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                      Dedicated accounting ledger showing PakWay&apos;s 5% platform service fee calculated on top of (Product Cost + Rider Service Fee) for every order.
                    </p>
                  </div>
                  <div className="px-4 py-2.5 rounded-2xl bg-emerald-50 border border-emerald-200/80 text-right shrink-0">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800">
                      Platform Commission Rate
                    </div>
                    <div className="font-mono text-lg font-extrabold text-emerald-950 mt-0.5">
                      5.0% Fixed
                    </div>
                  </div>
                </div>

                {/* 3 Symmetrical Summary Cards for PakWay 5% Service Fee */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-white rounded-2xl border border-emerald-500/40 ring-2 ring-emerald-500/10 p-5 shadow-2xs">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
                      Total PakWay 5% Service Fee
                    </div>
                    <div className="font-mono text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
                      ${ledgerTotals.pakwayFeeUSD.toFixed(2)} USD
                    </div>
                    <div className="font-mono text-xs font-semibold text-slate-500 mt-1">
                      PKR {ledgerTotals.pakwayFeePKR.toLocaleString()} ({allAdminOrders.length} Orders)
                    </div>
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                      Verified 5% Service Revenue
                    </div>
                    <div className="font-mono text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
                      ${ledgerTotals.verifiedPakwayFeeUSD.toFixed(2)} USD
                    </div>
                    <div className="font-mono text-xs font-bold text-emerald-700 mt-1">
                      PKR{' '}
                      {Math.round(
                        ledgerTotals.verifiedPakwayFeeUSD * PKR_PER_USD
                      ).toLocaleString()}{' '}
                      Cleared
                    </div>
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-700">
                      Pending Verification 5% Fee
                    </div>
                    <div className="font-mono text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
                      ${ledgerTotals.pendingPakwayFeeUSD.toFixed(2)} USD
                    </div>
                    <div className="font-mono text-xs font-bold text-amber-700 mt-1">
                      PKR{' '}
                      {Math.round(
                        ledgerTotals.pendingPakwayFeeUSD * PKR_PER_USD
                      ).toLocaleString()}{' '}
                      In Queue
                    </div>
                  </div>
                </div>

                {/* Column Header Strip */}
                <div className="hidden md:grid md:grid-cols-12 gap-4 px-6 py-3 rounded-2xl bg-slate-100/90 border border-slate-200/80 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  <div className="col-span-3">Ledger &amp; Customer</div>
                  <div className="col-span-2">Base (Product + Rider)</div>
                  <div className="col-span-2">PakWay 5% Fee (USD &amp; PKR)</div>
                  <div className="col-span-2">Status</div>
                  <div className="col-span-3 text-right">
                    Details · Verify · Reject
                  </div>
                </div>

                {/* Individual PakWay 5% Ledger Cards */}
                <div className="space-y-3.5">
                  {pricedOrders.length === 0 && (
                    <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-10 text-center space-y-2.5">
                      <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200/70 flex items-center justify-center mx-auto">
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
                    return (
                      <div
                        key={order.id} data-testid={`order-${order.id}`}
                        className="liquid-glass-card rounded-3xl p-4 sm:p-5 overflow-hidden"
                      >
                        <div className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white to-transparent" />
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                          <div className="md:col-span-3 min-w-0">
                            <div className="flex items-center gap-1.5 font-mono">
                              <span className="font-extrabold text-slate-900 text-xs">
                                #PKW-FEE-0{idx + 1}
                              </span>
                              <span title={orderCustomerName(order)} className="px-2 py-0.5 rounded-md bg-emerald-900 text-white text-[10px] font-extrabold truncate">
                                {orderCustomerName(order)}
                              </span>
                            </div>
                            <div className="font-bold text-slate-900 text-xs mt-1 truncate">
                              {order.title} ·{' '}
                              <span className="font-normal text-slate-600">
                                {order.buyerCountry || 'Overseas'}
                              </span>
                            </div>
                          </div>

                          <div className="md:col-span-2 font-mono whitespace-nowrap">
                            <div className="font-bold text-slate-900 text-xs">
                              ${itemAndServiceUSD.toFixed(2)} USD
                            </div>
                            <div className="text-[11px] text-slate-600">
                              PKR{' '}
                              {Math.round(
                                itemAndServiceUSD * PKR_PER_USD
                              ).toLocaleString()}
                            </div>
                          </div>

                          <div className="md:col-span-2 font-mono whitespace-nowrap">
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-300/80 font-extrabold text-emerald-900 text-xs">
                              +${pakwayFee5USD.toFixed(2)} USD
                            </span>
                            <div className="font-extrabold text-emerald-950 text-[11px] mt-1">
                              PKR {pakwayFee5PKR.toLocaleString()}
                            </div>
                          </div>

                          <div className="md:col-span-2">
                            {renderCompactStatusBadge(order)}
                          </div>

                          <div className="md:col-span-3 flex items-center md:justify-end gap-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                setInspectedOrder({
                                  order,
                                  mode: 'payment-detail',
                                })
                              }
                              className="px-2.5 py-1.5 rounded-xl liquid-glass-subcard hover:bg-white text-slate-800 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5 text-emerald-700" />
                              <span>Details</span>
                            </button>
                            <button
                              type="button"
                              disabled={!canReview(order, true)}
                              onClick={() => handlePaymentReview(order, true)}
                              className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer shadow-xs"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Verify</span>
                            </button>
                            <button
                              type="button"
                              disabled={!canReview(order, false)}
                              onClick={() => handlePaymentReview(order, false)}
                              className="px-2.5 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-300/80 text-rose-800 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Reject</span>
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
            {/* SECTION 04: DEDICATED RIDER AMOUNT LEDGER */}
            {/* ============================================================= */}
            {activeSection === 'rider-ledger' && (
              <motion.section
                key="sec-rider-ledger"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-5"
              >
                {/* Section Header Card */}
                <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
                      <Wallet className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Pakistan Rider Payout &amp; Amount Ledger</span>
                    </div>
                    <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900">
                      Rider Amount Ledger ({pricedOrders.length})
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                      Dedicated ledger tracking each Rider&apos;s market purchase amount, personal sourcing service fee, and total PKR release amount.
                    </p>
                  </div>
                  <div className="px-4 py-2.5 rounded-2xl bg-slate-50 border border-slate-200/80 text-right shrink-0">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                      Active Fee Tiers
                    </div>
                    <div className="font-mono text-lg font-extrabold text-slate-900 mt-0.5">
                      ${riderFeeConfig.regularPerOrderFeeUSD.toFixed(0)} / ${riderFeeConfig.extraFullDayFeeUSD.toFixed(0)} USD
                    </div>
                  </div>
                </div>

                {/* 3 Symmetrical Summary Cards for Rider Amount Ledger */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-white rounded-2xl border border-emerald-500/40 ring-2 ring-emerald-500/10 p-5 shadow-2xs">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
                      Total Rider Payable Ledger
                    </div>
                    <div className="font-mono text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
                      ${ledgerTotals.riderTotalUSD.toFixed(2)} USD
                    </div>
                    <div className="font-mono text-xs font-semibold text-slate-500 mt-1">
                      PKR {ledgerTotals.riderTotalPKR.toLocaleString()}
                    </div>
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                      Market Product Cost Pool
                    </div>
                    <div className="font-mono text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
                      ${ledgerTotals.productPoolUSD.toFixed(2)} USD
                    </div>
                    <div className="font-mono text-xs font-semibold text-slate-500 mt-1">
                      PKR{' '}
                      {Math.round(
                        ledgerTotals.productPoolUSD * PKR_PER_USD
                      ).toLocaleString()}{' '}
                      For Shop Purchase
                    </div>
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
                      Net Rider Service Fee Pool
                    </div>
                    <div className="font-mono text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
                      ${ledgerTotals.riderServicePoolUSD.toFixed(2)} USD
                    </div>
                    <div className="font-mono text-xs font-bold text-emerald-700 mt-1">
                      PKR{' '}
                      {Math.round(
                        ledgerTotals.riderServicePoolUSD * PKR_PER_USD
                      ).toLocaleString()}{' '}
                      Rider Earnings
                    </div>
                  </div>
                </div>

                {/* Column Header Strip */}
                <div className="hidden md:grid md:grid-cols-12 gap-4 px-6 py-3 rounded-2xl bg-slate-100/90 border border-slate-200/80 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  <div className="col-span-3">Rider &amp; Order</div>
                  <div className="col-span-2">Product + Rider Fee</div>
                  <div className="col-span-2">Total Rider Amount</div>
                  <div className="col-span-2">Status</div>
                  <div className="col-span-3 text-right">
                    Details · Verify · Reject
                  </div>
                </div>

                {/* Individual Rider Ledger Cards */}
                <div className="space-y-3.5">
                  {pricedOrders.length === 0 && (
                    <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-10 text-center space-y-2.5">
                      <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200/70 flex items-center justify-center mx-auto">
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
                        key={order.id} data-testid={`order-${order.id}`}
                        className="liquid-glass-card rounded-3xl p-4 sm:p-5 overflow-hidden"
                      >
                        <div className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white to-transparent" />
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                          <div className="md:col-span-3 min-w-0">
                            <div className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                              <Bike className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              <span className="truncate">
                                {order.assignedRiderName || 'Assigned Rider'}
                              </span>
                              <span title={orderCustomerName(order)} className="font-mono text-[11px] font-extrabold text-emerald-800 shrink-0 max-w-[50%] truncate">
                                ({orderCustomerName(order)})
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-600 mt-0.5 truncate">
                              {order.assignedRiderCity || 'Lahore Hub'} ·{' '}
                              {order.targetMarket}
                            </div>
                          </div>

                          <div className="md:col-span-2 font-mono whitespace-nowrap">
                            <div className="font-bold text-slate-900 text-xs">
                              Item: ${prodUSD.toFixed(0)} USD
                            </div>
                            <div className="text-[11px] font-extrabold text-emerald-800 mt-0.5">
                              +Rider Fee: ${riderFeeUSD.toFixed(0)} USD
                            </div>
                          </div>

                          <div className="md:col-span-2 font-mono whitespace-nowrap">
                            <div className="font-extrabold text-slate-900 text-xs sm:text-sm">
                              ${riderTotalUSD.toFixed(2)} USD
                            </div>
                            <div className="text-[11px] font-extrabold text-emerald-800">
                              PKR {riderTotalPKR.toLocaleString()}
                            </div>
                          </div>

                          <div className="md:col-span-2">
                            {renderCompactStatusBadge(order)}
                            {order.withdrawal && (
                              <div className="mt-2 inline-flex rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-bold text-amber-800">
                                Rider payout {order.withdrawal.status} · ${(order.withdrawal.netCents / 100).toFixed(2)} net
                              </div>
                            )}
                          </div>

                          <div className="md:col-span-3 flex items-center md:justify-end gap-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                setInspectedOrder({
                                  order,
                                  mode: 'payment-detail',
                                })
                              }
                              className="px-2.5 py-1.5 rounded-xl liquid-glass-subcard hover:bg-white text-slate-800 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5 text-emerald-700" />
                              <span>Details</span>
                            </button>
                            <button
                              type="button"
                              disabled={!canReview(order, true)}
                              onClick={() => handlePaymentReview(order, true)}
                              className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer shadow-xs"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Verify</span>
                            </button>
                            <button
                              type="button"
                              disabled={!canReview(order, false)}
                              onClick={() => handlePaymentReview(order, false)}
                              className="px-2.5 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-300/80 text-rose-800 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Reject</span>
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
            {/* SECTION 01B: USER PROFILES & ACCOUNT VERIFICATION APPROVALS */}
            {/* ============================================================= */}
            {activeSection === 'rider-withdrawals' && (
              <motion.section
                key="sec-rider-withdrawals"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-5"
                aria-label="Rider withdrawal requests"
              >
                <div className="rounded-3xl border border-slate-200/90 bg-white p-6 shadow-2xs sm:p-7">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
                        <Landmark className="h-3.5 w-3.5" /> Rider payouts
                      </div>
                      <h2 className="mt-1 font-display text-xl font-extrabold text-slate-900 sm:text-2xl">Withdrawal requests</h2>
                      <p className="mt-1 max-w-2xl text-sm text-slate-600">Review the Rider&apos;s saved payout account and exact net amount. After sending the money outside PakWay, mark it Paid to clear the pending balance.</p>
                    </div>
                    <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800">{pendingRiderWithdrawals.length} pending</span>
                  </div>
                </div>

                {riderWithdrawalRequests.length === 0 ? (
                  <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50 text-emerald-700"><Wallet className="h-5 w-5" /></div>
                    <h3 className="mt-3 font-display font-bold text-slate-900">No Rider withdrawal requests yet</h3>
                    <p className="mt-1 text-sm text-slate-500">New requests will appear here after Riders submit their payout details.</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {riderWithdrawalRequests.map((request) => (
                      <article key={request.id} data-testid={`withdrawal-${request.id}`} className="rounded-3xl border border-slate-200/90 bg-white p-5 shadow-2xs sm:p-6">
                        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-emerald-700">{request.riderName} · {request.targetMarket}</p>
                            <h3 className="mt-1 break-words font-display text-lg font-bold text-slate-900">{request.title}</h3>
                            <p className="mt-1 text-xs text-slate-500">Customer: {request.buyerName} · Order {request.orderId}</p>
                          </div>
                          <span className={`rounded-full border px-3 py-1 text-xs font-bold ${request.status === 'Paid' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>{request.status}</span>
                        </div>
                        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                          <div className="rounded-2xl bg-slate-50 p-4">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Payout method</p>
                            <p className="mt-1 font-semibold capitalize text-slate-900">{request.payoutAccount.method === 'bank' ? `Bank · ${request.payoutAccount.bankName}` : request.payoutAccount.method}</p>
                          </div>
                          <div className="rounded-2xl bg-slate-50 p-4">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Account holder</p>
                            <p className="mt-1 break-words font-semibold text-slate-900">{request.payoutAccount.accountTitle}</p>
                          </div>
                          <div className="rounded-2xl bg-slate-50 p-4 sm:col-span-2">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">IBAN / account / wallet number</p>
                            <p className="mt-1 break-all font-mono font-semibold text-slate-900">{request.payoutAccount.accountNumber}</p>
                          </div>
                        </div>
                        <div className="mt-4 flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
                          <div className="grid grid-cols-3 gap-5 text-xs sm:gap-8">
                            <div><p className="text-slate-500">Earned</p><p className="mt-1 font-mono font-bold text-slate-900">${(request.grossCents / 100).toFixed(2)}</p></div>
                            <div><p className="text-slate-500">5% fee</p><p className="mt-1 font-mono font-bold text-rose-700">−${(request.feeCents / 100).toFixed(2)}</p></div>
                            <div><p className="text-slate-500">Send to Rider</p><p className="mt-1 font-mono text-base font-extrabold text-emerald-800">${(request.netCents / 100).toFixed(2)}</p></div>
                          </div>
                          {request.status === 'Requested' && (
                            <button type="button" disabled={Boolean(settlingWithdrawalId)} onClick={() => void handleMarkRiderWithdrawalPaid(request)} className="rounded-xl bg-emerald-800 px-5 py-3 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:cursor-wait disabled:opacity-60">
                              {settlingWithdrawalId === request.id ? 'Updating payout…' : 'Mark as paid'}
                            </button>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </motion.section>
            )}

            {activeSection === 'user-verifications' && (
              <motion.section
                key="sec-user-verifications"
                initial={{ opacity: 0.95, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.12 }}
                className="space-y-5"
              >
                <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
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

                  <div className="flex flex-wrap items-center gap-1.5 bg-slate-50 border border-slate-200/80 p-1.5 rounded-2xl shrink-0">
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
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-all ${
                          userFilterTab === tab.id
                            ? 'bg-emerald-600 text-white shadow-2xs'
                            : 'text-slate-700 hover:bg-white'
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
                      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-10 text-center space-y-2">
                        <Users className="w-9 h-9 text-emerald-600 mx-auto" />
                        <h3 className="font-display text-lg font-extrabold text-slate-900">
                          No Users Found in This View
                        </h3>
                        <p className="text-xs text-slate-600">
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
                        key={user.uid} data-testid={`account-${user.uid}`}
                        onClick={() => setInspectedUser(user)}
                        className="bg-white rounded-3xl border border-slate-200/90 hover:border-emerald-400 shadow-2xs hover:shadow-md p-6 space-y-4 cursor-pointer transition-all"
                      >
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200/80">
                          <div className="flex items-start gap-3.5 min-w-0">
                            <div className="w-11 h-11 rounded-2xl bg-emerald-600 text-white flex items-center justify-center font-display font-extrabold text-base shrink-0">
                              {(user.fullName || user.email || 'U').charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="font-display text-base sm:text-lg font-extrabold text-slate-900">
                                  {user.fullName || user.email || 'Unnamed Account'}
                                </h3>
                                <span className="px-2.5 py-0.5 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-extrabold uppercase text-slate-700">
                                  {user.role}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[11px] font-extrabold border ${
                                    isBlocked
                                      ? 'bg-rose-50 border-rose-200 text-rose-800'
                                      : isVerified
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                      : isRejected
                                      ? 'bg-rose-50 border-rose-200 text-rose-800'
                                      : 'bg-amber-50 border-amber-200 text-amber-900'
                                  }`}
                                >
                                  {isBlocked ? (
                                    <Ban className="w-3.5 h-3.5 text-rose-600" />
                                  ) : isVerified ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                  ) : isRejected ? (
                                    <XCircle className="w-3.5 h-3.5 text-rose-600" />
                                  ) : (
                                    <Clock className="w-3.5 h-3.5 text-amber-600" />
                                  )}
                                  <span>{isBlocked ? 'Blocked Buyer' : user.role === 'buyer' ? 'Verified Buyer' : user.verificationStatus}</span>
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1 text-[11px] font-bold ${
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
                            className="flex flex-wrap items-center gap-2 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => setInspectedUser(user)}
                              className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-all"
                            >
                              <Eye className="w-3.5 h-3.5 text-emerald-700" />
                              <span>Details</span>
                            </button>
                            {user.role === 'buyer' && <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleBuyerBlocked(user)}
                              className={`px-3.5 py-2 rounded-xl disabled:opacity-50 border text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-all ${
                                isBlocked
                                  ? 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-800'
                                  : 'bg-rose-50 hover:bg-rose-100 border-rose-200 text-rose-800'
                              }`}
                            >
                              {isBlocked ? <UserCheck className="w-3.5 h-3.5" /> : <Ban className="w-3.5 h-3.5" />}
                              <span>{isBlocked ? 'Unblock Buyer' : 'Block Buyer'}</span>
                            </button>}
                            {user.role !== 'admin' && <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDeleteManagedUser(user)}
                              className="px-3.5 py-2 rounded-xl disabled:opacity-50 bg-white hover:bg-rose-50 border border-rose-200 text-rose-800 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-all"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete User</span>
                            </button>}
                            {user.role === 'rider' && <button
                              type="button"
                              disabled={isBusy || isVerified}
                              onClick={() => handleManagedUserDecision(user, true)}
                              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-xs transition-all"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>
                                {user.role === 'rider' ? 'Approve KYC' : 'Approve Account'}
                              </span>
                            </button>}
                            {user.role === 'rider' && <button
                              type="button"
                              disabled={isBusy || isRejected}
                              onClick={() => handleManagedUserDecision(user, false)}
                              className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 disabled:opacity-50 border border-rose-200 text-rose-800 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-all"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Reject</span>
                            </button>}
                          </div>
                        </div>

                        {user.role === 'buyer' ? (
                          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                            <div>
                              <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                                Country &amp; City
                              </span>
                              <span className="font-bold text-slate-800">
                                {[user.city, user.stateProvince, user.country]
                                  .filter(Boolean)
                                  .join(', ') || 'Not entered yet'}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                                Street Address &amp; Postal Code
                              </span>
                              <span className="font-bold text-slate-800">
                                {user.streetAddress || user.shippingAddress || 'Not entered yet'}
                                {user.aptSuite ? `, ${user.aptSuite}` : ''}
                                {user.postalCode ? ` (${user.postalCode})` : ''}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                                  Uploaded ID Document
                                </span>
                                <span className="font-mono font-bold text-slate-800 truncate block">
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
                                  className="px-2.5 py-1.5 rounded-lg bg-white border border-emerald-200 text-[11px] font-bold text-emerald-800 inline-flex items-center gap-1 cursor-pointer shrink-0"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>View</span>
                                </button>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                            <div>
                              <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                                City Hub &amp; Vehicle
                              </span>
                              <span className="font-bold text-slate-800">
                                {user.city || 'Hub Not Set'} ·{' '}
                                {user.vehicleModel || user.vehicleType || 'Motorcycle'}
                                {user.registrationPlate ? ` (${user.registrationPlate})` : ''}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                                CNIC Number
                              </span>
                              <span className="font-mono font-bold text-slate-800">
                                {user.cnicNumber || 'Not entered yet'}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                                Home Address
                              </span>
                              <span className="font-bold text-slate-800">
                                {user.homeAddress || 'Not entered yet'}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                                KYC Documents
                              </span>
                              <span className="font-mono text-[11px] font-bold text-slate-700 block truncate">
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
                className="space-y-5"
              >
                <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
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
                  <div className="px-4 py-2.5 rounded-2xl bg-slate-50 border border-slate-200/80 text-right shrink-0">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                      Registered Riders
                    </div>
                    <div className="font-mono text-lg font-extrabold text-slate-900 mt-0.5">
                      {firestoreRiders.length + riderKycList.length} Profiles
                    </div>
                  </div>
                </div>

                {firestoreRiders.length === 0 && riderKycList.length === 0 && (
                  <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-10 text-center space-y-2">
                    <Shield className="w-9 h-9 text-emerald-600 mx-auto" />
                    <h3 className="font-display text-lg font-extrabold text-slate-900">
                      No Rider KYC Applications Yet
                    </h3>
                    <p className="text-xs text-slate-600">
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
                      className="bg-white rounded-3xl border border-emerald-200 shadow-2xs p-6 sm:p-7 space-y-4"
                    >
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200/80">
                        <div className="flex items-start gap-3.5">
                          <div className="w-11 h-11 rounded-2xl liquid-glass-emerald text-white flex items-center justify-center font-display font-extrabold text-base shrink-0">
                            {(riderUser.fullName || riderUser.email || 'R').charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="font-display text-base sm:text-lg font-extrabold text-slate-900">
                                {riderUser.fullName || riderUser.email || 'Registered Rider'}
                              </h3>
                              <span className="px-2.5 py-0.5 rounded-lg bg-slate-100 font-mono text-xs font-bold text-slate-800">
                                CNIC: {riderUser.cnicNumber || 'Pending'}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg border text-[11px] font-extrabold ${
                                  isVerified
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                    : isRejected
                                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                                    : 'bg-amber-50 border-amber-200 text-amber-900'
                                }`}
                              >
                                {riderUser.verificationStatus}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-700 mt-1">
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

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setInspectedUser(riderUser)}
                            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-all"
                          >
                            <Eye className="w-3.5 h-3.5 text-emerald-700" />
                            <span>Details</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || isVerified}
                            onClick={() => handleManagedUserDecision(riderUser, true)}
                            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-xs transition-all"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Verify KYC</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || isRejected}
                            onClick={() => handleManagedUserDecision(riderUser, false)}
                            className="px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-50 border border-rose-300/80 text-rose-800 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-all"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Reject KYC</span>
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3">
                          <div className="font-extrabold text-emerald-800 uppercase text-[10px]">
                            CNIC Front
                          </div>
                          <div className="font-mono font-bold text-slate-800 truncate mt-0.5">
                            {riderUser.cnicFrontDataUrl ? <button type="button" onClick={() => setPreviewImageModal({ title: 'Rider KYC document', fileName: riderUser.cnicFrontName || 'Document', dataUrl: riderUser.cnicFrontDataUrl })}>{riderUser.cnicFrontName}</button> : riderUser.cnicFrontName || 'Not uploaded'}
                          </div>
                        </div>
                        <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3">
                          <div className="font-extrabold text-emerald-800 uppercase text-[10px]">
                            CNIC Back
                          </div>
                          <div className="font-mono font-bold text-slate-800 truncate mt-0.5">
                            {riderUser.cnicBackDataUrl ? <button type="button" onClick={() => setPreviewImageModal({ title: 'Rider KYC document', fileName: riderUser.cnicBackName || 'Document', dataUrl: riderUser.cnicBackDataUrl })}>{riderUser.cnicBackName}</button> : riderUser.cnicBackName || 'Not uploaded'}
                          </div>
                        </div>
                        <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3">
                          <div className="font-extrabold text-emerald-800 uppercase text-[10px]">
                            Driving License
                          </div>
                          <div className="font-mono font-bold text-slate-800 truncate mt-0.5">
                            {riderUser.licenseDataUrl ? <button type="button" onClick={() => setPreviewImageModal({ title: 'Rider KYC document', fileName: riderUser.licenseName || 'Document', dataUrl: riderUser.licenseDataUrl })}>{riderUser.licenseName}</button> : riderUser.licenseName || 'Not uploaded'}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {riderKycList.map((rider) => (
                  <div
                    key={rider.id}
                    className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-6 sm:p-7 space-y-5"
                  >
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200/80">
                      <div className="flex items-start gap-3.5">
                        <div className="w-11 h-11 rounded-2xl liquid-glass-emerald text-white flex items-center justify-center font-display font-extrabold text-base shrink-0">
                          {rider.fullName.charAt(0)}
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-display text-base sm:text-lg font-extrabold text-slate-900">
                              {rider.fullName}
                            </h3>
                            <span className="px-2.5 py-0.5 rounded-lg liquid-glass-subcard font-mono text-xs font-bold text-slate-900">
                              CNIC: {rider.cnicNumber}
                            </span>
                            {rider.status === 'verified' && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-300/80 text-[11px] font-extrabold text-emerald-900">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                KYC Verified
                              </span>
                            )}
                            {rider.status === 'rejected' && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-rose-500/15 border border-rose-300/80 text-[11px] font-extrabold text-rose-800">
                                <XCircle className="w-3.5 h-3.5 text-rose-600" />
                                KYC Rejected
                              </span>
                            )}
                            {rider.status === 'pending' && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-amber-500/15 border border-amber-300/80 text-[11px] font-extrabold text-amber-900">
                                <Clock className="w-3.5 h-3.5 text-amber-600" />
                                Pending KYC Review
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-700 mt-1">
                            <span>
                              <strong>Hub:</strong> {rider.cityHub}
                            </span>
                            <span>
                              <strong>Phone:</strong> {rider.phone}
                            </span>
                            <span>
                              <strong>Bike:</strong> {rider.vehicleModel} (
                              {rider.registrationPlate})
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setInspectedRiderKyc({
                              rider,
                              activeDocId: rider.documents[0].id,
                            })
                          }
                          className="px-3 py-2 rounded-xl liquid-glass-subcard hover:bg-white text-slate-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-all"
                        >
                          <Eye className="w-3.5 h-3.5 text-emerald-700" />
                          <span>Open All Documents</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleRiderKycDecision(rider.id, 'verified')
                          }
                          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-xs transition-all"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Verify KYC</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleRiderKycDecision(rider.id, 'rejected')
                          }
                          className="px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-300/80 text-rose-800 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-all"
                        >
                          <XCircle className="w-3.5 h-3.5" />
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
                          className="group rounded-2xl liquid-glass-subcard hover:bg-white/80 hover:border-emerald-400 p-3.5 cursor-pointer transition-all flex flex-col justify-between gap-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-extrabold text-slate-900 group-hover:text-emerald-800">
                              {doc.shortLabel}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-white/90 border border-emerald-200 text-[10px] font-bold text-emerald-800 inline-flex items-center gap-1">
                              <Eye className="w-3 h-3" />
                              Open
                            </span>
                          </div>

                          <div className="rounded-xl bg-slate-900 text-white p-2.5 font-mono text-[11px] space-y-0.5 shadow-inner">
                            <div className="text-[9px] uppercase tracking-wider text-emerald-300 truncate">
                              {doc.authority}
                            </div>
                            <div className="font-bold truncate">
                              {doc.docNumber}
                            </div>
                            <div className="text-[10px] text-slate-300 truncate">
                              Exp: {doc.expiryDate}
                            </div>
                          </div>

                          <div className="text-[11px] text-slate-600 truncate">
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
            {activeSection === 'order-history' && (
              <motion.section
                key="sec-order-history"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-5"
              >
                <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
                      <History className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Complete Audit Register</span>
                    </div>
                    <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900">
                        Master Customer Order &amp; Split Ledger History ({allAdminOrders.length})
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                      Read-only audit history of customer requests, rider amounts, PakWay 5% service fees, and totals. Open Details to inspect an order.
                    </p>
                  </div>
                  <div className="px-4 py-2.5 rounded-2xl bg-slate-50 border border-slate-200/80 text-right shrink-0">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                      Logged Orders
                    </div>
                    <div className="font-mono text-lg font-extrabold text-slate-900 mt-0.5">
                      {allAdminOrders.length} Total
                    </div>
                  </div>
                </div>

                {/* Column Header Strip */}
                <div className="hidden md:grid md:grid-cols-12 gap-4 px-6 py-3 rounded-2xl bg-slate-100/90 border border-slate-200/80 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  <div className="col-span-3">Order &amp; Customer</div>
                  <div className="col-span-2">Rider + 5% Split</div>
                  <div className="col-span-2">Grand Total</div>
                  <div className="col-span-2">Status</div>
                  <div className="col-span-3 text-right">
                    Details
                  </div>
                </div>

                <div className="space-y-3.5">
                  {allAdminOrders.length === 0 && (
                    <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-10 text-center space-y-2.5">
                      <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200/70 flex items-center justify-center mx-auto">
                        <History className="w-6 h-6 text-emerald-600" />
                      </div>
                      <div className="font-display text-base font-extrabold text-slate-900">
                        Master Order History is Empty
                      </div>
                      <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                        All demo orders have been cleared. Real customer orders will be logged here automatically.
                      </p>
                    </div>
                  )}
                  {allAdminOrders.map((order) => {
                    const {
                      hasFinalizedPrice,
                      riderTotalUSD,
                      pakwayFee5USD,
                      grandTotalUSD,
                      grandTotalPKR,
                    } = getOrderAmounts(order);
                    return (
                      <div
                        key={order.id} data-testid={`order-${order.id}`}
                        className="liquid-glass-card rounded-3xl p-4 sm:p-5 overflow-hidden"
                      >
                        <div className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white to-transparent" />
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                          <div className="md:col-span-3 min-w-0">
                            <span title={orderCustomerName(order)} className="inline-block max-w-full truncate px-2.5 py-0.5 rounded-lg bg-emerald-900 text-white font-mono text-xs font-extrabold">
                              {orderCustomerName(order)}
                            </span>
                            <div className="font-bold text-slate-900 text-xs mt-1 truncate">
                              {order.buyerCountry || 'Overseas'}
                            </div>
                            <div className="text-[11px] text-slate-600 line-clamp-1">
                              {order.title}
                            </div>
                          </div>

                          <div className="md:col-span-2 font-mono whitespace-nowrap">
                            {hasFinalizedPrice ? (
                              <>
                                <div className="font-bold text-slate-900 text-xs">
                                  Rider: ${riderTotalUSD.toFixed(2)}
                                </div>
                                <div className="text-[11px] font-extrabold text-emerald-800 mt-0.5">
                                  +5% Fee: ${pakwayFee5USD.toFixed(2)}
                                </div>
                              </>
                            ) : (
                              <span className="text-[11px] font-sans font-bold text-slate-600">
                                Pending Rider Quote
                              </span>
                            )}
                          </div>

                          <div className="md:col-span-2 font-mono whitespace-nowrap">
                            {hasFinalizedPrice ? (
                              <>
                                <div className="font-extrabold text-slate-900 text-xs sm:text-sm">
                                  ${grandTotalUSD.toFixed(2)} USD
                                </div>
                                <div className="text-[11px] font-bold text-emerald-800">
                                  PKR {grandTotalPKR.toLocaleString()}
                                </div>
                              </>
                            ) : (
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg bg-slate-200/80 border border-slate-300 font-sans text-[11px] font-bold text-slate-700">
                                No Price Added Yet
                              </span>
                            )}
                          </div>

                          <div className="md:col-span-2">
                            {renderCompactStatusBadge(order)}
                          </div>

                      <div className="md:col-span-3 flex items-center md:justify-end gap-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                setInspectedOrder({
                                  order,
                                  mode: 'history-detail',
                                })
                              }
                              className="px-2.5 py-1.5 rounded-xl liquid-glass-subcard hover:bg-white text-slate-800 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5 text-emerald-700" />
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
            {/* SECTION: ADMIN FIXED RIDER SERVICE FEE CONFIGURATION */}
            {/* ============================================================= */}
            {activeSection === 'rider-service-fee' && (
              <motion.section
                key="sec-rider-service-fee"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-5"
              >
                <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-6 sm:p-7">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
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

                    <div className="rounded-2xl bg-emerald-50 border border-emerald-200/80 px-4 py-3 text-left sm:text-right shrink-0">
                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800">
                        Active Admin Fee Policy
                      </div>
                      <div className="font-mono text-sm font-extrabold text-slate-900 mt-0.5">
                        Regular: $
                        {riderFeeConfig.regularPerOrderFeeUSD.toFixed(2)} · Extra: ${riderFeeConfig.extraFullDayFeeUSD.toFixed(2)}
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5">
                        Updated: {riderFeeConfig.updatedAt}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Form Card for Regular Per-Order & Extra Full-Day Price */}
                <form
                  onSubmit={handleSaveRiderServiceFeeConfig}
                  className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-6 sm:p-8 space-y-6"
                >
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {/* Tier 1: Regular Per-Order Rider Service Fee */}
                    <div className="rounded-2xl bg-slate-50/70 border border-slate-200/90 p-6 space-y-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/50 text-[11px] font-extrabold uppercase tracking-wider text-emerald-900">
                          Tier 1 · Standard Sourcing
                        </span>
                        <span className="font-mono text-xs font-bold text-slate-500">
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
                          Fixed rider fee charged for a standard single-bazaar
                          sourcing request per order.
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
                          className="w-full pl-9 pr-16 py-3 rounded-xl bg-slate-50/90 border border-emerald-900/20 focus:border-emerald-600 focus:bg-white font-mono text-lg font-extrabold text-slate-900 tabular-nums outline-none"
                        />
                        <span className="font-mono text-xs font-extrabold text-slate-500 absolute right-4 top-1/2 -translate-y-1/2">
                          USD / Order
                        </span>
                      </div>
                    </div>

                    {/* Tier 2: Extra Full-Day Rider Service Fee */}
                    <div className="rounded-2xl bg-slate-50/70 border border-slate-200/90 p-6 space-y-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/60 text-[11px] font-extrabold uppercase tracking-wider text-amber-900">
                          Tier 2 · Extended Multi-Shop Day
                        </span>
                        <span className="font-mono text-xs font-bold text-slate-500">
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
                          Fixed rider fee when sourcing requires a full day
                          across multiple shops, tailoring, or custom fitting.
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
                          onChange={(e) =>
                            setExtraFullDayFeeInput(e.target.value)
                          }
                          className="w-full pl-9 pr-16 py-3 rounded-xl bg-slate-50/90 border border-emerald-900/20 focus:border-emerald-600 focus:bg-white font-mono text-lg font-extrabold text-slate-900 tabular-nums outline-none"
                        />
                        <span className="font-mono text-xs font-extrabold text-slate-500 absolute right-4 top-1/2 -translate-y-1/2">
                          USD / Full Day
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-3 border-t border-emerald-900/10">
                    <div className="text-xs text-slate-600">
                      <strong className="text-slate-900">
                        How this works:
                      </strong>{' '}
                      Customers verify only the Product Price with the Rider and
                      click <strong>&ldquo;Product Price Final&rdquo;</strong>.
                      The Rider Service Fee is locked by Admin from these two
                      tiers.
                    </div>

                    <button
                      type="submit"
                      className="px-6 py-3.5 rounded-2xl liquid-glass-emerald hover:opacity-95 text-white font-display text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer shadow-md shrink-0"
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>Save Fixed Rider Service Fees</span>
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
                className="space-y-6"
              >
                {/* Header */}
                <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
                      <Tag className="w-3.5 h-3.5 text-emerald-600" />
                      <span>
                        Landing Page Article List Studio
                      </span>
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
                      className="px-4 py-3 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer transition-colors shadow-xs"
                    >
                      <Eye className="w-3.5 h-3.5 text-emerald-400" />
                      <span>View Live Landing Page</span>
                    </button>

                    <div className="px-4 py-3 rounded-2xl bg-emerald-50 border border-emerald-200/80 text-right shrink-0">
                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800">
                        Live Listed Articles
                      </div>
                      <div className="font-mono text-lg font-extrabold text-slate-900 mt-0.5">
                        {activeShopArticles.length} Active
                      </div>
                    </div>
                  </div>
                </div>

                {/* 2-Column Open Manual Article Form (Zero Preset Chips, Zero Shop Fields, Zero Photo Limits) */}
                <form
                  onSubmit={handleAddShopArticle}
                  className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-6 sm:p-8 space-y-6"
                >
                  {/* Form Top Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-5">
                    <div className="flex items-center gap-3.5">
                      <div className="w-11 h-11 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-xs shrink-0">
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
                          className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-extrabold cursor-pointer transition-colors"
                        >
                          Cancel Edit
                        </button>
                      )}
                      <span className="px-3.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-extrabold text-emerald-800">
                        100% Manual Input · Live Sync
                      </span>
                    </div>
                  </div>

                  {/* 2-Column Workspace: Left Manual Inputs (7 Cols) + Right Unlimited Photo Uploader & Live Preview (5 Cols) */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                    {/* LEFT COLUMN (7 Cols): 100% Manual Article Fields */}
                    <div className="lg:col-span-7 space-y-5">
                      {/* Card A: Article Identity & Custom Manual Tags */}
                      <div className="rounded-2xl bg-slate-50/70 border border-slate-200/90 p-5 sm:p-6 space-y-4">
                        <div className="flex items-center justify-between border-b border-slate-200/70 pb-2.5">
                          <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-900">
                            Step 1 · Article Title, Category &amp; Custom Tag
                          </span>
                          <span className="text-[11px] font-semibold text-slate-500">
                            Free Manual Typing (No Restrictions)
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          {/* Article Title / Name */}
                          <div className="sm:col-span-2 space-y-1.5">
                            <label
                              htmlFor="admin-article-title-input"
                              className="block text-xs font-extrabold text-slate-800"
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
                              className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200/90 focus:border-emerald-600 text-sm font-bold text-slate-900 outline-none transition-all"
                            />
                          </div>

                          {/* Article Category / Type (Pure Manual Input — No Preset Chips) */}
                          <div className="sm:col-span-2 space-y-1.5">
                            <label
                              htmlFor="admin-article-category-input"
                              className="block text-xs font-extrabold text-slate-800"
                            >
                              Article Category / Type (Manual Input)
                            </label>
                            <input
                              id="admin-article-category-input"
                              type="text"
                              placeholder="Type any custom category or product type (e.g. Luxury Bridal Couture, Leather Goods, etc.)"
                              value={newShopCategory}
                              onChange={(e) =>
                                setNewShopCategory(e.target.value)
                              }
                              className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200/90 focus:border-emerald-600 text-sm font-bold text-slate-900 outline-none transition-all"
                            />
                          </div>

                          {/* Custom Article Tag / Code / Badge (Pure Manual Input) */}
                          <div className="sm:col-span-2 space-y-1.5">
                            <label
                              htmlFor="admin-article-tag-input"
                              className="block text-xs font-extrabold text-slate-800"
                            >
                              Custom Article Tag / Code / Highlight Badge (Manual Input)
                            </label>
                            <input
                              id="admin-article-tag-input"
                              type="text"
                              placeholder="Type any custom tag or code (e.g. Article #PK-402 · Custom Size & Export Quality)"
                              value={newArticleName}
                              onChange={(e) =>
                                setNewArticleName(e.target.value)
                              }
                              className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200/90 focus:border-emerald-600 text-sm font-bold text-slate-900 outline-none transition-all"
                            />
                          </div>

                          {/* City & Rating Badge (Both Manual Inputs) */}
                          <div className="space-y-1.5">
                            <label
                              htmlFor="admin-article-city-input"
                              className="block text-xs font-extrabold text-slate-800"
                            >
                              Sourcing City / Hub (Manual Input)
                            </label>
                            <input
                              id="admin-article-city-input"
                              type="text"
                              placeholder="Type city (e.g. Lahore)"
                              value={newShopCity}
                              onChange={(e) => setNewShopCity(e.target.value)}
                              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200/90 focus:border-emerald-600 text-xs sm:text-sm font-bold text-slate-900 outline-none"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <label
                              htmlFor="admin-article-rating-input"
                              className="block text-xs font-extrabold text-slate-800"
                            >
                              Article Rating / Badge (Manual Input)
                            </label>
                            <input
                              id="admin-article-rating-input"
                              type="text"
                              placeholder="e.g. 5.0 or A+ Export"
                              value={newShopRating}
                              onChange={(e) => setNewShopRating(e.target.value)}
                              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200/90 focus:border-emerald-600 font-mono text-xs sm:text-sm font-bold text-slate-900 outline-none"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Card B: Article Pricing & Description */}
                      <div className="rounded-2xl bg-slate-50/70 border border-slate-200/90 p-5 sm:p-6 space-y-4">
                        <div className="flex items-center justify-between border-b border-slate-200/70 pb-2.5">
                          <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-900">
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
                              className="block text-xs font-extrabold text-slate-800"
                            >
                              Article Price in PKR (Manual Input)
                            </label>
                            <input
                              id="admin-article-price-pkr-input"
                              type="text"
                              placeholder="e.g. From Rs 8,500"
                              value={newShopPricePKR}
                              onChange={(e) =>
                                setNewShopPricePKR(e.target.value)
                              }
                              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200/90 focus:border-emerald-600 font-mono text-xs sm:text-sm font-bold text-slate-900 outline-none"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <label
                              htmlFor="admin-article-price-usd-input"
                              className="block text-xs font-extrabold text-slate-800"
                            >
                              International Price ($ USD / £ GBP)
                            </label>
                            <input
                              id="admin-article-price-usd-input"
                              type="text"
                              placeholder="e.g. ~$30 / £24"
                              value={newShopPriceUSD}
                              onChange={(e) =>
                                setNewShopPriceUSD(e.target.value)
                              }
                              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200/90 focus:border-emerald-600 font-mono text-xs sm:text-sm font-bold text-slate-900 outline-none"
                            />
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label
                            htmlFor="admin-article-desc-input"
                            className="block text-xs font-extrabold text-slate-800"
                          >
                            Article Details &amp; Specifications (Manual Input)
                          </label>
                          <textarea
                            id="admin-article-desc-input"
                            rows={3}
                            placeholder="Write any custom details about the article fabric, material quality, sizes, or specifications..."
                            value={newShopDescription}
                            onChange={(e) =>
                              setNewShopDescription(e.target.value)
                            }
                            className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200/90 focus:border-emerald-600 text-xs sm:text-sm text-slate-900 outline-none leading-relaxed"
                          />
                        </div>
                      </div>
                    </div>

                    {/* RIGHT COLUMN (5 Cols): Unrestricted Photo Uploader + Live Landing Card Preview */}
                    <div className="lg:col-span-5 space-y-5">
                      {/* Card C: Unlimited Custom Photo Uploader (No Fixed Presets) */}
                      <div className="rounded-2xl bg-slate-50/70 border border-slate-200/90 p-5 sm:p-6 space-y-4">
                        <div className="flex items-center justify-between border-b border-slate-200/70 pb-2.5">
                          <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-900">
                            Step 3 · Article Photo Upload
                          </span>
                          <span className="text-[11px] font-bold text-emerald-700">
                            Any Image / Unlimited
                          </span>
                        </div>

                        {/* Upload Dropzone */}
                        <label className="group block rounded-2xl border-2 border-dashed border-emerald-400/70 hover:border-emerald-600 bg-white hover:bg-emerald-50/50 p-5 text-center cursor-pointer transition-all">
                          <input
                            type="file"
                            accept="image/*"
                            onChange={handleShopImageUpload}
                            className="hidden"
                          />
                          {newShopImageUrl ? (
                            <div className="space-y-3">
                              <div className="relative aspect-[16/10] w-full rounded-xl overflow-hidden bg-slate-100 border border-emerald-200">
                                <img
                                  src={newShopImageUrl}
                                  alt="Uploaded Article Preview"
                                  className="w-full h-full object-cover"
                                />
                              </div>
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-bold text-emerald-950 truncate">
                                  {uploadedShopImageName ||
                                    'Custom Photo Attached'}
                                </span>
                                <span className="px-3 py-1 rounded-lg bg-emerald-600 text-white font-extrabold shrink-0">
                                  Click to Change Photo
                                </span>
                              </div>
                            </div>
                          ) : (
                            <div className="py-5 space-y-2.5">
                              <div className="w-12 h-12 rounded-2xl bg-emerald-600/10 border border-emerald-500/20 text-emerald-700 flex items-center justify-center mx-auto group-hover:scale-105 transition-transform">
                                <Upload className="w-5 h-5" />
                              </div>
                              <div className="space-y-1">
                                <div className="text-xs sm:text-sm font-extrabold text-slate-900">
                                  Click to Upload Any Article Photo
                                </div>
                                <p className="text-[11px] text-slate-500">
                                  Upload any JPG, PNG, or WEBP photo directly
                                  from your computer or phone (no preset limits)
                                </p>
                              </div>
                            </div>
                          )}
                        </label>

                        {/* Optional Direct Image URL Input + Clear Photo */}
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <label
                              htmlFor="admin-article-image-url-input"
                              className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-600"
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
                                className="text-[11px] font-extrabold text-rose-600 hover:text-rose-700 cursor-pointer"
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
                            className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200/90 focus:border-emerald-600 text-xs text-slate-800 outline-none"
                          />
                        </div>
                      </div>

                      {/* Live Landing Page Article Card Preview */}
                      <div className="rounded-2xl bg-slate-900 text-white p-5 space-y-3.5 border border-slate-800 shadow-xs">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-extrabold uppercase tracking-wider text-emerald-400">
                            Live Landing Page Article Card
                          </span>
                          <span className="px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300 font-semibold">
                            {newShopCity || 'Lahore'} · ★ {newShopRating || '5.0'}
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
                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-400 truncate">
                            {newShopCategory.trim() || 'Custom Article Category (Manual)'}
                          </div>
                          <div className="text-base font-extrabold text-white truncate">
                            {newShopName.trim() || 'Your Article Title Will Appear Here'}
                          </div>
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-xs font-semibold text-emerald-300 max-w-full">
                            <Tag className="w-3 h-3 shrink-0" />
                            <span className="truncate">
                              {newArticleName.trim() || 'Custom Tag / Article Code'}
                            </span>
                          </div>
                        </div>

                        <div className="pt-2.5 border-t border-slate-800 flex items-center justify-between gap-2 text-[11px] font-mono">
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
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-5 border-t border-slate-200/80">
                    <div className="text-xs text-slate-600">
                      Your manually entered{' '}
                      <strong className="text-slate-900">
                        Article Title, Custom Category, Tag, Price &amp; Photo
                      </strong>{' '}
                      sync immediately to the Landing Page.
                    </div>
                    <button
                      type="submit"
                      className="px-6 py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-display text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer shadow-sm shrink-0 transition-colors"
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
                      <p className="text-xs font-semibold text-slate-500 mt-0.5">
                        Only the articles listed below are shown on the Landing Page. Removing an article deletes it immediately.
                      </p>
                    </div>

                    {activeShopArticles.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearAllShopArticles}
                        className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors self-start sm:self-auto shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove All Articles</span>
                      </button>
                    )}
                  </div>

                  {activeShopArticles.length === 0 ? (
                    <div className="rounded-3xl bg-white border border-slate-200/90 p-10 text-center space-y-2.5 shadow-2xs">
                      <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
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
                          key={article.id} data-testid={`article-${article.id}`}
                          className="rounded-3xl bg-white border border-slate-200/90 hover:border-emerald-300 p-5 flex flex-col justify-between gap-4 shadow-2xs transition-all"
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
                              className="w-24 h-24 rounded-2xl object-cover shrink-0 border border-slate-200 bg-slate-100"
                            />
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700 truncate">
                                  {article.category || 'Featured Article'}
                                </span>
                                <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-800 shrink-0">
                                  {article.city || 'Lahore'} · ★{' '}
                                  {article.rating || '5.0'}
                                </span>
                              </div>

                              <h4 className="font-display text-base font-extrabold text-slate-900 truncate">
                                {article.shopName}
                              </h4>

                              {article.articleName && (
                                <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-[11px] font-bold text-emerald-900 max-w-full">
                                  <Tag className="w-3 h-3 text-emerald-700 shrink-0" />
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

                          <div className="pt-2.5 border-t border-slate-200/80 flex items-center justify-between gap-3">
                            <div className="font-mono text-xs font-extrabold text-slate-900">
                              {article.pricePKR}{' '}
                              <span className="text-slate-500 font-normal">
                                ({article.priceUSD})
                              </span>
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  handleStartEditShopArticle(article)
                                }
                                className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                              >
                                <span>Edit Article</span>
                              </button>

                              <button
                                type="button"
                                onClick={() =>
                                  handleDeleteShopArticle(article)
                                }
                                className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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
            className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
            onClick={() => setInspectedOrder(null)}
          >
            <motion.div
              initial={{ scale: 0.97, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.97, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-7xl max-h-[94vh] flex flex-col rounded-3xl bg-white overflow-hidden shadow-2xl border border-slate-200"
            >
              {/* Fixed Top Executive Bar */}
              <div className="px-6 py-4 bg-white border-b border-slate-200/90 flex items-center justify-between gap-4 shrink-0">
                <div className="flex items-center gap-3.5 min-w-0">
                  <span title={orderCustomerName(inspectedOrder.order)} className="px-3 py-1.5 rounded-xl bg-emerald-950 text-white font-mono text-xs font-extrabold tracking-tight shrink-0 max-w-[45%] truncate">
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
                    className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Scrollable Body */}
              <div className="p-5 sm:p-6 overflow-y-auto flex-1 space-y-5 bg-slate-50/80">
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
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                        <div className="rounded-2xl bg-white border border-slate-200/90 px-4 py-3 shadow-2xs">
                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                            Customer &amp; Country
                          </div>
                          <div className="text-sm font-extrabold text-slate-900 break-words mt-0.5">
                            {delivery.fullName}
                          </div>
                          <div className="text-xs font-semibold text-emerald-700 break-words">
                            {delivery.country}
                          </div>
                        </div>

                        <div className="rounded-2xl bg-white border border-slate-200/90 px-4 py-3 shadow-2xs">
                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                            Sourcing Hub &amp; Volume
                          </div>
                          <div className="text-sm font-extrabold text-slate-900 mt-0.5">
                            {productList.length}{' '}
                            {productList.length === 1 ? 'Product' : 'Products'}
                          </div>
                          <div className="text-xs font-semibold text-slate-500 break-words leading-relaxed">
                            Total Qty: {inspectedOrder.order.quantity} · Lahore Hub
                          </div>
                        </div>

                        <div className="rounded-2xl bg-white border border-slate-200/90 px-4 py-3 shadow-2xs">
                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                            Auto Rider Service Tier
                          </div>
                          <div className="font-mono text-sm font-extrabold text-slate-900 mt-0.5">
                            ${displayRiderFeeUSD.toFixed(2)} USD
                          </div>
                          <div className="text-xs font-semibold text-emerald-700 truncate">
                            {isMultiItemTier
                              ? 'Extra Tier (2+ Items)'
                              : 'Regular Tier (1 Item)'}
                          </div>
                        </div>

                        <div className="rounded-2xl bg-white border border-slate-200/90 px-4 py-3 shadow-2xs">
                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                            Rider Product Quote
                          </div>
                          <div className="font-mono text-sm font-extrabold text-slate-900 mt-0.5">
                            {hasFinalizedPrice
                              ? `$${prodUSD.toFixed(2)} USD`
                              : 'Pending Quote'}
                          </div>
                          <div className="text-xs font-semibold text-slate-500 break-words leading-relaxed">
                            {hasFinalizedPrice
                              ? `Total: $${grandTotalUSD.toFixed(2)} (PKR ${grandTotalPKR.toLocaleString()})`
                              : 'Rider will quote on portal'}
                          </div>
                        </div>
                      </div>

                      {/* Balanced 2-Column Side-by-Side Layout (md:grid-cols-12) */}
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch">
                        {/* LEFT COLUMN (7 COLS): REQUESTED PRODUCT SPECIFICATION SHEET */}
                        <div className="md:col-span-7 rounded-2xl bg-white border border-slate-200/90 shadow-2xs overflow-hidden flex flex-col justify-between">
                          <div>
                            {/* Section Header Bar */}
                            <div className="px-5 py-3.5 bg-slate-50/90 border-b border-slate-200/80 flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <div className="w-7 h-7 rounded-lg bg-emerald-600/10 border border-emerald-500/20 text-emerald-700 flex items-center justify-center shrink-0">
                                  <ShoppingBag className="w-3.5 h-3.5" />
                                </div>
                                <span className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                                  1. Requested Product Specifications
                                </span>
                              </div>
                              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-extrabold text-emerald-800">
                                {productList.length}{' '}
                                {productList.length === 1 ? 'Item' : 'Items'} · Lahore
                              </span>
                            </div>

                            {/* Product Items List */}
                            <div className="p-5 space-y-5 divide-y divide-slate-200/70">
                              {productList.map((item, i) => (
                                <div
                                  key={item.id || i}
                                  className={i > 0 ? 'pt-5 space-y-3.5' : 'space-y-3.5'}
                                >
                                  {/* Item Title Row */}
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2.5">
                                      <span className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white font-mono text-xs font-extrabold">
                                        Item #{i + 1}
                                      </span>
                                      <span className="font-display text-base font-extrabold text-slate-900 break-words">
                                        {item.title || 'Custom Product'}
                                      </span>
                                    </div>
                                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200/80 font-mono text-[11px] font-bold text-slate-600">
                                      {hasFinalizedPrice
                                        ? `Finalized: $${prodUSD.toFixed(2)} USD`
                                        : 'Awaiting Rider Final Price'}
                                    </span>
                                  </div>

                                  {item.priceKnown && typeof item.estimatedPriceUSD === 'number' && (
                                    <div className="text-sm font-bold text-emerald-800 break-words">
                                      Buyer&apos;s estimated product price: ${formatSourceRequestPrice(item.estimatedPriceUSD)} USD
                                    </div>
                                  )}

                                  {/* Crisp 2x2 Aligned Specification Grid (Zero Truncation) */}
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                                        Product Type
                                      </div>
                                      <div className="text-sm font-extrabold text-emerald-900 mt-0.5 break-words leading-relaxed">
                                        {item.productType || 'Custom'}
                                      </div>
                                    </div>

                                    <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                                        Product Name
                                      </div>
                                      <div className="text-sm font-extrabold text-slate-900 mt-0.5 break-words leading-relaxed">
                                        {item.title}
                                      </div>
                                    </div>

                                    <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                                        Sourcing City
                                      </div>
                                      <div className="text-sm font-extrabold text-emerald-800 mt-0.5 flex items-center gap-1 break-words">
                                        <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                        <span>Lahore Only</span>
                                      </div>
                                    </div>

                                    <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                                        Quantity
                                      </div>
                                      <div className="font-mono text-sm font-extrabold text-slate-900 mt-0.5 break-words">
                                        {item.quantity}{' '}
                                        {item.quantity === 1 ? 'Unit' : 'Units'}
                                      </div>
                                    </div>
                                  </div>

                                  {/* Proper Product Detail & Specifications */}
                                  <div className="px-4 py-3 rounded-xl bg-slate-50/90 border border-slate-200/80 space-y-1">
                                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                                      Product Details &amp; Custom Specifications
                                    </div>
                                    <p className="text-sm font-semibold text-slate-800 leading-7 break-words whitespace-pre-wrap">
                                      {item.details || 'Standard market sourcing specification.'}
                                    </p>
                                  </div>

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
                                      className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-emerald-50/80 hover:bg-emerald-50 border border-emerald-200 cursor-pointer transition-all group"
                                    >
                                      <div className="flex items-center gap-3 min-w-0">
                                        {item.sourceImage.dataUrl ? (
                                          <img
                                            src={item.sourceImage.dataUrl}
                                            alt={item.sourceImage.name}
                                            className="w-12 h-12 rounded-xl object-cover border border-emerald-300 shrink-0"
                                          />
                                        ) : (
                                          <div className="w-12 h-12 rounded-xl bg-emerald-100 flex items-center justify-center text-emerald-700 shrink-0">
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
                                        className="px-3 py-1.5 rounded-xl bg-emerald-600 group-hover:bg-emerald-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 cursor-pointer shadow-2xs"
                                      >
                                        <Eye className="w-3.5 h-3.5" />
                                        <span>View Photo</span>
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200/70 text-xs font-medium text-slate-500 flex items-center justify-between">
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
                          <div className="px-5 py-3 bg-emerald-50/60 border-t border-emerald-100 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-emerald-900">
                            <span className="font-bold">
                              Shared with Lahore Riders:
                            </span>
                            <span className="font-semibold text-emerald-700">
                              Product Type, Specification, Price Estimate &amp; Reference Photo Only
                            </span>
                          </div>
                        </div>

                        {/* RIGHT COLUMN (5 COLS): INTERNATIONAL DELIVERY ADDRESS & RECIPIENT SHEET */}
                        <div className="md:col-span-5 rounded-2xl bg-white border border-slate-200/90 shadow-2xs overflow-hidden flex flex-col justify-between">
                          <div>
                            {/* Section Header Bar */}
                            <div className="px-5 py-3.5 bg-slate-50/90 border-b border-slate-200/80 flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <div className="w-7 h-7 rounded-lg bg-emerald-600/10 border border-emerald-500/20 text-emerald-700 flex items-center justify-center shrink-0">
                                  <MapPin className="w-3.5 h-3.5" />
                                </div>
                                <span className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                                  2. Delivery Address Sheet
                                </span>
                              </div>
                              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-extrabold text-emerald-800">
                                {delivery.country}
                              </span>
                            </div>

                            {/* Structured Address Grid */}
                            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                                  Recipient Full Name
                                </div>
                                <div className="text-sm font-extrabold text-slate-900 mt-0.5 break-words leading-relaxed">
                                  {delivery.fullName}
                                </div>
                              </div>

                              <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                                  WhatsApp / Phone
                                </div>
                                <div className="font-mono text-sm font-extrabold text-emerald-800 mt-0.5 break-words leading-relaxed">
                                  {delivery.phone}
                                </div>
                              </div>

                              <div className="sm:col-span-2 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                                  Street Address &amp; House No.
                                </div>
                                <div className="text-sm font-bold text-slate-900 mt-0.5 break-words whitespace-pre-wrap leading-relaxed">
                                  {delivery.streetAddress}
                                </div>
                              </div>

                              <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                                  Apt / Suite / Unit
                                </div>
                                <div className="text-sm font-bold text-slate-900 mt-0.5 break-words leading-relaxed">
                                  {delivery.aptSuite || '—'}
                                </div>
                              </div>

                              <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                                  City &amp; State
                                </div>
                                <div className="text-sm font-bold text-slate-900 mt-0.5 break-words leading-relaxed">
                                  {delivery.city}
                                  {delivery.stateProvince
                                    ? `, ${delivery.stateProvince}`
                                    : ''}
                                </div>
                              </div>

                              <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                                  Postal / ZIP Code
                                </div>
                                <div className="font-mono text-sm font-extrabold text-slate-900 mt-0.5 break-words">
                                  {delivery.postalCode}
                                </div>
                              </div>

                              <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                                  Destination Country
                                </div>
                                <div className="text-sm font-extrabold text-emerald-800 mt-0.5 break-words leading-relaxed">
                                  {delivery.country}
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* Privacy Notice Footer inside Right Card */}
                          <div className="px-5 py-3 bg-slate-50 border-t border-slate-200/80 flex items-center justify-between text-[11px] text-slate-600">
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
                      <div className="md:col-span-7 rounded-2xl bg-white border border-slate-200/90 p-5 space-y-2.5 text-xs shadow-2xs">
                        <div className="font-extrabold uppercase tracking-wider text-slate-800 border-b border-slate-100 pb-2">
                          3. Financial Split (Rider Ledger vs PakWay 5% Ledger)
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-600">
                            1. Market Product Amount:
                          </span>
                          <span className="font-mono font-bold text-slate-900">
                            ${prodUSD.toFixed(2)} USD
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-600">
                            2. Fixed Rider Service Fee:
                          </span>
                          <span className="font-mono font-bold text-slate-900">
                            +${riderFeeUSD.toFixed(2)} USD
                          </span>
                        </div>
                        <div className="flex justify-between pt-2 border-t border-slate-100 font-bold text-slate-900">
                          <span>Rider payable amount:</span>
                          <span className="font-mono">
                            ${riderTotalUSD.toFixed(2)} (PKR{' '}
                            {riderTotalPKR.toLocaleString()})
                          </span>
                        </div>
                        <div className="flex justify-between font-bold text-emerald-700">
                          <span>3. PakWay 5% Service Fee Ledger:</span>
                          <span className="font-mono">
                            +${pakwayFee5USD.toFixed(2)} (PKR{' '}
                            {pakwayFee5PKR.toLocaleString()})
                          </span>
                        </div>
                        <div className="flex justify-between pt-2 border-t border-slate-200 text-sm font-extrabold text-slate-900">
                          <span>Grand Total Escrow:</span>
                          <span className="font-mono text-emerald-800">
                            ${grandTotalUSD.toFixed(2)} (PKR{' '}
                            {grandTotalPKR.toLocaleString()})
                          </span>
                        </div>
                      </div>

                      <div className="md:col-span-5 rounded-2xl bg-slate-900 text-white p-5 space-y-3 font-mono text-xs flex flex-col justify-between">
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
                            <span className="text-emerald-400 font-bold">
                              {inspectedOrder.order.paymentMethod === 'stripe' ||
                              inspectedOrder.order.stripePaymentIntentId
                                ? 'STRIPE CARD ESCROW RECEIPT'
                                : 'BANK TRANSFER ESCROW RECEIPT'}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 text-[10px]">
                              {ss ? 'Receipt Attached' : 'Awaiting Receipt'}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-400">File:</span>
                            <span className="text-white truncate max-w-[180px]">
                              {ss?.name || 'No screenshot uploaded yet'}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-400">
                              {inspectedOrder.order.stripePaymentIntentId ? 'Stripe Intent:' : 'Bank Ref:'}
                            </span>
                            <span className="text-emerald-300 font-bold truncate max-w-[200px]">
                              {inspectedOrder.order.stripePaymentIntentId
                                ? `${inspectedOrder.order.stripePaymentIntentId} (${inspectedOrder.order.stripeCardBrand || 'CARD'} •••• ${inspectedOrder.order.stripeCardLast4 || '****'})`
                                : inspectedOrder.order.bankRefNumber || 'Pending Deposit'}
                            </span>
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
                            className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-sans text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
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
              <div className="px-6 py-4 bg-white border-t border-slate-200/90 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setInspectedOrder(null)}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-extrabold text-slate-700 cursor-pointer transition-colors"
                >
                  Close Window
                </button>
                {inspectedOrder.mode !== 'history-detail' && ['Vendor Receipt Uploaded', 'Vendor Details Sent to Admin'].includes(inspectedOrder.order.status) ? (
                  <span className="rounded-xl bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">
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
                    className="px-4 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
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
                      className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-sm transition-colors"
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
                      className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-sm transition-colors"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Mark Delivered ✓</span>
                    </button>
                  ) : inspectedOrder.order.status === 'Delivered' ? (
                    <span className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-extrabold inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Order Completed ✓</span>
                    </span>
                  ) : inspectedOrder.order.status === 'Approved - Live in Rider Marketplace' ? (
                    <span className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-extrabold inline-flex items-center gap-1.5">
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
                      className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-sm transition-colors"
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
            className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-md flex items-center justify-center p-4"
            onClick={() => setInspectedRiderKyc(null)}
          >
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-3xl liquid-glass-panel bg-white/85 overflow-hidden"
            >
              <div className="px-6 py-4 bg-white/70 border-b border-emerald-900/10 flex items-center justify-between gap-4 shrink-0">
                <div>
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800">
                    Pakistan Rider KYC Document Inspector
                  </span>
                  <h3 className="font-display text-lg font-extrabold text-slate-900">
                    {inspectedRiderKyc.rider.fullName} — CNIC:{' '}
                    {inspectedRiderKyc.rider.cnicNumber}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectedRiderKyc(null)}
                  className="p-2 rounded-xl liquid-glass-subcard text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 overflow-y-auto flex-1 space-y-5">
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
                        className={`p-3 rounded-2xl text-left transition-all cursor-pointer ${
                          isSelected
                            ? 'liquid-glass-emerald text-white'
                            : 'liquid-glass-subcard text-slate-900 hover:bg-white'
                        }`}
                      >
                        <div className="text-xs font-extrabold truncate">
                          {doc.shortLabel}
                        </div>
                        <div
                          className={`font-mono text-[10px] truncate mt-0.5 ${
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
                    <div className="rounded-2xl bg-slate-900 text-white p-6 border border-slate-800 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-700 pb-3">
                        <div>
                          <div className="text-[10px] font-mono uppercase tracking-widest text-emerald-400">
                            {activeDoc.authority}
                          </div>
                          <h4 className="font-display text-lg font-extrabold text-white">
                            {activeDoc.label}
                          </h4>
                        </div>
                        <span className="px-3 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/30 font-mono text-xs font-bold text-emerald-300">
                          {activeDoc.docNumber}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                        <div>
                          <div className="text-slate-400 text-[10px] uppercase">
                            Full Name
                          </div>
                          <div className="font-bold text-white mt-0.5">
                            {inspectedRiderKyc.rider.fullName}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400 text-[10px] uppercase">
                            Father Name
                          </div>
                          <div className="font-bold text-white mt-0.5">
                            {inspectedRiderKyc.rider.fatherName}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400 text-[10px] uppercase">
                            Validity
                          </div>
                          <div className="font-mono font-bold text-emerald-300 mt-0.5">
                            {activeDoc.issueDate} → {activeDoc.expiryDate}
                          </div>
                        </div>
                      </div>

                      <div className="p-3.5 rounded-xl bg-slate-800/90 border border-slate-700 text-xs text-slate-200 flex items-center justify-between gap-4">
                        <span>{activeDoc.notes}</span>
                        <QrCode className="w-8 h-8 text-emerald-400 shrink-0" />
                      </div>
                    </div>
                  );
                })()}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs liquid-glass-subcard p-4 rounded-2xl">
                  <div>
                    <strong>Home Address:</strong>{' '}
                    {inspectedRiderKyc.rider.homeAddress}
                  </div>
                  <div>
                    <strong>Assigned Hub:</strong>{' '}
                    {inspectedRiderKyc.rider.cityHub}
                  </div>
                  <div>
                    <strong>Phone &amp; Email:</strong>{' '}
                    {inspectedRiderKyc.rider.phone} ·{' '}
                    {inspectedRiderKyc.rider.email}
                  </div>
                  <div>
                    <strong>Vehicle &amp; Plate:</strong>{' '}
                    {inspectedRiderKyc.rider.vehicleModel} (
                    {inspectedRiderKyc.rider.registrationPlate})
                  </div>
                </div>
              </div>

              <div className="px-6 py-4 bg-white/75 border-t border-emerald-900/10 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setInspectedRiderKyc(null)}
                  className="px-4 py-2 rounded-xl liquid-glass-subcard text-xs font-bold text-slate-800 cursor-pointer"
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
                    className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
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
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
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
            className="fixed inset-0 z-[60] bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4"
            onClick={() => setPreviewImageModal(null)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-3xl rounded-3xl bg-white shadow-2xl border border-emerald-300 overflow-hidden"
            >
              <div className="px-6 py-4 bg-emerald-950 text-white flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-300">
                    {previewImageModal.subtitle || 'Attached Image Viewer'}
                  </div>
                  <div className="font-display text-base font-extrabold truncate">
                    {previewImageModal.title} — {previewImageModal.fileName}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewImageModal(null)}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-6 bg-slate-900 flex items-center justify-center max-h-[75vh] overflow-auto">
                {previewImageModal.dataUrl ? (
                  previewImageModal.dataUrl.startsWith('data:application/pdf') ? (
                    <iframe
                      src={previewImageModal.dataUrl}
                      title={previewImageModal.fileName}
                      className="w-full h-[68vh] rounded-2xl bg-white border border-white/20"
                    />
                  ) : (
                    <img
                      src={previewImageModal.dataUrl}
                      alt={previewImageModal.fileName}
                      className="max-w-full max-h-[68vh] rounded-2xl object-contain border border-white/20 shadow-xl"
                    />
                  )
                ) : (
                  <div className="py-16 text-center text-slate-300 space-y-2">
                    <ImageIcon className="w-12 h-12 text-emerald-400 mx-auto" />
                    <div className="text-sm font-bold">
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
            className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setInspectedUser(null)}
          >
            <motion.div
              initial={{ scale: 0.96, opacity: 0, y: 12 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.96, opacity: 0, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-3xl max-h-[90vh] rounded-3xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col"
            >
              {/* Modal Header */}
              <div className="px-6 py-5 bg-emerald-950 text-white flex items-start justify-between gap-4 shrink-0">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-[11px] font-extrabold uppercase tracking-wider text-emerald-200">
                      {inspectedUser.role} Account
                    </span>
                    <span className="px-2.5 py-0.5 rounded-lg bg-white/10 text-[11px] font-bold text-slate-200">
                      {inspectedUser.role === 'buyer'
                        ? inspectedUser.isBlocked ? 'Blocked · buyer access disabled' : 'Active · No Admin approval required'
                        : inspectedUser.verificationStatus}
                    </span>
                    <span className="text-[11px] font-semibold text-emerald-300">
                      {inspectedUser.sessionStatus === 'online' ? '● Online' : '○ Offline'}
                    </span>
                  </div>
                  <h3 className="font-display text-xl sm:text-2xl font-extrabold truncate">
                    {inspectedUser.fullName || inspectedUser.email || 'Registered User'}
                  </h3>
                  <div className="font-mono text-[11px] text-slate-300 truncate">
                    UID: {inspectedUser.uid} · Email: {inspectedUser.email || '—'}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setInspectedUser(null)}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-6 overflow-y-auto space-y-5 text-xs sm:text-sm">
                {/* Basic Identity & Contact */}
                <div className="rounded-2xl bg-slate-50 border border-slate-200/90 p-5 space-y-3">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800">
                    1. Identity &amp; Contact Information
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div>
                      <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                        Full Name
                      </span>
                      <span className="font-bold text-slate-900">
                        {inspectedUser.fullName || 'Not provided yet'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                        Email Address
                      </span>
                      <span className="font-bold text-slate-900 break-all">
                        {inspectedUser.email || 'Not provided yet'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                        Phone / WhatsApp Number
                      </span>
                      <span className="font-mono font-bold text-slate-900">
                        {inspectedUser.phone || 'Not provided yet'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                        Profile Status
                      </span>
                      <span className="font-bold text-slate-900">
                        {inspectedUser.profileCompleted ? 'Completed' : 'Incomplete'} ·{' '}
                        {inspectedUser.role === 'buyer' ? 'Active Buyer' : inspectedUser.verificationStatus}
                      </span>
                    </div>
                  </div>
                </div>

                {inspectedUser.role === 'buyer' ? (
                  <>
                    {/* Buyer Delivery Address Breakdown */}
                    <div className="rounded-2xl bg-slate-50 border border-slate-200/90 p-5 space-y-3">
                      <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800">
                        2. International Delivery Address
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
                        <div>
                          <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                            Street Address
                          </span>
                          <span className="font-bold text-slate-900">
                            {inspectedUser.streetAddress || 'Not entered yet'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                            Apt / Suite / House
                          </span>
                          <span className="font-bold text-slate-900">
                            {inspectedUser.aptSuite || '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                            City
                          </span>
                          <span className="font-bold text-slate-900">
                            {inspectedUser.city || 'Not entered yet'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                            State / County / Province
                          </span>
                          <span className="font-bold text-slate-900">
                            {inspectedUser.stateProvince || 'Not entered yet'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                            Postal / ZIP Code
                          </span>
                          <span className="font-mono font-bold text-slate-900">
                            {inspectedUser.postalCode || 'Not entered yet'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                            Destination Country
                          </span>
                          <span className="font-bold text-slate-900">
                            {inspectedUser.country || 'Not entered yet'}
                          </span>
                        </div>
                      </div>
                      {inspectedUser.shippingAddress && (
                        <div className="pt-2 border-t border-slate-200/80 text-xs">
                          <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                            Full Formatted Shipping Address
                          </span>
                          <span className="font-semibold text-slate-800">
                            {inspectedUser.shippingAddress}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Buyer Identity Document */}
                    <div className="rounded-2xl bg-slate-50 border border-slate-200/90 p-5 space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800">
                            3. Uploaded Identity Verification Document
                          </div>
                          <div className="font-mono text-xs font-bold text-slate-700 mt-0.5">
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
                            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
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
                            className="w-full h-72 rounded-2xl border border-slate-200 bg-white"
                          />
                        ) : (
                          <div className="rounded-2xl bg-slate-900 p-3 flex items-center justify-center">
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
                              className="max-h-72 rounded-xl object-contain cursor-zoom-in"
                            />
                          </div>
                        )
                      ) : (
                        <div className="p-4 rounded-xl bg-white border border-slate-200 text-xs text-slate-500">
                          User has not uploaded a passport or government ID image yet.
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    {/* Rider KYC & Vehicle Details */}
                    <div className="rounded-2xl bg-slate-50 border border-slate-200/90 p-5 space-y-3">
                      <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800">
                        2. Rider Hub, CNIC &amp; Vehicle Details
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
                        <div>
                          <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                            Assigned City Hub
                          </span>
                          <span className="font-bold text-slate-900">
                            {inspectedUser.city || 'Hub Not Set'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                            CNIC Number
                          </span>
                          <span className="font-mono font-bold text-slate-900">
                            {inspectedUser.cnicNumber || 'Not entered yet'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                            Vehicle &amp; Plate
                          </span>
                          <span className="font-bold text-slate-900">
                            {inspectedUser.vehicleModel || inspectedUser.vehicleType || 'Motorcycle'}
                            {inspectedUser.registrationPlate
                              ? ` (${inspectedUser.registrationPlate})`
                              : ''}
                          </span>
                        </div>
                        <div className="sm:col-span-2 lg:col-span-3">
                          <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                            Home Address
                          </span>
                          <span className="font-bold text-slate-900">
                            {inspectedUser.homeAddress || 'Not entered yet'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-2xl bg-slate-50 border border-slate-200/90 p-5 space-y-3">
                      <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800">
                        3. Submitted KYC Document Files
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div className="p-3 rounded-xl bg-white border border-slate-200">
                          <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                            CNIC Front
                          </span>
                          <span className="font-mono font-bold text-slate-800 break-all">
                            {inspectedUser.cnicFrontDataUrl ? <button type="button" onClick={() => setPreviewImageModal({ title: 'Rider KYC document', fileName: inspectedUser.cnicFrontName || 'Document', dataUrl: inspectedUser.cnicFrontDataUrl })}>{inspectedUser.cnicFrontName}</button> : inspectedUser.cnicFrontName || 'Not uploaded'}
                          </span>
                        </div>
                        <div className="p-3 rounded-xl bg-white border border-slate-200">
                          <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                            CNIC Back
                          </span>
                          <span className="font-mono font-bold text-slate-800 break-all">
                            {inspectedUser.cnicBackDataUrl ? <button type="button" onClick={() => setPreviewImageModal({ title: 'Rider KYC document', fileName: inspectedUser.cnicBackName || 'Document', dataUrl: inspectedUser.cnicBackDataUrl })}>{inspectedUser.cnicBackName}</button> : inspectedUser.cnicBackName || 'Not uploaded'}
                          </span>
                        </div>
                        <div className="p-3 rounded-xl bg-white border border-slate-200">
                          <span className="text-[10px] font-extrabold uppercase text-slate-400 block">
                            Driving License
                          </span>
                          <span className="font-mono font-bold text-slate-800 break-all">
                            {inspectedUser.licenseDataUrl ? <button type="button" onClick={() => setPreviewImageModal({ title: 'Rider KYC document', fileName: inspectedUser.licenseName || 'Document', dataUrl: inspectedUser.licenseDataUrl })}>{inspectedUser.licenseName}</button> : inspectedUser.licenseName || 'Not uploaded'}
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
                  <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => setInspectedUser(null)}
                      className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-xs font-extrabold text-slate-700 cursor-pointer transition-colors"
                    >
                      Close Window
                    </button>

                    {inspectedUser.role === 'buyer' && (
                      <button
                        type="button"
                        disabled={modalBusy}
                        onClick={() => void handleToggleBuyerBlocked(inspectedUser)}
                        className={`px-5 py-2.5 rounded-xl disabled:opacity-50 border text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                          inspectedUser.isBlocked
                            ? 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-800'
                            : 'bg-rose-50 hover:bg-rose-100 border-rose-200 text-rose-800'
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
                        className="px-4 py-2.5 rounded-xl disabled:opacity-50 bg-white hover:bg-rose-50 border border-rose-200 text-rose-800 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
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
                        className="px-4 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 disabled:opacity-50 border border-rose-200 text-rose-800 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>Reject Account</span>
                      </button>
                      <button
                        type="button"
                        disabled={modalBusy || modalVerified}
                        onClick={() => handleManagedUserDecision(inspectedUser, true)}
                        className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-sm transition-colors"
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
    </div>
  );
};
