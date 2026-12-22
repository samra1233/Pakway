import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  calculateCustomerDealBreakdown,
  getRiderFixedProductPriceFields,
  isBankDepositDue,
  isPaymentReviewPending,
  isRiderProductPriceLocked,
  releaseRiderOnDealNotMade,
  resolveOrderAutomaticRiderTier,
} from '../utils/riderDealLogic.ts';
import {
  orderCustomerName,
  sanitizeSafeHttpUrl,
} from '../utils/sourceRequestDetails.ts';
import {
  auth,
  db,
  OperationType,
  handleFirestoreError,
  isAdminUser,
} from '../firebase.ts';
import type {
  AdminManagedUserProfile,
  AdminShopArticleItem,
  CustomerProfile,
  PakwayHouseConfig,
  RiderProfile,
  RiderPayoutAccount,
  RiderServiceFeeConfig,
  SourcingOrder,
  RiderWithdrawalRequest,
  UploadedDoc,
} from '../types/index.ts';

function sanitizeString(value: unknown, maxLen: number, fallback = ''): string {
  const str = typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback;
  return str.length > maxLen ? str.slice(0, maxLen) : str;
}

function sanitizeRequiredString(
  value: unknown,
  minLen: number,
  maxLen: number,
  fallback: string
): string {
  const cleaned = typeof value === 'string' ? value.trim() : '';
  const chosen = cleaned.length >= minLen ? cleaned : fallback;
  return chosen.length > maxLen ? chosen.slice(0, maxLen) : chosen;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function parseRiderPayoutAccount(value: unknown): RiderPayoutAccount | undefined {
  if (!isPlainObject(value)) return undefined;
  if (value.method !== 'bank') return undefined;
  const accountTitle = typeof value.accountTitle === 'string' ? value.accountTitle : '';
  const accountNumber = typeof value.accountNumber === 'string' ? value.accountNumber : '';
  const bankName = typeof value.bankName === 'string' ? value.bankName : '';
  if (!accountTitle || !accountNumber || !bankName) return undefined;
  return {
    method: 'bank',
    accountTitle,
    accountNumber,
    bankName,
  };
}

export function stripUndefinedDeep<T>(input: T): T {
  if (Array.isArray(input)) {
    return input.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (isPlainObject(input)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return input;
}

function sanitizeArticlePayload(article: AdminShopArticleItem) {
  return {
    id: sanitizeString(article.id, 64).replace(/[^a-zA-Z0-9_-]/g, '') || `art-${Date.now()}`,
    shopName: sanitizeRequiredString(article.shopName, 2, 200, 'PakWay Article'),
    articleName: sanitizeRequiredString(article.articleName, 1, 200, 'Article'),
    category: sanitizeRequiredString(article.category, 1, 120, 'General'),
    description: sanitizeRequiredString(article.description, 1, 1500, 'Authentic Pakistani item'),
    city: sanitizeRequiredString(article.city, 2, 80, 'Lahore'),
    pricePKR: sanitizeRequiredString(article.pricePKR, 1, 60, 'From Rs 5,000'),
    priceUSD: sanitizeRequiredString(article.priceUSD, 1, 60, '~$18 USD'),
    rating: sanitizeRequiredString(article.rating, 1, 20, '4.9'),
    imageUrl: sanitizeRequiredString(article.imageUrl, 1, 400000, '/placeholder-article.svg'),
    createdAt: sanitizeString(article.createdAt, 80, 'Listed by Admin'),
  };
}

const PRIVATE_DESTINATION = 'Private';

export function sanitizeOrderForCreate(order: SourcingOrder, buyerUid: string) {
  const raw = stripUndefinedDeep({
    id: sanitizeString(order.id, 64).replace(/[^a-zA-Z0-9_-]/g, '') || `PW-${Date.now()}`,
    buyerUid: sanitizeRequiredString(buyerUid, 1, 128, 'unknown'),
    title: sanitizeRequiredString(order.title, 2, 200, 'Sourcing Request'),
    description: sanitizeRequiredString(order.description, 2, 2500, 'Sourcing request details'),
    targetMarket: sanitizeRequiredString(order.targetMarket, 2, 120, 'Lahore'),
    quantity: Math.min(1000, Math.max(1, Number(order.quantity) || 1)),
    destinationAddress: PRIVATE_DESTINATION,
    status: 'Pending Admin Review',
    marketplaceOpen: false,
    createdAt: sanitizeString(order.createdAt, 80, 'Just now'),
    buyerName: order.buyerName ? sanitizeString(order.buyerName, 120) : undefined,
    buyerCountry: order.buyerCountry ? sanitizeString(order.buyerCountry, 80) : undefined,
    refLinkOrImage: order.refLinkOrImage ? sanitizeSafeHttpUrl(order.refLinkOrImage) || sanitizeString(order.refLinkOrImage, 500) : undefined,
    sourceImage: order.sourceImage,
    items: Array.isArray(order.items)
      ? order.items.slice(0, 25).map((item) => ({
          ...item,
          productUrl: sanitizeSafeHttpUrl(item.productUrl),
        }))
      : undefined,
    priceKnown: typeof order.priceKnown === 'boolean' ? order.priceKnown : undefined,
    estimatedPriceUSD:
      typeof order.estimatedPriceUSD === 'number' ? order.estimatedPriceUSD : undefined,
    riderFeeTier: order.riderFeeTier,
    riderServiceFeeUSD:
      typeof order.riderServiceFeeUSD === 'number' ? order.riderServiceFeeUSD : undefined,
    serverCreatedAt: serverTimestamp(),
    serverUpdatedAt: serverTimestamp(),
  });
  return stripUndefinedDeep(raw);
}

const MUTABLE_ORDER_KEYS: (keyof SourcingOrder)[] = [
  'title',
  'description',
  'targetMarket',
  'quantity',
  'refLinkOrImage',
  'sourceImage',
  'buyerName',
  'buyerCountry',
  'status',
  'marketplaceOpen',
  'items',
  'priceKnown',
  'estimatedPriceUSD',
  'assignedRiderUid',
  'assignedRiderId',
  'assignedRiderName',
  'assignedRiderCity',
  'assignedRiderRating',
  'declinedRiderIds',
  'declinedRiderNames',
  'riderFeeTier',
  'riderQuotedProductPriceUSD',
  'productPriceFinalizedByCustomer',
  'productAmountUSD',
  'riderServiceFeeUSD',
  'pakwayServiceFeeUSD',
  'proposedPriceUSD',
  'lockedPriceUSD',
  'lockedPricePKR',
  'priceScamIssue',
  'chatMessages',
  'paymentScreenshot',
  'depositSlip',
  'bankRefNumber',
  'paymentSuccess',
  'paymentMethod',
  'stripePaymentIntentId',
  'stripePaymentStatus',
  'stripeCardBrand',
  'stripeCardLast4',
  'stripeReceiptUrl',
  'purchaseReceipt',
  'trackingNumber',
  'dispatchedAt',
];

export async function logActivityToFirestore(params: {
  user: User;
  role: 'buyer' | 'rider' | 'admin';
  action: string;
  summary: string;
  targetId?: string;
}): Promise<void> {
  const actId = `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const path = `activities/${actId}`;
  try {
    const payload = stripUndefinedDeep({
      id: actId,
      uid: sanitizeRequiredString(params.user.uid, 2, 128, 'unknown'),
      userEmail: params.user.email ? sanitizeString(params.user.email, 160) : undefined,
      userName: params.user.displayName
        ? sanitizeString(params.user.displayName, 120)
        : undefined,
      role: params.role,
      action: sanitizeRequiredString(params.action, 2, 64, 'activity'),
      summary: sanitizeRequiredString(params.summary, 2, 300, 'Platform activity'),
      targetId: params.targetId ? sanitizeString(params.targetId, 128) : undefined,
      createdAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'activities', actId), payload);
  } catch (error) {
    console.warn('Activity log skipped:', error instanceof Error ? error.message : error);
  }
}

export async function recordUserPresenceAndActivity(params: {
  user: User;
  portalRole: 'buyer' | 'rider' | 'admin';
  sessionStatus: 'online' | 'offline';
  action: 'user_login' | 'user_signup' | 'user_logout' | 'portal_switch';
  summary: string;
}): Promise<void> {
  const { user, portalRole, sessionStatus, action, summary } = params;
  const publicPath = `users/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', user.uid));
    if (snap.exists()) {
      await updateDoc(doc(db, 'users', user.uid), {
        sessionStatus,
        activePortal: portalRole,
        lastActivityAt: serverTimestamp(),
        serverUpdatedAt: serverTimestamp(),
      });
    } else if (isAdminUser(user) || portalRole !== 'admin') {
      const defaultVerificationStatus =
        portalRole === 'admin'
          ? 'Admin Verified'
          : portalRole === 'rider'
          ? 'Pending Verification'
          : 'Pending Admin Verification';
      await setDoc(doc(db, 'users', user.uid), {
        uid: user.uid,
        role: portalRole,
        fullName: sanitizeRequiredString(user.displayName || 'PakWay Member', 2, 120, 'PakWay Member'),
        country: portalRole === 'buyer' ? '' : 'Pakistan',
        city: portalRole === 'buyer' ? '' : '',
        verificationStatus: defaultVerificationStatus,
        profileCompleted: portalRole === 'admin',
        sessionStatus,
        activePortal: portalRole,
        lastActivityAt: serverTimestamp(),
        serverCreatedAt: serverTimestamp(),
        serverUpdatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, publicPath);
  }

  await logActivityToFirestore({
    user,
    role: portalRole,
    action,
    summary,
    targetId: user.uid,
  });
}

export async function getCatalogSeededStatus(): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'catalogMeta'));
    return snap.exists() && snap.data()?.articlesSeeded === true;
  } catch {
    return false;
  }
}

export async function markCatalogSeededInFirestore(): Promise<void> {
  try {
    await setDoc(doc(db, 'settings', 'catalogMeta'), {
      articlesSeeded: true,
      serverUpdatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings/catalogMeta');
  }
}

export function subscribeToArticles(
  onData: (articles: AdminShopArticleItem[], snapshotEmpty: boolean) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'articles'),
    (snapshot) => {
      const list: AdminShopArticleItem[] = snapshot.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: String(data.id || d.id),
          shopName: String(data.shopName || ''),
          articleName: String(data.articleName || ''),
          category: String(data.category || ''),
          description: String(data.description || ''),
          city: String(data.city || 'Lahore'),
          pricePKR: String(data.pricePKR || ''),
          priceUSD: String(data.priceUSD || ''),
          rating: String(data.rating || '4.9'),
          imageUrl: String(data.imageUrl || ''),
          createdAt: data.createdAt ? String(data.createdAt) : 'Listed by Admin',
        };
      });
      onData(list, snapshot.empty);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'articles');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export async function syncArticlesToFirestore(
  prevArticles: AdminShopArticleItem[],
  nextArticles: AdminShopArticleItem[],
  actorUser?: User | null
): Promise<void> {
  const prevMap = new Map(prevArticles.map((a) => [a.id, a]));
  const nextMap = new Map(nextArticles.map((a) => [a.id, a]));
  let mutated = false;

  for (const prev of prevArticles) {
    if (!nextMap.has(prev.id)) {
      mutated = true;
      const path = `articles/${prev.id}`;
      try {
        await deleteDoc(doc(db, 'articles', prev.id));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
      if (actorUser) {
        await logActivityToFirestore({
          user: actorUser,
          role: 'admin',
          action: 'article_deleted',
          summary: `Removed featured article "${prev.shopName}"`,
          targetId: prev.id,
        });
      }
    }
  }

  for (const next of nextArticles) {
    const prev = prevMap.get(next.id);
    if (!prev) {
      mutated = true;
      const clean = sanitizeArticlePayload(next);
      const path = `articles/${clean.id}`;
      try {
        await setDoc(doc(db, 'articles', clean.id), {
          ...clean,
          serverCreatedAt: serverTimestamp(),
          serverUpdatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
      if (actorUser) {
        await logActivityToFirestore({
          user: actorUser,
          role: 'admin',
          action: 'article_added',
          summary: `Added featured article "${clean.shopName}"`,
          targetId: clean.id,
        });
      }
    } else if (JSON.stringify(prev) !== JSON.stringify(next)) {
      mutated = true;
      const clean = sanitizeArticlePayload(next);
      const path = `articles/${clean.id}`;
      try {
        await updateDoc(doc(db, 'articles', clean.id), {
          shopName: clean.shopName,
          articleName: clean.articleName,
          category: clean.category,
          description: clean.description,
          city: clean.city,
          pricePKR: clean.pricePKR,
          priceUSD: clean.priceUSD,
          rating: clean.rating,
          imageUrl: clean.imageUrl,
          createdAt: clean.createdAt,
          serverUpdatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
      if (actorUser) {
        await logActivityToFirestore({
          user: actorUser,
          role: 'admin',
          action: 'article_updated',
          summary: `Updated featured article "${clean.shopName}"`,
          targetId: clean.id,
        });
      }
    }
  }

  if (mutated && actorUser && isAdminUser(actorUser)) {
    await markCatalogSeededInFirestore();
  }
}

export function subscribeToRiderFeeConfig(
  onData: (config: RiderServiceFeeConfig) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'settings', 'riderFeeConfig'),
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data() as Record<string, unknown>;
      if (
        typeof data.regularPerOrderFeeUSD === 'number' &&
        typeof data.extraFullDayFeeUSD === 'number'
      ) {
        onData({
          regularPerOrderFeeUSD: data.regularPerOrderFeeUSD,
          extraFullDayFeeUSD: data.extraFullDayFeeUSD,
          updatedAt: data.updatedAt ? String(data.updatedAt) : 'Fixed by Admin',
        });
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, 'settings/riderFeeConfig');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export async function saveRiderFeeConfigToFirestore(
  config: RiderServiceFeeConfig,
  actorUser?: User | null
): Promise<void> {
  const path = 'settings/riderFeeConfig';
  try {
    await setDoc(doc(db, 'settings', 'riderFeeConfig'), {
      regularPerOrderFeeUSD: Number(config.regularPerOrderFeeUSD) || 15,
      extraFullDayFeeUSD: Number(config.extraFullDayFeeUSD) || 35,
      updatedAt: sanitizeString(config.updatedAt, 80, 'Fixed by Admin'),
      serverUpdatedAt: serverTimestamp(),
    });
    if (actorUser) {
      await logActivityToFirestore({
        user: actorUser,
        role: 'admin',
        action: 'fee_updated',
        summary: `Updated Rider Fees: $${config.regularPerOrderFeeUSD} regular / $${config.extraFullDayFeeUSD} full-day`,
        targetId: 'riderFeeConfig',
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export const DEFAULT_PAKWAY_HOUSE_CONFIG: PakwayHouseConfig = {
  hubName: 'PakWay House, Jallo',
  streetAddress: 'Plot 14, Canal Bank Road, Jallo More',
  city: 'Lahore',
  contactPhone: '0306 6003307',
  instructions: 'Hand over parcel with buyer verification code & vendor receipt.',
  updatedAt: 'Configured by Admin',
};

export function subscribeToPakwayHouseConfig(
  onData: (config: PakwayHouseConfig) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'settings', 'pakwayHouseConfig'),
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data() as Record<string, unknown>;
      const hubName = sanitizeString(data.hubName, 160);
      const streetAddress = sanitizeString(data.streetAddress, 300);
      const city = sanitizeString(data.city, 80);
      if (hubName && streetAddress && city) {
        onData({
          hubName,
          streetAddress,
          city,
          contactPhone: data.contactPhone ? sanitizeString(data.contactPhone, 40) : undefined,
          instructions: data.instructions ? sanitizeString(data.instructions, 400) : undefined,
          updatedAt: data.updatedAt ? String(data.updatedAt) : 'Updated by Admin',
        });
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, 'settings/pakwayHouseConfig');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export async function savePakwayHouseConfigToFirestore(
  config: PakwayHouseConfig,
  actorUser?: User | null
): Promise<void> {
  const path = 'settings/pakwayHouseConfig';
  try {
    const clean = stripUndefinedDeep({
      hubName: sanitizeRequiredString(config.hubName, 2, 160, DEFAULT_PAKWAY_HOUSE_CONFIG.hubName),
      streetAddress: sanitizeRequiredString(config.streetAddress, 2, 300, DEFAULT_PAKWAY_HOUSE_CONFIG.streetAddress),
      city: sanitizeRequiredString(config.city, 2, 80, DEFAULT_PAKWAY_HOUSE_CONFIG.city),
      contactPhone: config.contactPhone?.trim() ? sanitizeString(config.contactPhone, 40) : undefined,
      instructions: config.instructions?.trim() ? sanitizeString(config.instructions, 400) : undefined,
      updatedAt: sanitizeString(config.updatedAt, 80, 'Updated by Admin'),
      serverUpdatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'settings', 'pakwayHouseConfig'), clean);
    if (actorUser) {
      await logActivityToFirestore({
        user: actorUser,
        role: 'admin',
        action: 'pakway_address_updated',
        summary: `Updated PakWay House handover address: ${clean.hubName} (${clean.city})`,
        targetId: 'pakwayHouseConfig',
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveUserProfileToFirestore(params: {
  uid: string;
  role: 'buyer' | 'rider' | 'admin';
  fullName: string;
  country?: string;
  city?: string;
  verificationStatus: string;
  profileCompleted?: boolean;
  allowVerificationStatusUpdate?: boolean;
  email?: string;
  phone?: string;
  shippingAddress?: string;
  streetAddress?: string;
  aptSuite?: string;
  stateProvince?: string;
  postalCode?: string;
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
}): Promise<void> {
  const { uid } = params;
  const publicPath = `users/${uid}`;
  const privatePath = `users/${uid}/private/info`;

  const batch = writeBatch(db);
  try {
    const existingSnap = await getDoc(doc(db, 'users', uid));
    const publicPayload = stripUndefinedDeep({
      uid: sanitizeString(uid, 128),
      role: params.role,
      fullName: sanitizeRequiredString(params.fullName, 2, 120, 'PakWay Member'),
      country:
        typeof params.country === 'string'
          ? params.country.trim().slice(0, 80)
          : undefined,
      city:
        typeof params.city === 'string'
          ? params.city.trim().slice(0, 100)
          : undefined,
      verificationStatus: params.role === 'buyer'
        ? 'Verified Buyer'
        : sanitizeRequiredString(params.verificationStatus, 2, 60, 'Pending Verification'),
      profileCompleted:
        typeof params.profileCompleted === 'boolean' ? params.profileCompleted : undefined,
      sessionStatus: 'online' as const,
      activePortal: params.role,
      lastActivityAt: serverTimestamp(),
      serverUpdatedAt: serverTimestamp(),
    });

    if (existingSnap.exists()) {
      const updatePatch: Record<string, unknown> = {
        fullName: publicPayload.fullName,
        sessionStatus: 'online',
        activePortal: params.role,
        lastActivityAt: serverTimestamp(),
        serverUpdatedAt: serverTimestamp(),
      };
      if (publicPayload.country !== undefined) {
        updatePatch.country = publicPayload.country;
      }
      if (publicPayload.city !== undefined) {
        updatePatch.city = publicPayload.city;
      }
      if (publicPayload.profileCompleted !== undefined) {
        updatePatch.profileCompleted = publicPayload.profileCompleted;
      }
      if (params.allowVerificationStatusUpdate) {
        updatePatch.verificationStatus = publicPayload.verificationStatus;
      }
      batch.update(doc(db, 'users', uid), updatePatch);
    } else {
      batch.set(doc(db, 'users', uid), {
        ...publicPayload,
        serverCreatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, publicPath);
  }

  try {
    if (params.idDocumentUrl && params.idDocumentUrl.length > 290000) throw new Error('Choose a smaller identity document.');
    const safeDocUrl =
      typeof params.idDocumentUrl === 'string' && params.idDocumentUrl.length <= 290000
        ? params.idDocumentUrl
        : undefined;

    const trimOpt = (val: string | undefined, maxLen: number) =>
      typeof val === 'string' ? val.trim().slice(0, maxLen) : undefined;

    const privatePayload = stripUndefinedDeep({
      uid: sanitizeString(uid, 128),
      email: trimOpt(params.email, 160),
      phone: trimOpt(params.phone, 40),
      shippingAddress: trimOpt(params.shippingAddress, 400),
      streetAddress: trimOpt(params.streetAddress, 250),
      aptSuite: trimOpt(params.aptSuite, 100),
      stateProvince: trimOpt(params.stateProvince, 100),
      postalCode: trimOpt(params.postalCode, 40),
      idDocumentName: trimOpt(params.idDocumentName, 200),
      idDocumentUrl: safeDocUrl,
      vehicleType: trimOpt(params.vehicleType, 30),
      vehicleModel: trimOpt(params.vehicleModel, 100),
      registrationPlate: trimOpt(params.registrationPlate, 40),
      cnicNumber: trimOpt(params.cnicNumber, 40),
      homeAddress: trimOpt(params.homeAddress, 300),
      cnicFrontName: trimOpt(params.cnicFrontName, 200),
      cnicFrontDataUrl: params.cnicFrontDataUrl,
      cnicBackName: trimOpt(params.cnicBackName, 200),
      cnicBackDataUrl: params.cnicBackDataUrl,
      licenseName: trimOpt(params.licenseName, 200),
      licenseDataUrl: params.licenseDataUrl,
      payoutAccount: params.payoutAccount,
      serverUpdatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'users', uid, 'private', 'info'), privatePayload, {
      merge: true,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, privatePath);
  }
}

export async function activateBuyerAccount(uid: string): Promise<void> {
  const ref = doc(db, 'users', uid);
  const snapshot = await getDoc(ref);
  if (!snapshot.exists()) return;
  const profile = snapshot.data();
  if (profile.role !== 'buyer' || profile.isBlocked === true ||
      profile.verificationStatus === 'Blocked by Admin' || profile.verificationStatus === 'Deleted by Admin' ||
      profile.verificationStatus === 'Verified Buyer') return;
  await updateDoc(ref, {
    verificationStatus: 'Verified Buyer',
    serverUpdatedAt: serverTimestamp(),
  });
}

function mapUserDocsToProfile(
  uid: string,
  pubData: Record<string, unknown>,
  privData: Record<string, unknown>
): {
  role: 'buyer' | 'rider' | 'admin';
  isDeleted: boolean;
  customer?: CustomerProfile;
  rider?: RiderProfile;
} {
  const role: 'buyer' | 'rider' | 'admin' =
    pubData.role === 'rider'
      ? 'rider'
      : pubData.role === 'admin'
      ? 'admin'
      : 'buyer';

  if (role === 'rider') {
    const rawKyc = String(pubData.verificationStatus || '');
    const isDeleted = rawKyc === 'Deleted by Admin';
    const kycStatus: RiderProfile['kycStatus'] =
      rawKyc === 'KYC Verified'
        ? 'KYC Verified'
        : rawKyc === 'Rejected'
        ? 'Rejected'
        : 'Pending Verification';
    return {
      role: 'rider',
      isDeleted,
      rider: {
        uid,
        email: privData.email ? String(privData.email) : undefined,
        fullName: String(pubData.fullName || ''),
        phone: String(privData.phone || ''),
        city: String(pubData.city || ''),
        rating: 4.9,
        completedDeliveries: 0,
        totalEarningsPKR: 0,
        vehicleType:
          privData.vehicleType === 'car' || privData.vehicleType === 'van'
            ? privData.vehicleType
            : 'motorcycle',
        vehicleModel: privData.vehicleModel ? String(privData.vehicleModel) : undefined,
        registrationPlate: privData.registrationPlate
          ? String(privData.registrationPlate)
          : undefined,
        cnicNumber: privData.cnicNumber ? String(privData.cnicNumber) : undefined,
        homeAddress: privData.homeAddress ? String(privData.homeAddress) : undefined,
        kycStatus,
        cnicFrontUrl: privData.cnicFrontName ? String(privData.cnicFrontName) : undefined,
        cnicFrontDataUrl: typeof privData.cnicFrontDataUrl === 'string' ? privData.cnicFrontDataUrl : undefined,
        cnicBackUrl: privData.cnicBackName ? String(privData.cnicBackName) : undefined,
        cnicBackDataUrl: typeof privData.cnicBackDataUrl === 'string' ? privData.cnicBackDataUrl : undefined,
        licenseUrl: privData.licenseName ? String(privData.licenseName) : undefined,
        licenseDataUrl: typeof privData.licenseDataUrl === 'string' ? privData.licenseDataUrl : undefined,
        payoutAccount: parseRiderPayoutAccount(privData.payoutAccount),
        nadraVerifiedDate: kycStatus === 'KYC Verified' ? 'Admin Approved' : 'Pending Review',
        profileCompleted: !isDeleted && Boolean(pubData.profileCompleted),
        isDeleted,
      },
    };
  }

  const rawBuyerStatus = String(pubData.verificationStatus || '');
  const isDeleted = rawBuyerStatus === 'Deleted by Admin';
  const isBlocked = pubData.isBlocked === true || rawBuyerStatus === 'Blocked by Admin' || isDeleted;
  const verificationStatus: CustomerProfile['verificationStatus'] =
    rawBuyerStatus === 'Verified Buyer'
      ? 'Verified Buyer'
      : rawBuyerStatus === 'Blocked by Admin'
      ? 'Blocked by Admin'
      : isDeleted
      ? 'Deleted by Admin'
      : rawBuyerStatus === 'Rejected by Admin'
      ? 'Rejected by Admin'
      : 'Pending Admin Verification';

  return {
    role,
    isDeleted,
    customer: {
      uid,
      fullName: String(pubData.fullName || ''),
      email: String(privData.email || ''),
      phone: privData.phone ? String(privData.phone) : '',
      country: String(pubData.country || ''),
      streetAddress: privData.streetAddress ? String(privData.streetAddress) : '',
      aptSuite: privData.aptSuite ? String(privData.aptSuite) : '',
      shippingAddress: String(privData.shippingAddress || ''),
      city: String(pubData.city || ''),
      stateProvince: String(privData.stateProvince || ''),
      postalCode: String(privData.postalCode || ''),
      idDocumentName: privData.idDocumentName ? String(privData.idDocumentName) : undefined,
      idDocumentUrl: privData.idDocumentUrl ? String(privData.idDocumentUrl) : undefined,
      profileCompleted: !isDeleted && Boolean(pubData.profileCompleted),
      isBlocked,
      isDeleted,
      verificationStatus,
    },
  };
}

export async function loadUserProfileFromFirestore(uid: string): Promise<{
  role?: 'buyer' | 'rider' | 'admin';
  isDeleted?: boolean;
  customer?: CustomerProfile;
  rider?: RiderProfile;
} | null> {
  const publicPath = `users/${uid}`;
  const privatePath = `users/${uid}/private/info`;

  let pubData: Record<string, unknown> | null = null;
  let privData: Record<string, unknown> = {};

  try {
    const pubSnap = await getDoc(doc(db, 'users', uid));
    if (!pubSnap.exists()) return null;
    pubData = pubSnap.data() as Record<string, unknown>;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, publicPath);
  }

  try {
    const privSnap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
    if (privSnap.exists()) {
      privData = privSnap.data() as Record<string, unknown>;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, privatePath);
  }

  if (!pubData) return null;
  return mapUserDocsToProfile(uid, pubData, privData);
}

export function subscribeToUserProfile(
  uid: string,
  onData: (profile: {
    role: 'buyer' | 'rider' | 'admin';
    isDeleted: boolean;
    customer?: CustomerProfile;
    rider?: RiderProfile;
  } | null) => void
): Unsubscribe {
  let latestPub: Record<string, unknown> | null = null;
  let latestPriv: Record<string, unknown> | undefined;

  const emit = () => {
    if (!latestPriv) return;
    if (!latestPub) {
      onData(null);
      return;
    }
    onData(mapUserDocsToProfile(uid, latestPub, latestPriv));
  };

  const unsubPub = onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      latestPub = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
      emit();
    },
    () => {
      // ignore transient listener errors on signout
    }
  );

  const unsubPriv = onSnapshot(
    doc(db, 'users', uid, 'private', 'info'),
    (snap) => {
      latestPriv = snap.exists() ? (snap.data() as Record<string, unknown>) : {};
      emit();
    },
    () => {
      // ignore transient listener errors on signout
    }
  );

  return () => {
    unsubPub();
    unsubPriv();
  };
}

export function subscribeToAllUsersForAdmin(
  adminUser: User,
  onData: (users: AdminManagedUserProfile[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!isAdminUser(adminUser)) {
    return () => {};
  }

  let revision = 0;
  const unsubscribe = onSnapshot(
    collection(db, 'users'),
    (snapshot) => {
      const version = ++revision;
      void (async () => {
        const results: AdminManagedUserProfile[] = await Promise.all(
          snapshot.docs.map(async (d) => {
            const pub = d.data() as Record<string, unknown>;
            let priv: Record<string, unknown> = {};
            try {
              const privSnap = await getDoc(doc(db, 'users', d.id, 'private', 'info'));
              if (privSnap.exists()) {
                priv = privSnap.data() as Record<string, unknown>;
              }
            } catch {
              // ignore missing private subdoc
            }
            const role: AdminManagedUserProfile['role'] =
              pub.role === 'rider'
                ? 'rider'
                : pub.role === 'admin'
                ? 'admin'
                : 'buyer';
            return {
              uid: d.id,
              role,
              fullName: String(pub.fullName || 'PakWay User'),
              email: priv.email ? String(priv.email) : undefined,
              phone: priv.phone ? String(priv.phone) : undefined,
              country: pub.country ? String(pub.country) : undefined,
              city: pub.city ? String(pub.city) : undefined,
              streetAddress: priv.streetAddress ? String(priv.streetAddress) : undefined,
              aptSuite: priv.aptSuite ? String(priv.aptSuite) : undefined,
              stateProvince: priv.stateProvince ? String(priv.stateProvince) : undefined,
              postalCode: priv.postalCode ? String(priv.postalCode) : undefined,
              shippingAddress: priv.shippingAddress ? String(priv.shippingAddress) : undefined,
              verificationStatus: String(pub.verificationStatus || 'Pending Admin Verification'),
              profileCompleted: Boolean(pub.profileCompleted),
              isBlocked: role === 'buyer' && (pub.isBlocked === true || pub.verificationStatus === 'Blocked by Admin' || pub.verificationStatus === 'Deleted by Admin'),
              isDeleted: pub.verificationStatus === 'Deleted by Admin',
              sessionStatus:
                pub.sessionStatus === 'online' || pub.sessionStatus === 'offline'
                  ? pub.sessionStatus
                  : undefined,
              activePortal:
                pub.activePortal === 'buyer' ||
                pub.activePortal === 'rider' ||
                pub.activePortal === 'admin'
                  ? pub.activePortal
                  : undefined,
              idDocumentName: priv.idDocumentName ? String(priv.idDocumentName) : undefined,
              idDocumentUrl: priv.idDocumentUrl ? String(priv.idDocumentUrl) : undefined,
              vehicleType: priv.vehicleType ? String(priv.vehicleType) : undefined,
              vehicleModel: priv.vehicleModel ? String(priv.vehicleModel) : undefined,
              registrationPlate: priv.registrationPlate
                ? String(priv.registrationPlate)
                : undefined,
              cnicNumber: priv.cnicNumber ? String(priv.cnicNumber) : undefined,
              homeAddress: priv.homeAddress ? String(priv.homeAddress) : undefined,
              cnicFrontName: priv.cnicFrontName ? String(priv.cnicFrontName) : undefined,
              cnicFrontDataUrl: typeof priv.cnicFrontDataUrl === 'string' ? priv.cnicFrontDataUrl : undefined,
              cnicBackName: priv.cnicBackName ? String(priv.cnicBackName) : undefined,
              cnicBackDataUrl: typeof priv.cnicBackDataUrl === 'string' ? priv.cnicBackDataUrl : undefined,
              licenseName: priv.licenseName ? String(priv.licenseName) : undefined,
              licenseDataUrl: typeof priv.licenseDataUrl === 'string' ? priv.licenseDataUrl : undefined,
              payoutAccount: parseRiderPayoutAccount(priv.payoutAccount),
            };
          })
        );
        if (version === revision) onData(results);
      })().catch(onError);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'users');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
  return () => { revision++; unsubscribe(); };
}

export async function adminUpdateUserVerificationStatus(params: {
  targetUid: string;
  targetName: string;
  targetRole: 'buyer' | 'rider' | 'admin';
  newStatus: string;
  adminUser: User;
}): Promise<void> {
  const path = `users/${params.targetUid}`;
  try {
    await updateDoc(doc(db, 'users', params.targetUid), {
      verificationStatus: sanitizeRequiredString(params.newStatus, 2, 60, 'Verified Buyer'),
      serverUpdatedAt: serverTimestamp(),
    });
    await logActivityToFirestore({
      user: params.adminUser,
      role: 'admin',
      action:
        params.newStatus.includes('Verified')
          ? 'admin_user_verified'
          : 'admin_user_rejected',
      summary: `Set ${params.targetRole} ${params.targetName} verification to "${params.newStatus}"`,
      targetId: params.targetUid,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminSetBuyerBlocked(params: {
  targetUid: string;
  targetName: string;
  isBlocked: boolean;
  adminUser: User;
}): Promise<void> {
  if (!isAdminUser(params.adminUser)) {
    throw new Error('Sign in with an authorized PakWay Admin account to block or unblock a Buyer.');
  }
  const userRef = doc(db, 'users', params.targetUid);
  try {
    await runTransaction(db, async (transaction) => {
      const target = await transaction.get(userRef);
      if (!target.exists() || target.data().role !== 'buyer') {
        throw new Error('Only a registered Buyer account can be blocked here.');
      }
      if (target.data().verificationStatus === 'Deleted by Admin') {
        throw new Error('This Buyer account was deleted and cannot be reactivated.');
      }
      transaction.update(userRef, {
        verificationStatus: params.isBlocked ? 'Blocked by Admin' : 'Verified Buyer',
        isBlocked: deleteField(),
        serverUpdatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && /Only a registered Buyer|deleted and cannot be reactivated/.test(error.message)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `users/${params.targetUid}`);
  }
  await logActivityToFirestore({
    user: params.adminUser,
    role: 'admin',
    action: params.isBlocked ? 'admin_buyer_blocked' : 'admin_buyer_unblocked',
    summary: `${params.isBlocked ? 'Blocked' : 'Unblocked'} Buyer ${params.targetName}`,
    targetId: params.targetUid,
  });
}

export async function adminDeleteUserAccount(params: {
  targetUid: string;
  targetName: string;
  adminUser: User;
}): Promise<boolean> {
  if (!isAdminUser(params.adminUser)) {
    throw new Error('Sign in with an authorized PakWay Admin account to delete a user.');
  }
  let authIdentityDeleted = false;
  try {
    const token = await params.adminUser.getIdToken();
    const response = await fetch(`/api/admin/users/${encodeURIComponent(params.targetUid)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    const responseData = await response.json().catch(() => null) as { deleted?: boolean } | null;
    if (!response.ok || responseData?.deleted !== true) {
      throw new Error('Admin Auth server route unavailable.');
    }
    authIdentityDeleted = true;
  } catch {
    // Fallback removes personal profile data and leaves a tombstone so the same UID cannot re-enter.
    const userRef = doc(db, 'users', params.targetUid);
    let target;
    try {
      target = await getDoc(userRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `users/${params.targetUid}`);
    }
    if (!target.exists()) {
      throw new Error('This account profile is no longer available. Refresh the Admin user list; Firebase sign-in deletion was not confirmed.');
    } else if (!['buyer', 'rider'].includes(String(target.data().role))) {
      throw new Error('Buyer or Rider account was not found.');
    } else {
      const batch = writeBatch(db);
      batch.update(userRef, {
        fullName: 'Deleted User',
        country: '',
        city: '',
        profileCompleted: false,
        verificationStatus: 'Deleted by Admin',
        isBlocked: deleteField(),
        sessionStatus: 'offline',
        serverUpdatedAt: serverTimestamp(),
      });
      batch.delete(doc(db, 'users', params.targetUid, 'private', 'info'));
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `users/${params.targetUid}`);
      }
    }
  }
  await logActivityToFirestore({
    user: params.adminUser,
    role: 'admin',
    action: authIdentityDeleted ? 'admin_user_deleted' : 'admin_user_profile_removed',
    summary: authIdentityDeleted
      ? `Deleted ${params.targetName} and their PakWay account`
      : `Removed private profile data for ${params.targetName}; access is blocked for this UID`,
    targetId: params.targetUid,
  });
  return authIdentityDeleted;
}

class OrderApprovalError extends Error {}

async function rejectUnclaimedCustomerRequest(orderId: string) {
  const ref = doc(db, 'orders', orderId);
  await runTransaction(db, async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) throw new Error('This sourcing request was not found.');
    const order = snapshot.data();
    if (order.status === 'Rejected by Admin' && order.marketplaceOpen === false) return;
    if (!['Pending Admin Review', 'Approved - Live in Rider Marketplace'].includes(order.status) ||
        order.assignedRiderUid || order.assignedRiderId) {
      throw new Error('This request has changed or already belongs to a Rider. Refresh the order before reviewing it.');
    }
    tx.update(ref, {
      status: 'Rejected by Admin',
      marketplaceOpen: false,
      serverUpdatedAt: serverTimestamp(),
    });
  });
}

async function approvePrivateOrderWithFirestore(orderId: string) {
  const orderRef = doc(db, 'orders', orderId);
  try {
    await runTransaction(db, async (transaction) => {
      const orderSnapshot = await transaction.get(orderRef);
      if (!orderSnapshot.exists()) throw new OrderApprovalError('This sourcing request was not found. Refresh the Admin request list.');
      const order = orderSnapshot.data() as SourcingOrder;
      const alreadyApproved = order.status === 'Approved - Live in Rider Marketplace' &&
        order.marketplaceOpen === true && order.destinationAddress === PRIVATE_DESTINATION;
      if (alreadyApproved) return;
      if (!['Pending Admin Review', 'Rejected by Admin'].includes(order.status)) {
        throw new OrderApprovalError(`This request cannot be approved from its current status (${order.status}).`);
      }
      if (order.assignedRiderUid || order.assignedRiderId) {
        throw new OrderApprovalError('This request is already assigned to a Rider and cannot be reopened.');
      }
      if (order.destinationAddress !== PRIVATE_DESTINATION) {
        throw new OrderApprovalError('This older request needs the Admin server privacy migration. Deploy the updated Admin server and retry.');
      }
      // New requests write their private delivery document atomically with the order.
      // Do not read orderDeliveries here: the deployed rules may allow the Admin to
      // update an order while denying this separate read, which would abort the commit.
      transaction.update(orderRef, {
        status: 'Approved - Live in Rider Marketplace',
        marketplaceOpen: true,
        serverUpdatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof OrderApprovalError) throw error;
    handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
  }
}

export async function approveCustomerSourcingRequest(orderId: string, adminUser: User): Promise<void> {
  if (!isAdminUser(adminUser)) {
    throw new Error('Sign in with the authorized PakWay Admin account to approve a request.');
  }
  let token = '';
  try {
    token = await adminUser.getIdToken(true);
  } catch {
    token = await adminUser.getIdToken(false).catch(() => '');
  }
  let response: Response | undefined;
  if (token) {
    try {
      response = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}/approve`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      // Older hosts may not yet expose the Admin API; secure, already-private requests can still use Rules.
    }
  }
  if (response?.ok) {
    const responseData = await response.json().catch(() => null) as { approved?: boolean; error?: string } | null;
    if (responseData?.approved === true) return;
    if (responseData === null && response.headers.get('content-type')?.includes('text/html')) {
      // A Vite SPA fallback can answer an unregistered API URL with the app shell (HTTP 200).
      await approvePrivateOrderWithFirestore(orderId);
      return;
    }
    throw new Error(responseData?.error || 'The Admin server did not confirm this approval. Refresh the request and try again.');
  }
  if (response && response.status !== 404 && response.status < 500) {
    const responseData = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(responseData?.error || `Could not approve this request (HTTP ${response.status}).`);
  }
  await approvePrivateOrderWithFirestore(orderId);
}

export function subscribeToOrdersForUser(
  user: User,
  portalRole: 'buyer' | 'rider' | 'admin',
  onData: (orders: SourcingOrder[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const parseDocs = (docs: { id: string; data: () => Record<string, unknown> }[]) =>
    docs.map((d) => ({ ...(d.data() as unknown as SourcingOrder), id: d.id }));

  if (portalRole === 'rider') {
    let openOrders: SourcingOrder[] = [];
    let assignedOrders: SourcingOrder[] | undefined;

    const emitMerged = () => {
      if (!assignedOrders) return;
      const merged = new Map<string, SourcingOrder>();
      for (const o of openOrders) merged.set(o.id, o);
      for (const o of assignedOrders) merged.set(o.id, o);
      onData(Array.from(merged.values()));
    };

    const unsubOpen = onSnapshot(
      query(collection(db, 'orders'), where('marketplaceOpen', '==', true), where('destinationAddress', '==', PRIVATE_DESTINATION)),
      (snap) => {
        openOrders = parseDocs(snap.docs);
        emitMerged();
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'orders');
        } catch (wrapped) {
          if (onError && wrapped instanceof Error) onError(wrapped);
        }
      }
    );

    const unsubAssigned = onSnapshot(
      query(collection(db, 'orders'), where('assignedRiderUid', '==', user.uid), where('destinationAddress', '==', PRIVATE_DESTINATION)),
      (snap) => {
        assignedOrders = parseDocs(snap.docs);
        emitMerged();
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'orders');
        } catch (wrapped) {
          if (onError && wrapped instanceof Error) onError(wrapped);
        }
      }
    );

    return () => {
      unsubOpen();
      unsubAssigned();
    };
  }

  const admin = portalRole === 'admin' && isAdminUser(user);
  const scopedQuery = (name: string) => admin
    ? query(collection(db, name))
    : query(collection(db, name), where('buyerUid', '==', user.uid));
  let orders: SourcingOrder[] = [];
  let deliveries: Map<string, ReturnType<typeof deliveryPayload>> | undefined;
  const migrating = new Set<string>();
  const emit = () => {
    if (!deliveries) return;
    onData(orders.map((order) => ({ ...order, ...deliveries?.get(order.id) })));
  };
  const unsubDeliveries = onSnapshot(scopedQuery('orderDeliveries'), (snapshot) => {
    deliveries = new Map(snapshot.docs.map((entry) =>
      [entry.id, entry.data() as ReturnType<typeof deliveryPayload>]
    ));
    emit();
  }, onError);
  const unsubOrders = onSnapshot(scopedQuery('orders'), (snapshot) => {
    orders = parseDocs(snapshot.docs);
    emit();
    if (!admin) return;
    for (const order of orders) {
      if (order.destinationAddress === PRIVATE_DESTINATION || migrating.has(order.id)) continue;
      migrating.add(order.id);
      void migrateDelivery(order.id).catch(onError).finally(() => migrating.delete(order.id));
    }
  }, onError);
  return () => {
    unsubDeliveries();
    unsubOrders();
  };
}

function deliveryPayload(order: SourcingOrder, buyerUid: string) {
  return stripUndefinedDeep({
    buyerUid,
    destinationAddress: sanitizeRequiredString(order.destinationAddress, 2, 400, 'International'),
    deliveryDetails: order.deliveryDetails,
  });
}

async function migrateDelivery(orderId: string) {
  const orderRef = doc(db, 'orders', orderId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(orderRef);
    const order = snapshot.data() as SourcingOrder | undefined;
    if (!order?.buyerUid || order.destinationAddress === PRIVATE_DESTINATION) return;
    transaction.set(doc(db, 'orderDeliveries', orderId), deliveryPayload(order, order.buyerUid));
    transaction.update(orderRef, {
      destinationAddress: PRIVATE_DESTINATION,
      deliveryDetails: deleteField(),
      serverUpdatedAt: serverTimestamp(),
    });
  });
}

export async function sendOrderChatMessage(
  orderId: string,
  riderUid: string,
  message: NonNullable<SourcingOrder['chatMessages']>[number],
) {
  const ref = doc(db, 'orders', orderId);
  await runTransaction(db, async (tx) => {
    const order = (await tx.get(ref)).data() as SourcingOrder | undefined;
    if (!order || !riderUid || order.assignedRiderUid !== riderUid) {
      throw new Error('This conversation has ended. Open the current chat from your orders.');
    }
    const history = order.chatMessages || [];
    if (history.some((item) => item.id === message.id)) return;
    tx.update(ref, {
      chatMessages: [...history.slice(-149), stripUndefinedDeep(message)],
      serverUpdatedAt: serverTimestamp(),
    });
  });
}

export async function confirmBuyerOrderDeal(shownOrder: SourcingOrder, user: User, shownTotalUSD: number) {
  const orderRef = doc(db, 'orders', shownOrder.id);
  const feesRef = doc(db, 'settings', 'riderFeeConfig');
  await runTransaction(db, async (transaction) => {
    const order = (await transaction.get(orderRef)).data() as SourcingOrder | undefined;
    if (!order || order.buyerUid !== user.uid) {
      throw new Error('This order is unavailable for your account.');
    }
    if (isBankDepositDue(order.status) && (order.lockedPriceUSD ?? 0) > 0) return;
    const price = order.riderQuotedProductPriceUSD;
    if (!order.assignedRiderUid || order.assignedRiderUid !== shownOrder.assignedRiderUid ||
      price !== shownOrder.riderQuotedProductPriceUSD || typeof price !== 'number' || price <= 0 ||
      (order.status !== 'In Chat & Price Negotiation' && order.status !== 'Quote Received - Action Required')) {
      throw new Error('The deal has changed. Open the current order to review the latest price.');
    }

    const settings = (await transaction.get(feesRef)).data();
    const fees = {
      regularPerOrderFeeUSD: settings?.regularPerOrderFeeUSD ?? 15,
      extraFullDayFeeUSD: settings?.extraFullDayFeeUSD ?? 35,
    };
    const { tier } = resolveOrderAutomaticRiderTier(order, fees);
    const totals = calculateCustomerDealBreakdown(price, tier, fees);
    if (totals.grandTotalUSD !== shownTotalUSD) {
      throw new Error('The order total changed. Review the updated amount before confirming the deal.');
    }
    transaction.update(orderRef, {
      status: 'Deal Locked - Awaiting Bank Deposit',
      riderFeeTier: tier,
      productPriceFinalizedByCustomer: true,
      productAmountUSD: price,
      riderServiceFeeUSD: totals.riderFeeUSD,
      pakwayServiceFeeUSD: totals.pakwayFeeUSD,
      proposedPriceUSD: totals.grandTotalUSD,
      lockedPriceUSD: totals.grandTotalUSD,
      lockedPricePKR: totals.grandTotalPKR,
      serverUpdatedAt: serverTimestamp(),
    });
  });
}

export async function submitBuyerDepositProof(orderId: string, user: User, screenshot: UploadedDoc) {
  if (!screenshot.dataUrl || !/^data:image\/(jpeg|png|webp);base64,/.test(screenshot.dataUrl) ||
    screenshot.dataUrl.length > 300_000) {
    throw new Error('Attach a JPG, PNG or WebP screenshot that fits the upload limit.');
  }
  const orderRef = doc(db, 'orders', orderId);
  await runTransaction(db, async (transaction) => {
    const order = (await transaction.get(orderRef)).data() as SourcingOrder | undefined;
    if (!order || order.buyerUid !== user.uid) {
      throw new Error('This order is unavailable for your account.');
    }
    if (order.status === 'Payment SS Uploaded - Pending Admin Verification' &&
      order.paymentScreenshot?.dataUrl === screenshot.dataUrl) return;
    if (order.stripePaymentStatus === 'succeeded' || !isBankDepositDue(order.status) || !(Number(order.lockedPriceUSD) > 0)) {
      throw new Error('This order is no longer awaiting a deposit screenshot.');
    }
    transaction.update(orderRef, {
      status: 'Payment SS Uploaded - Pending Admin Verification',
      paymentScreenshot: stripUndefinedDeep(screenshot),
      paymentSuccess: false,
      serverUpdatedAt: serverTimestamp(),
    });
  });
}

/**
 * Release an active Rider using the current server order as the transaction base.
 * This intentionally does not compare the whole cached chat/order object: a new
 * chat message arriving just before the release must not block the Buyer action.
 */
export async function releaseBuyerOrderRider(orderId: string, user: User): Promise<void> {
  const orderRef = doc(db, 'orders', orderId);
  const releasedRider = await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(orderRef);
    const current = snapshot.data() as SourcingOrder | undefined;
    if (!current || current.buyerUid !== user.uid) {
      throw new Error('This order is unavailable for your account. Refresh and try again.');
    }
    if (current.status === 'Approved - Live in Rider Marketplace' && current.marketplaceOpen &&
        !current.assignedRiderUid && !current.assignedRiderId) return null;
    if (!['In Chat & Price Negotiation', 'Quote Received - Action Required'].includes(current.status) ||
        !current.assignedRiderUid) {
      throw new Error('This Rider can no longer be released. Refresh the order to see its current status.');
    }
    const released = releaseRiderOnDealNotMade(current);
    transaction.update(orderRef, {
      status: 'Approved - Live in Rider Marketplace',
      marketplaceOpen: true,
      assignedRiderUid: deleteField(),
      assignedRiderId: deleteField(),
      assignedRiderName: deleteField(),
      assignedRiderCity: deleteField(),
      assignedRiderRating: deleteField(),
      riderQuotedProductPriceUSD: deleteField(),
      productPriceFinalizedByCustomer: false,
      productAmountUSD: deleteField(),
      proposedPriceUSD: deleteField(),
      lockedPriceUSD: deleteField(),
      lockedPricePKR: deleteField(),
      declinedRiderIds: released.declinedRiderIds || [],
      declinedRiderNames: released.declinedRiderNames || [],
      chatMessages: [],
      serverUpdatedAt: serverTimestamp(),
    });
    return current.assignedRiderName || 'the Rider';
  });

  if (releasedRider) await logActivityToFirestore({
    user, role: 'buyer', action: 'order_updated', targetId: orderId,
    summary: `Buyer released ${releasedRider} from sourcing request #${orderId}`,
  });
}

export async function reviewOrderPayment(shown: SourcingOrder, admin: User, approve: boolean) {
  if (!isAdminUser(admin)) throw new Error('Sign in with a verified PakWay Admin account to review payments.');
  const orderRef = doc(db, 'orders', shown.id);
  const status = approve ? 'Payment Verified - Proceed with Purchase & Dispatch' : 'Payment Rejected by Admin';
  const changed = await runTransaction(db, async (tx) => {
    const current = (await tx.get(orderRef)).data() as SourcingOrder | undefined;
    if (!current) throw new Error('This order is no longer available.');
    const receipt = current.paymentScreenshot || current.depositSlip;
    const shownReceipt = shown.paymentScreenshot || shown.depositSlip;
    if (receipt?.dataUrl !== shownReceipt?.dataUrl || receipt?.uploadedAt !== shownReceipt?.uploadedAt ||
        current.lockedPriceUSD !== shown.lockedPriceUSD || current.lockedPricePKR !== shown.lockedPricePKR ||
        current.stripePaymentIntentId !== shown.stripePaymentIntentId) {
      throw new Error('The payment details changed. Reopen the receipt and review it again.');
    }
    if (current.status === status && current.paymentSuccess === approve) return false;
    if (current.status !== shown.status || !(isPaymentReviewPending(current.status) ||
        (approve && current.status === 'Payment Rejected by Admin'))) {
      throw new Error('The order status changed. Reopen the order to see its current payment status.');
    }
    if (approve && (!receipt?.dataUrl || !(current.lockedPriceUSD && current.lockedPriceUSD > 0))) {
      throw new Error('Approval requires a viewable receipt and a locked order total.');
    }
    tx.update(orderRef, { status, paymentSuccess: approve, marketplaceOpen: false, serverUpdatedAt: serverTimestamp() });
    return true;
  });
  if (changed) await logActivityToFirestore({
    user: admin, role: 'admin', action: 'order_updated', targetId: shown.id,
    summary: `Order #${shown.id} status changed to "${status}"`,
  });
}

export async function lockOrderProductPrice(orderId: string, user: User, priceUSD: number) {
  const price = getRiderFixedProductPriceFields(priceUSD);
  const orderRef = doc(db, 'orders', orderId);
  return runTransaction(db, async (transaction) => {
    const order = (await transaction.get(orderRef)).data() as SourcingOrder | undefined;
    if (!order || order.assignedRiderUid !== user.uid) {
      throw new Error('This request is no longer assigned to you.');
    }
    if (isRiderProductPriceLocked(order)) {
      if (order.riderQuotedProductPriceUSD === price.riderQuotedProductPriceUSD) {
        return price.riderQuotedProductPriceUSD;
      }
      throw new Error('The product price is already locked. Refresh the order to see the saved price.');
    }
    if (order.status !== 'In Chat & Price Negotiation' && order.status !== 'Quote Received - Action Required') {
      throw new Error('This order is no longer waiting for a product price.');
    }
    transaction.update(orderRef, { ...price, serverUpdatedAt: serverTimestamp() });
    return price.riderQuotedProductPriceUSD;
  });
}

export async function claimMarketplaceOrder(orderId: string, user: User, rider: RiderProfile) {
  const ref = doc(db, 'orders', orderId);
  const slot = doc(db, 'riderAssignments', user.uid);
  await runTransaction(db, async (tx) => {
    const current = (await tx.get(ref)).data();
    if (current?.assignedRiderUid === user.uid) return;
    if (!current?.marketplaceOpen || current.assignedRiderUid ||
        current.declinedRiderIds?.includes(user.uid)) {
      throw new Error('This order is no longer available to claim.');
    }
    tx.set(slot, { orderId });
    tx.update(ref, {
      status: 'In Chat & Price Negotiation',
      marketplaceOpen: false,
      assignedRiderUid: user.uid,
      assignedRiderId: user.uid,
      assignedRiderName: rider.fullName.trim() || 'Verified Rider',
      assignedRiderCity: rider.city,
      assignedRiderRating: rider.rating,
      serverUpdatedAt: serverTimestamp(),
    });
  });
}

export async function saveRiderPayoutAccount(
  uid: string,
  account: RiderPayoutAccount
): Promise<RiderPayoutAccount> {
  const user = auth.currentUser;
  if (!user || user.uid !== uid) throw new Error('Sign in as this Rider to save payout details.');
  const safe: RiderPayoutAccount = {
    method: 'bank',
    accountTitle: sanitizeRequiredString(account.accountTitle, 2, 120, ''),
    accountNumber: sanitizeRequiredString(account.accountNumber, 6, 64, ''),
    ...(account.method === 'bank'
      ? { bankName: sanitizeRequiredString(account.bankName || '', 2, 100, '') }
      : {}),
  };
  if (!safe.accountTitle || !safe.accountNumber || !safe.bankName) {
    throw new Error('Enter the account holder, account number and required bank details.');
  }
  const profileRef = doc(db, 'users', uid, 'private', 'info');
  await setDoc(profileRef, {
    uid,
    payoutAccount: safe,
    serverUpdatedAt: serverTimestamp(),
  }, { merge: true });
  const savedProfile = await getDoc(profileRef);
  const persisted = parseRiderPayoutAccount(savedProfile.data()?.payoutAccount);
  if (!persisted || persisted.accountTitle !== safe.accountTitle ||
      persisted.accountNumber !== safe.accountNumber || persisted.bankName !== safe.bankName) {
    throw new Error('Bank details were not confirmed by Firestore. Please retry.');
  }
  return safe;
}

export async function requestOrderWithdrawal(order: SourcingOrder) {
  const user = auth.currentUser;
  if (!user || order.assignedRiderUid !== user.uid) {
    throw new Error('Only the assigned Rider can request this payout.');
  }
  const orderRef = doc(db, 'orders', order.id);
  const withdrawalRef = doc(db, 'riderWithdrawals', order.id);
  const privateRef = doc(db, 'users', user.uid, 'private', 'info');
  let activePath = `orders/${order.id}`;
  try {
    await runTransaction(db, async (tx) => {
      activePath = `orders/${order.id}`;
      const [orderSnap, privateSnap] = await Promise.all([
        tx.get(orderRef), tx.get(privateRef),
      ]);
      const current = orderSnap.data() as SourcingOrder | undefined;
      const profile = privateSnap.data();
      const parsedAccount = parseRiderPayoutAccount(profile?.payoutAccount);
      const account: RiderPayoutAccount | undefined = parsedAccount
        ? {
            method: 'bank',
            accountTitle: sanitizeRequiredString(parsedAccount.accountTitle, 2, 120, ''),
            accountNumber: sanitizeRequiredString(parsedAccount.accountNumber, 6, 64, ''),
            ...(parsedAccount.bankName
              ? { bankName: sanitizeRequiredString(parsedAccount.bankName, 2, 100, '') }
              : {}),
          }
        : undefined;
      if (!current || current.assignedRiderUid !== user.uid) throw new Error('This order is not assigned to you.');
      if (!['Submitted to PakWay House', 'Purchased & In Transit via GENX', 'Delivered'].includes(current.status)) {
        throw new Error('Payout becomes available after PakWay House handover.');
      }
      if (current.withdrawal) throw new Error('A payout request already exists for this order.');
      if (!account || !account.accountTitle || !account.accountNumber || !account.bankName) {
        throw new Error('Add your payout account details before requesting a payout.');
      }
      const feeUSD = Number(current.riderServiceFeeUSD || 0);
      const grossCents = Number.isFinite(feeUSD) ? Math.trunc(Math.round(feeUSD * 100)) : 0;
      if (grossCents <= 0) throw new Error('This order has no payable Rider service fee.');
      const feeCents = Math.trunc(Math.round(grossCents / 20));
      const requestPayload = {
        id: current.id,
        orderId: current.id,
        riderUid: user.uid,
        riderName: sanitizeRequiredString(current.assignedRiderName || user.displayName || 'Rider', 2, 120, 'Rider'),
        buyerName: sanitizeRequiredString(current.buyerName || 'Customer', 2, 120, 'Customer'),
        title: sanitizeRequiredString(current.title, 2, 200, 'Sourcing Order'),
        targetMarket: sanitizeRequiredString(current.targetMarket, 2, 120, 'Lahore'),
        payoutAccount: account,
        grossCents,
        feeCents,
        netCents: grossCents - feeCents,
        status: 'Requested' as const,
        requestedAt: serverTimestamp(),
        serverCreatedAt: serverTimestamp(),
        serverUpdatedAt: serverTimestamp(),
      };
      activePath = `riderWithdrawals/${order.id}`;
      tx.update(orderRef, {
        withdrawal: {
          grossCents, feeCents, netCents: grossCents - feeCents,
          status: 'Requested', requestedAt: serverTimestamp(),
        },
        serverUpdatedAt: serverTimestamp(),
      });
      tx.set(withdrawalRef, requestPayload);
    });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code) {
      handleFirestoreError(error, OperationType.WRITE, activePath);
    }
    throw error;
  }
}

export function subscribeToRiderWithdrawalRequests(
  adminUser: User,
  onData: (requests: RiderWithdrawalRequest[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  if (!isAdminUser(adminUser)) return () => {};
  return onSnapshot(collection(db, 'riderWithdrawals'), (snapshot) => {
    onData(snapshot.docs.map((d) => ({
      ...(d.data() as Omit<RiderWithdrawalRequest, 'id'>), id: d.id,
    })));
  }, (error) => {
    handleFirestoreError(error, OperationType.LIST, 'riderWithdrawals');
    onError?.(error);
  });
}

export function subscribeToRiderWithdrawalsForRider(
  riderUid: string,
  onData: (requests: RiderWithdrawalRequest[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  if (!riderUid) return () => {};
  return onSnapshot(
    query(collection(db, 'riderWithdrawals'), where('riderUid', '==', riderUid)),
    (snapshot) => {
      onData(snapshot.docs.map((d) => ({
        ...(d.data() as Omit<RiderWithdrawalRequest, 'id'>),
        id: d.id,
      })));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'riderWithdrawals');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

export async function markRiderWithdrawalPaid(request: RiderWithdrawalRequest): Promise<void> {
  const adminUser = auth.currentUser;
  if (!adminUser || !isAdminUser(adminUser)) throw new Error('Only the verified Admin can clear a payout request.');
  const orderRef = doc(db, 'orders', request.orderId);
  const withdrawalRef = doc(db, 'riderWithdrawals', request.id);
  let activePath = `orders/${request.orderId}`;
  try {
    await runTransaction(db, async (tx) => {
      activePath = `orders/${request.orderId}`;
      const [orderSnap, withdrawalSnap] = await Promise.all([tx.get(orderRef), tx.get(withdrawalRef)]);
      const order = orderSnap.data() as SourcingOrder | undefined;
      const current = withdrawalSnap.data() as RiderWithdrawalRequest | undefined;
      if (!current) {
        throw new Error('This withdrawal request record could not be found. Refresh and retry.');
      }
      if (current.status === 'Paid' && (!order?.withdrawal || order.withdrawal.status === 'Paid')) {
        throw new Error('This payout has already been marked as Paid.');
      }
      if (!order || !order.withdrawal || current.status !== 'Requested' || order.withdrawal.status !== 'Requested') {
        throw new Error('This payout was already updated. Refresh the request list.');
      }
      if (
        current.riderUid !== order.assignedRiderUid ||
        Math.round(Number(current.grossCents)) !== Math.round(Number(order.withdrawal.grossCents)) ||
        Math.round(Number(current.feeCents)) !== Math.round(Number(order.withdrawal.feeCents)) ||
        Math.round(Number(current.netCents)) !== Math.round(Number(order.withdrawal.netCents))
      ) {
        throw new Error('Payout details no longer match the order. Review the request again.');
      }
      const nextWithdrawal: Record<string, unknown> = {
        grossCents: order.withdrawal.grossCents,
        feeCents: order.withdrawal.feeCents,
        netCents: order.withdrawal.netCents,
        status: 'Paid',
        paidAt: serverTimestamp(),
        paidBy: adminUser.uid,
      };
      if (order.withdrawal.requestedAt !== undefined) {
        nextWithdrawal.requestedAt = order.withdrawal.requestedAt;
      }
      activePath = `riderWithdrawals/${request.id}`;
      tx.update(withdrawalRef, {
        status: 'Paid',
        paidAt: serverTimestamp(),
        paidBy: adminUser.uid,
        serverUpdatedAt: serverTimestamp(),
      });
      activePath = `orders/${request.orderId}`;
      tx.update(orderRef, {
        withdrawal: nextWithdrawal,
        serverUpdatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code) {
      handleFirestoreError(error, OperationType.WRITE, activePath);
    }
    throw error;
  }
}

export async function syncOrdersToFirestore(
  prevOrders: SourcingOrder[],
  nextOrders: SourcingOrder[],
  user: User,
  portalRole: 'buyer' | 'rider' | 'admin'
): Promise<void> {
  const prevMap = new Map(prevOrders.map((o) => [o.id, o]));
  const nextMap = new Map(nextOrders.map((o) => [o.id, o]));

  // Deletions (Admin only)
  for (const prev of prevOrders) {
    if (!nextMap.has(prev.id)) {
      const path = `orders/${prev.id}`;
      try {
        const batch = writeBatch(db);
        batch.delete(doc(db, 'orders', prev.id));
        batch.delete(doc(db, 'orderDeliveries', prev.id));
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
      await logActivityToFirestore({
        user,
        role: portalRole,
        action: 'order_deleted',
        summary: `Removed order #${prev.id} (${prev.title})`,
        targetId: prev.id,
      });
    }
  }

  // Creations & Diff Updates
  for (const next of nextOrders) {
    const prev = prevMap.get(next.id);
    if (!prev) {
      const cleanOrder = sanitizeOrderForCreate(next, next.buyerUid || user.uid);
      const path = `orders/${cleanOrder.id}`;
      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'orders', cleanOrder.id), cleanOrder);
        batch.set(doc(db, 'orderDeliveries', cleanOrder.id), deliveryPayload(next, cleanOrder.buyerUid));
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
      await logActivityToFirestore({
        user,
        role: portalRole,
        action: 'order_created',
        summary: `Submitted order #${cleanOrder.id}: ${cleanOrder.title}`,
        targetId: cleanOrder.id,
      });
      continue;
    }

    // Review only changes the request status. Avoid validating or rewriting legacy
    // order fields and private delivery information as part of this action.
    if (portalRole === 'admin' && next.status === 'Rejected by Admin' &&
        ['Pending Admin Review', 'Approved - Live in Rider Marketplace'].includes(prev.status)) {
      if (!isAdminUser(user)) throw new Error('Sign in with the authorized PakWay Admin account.');
      await rejectUnclaimedCustomerRequest(next.id);
      await logActivityToFirestore({
        user, role: 'admin', action: 'order_rejected',
        summary: `Rejected sourcing request #${next.id}`, targetId: next.id,
      });
      continue;
    }

    // Admin order subscriptions migrate legacy public delivery addresses in the background.
    // If the Admin clicks Verify during that migration, the publish rule still sees the old
    // address and denies the status change. Finish the privacy migration before publishing.
    if (
      portalRole === 'admin' &&
      next.status === 'Approved - Live in Rider Marketplace' &&
      (prev.status === 'Pending Admin Review' || prev.status === 'Rejected by Admin')
    ) {
      await migrateDelivery(next.id);
    }

    if (prev === next) continue;
    const enrichedNext: SourcingOrder = {
      ...next,
      marketplaceOpen: next.status === 'Approved - Live in Rider Marketplace',
      assignedRiderUid: next.assignedRiderUid ?? (next.assignedRiderName
        ? (portalRole === 'rider' ? user.uid : prev.assignedRiderUid) : undefined),
    };

    const patch: Record<string, unknown> = {};
    let hasChanges = false;

    for (const key of MUTABLE_ORDER_KEYS) {
      const oldVal = prev[key];
      const newVal = enrichedNext[key];
      if (JSON.stringify(oldVal) !== JSON.stringify(newVal)) {
        hasChanges = true;
        if (newVal === undefined) {
          patch[key] = deleteField();
        } else if (key === 'chatMessages' && Array.isArray(newVal)) {
          patch[key] = stripUndefinedDeep(newVal.slice(-150));
        } else if (key === 'items' && Array.isArray(newVal)) {
          patch[key] = stripUndefinedDeep(
            newVal.slice(0, 25).map((item) => ({
              ...item,
              productUrl: sanitizeSafeHttpUrl(item.productUrl),
            }))
          );
        } else if (
          key === 'declinedRiderNames' && Array.isArray(newVal)
        ) {
          patch[key] = newVal.slice(0, 25);
        } else {
          patch[key] = stripUndefinedDeep(newVal);
        }
      }
    }

    if (hasChanges) {
      patch.serverUpdatedAt = serverTimestamp();
      const path = `orders/${next.id}`;
      try {
        const ref = doc(db, 'orders', next.id);
        await runTransaction(db, async tx => {
          const current = (await tx.get(ref)).data();
          if (!current || current.status !== prev.status || current.assignedRiderUid !== prev.assignedRiderUid ||
              Object.keys(patch).some(key => key !== 'serverUpdatedAt' &&
                JSON.stringify(current[key]) !== JSON.stringify(prev[key as keyof SourcingOrder]))) {
            throw new Error('Order changed. Reopen it and try again.');
          }
          tx.update(ref, { ...patch, serverUpdatedAt: serverTimestamp() });
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
      const statusChanged = prev.status !== enrichedNext.status;
      await logActivityToFirestore({
        user,
        role: portalRole,
        action: 'order_updated',
        summary: statusChanged
          ? `Order #${next.id} status changed to "${enrichedNext.status}"`
          : `Updated order #${next.id} details`,
        targetId: next.id,
      });
    }
  }
}
