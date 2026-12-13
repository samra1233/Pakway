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
  resolveOrderAutomaticRiderTier,
} from '../utils/riderDealLogic.ts';
import {
  db,
  OperationType,
  handleFirestoreError,
  isAdminUser,
} from '../firebase.ts';
import type {
  AdminManagedUserProfile,
  AdminShopArticleItem,
  CustomerProfile,
  RiderProfile,
  RiderServiceFeeConfig,
  SourcingOrder,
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
    refLinkOrImage: order.refLinkOrImage ? sanitizeString(order.refLinkOrImage, 500) : undefined,
    sourceImage: order.sourceImage,
    items: Array.isArray(order.items) ? order.items.slice(0, 25) : undefined,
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
  cnicBackName?: string;
  licenseName?: string;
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
      verificationStatus: sanitizeRequiredString(
        params.verificationStatus,
        2,
        60,
        params.role === 'rider' ? 'Pending Verification' : 'Pending Admin Verification'
      ),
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
      cnicBackName: trimOpt(params.cnicBackName, 200),
      licenseName: trimOpt(params.licenseName, 200),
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

function mapUserDocsToProfile(
  uid: string,
  pubData: Record<string, unknown>,
  privData: Record<string, unknown>
): {
  role: 'buyer' | 'rider' | 'admin';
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
    const kycStatus: RiderProfile['kycStatus'] =
      rawKyc === 'KYC Verified'
        ? 'KYC Verified'
        : rawKyc === 'Rejected'
        ? 'Rejected'
        : 'Pending Verification';
    return {
      role: 'rider',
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
        cnicBackUrl: privData.cnicBackName ? String(privData.cnicBackName) : undefined,
        licenseUrl: privData.licenseName ? String(privData.licenseName) : undefined,
        nadraVerifiedDate: kycStatus === 'KYC Verified' ? 'Admin Approved' : 'Pending Review',
        profileCompleted: Boolean(pubData.profileCompleted),
      },
    };
  }

  const rawBuyerStatus = String(pubData.verificationStatus || '');
  const verificationStatus: CustomerProfile['verificationStatus'] =
    rawBuyerStatus === 'Verified Buyer'
      ? 'Verified Buyer'
      : rawBuyerStatus === 'Rejected by Admin'
      ? 'Rejected by Admin'
      : 'Pending Admin Verification';

  return {
    role,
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
      profileCompleted: Boolean(pubData.profileCompleted),
      verificationStatus,
    },
  };
}

export async function loadUserProfileFromFirestore(uid: string): Promise<{
  role?: 'buyer' | 'rider' | 'admin';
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
    customer?: CustomerProfile;
    rider?: RiderProfile;
  } | null) => void
): Unsubscribe {
  let latestPub: Record<string, unknown> | null = null;
  let latestPriv: Record<string, unknown> = {};

  const emit = () => {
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

  return onSnapshot(
    collection(db, 'users'),
    (snapshot) => {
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
              cnicBackName: priv.cnicBackName ? String(priv.cnicBackName) : undefined,
              licenseName: priv.licenseName ? String(priv.licenseName) : undefined,
            };
          })
        );
        onData(results);
      })();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'users');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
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
    if (!isBankDepositDue(order.status) || !(Number(order.lockedPriceUSD) > 0)) {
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

export async function requestOrderWithdrawal(order: SourcingOrder) {
  const grossCents = Math.round((order.riderServiceFeeUSD || 0) * 100);
  const feeCents = Math.round(grossCents / 20);
  await updateDoc(doc(db, 'orders', order.id), {
    withdrawal: { grossCents, feeCents, netCents: grossCents - feeCents, status: 'Requested' },
    serverUpdatedAt: serverTimestamp(),
  });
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

    const enrichedNext: SourcingOrder = {
      ...next,
      marketplaceOpen: next.status === 'Approved - Live in Rider Marketplace',
      assignedRiderUid:
        next.assignedRiderName === undefined
          ? undefined
          : next.assignedRiderUid ||
            (portalRole === 'rider' ? user.uid : prev.assignedRiderUid),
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
          patch[key] = stripUndefinedDeep(newVal.slice(0, 25));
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
        await updateDoc(doc(db, 'orders', next.id), patch);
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
