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
  RiderProfile,
  SourcingOrder,
  RiderServiceFeeConfig,
  AdminShopArticleItem,
  AdminManagedUserProfile,
} from './types/index.ts';
import { auth, isAdminUser } from './firebase.ts';
import {
  adminUpdateUserVerificationStatus,
  loadUserProfileFromFirestore,
  logActivityToFirestore,
  recordUserPresenceAndActivity,
  reviewOrderPayment,
  saveRiderFeeConfigToFirestore,
  saveUserProfileToFirestore,
  subscribeToAllUsersForAdmin,
  subscribeToArticles,
  subscribeToOrdersForUser,
  subscribeToRiderFeeConfig,
  subscribeToUserProfile,
  syncArticlesToFirestore,
  syncOrdersToFirestore,
} from './services/firestoreSync.ts';
import {
  saveLocalCustomerProfile,
  saveLocalRiderProfile,
} from './utils/localProfiles.ts';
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
  const [currentPage, setCurrentPage] = useState<Page>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const pageParam = params.get('page') as Page | null;
      if (
        pageParam === 'rider-dashboard' ||
        pageParam === 'admin-dashboard' ||
        pageParam === 'customer-dashboard' ||
        pageParam === 'auth'
      ) {
        return pageParam;
      }
    }
    return 'landing';
  });
  const [authMode, setAuthMode] = useState<AuthMode>('signup');
  const [authRole, setAuthRole] = useState<AuthRole>('buyer');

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

  // Immediate synchronous saver + Firestore sync for Orders (side-effects kept outside setState)
  const handleOrdersChange: React.Dispatch<React.SetStateAction<SourcingOrder[]>> = (
    updater
  ) => {
    const prev = ordersRef.current;
    const next = typeof updater === 'function' ? updater(prev) : updater;
    ordersRef.current = next;
    setOrders(next);

    const activeUser = auth.currentUser || firebaseUser;
    if (!activeUser) {
      setFirestoreSyncError('Please sign in with Firebase before submitting or updating orders.');
      return;
    }

    const portalRole: 'buyer' | 'rider' | 'admin' =
      currentPage === 'admin-dashboard'
        ? 'admin'
        : currentPage === 'rider-dashboard'
        ? 'rider'
        : 'buyer';
    void syncOrdersToFirestore(prev, next, activeUser, portalRole).catch(reportSyncError);
  };

  // Immediate synchronous saver + Firestore sync for Admin Rider Fee Config
  const handleRiderFeeConfigChange: React.Dispatch<
    React.SetStateAction<RiderServiceFeeConfig>
  > = (updater) => {
    const prev = riderFeeConfigRef.current;
    const next = typeof updater === 'function' ? updater(prev) : updater;
    riderFeeConfigRef.current = next;
    setRiderFeeConfig(next);

    const activeUser = auth.currentUser || firebaseUser;
    if (activeUser && isAdminUser(activeUser)) {
      void saveRiderFeeConfigToFirestore(next, activeUser).catch(reportSyncError);
    } else {
      setFirestoreSyncError('Admin Firebase authentication is required to update Rider service fees.');
    }
  };

  // Immediate synchronous saver + Firestore sync for Admin Article List
  const handleShopArticlesChange: React.Dispatch<
    React.SetStateAction<AdminShopArticleItem[]>
  > = (updater) => {
    const prev = shopArticlesRef.current;
    const next = typeof updater === 'function' ? updater(prev) : updater;
    shopArticlesRef.current = next;
    setShopArticles(next);

    const activeUser = auth.currentUser || firebaseUser;
    if (activeUser && isAdminUser(activeUser)) {
      void syncArticlesToFirestore(prev, next, activeUser).catch(reportSyncError);
    } else {
      setFirestoreSyncError('Admin Firebase authentication is required to modify Listed Articles.');
    }
  };

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      const prevUid = prevFirebaseUidRef.current;
      prevFirebaseUidRef.current = user ? user.uid : null;
      setFirebaseUser(user);
      setAuthReady(true);

      if (!user) {
        if (prevUid) {
          setCurrentUser(null);
          setCurrentRider(null);
          setRegisteredUsers([]);
          ordersRef.current = [];
          setOrders([]);
        }
        return;
      }

      try {
        const profile = await loadUserProfileFromFirestore(user.uid);
        if (profile?.customer) {
          setCurrentUser(profile.customer);
        } else if (profile?.rider) {
          setCurrentRider(profile.rider);
        }
      } catch {
        // non-fatal on initial boot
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

    return () => {
      cancelled = true;
      unsubArticles();
      unsubFeeConfig();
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
    if (portalRole !== 'rider' || isApprovedRiderSession) {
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
  }, [authReady, firebaseUser, currentPage, isApprovedRiderSession]);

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
      } catch {
        // ignore storage errors
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [riderFeeConfig]);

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
    window.scrollTo(0, 0);
  };

  const handleNavigateHome = () => {
    setCurrentPage('landing');
    if (typeof window !== 'undefined' && window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    window.scrollTo(0, 0);
  };

  const setPortalUrl = (page: Page) => {
    if (typeof window !== 'undefined') {
      const targetUrl =
        page === 'landing' ? window.location.pathname : `${window.location.pathname}?page=${page}`;
      window.history.replaceState({}, '', targetUrl);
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
        await recordUserPresenceAndActivity({
          user: activeUser,
          portalRole,
          sessionStatus: 'offline',
          action: 'user_logout',
          summary: `User signed out from ${portalRole} portal`,
        });
      } catch {
        // proceed with sign-out even if network fails
      }
    }

    try {
      await signOut(auth);
    } catch {
      // ignore sign-out errors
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
    setCurrentUser(updated);
    saveLocalCustomerProfile(updated);
    const activeUser = auth.currentUser || firebaseUser;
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
    setCurrentRider(updated);
    saveLocalRiderProfile(updated);
    const activeUser = auth.currentUser || firebaseUser;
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
        cnicBackName: updated.cnicBackUrl,
        licenseName: updated.licenseUrl,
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
            <AuthPage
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
            riderFeeConfig={riderFeeConfig}
            onRiderFeeConfigChange={handleRiderFeeConfigChange}
            shopArticles={shopArticles}
            onShopArticlesChange={handleShopArticlesChange}
            registeredUsers={registeredUsers}
            onReviewPayment={async (order, approve) => {
              const admin = auth.currentUser;
              if (!admin) throw new Error('Sign in again to review this payment.');
              await reviewOrderPayment(order, admin, approve);
            }}
            onAdminUpdateUserVerification={handleAdminUpdateUserVerification}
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
            <AuthPage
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
    if (!firebaseUser || currentUser?.uid !== firebaseUser.uid || !(currentUser.profileCompleted || currentUser.verificationStatus === 'Verified Buyer')) {
      return (
        <>
          {syncBanner}
          <Suspense fallback={portalFallback}>
            <AuthPage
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
                verificationStatus: 'Pending Admin Verification',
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
          <AuthPage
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
