import {
  confirmBuyerOrderDeal,
  sendOrderChatMessage,
  submitBuyerDepositProof,
} from '../services/firestoreSync.ts';
import { submitBuyerStripePaymentProof } from '../services/stripeSync.ts';
import { confirmParcelReceived } from '../services/orderFulfillment.ts';
import { auth } from '../firebase.ts';
import { StripeCardCheckout, StripeConfirmedMeta } from './StripeCardCheckout.tsx';
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ShoppingBag,
  Plus,
  Trash2,
  Clock,
  CheckCircle2,
  Upload,
  UserCheck,
  Building2,
  MapPin,
  LogOut,
  ShieldCheck,
  DollarSign,
  X,
  FileCheck,
  MessageSquare,
  Send,
  Sparkles,
  Lock,
  Star,
  HelpCircle,
  Check,
  ArrowLeft,
  ArrowRight,
  Package,
  Copy,
  AlertCircle,
  History,
  Truck,
  PhoneCall,
  Image as ImageIcon,
  XCircle,
  RefreshCw,
  Tag,
  Layers,
  CreditCard,
} from 'lucide-react';
import {
  SourcingOrder,
  SourcingProductItem,
  CustomerProfile,
  UploadedDoc,
  ChatMessage,
  Page,
  RiderServiceFeeConfig,
  RiderServiceFeeTier,
  AdminShopArticleItem,
} from '../types/index.ts';
import {
  calculateCustomerDealBreakdown,
  isBankDepositDue,
  isPaymentReviewPending,
  isOrderPaymentVerifiedByAdmin,
  releaseRiderOnDealNotMade,
  reportRiderPriceScamToAdmin,
  resolveAutomaticRiderFeeTier,
  resolveOrderAutomaticRiderTier,
} from '../utils/riderDealLogic.ts';
import { compressImageFileToDataUrl } from '../utils/imageCompression.ts';
import { PakWayLogo } from './PakWayLogo.tsx';

interface CustomerDashboardProps {
  onSubmitOrder: (order: SourcingOrder) => Promise<void>;
  user: CustomerProfile;
  orders: SourcingOrder[];
  onOrdersChange: React.Dispatch<React.SetStateAction<SourcingOrder[]>>;
  riderFeeConfig: RiderServiceFeeConfig;
  shopArticles?: AdminShopArticleItem[];
  onUpdateProfile?: (updated: CustomerProfile) => Promise<void> | void;
  onLogout: () => void;
  onSwitchPortal?: (page: Page) => void;
}

/**
 * Strictly separated sub-pages inside the Customer Portal so each step opens on its own page:
 * 1. 'history'         -> Order Request History & Status Page (Default landing view for customer)
 * 2. 'create-request'  -> Separate Page: Request Source Form (Multi-product + Delivery Address)
 * 4. 'rider-chat'      -> Separate Page: Live Chat with Selected Rider & 5% PakWay Fee Finalization
 * 5. 'payment-deposit' -> Separate Page: Bank Deposit Details & Mandatory Payment Screenshot (SS) Submit
 * 6. 'tracking'        -> Separate Page: Payment Verification Status, Cargo Handover, WhatsApp Cargo Button & Order Complete
 */
type CustomerSubPage =
  | 'history'
  | 'create-request'
  | 'rider-chat'
  | 'payment-deposit'
  | 'tracking'
  | 'profile';

const PKR_PER_USD = 278;

export const CustomerDashboard: React.FC<CustomerDashboardProps> = ({
  user,
  orders,
  onOrdersChange,
  onSubmitOrder,
  riderFeeConfig,
  shopArticles,
  onUpdateProfile,
  onLogout,
}) => {
  const adminListedArticles = shopArticles ?? [];
  const isBuyerApproved = user.verificationStatus === 'Verified Buyer';
  const isProfileIncomplete = !user.profileCompleted && !user.streetAddress;
  // Active sub-page inside Customer Portal
  const [subPage, setSubPage] = useState<CustomerSubPage>(() =>
    isProfileIncomplete ? 'profile' : 'history'
  );
  // Currently selected order ID for Rider List, Chat, Payment Deposit, or Tracking pages
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [copiedIban, setCopiedIban] = useState<boolean>(false);

  // Multi-Product Form State (on 'create-request' page) — Customer writes Product Type & Details themselves
  const [productItems, setProductItems] = useState<SourcingProductItem[]>([
    {
      id: 'item-1',
      productType: '',
      title: '',
      details: '',
      targetMarket: 'Lahore',
      quantity: 1,
      priceKnown: false,
      estimatedPriceUSD: undefined,
    },
  ]);

  const [deliveryAddress, setDeliveryAddress] = useState({
    fullName: user.fullName || '',
    phone: user.phone || '',
    streetAddress: user.streetAddress || '',
    aptSuite: user.aptSuite || '',
    city: user.city || '',
    stateProvince: user.stateProvince || '',
    postalCode: user.postalCode || '',
    country: user.country || '',
  });

  // Editable Profile Form State (on 'profile' page)
  const [profileDraft, setProfileDraft] = useState({
    fullName: user.fullName || '',
    email: user.email || '',
    phone: user.phone || '',
    country: user.country || '',
    streetAddress: user.streetAddress || '',
    aptSuite: user.aptSuite || '',
    city: user.city || '',
    stateProvince: user.stateProvince || '',
    postalCode: user.postalCode || '',
    idDocumentName: user.idDocumentName || '',
    idDocumentUrl: user.idDocumentUrl || '',
  });
  const [profileSaveError, setProfileSaveError] = useState<string>('');
  const [isSavingProfile, setIsSavingProfile] = useState<boolean>(false);
  const profileIdInputRef = useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    setDeliveryAddress({
      fullName: user.fullName || '',
      phone: user.phone || '',
      streetAddress: user.streetAddress || '',
      aptSuite: user.aptSuite || '',
      city: user.city || '',
      stateProvince: user.stateProvince || '',
      postalCode: user.postalCode || '',
      country: user.country || '',
    });
    setProfileDraft({
      fullName: user.fullName || '',
      email: user.email || '',
      phone: user.phone || '',
      country: user.country || '',
      streetAddress: user.streetAddress || '',
      aptSuite: user.aptSuite || '',
      city: user.city || '',
      stateProvince: user.stateProvince || '',
      postalCode: user.postalCode || '',
      idDocumentName: user.idDocumentName || '',
      idDocumentUrl: user.idDocumentUrl || '',
    });
  }, [
    user.uid,
    user.email,
    user.fullName,
    user.phone,
    user.country,
    user.streetAddress,
    user.aptSuite,
    user.city,
    user.stateProvince,
    user.postalCode,
    user.idDocumentName,
    user.idDocumentUrl,
  ]);
  const [formError, setFormError] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  // Chat & Price Finalization state (on 'rider-chat' page)
  const [chatInput, setChatInput] = useState<string>('');
  const [chatAttachmentDraft, setChatAttachmentDraft] =
    useState<UploadedDoc | null>(null);
  const chatFileInputRef = useRef<HTMLInputElement | null>(null);
  const [productPriceDraft, setProductPriceDraft] = useState<string>('');
  const [selectedRiderFeeTier, setSelectedRiderFeeTier] =
    useState<RiderServiceFeeTier>('regular-per-order');
  const [priceFinalError, setPriceFinalError] = useState<string>('');
  const [scamReasonInput, setScamReasonInput] = useState<string>('');

  // Mandatory Payment Screenshot (SS) & Stripe Card state (on 'payment-deposit' page)
  const [paymentMethodTab, setPaymentMethodTab] = useState<'bank' | 'stripe'>('bank');
  const [depositAttachment, setDepositAttachment] = useState<{ orderId: string; file: UploadedDoc } | null>(null);
  const [confirmingDeal, setConfirmingDeal] = useState(false);
  const [submittingDeposit, setSubmittingDeposit] = useState(false);
  const [readingScreenshot, setReadingScreenshot] = useState(false);
  const [paymentError, setPaymentError] = useState<string>('');
  const ssFileInputRef = useRef<HTMLInputElement | null>(null);

  // Cargo WhatsApp clicked state (on 'tracking' page)
  const [whatsappConnectedOrders, setWhatsappConnectedOrders] = useState<
    Record<string, boolean>
  >({});

  // Full-Screen Image Preview Lightbox Modal when user clicks an attached image
  const [previewImageModal, setPreviewImageModal] = useState<{
    title: string;
    fileName: string;
    dataUrl?: string;
  } | null>(null);

  const triggerToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 6000);
  };

  const selectedOrder = orders.find((o) => o.id === selectedOrderId) || null;
  const stagedScreenshot = depositAttachment && depositAttachment.orderId === selectedOrder?.id
    ? depositAttachment.file
    : null;
  const selectedStatus = selectedOrder?.status;
  const depositDue = selectedStatus !== undefined && isBankDepositDue(selectedStatus);
  const showNegotiation = selectedStatus === 'In Chat & Price Negotiation' ||
    selectedStatus === 'Quote Received - Action Required' ||
    selectedStatus === 'Price Scam Issue - Transferred to Admin';

  const trackable = Boolean(selectedOrder && (isPaymentReviewPending(selectedOrder.status) ||
    isOrderPaymentVerifiedByAdmin(selectedOrder)));
  React.useEffect(() => {
    if (subPage === 'tracking' && selectedStatus && !trackable && !depositDue) {
      setSubPage('history');
      return;
    }
    if (subPage === 'rider-chat' && selectedStatus && !showNegotiation) {
      setSubPage(isBankDepositDue(selectedStatus) ? 'payment-deposit' : 'history');
      return;
    }
    if (
      subPage === 'payment-deposit' &&
      selectedStatus &&
      trackable
    ) {
      setSubPage('tracking');
    }
  }, [selectedStatus, showNegotiation, depositDue, subPage, trackable]);

  const navigateToSubPage = (page: CustomerSubPage, orderId?: string) => {
    if (orderId) {
      setSelectedOrderId(orderId);
      const target = orders.find((o) => o.id === orderId);
      if (target) {
        setProductPriceDraft(
          target.riderQuotedProductPriceUSD
            ? String(target.riderQuotedProductPriceUSD)
            : target.productAmountUSD
            ? String(target.productAmountUSD)
            : target.estimatedPriceUSD
            ? String(target.estimatedPriceUSD)
            : ''
        );
        setSelectedRiderFeeTier(target.riderFeeTier || 'regular-per-order');
      }
    }
    setPriceFinalError('');
    setScamReasonInput('');
    setPaymentError('');
    setFormError('');
    if (page === 'payment-deposit') {
      setPaymentMethodTab('bank');
    }
    setSubPage(page);
    window.scrollTo(0, 0);
  };

  // =====================================================================
  // PAGE 2 HANDLERS: MULTI-PRODUCT REQUEST SOURCE FORM
  // =====================================================================
  const handleSelectAdminArticleForRequest = (article: AdminShopArticleItem) => {
    if (!isBuyerApproved) {
      triggerToast(
        user.verificationStatus === 'Rejected by Admin'
          ? 'Your Buyer account was rejected by Admin. Please update your details in My Profile and wait for approval before creating a request.'
          : 'Your account is pending PakWay Admin approval. You can select articles and submit requests once Admin approves your account.'
      );
      return;
    }

    const newItem: SourcingProductItem = {
      id: `item-${Date.now()}`,
      productType: article.category || 'Featured Article',
      title: article.shopName,
      details: [
        article.articleName ? `Article Tag/Code: ${article.articleName}` : '',
        article.description,
        article.pricePKR
          ? `Admin Listed Price: ${article.pricePKR} (${article.priceUSD})`
          : '',
      ]
        .filter(Boolean)
        .join(' · '),
      targetMarket: article.city || 'Lahore',
      quantity: 1,
      priceKnown: false,
      estimatedPriceUSD: undefined,
      sourceImage: {
        name: `${article.shopName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32)}.jpg`,
        size: 48000,
        type: 'image/jpeg',
        dataUrl: article.imageUrl || '/placeholder-article.svg',
        uploadedAt: 'Admin Listed Article Photo',
      },
    };

    setProductItems((prev) => {
      if (
        prev.length === 1 &&
        !prev[0].title.trim() &&
        !prev[0].productType.trim() &&
        !prev[0].details.trim()
      ) {
        return [{ ...newItem, id: prev[0].id }];
      }
      return [...prev, newItem];
    });

    if (formError) setFormError('');
    if (subPage !== 'create-request') {
      setSubPage('create-request');
    }
    triggerToast(
      `Selected "${article.shopName}" — pre-filled into your Request Source form below!`
    );
    window.setTimeout(() => {
      const formEl = document.getElementById('customer-request-source-form');
      if (formEl) {
        formEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 120);
  };

  const handleAddProductItem = () => {
    setProductItems((prev) => [
      ...prev,
      {
        id: `item-${Date.now()}-${prev.length + 1}`,
        productType: '',
        title: '',
        details: '',
        targetMarket: 'Lahore',
        quantity: 1,
        priceKnown: false,
        estimatedPriceUSD: undefined,
      },
    ]);
  };

  const handleRemoveProductItem = (id: string) => {
    if (productItems.length <= 1) return;
    setProductItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleUpdateProductItem = (
    id: string,
    patch: Partial<SourcingProductItem>
  ) => {
    setProductItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
    if (formError) setFormError('');
  };

  const handleProductImageSelect = (
    itemId: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    compressImageFileToDataUrl(file).then((dataUrl) => {
      handleUpdateProductItem(itemId, {
        sourceImage: {
          name: file.name,
          size: file.size,
          type: file.type,
          dataUrl,
          uploadedAt: 'Attached Just Now',
        },
      });
    });
  };

  const handleSubmitRequestSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    if (!isBuyerApproved) {
      setFormError(
        user.verificationStatus === 'Rejected by Admin'
          ? 'Your Buyer account was rejected by Admin. Please update your details in My Profile and resubmit for Admin approval before creating a request.'
          : 'Your Buyer account is awaiting PakWay Admin approval. You will be able to submit sourcing requests as soon as Admin approves your account.'
      );
      return;
    }

    for (let i = 0; i < productItems.length; i++) {
      const p = productItems[i];
      if (!p.productType.trim()) {
        setFormError(
          `Product Type is required for Product #${i + 1}. Please write what type of product you need.`
        );
        return;
      }
      if (!p.title.trim()) {
        setFormError(
          `Product Name is required for Product #${i + 1}. Please enter the product name.`
        );
        return;
      }
      if (!p.quantity || Number(p.quantity) < 1) {
        setFormError(
          `Quantity (minimum 1) is required for Product #${i + 1}.`
        );
        return;
      }
      if (!p.details.trim()) {
        setFormError(
          `Proper Product Detail is required for Product #${i + 1}. Please write color, size, fabric, or shop details.`
        );
        return;
      }
      if (p.priceKnown && (!p.estimatedPriceUSD || p.estimatedPriceUSD <= 0)) {
        setFormError(
          `Please enter your estimated price for Product #${i + 1}, or choose "No Idea".`
        );
        return;
      }
    }

    if (
      !deliveryAddress.fullName.trim() ||
      !deliveryAddress.phone.trim() ||
      !deliveryAddress.country.trim() ||
      !deliveryAddress.streetAddress.trim() ||
      !deliveryAddress.city.trim() ||
      !deliveryAddress.stateProvince.trim() ||
      !deliveryAddress.postalCode.trim()
    ) {
      setFormError(
        'All delivery address fields (Recipient Name, Phone, Country, Street Address, City, State/Province, and Postal Code) are required.'
      );
      return;
    }

    const orderId = `PW-${Math.floor(1000 + Math.random() * 9000)}`;
    const totalQty = productItems.reduce(
      (sum, item) => sum + (Number(item.quantity) || 1),
      0
    );

    const combinedTitle =
      productItems.length === 1
        ? `${productItems[0].title.trim()} (${productItems[0].productType})`
        : `${productItems[0].title.trim()} + ${productItems.length - 1} More Product(s)`;

    const combinedDescription = productItems
      .map(
        (item, idx) =>
          `Product #${idx + 1}: ${item.title.trim()} (${item.productType}) | Qty: ${item.quantity} | Market: ${item.targetMarket} | Price Idea: ${
            item.priceKnown && item.estimatedPriceUSD
              ? `$${item.estimatedPriceUSD} USD`
              : 'No Idea'
          }${item.sourceImage ? ` | Image: ${item.sourceImage.name}` : ''} — Details: ${item.details.trim()}`
      )
      .join(' • ');

    const formattedAddress = `${deliveryAddress.fullName}, ${deliveryAddress.streetAddress}${
      deliveryAddress.aptSuite ? `, ${deliveryAddress.aptSuite}` : ''
    }, ${deliveryAddress.city}, ${deliveryAddress.stateProvince} ${
      deliveryAddress.postalCode
    }, ${deliveryAddress.country} (${deliveryAddress.phone})`;

    const anyPriceKnown = productItems.some((i) => i.priceKnown);
    const totalEstUSD = productItems.reduce(
      (sum, i) =>
        sum + (i.priceKnown && i.estimatedPriceUSD ? Number(i.estimatedPriceUSD) : 0),
      0
    );
    const firstAttachedImage = productItems.find((i) => i.sourceImage)?.sourceImage;
    const autoTierInfo = resolveAutomaticRiderFeeTier(
      productItems.length,
      riderFeeConfig
    );

    const createdOrder: SourcingOrder = {
      id: orderId,
      title: combinedTitle,
      description: combinedDescription,
      targetMarket: productItems[0].targetMarket,
      quantity: totalQty,
      sourceImage: firstAttachedImage,
      destinationAddress: formattedAddress,
      deliveryDetails: {
        fullName: deliveryAddress.fullName.trim(),
        phone: deliveryAddress.phone.trim(),
        streetAddress: deliveryAddress.streetAddress.trim(),
        aptSuite: deliveryAddress.aptSuite.trim(),
        city: deliveryAddress.city.trim(),
        stateProvince: deliveryAddress.stateProvince.trim(),
        postalCode: deliveryAddress.postalCode.trim(),
        country: deliveryAddress.country.trim(),
      },
      buyerName: deliveryAddress.fullName.trim() || user.fullName || user.email || 'Buyer',
      buyerCountry: deliveryAddress.country.trim() || user.country || 'International',
      status: 'Pending Admin Review',
      createdAt: 'Just now',
      items: productItems,
      riderFeeTier: autoTierInfo.tier,
      riderServiceFeeUSD: autoTierInfo.riderFeeUSD,
      priceKnown: anyPriceKnown,
      estimatedPriceUSD: totalEstUSD > 0 ? totalEstUSD : undefined,
      chatMessages: [],
    };

    setSubmitting(true);
    setFormError('');
    try {
      await onSubmitOrder(createdOrder);
    } catch {
      setFormError('Firebase could not confirm your request. Your details are still here. Check the sync notice and try again.');
      return;
    } finally {
      setSubmitting(false);
    }

    // Reset form
    setProductItems([
      {
        id: `item-${Date.now()}`,
        productType: '',
        title: '',
        details: '',
        targetMarket: 'Lahore',
        quantity: 1,
        priceKnown: false,
        estimatedPriceUSD: undefined,
        sourceImage: undefined,
      },
    ]);
    setFormError('');

    // Navigate to Order History page so customer sees their request in History
    setSelectedOrderId(orderId);
    setSubPage('history');
    window.scrollTo(0, 0);
    triggerToast(
      `Request #${orderId} submitted and added to your Order History!`
    );
  };

  const handleOpenDirectOrderChat = (order: SourcingOrder) => {
    if (!order.assignedRiderName) return;
    setProductPriceDraft(
      order.riderQuotedProductPriceUSD
        ? String(order.riderQuotedProductPriceUSD)
        : order.productAmountUSD
        ? String(order.productAmountUSD)
        : order.estimatedPriceUSD
        ? String(order.estimatedPriceUSD)
        : ''
    );
    setSelectedRiderFeeTier(order.riderFeeTier || 'regular-per-order');
    setPriceFinalError('');
    setScamReasonInput('');
    setChatAttachmentDraft(null);
    setSelectedOrderId(order.id);
    setSubPage('rider-chat');
    window.scrollTo(0, 0);
  };

  const handleChatImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    compressImageFileToDataUrl(file).then((dataUrl) => {
      setChatAttachmentDraft({
        name: file.name,
        size: file.size,
        type: file.type,
        dataUrl,
        uploadedAt: 'Just now',
      });
    });
  };

  // Send message inside the separate Rider Chat page (NO automatic "I have locked..." reply!)
  const [sendingChat, setSendingChat] = useState(false);
  const [chatError, setChatError] = useState('');
  const chatFeed = useRef<HTMLDivElement>(null);
  const latestMessage = selectedOrder?.chatMessages?.at(-1)?.id;
  React.useEffect(() => {
    if (chatFeed.current) chatFeed.current.scrollTop = chatFeed.current.scrollHeight;
  }, [latestMessage, subPage]);
  React.useEffect(() => {
    setChatError('');
    setChatInput('');
    setChatAttachmentDraft(null);
  }, [selectedOrder?.id, selectedOrder?.assignedRiderUid]);

  const sendChat = async (prompt?: string) => {
    if (sendingChat) return;
    const order = selectedOrder;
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
        id: crypto.randomUUID?.() ?? Date.now() + '-' + Math.random().toString(36).slice(2), senderRole: 'buyer', senderName: user.fullName || 'Buyer',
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

  // =====================================================================
  // "DEAL NOT MADE — SWITCH TO ANOTHER RIDER" HANDLER:
  // Returns the request to the marketplace and shows its status in Order History
  // =====================================================================
  const canSwitchRider = Boolean(selectedOrder?.assignedRiderUid &&
    (selectedOrder.status === 'In Chat & Price Negotiation' ||
      selectedOrder.status === 'Quote Received - Action Required'));

  const handleDealNotMadeSwitchRider = () => {
    if (!selectedOrder || !canSwitchRider) return;
    const previousRiderName =
      selectedOrder.assignedRiderName || 'Current Rider';
    const releasedOrder = releaseRiderOnDealNotMade(selectedOrder);

    onOrdersChange((prev) =>
      prev.map((item) => (item.id === selectedOrder.id ? releasedOrder : item))
    );

    setProductPriceDraft(
      releasedOrder.estimatedPriceUSD
        ? String(releasedOrder.estimatedPriceUSD)
        : ''
    );
    setPriceFinalError('');
    setScamReasonInput('');
    setChatInput('');
    setChatAttachmentDraft(null);
    setSubPage('history');
    window.scrollTo(0, 0);
    triggerToast(
      `Deal Not Made with ${previousRiderName}. Rider lock released — you can now choose another Rider from the list!`
    );
  };

  // =====================================================================
  // REPORT WRONG / SCAM PRICE FROM RIDER -> TRANSFER ISSUE TO ADMIN
  // =====================================================================
  const handleReportScamPriceToAdmin = (presetReason?: string) => {
    if (!selectedOrder) return;
    const reportedScamPrice =
      Number(productPriceDraft) ||
      selectedOrder.riderQuotedProductPriceUSD ||
      selectedOrder.productAmountUSD ||
      0;

    const finalReason =
      (presetReason || scamReasonInput).trim() ||
      `Rider quoted wrong / inflated scam price ($${reportedScamPrice.toFixed(2)} USD) compared to real shop price.`;

    const orderWithScamPrice: SourcingOrder = {
      ...selectedOrder,
      riderQuotedProductPriceUSD:
        reportedScamPrice > 0
          ? reportedScamPrice
          : selectedOrder.riderQuotedProductPriceUSD,
    };

    const updated = reportRiderPriceScamToAdmin(
      orderWithScamPrice,
      finalReason,
      'Just now',
      selectedOrder.estimatedPriceUSD
    );

    onOrdersChange((prev) =>
      prev.map((item) => item.id === selectedOrder.id
        ? { ...updated, riderQuotedProductPriceUSD: item.riderQuotedProductPriceUSD }
        : item)
    );

    setScamReasonInput('');
    setPriceFinalError('');
    triggerToast(
      `Scam / Wrong Price Issue for Order #${selectedOrder.id} ($${reportedScamPrice.toFixed(2)} USD) has been transferred to Admin for immediate action!`
    );
  };

  // =====================================================================
  // PAGE 4 -> PAGE 5 HANDLER: CONFIRM DEAL & PROCEED TO PAY ESCROW DEPOSIT
  // (Product Price Final is strictly locked by the Rider on the Rider Side)
  // =====================================================================
  const handleFinalizeAmountAndGoToDeposit = async () => {
    if (!selectedOrder || confirmingDeal) return;
    const buyer = auth.currentUser;
    const price = selectedOrder.riderQuotedProductPriceUSD;
    if (!buyer || !price || price <= 0) {
      setPriceFinalError('Sign in and wait for the Rider to lock the final product price.');
      return;
    }

    const { tier } = resolveOrderAutomaticRiderTier(selectedOrder, riderFeeConfig);
    const { grandTotalUSD } = calculateCustomerDealBreakdown(price, tier, riderFeeConfig);
    setConfirmingDeal(true);
    setPriceFinalError('');
    try {
      await confirmBuyerOrderDeal(selectedOrder, buyer, grandTotalUSD);
      setDepositAttachment(null);
      navigateToSubPage('payment-deposit', selectedOrder.id);
    } catch (error) {
      setPriceFinalError((error as { code?: string }).code === 'permission-denied'
        ? 'Firebase could not confirm this deal. Check the order is still assigned to your Rider and try again.'
        : error instanceof Error ? error.message : 'Could not confirm the deal. Please retry.');
    } finally {
      setConfirmingDeal(false);
    }
  };

  const handleFileSelectForDeposit = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !selectedOrder) return;
    setDepositAttachment(null);
    setPaymentError('');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setPaymentError('Choose a JPG, PNG or WebP screenshot of your bank deposit.');
      return;
    }

    const orderId = selectedOrder.id;
    setReadingScreenshot(true);
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      if (!/^data:image\/(jpeg|png|webp);base64,/.test(dataUrl) || dataUrl.length > 300_000) {
        setPaymentError('This screenshot is too large or could not be read. Try a smaller image.');
        return;
      }
      setDepositAttachment({
        orderId,
        file: {
          name: file.name.slice(0, 200),
          size: file.size,
          type: dataUrl.slice(5, dataUrl.indexOf(';')),
          dataUrl,
          uploadedAt: new Date().toISOString(),
        },
      });
    } finally {
      setReadingScreenshot(false);
    }
  };

  const handleSubmitPaymentWithMandatorySS = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedOrder || submittingDeposit || readingScreenshot) return;
    if (!stagedScreenshot?.dataUrl) {
      setPaymentError('Attach your bank deposit screenshot before submitting.');
      return;
    }
    const buyer = auth.currentUser;
    if (!buyer) {
      setPaymentError('Sign in again before submitting your screenshot.');
      return;
    }

    setSubmittingDeposit(true);
    setPaymentError('');
    try {
      await submitBuyerDepositProof(selectedOrder.id, buyer, stagedScreenshot);
      setDepositAttachment(null);
      navigateToSubPage('tracking', selectedOrder.id);
      triggerToast('Payment screenshot submitted for Admin verification.');
    } catch (error) {
      setPaymentError((error as { code?: string }).code === 'permission-denied'
        ? 'Firebase could not save your screenshot. Check your order status and try again.'
        : error instanceof Error ? error.message : 'Could not submit the screenshot. Please retry.');
    } finally {
      setSubmittingDeposit(false);
    }
  };

  const handleStripePaymentVerified = async (
    receiptPng: UploadedDoc,
    meta: StripeConfirmedMeta
  ) => {
    if (!selectedOrder) return;
    const buyer = auth.currentUser;
    if (!buyer) {
      throw new Error('Sign in again before finalizing your Stripe order payment.');
    }

    await submitBuyerStripePaymentProof(selectedOrder.id, buyer, receiptPng, {
      paymentIntentId: meta.paymentIntentId,
      paymentStatus: meta.paymentStatus,
      cardBrand: meta.cardBrand,
      cardLast4: meta.cardLast4,
      receiptUrl: meta.receiptUrl,
    });
    setDepositAttachment(null);
    setPaymentError('');
    navigateToSubPage('tracking', selectedOrder.id);
    triggerToast(
      `Stripe payment ($${meta.amountReceivedUSD.toFixed(2)} USD · ${meta.cardBrand} •••• ${meta.cardLast4}) confirmed & sent to Admin!`
    );
  };

  // =====================================================================
  // PAGE 6 HANDLERS: ORDER COMPLETION & BANK IBAN COPY
  // =====================================================================
  const handleCompleteOrder = async (order: SourcingOrder) => {
    try {
      if (!auth.currentUser) throw new Error('Sign in again to confirm delivery.');
      await confirmParcelReceived(order.id, auth.currentUser);
      triggerToast(`Order #${order.id} has been marked as completed.`);
    } catch (error) {
      triggerToast(error instanceof Error ? error.message : 'Could not confirm delivery.');
    }
  };

  const handleCopyIban = () => {
    navigator.clipboard?.writeText('PK36ABPA0001480010048291');
    setCopiedIban(true);
    setTimeout(() => setCopiedIban(false), 2500);
  };

  return (
    <div className="min-h-screen glass-mesh-bg text-slate-900 font-sans relative overflow-x-hidden selection:bg-emerald-500/20 selection:text-emerald-900">
      {/* ================================================================= */}
      {/* TOP NAVIGATION BAR (Matches Home Landing Page glass-navbar) */}
      {/* ================================================================= */}
      <header className="sticky top-0 z-40 glass-navbar">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-20 flex items-center justify-between gap-3">
          
          {/* Left: PakWay Logo + Navigation Pills */}
          <div className="flex items-center gap-3 shrink-0">
            <PakWayLogo size="md" />
            <div className="hidden sm:flex items-center gap-1 p-1 rounded-full bg-emerald-50/90 border border-emerald-200/80 text-xs font-bold">
              <button
                type="button"
                onClick={() => navigateToSubPage('history')}
                className={`px-3.5 py-1.5 rounded-full transition-all cursor-pointer flex items-center gap-1.5 ${
                  subPage === 'history'
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'text-emerald-900 hover:bg-emerald-100/70'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>Order History ({orders.length})</span>
              </button>
              <button
                type="button"
                onClick={() => navigateToSubPage('create-request')}
                className={`px-3.5 py-1.5 rounded-full transition-all cursor-pointer flex items-center gap-1.5 ${
                  subPage === 'create-request'
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'text-emerald-900 hover:bg-emerald-100/70'
                }`}
              >
                <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>Request Source</span>
              </button>
              <button
                type="button"
                onClick={() => navigateToSubPage('profile')}
                className={`px-3.5 py-1.5 rounded-full transition-all cursor-pointer flex items-center gap-1.5 ${
                  subPage === 'profile'
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'text-emerald-900 hover:bg-emerald-100/70'
                }`}
              >
                <UserCheck className="w-3.5 h-3.5" />
                <span>My Profile</span>
              </button>
            </div>
          </div>

          {/* Right: Customer Profile + Log Out */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => navigateToSubPage('profile')}
              className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/85 hover:bg-emerald-50/70 border border-slate-200/80 text-xs font-bold text-slate-800 shadow-2xs cursor-pointer transition-colors"
            >
              <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>{user.fullName || user.email || 'Complete Profile'}</span>
              <span className="text-slate-300">·</span>
              <span
                className={
                  user.verificationStatus === 'Verified Buyer'
                    ? 'text-emerald-700'
                    : user.verificationStatus === 'Rejected by Admin'
                    ? 'text-rose-600'
                    : 'text-amber-700'
                }
              >
                {user.verificationStatus === 'Verified Buyer'
                  ? user.country || 'Verified'
                  : 'Pending Approval'}
              </span>
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/85 hover:bg-rose-50 border border-slate-200/80 hover:border-rose-200 text-xs font-bold text-slate-700 hover:text-rose-700 transition-all cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Log Out</span>
            </button>
          </div>

        </div>
      </header>

      {/* ================================================================= */}
      {/* TOAST NOTIFICATION */}
      {/* ================================================================= */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="relative z-30 max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pt-5"
          >
            <div className="p-4 rounded-2xl bg-emerald-900 text-white border border-emerald-700 shadow-xl flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 text-xs sm:text-sm font-semibold">
                <CheckCircle2 className="w-5 h-5 text-emerald-300 shrink-0" />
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
      {/* MULTI-PAGE CONTAINER (Each Step Opens on Its Own Separate Page) */}
      {/* ================================================================= */}
      <main className="relative z-10 max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        
        {/* =============================================================== */}
        {/* SUB-PAGE 1: 'history' (ORDER REQUEST HISTORY & DASHBOARD HOME) */}
        {/* =============================================================== */}
        {subPage === 'history' && (
          <motion.div
            key="page-history"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-8"
          >
            {/* Top Welcome & "Request Source" Separate Page Trigger */}
            <div className="glass-panel rounded-[2.25rem] p-6 sm:p-9 flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="space-y-2 max-w-xl">
                <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-xs font-bold text-emerald-800">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Welcome, {user.fullName || user.email || 'Member'}</span>
                </div>
                <h1 className="font-display text-2xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
                  My Order Request{' '}
                  <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-600 via-emerald-700 to-teal-700">
                    History &amp; Status
                  </span>
                </h1>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Click <strong>Request New Source</strong> to open the dedicated sourcing form page. All your submitted requests appear here in your history with live status updates.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => navigateToSubPage('profile')}
                  className="px-4 py-3.5 rounded-2xl bg-white hover:bg-emerald-50 border border-emerald-200 text-emerald-900 font-display text-xs sm:text-sm font-extrabold transition-all flex items-center gap-2 cursor-pointer"
                >
                  <UserCheck className="w-4 h-4 text-emerald-600" />
                  <span>
                    {user.profileCompleted ? 'Edit My Profile' : 'Complete Profile'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!isBuyerApproved) {
                      triggerToast(
                        user.verificationStatus === 'Rejected by Admin'
                          ? 'Your account was rejected by Admin. Please update & resubmit your profile first.'
                          : 'Your account is pending Admin approval. You can submit requests once Admin approves your account.'
                      );
                      navigateToSubPage('create-request');
                      return;
                    }
                    navigateToSubPage('create-request');
                  }}
                  className={`px-6 py-4 rounded-2xl font-display text-sm sm:text-base font-extrabold transition-all flex items-center justify-center gap-2.5 cursor-pointer shrink-0 ${
                    isBuyerApproved
                      ? 'bg-gradient-to-r from-emerald-600 via-emerald-700 to-teal-700 hover:from-emerald-500 hover:to-teal-600 text-white shadow-[0_14px_30px_-8px_rgba(5,150,105,0.45)]'
                      : 'bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-950'
                  }`}
                >
                  {isBuyerApproved ? (
                    <Plus className="w-5 h-5 stroke-[2.5]" />
                  ) : (
                    <Lock className="w-4 h-4 text-amber-800" />
                  )}
                  <span>
                    {isBuyerApproved ? 'Request New Source' : 'Request Source (Approval Pending)'}
                  </span>
                </button>
              </div>
            </div>

            {!isBuyerApproved && (
              <div
                className={`rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border ${
                  user.verificationStatus === 'Rejected by Admin'
                    ? 'bg-rose-50/90 border-rose-200'
                    : 'bg-amber-50/90 border-amber-200'
                }`}
              >
                <div className="flex items-start gap-3">
                  <ShieldCheck
                    className={`w-5 h-5 shrink-0 mt-0.5 ${
                      user.verificationStatus === 'Rejected by Admin'
                        ? 'text-rose-700'
                        : 'text-amber-700'
                    }`}
                  />
                  <div className="space-y-0.5">
                    <div className="text-sm font-extrabold text-slate-900">
                      Account Verification: {user.verificationStatus}
                    </div>
                    <p className="text-xs text-slate-700">
                      {user.verificationStatus === 'Rejected by Admin'
                        ? 'Your account verification was rejected by Admin. Update your delivery address, phone number, and ID document in My Profile and resubmit for approval.'
                        : 'Your account has been sent to PakWay Admin for approval. Once Admin approves your account, Request New Source will unlock automatically.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigateToSubPage('profile')}
                  className={`px-4 py-2.5 rounded-xl text-white text-xs font-extrabold whitespace-nowrap cursor-pointer shrink-0 ${
                    user.verificationStatus === 'Rejected by Admin'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-amber-600 hover:bg-amber-700'
                  }`}
                >
                  {user.profileCompleted ? 'View / Edit My Profile' : 'Complete & Submit Profile'}
                </button>
              </div>
            )}

            {/* Order Request History Section */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900 flex items-center gap-2">
                  <History className="w-5 h-5 text-emerald-600" />
                  <span>Submitted Request History ({orders.length})</span>
                </h2>
              </div>

              {orders.length === 0 ? (
                <div className="glass-panel rounded-[2.25rem] p-10 sm:p-14 text-center space-y-5">
                  <div className="w-16 h-16 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto shadow-2xs">
                    <ShoppingBag className="w-8 h-8" />
                  </div>
                  <div className="space-y-2 max-w-md mx-auto">
                    <h3 className="font-display text-xl font-extrabold text-slate-900">
                      No Order Requests in Your History Yet
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                      Start by clicking the button below to open the <strong>Request Source</strong> form page. Add your product details, exact delivery address, and submit your request.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateToSubPage('create-request')}
                    className="inline-flex items-center gap-2 px-6 py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-display text-sm font-extrabold shadow-md transition-all cursor-pointer"
                  >
                    <Plus className="w-4 h-4 stroke-[2.5]" />
                    <span>Open Request Source Form Page</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-5">
                  {orders.map((order) => {
                    const isPending = order.status === 'Pending Admin Review';
                    const isOrderRejected = order.status === 'Rejected by Admin';
                    const isPaymentRejected = order.status === 'Payment Rejected by Admin';
                    const isScamIssueTransferred =
                      order.status === 'Price Scam Issue - Transferred to Admin';
                    const isActive =
                      order.status === 'Approved - Live in Rider Marketplace' ||
                      order.status === 'Awaiting Rider Quote';
                    const isChatting =
                      order.status === 'In Chat & Price Negotiation' ||
                      order.status === 'Quote Received - Action Required';
                    const isDepositDue =
                      order.status === 'Deal Locked - Awaiting Bank Deposit' ||
                      order.status === 'Deal Done - Awaiting Payment';
                    const isPaymentPendingVerify =
                      order.status === 'Payment SS Uploaded - Pending Admin Verification' ||
                      order.status === 'Payment Under Admin Review';
                    const isPaymentVerifiedAdmin =
                      order.status === 'Payment Verified - Proceed with Purchase & Dispatch' ||
                      order.status === 'Payment Verified - Ready to Purchase & Ship';
                    const isInTransitGenx =
                      order.status === 'Purchased & In Transit via GENX';
                    const purchaseStage = ['Vendor Details Sent to Admin', 'Product Funds Confirmed', 'Purchased - Awaiting PakWay House Handover', 'Submitted to PakWay House'].includes(order.status);
                    const isPaymentSubmittedOrVerified = isPaymentPendingVerify || isOrderPaymentVerifiedByAdmin(order);
                    const isCompleted = order.status === 'Delivered';

                    return (
                      <div
                        key={order.id}
                        className="glass-panel rounded-3xl p-6 sm:p-7 space-y-5 border border-emerald-500/20"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-4">
                          <div className="flex items-center gap-2.5">
                            <span className="px-3 py-1 rounded-xl bg-emerald-900 text-white font-mono text-xs font-bold">
                              #{order.id}
                            </span>
                            <span className="text-xs font-semibold text-slate-500">
                              {order.createdAt}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="text-xs font-bold text-emerald-800">
                              {order.targetMarket}
                            </span>
                          </div>

                          {/* Status Pill in History */}
                          <div>
                            {isPending && (
                              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-100 border border-amber-300 text-xs font-extrabold text-amber-900">
                                <Clock className="w-3.5 h-3.5 text-amber-600" />
                                <span>Status: Request Source Pending</span>
                              </span>
                            )}
                            {isOrderRejected && (
                              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-rose-100 border border-rose-300 text-xs font-extrabold text-rose-900">
                                <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                                <span>Status: Request Rejected</span>
                              </span>
                            )}
                            {isPaymentRejected && (
                              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-rose-100 border border-rose-300 text-xs font-extrabold text-rose-900">
                                <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                                <span>Status: Payment Rejected — Re-upload SS</span>
                              </span>
                            )}
                            {isScamIssueTransferred && (
                              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-rose-100 border-2 border-rose-400 text-xs font-extrabold text-rose-900">
                                <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                                <span>Status: Scam Price Issue Transferred to Admin</span>
                              </span>
                            )}
                            {isActive && (
                              <div role="status" className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-900">
                                <Clock className="h-4 w-4 shrink-0" />
                                Waiting for Verified Rider
                              </div>
                            )}

                            {isChatting && order.assignedRiderName && (
                              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-sky-100 border border-sky-300 text-xs font-extrabold text-sky-900">
                                <MessageSquare className="w-3.5 h-3.5 text-sky-600" />
                                <span>
                                  Status:{' '}
                                  {order.riderQuotedProductPriceUSD
                                    ? `Rider Sent Fixed Price ($${order.riderQuotedProductPriceUSD.toFixed(2)} USD) · Verify & Pay`
                                    : `In Rider Chat (${order.assignedRiderName || 'Rider'})`}
                                </span>
                              </span>
                            )}
                            {isDepositDue && (
                              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-100 border border-amber-300 text-xs font-extrabold text-amber-900">
                                <Building2 className="w-3.5 h-3.5 text-amber-700" />
                                <span>Status: Amount Finalized · Deposit &amp; SS Required</span>
                              </span>
                            )}
                            {isPaymentPendingVerify && (
                              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-100 border border-amber-300 text-xs font-extrabold text-amber-900">
                                <Clock className="w-3.5 h-3.5 text-amber-600" />
                                <span>Payment Submitted · Pending Admin Verify</span>
                              </span>
                            )}
                            {(isPaymentVerifiedAdmin || purchaseStage) && (
                              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-emerald-100 border border-emerald-300 text-xs font-extrabold text-emerald-900">
                                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                                <span>{purchaseStage ? (order.status === 'Product Funds Confirmed' ? 'Admin paid the vendor' : order.status) : 'Payment verified · Rider arranging product funds'}</span>
                              </span>
                            )}
                            {isInTransitGenx && (
                              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-teal-100 border border-teal-300 text-xs font-extrabold text-teal-900">
                                <Truck className="w-3.5 h-3.5 text-teal-700" />
                                <span>Dispatched via NexGen Cargo ✓ · In Transit</span>
                              </span>
                            )}
                            {isCompleted && (
                              <span className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-emerald-600 text-white text-xs font-extrabold">
                                <CheckCircle2 className="w-4 h-4" />
                                <span>Status: Order Completed ✓</span>
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div className="space-y-1.5 max-w-2xl">
                            <h3 className="font-display text-lg sm:text-xl font-extrabold text-slate-900">
                              {order.title}
                            </h3>
                            <p className="text-xs text-slate-600 leading-relaxed">
                              {order.description}
                            </p>
                            {isScamIssueTransferred && order.priceScamIssue && (
                              <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-xs font-bold text-rose-900 space-y-0.5">
                                <div>
                                  Reported Scam Price: $
                                  {order.priceScamIssue.scamProductPriceUSD.toFixed(2)} USD by{' '}
                                  {order.priceScamIssue.accusedRiderName}
                                </div>
                                <div className="font-normal text-rose-800">
                                  Reason: {order.priceScamIssue.reason}
                                </div>
                              </div>
                            )}
                            {(order.sourceImage ||
                              order.items?.some((it) => it.sourceImage)) && (
                              <div className="flex flex-wrap items-center gap-2.5 pt-1.5">
                                {(order.items?.filter((it) => it.sourceImage) ||
                                  (order.sourceImage
                                    ? [{ id: 'ord-img', title: order.title, sourceImage: order.sourceImage }]
                                    : [])
                                ).map((it, idx) =>
                                  it.sourceImage ? (
                                    <button
                                      type="button"
                                      key={it.id || idx}
                                      onClick={() =>
                                        setPreviewImageModal({
                                          title: it.title || order.title,
                                          fileName: it.sourceImage!.name,
                                          dataUrl: it.sourceImage!.dataUrl,
                                        })
                                      }
                                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-xs font-bold text-emerald-900 cursor-pointer transition-all shadow-2xs"
                                    >
                                      {it.sourceImage.dataUrl ? (
                                        <img
                                          src={it.sourceImage.dataUrl}
                                          alt={it.sourceImage.name}
                                          className="w-8 h-8 rounded-lg object-cover border border-emerald-300 shrink-0"
                                        />
                                      ) : (
                                        <ImageIcon className="w-4 h-4 text-emerald-600 shrink-0" />
                                      )}
                                      <span className="truncate max-w-[180px]">
                                        Source Img: {it.sourceImage.name} (Click to Open)
                                      </span>
                                    </button>
                                  ) : null
                                )}
                              </div>
                            )}
                            <p className="text-xs font-semibold text-slate-500 pt-1">
                              Delivery To: <span className="text-slate-800">{order.destinationAddress}</span>
                            </p>
                            {(isPaymentSubmittedOrVerified || isCompleted) && (
                              <div className="pt-2 flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                                {[
                                  { label: 'Payment Sent', done: true },
                                  { label: 'Admin Verified', done: isOrderPaymentVerifiedByAdmin(order) },
                                  { label: order.pakwaySubmittedAt || !isInTransitGenx && !isCompleted ? 'Submitted to PakWay House' : 'Cargo handover', done: Boolean(order.pakwaySubmittedAt) || isInTransitGenx || isCompleted },
                                  { label: 'Delivered', done: isCompleted },
                                ].map((st, idx) => (
                                  <span
                                    key={st.label}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border ${
                                      st.done
                                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                        : 'bg-slate-50 border-slate-200 text-slate-500'
                                    }`}
                                  >
                                    <span className={`w-1.5 h-1.5 rounded-full ${st.done ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                                    <span>{idx + 1}. {st.label}</span>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* Action Buttons to Open the Next Separate Page (No Admin buttons!) */}
                          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                            {isPending && (
                              <div className="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-extrabold flex items-center gap-2 select-none">
                                <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                                <span>Pending Admin Approval</span>
                              </div>
                            )}

                            {isScamIssueTransferred && (
                              <button
                                type="button"
                                onClick={() => handleOpenDirectOrderChat(order)}
                                className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-display text-xs sm:text-sm font-extrabold shadow-md flex items-center gap-2 cursor-pointer"
                              >
                                <AlertCircle className="w-4 h-4" />
                                <span>View Scam Issue / Chat →</span>
                              </button>
                            )}

                            {isChatting && order.assignedRiderName && (
                              <div className="flex flex-wrap items-center gap-2.5">
                                <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold select-none">
                                  <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                  <span>
                                    Claimed by {order.assignedRiderName}
                                    {typeof order.assignedRiderRating === 'number' &&
                                      ' · ' + order.assignedRiderRating.toFixed(1) + ' ★'}
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleOpenDirectOrderChat(order)}
                                  className="px-5 py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-display text-xs sm:text-sm font-extrabold shadow-md flex items-center gap-2 cursor-pointer"
                                >
                                  <MessageSquare className="w-4 h-4" />
                                  <span>Live Chat</span>
                                </button>
                              </div>
                            )}

                            {(isDepositDue || isPaymentRejected) && (
                              <button
                                type="button"
                                onClick={() =>
                                  navigateToSubPage('payment-deposit', order.id)
                                }
                                className="px-5 py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-display text-xs sm:text-sm font-extrabold shadow-md flex items-center gap-2 cursor-pointer"
                              >
                                <Building2 className="w-4 h-4" />
                                <span>
                                  {isPaymentRejected
                                    ? 'Re-upload Bank Deposit SS →'
                                    : 'Open Bank Deposit & SS Page →'}
                                </span>
                              </button>
                            )}

                            {(isPaymentSubmittedOrVerified || isCompleted) && (
                              <button
                                type="button"
                                onClick={() => navigateToSubPage('tracking', order.id)}
                                className="px-5 py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-display text-xs sm:text-sm font-extrabold shadow-md flex items-center gap-2 cursor-pointer"
                              >
                                <Truck className="w-4 h-4" />
                                <span>Open Order Tracking →</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </motion.div>
        )}

        {/* =============================================================== */}
        {/* SUB-PAGE 2: 'create-request' (SEPARATE REQUEST SOURCE FORM PAGE) */}
        {/* =============================================================== */}
        {subPage === 'create-request' && (
          <motion.div
            key="page-create-request"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-6"
          >
            {/* Back Button Bar */}
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => navigateToSubPage('history')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/90 hover:bg-white border border-slate-200 text-xs font-bold text-slate-700 shadow-2xs cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 text-emerald-600" />
                <span>Back to Order History</span>
              </button>
              <span className="text-xs font-bold text-emerald-800 uppercase tracking-wider">
                Step 1 · Separate Request Source Page
              </span>
            </div>

            {/* =========================================================== */}
            {/* ADMIN LISTED ARTICLES SHOWCASE (SYNCED WITH LANDING PAGE)  */}
            {/* =========================================================== */}
            <div className="glass-panel rounded-[2.25rem] p-6 sm:p-8 space-y-5 border border-emerald-500/25">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200/80 pb-4">
                <div>
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.15em] text-emerald-700">
                    <Tag className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Admin Verified Article List · Synced with Landing Page</span>
                  </div>
                  <h2 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900 mt-1">
                    Popular Featured Articles Available to Source
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Pick any listed article below to automatically fill its details &amp; photo into your sourcing request form, or fill out the form manually below.
                  </p>
                </div>

                <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-extrabold text-emerald-800 self-start sm:self-auto shrink-0">
                  <Tag className="w-3.5 h-3.5 text-emerald-600" />
                  <span>{adminListedArticles.length} Listed Articles</span>
                </span>
              </div>

              {adminListedArticles.length === 0 ? (
                <div className="rounded-2xl bg-white/85 border border-slate-200/90 p-6 text-center space-y-1.5">
                  <div className="text-sm font-extrabold text-slate-800">
                    No Featured Articles Currently Listed by Admin
                  </div>
                  <p className="text-xs text-slate-500">
                    When the Admin adds articles to the Landing Page Article List, they appear here automatically. You can submit any custom product request in the form below.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 items-stretch">
                  {adminListedArticles.map((article) => (
                    <div
                      key={article.id}
                      className="rounded-2xl bg-white border border-slate-200/90 hover:border-emerald-400 shadow-2xs hover:shadow-md overflow-hidden flex flex-col justify-between transition-all"
                    >
                      <div>
                        <div className="relative aspect-[16/10] w-full overflow-hidden bg-slate-100">
                          <img
                            src={article.imageUrl || '/placeholder-article.svg'}
                            alt={article.shopName}
                            loading="lazy"
                            onError={(e) => {
                              const target = e.currentTarget;
                              if (!target.src.endsWith('/placeholder-article.svg')) {
                                target.src = '/placeholder-article.svg';
                              }
                            }}
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/95 text-[10px] font-bold text-slate-800 shadow-2xs">
                            <MapPin className="w-2.5 h-2.5 text-emerald-600" />
                            <span>{article.city || 'Lahore'}</span>
                          </div>
                          <div className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/95 text-[10px] font-bold text-slate-900 shadow-2xs">
                            <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                            <span>{article.rating || '5.0'}</span>
                          </div>
                        </div>

                        <div className="p-4 space-y-2">
                          {article.category && (
                            <div className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-700 truncate">
                              <Layers className="w-3 h-3 text-emerald-600 shrink-0" />
                              <span className="truncate">{article.category}</span>
                            </div>
                          )}

                          <h3 className="font-display text-sm sm:text-base font-extrabold text-slate-900 leading-snug line-clamp-2">
                            {article.shopName}
                          </h3>

                          {article.articleName && (
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-[11px] font-bold text-emerald-900 max-w-full">
                              <Tag className="w-3 h-3 text-emerald-700 shrink-0" />
                              <span className="truncate">
                                {article.articleName}
                              </span>
                            </div>
                          )}

                          <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                            {article.description}
                          </p>
                        </div>
                      </div>

                      <div className="px-4 pb-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-mono text-xs font-extrabold text-slate-900 whitespace-nowrap">
                            {article.pricePKR}
                          </div>
                          <div className="text-[10px] font-semibold text-slate-500">
                            {article.priceUSD}
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={!isBuyerApproved}
                          onClick={() =>
                            handleSelectAdminArticleForRequest(article)
                          }
                          className={`px-3 py-2 rounded-xl text-xs font-extrabold shadow-2xs inline-flex items-center gap-1 shrink-0 transition-colors ${
                            isBuyerApproved
                              ? 'bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer'
                              : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                          }`}
                        >
                          {isBuyerApproved ? (
                            <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                          ) : (
                            <Lock className="w-3.5 h-3.5" />
                          )}
                          <span>{isBuyerApproved ? 'Select Article' : 'Approval Needed'}</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {!isBuyerApproved && (
              <div
                className={`rounded-3xl p-6 border-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                  user.verificationStatus === 'Rejected by Admin'
                    ? 'bg-rose-50 border-rose-300'
                    : 'bg-amber-50 border-amber-300'
                }`}
              >
                <div className="flex items-start gap-3">
                  <Lock
                    className={`w-5 h-5 shrink-0 mt-0.5 ${
                      user.verificationStatus === 'Rejected by Admin'
                        ? 'text-rose-700'
                        : 'text-amber-700'
                    }`}
                  />
                  <div className="space-y-1">
                    <h3 className="font-display text-sm sm:text-base font-extrabold text-slate-900">
                      Sourcing Requests Locked — Account Status: {user.verificationStatus}
                    </h3>
                    <p className="text-xs text-slate-700 leading-relaxed">
                      {user.verificationStatus === 'Rejected by Admin'
                        ? 'Your account verification was rejected by Admin. Update your profile & ID document and resubmit for approval before submitting a sourcing request.'
                        : 'New Buyer accounts require PakWay Admin approval first. Once Admin approves your account, this form unlocks automatically.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigateToSubPage('profile')}
                  className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-emerald-700 text-white text-xs font-extrabold whitespace-nowrap cursor-pointer shrink-0 transition-colors"
                >
                  Open My Profile
                </button>
              </div>
            )}

            <div
              id="customer-request-source-form"
              className="rounded-[2rem] bg-white/95 backdrop-blur-xl p-6 sm:p-10 space-y-8 border border-slate-200/80 shadow-[0_20px_60px_-24px_rgba(15,23,42,0.12)]"
            >
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-5 border-b border-slate-100 pb-6">
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200/70 text-[11px] font-semibold tracking-wide text-emerald-800">
                    <ShoppingBag className="w-3.5 h-3.5 text-emerald-600" />
                    <span>New Sourcing Request · Lahore Markets Only</span>
                  </div>
                  <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
                    Request Source
                  </h1>
                  <p className="text-sm text-slate-500 max-w-xl leading-relaxed">
                    Specify the Lahore items you want sourced and your delivery destination. Verified Lahore riders fulfill every request.
                  </p>
                </div>

                {/* "+" Button to Add Multiple Products */}
                <button
                  type="button"
                  onClick={handleAddProductItem}
                  className="inline-flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200/90 hover:border-emerald-300 text-slate-800 font-display text-xs sm:text-sm font-semibold shadow-2xs transition-all cursor-pointer self-start sm:self-auto shrink-0"
                >
                  <Plus className="w-4 h-4 stroke-[2.25] text-emerald-600" />
                  <span>Add Product</span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-mono text-[11px] font-bold">
                    {productItems.length}
                  </span>
                </button>
              </div>

              {formError && (
                <div className="p-4 rounded-2xl bg-rose-50/90 border border-rose-200 text-xs sm:text-sm font-medium text-rose-700 flex items-center gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                  <span>{formError}</span>
                </div>
              )}

              <form onSubmit={handleSubmitRequestSource} noValidate className="space-y-8">
                <div className="space-y-6">
                  {productItems.map((item, index) => (
                    <div
                      key={item.id}
                      className="rounded-3xl bg-white border border-slate-200/85 p-6 sm:p-8 shadow-[0_6px_28px_-12px_rgba(15,23,42,0.08)] space-y-6"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                        <div className="flex items-center gap-3">
                          <span className="w-8 h-8 rounded-xl bg-slate-900 text-white font-mono text-xs font-bold flex items-center justify-center shadow-xs">
                            #{index + 1}
                          </span>
                          <div>
                            <h3 className="font-display text-base sm:text-lg font-bold text-slate-900 leading-tight">
                              Product #{index + 1} Details
                            </h3>
                            <p className="text-xs text-slate-500 mt-0.5">
                              Fields marked <span className="text-rose-500 font-semibold">*</span> are required · Image optional
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5">
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100/90 border border-slate-200/80 text-[11px] font-semibold text-slate-700">
                            <MapPin className="w-3 h-3 text-emerald-600" />
                            <span>Lahore Only</span>
                          </span>

                          {productItems.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveProductItem(item.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50/80 hover:bg-rose-100 border border-rose-200/70 text-rose-600 text-xs font-semibold transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Remove</span>
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
                        <div className="md:col-span-5">
                          <label className="block text-xs font-semibold text-slate-700 mb-2">
                            Product Type <span className="text-rose-500">*</span>
                          </label>
                          <input
                            type="text"
                            required
                            value={item.productType}
                            onChange={(e) =>
                              handleUpdateProductItem(item.id, {
                                productType: e.target.value,
                              })
                            }
                            placeholder="e.g. Clothes, Shoes, Mithai, Fabric"
                            className="w-full px-4 py-3 rounded-xl bg-slate-50/70 hover:bg-slate-50 border border-slate-200/90 focus:border-emerald-600 focus:bg-white focus:ring-4 focus:ring-emerald-500/10 text-sm font-medium text-slate-900 placeholder:text-slate-400 transition-all outline-none"
                          />
                        </div>

                        <div className="md:col-span-5">
                          <label className="block text-xs font-semibold text-slate-700 mb-2">
                            Product Name <span className="text-rose-500">*</span>
                          </label>
                          <input
                            type="text"
                            required
                            value={item.title}
                            onChange={(e) =>
                              handleUpdateProductItem(item.id, {
                                title: e.target.value,
                              })
                            }
                            placeholder="e.g. Unstitched 3-Piece Lawn Suit"
                            className="w-full px-4 py-3 rounded-xl bg-slate-50/70 hover:bg-slate-50 border border-slate-200/90 focus:border-emerald-600 focus:bg-white focus:ring-4 focus:ring-emerald-500/10 text-sm font-medium text-slate-900 placeholder:text-slate-400 transition-all outline-none"
                          />
                        </div>

                        <div className="md:col-span-2">
                          <label className="block text-xs font-semibold text-slate-700 mb-2">
                            Quantity <span className="text-rose-500">*</span>
                          </label>
                          <input
                            type="number"
                            required
                            min="1"
                            value={item.quantity}
                            onChange={(e) =>
                              handleUpdateProductItem(item.id, {
                                quantity: Math.max(1, Number(e.target.value) || 1),
                              })
                            }
                            className="w-full px-4 py-3 rounded-xl bg-slate-50/70 hover:bg-slate-50 border border-slate-200/90 focus:border-emerald-600 focus:bg-white focus:ring-4 focus:ring-emerald-500/10 font-mono text-sm font-bold text-slate-900 transition-all outline-none"
                          />
                        </div>
                      </div>

                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                          <label className="text-xs font-semibold text-slate-700">
                            Product Specifications <span className="text-rose-500">*</span>
                          </label>
                          <span className="text-[11px] text-slate-400">
                            Color, size, fabric, measurements, or shop preference
                          </span>
                        </div>
                        <textarea
                          rows={3}
                          required
                          value={item.details}
                          onChange={(e) =>
                            handleUpdateProductItem(item.id, {
                              details: e.target.value,
                            })
                          }
                          placeholder="Describe exact color, size, brand/market, measurements, or packaging instructions..."
                          className="w-full px-4 py-3 rounded-xl bg-slate-50/70 hover:bg-slate-50 border border-slate-200/90 focus:border-emerald-600 focus:bg-white focus:ring-4 focus:ring-emerald-500/10 text-sm text-slate-800 placeholder:text-slate-400 leading-relaxed transition-all outline-none resize-y"
                        />
                      </div>

                      {/* Optional Source Product Image Attachment */}
                      <div className="p-5 rounded-2xl bg-slate-50/75 border border-slate-200/80 space-y-4">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div className="flex items-start gap-3.5">
                            <div className="w-10 h-10 rounded-xl bg-white border border-slate-200/90 shadow-2xs flex items-center justify-center shrink-0">
                              <ImageIcon className="w-4 h-4 text-emerald-700" />
                            </div>
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="text-xs sm:text-sm font-bold text-slate-900">
                                  Source Product Reference Image
                                </span>
                                <span className="px-2 py-0.5 rounded-full bg-slate-200/70 text-[10px] font-semibold text-slate-600 uppercase tracking-wider">
                                  Optional
                                </span>
                              </div>
                              <p className="text-xs text-slate-500 leading-relaxed">
                                Attach a photo or screenshot so your Lahore rider and Admin see the exact item.
                              </p>
                            </div>
                          </div>

                          <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-emerald-50/70 border border-slate-200 hover:border-emerald-300 text-slate-800 hover:text-emerald-800 text-xs font-semibold shadow-2xs transition-all cursor-pointer shrink-0 self-start sm:self-auto">
                            <Upload className="w-3.5 h-3.5 text-emerald-600" />
                            <span>
                              {item.sourceImage
                                ? 'Change Image'
                                : 'Attach Image'}
                            </span>
                            <input
                              type="file"
                              accept="image/*"
                              onChange={(e) =>
                                handleProductImageSelect(item.id, e)
                              }
                              className="hidden"
                            />
                          </label>
                        </div>

                        {item.sourceImage && (
                          <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white border border-emerald-200">
                            <div
                              onClick={() =>
                                setPreviewImageModal({
                                  title: item.title || `Product #${index + 1}`,
                                  fileName: item.sourceImage!.name,
                                  dataUrl: item.sourceImage!.dataUrl,
                                })
                              }
                              className="flex items-center gap-3 min-w-0 cursor-pointer group"
                            >
                              {item.sourceImage.dataUrl ? (
                                <img
                                  src={item.sourceImage.dataUrl}
                                  alt={item.sourceImage.name}
                                  className="w-14 h-14 rounded-xl object-cover border-2 border-emerald-400 group-hover:scale-105 transition-transform shrink-0"
                                />
                              ) : (
                                <div className="w-14 h-14 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600 shrink-0">
                                  <FileCheck className="w-5 h-5" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="text-xs font-extrabold text-slate-900 group-hover:text-emerald-700 truncate">
                                  {item.sourceImage.name}
                                </div>
                                <div className="text-[11px] font-bold text-emerald-700">
                                  Click Image to Open Full Preview · {(item.sourceImage.size / 1024).toFixed(1)} KB
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewImageModal({
                                    title: item.title || `Product #${index + 1}`,
                                    fileName: item.sourceImage!.name,
                                    dataUrl: item.sourceImage!.dataUrl,
                                  })
                                }
                                className="px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-extrabold cursor-pointer"
                              >
                                Open Image
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateProductItem(item.id, {
                                    sourceImage: undefined,
                                  })
                                }
                                className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                                <span>Remove</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Price Idea Option */}
                      <div className="p-5 rounded-2xl bg-slate-50/75 border border-slate-200/80 space-y-4">
                        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                          <div className="flex items-start gap-3">
                            <div className="w-8 h-8 rounded-lg bg-white border border-slate-200/80 shadow-2xs flex items-center justify-center shrink-0">
                              <HelpCircle className="w-4 h-4 text-emerald-700" />
                            </div>
                            <div>
                              <span className="text-xs sm:text-sm font-bold text-slate-800 block">
                                Do you know this product&apos;s estimated price?
                              </span>
                              <span className="text-[11px] text-slate-500">
                                Choose whether our rider should verify the local market rate first.
                              </span>
                            </div>
                          </div>

                          <div className="inline-flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 rounded-xl bg-slate-200/70 border border-slate-200/80 self-start lg:self-auto">
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateProductItem(item.id, {
                                  priceKnown: false,
                                  estimatedPriceUSD: undefined,
                                })
                              }
                              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                                !item.priceKnown
                                  ? 'bg-white text-slate-900 shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              No Idea (Rider Checks)
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateProductItem(item.id, {
                                  priceKnown: true,
                                  estimatedPriceUSD: item.estimatedPriceUSD || 100,
                                })
                              }
                              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                                item.priceKnown
                                  ? 'bg-emerald-600 text-white shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Yes, I Know the Price
                            </button>
                          </div>
                        </div>

                        {item.priceKnown && (
                          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200/70">
                            <label className="text-xs font-semibold text-slate-700">
                              Estimated Product Price ($ USD) <span className="text-rose-500">*</span>
                            </label>
                            <div className="relative w-44">
                              <DollarSign className="w-3.5 h-3.5 text-emerald-600 absolute left-3.5 top-1/2 -translate-y-1/2" />
                              <input
                                type="number"
                                required
                                min="1"
                                value={item.estimatedPriceUSD ?? ''}
                                onChange={(e) =>
                                  handleUpdateProductItem(item.id, {
                                    estimatedPriceUSD: Number(e.target.value) || 0,
                                  })
                                }
                                placeholder="100"
                                className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-white border border-slate-200/90 focus:border-emerald-600 focus:ring-4 focus:ring-emerald-500/10 font-mono text-sm font-bold text-slate-900 transition-all outline-none"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}

                  <button
                    type="button"
                    onClick={handleAddProductItem}
                    className="w-full py-3.5 rounded-2xl border border-dashed border-slate-300 hover:border-emerald-400 bg-slate-50/50 hover:bg-emerald-50/40 text-slate-700 hover:text-emerald-800 font-display text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer"
                  >
                    <Plus className="w-4 h-4 stroke-[2.25] text-emerald-600" />
                    <span>Add Another Product</span>
                  </button>

                  {/* Automatic Rider Service Fee Tier Banner (1 Product = Regular Tier, 2+ Products = Extra Tier) */}
                  {(() => {
                    const formAutoTier = resolveAutomaticRiderFeeTier(
                      productItems.length,
                      riderFeeConfig
                    );
                    const isExtraTier = formAutoTier.tier === 'extra-full-day';
                    return (
                      <div
                        className={`rounded-2xl p-5 sm:p-6 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-md ${
                          isExtraTier
                            ? 'bg-gradient-to-br from-slate-900 via-amber-950/90 to-slate-900 border border-amber-700/50 text-white'
                            : 'bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950 border border-slate-800 text-white'
                        }`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                                isExtraTier
                                  ? 'bg-amber-500/15 border-amber-400/30 text-amber-300'
                                  : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                              }`}
                            >
                              Auto-Applied Service Tier
                            </span>
                            <span className="font-display text-sm sm:text-base font-bold text-white">
                              {formAutoTier.tierTitle}
                            </span>
                          </div>
                          <p className="text-xs text-slate-300 leading-relaxed max-w-2xl">
                            {isExtraTier
                              ? `You added ${productItems.length} products in Request Source — Extra Rider Tier Fee ($${riderFeeConfig.extraFullDayFeeUSD.toFixed(2)} USD) is automatically charged.`
                              : `Ordering 1 product automatically applies the Regular Rider Fee ($${riderFeeConfig.regularPerOrderFeeUSD.toFixed(2)} USD). Add a 2nd product to switch to Extra Rider Tier ($${riderFeeConfig.extraFullDayFeeUSD.toFixed(2)} USD).`}
                          </p>
                        </div>

                        <div className="shrink-0 flex sm:flex-col items-center sm:items-end justify-between gap-1 bg-white/10 backdrop-blur-sm px-5 py-3 rounded-2xl border border-white/15">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                            Rider Service Fee
                          </span>
                          <span className="font-mono text-lg sm:text-xl font-extrabold text-white tracking-tight">
                            ${formAutoTier.riderFeeUSD.toFixed(2)} USD
                          </span>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* Exact Delivery Address */}
                <div className="rounded-3xl bg-white border border-slate-200/85 p-6 sm:p-8 shadow-[0_6px_28px_-12px_rgba(15,23,42,0.08)] space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                    <div className="flex items-center gap-3">
                      <span className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center shrink-0">
                        <MapPin className="w-4 h-4" />
                      </span>
                      <div>
                        <h3 className="font-display text-base sm:text-lg font-bold text-slate-900 leading-tight">
                          Exact Delivery Address
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Destination where your sourced Lahore items will be shipped
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      {user.streetAddress && (
                        <button
                          type="button"
                          onClick={() =>
                            setDeliveryAddress({
                              fullName: user.fullName || '',
                              phone: user.phone || '',
                              streetAddress: user.streetAddress || '',
                              aptSuite: user.aptSuite || '',
                              city: user.city || '',
                              stateProvince: user.stateProvince || '',
                              postalCode: user.postalCode || '',
                              country: user.country || '',
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200/80 text-xs font-semibold text-emerald-800 transition-colors cursor-pointer"
                        >
                          Fill from My Profile
                        </button>
                      )}
                      <span className="text-xs font-medium text-slate-500">
                        <span className="text-rose-500 font-semibold">*</span> Required fields
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-2">
                        Recipient Name <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="Enter recipient full name"
                        value={deliveryAddress.fullName}
                        onChange={(e) =>
                          setDeliveryAddress((prev) => ({
                            ...prev,
                            fullName: e.target.value,
                          }))
                        }
                        className="w-full px-4 py-3 rounded-xl bg-slate-50/70 hover:bg-slate-50 border border-slate-200/90 focus:border-emerald-600 focus:bg-white focus:ring-4 focus:ring-emerald-500/10 text-sm font-medium text-slate-900 placeholder:text-slate-400 transition-all outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-2">
                        WhatsApp / Phone Number <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. +1 / +44 / +971 phone number"
                        value={deliveryAddress.phone}
                        onChange={(e) =>
                          setDeliveryAddress((prev) => ({
                            ...prev,
                            phone: e.target.value,
                          }))
                        }
                        className="w-full px-4 py-3 rounded-xl bg-slate-50/70 hover:bg-slate-50 border border-slate-200/90 focus:border-emerald-600 focus:bg-white focus:ring-4 focus:ring-emerald-500/10 text-sm font-medium text-slate-900 placeholder:text-slate-400 transition-all outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-2">
                        Country <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. United Kingdom, UAE, USA"
                        value={deliveryAddress.country}
                        onChange={(e) =>
                          setDeliveryAddress((prev) => ({
                            ...prev,
                            country: e.target.value,
                          }))
                        }
                        className="w-full px-4 py-3 rounded-xl bg-slate-50/70 hover:bg-slate-50 border border-slate-200/90 focus:border-emerald-600 focus:bg-white focus:ring-4 focus:ring-emerald-500/10 text-sm font-medium text-slate-900 placeholder:text-slate-400 transition-all outline-none"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 mb-2">
                        Street Address &amp; House No. <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="House no., building, street name"
                        value={deliveryAddress.streetAddress}
                        onChange={(e) =>
                          setDeliveryAddress((prev) => ({
                            ...prev,
                            streetAddress: e.target.value,
                          }))
                        }
                        className="w-full px-4 py-3 rounded-xl bg-slate-50/70 hover:bg-slate-50 border border-slate-200/90 focus:border-emerald-600 focus:bg-white focus:ring-4 focus:ring-emerald-500/10 text-sm font-medium text-slate-900 placeholder:text-slate-400 transition-all outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-2">
                        Apt / Suite <span className="text-slate-400 font-normal">(Optional)</span>
                      </label>
                      <input
                        type="text"
                        placeholder="Apartment, floor, or suite"
                        value={deliveryAddress.aptSuite}
                        onChange={(e) =>
                          setDeliveryAddress((prev) => ({
                            ...prev,
                            aptSuite: e.target.value,
                          }))
                        }
                        className="w-full px-4 py-3 rounded-xl bg-slate-50/70 hover:bg-slate-50 border border-slate-200/90 focus:border-emerald-600 focus:bg-white focus:ring-4 focus:ring-emerald-500/10 text-sm font-medium text-slate-900 placeholder:text-slate-400 transition-all outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-2">
                        City <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="Enter city"
                        value={deliveryAddress.city}
                        onChange={(e) =>
                          setDeliveryAddress((prev) => ({
                            ...prev,
                            city: e.target.value,
                          }))
                        }
                        className="w-full px-4 py-3 rounded-xl bg-slate-50/70 hover:bg-slate-50 border border-slate-200/90 focus:border-emerald-600 focus:bg-white focus:ring-4 focus:ring-emerald-500/10 text-sm font-medium text-slate-900 placeholder:text-slate-400 transition-all outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-2">
                        State / Province <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="Enter state or province"
                        value={deliveryAddress.stateProvince}
                        onChange={(e) =>
                          setDeliveryAddress((prev) => ({
                            ...prev,
                            stateProvince: e.target.value,
                          }))
                        }
                        className="w-full px-4 py-3 rounded-xl bg-slate-50/70 hover:bg-slate-50 border border-slate-200/90 focus:border-emerald-600 focus:bg-white focus:ring-4 focus:ring-emerald-500/10 text-sm font-medium text-slate-900 placeholder:text-slate-400 transition-all outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-2">
                        Postal Code <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="ZIP / Postal code"
                        value={deliveryAddress.postalCode}
                        onChange={(e) =>
                          setDeliveryAddress((prev) => ({
                            ...prev,
                            postalCode: e.target.value,
                          }))
                        }
                        className="w-full px-4 py-3 rounded-xl bg-slate-50/70 hover:bg-slate-50 border border-slate-200/90 focus:border-emerald-600 focus:bg-white focus:ring-4 focus:ring-emerald-500/10 font-mono text-sm font-semibold text-slate-900 placeholder:text-slate-400 transition-all outline-none"
                      />
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={!isBuyerApproved || submitting}
                  className={`w-full py-4 px-6 rounded-2xl font-display text-base font-bold transition-all flex items-center justify-center gap-2.5 ${
                    isBuyerApproved
                      ? 'bg-gradient-to-r from-emerald-600 via-emerald-700 to-teal-700 hover:from-emerald-500 hover:via-emerald-600 hover:to-teal-600 text-white shadow-xl shadow-emerald-900/15 hover:shadow-emerald-900/25 cursor-pointer'
                      : 'bg-slate-100 border border-slate-200 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  {isBuyerApproved ? (
                    <Send className="w-4 h-4" />
                  ) : (
                    <Lock className="w-4 h-4" />
                  )}
                  <span>
                    {isBuyerApproved
                      ? (submitting ? 'Submitting request…' : 'Submit Request Source')
                      : 'Admin Account Approval Required to Submit'}
                  </span>
                </button>
              </form>
            </div>
          </motion.div>
        )}

        {/* =============================================================== */}
        {/* SUB-PAGE 4: 'rider-chat' (IMPROVED 1-ON-1 CHAT SCREEN & VERIFY PRICE CARD) */}
        {/* =============================================================== */}
        {subPage === 'rider-chat' && showNegotiation && selectedOrder?.assignedRiderName && (
          <motion.div
            key="page-rider-chat"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-4"
          >
            {(() => {
              const riderFixedUSD =
                selectedOrder.riderQuotedProductPriceUSD ||
                selectedOrder.productAmountUSD ||
                0;
              const prodUSD = riderFixedUSD;
              const autoTierInfo = resolveOrderAutomaticRiderTier(
                selectedOrder,
                riderFeeConfig
              );
              const activeTier: RiderServiceFeeTier = autoTierInfo.tier;
              const {
                riderFeeUSD: riderUSD,
                pakwayFeeUSD,
                grandTotalUSD,
                grandTotalPKR,
              } = calculateCustomerDealBreakdown(
                prodUSD,
                activeTier,
                riderFeeConfig
              );
              const isPriceFinalized = Boolean(
                selectedOrder.productPriceFinalizedByCustomer ||
                  selectedOrder.status === 'Deal Locked - Awaiting Bank Deposit'
              );
              const isScamTransferred =
                selectedOrder.status === 'Price Scam Issue - Transferred to Admin' ||
                Boolean(
                  selectedOrder.priceScamIssue?.reported &&
                    selectedOrder.priceScamIssue.status === 'Pending Admin Action'
                );
              const hasAssignedRider = Boolean(selectedOrder.assignedRiderName);
              const chatPartnerTitle = selectedOrder.assignedRiderName
                ? selectedOrder.assignedRiderName
                : 'Order & Price Chat';
              const chatPartnerSubtitle = selectedOrder.assignedRiderName
                ? selectedOrder.assignedRiderCity || 'Verified Lahore Shopper'
                : `${selectedOrder.targetMarket} · Price Verification`;

              return (
                <div className="space-y-5">
                  {/* Clean Top Bar: Order History + Order Info + Rider Switch */}
                  <div className="rounded-2xl bg-white border border-slate-200/85 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => navigateToSubPage('history')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200/90 text-xs font-semibold text-slate-700 transition-colors cursor-pointer shrink-0"
                      >
                        <ArrowLeft className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Order History</span>
                      </button>

                      <div className="h-6 w-px bg-slate-200 hidden sm:block shrink-0" />

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-slate-500">
                          <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white font-mono text-[10px] font-bold">
                            #{selectedOrder.id}
                          </span>
                          <span className="font-semibold text-slate-700">
                            {selectedOrder.targetMarket}
                          </span>
                          <span>·</span>
                          <span>Qty {selectedOrder.quantity}</span>
                        </div>
                        <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 truncate mt-0.5">
                          {selectedOrder.title}
                        </h2>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      {hasAssignedRider && (
                        <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 border border-slate-200/80 text-xs font-semibold text-slate-700">
                          <Lock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span>{selectedOrder.assignedRiderName}</span>
                        </div>
                      )}

                      {canSwitchRider && (
                        <button
                          type="button"
                          onClick={handleDealNotMadeSwitchRider}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 transition-colors cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                          <span>Deal Not Made · Unlock Other Riders</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Main 2-Column Workspace */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                    {/* ========================================================= */}
                    {/* LEFT 7 COLS: MODERN LIVE SOURCING CHAT ROOM */}
                    {/* ========================================================= */}
                    <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200/85 overflow-hidden flex flex-col shadow-[0_12px_32px_-16px_rgba(15,23,42,0.09)]">
                      {/* Calm Light Chat Header */}
                      <div className="bg-white border-b border-slate-100 px-6 py-4 flex items-center justify-between gap-3 shrink-0">
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div className="relative shrink-0">
                            <div className="w-10 h-10 rounded-full bg-slate-900 text-white font-display text-sm font-bold flex items-center justify-center">
                              {chatPartnerTitle.charAt(0).toUpperCase()}
                            </div>
                            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white absolute bottom-0 right-0" />
                          </div>
                          <div className="min-w-0">
                            <h3 className="font-display text-sm sm:text-base font-bold text-slate-900 truncate">
                              {chatPartnerTitle}
                            </h3>
                            <p className="text-xs text-slate-500 truncate">
                              {chatPartnerSubtitle}
                            </p>
                          </div>
                        </div>

                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200/70 text-[11px] font-semibold text-emerald-800 shrink-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          <span>Live Chat</span>
                        </span>
                      </div>

                      {/* Chat Messages Stream */}
                      <div
                        ref={chatFeed}
                        role="log"
                        aria-label="Order conversation"
                        className="h-[clamp(19rem,45vh,33rem)] overflow-y-auto bg-slate-50/70 p-5 sm:p-6 space-y-4"
                      >
                        {(!selectedOrder.chatMessages ||
                          selectedOrder.chatMessages.length === 0) ? (
                          <div className="rounded-2xl bg-white border border-slate-200/80 p-7 text-center space-y-3 shadow-2xs my-2">
                            <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200/70 text-emerald-700 flex items-center justify-center mx-auto">
                              <MessageSquare className="w-5 h-5" />
                            </div>
                            <div className="space-y-1">
                              <div className="font-display text-sm sm:text-base font-bold text-slate-900">
                                Message your rider
                              </div>
                              <p className="text-xs sm:text-sm text-slate-500 max-w-sm mx-auto leading-relaxed">
                                Ask about <strong>{selectedOrder.title}</strong>, verify quality, or request a live shop photo.
                              </p>
                            </div>

                            {/* Quick Inquiry Pills */}
                            <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                              {[
                                'Assalam-o-Alaikum! Is this item available in the market?',
                                'What is the exact shop price in USD?',
                                'Please share a live shop photo of the product.',
                              ].map((promptText) => (
                                <button
                                  key={promptText}
                                  type="button"
                                  onClick={() => sendChat(promptText)}
                                  className="px-3 py-1.5 rounded-full bg-slate-50 hover:bg-emerald-50 border border-slate-200 text-xs font-medium text-slate-700 hover:text-emerald-800 transition-colors cursor-pointer"
                                >
                                  {promptText}
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : (
                          (selectedOrder.chatMessages || []).map((msg) => {
                            const isBuyer = msg.senderRole === 'buyer';
                            return (
                              <div
                                key={msg.id}
                                className={`flex flex-col ${
                                  isBuyer ? 'items-end' : 'items-start'
                                }`}
                              >
                                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mb-1 px-1">
                                  <span className="font-semibold text-slate-700">
                                    {isBuyer ? 'You' : msg.senderName}
                                  </span>
                                  <span>·</span>
                                  <span>{msg.timestamp}</span>
                                </div>
                                <div
                                  className={`max-w-[82%] rounded-2xl px-4 py-3 text-xs sm:text-sm leading-relaxed ${
                                    isBuyer
                                      ? 'bg-slate-900 text-white rounded-br-sm shadow-xs'
                                      : 'bg-white border border-slate-200/90 text-slate-800 rounded-bl-sm shadow-2xs'
                                  }`}
                                >
                                  <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                                  {msg.attachment && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPreviewImageModal({
                                          title: 'Chat Reference Image',
                                          fileName: msg.attachment!.name,
                                          dataUrl: msg.attachment!.dataUrl,
                                        })
                                      }
                                      className="mt-2.5 block rounded-xl overflow-hidden border border-black/10 cursor-pointer text-left"
                                    >
                                      {msg.attachment.dataUrl?.startsWith('data:image/') ? (
                                        <img
                                          src={msg.attachment.dataUrl}
                                          alt={msg.attachment.name}
                                          className="max-h-48 w-auto object-contain bg-slate-100"
                                        />
                                      ) : (
                                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold">
                                          <ImageIcon className="w-3.5 h-3.5" />
                                          <span className="truncate max-w-[200px]">
                                            {msg.attachment.name}
                                          </span>
                                        </span>
                                      )}
                                    </button>
                                  )}
                                  {msg.proposedPriceUSD !== undefined && (
                                    <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/35 font-mono text-xs font-bold text-emerald-900">
                                      Quoted Product Rate: ${msg.proposedPriceUSD.toFixed(2)} USD
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>

                      {/* Docked Composer Footer */}
                      <div className="p-4 bg-white border-t border-slate-100 space-y-2.5 shrink-0">
                        {selectedOrder.chatMessages &&
                          selectedOrder.chatMessages.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {[
                                'What is the final shop price in USD?',
                                'Please share a live shop photo',
                                'Rate confirmed — locking deal now',
                              ].map((chip) => (
                                <button
                                  key={chip}
                                  type="button"
                                  onClick={() => sendChat(chip)}
                                  className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-emerald-50 border border-slate-200/70 text-[11px] font-medium text-slate-600 hover:text-emerald-800 transition-colors cursor-pointer"
                                >
                                  {chip}
                                </button>
                              ))}
                            </div>
                          )}

                        {chatAttachmentDraft && (
                          <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200/80 text-xs font-semibold text-emerald-900">
                            <div className="flex items-center gap-2 truncate">
                              <ImageIcon className="w-4 h-4 text-emerald-600 shrink-0" />
                              <span className="truncate">
                                Attached: {chatAttachmentDraft.name}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setChatAttachmentDraft(null)}
                              className="text-rose-600 hover:text-rose-800 text-xs font-bold cursor-pointer"
                            >
                              Remove
                            </button>
                          </div>
                        )}

                        <input
                          ref={chatFileInputRef}
                          type="file"
                          accept="image/*"
                          onChange={handleChatImageSelect}
                          className="hidden"
                        />

                        {chatError && (
                          <p role="alert" className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
                            {chatError}
                          </p>
                        )}

                        <form
                          onSubmit={handleSendChatMessage}
                          className="flex items-center gap-2 bg-slate-50/80 border border-slate-200/90 focus-within:border-emerald-600 focus-within:bg-white focus-within:ring-4 focus-within:ring-emerald-500/10 rounded-2xl p-1.5 transition-all"
                        >
                          <button
                            type="button"
                            onClick={() => chatFileInputRef.current?.click()}
                            title="Attach product reference photo in chat"
                            aria-label="Attach photo in chat"
                            className="p-2.5 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200/80 text-slate-600 hover:text-emerald-700 transition-colors cursor-pointer shrink-0"
                          >
                            <ImageIcon className="w-4 h-4" />
                          </button>
                          <input
                            type="text"
                            disabled={sendingChat}
                            value={chatInput}
                            onChange={(e) => setChatInput(e.target.value)}
                            placeholder="Message your rider…"
                            aria-label="Write a chat message"
                            className="flex-1 px-2.5 py-2 bg-transparent text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none"
                          />
                          <button
                            type="submit"
                            disabled={sendingChat}
                            className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>Send</span>
                          </button>
                        </form>
                      </div>
                    </div>

                    {/* ========================================================= */}
                    {/* RIGHT 5 COLS: ESCROW BILL SUMMARY & DEAL CONFIRMATION */}
                    {/* ========================================================= */}
                    <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200/85 overflow-hidden flex flex-col justify-between shadow-[0_12px_32px_-16px_rgba(15,23,42,0.09)]">
                      {/* Executive Summary Header */}
                      <div className="bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950 text-white px-6 py-5 flex items-center justify-between gap-3">
                        <div>
                          <div className="text-[11px] font-semibold text-emerald-300">
                            Escrow Breakdown
                          </div>
                          <h3 className="font-display text-base sm:text-lg font-bold text-white mt-0.5">
                            Order summary
                          </h3>
                        </div>
                        <div className="w-10 h-10 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
                          <DollarSign className="w-5 h-5 text-emerald-300" />
                        </div>
                      </div>

                      {/* Card Body */}
                      <div className="p-6 flex-1 flex flex-col justify-between space-y-5">
                        <div className="space-y-4">
                          {priceFinalError && (
                            <div
                              role="alert"
                              className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-2"
                            >
                              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                              <span>{priceFinalError}</span>
                            </div>
                          )}

                          <div className="space-y-1">
                            <h4 className="text-base font-bold text-slate-900">
                              {selectedOrder.title}
                            </h4>
                            <p className="text-xs text-slate-500">
                              {selectedOrder.targetMarket} · Qty {selectedOrder.quantity}
                            </p>
                          </div>

                          {!selectedOrder.riderQuotedProductPriceUSD && (
                            <p
                              role="status"
                              className="rounded-2xl bg-amber-50/90 border border-amber-200/80 px-4 py-3 text-xs sm:text-sm text-amber-900 leading-relaxed"
                            >
                              Waiting for the rider’s price. You can confirm the deal once it arrives.
                            </p>
                          )}

                          {/* Itemized Bill Card */}
                          <div className="rounded-2xl bg-slate-50/80 border border-slate-200/80 p-4 space-y-2.5 text-xs">
                            <div className="flex items-center justify-between gap-3 text-slate-600">
                              <span>Rider Fixed Product Price</span>
                              <span className="font-mono font-bold text-slate-900 whitespace-nowrap">
                                {prodUSD > 0 ? `$${prodUSD.toFixed(2)} USD` : '$0.00 USD'}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-3 text-slate-600">
                              <span>
                                Rider Service Fee (
                                {activeTier === 'extra-full-day'
                                  ? `Extra Tier · ${autoTierInfo.productCount} Products`
                                  : 'Regular Tier · 1 Product'}
                                )
                              </span>
                              <span className="font-mono font-bold text-slate-900 whitespace-nowrap">
                                ${riderUSD.toFixed(2)} USD
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-3 text-emerald-700 font-semibold pt-2 border-t border-slate-200/70">
                              <span>PakWay Escrow Fee (+5%)</span>
                              <span className="font-mono whitespace-nowrap">
                                {prodUSD > 0 ? `+$${pakwayFeeUSD.toFixed(2)} USD` : '$0.00 USD'}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-3 pt-2.5 border-t border-slate-200">
                              <span className="font-display text-xs sm:text-sm font-bold text-slate-900 whitespace-nowrap">
                                Total Escrow Payable
                              </span>
                              <div className="text-right whitespace-nowrap">
                                <div className="font-mono text-base font-bold text-emerald-700">
                                  {prodUSD > 0
                                    ? `$${grandTotalUSD.toFixed(2)} USD`
                                    : '$0.00 USD'}
                                </div>
                                {prodUSD > 0 && (
                                  <div className="font-mono text-[10px] font-semibold text-slate-500">
                                    PKR {grandTotalPKR.toLocaleString()}
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Confirm Deal CTA & Understated Dispute Box */}
                        <div className="space-y-3 pt-3 border-t border-slate-100">
                          <button
                            type="button"
                            disabled={!selectedOrder.riderQuotedProductPriceUSD || isScamTransferred || confirmingDeal}
                            onClick={handleFinalizeAmountAndGoToDeposit}
                            className="disabled:opacity-50 disabled:cursor-not-allowed w-full py-3.5 px-4 rounded-xl bg-gradient-to-r from-emerald-600 via-emerald-700 to-teal-700 hover:from-emerald-500 hover:to-teal-600 text-white font-display text-xs sm:text-sm font-bold shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <Lock className="w-4 h-4 shrink-0" />
                            <span className="text-center leading-tight">
                              {confirmingDeal
                                ? 'Confirming deal…'
                                : prodUSD > 0
                                ? `Confirm Deal & Proceed to Pay ($${grandTotalUSD.toFixed(2)} USD) →`
                                : 'Confirm Deal & Proceed to Pay →'}
                            </span>
                          </button>

                          {isScamTransferred && selectedOrder.priceScamIssue ? (
                            <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 space-y-1.5 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-rose-900 flex items-center gap-1.5">
                                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                                  <span>Scam Price Issue Transferred to Admin</span>
                                </span>
                                <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold uppercase">
                                  Admin Queue
                                </span>
                              </div>
                              <p className="text-[11px] font-semibold text-rose-900">
                                Reported Price: $
                                {selectedOrder.priceScamIssue.scamProductPriceUSD.toFixed(2)}{' '}
                                USD · Rider: {selectedOrder.priceScamIssue.accusedRiderName}
                              </p>
                              <p className="text-[11px] text-rose-700">
                                {selectedOrder.priceScamIssue.reason}
                              </p>
                            </div>
                          ) : (
                            <div className="rounded-2xl bg-slate-50/80 border border-slate-200/80 p-3.5 space-y-2">
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                                  <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                                  <span>Rider Quoted Wrong Price?</span>
                                </span>
                                <span className="text-[11px] font-medium text-slate-400">
                                  Escalate to Admin
                                </span>
                              </div>
                              <input
                                type="text"
                                value={scamReasonInput}
                                onChange={(e) => setScamReasonInput(e.target.value)}
                                placeholder="Optional reason (e.g. inflated shop price)..."
                                aria-label="Scam price complaint reason"
                                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 focus:border-rose-400 text-xs text-slate-900 placeholder:text-slate-400 outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => handleReportScamPriceToAdmin()}
                                className="w-full py-2 px-3 rounded-xl bg-white hover:bg-rose-50 border border-rose-200 text-rose-700 font-display text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  Report Wrong / Scam Price — Transfer to Admin
                                </span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </motion.div>
        )}

        {/* =============================================================== */}
        {/* SUB-PAGE 5: 'payment-deposit' (BANK DEPOSIT & MANDATORY SS PAGE) */}
        {/* =============================================================== */}
        {subPage === 'payment-deposit' && selectedOrder && !depositDue && (
          <p role="status" className="glass-panel rounded-2xl p-5">Loading confirmed payment details…</p>
        )}
        {subPage === 'payment-deposit' && selectedOrder && depositDue && (
          <motion.div
            key="page-payment-deposit"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-6"
          >
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => navigateToSubPage('history')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/90 hover:bg-white border border-slate-200 text-xs font-bold text-slate-700 shadow-2xs cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 text-emerald-600" />
                <span>Back to Order History</span>
              </button>
              <span className="text-xs font-bold text-emerald-800 uppercase tracking-wider">
                Step 4 · Separate Bank Deposit &amp; Mandatory Screenshot (SS) Page
              </span>
            </div>

            <div className="glass-panel rounded-[2.25rem] p-6 sm:p-9 space-y-7 border-2 border-emerald-500/30">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200/80 pb-5">
                <div>
                  <div className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-emerald-700">
                    <Building2 className="w-4 h-4 text-emerald-600" />
                    <span>Official Allied Bank Escrow Deposit</span>
                  </div>
                  <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1">
                    Send Payment &amp; Attach Mandatory Screenshot (SS)
                  </h1>
                </div>

                <div className="px-5 py-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-right">
                  <div className="text-[11px] font-bold uppercase text-emerald-800">
                    Final Locked Amount (incl. 5% PakWay Fee)
                  </div>
                  <div className="font-mono text-xl font-extrabold text-emerald-700">
                    ${(selectedOrder.lockedPriceUSD || 0).toFixed(2)} USD · PKR{' '}
                    {(selectedOrder.lockedPricePKR || 0).toLocaleString()}
                  </div>
                </div>
              </div>

              {/* Mandatory SS Error Alert if user tries to submit without attaching SS */}
              {paymentError && (
                <div role="alert" className="p-4 rounded-2xl bg-rose-50 border-2 border-rose-300 text-xs sm:text-sm font-extrabold text-rose-700 flex items-center gap-2.5">
                  <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
                  <span>{paymentError}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3" aria-label="Payment methods">
                <button
                  type="button"
                  onClick={() => {
                    setPaymentMethodTab('bank');
                    setPaymentError('');
                  }}
                  className={`rounded-xl px-4 py-2 text-sm font-semibold transition-colors cursor-pointer ${
                    paymentMethodTab === 'bank'
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Bank deposit
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPaymentMethodTab('stripe');
                    setPaymentError('');
                  }}
                  className={`rounded-xl px-4 py-2 text-sm font-semibold transition-colors cursor-pointer inline-flex items-center gap-2 ${
                    paymentMethodTab === 'stripe'
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <CreditCard className="w-4 h-4" />
                  <span>Card payment (Stripe)</span>
                </button>
                <span className="text-sm text-slate-600">
                  {paymentMethodTab === 'stripe'
                    ? 'Pay securely in USD with Visa, Mastercard, or debit card via Stripe.'
                    : 'Transfer to Allied Bank Escrow & attach screenshot, or switch to Card payment (Stripe).'}
                </span>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Left: Bank Deposit / Escrow Summary Card */}
                {paymentMethodTab === 'stripe' ? (
                  <div className="rounded-3xl bg-slate-900 text-white p-6 space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                        Stripe Escrow Breakdown
                      </span>
                      <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-[11px] font-bold">
                        Stripe Protected
                      </span>
                    </div>

                    <div className="space-y-2.5 text-xs sm:text-sm">
                      <div className="flex justify-between py-2 border-b border-white/10">
                        <span className="text-slate-400">Order Reference:</span>
                        <span className="font-mono font-bold text-white">#{selectedOrder.id}</span>
                      </div>
                      <div className="flex justify-between py-2 border-b border-white/10">
                        <span className="text-slate-400">Item + Rider Service Subtotal:</span>
                        <span className="font-mono font-bold text-white">
                          $
                          {(
                            (selectedOrder.productAmountUSD ?? 0) +
                            (selectedOrder.riderServiceFeeUSD ?? 0)
                          ).toFixed(2)} USD
                        </span>
                      </div>
                      <div className="flex justify-between py-2 border-b border-white/10 text-emerald-300 font-bold">
                        <span>PakWay Escrow Fee (5%):</span>
                        <span className="font-mono">
                          +${(selectedOrder.pakwayServiceFeeUSD ?? 0).toFixed(2)} USD
                        </span>
                      </div>
                      <div className="flex justify-between pt-2 text-base font-extrabold text-white">
                        <span>Total Card Charge (USD):</span>
                        <span className="font-mono text-emerald-400">
                          ${(selectedOrder.lockedPriceUSD || 0).toFixed(2)} USD
                        </span>
                      </div>
                    </div>

                    <p className="text-xs text-slate-300 leading-relaxed pt-2 border-t border-white/10">
                      Funds stay protected in PakWay Escrow until your Lahore Rider buys the item, uploads the shop bill, and hands the parcel over to NexGen Worldwide Logistic Services.
                    </p>
                  </div>
                ) : (
                  <div className="rounded-3xl bg-slate-900 text-white p-6 space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                        Bank Account Details
                      </span>
                      <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-[11px] font-bold">
                        Allied Bank Escrow
                      </span>
                    </div>

                    <div className="space-y-2.5 text-xs sm:text-sm">
                      <div className="flex justify-between py-2 border-b border-white/10">
                        <span className="text-slate-400">Bank Name:</span>
                        <span className="font-bold text-white">Allied Bank Limited (ABL)</span>
                      </div>
                      <div className="flex justify-between py-2 border-b border-white/10">
                        <span className="text-slate-400">Account Title:</span>
                        <span className="font-bold text-white">PakWay Global Escrow</span>
                      </div>
                      <div className="flex items-center justify-between py-2 border-b border-white/10">
                        <span className="text-slate-400">IBAN Number:</span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-emerald-400">
                            PK36ABPA0001480010048291
                          </span>
                          <button
                            type="button"
                            onClick={handleCopyIban}
                            className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-[10px] font-bold text-white cursor-pointer flex items-center gap-1"
                          >
                            {copiedIban ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-400" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                      <div className="flex justify-between py-1.5 text-xs text-slate-300">
                        <span>Product + Rider Service Subtotal:</span>
                        <span className="font-mono font-bold">
                          $
                          {(
                            (selectedOrder.productAmountUSD ?? 0) +
                            (selectedOrder.riderServiceFeeUSD ?? 0)
                          ).toFixed(2)}
                        </span>
                      </div>
                      <div className="flex justify-between py-1 text-xs text-emerald-300 font-bold">
                        <span>PakWay Service Fee (5%):</span>
                        <span className="font-mono">
                          +${(selectedOrder.pakwayServiceFeeUSD ?? 0).toFixed(2)}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Right: Bank Deposit Screenshot Form OR Stripe Card Checkout */}
                {paymentMethodTab === 'stripe' ? (
                  <StripeCardCheckout
                    orderId={selectedOrder.id}
                    orderTitle={selectedOrder.title}
                    amountUSD={selectedOrder.lockedPriceUSD || 0}
                    onPaymentVerified={handleStripePaymentVerified}
                  />
                ) : (
                  <form
                    onSubmit={handleSubmitPaymentWithMandatorySS}
                    className="rounded-3xl bg-white border border-emerald-500/30 p-6 flex flex-col justify-between gap-5 shadow-xs"
                  >
                    <div className="space-y-3">
                      <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-100 text-amber-900 text-xs font-extrabold">
                        <span>Mandatory Requirement: Payment Screenshot (SS)</span>
                      </div>
                      <h3 className="font-display text-lg font-extrabold text-slate-900">
                        Attach Deposit Screenshot Before Submitting
                      </h3>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        Payment cannot be submitted without attaching your bank transfer screenshot (SS). Please upload your screenshot below first.
                      </p>

                      <input
                        ref={ssFileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleFileSelectForDeposit}
                        className="hidden"
                      />

                      {/* Upload or Quick-Attach Box */}
                      <div className="space-y-2.5 pt-1">
                        <button
                          type="button"
                          disabled={readingScreenshot || submittingDeposit}
                          onClick={() => ssFileInputRef.current?.click()}
                          className="w-full p-4 rounded-2xl border-2 border-dashed border-emerald-400 hover:border-emerald-600 bg-emerald-50/50 hover:bg-emerald-50 flex items-center justify-between gap-3 transition-all cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <Upload className="w-5 h-5 text-emerald-600 shrink-0" />
                            <div className="text-left min-w-0">
                              <div className="text-xs font-extrabold text-slate-900 truncate">
                                {stagedScreenshot
                                  ? stagedScreenshot.name
                                  : 'Click to Upload Payment Screenshot (SS) *'}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {stagedScreenshot
                                  ? 'Screenshot attached & ready to submit ✓'
                                  : 'JPG, PNG or WebP screenshot required'}
                              </div>
                            </div>
                          </div>
                          <span className="px-3 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold shrink-0">
                            {stagedScreenshot ? 'Attached ✓' : 'Browse SS'}
                          </span>
                        </button>

                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={submittingDeposit || readingScreenshot}
                      className="w-full py-4 px-5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-display text-sm font-extrabold shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <CheckCircle2 className="w-5 h-5" />
                      <span>{submittingDeposit ? 'Submitting screenshot…' : 'Submit Payment Deposit & Screenshot (SS) →'}</span>
                    </button>
                  </form>
                )}
              </div>
            </div>
          </motion.div>
        )}

        {/* =============================================================== */}
        {/* SUB-PAGE 6: 'tracking' (PAYMENT VERIFICATION, CARGO WHATSAPP & ORDER COMPLETE) */}
        {/* =============================================================== */}
        {subPage === 'tracking' && selectedOrder && selectedStatus === 'Payment Rejected by Admin' && (
          <section className="glass-panel rounded-2xl p-5 space-y-3">
            <p role="status">Admin rejected the deposit proof. Upload a new screenshot for review.</p>
            <button type="button" className="rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white"
              onClick={() => navigateToSubPage('payment-deposit', selectedOrder.id)}>
              Re-upload deposit screenshot
            </button>
          </section>
        )}
        {subPage === 'tracking' && selectedOrder && depositDue && selectedStatus !== 'Payment Rejected by Admin' && (
          <p role="status" className="glass-panel rounded-2xl p-5">Loading payment verification status…</p>
        )}
        {subPage === 'tracking' && selectedOrder && trackable && (
          <motion.div
            key="page-tracking"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => navigateToSubPage('history')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 shadow-2xs cursor-pointer transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-emerald-600" />
                <span>Back to Order History</span>
              </button>
              <span className="text-xs font-semibold text-slate-500">
                Step 5 · Live Fulfillment &amp; Cargo Tracking
              </span>
            </div>

            {(() => {
              const isVerificationPending =
                selectedOrder.status ===
                  'Payment SS Uploaded - Pending Admin Verification' ||
                selectedOrder.status === 'Payment Under Admin Review';
              const isPaymentVerified = isOrderPaymentVerifiedByAdmin(selectedOrder);
              const isOrderCompleted = selectedOrder.status === 'Delivered';
              const inTransit = selectedOrder.status === 'Purchased & In Transit via GENX';
              const atPakway = selectedOrder.status === 'Submitted to PakWay House' ||
                ((isOrderCompleted || inTransit) && Boolean(selectedOrder.pakwaySubmittedAt));
              const canContactCargo = atPakway || inTransit || isOrderCompleted;
              const purchased = canContactCargo || selectedOrder.status === 'Purchased - Awaiting PakWay House Handover';
              const funded = purchased || selectedOrder.status === 'Product Funds Confirmed';
              const products = selectedOrder.items?.length
                ? selectedOrder.items.map(item => item.title + ' × ' + item.quantity).join(', ')
                : selectedOrder.title + ' × ' + selectedOrder.quantity;
              const whatsappMessage = encodeURIComponent(
                `Assalam-o-Alaikum NexGen! My PakWay order is #${selectedOrder.id}. Products: ${products}. Product price: $${(selectedOrder.productAmountUSD ?? selectedOrder.riderQuotedProductPriceUSD ?? 0).toFixed(2)} USD. Please confirm the parcel details, shipping price and delivery options.`
              );

              const activeRiderDisplay =
                selectedOrder.assignedRiderName || 'Assigned Rider';
              const isStripePaid =
                selectedOrder.paymentMethod === 'stripe' ||
                Boolean(selectedOrder.stripePaymentIntentId);

              const completedCount = 1 + Number(isPaymentVerified) + Number(funded) + Number(purchased) + Number(canContactCargo);
              const progressPct = completedCount * 20;

              const milestones: {
                step: string;
                title: string;
                subtitle: string;
                state: 'done' | 'active' | 'pending';
                badge?: string;
              }[] = [
                {
                  step: '01',
                  title: isStripePaid
                    ? 'Stripe Card Payment Confirmed'
                    : 'Payment Proof Submitted',
                  subtitle: isStripePaid
                    ? `Escrow receipt recorded via ${selectedOrder.stripeCardBrand || 'Card'} •••• ${selectedOrder.stripeCardLast4 || '****'}.`
                    : `Deposit screenshot attached for review; ${activeRiderDisplay} is assigned to your order.`,
                  state: 'done',
                  badge: 'Completed',
                },
                {
                  step: '02',
                  title: isPaymentVerified
                    ? 'Admin Escrow Verification Complete'
                    : 'Pending Admin Payment Verification',
                  subtitle: isPaymentVerified
                    ? 'PakWay Admin verified your deposit and cleared market purchasing.'
                    : 'PakWay Admin is reviewing your payment receipt before authorizing the rider to buy.',
                  state: isPaymentVerified ? 'done' : 'active',
                  badge: isPaymentVerified ? 'Verified' : 'In Review',
                },
                {
                  step: '03',
                  title: 'Product funds',
                  subtitle: funded ? 'Admin confirmed the direct transfer to the vendor.' : selectedOrder.status === 'Vendor Details Sent to Admin' ? 'Admin is arranging the direct payment to the vendor.' : 'The rider will send vendor details and proof to Admin.',
                  state: funded ? 'done' : isPaymentVerified ? 'active' : 'pending',
                },
                {
                  step: '04',
                  title: purchased ? 'Product purchased' : 'Market purchase',
                  subtitle: purchased ? `${activeRiderDisplay} bought your product.` : `The rider will purchase your product in ${selectedOrder.targetMarket}.`,
                  state: purchased ? 'done' : funded ? 'active' : 'pending',
                },
                {
                  step: '05',
                  title: atPakway ? 'Submitted to PakWay House' : canContactCargo ? 'Cargo handover' : 'PakWay House handover',
                  subtitle: canContactCargo ? 'Contact NexGen on WhatsApp for parcel details and shipping charges.' : 'Your rider will submit the purchased parcel to PakWay House.',
                  state: canContactCargo ? 'done' : purchased ? 'active' : 'pending',
                },
              ];

              return (
                <div className="space-y-6">
                  {/* Card 1: Executive Order Summary & Payment Proof Header */}
                  <div className="rounded-3xl bg-white border border-slate-200/85 shadow-[0_14px_40px_-20px_rgba(15,23,42,0.12)] overflow-hidden">
                    <div className="bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950 text-white p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 font-mono text-xs font-bold text-emerald-300">
                            #{selectedOrder.id}
                          </span>
                          {isVerificationPending ? (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-400/30 text-xs font-semibold text-amber-300">
                              <Clock className="w-3.5 h-3.5" />
                              <span>Verification Pending</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-xs font-semibold text-emerald-300">
                              <ShieldCheck className="w-3.5 h-3.5" />
                              <span>Payment Verified ✓</span>
                            </span>
                          )}
                        </div>

                        <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                          {isVerificationPending
                            ? 'Payment Proof Submitted — Order Tracking'
                            : 'Payment Verified ✓ — Live Order Tracking'}
                        </h1>

                        <p className="text-xs sm:text-sm text-slate-300">
                          {selectedOrder.title} · {selectedOrder.targetMarket}
                        </p>
                      </div>

                      <div className="shrink-0 rounded-2xl bg-white/10 backdrop-blur-sm border border-white/15 px-5 py-4 text-left md:text-right">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-300">
                          {isVerificationPending ? 'Amount submitted for review' : 'Total Paid (incl. 5% Fee)'}
                        </div>
                        <div className="font-mono text-2xl font-extrabold text-white tabular-nums mt-0.5">
                          ${(selectedOrder.lockedPriceUSD || 0).toFixed(2)} USD
                        </div>
                        <div className="text-[11px] text-emerald-300 mt-0.5">
                          {isStripePaid ? 'Stripe Card Escrow' : 'Allied Bank Escrow'}
                        </div>
                      </div>
                    </div>

                    {/* Attached Proof & Rider Bar */}
                    <div className="p-5 sm:px-8 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200/80 flex items-center justify-center shrink-0">
                          <FileCheck className="w-5 h-5 text-emerald-600" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                            Attached Payment Proof
                          </div>
                          <div className="text-xs sm:text-sm font-mono font-bold text-slate-900 truncate">
                            {selectedOrder.paymentScreenshot?.name ||
                              `AlliedBank_Deposit_SS_${selectedOrder.id}.png`}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                        {selectedOrder.paymentScreenshot?.dataUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewImageModal({
                                title: `Payment Proof — Order #${selectedOrder.id}`,
                                fileName:
                                  selectedOrder.paymentScreenshot?.name ||
                                  `Payment_Proof_${selectedOrder.id}.png`,
                                dataUrl: selectedOrder.paymentScreenshot?.dataUrl,
                              })
                            }
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer transition-colors"
                          >
                            <ImageIcon className="w-3.5 h-3.5 text-emerald-600" />
                            <span>View Receipt</span>
                          </button>
                        )}
                        <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-50/80 border border-emerald-200/80 text-xs font-semibold text-emerald-900">
                          <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Rider: {activeRiderDisplay}</span>
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Card 2: Connected Milestone Fulfillment Timeline */}
                  <div className="rounded-3xl bg-white border border-slate-200/85 p-6 sm:p-8 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.08)] space-y-6">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-5">
                      <div>
                        <div className="text-xs font-semibold text-emerald-700">
                          Live Order &amp; Cargo Timeline
                        </div>
                        <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 mt-0.5">
                          Product Purchase &amp; Cargo Handover Status
                        </h2>
                      </div>

                      <div className="flex items-center gap-3 self-start sm:self-auto">
                        <div className="w-28 h-2 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-600 transition-all duration-500"
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                        <span className="px-3 py-1 rounded-full bg-slate-900 text-white text-xs font-semibold whitespace-nowrap">
                          {isOrderCompleted
                            ? 'Delivered ✓'
                            : atPakway && !inTransit ? 'Submitted to PakWay House'
                            : canContactCargo ? 'Handed Over to Cargo ✓'
                            : purchased ? 'Product purchased'
                            : isPaymentVerified
                            ? (funded ? 'Purchasing item' : 'Arranging product funds')
                            : 'In Progress'}
                        </span>
                      </div>
                    </div>

                    {/* Vertical Connected Stepper */}
                    <div className="relative pl-1">
                      {milestones.map((m, idx) => {
                        const isLast = idx === milestones.length - 1;
                        return (
                          <div key={m.step} className="relative flex gap-4 sm:gap-5 pb-7 last:pb-0">
                            {/* Connector Spine */}
                            {!isLast && (
                              <div
                                className={`absolute left-[15px] top-9 bottom-0 w-0.5 ${
                                  m.state === 'done'
                                    ? 'bg-emerald-300'
                                    : 'bg-slate-200'
                                }`}
                              />
                            )}

                            {/* Step Indicator Circle */}
                            <div
                              className={`relative z-10 w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 transition-all ${
                                m.state === 'done'
                                  ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/25'
                                  : m.state === 'active'
                                  ? 'bg-amber-50 border-2 border-amber-400 text-amber-600 ring-4 ring-amber-500/10'
                                  : 'bg-white border-2 border-slate-200 text-slate-400'
                              }`}
                            >
                              {m.state === 'done' ? (
                                <CheckCircle2 className="w-4 h-4" />
                              ) : m.state === 'active' ? (
                                <Clock className="w-4 h-4" />
                              ) : (
                                <span className="font-mono text-[11px] font-bold">
                                  {m.step}
                                </span>
                              )}
                            </div>

                            {/* Milestone Content Card */}
                            <div
                              className={`flex-1 rounded-2xl border p-4 sm:p-5 transition-colors ${
                                m.state === 'done'
                                  ? 'bg-emerald-50/45 border-emerald-200/80'
                                  : m.state === 'active'
                                  ? 'bg-amber-50/55 border-amber-200/90 shadow-2xs'
                                  : 'bg-slate-50/60 border-slate-200/75'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-[11px] font-bold text-slate-400">
                                    STEP {m.step}
                                  </span>
                                  <span className="text-slate-300">·</span>
                                  <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
                                    {m.title}
                                  </h3>
                                </div>

                                {m.badge && (
                                  <span
                                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                                      m.state === 'done'
                                        ? 'bg-emerald-100/80 border-emerald-200 text-emerald-800'
                                        : m.state === 'active'
                                        ? 'bg-amber-100/90 border-amber-200 text-amber-900'
                                        : 'bg-white border-slate-200 text-slate-500'
                                    }`}
                                  >
                                    {m.badge}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs sm:text-sm text-slate-600 mt-1.5 leading-relaxed">
                                {m.subtitle}
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* NEXGEN WORLDWIDE LOGISTIC SERVICES WHATSAPP BUTTON */}
                    {canContactCargo && (
                      <div className="rounded-2xl bg-gradient-to-br from-[#075E54] to-[#064e46] text-white p-6 space-y-4 shadow-md">
                        <div className="space-y-1.5">
                          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 text-[11px] font-semibold text-emerald-200">
                            <PhoneCall className="w-3.5 h-3.5" />
                            <span>{atPakway ? 'Submitted to PakWay House' : 'Cargo handover complete'}</span>
                          </div>
                          <h3 className="font-display text-base sm:text-lg font-bold text-white">
                            Contact NexGen on WhatsApp
                          </h3>
                          <p className="text-xs text-emerald-100/90 leading-relaxed max-w-2xl">
                            Ask NexGen directly about your parcel, shipping price and delivery options.
                          </p>
                        </div>

                        <a
                          href={`https://wa.me/923001114369?text=${whatsappMessage}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            setWhatsappConnectedOrders((prev) => ({
                              ...prev,
                              [selectedOrder.id]: true,
                            }));
                            triggerToast(
                              `Opening NexGen WhatsApp (+92 300 1114369) for Order #${selectedOrder.id}!`
                            );
                          }}
                          className="w-full py-3.5 px-5 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] text-slate-950 font-display text-xs sm:text-sm font-bold shadow-lg flex items-center justify-center gap-2 cursor-pointer transition-colors"
                        >
                          <MessageSquare className="w-4 h-4 fill-slate-950" />
                          <span>WhatsApp NexGen · +92 300 1114369</span>
                        </a>
                      </div>
                    )}

                    {/* FINAL DELIVERY CONFIRMATION */}
                    {canContactCargo && (
                      <div className="rounded-2xl bg-slate-50/80 border border-slate-200/85 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="space-y-0.5">
                          <div className="text-xs font-semibold text-emerald-700">
                            Final Delivery Confirmation
                          </div>
                          <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
                            {isOrderCompleted
                              ? 'Your Order is Completed! ✓'
                              : 'Have You Received Your Parcel?'}
                          </h3>
                        </div>

                        {!isOrderCompleted ? (
                          <button
                            type="button"
                            onClick={() => handleCompleteOrder(selectedOrder)}
                            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-500 hover:to-teal-600 text-white font-display text-xs font-bold shadow-md flex items-center gap-1.5 cursor-pointer shrink-0 transition-all"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Parcel Received — Mark Complete</span>
                          </button>
                        ) : (
                          <span className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-display text-xs font-bold flex items-center gap-1.5 shrink-0">
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Order Completed ✓</span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}
          </motion.div>
        )}

        {/* =============================================================== */}
        {/* SUB-PAGE 7: 'profile' (EDIT PROFILE & SUBMIT FOR ADMIN APPROVAL) */}
        {/* =============================================================== */}
        {subPage === 'profile' && (
          <motion.div
            key="page-profile"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => navigateToSubPage('history')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/90 hover:bg-white border border-slate-200 text-xs font-bold text-slate-800 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 text-emerald-600" />
                <span>Back to Order History</span>
              </button>

              <span
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-extrabold border ${
                  user.verificationStatus === 'Verified Buyer'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : user.verificationStatus === 'Rejected by Admin'
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Status: {user.verificationStatus}</span>
              </span>
            </div>

            <div className="glass-panel rounded-[2.25rem] p-6 sm:p-9 space-y-6">
              <div className="space-y-1.5 border-b border-slate-200/70 pb-4">
                <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-900">
                  My Buyer Profile &amp; Account Verification
                </h1>
                <p className="text-xs sm:text-sm text-slate-600">
                  Enter your exact contact, overseas delivery address, and identity details below so PakWay Admin can approve your account and your delivery requests automatically use your own address.
                </p>
              </div>

              {profileSaveError && (
                <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{profileSaveError}</span>
                </div>
              )}

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setProfileSaveError('');
                  if (
                    !profileDraft.fullName.trim() ||
                    !profileDraft.phone.trim() ||
                    !profileDraft.country.trim() ||
                    !profileDraft.streetAddress.trim() ||
                    !profileDraft.city.trim() ||
                    !profileDraft.stateProvince.trim() ||
                    !profileDraft.postalCode.trim()
                  ) {
                    setProfileSaveError(
                      'Please fill in your Full Name, Phone Number, Country, Street Address, City, State/Province, and Postal Code.'
                    );
                    return;
                  }

                  setIsSavingProfile(true);
                  try {
                    const formatted = `${profileDraft.streetAddress.trim()}${
                      profileDraft.aptSuite.trim()
                        ? `, ${profileDraft.aptSuite.trim()}`
                        : ''
                    }, ${profileDraft.city.trim()}, ${profileDraft.stateProvince.trim()} ${profileDraft.postalCode.trim()}, ${profileDraft.country.trim()}`;

                    const updatedProfile: CustomerProfile = {
                      ...user,
                      fullName: profileDraft.fullName.trim(),
                      email: profileDraft.email.trim() || user.email,
                      phone: profileDraft.phone.trim(),
                      country: profileDraft.country.trim(),
                      streetAddress: profileDraft.streetAddress.trim(),
                      aptSuite: profileDraft.aptSuite.trim(),
                      city: profileDraft.city.trim(),
                      stateProvince: profileDraft.stateProvince.trim(),
                      postalCode: profileDraft.postalCode.trim(),
                      shippingAddress: formatted,
                      idDocumentName: profileDraft.idDocumentName || undefined,
                      idDocumentUrl: profileDraft.idDocumentUrl || undefined,
                      profileCompleted: true,
                      verificationStatus:
                        user.verificationStatus === 'Verified Buyer'
                          ? 'Verified Buyer'
                          : 'Pending Admin Verification',
                    };
                    await onUpdateProfile?.(updatedProfile);
                    triggerToast(
                      'Your profile details have been saved and submitted for Admin approval!'
                    );
                  } catch (err) {
                    setProfileSaveError(
                      err instanceof Error
                        ? err.message
                        : 'Could not save profile right now.'
                    );
                  } finally {
                    setIsSavingProfile(false);
                  }
                }}
                className="space-y-5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Full Name <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Your full name"
                      value={profileDraft.fullName}
                      onChange={(e) =>
                        setProfileDraft((prev) => ({ ...prev, fullName: e.target.value }))
                      }
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:border-emerald-600 focus:bg-white text-xs sm:text-sm font-semibold text-slate-900 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Email Address
                    </label>
                    <input
                      type="email"
                      placeholder="your.email@example.com"
                      value={profileDraft.email}
                      onChange={(e) =>
                        setProfileDraft((prev) => ({ ...prev, email: e.target.value }))
                      }
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:border-emerald-600 focus:bg-white text-xs sm:text-sm font-semibold text-slate-900 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      WhatsApp / Phone Number <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. +44 7700 900000"
                      value={profileDraft.phone}
                      onChange={(e) =>
                        setProfileDraft((prev) => ({ ...prev, phone: e.target.value }))
                      }
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:border-emerald-600 focus:bg-white text-xs sm:text-sm font-semibold text-slate-900 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Destination Country <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. United Kingdom, UAE, USA"
                      value={profileDraft.country}
                      onChange={(e) =>
                        setProfileDraft((prev) => ({ ...prev, country: e.target.value }))
                      }
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:border-emerald-600 focus:bg-white text-xs sm:text-sm font-semibold text-slate-900 outline-none"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Street Address &amp; House No. <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Enter your exact street & house number"
                      value={profileDraft.streetAddress}
                      onChange={(e) =>
                        setProfileDraft((prev) => ({
                          ...prev,
                          streetAddress: e.target.value,
                        }))
                      }
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:border-emerald-600 focus:bg-white text-xs sm:text-sm font-semibold text-slate-900 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Apt / Suite (Optional)
                    </label>
                    <input
                      type="text"
                      placeholder="Apartment, floor, or suite"
                      value={profileDraft.aptSuite}
                      onChange={(e) =>
                        setProfileDraft((prev) => ({ ...prev, aptSuite: e.target.value }))
                      }
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:border-emerald-600 focus:bg-white text-xs sm:text-sm font-semibold text-slate-900 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      City <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Enter city"
                      value={profileDraft.city}
                      onChange={(e) =>
                        setProfileDraft((prev) => ({ ...prev, city: e.target.value }))
                      }
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:border-emerald-600 focus:bg-white text-xs sm:text-sm font-semibold text-slate-900 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      State / Province <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Enter state / county"
                      value={profileDraft.stateProvince}
                      onChange={(e) =>
                        setProfileDraft((prev) => ({
                          ...prev,
                          stateProvince: e.target.value,
                        }))
                      }
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:border-emerald-600 focus:bg-white text-xs sm:text-sm font-semibold text-slate-900 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Postal Code <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="ZIP / Postal code"
                      value={profileDraft.postalCode}
                      onChange={(e) =>
                        setProfileDraft((prev) => ({
                          ...prev,
                          postalCode: e.target.value,
                        }))
                      }
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:border-emerald-600 focus:bg-white font-mono text-xs sm:text-sm font-bold text-slate-900 outline-none"
                    />
                  </div>
                </div>

                {/* ID Document Upload */}
                <div className="pt-4 border-t border-slate-200/70 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-800">
                      Identity Verification Document (Passport / Driving License / National ID)
                    </label>
                    <span className="text-[11px] text-slate-500">
                      Reviewed by PakWay Admin
                    </span>
                  </div>
                  <input
                    ref={profileIdInputRef}
                    type="file"
                    accept=".png,.jpg,.jpeg,.webp,.pdf"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      compressImageFileToDataUrl(file).then((dataUrl) => {
                        setProfileDraft((prev) => ({
                          ...prev,
                          idDocumentName: file.name,
                          idDocumentUrl: dataUrl,
                        }));
                      });
                    }}
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => profileIdInputRef.current?.click()}
                      className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-emerald-50 border border-slate-200 text-xs font-bold text-slate-800 inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Upload className="w-4 h-4 text-emerald-600" />
                      <span>
                        {profileDraft.idDocumentName
                          ? 'Replace ID Document'
                          : 'Upload ID Document'}
                      </span>
                    </button>
                    {profileDraft.idDocumentName && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900">
                        <FileCheck className="w-4 h-4 text-emerald-600" />
                        <span>{profileDraft.idDocumentName}</span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="pt-2 flex flex-wrap items-center gap-3">
                  <button
                    type="submit"
                    disabled={isSavingProfile}
                    className="px-6 py-3.5 rounded-2xl bg-gradient-to-r from-emerald-600 via-emerald-700 to-teal-700 hover:from-emerald-500 hover:to-teal-600 text-white font-display text-sm font-extrabold shadow-md transition-all cursor-pointer disabled:opacity-60"
                  >
                    {isSavingProfile
                      ? 'Saving Profile...'
                      : 'Save Profile & Submit for Admin Approval'}
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateToSubPage('create-request')}
                    className="px-5 py-3.5 rounded-2xl bg-white hover:bg-slate-50 border border-slate-200 text-xs sm:text-sm font-bold text-slate-700 cursor-pointer"
                  >
                    Go to Request New Source
                  </button>
                </div>
              </form>
            </div>
          </motion.div>
        )}

      </main>

      {/* FULL-SCREEN CLICK-TO-OPEN IMAGE LIGHTBOX MODAL */}
      <AnimatePresence>
        {previewImageModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setPreviewImageModal(null)}
            className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-3xl rounded-3xl bg-white shadow-2xl border border-emerald-200 overflow-hidden"
            >
              <div className="px-6 py-4 bg-emerald-950 text-white flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-300">
                    Attached Source Product Image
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
                  <img
                    src={previewImageModal.dataUrl}
                    alt={previewImageModal.fileName}
                    className="max-w-full max-h-[68vh] rounded-2xl object-contain border border-white/20 shadow-xl"
                  />
                ) : (
                  <div className="py-16 text-center text-slate-300 space-y-2">
                    <ImageIcon className="w-12 h-12 text-emerald-400 mx-auto" />
                    <div className="text-sm font-bold">{previewImageModal.fileName}</div>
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
