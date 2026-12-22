/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, Suspense, useRef, useEffect } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import {
  Page,
  AuthMode,
  AuthRole,
  CustomerProfile,
  PakwayHouseConfig,
  RiderProfile,
  SourcingOrder,
  RiderServiceFeeConfig,
  AdminShopArticleItem,
  AdminManagedUserProfile,
} from './types/index.ts';
import { auth, isAdminUser } from './firebase.ts';
import {
  DEFAULT_PAKWAY_HOUSE_CONFIG,
  adminUpdateUserVerificationStatus,
  approveCustomerSourcingRequest,
  loadUserProfileFromFirestore,
  logActivityToFirestore,
  recordUserPresenceAndActivity,
  reviewOrderPayment,
  savePakwayHouseConfigToFirestore,
  saveRiderFeeConfigToFirestore,
  saveUserProfileToFirestore,
  subscribeToAllUsersForAdmin,
  subscribeToArticles,
  subscribeToOrdersForUser,
  subscribeToPakwayHouseConfig,
  subscribeToRiderFeeConfig,
  activateBuyerAccount,
  adminSetBuyerBlocked,
  adminDeleteUserAccount,
  subscribeToUserProfile,
  syncArticlesToFirestore,
  syncOrdersToFirestore,
} from './services/firestoreSync.ts';
import { isRiderApprovedForPortal } from './utils/auth-validation.ts';
import { Navbar } from './components/Navbar.tsx';
import { Hero } from './components/Hero.tsx';
import { HowItWorks } from './components/HowItWorks.tsx';
import { SourcingCategories } from './components/SourcingCategories.tsx';
import { TrustSection } from './components/TrustSection.tsx';
import { FAQSection } from './components/FAQSection.tsx';
import { Footer } from './components/Footer.tsx';

// Code-split heavy portals for fast initial page load, then warm cache in background
const loadAuthPage = () =>
  import('./components/AuthPage.tsx').then((m) => ({ default: m.AuthPage }));
const loadCustomerDashboard = () =>
  import('./components/CustomerDashboard.tsx').then((m) => ({
    default: m.CustomerDashboard,
  }));
const loadRiderDashboard = () =>
  import('./components/RiderDashboard.tsx').then((m) => ({
    default: m.RiderDashboard,
  }));
const loadAdminDashboard = () =>
  import('./components/AdminDashboard.tsx').then((m) => ({
    default: m.AdminDashboard,
  }));

const AuthPage = React.lazy(loadAuthPage);
const CustomerDashboard = React.lazy(loadCustomerDashboard);
const RiderDashboard = React.lazy(loadRiderDashboard);
const AdminDashboard = React.lazy(loadAdminDashboard);

export default function App() {
  // Strict page router state: Clean separation across separate views
  const readPage = (): Page => {
    const value = new URLSearchParams(location.search).get('page');
    return value === 'auth' || value === 'customer-dashboard' || value === 'admin-dashboard' || value === 'rider-dashboard' ? value : 'landing';
  };
  const query = new URLSearchParams(location.search);
  const [currentPage, setCurrentPage] = useState<Page>(readPage);
  const readRole = (): AuthRole => {
    const role = new URLSearchParams(location.search).get('role');
    return role === 'rider' ? role : 'buyer';
  };
  const [authMode, setAuthMode] = useState<AuthMode>(query.get('mode') === 'login' ? 'login' : 'signup');
  const [authRole, setAuthRole] = useState<AuthRole>(readRole);
  const [historyVersion, setHistoryVersion] = useState(0);
  useEffect(() => {
    function restore() {
      setCurrentPage(readPage());
      setAuthRole(readRole());
      setAuthMode(new URLSearchParams(location.search).get('mode') === 'login' ? 'login' : 'signup');
      setHistoryVersion(v => v + 1);
    }
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);

  // Firebase Authentication State
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [firestoreSyncError, setFirestoreSyncError] = useState<string | null>(null);

  // Currently logged-in profiles
  const [currentUser, setCurrentUser] = useState<CustomerProfile | null>(null);
  const [currentRider, setCurrentRider] = useState<RiderProfile | null>(null);
  const [registeredUsers, setRegisteredUsers] = useState<AdminManagedUserProfile[]>([]);

  // Shared Sourcing Orders State across Buyer, Rider, and Admin Portals (synced strictly from Firestore)
  const [orders, setOrders] = useState<SourcingOrder[]>([]);

  // Admin-Fixed Rider Service Fee Configuration (Regular Per-Order & Extra Full-Day)
  const [riderFeeConfig, setRiderFeeConfig] = useState<RiderServiceFeeConfig>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = window.localStorage.getItem('pakway_rider_fee_config_v1');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (
            parsed &&
            typeof parsed.regularPerOrderFeeUSD === 'number' &&
            typeof parsed.extraFullDayFeeUSD === 'number'
          ) {
            return parsed;
          }
        }
      } catch {
        // ignore storage errors
      }
    }
    return {
      regularPerOrderFeeUSD: 15,
      extraFullDayFeeUSD: 35,
      updatedAt: 'Fixed by Admin',
    };
  });

  // Admin-Managed PakWay House Handover Address shown to Riders
  const [pakwayHouseConfig, setPakwayHouseConfig] = useState<PakwayHouseConfig>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = window.localStorage.getItem('pakway_house_config_v1');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed && typeof parsed.hubName === 'string' && typeof parsed.streetAddress === 'string') {
            return parsed;
          }
        }
      } catch {
        // ignore storage errors
      }
    }
    return DEFAULT_PAKWAY_HOUSE_CONFIG;
  });

  // Admin-Managed Article List displayed on the Landing Page & Customer Portal (synced strictly from Firestore)
  const [shopArticles, setShopArticles] = useState<AdminShopArticleItem[]>([]);

  const ordersRef = useRef<SourcingOrder[]>(orders);
  ordersRef.current = orders;

  const riderFeeConfigRef = useRef<RiderServiceFeeConfig>(riderFeeConfig);
  riderFeeConfigRef.current = riderFeeConfig;

  const shopArticlesRef = useRef<AdminShopArticleItem[]>(shopArticles);
  shopArticlesRef.current = shopArticles;

  const prevFirebaseUidRef = useRef<string | null>(null);

  const reportSyncError = (err: unknown) => {
    const rawMsg = err instanceof Error ? err.message : String(err);
    try {
      const parsed = JSON.parse(rawMsg);
      if (parsed && typeof parsed.error === 'string') {
        setFirestoreSyncError(
          parsed.error.includes('Missing or insufficient permissions')
            ? 'Firestore permission denied. Please verify your Firebase account permissions and ensure firestore.rules are published on your (default) Firestore database.'
            : parsed.error
        );
        return;
      }
    } catch {
      // use raw message
    }
    setFirestoreSyncError(rawMsg);
  };

  async function persist(save: () => Promise<void>) {
    try {
      await save();
      setFirestoreSyncError(null);
      return true;
    } catch (error) {
      reportSyncError(error);
      return false;
    }
  }
  const handleOrdersChange = (updater: React.SetStateAction<SourcingOrder[]>) => persist(async () => {
    const user = auth.currentUser;
    if (!user) throw new Error('Sign in to update an order.');
    const prev = ordersRef.current;
    const next = typeof updater === 'function' ? updater(prev) : updater;
    await syncOrdersToFirestore(prev, next, user, currentPage === 'admin-dashboard' ? 'admin' : 'buyer');
  });
  const handleAdminApproveSourcingRequest = async (orderId: string) => {
    const admin = auth.currentUser;
    if (!admin || !isAdminUser(admin)) {
      throw new Error('Sign in with the authorized PakWay Admin account to approve a request.');
    }
    await approveCustomerSourcingRequest(orderId, admin);
    setOrders((current) => current.map((order) => order.id === orderId
      ? {
          ...order,
          status: 'Approved - Live in Rider Marketplace',
          marketplaceOpen: true,
          destinationAddress: 'Private',
        }
      : order));
  };
  const handleRiderFeeConfigChange = (next: RiderServiceFeeConfig) => persist(async () => {
    if (!isAdminUser(auth.currentUser)) throw new Error('Sign in as Admin to update fees.');
    await saveRiderFeeConfigToFirestore(next, auth.currentUser);
  });
  const handlePakwayHouseConfigChange = (next: PakwayHouseConfig) => persist(async () => {
    if (!isAdminUser(auth.currentUser)) throw new Error('Sign in as Admin to update the PakWay House address.');
    await savePakwayHouseConfigToFirestore(next, auth.currentUser);
    setPakwayHouseConfig(next);
  });
  const handleShopArticlesChange = (updater: React.SetStateAction<AdminShopArticleItem[]>) => persist(async () => {
    if (!isAdminUser(auth.currentUser)) throw new Error('Sign in as Admin to update articles.');
    const prev = shopArticlesRef.current;
    await syncArticlesToFirestore(prev, typeof updater === 'function' ? updater(prev) : updater, auth.currentUser);
  });

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      const prevUid = prevFirebaseUidRef.current;
      prevFirebaseUidRef.current = user ? user.uid : null;
      setFirebaseUser(user);
      if (prevUid !== (user?.uid ?? null)) {
        setCurrentUser(null);
        setCurrentRider(null);
        setRegisteredUsers([]);
        setOrders([]);
        setFirestoreSyncError(null);
      }
      setAuthReady(!user);
      if (!user) return;
      try {
        const profile = await loadUserProfileFromFirestore(user.uid);
        if (auth.currentUser?.uid !== user.uid) return;
        if (profile?.isDeleted) {
          setCurrentUser(null);
          setCurrentRider(null);
          await signOut(auth);
          return;
        }
        if (profile?.customer) {
          if (profile.customer.isBlocked) {
            setCurrentUser(profile.customer);
          } else {
            await activateBuyerAccount(user.uid);
            if (auth.currentUser?.uid !== user.uid) return;
            setCurrentUser({ ...profile.customer, verificationStatus: 'Verified Buyer' });
          }
        }
        if (profile?.rider) setCurrentRider(profile.rider);
      } catch (error) {
        if (auth.currentUser?.uid === user.uid) reportSyncError(error);
      } finally {
        if (auth.currentUser?.uid === user.uid) setAuthReady(true);
      }
    });
    return () => unsub();
  }, []);

  // Subscribe to public Catalog Articles & Rider Fee Settings strictly from Firestore
  useEffect(() => {
    if (!authReady) return;
    let cancelled = false;

    const unsubArticles = subscribeToArticles(
      (cloudArticles) => {
        if (cancelled) return;
        shopArticlesRef.current = cloudArticles;
        setShopArticles(cloudArticles);
      },
      reportSyncError
    );

    const unsubFeeConfig = subscribeToRiderFeeConfig((cloudConfig) => {
      riderFeeConfigRef.current = cloudConfig;
      setRiderFeeConfig(cloudConfig);
    });

    const unsubPakwayHouse = subscribeToPakwayHouseConfig((cloudHub) => {
      setPakwayHouseConfig(cloudHub);
    });

    return () => {
      cancelled = true;
      unsubArticles();
      unsubFeeConfig();
      unsubPakwayHouse();
    };
  }, [authReady]);

  const isApprovedRiderSession = isRiderApprovedForPortal(currentRider);

  // Subscribe to role-scoped Orders & live Profile updates ONLY when authenticated
  useEffect(() => {
    if (!authReady || !firebaseUser) return;

    const portalRole: 'buyer' | 'rider' | 'admin' =
      currentPage === 'admin-dashboard'
        ? 'admin'
        : currentPage === 'rider-dashboard'
        ? 'rider'
        : 'buyer';

    ordersRef.current = [];
    setOrders([]);

    let unsubOrders: () => void = () => {};
    if ((portalRole !== 'rider' || isApprovedRiderSession) &&
        !(portalRole === 'buyer' && currentUser?.uid === firebaseUser.uid && currentUser.isBlocked)) {
      unsubOrders = subscribeToOrdersForUser(
        firebaseUser,
        portalRole,
        (cloudOrders) => {
          ordersRef.current = cloudOrders;
          setOrders(cloudOrders);
        },
        reportSyncError
      );
    }

    const unsubUserProfile = subscribeToUserProfile(firebaseUser.uid, (profile) => {
      if (!profile) return;
      if (profile.isDeleted) {
        setCurrentUser(null);
        setCurrentRider(null);
        void signOut(auth);
        return;
      }
      if (profile.customer && (portalRole === 'buyer' || profile.role === 'buyer')) {
        setCurrentUser(profile.customer);
      }
      if (profile.rider && (portalRole === 'rider' || profile.role === 'rider')) {
        setCurrentRider(profile.rider);
      }
    });

    const unsubAdminUsers =
      portalRole === 'admin' && isAdminUser(firebaseUser)
        ? subscribeToAllUsersForAdmin(
            firebaseUser,
            (users) => setRegisteredUsers(users),
            reportSyncError
          )
        : () => {};

    return () => {
      unsubOrders();
      unsubUserProfile();
      unsubAdminUsers();
    };
  }, [authReady, firebaseUser, currentPage, isApprovedRiderSession, currentUser?.isBlocked]);

  // Preload portal chunks during browser idle time so switching pages is instant
  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      loadAuthPage();
      loadCustomerDashboard();
      loadRiderDashboard();
      loadAdminDashboard();
    }, 350);
    return () => window.clearTimeout(timer);
  }, []);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          'pakway_rider_fee_config_v1',
          JSON.stringify(riderFeeConfig)
        );
        window.localStorage.setItem(
          'pakway_house_config_v1',
          JSON.stringify(pakwayHouseConfig)
        );
      } catch {
        // ignore storage errors
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [riderFeeConfig, pakwayHouseConfig]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.removeItem('pakway_admin_articles_v2');
      window.localStorage.removeItem('pakway_shared_orders_v2');
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleNavigateToAuth = (mode: AuthMode = 'signup', role: AuthRole = 'buyer') => {
    setAuthMode(mode);
    setAuthRole(role);
    setCurrentPage('auth');
    window.history.pushState({}, '', role === 'admin'
      ? location.pathname + '?page=auth'
      : location.pathname + '?page=auth&role=' + role + '&mode=' + mode);
    window.scrollTo(0, 0);
  };

  const handleNavigateHome = () => {
    setCurrentPage('landing');
    if (typeof window !== 'undefined' && window.location.search) {
      window.history.pushState({}, '', window.location.pathname);
    }
    window.scrollTo(0, 0);
  };

  const setPortalUrl = (page: Page) => {
    if (typeof window !== 'undefined') {
      const targetUrl =
        page === 'landing' ? window.location.pathname : `${window.location.pathname}?page=${page}`;
      if (location.pathname + location.search !== targetUrl) window.history.pushState({}, '', targetUrl);
    }
  };

  const handleBuyerAuthenticated = (profile: CustomerProfile) => {
    setCurrentUser(profile);
    setCurrentPage('customer-dashboard');
    setPortalUrl('customer-dashboard');
    window.scrollTo(0, 0);
  };

  const handleRiderAuthenticated = (rider: RiderProfile) => {
    setCurrentRider(rider);
    setCurrentPage('rider-dashboard');
    setPortalUrl('rider-dashboard');
    window.scrollTo(0, 0);
  };

  const handleAdminAuthenticated = () => {
    setCurrentPage('admin-dashboard');
    setPortalUrl('admin-dashboard');
    window.scrollTo(0, 0);
  };

  const handleSwitchPortal = (nextPage: Page) => {
    setCurrentPage(nextPage);
    setPortalUrl(nextPage);
    const activeUser = auth.currentUser || firebaseUser;
    if (
      activeUser &&
      (nextPage === 'admin-dashboard' ||
        nextPage === 'rider-dashboard' ||
        nextPage === 'customer-dashboard')
    ) {
      const portalRole: 'buyer' | 'rider' | 'admin' =
        nextPage === 'admin-dashboard'
          ? 'admin'
          : nextPage === 'rider-dashboard'
          ? 'rider'
          : 'buyer';
      void recordUserPresenceAndActivity({
        user: activeUser,
        portalRole,
        sessionStatus: 'online',
        action: 'portal_switch',
        summary: `Switched active portal to ${portalRole}`,
      }).catch(() => {
        // non-fatal
      });
    }
  };

  const handleLogout = async () => {
    const portalRole: 'buyer' | 'rider' | 'admin' =
      currentPage === 'admin-dashboard'
        ? 'admin'
        : currentPage === 'rider-dashboard'
        ? 'rider'
        : 'buyer';

    const activeUser = auth.currentUser || firebaseUser;
    if (activeUser) {
      try {
        void recordUserPresenceAndActivity({
          user: activeUser,
          portalRole,
          sessionStatus: 'offline',
          action: 'user_logout',
          summary: `User signed out from ${portalRole} portal`,
        }).catch(() => {});
      } catch {
        // proceed with sign-out even if network fails
      }
    }

    try {
      await signOut(auth);
    } catch (error) {
      reportSyncError(error);
      return;
    }

    setCurrentUser(null);
    setCurrentRider(null);
    ordersRef.current = [];
    setOrders([]);
    setCurrentPage('landing');
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem('pakway_shared_orders_v2');
      } catch {
        // ignore storage errors
      }
      if (window.location.search) {
        window.history.replaceState({}, '', window.location.pathname);
      }
    }
    window.scrollTo(0, 0);
  };

  const syncBanner = firestoreSyncError ? (
    <div className="fixed bottom-4 right-4 z-50 max-w-md rounded-2xl bg-rose-950 text-white border border-rose-500/60 shadow-2xl p-4 flex items-start gap-3">
      <div className="flex-1 space-y-1 text-xs">
        <div className="font-extrabold uppercase tracking-wider text-rose-300">
          Firebase Sync Notice
        </div>
        <p className="leading-relaxed text-rose-100">{firestoreSyncError}</p>
      </div>
      <button
        type="button"
        onClick={() => setFirestoreSyncError(null)}
        className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold cursor-pointer shrink-0"
      >
        Dismiss
      </button>
    </div>
  ) : null;

  const handleUpdateBuyerProfile = async (updated: CustomerProfile) => {

    const activeUser = auth.currentUser || firebaseUser;
    if (!activeUser || activeUser.uid !== updated.uid) throw new Error('Sign in again to save this profile.');
    if (activeUser) {
      await saveUserProfileToFirestore({
        uid: activeUser.uid,
        role: 'buyer',
        fullName: updated.fullName || activeUser.displayName || 'PakWay Buyer',
        country: updated.country,
        city: updated.city,
        verificationStatus:
          updated.verificationStatus === 'Verified Buyer'
            ? 'Verified Buyer'
            : 'Pending Admin Verification',
        profileCompleted: updated.profileCompleted ?? true,
        allowVerificationStatusUpdate: true,
        email: updated.email || activeUser.email || undefined,
        phone: updated.phone,
        shippingAddress: updated.shippingAddress,
        streetAddress: updated.streetAddress,
        aptSuite: updated.aptSuite,
        stateProvince: updated.stateProvince,
        postalCode: updated.postalCode,
        idDocumentName: updated.idDocumentName,
        idDocumentUrl: updated.idDocumentUrl,
      });
      await logActivityToFirestore({
        user: activeUser,
        role: 'buyer',
        action: 'profile_updated',
        summary: `Buyer updated profile & verification info (${updated.fullName || updated.email})`,
        targetId: activeUser.uid,
      });
    }
  };

  const handleUpdateRiderProfile = async (updated: RiderProfile) => {

    const activeUser = auth.currentUser || firebaseUser;
    if (!activeUser || activeUser.uid !== updated.uid) throw new Error('Sign in again to save this profile.');
    if (activeUser) {
      await saveUserProfileToFirestore({
        uid: activeUser.uid,
        role: 'rider',
        fullName: updated.fullName || activeUser.displayName || 'PakWay Rider',
        country: 'Pakistan',
        city: updated.city,
        verificationStatus:
          updated.kycStatus === 'KYC Verified'
            ? 'KYC Verified'
            : 'Pending Verification',
        profileCompleted: updated.profileCompleted ?? true,
        allowVerificationStatusUpdate: true,
        email: updated.email || activeUser.email || undefined,
        phone: updated.phone,
        vehicleType: updated.vehicleType,
        vehicleModel: updated.vehicleModel,
        registrationPlate: updated.registrationPlate,
        cnicNumber: updated.cnicNumber,
        homeAddress: updated.homeAddress,
        cnicFrontName: updated.cnicFrontUrl,
        cnicFrontDataUrl: updated.cnicFrontDataUrl,
        cnicBackName: updated.cnicBackUrl,
        cnicBackDataUrl: updated.cnicBackDataUrl,
        licenseName: updated.licenseUrl,
        licenseDataUrl: updated.licenseDataUrl,
        payoutAccount: updated.payoutAccount,
      });
      await logActivityToFirestore({
        user: activeUser,
        role: 'rider',
        action: 'profile_updated',
        summary: `Rider updated KYC profile (${updated.fullName || updated.phone})`,
        targetId: activeUser.uid,
      });
    }
  };

  const handleAdminUpdateUserVerification = async (
    targetUid: string,
    targetName: string,
    targetRole: 'buyer' | 'rider' | 'admin',
    newStatus: string
  ) => {
    const activeUser = auth.currentUser || firebaseUser;
    if (!activeUser || !isAdminUser(activeUser)) {
      throw new Error(
        'Please sign in with an authorized PakWay Admin Google account to approve or reject users.'
      );
    }
    await adminUpdateUserVerificationStatus({
      targetUid,
      targetName,
      targetRole,
      newStatus,
      adminUser: activeUser,
    });
  };

  const handleAdminSetBuyerBlocked = async (
    targetUid: string,
    targetName: string,
    isBlocked: boolean
  ) => {
    const activeUser = auth.currentUser || firebaseUser;
    if (!activeUser || !isAdminUser(activeUser)) {
      throw new Error('Please sign in with an authorized PakWay Admin Google account to block or unblock a Buyer.');
    }
    await adminSetBuyerBlocked({ targetUid, targetName, isBlocked, adminUser: activeUser });
    setRegisteredUsers((current) => current.map((profile) => profile.uid === targetUid
      ? {
          ...profile,
          isBlocked,
          verificationStatus: isBlocked ? 'Blocked by Admin' : 'Verified Buyer',
        }
      : profile));
  };

  const handleAdminDeleteUser = async (targetUid: string, targetName: string) => {
    const activeUser = auth.currentUser || firebaseUser;
    if (!activeUser || !isAdminUser(activeUser)) {
      throw new Error('Please sign in with an authorized PakWay Admin Google account to delete a user.');
    }
    const authIdentityDeleted = await adminDeleteUserAccount({ targetUid, targetName, adminUser: activeUser });
    setRegisteredUsers((current) => current.filter((profile) => profile.uid !== targetUid));
    return authIdentityDeleted;
  };

  const portalFallback = (
    <div className="min-h-screen glass-mesh-bg flex items-center justify-center p-6">
      <div className="px-5 py-3 rounded-2xl bg-white border border-emerald-200 shadow-sm flex items-center gap-3 text-xs font-bold text-emerald-900">
        <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
        <span>Loading PakWay Portal...</span>
      </div>
    </div>
  );

  // View 5: PakWay Master Admin Console (requires verified Admin Firebase Auth)
  if (currentPage === 'admin-dashboard') {
    if (!authReady) return portalFallback;
    if (!firebaseUser || !isAdminUser(firebaseUser)) {
      return (
        <>
          {syncBanner}
          <Suspense fallback={portalFallback}>
            <AuthPage key={historyVersion}
              initialMode="login"
              initialRole="admin"
              onNavigateHome={handleNavigateHome}
              onBuyerAuthenticated={handleBuyerAuthenticated}
              onRiderAuthenticated={handleRiderAuthenticated}
              onAdminAuthenticated={handleAdminAuthenticated}
            />
          </Suspense>
        </>
      );
    }
    return (
      <>
        {syncBanner}
        <Suspense fallback={portalFallback}>
          <AdminDashboard
            orders={orders}
            onOrdersChange={handleOrdersChange}
            onApproveCustomerRequest={handleAdminApproveSourcingRequest}
            riderFeeConfig={riderFeeConfig}
            onRiderFeeConfigChange={handleRiderFeeConfigChange}
            pakwayHouseConfig={pakwayHouseConfig}
            onPakwayHouseConfigChange={handlePakwayHouseConfigChange}
            shopArticles={shopArticles}
            onShopArticlesChange={handleShopArticlesChange}
            registeredUsers={registeredUsers}
            onReviewPayment={async (order, approve) => {
              const admin = auth.currentUser;
              if (!admin) throw new Error('Sign in again to review this payment.');
              await reviewOrderPayment(order, admin, approve);
            }}
            onAdminUpdateUserVerification={handleAdminUpdateUserVerification}
            onAdminSetBuyerBlocked={handleAdminSetBuyerBlocked}
            onAdminDeleteUser={handleAdminDeleteUser}
            onLogout={handleLogout}
            onSwitchPortal={handleSwitchPortal}
          />
        </Suspense>
      </>
    );
  }

  // View 4: Pakistan Rider Portal (requires authenticated Firebase user)
  if (currentPage === 'rider-dashboard') {
    if (!authReady) return portalFallback;
    if (!firebaseUser || currentRider?.uid !== firebaseUser.uid || !(currentRider.profileCompleted || currentRider.kycStatus === 'KYC Verified')) {
      return (
        <>
          {syncBanner}
          <Suspense fallback={portalFallback}>
            <AuthPage key={historyVersion}
              initialMode="login"
              initialRole="rider"
              onNavigateHome={handleNavigateHome}
              onBuyerAuthenticated={handleBuyerAuthenticated}
              onRiderAuthenticated={handleRiderAuthenticated}
              onAdminAuthenticated={handleAdminAuthenticated}
            />
          </Suspense>
        </>
      );
    }
    return (
      <>
        {syncBanner}
        <Suspense fallback={portalFallback}>
          <RiderDashboard
            rider={
              currentRider || {
                uid: firebaseUser.uid,
                email: firebaseUser.email || undefined,
                fullName: firebaseUser.displayName || '',
                phone: '',
                city: '',
                rating: 5.0,
                completedDeliveries: 0,
                totalEarningsPKR: 0,
                vehicleType: 'motorcycle',
                kycStatus: 'Pending Verification',
                profileCompleted: false,
              }
            }
            orders={orders}
            onOrdersChange={handleOrdersChange}
            riderFeeConfig={riderFeeConfig}
            pakwayHouseConfig={pakwayHouseConfig}
            onUpdateRiderProfile={handleUpdateRiderProfile}
            onLogout={handleLogout}
            onSwitchPortal={handleSwitchPortal}
          />
        </Suspense>
      </>
    );
  }

  // View 3: Overseas Customer Dashboard (requires authenticated Firebase user)
  if (currentPage === 'customer-dashboard') {
    if (!authReady) return portalFallback;
    if (firebaseUser && currentUser?.uid === firebaseUser.uid && currentUser.isBlocked) {
      return (
        <div className="min-h-screen glass-mesh-bg flex items-center justify-center p-6">
          <div className="w-full max-w-lg rounded-3xl border border-rose-200 bg-white p-8 text-center shadow-xl space-y-4">
            <div className="mx-auto w-14 h-14 rounded-2xl bg-rose-50 text-rose-700 flex items-center justify-center text-2xl font-black">!</div>
            <h1 className="font-display text-2xl font-extrabold text-slate-900">Buyer Account Blocked</h1>
            <p className="text-sm leading-6 text-slate-600">PakWay Admin has blocked this Buyer account. You can contact PakWay support if you believe this was a mistake.</p>
            <button type="button" onClick={() => void handleLogout()} className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-sm font-bold">Sign Out</button>
          </div>
        </div>
      );
    }
    if (!firebaseUser || currentUser?.uid !== firebaseUser.uid || !(currentUser.profileCompleted || currentUser.verificationStatus === 'Verified Buyer')) {
      return (
        <>
          {syncBanner}
          <Suspense fallback={portalFallback}>
            <AuthPage key={historyVersion}
              initialMode="login"
              initialRole="buyer"
              onNavigateHome={handleNavigateHome}
              onBuyerAuthenticated={handleBuyerAuthenticated}
              onRiderAuthenticated={handleRiderAuthenticated}
              onAdminAuthenticated={handleAdminAuthenticated}
            />
          </Suspense>
        </>
      );
    }
    return (
      <>
        {syncBanner}
        <Suspense fallback={portalFallback}>
          <CustomerDashboard
            onSubmitOrder={async (order) => {
              try {
                const buyer = auth.currentUser;
                if (!buyer) throw new Error('Please sign in before submitting your request.');
                await syncOrdersToFirestore([], [order], buyer, 'buyer');
                setFirestoreSyncError(null);
              } catch (error) {
                reportSyncError(error);
                throw error;
              }
            }}
            user={
              currentUser || {
                uid: firebaseUser.uid,
                fullName: firebaseUser.displayName || '',
                email: firebaseUser.email || '',
                phone: '',
                country: '',
                streetAddress: '',
                aptSuite: '',
                shippingAddress: '',
                city: '',
                stateProvince: '',
                postalCode: '',
                profileCompleted: false,
                verificationStatus: 'Verified Buyer',
              }
            }
            orders={orders}
            onOrdersChange={handleOrdersChange}
            riderFeeConfig={riderFeeConfig}
            shopArticles={shopArticles}
            onUpdateProfile={handleUpdateBuyerProfile}
            onLogout={handleLogout}
            onSwitchPortal={handleSwitchPortal}
          />
        </Suspense>
      </>
    );
  }

  // View 2: Dedicated Auth Page
  if (currentPage === 'auth') {
    return (
      <>
        {syncBanner}
        <Suspense fallback={portalFallback}>
          <AuthPage key={historyVersion}
            initialMode={authMode}
            initialRole={authRole}
            onNavigateHome={handleNavigateHome}
            onBuyerAuthenticated={handleBuyerAuthenticated}
            onRiderAuthenticated={handleRiderAuthenticated}
            onAdminAuthenticated={handleAdminAuthenticated}
          />
        </Suspense>
      </>
    );
  }

  // View 1: Public Landing Page
  return (
    <div className="min-h-screen flex flex-col glass-mesh-bg text-slate-900">
      {syncBanner}
      <Navbar
        onNavigateToAuth={handleNavigateToAuth}
        onNavigateHome={handleNavigateHome}
      />

      <main className="flex-1">
        <Hero onNavigateToAuth={handleNavigateToAuth} />
        <HowItWorks onNavigateToAuth={handleNavigateToAuth} />
        <SourcingCategories
          onNavigateToAuth={handleNavigateToAuth}
          shopArticles={shopArticles}
        />
        <TrustSection onNavigateToAuth={handleNavigateToAuth} />
        <FAQSection />
      </main>

      <Footer
        onNavigateToAuth={handleNavigateToAuth}
        onNavigateHome={handleNavigateHome}
      />
    </div>
  );
}
