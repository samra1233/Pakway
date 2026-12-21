import React, { useState, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Globe,
  Bike,
  Shield,
  Upload,
  FileCheck,
  X,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  Lock,
  Mail,
  Phone,
  User,
  MapPin,
  KeyRound,
  AlertCircle,
  Eye,
  EyeOff,
} from 'lucide-react';
import {
  AuthRole,
  AuthMode,
  BuyerSignupData,
  RiderSignupData,
  LoginData,
  AdminLoginData,
  UploadedDoc,
  CustomerProfile,
  RiderProfile,
} from '../types/index.ts';
import {
  validateBuyerSignup,
  validateRiderSignup,
  RIDER_CITY_HUB,
  RIDER_ADDRESS_MAX_LENGTH,
  validateLogin,
  validateAdminLogin,
  validateEmail,
  formatFileSize,
} from '../utils/auth-validation.ts';
import { compressImageFileToDataUrl } from '../utils/imageCompression.ts';
import { PakWayLogo } from './PakWayLogo.tsx';
import {
  sendPasswordResetEmail,
  getRedirectResult,
  signInWithRedirect,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { auth, googleProvider, isAdminUser } from '../firebase.ts';
import {
  loadUserProfileFromFirestore,
  logActivityToFirestore,
  recordUserPresenceAndActivity,
  saveUserProfileToFirestore,
  activateBuyerAccount,
} from '../services/firestoreSync.ts';

function formatFirebaseAuthError(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: string }).code || '')
      : '';
  if (code === 'auth/email-already-in-use') {
    return 'An account with this email already exists. Please switch to Log In instead.';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return 'Invalid email or password. Please check your credentials or use Continue with Google.';
  }
  if (code === 'auth/weak-password') {
    return 'Password is too weak. Please choose at least 8 characters.';
  }
  if (code === 'auth/invalid-email') {
    return 'Please enter a valid email address.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'This sign-in method is disabled in Firebase Authentication. Contact the PakWay admin.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This domain is not authorized in Firebase Console -> Authentication -> Settings -> Authorized domains.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many login attempts. Please wait a minute and try again.';
  }
  if (code === 'auth/internal-error') {
    return 'Google sign-in could not finish. Try again in Chrome with pop-ups enabled. If it repeats, check the Google OAuth setup in Firebase Authentication.';
  }
  return err instanceof Error
    ? err.message
    : 'Authentication failed. Please try again.';
}

interface AuthPageProps {
  initialMode?: AuthMode;
  initialRole?: AuthRole;
  onNavigateHome: () => void;
  onBuyerAuthenticated?: (user: CustomerProfile) => void;
  onRiderAuthenticated?: (rider: RiderProfile) => void;
  onAdminAuthenticated?: () => void;
}

export const AuthPage: React.FC<AuthPageProps> = ({
  initialMode = 'signup',
  initialRole = 'buyer',
  onNavigateHome,
  onBuyerAuthenticated,
  onRiderAuthenticated,
  onAdminAuthenticated,
}) => {
  const [role, setRole] = useState<AuthRole>(initialRole);
  const [mode, setMode] = useState<AuthMode>(initialMode);
  React.useEffect(() => {
    // Keep the current form restorable without adding history entries for each tab.
    const url = new URL(window.location.href);
    if (url.searchParams.get('page') === 'auth') {
      if (role === 'admin') {
        url.searchParams.delete('mode');
        url.searchParams.delete('role');
      } else {
        url.searchParams.set('mode', mode);
        url.searchParams.set('role', role);
      }
      window.history.replaceState(window.history.state, '', url);
    }
  }, [mode, role]);
  const [showPassword, setShowPassword] = useState(false);
  const [submissionSuccess, setSubmissionSuccess] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [googleAuthError, setGoogleAuthError] = useState<string | null>(null);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  const [registrationUid, setRegistrationUid] = useState<string | null>(null);
  const registering = Boolean(registrationUid && auth.currentUser?.uid === registrationUid);

  React.useEffect(() => {
    let active = true;
    void getRedirectResult(auth).then(async (cred) => {
      if (!active || !cred) return;
      const user = cred.user;
      const existing = await loadUserProfileFromFirestore(user.uid);
      if (!active) return;
      if (existing?.isDeleted || existing?.customer?.isBlocked) {
        await signOut(auth);
        setGoogleAuthError(existing.isDeleted
          ? 'This PakWay account was deleted by Admin and cannot be used.'
          : 'This Buyer account has been blocked by PakWay Admin.');
        return;
      }
      if (existing?.role && existing.role !== role) {
        await signOut(auth);
        setGoogleAuthError(`This Google account is registered as ${existing.role}. Switch to that account type to sign in.`);
        return;
      }
      if (role === 'admin') {
        if (!isAdminUser(user)) {
          await signOut(auth);
          setGoogleAuthError('Use an authorized PakWay Admin Google account.');
          return;
        }
        await saveUserProfileToFirestore({
          uid: user.uid,
          role: 'admin',
          fullName: user.displayName || 'PakWay Admin',
          country: 'Pakistan',
          city: 'Lahore Hub',
          verificationStatus: 'Admin Verified',
          email: user.email || undefined,
        });
        await logActivityToFirestore({
          user,
          role: 'admin',
          action: 'user_login',
          summary: `Admin signed in with Google (${user.email || 'Admin'})`,
          targetId: user.uid,
        });
        onAdminAuthenticated?.();
        return;
      }
      if (existing?.customer?.profileCompleted) {
        await activateBuyerAccount(user.uid);
        onBuyerAuthenticated?.({ ...existing.customer, verificationStatus: 'Verified Buyer' });
        return;
      }
      if (existing?.rider && (existing.rider.profileCompleted || existing.rider.kycStatus === 'KYC Verified')) {
        onRiderAuthenticated?.(existing.rider);
        return;
      }
      const identity = { fullName: user.displayName || '', email: user.email || '' };
      if (role === 'buyer') setBuyerData(previous => ({ ...previous, ...identity }));
      else setRiderData(previous => ({ ...previous, ...identity }));
      setRegistrationUid(user.uid);
      setMode('signup');
    }).catch((error: unknown) => {
      if (active) setGoogleAuthError(formatFirebaseAuthError(error));
    });
    return () => { active = false; };
  }, []);

  React.useEffect(() => {
    setShowPassword(false);
    setLoginData((previous) => ({ ...previous, password: '' }));
    setAdminData((previous) => ({ ...previous, password: '', securityPin: '' }));
  }, [role, mode]);

  const handleGoogleSignIn = async () => {
    setGoogleAuthError(null);
    setErrors({});
    setIsGoogleLoading(true);
    try {
      let cred: Awaited<ReturnType<typeof signInWithPopup>>;
      try {
        cred = await signInWithPopup(auth, googleProvider);
      } catch (popupError) {
        const code = popupError && typeof popupError === 'object' && 'code' in popupError
          ? String((popupError as { code?: string }).code || '')
          : '';
        if (['auth/internal-error', 'auth/popup-blocked', 'auth/cancelled-popup-request'].includes(code)) {
          await signInWithRedirect(auth, googleProvider);
          return;
        }
        throw popupError;
      }
      const user = cred.user;

      if (role === 'admin') {
        if (!isAdminUser(user)) {
          await signOut(auth);
          setGoogleAuthError(
            `Access denied for ${user.email || 'this account'}. Please sign in with your authorized PakWay Admin Google account.`
          );
          setIsGoogleLoading(false);
          return;
        }
        await saveUserProfileToFirestore({
          uid: user.uid,
          role: 'admin',
          fullName: user.displayName || 'PakWay Admin',
          country: 'Pakistan',
          city: 'Lahore Hub',
          verificationStatus: 'Admin Verified',
          email: user.email || undefined,
        });
        await logActivityToFirestore({
          user,
          role: 'admin',
          action: 'user_login',
          summary: `Admin signed in with Google (${user.email || 'Admin'})`,
          targetId: user.uid,
        });
        onAdminAuthenticated?.();
        setIsGoogleLoading(false);
        return;
      }

      const existing = await loadUserProfileFromFirestore(user.uid);

      if (existing?.isDeleted) {
        await signOut(auth);
        setGoogleAuthError('This PakWay account was deleted by Admin and cannot be used. Contact support if this is a mistake.');
        setIsGoogleLoading(false);
        return;
      }

      if (existing?.customer?.isBlocked) {
        await signOut(auth);
        setGoogleAuthError('This Buyer account has been blocked by PakWay Admin. Please contact support if you believe this is a mistake.');
        setIsGoogleLoading(false);
        return;
      }

      if (existing?.role && existing.role !== role) {
        await signOut(auth);
        const registeredLabel =
          existing.role === 'rider'
            ? 'Pakistan Rider'
            : existing.role === 'admin'
            ? 'Admin'
            : 'Overseas Buyer';
        setGoogleAuthError(
          `This Google account (${user.email || ''}) is already registered as ${registeredLabel}. Please switch to the ${registeredLabel} tab to sign in.`
        );
        setIsGoogleLoading(false);
        return;
      }

      if (existing?.customer && existing.customer.profileCompleted) {
        await activateBuyerAccount(user.uid);
        onBuyerAuthenticated?.({ ...existing.customer, verificationStatus: 'Verified Buyer' });
        return;
      }
      if (existing?.rider && (existing.rider.profileCompleted || existing.rider.kycStatus === 'KYC Verified')) {
        onRiderAuthenticated?.(existing.rider);
        return;
      }
      const identity = { fullName: user.displayName || '', email: user.email || '' };
      if (role === 'buyer') {
        setBuyerData((prev) => ({ ...prev, ...identity }));
      } else {
        setRiderData((prev) => ({ ...prev, ...identity }));
      }
      setRegistrationUid(user.uid);
      setMode('signup');
    } catch (err) {
      const msg = formatFirebaseAuthError(err);
      if (!msg.includes('popup-closed-by-user')) {
        setGoogleAuthError(msg);
      }
    } finally {
      setIsGoogleLoading(false);
    }
  };

  // Overseas Buyer Form State
  const [buyerData, setBuyerData] = useState<BuyerSignupData>({
    fullName: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
    country: 'United Kingdom',
    streetAddress: '',
    city: '',
    stateProvince: '',
    postalCode: '',
    idDocument: null,
  });

  // Pakistan Rider Form State
  const [riderData, setRiderData] = useState<RiderSignupData>({
    fullName: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
    homeAddress: '',
    vehicleType: 'motorcycle',
    cnicFront: null,
    cnicBack: null,
    licenseDoc: null,
  });

  // Login State (blank by default so each user enters their own credentials)
  const [loginData, setLoginData] = useState<LoginData>({
    identifier: '',
    password: '',
    rememberMe: true,
  });

  // Admin Login State
  const [adminData, setAdminData] = useState<AdminLoginData>({
    email: '',
    password: '',
    securityPin: '',
  });

  // Hidden file inputs
  const buyerIdRef = useRef<HTMLInputElement>(null);
  const cnicFrontRef = useRef<HTMLInputElement>(null);
  const cnicBackRef = useRef<HTMLInputElement>(null);
  const licenseRef = useRef<HTMLInputElement>(null);

  // File Upload Helper
  const handleFileSelect = (
    e: React.ChangeEvent<HTMLInputElement>,
    onUploaded: (doc: UploadedDoc) => void
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'application/pdf'].includes(file.type)) {
      setErrors(previous => ({ ...previous, form: 'Choose a JPG, PNG or PDF identity document.' }));
      return;
    }

    compressImageFileToDataUrl(file).then((dataUrl) => {
      if (!dataUrl || dataUrl.length > 240000) {
        setErrors(previous => ({ ...previous, form: 'Choose a smaller identity document.' }));
        return;
      }
      onUploaded({
        name: file.name,
        size: file.size,
        type: file.type,
        dataUrl,
        uploadedAt: new Date().toLocaleTimeString(),
      });
    }).catch(() => setErrors(previous => ({ ...previous, form: 'Could not read the document. Choose the file again.' })));
  };

  // Submission handler (real Firebase Auth + Firestore profile sync for all roles)
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    setGoogleAuthError(null);
    setSubmissionSuccess(null);
    setIsSubmitting(true);

    try {
      if (role === 'admin') {
        const val = validateAdminLogin(adminData);
        if (!val.isValid) {
          setErrors(val.errors);
          return;
        }
        const cred = await signInWithEmailAndPassword(
          auth,
          adminData.email.trim(),
          adminData.password
        );
        if (!isAdminUser(cred.user)) {
          await signOut(auth);
          setErrors({
            email: `Access denied for ${cred.user.email || adminData.email}. Please sign in with an authorized verified Admin Google account above.`,
          });
          return;
        }
        await saveUserProfileToFirestore({
          uid: cred.user.uid,
          role: 'admin',
          fullName: cred.user.displayName || 'PakWay Admin',
          country: 'Pakistan',
          city: 'Lahore Hub',
          verificationStatus: 'Admin Verified',
          profileCompleted: true,
          email: cred.user.email || undefined,
        });
        await logActivityToFirestore({
          user: cred.user,
          role: 'admin',
          action: 'user_login',
          summary: `Admin signed in (${cred.user.email || adminData.email})`,
          targetId: cred.user.uid,
        });
        onAdminAuthenticated?.();
        return;
      }

      if (mode === 'login') {
        const val = validateLogin(loginData);
        if (!val.isValid) {
          setErrors(val.errors);
          return;
        }
        const cleanEmail = loginData.identifier.trim();
        if (!validateEmail(cleanEmail)) {
          setErrors({
            identifier:
              'Please enter your registered email address to sign in (or use Continue with Google above).',
          });
          return;
        }

        const cred = await signInWithEmailAndPassword(
          auth,
          cleanEmail,
          loginData.password
        );
        const existing = await loadUserProfileFromFirestore(cred.user.uid);

        if (existing?.isDeleted) {
          await signOut(auth);
          setGoogleAuthError('This PakWay account was deleted by Admin and cannot be used. Contact support if this is a mistake.');
          return;
        }

        if (existing?.customer?.isBlocked) {
          await signOut(auth);
          setGoogleAuthError('This Buyer account has been blocked by PakWay Admin. Please contact support if you believe this is a mistake.');
          return;
        }

        if (existing?.role && existing.role !== role) {
          await signOut(auth);
          const registeredLabel =
            existing.role === 'rider'
              ? 'Pakistan Rider'
              : existing.role === 'admin'
              ? 'Admin'
              : 'Overseas Buyer';
          setErrors({
            identifier: `This email is registered as ${registeredLabel}. Please switch to the ${registeredLabel} tab to sign in.`,
          });
          return;
        }

        const profile = role === 'buyer' ? existing?.customer : existing?.rider;
        const approved = existing?.customer?.verificationStatus === 'Verified Buyer' ||
          existing?.rider?.kycStatus === 'KYC Verified';
        if (!profile || (!profile.profileCompleted && !approved)) {
          await signOut(auth);
          setMode('signup');
          setGoogleAuthError('Continue with Google to complete your application.');
          return;
        }
        await recordUserPresenceAndActivity({
          user: cred.user, portalRole: role, sessionStatus: 'online',
          action: 'user_login', summary: 'Signed in to the ' + role + ' portal',
        });
        if (existing?.customer) onBuyerAuthenticated?.(existing.customer);
        if (existing?.rider) onRiderAuthenticated?.(existing.rider);
        return;
      }

      const googleUser = auth.currentUser;
      if (!googleUser || googleUser.uid !== registrationUid || !googleUser.email) {
        setErrors({ form: 'Continue with Google before submitting your application.' });
        return;
      }
      // Submit the registration for the authenticated Google account.
      if (role === 'buyer') {
        const val = validateBuyerSignup(buyerData, false);
        if (!val.isValid) {
          setErrors(val.errors);
          return;
        }

        await updateProfile(googleUser, {
          displayName: buyerData.fullName.trim(),
        }).catch(() => {});

        const newCustomerProfile: CustomerProfile = {
          uid: googleUser.uid,
          fullName: buyerData.fullName.trim(),
          email: googleUser.email,
          phone: buyerData.phone.trim(),
          country: buyerData.country,
          streetAddress: buyerData.streetAddress.trim(),
          aptSuite: '',
          shippingAddress: `${buyerData.streetAddress.trim()}, ${buyerData.city.trim()}, ${buyerData.stateProvince.trim()} ${buyerData.postalCode.trim()}, ${buyerData.country}`,
          city: buyerData.city.trim(),
          stateProvince: buyerData.stateProvince.trim(),
          postalCode: buyerData.postalCode.trim(),
          idDocumentName: buyerData.idDocument?.name,
          idDocumentUrl: buyerData.idDocument?.dataUrl,
          profileCompleted: true,
          verificationStatus: 'Verified Buyer',
        };

        await saveUserProfileToFirestore({
          uid: googleUser.uid,
          role: 'buyer',
          fullName: newCustomerProfile.fullName,
          country: newCustomerProfile.country,
          city: newCustomerProfile.city,
          verificationStatus: newCustomerProfile.verificationStatus,
          profileCompleted: true,
          email: newCustomerProfile.email,
          phone: newCustomerProfile.phone,
          shippingAddress: newCustomerProfile.shippingAddress,
          streetAddress: newCustomerProfile.streetAddress,
          aptSuite: newCustomerProfile.aptSuite,
          stateProvince: newCustomerProfile.stateProvince,
          postalCode: newCustomerProfile.postalCode,
          idDocumentName: newCustomerProfile.idDocumentName,
          idDocumentUrl: newCustomerProfile.idDocumentUrl,
        });
        await logActivityToFirestore({
          user: googleUser,
          role: 'buyer',
          action: 'user_signup',
          summary: `Buyer account created (${newCustomerProfile.fullName})`,
          targetId: googleUser.uid,
        });

        onBuyerAuthenticated?.(newCustomerProfile);
      } else if (role === 'rider') {
        const val = validateRiderSignup(riderData, false);
        const riderErrors: Record<string, string> = { ...val.errors };
        if (!riderData.email || !validateEmail(riderData.email)) {
          riderErrors.email = 'Please provide a valid email address for your Rider login.';
        }
        if (Object.keys(riderErrors).length > 0) {
          setErrors(riderErrors);
          return;
        }

        const riderEmail = googleUser.email;
        await updateProfile(googleUser, {
          displayName: riderData.fullName.trim(),
        }).catch(() => {});

        const newRiderProfile: RiderProfile = {
          uid: googleUser.uid,
          email: riderEmail,
          fullName: riderData.fullName.trim(),
          phone: riderData.phone.trim(),
          city: RIDER_CITY_HUB,
          homeAddress: riderData.homeAddress.trim(),
          rating: 5.0,
          completedDeliveries: 0,
          totalEarningsPKR: 0,
          vehicleType: riderData.vehicleType,
          kycStatus: 'Pending Verification',
          cnicFrontUrl: riderData.cnicFront?.name,
          cnicFrontDataUrl: riderData.cnicFront?.dataUrl,
          cnicBackUrl: riderData.cnicBack?.name,
          cnicBackDataUrl: riderData.cnicBack?.dataUrl,
          licenseUrl: riderData.licenseDoc?.name,
          licenseDataUrl: riderData.licenseDoc?.dataUrl,
          nadraVerifiedDate: 'Pending Review',
          profileCompleted: true,
        };

        await saveUserProfileToFirestore({
          uid: googleUser.uid,
          role: 'rider',
          fullName: newRiderProfile.fullName,
          country: 'Pakistan',
          city: newRiderProfile.city,
          homeAddress: newRiderProfile.homeAddress,
          verificationStatus: newRiderProfile.kycStatus,
          profileCompleted: true,
          email: riderEmail,
          phone: newRiderProfile.phone,
          vehicleType: newRiderProfile.vehicleType,
          cnicFrontName: newRiderProfile.cnicFrontUrl,
          cnicFrontDataUrl: newRiderProfile.cnicFrontDataUrl,
          cnicBackName: newRiderProfile.cnicBackUrl,
          cnicBackDataUrl: newRiderProfile.cnicBackDataUrl,
          licenseName: newRiderProfile.licenseUrl,
          licenseDataUrl: newRiderProfile.licenseDataUrl,
        });
        await logActivityToFirestore({
          user: googleUser,
          role: 'rider',
          action: 'user_signup',
          summary: `New Rider registered for Admin KYC approval (${newRiderProfile.fullName})`,
          targetId: googleUser.uid,
        });

        onRiderAuthenticated?.(newRiderProfile);
      }
    } catch (err) {
      setErrors({ form: formatFirebaseAuthError(err) });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleForgotPassword = async () => {
    setErrors({});
    setSubmissionSuccess(null);
    const cleanEmail = loginData.identifier.trim();
    if (!validateEmail(cleanEmail)) {
      setErrors({
        identifier: 'Enter your registered email address above, then click Forgot password?',
      });
      return;
    }
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setSubmissionSuccess(
        `Password reset email sent to ${cleanEmail}. Check your inbox (and spam folder).`
      );
    } catch (err) {
      setErrors({ form: formatFirebaseAuthError(err) });
    }
  };

  const inputBaseClass =
    'w-full px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white/80 border border-slate-200/80 hover:border-slate-300 rounded-xl focus:bg-white focus:border-emerald-600 focus:ring-4 focus:ring-emerald-500/10 outline-none transition-all';

  const inputWithIconClass =
    'w-full pl-10 pr-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white/80 border border-slate-200/80 hover:border-slate-300 rounded-xl focus:bg-white focus:border-emerald-600 focus:ring-4 focus:ring-emerald-500/10 outline-none transition-all';

  return (
    <div className="min-h-screen glass-mesh-bg flex flex-col justify-between relative overflow-hidden">
      {/* Top Glass Header Bar */}
      <header className="glass-navbar sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-20 flex items-center justify-between">
          <button
            onClick={onNavigateHome}
            className="flex items-center gap-3 text-left focus:outline-none group cursor-pointer"
            aria-label="Back to PakWay Home"
          >
            <PakWayLogo size="md" />
          </button>

          <button
            onClick={onNavigateHome}
            className="px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 hover:text-emerald-800 bg-white/60 hover:bg-white/90 border border-white rounded-xl transition-all flex items-center gap-2 cursor-pointer shadow-2xs"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Home</span>
          </button>
        </div>
      </header>

      {/* Main Centered Luxury Glass Card */}
      <main className="relative z-10 py-10 sm:py-14 px-4 sm:px-6 lg:px-8 flex-1 flex items-center justify-center perspective-1400">
        <motion.div
          initial={{ opacity: 0, y: 24, rotateX: 10, scale: 0.97, transformPerspective: 1200 }}
          animate={{ opacity: 1, y: 0, rotateX: 0, scale: 1, transformPerspective: 1200 }}
          transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
          className="w-full max-w-[540px]"
        >
          {/* Submission Success Alert */}
          {submissionSuccess && (
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="mb-6 p-6 bg-white/90 backdrop-blur-2xl rounded-3xl border border-emerald-200 shadow-lg space-y-4 text-slate-900"
            >
              <div className="flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-2xl bg-emerald-50 border border-emerald-200/70 flex items-center justify-center text-emerald-700 shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h3 className="font-display font-bold text-base text-slate-900">
                    Authentication Confirmed
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    {submissionSuccess}
                  </p>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200/60 flex flex-wrap items-center gap-3">
                <button
                  onClick={onNavigateHome}
                  className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition-colors cursor-pointer"
                >
                  Return to Home Page
                </button>
                <button
                  onClick={() => {
                    setSubmissionSuccess(null);
                    setMode('login');
                  }}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200/70 rounded-xl transition-colors cursor-pointer"
                >
                  Sign In to Account
                </button>
              </div>
            </motion.div>
          )}

          {/* Single Unified Sculptural Frosted Glass Card */}
          <div className="rounded-[2.25rem] bg-white/80 backdrop-blur-2xl border border-white shadow-[0_28px_70px_-15px_rgba(6,78,59,0.12),0_0_0_1px_rgba(15,23,42,0.04)] p-6 sm:p-9 space-y-7">
            
            {/* Buyer and rider portals remain public. Admin login is available only by direct route. */}
            <div className="grid grid-cols-2 gap-1.5 p-1.5 bg-slate-900/[0.04] border border-slate-900/[0.04] rounded-2xl">
              <button
                type="button"
                onClick={() => {
                  setRegistrationUid(null);
                  setRole('buyer');
                  setErrors({});
                  setSubmissionSuccess(null);
                }}
                className={`py-2.5 px-2.5 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  role === 'buyer'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Globe className={`w-4 h-4 shrink-0 ${role === 'buyer' ? 'text-emerald-600' : 'text-slate-400'}`} />
                <span>Overseas Buyer</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setRegistrationUid(null);
                  setRole('rider');
                  setErrors({});
                  setSubmissionSuccess(null);
                }}
                className={`py-2.5 px-2.5 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  role === 'rider'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Bike className={`w-4 h-4 shrink-0 ${role === 'rider' ? 'text-emerald-600' : 'text-slate-400'}`} />
                <span>Pakistan Rider</span>
              </button>

            </div>

            {/* 2. Minimal Editorial Heading & Mode Switcher */}
            {role === 'admin' ? (
              <div className="space-y-1">
                <h1 className="font-display text-2xl font-extrabold tracking-tight text-slate-900">
                  Admin Portal Sign In
                </h1>
                <p className="text-xs sm:text-sm text-slate-500">
                  Verify customer IDs, rider NADRA KYC, and payment deposit slips.
                </p>
              </div>
            ) : (
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <h1 className="font-display text-2xl sm:text-[26px] font-extrabold tracking-tight text-slate-900 leading-tight">
                    {mode === 'login'
                      ? role === 'buyer'
                        ? 'Welcome Back'
                        : 'Rider Sign In'
                      : role === 'buyer'
                      ? 'Buyer Account'
                      : 'Rider Application'}
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-500">
                    {role === 'buyer'
                      ? 'Source from Pakistan with NexGen Worldwide Logistic Services delivery.'
                      : 'Fulfill bazaar orders & hand over to NexGen Worldwide Logistic Services.'}
                  </p>
                </div>

                {!registering && (
                <div className="inline-flex p-1 bg-slate-900/[0.04] border border-slate-900/[0.04] rounded-xl text-xs font-semibold shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('signup');
                      setErrors({});
                      setSubmissionSuccess(null);
                    }}
                    className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                      mode === 'signup'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Sign Up
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setErrors({});
                      setSubmissionSuccess(null);
                    }}
                    className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                      mode === 'login'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Log In
                  </button>
                </div>)}
              </div>
            )}

            {/* Google Sign-In (Firebase Authentication + Cloud Firestore Sync) */}
            <div className="space-y-2.5">
              <button
                type="button"
                style={registering ? { display: 'none' } : undefined}
                onClick={handleGoogleSignIn}
                disabled={isGoogleLoading}
                className="w-full py-3 px-4 rounded-2xl bg-white hover:bg-slate-50 border border-slate-200/90 shadow-2xs text-sm font-bold text-slate-800 flex items-center justify-center gap-2.5 transition-all cursor-pointer disabled:opacity-60"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
                <span>
                  {isGoogleLoading
                    ? 'Connecting with Google...'
                    : role === 'admin'
                    ? 'Sign in to Admin with Google'
                    : `Continue with Google as ${role === 'buyer' ? 'Buyer' : 'Rider'}`}
                </span>
              </button>

              {googleAuthError && (
                <p className="text-xs text-rose-600 flex items-start gap-1.5 px-1">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{googleAuthError}</span>
                </p>
              )}

              {registering && <p className="text-sm text-slate-600">Signed in as {auth.currentUser?.email}. Complete your application for admin approval.</p>}
              {role === 'admin' && <div className="relative flex items-center py-1">
                <div className="flex-grow border-t border-slate-200/80" />
                <span className="shrink mx-3 text-[11px] font-medium text-slate-400">
                  authorized Google account only
                </span>
                <div className="flex-grow border-t border-slate-200/80" />
              </div>}
            </div>

            {/* 3. Form Body */}
            <AnimatePresence mode="wait">
              <motion.form
                key={`${role}-${mode}`}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.2 }}
                onSubmit={handleSubmit}
                className="space-y-4"
              >
                {errors.form && (
                  <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{errors.form}</span>
                  </div>
                )}

                {/* ========================================================= */}
                {/* ADMIN LOGIN */}
                {/* ========================================================= */}
                {false && role === 'admin' && (
                  <div className="space-y-4">
                    <div className="p-3 rounded-xl bg-emerald-50/80 border border-emerald-200 text-xs text-emerald-900">
                      Recommended: Click <strong>Sign in to Admin with Google</strong> above using your authorized PakWay Admin Google account.
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Authorized Admin Email
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                        <input
                          type="email"
                          value={adminData.email}
                          onChange={(e) => setAdminData({ ...adminData, email: e.target.value })}
                          className={inputWithIconClass}
                          placeholder="samra20020413@gmail.com"
                        />
                      </div>
                      {errors.email && (
                        <p className="mt-1.5 text-xs text-rose-600 flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>{errors.email}</span>
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Master Password
                      </label>
                      <div className="relative">
                        <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          value={adminData.password}
                          onChange={(e) => setAdminData({ ...adminData, password: e.target.value })}
                          className={`${inputWithIconClass} pr-10`}
                          autoComplete="current-password"
                          placeholder="Enter master password"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-3.5 top-3.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      {errors.password && (
                        <p className="mt-1.5 text-xs text-rose-600 flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>{errors.password}</span>
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Security PIN
                      </label>
                      <input
                        type="text"
                        value={adminData.securityPin}
                        onChange={(e) => setAdminData({ ...adminData, securityPin: e.target.value })}
                        className={`${inputBaseClass} font-mono tracking-widest`}
                        placeholder="Optional"
                      />
                    </div>

                    <motion.button
                      whileHover={{ y: -1 }}
                      whileTap={{ scale: 0.99 }}
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full mt-2 py-3.5 px-5 text-sm font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-2xl transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Lock className="w-4 h-4" />
                      <span>{isSubmitting ? 'Authenticating...' : 'Sign In to Admin Portal'}</span>
                    </motion.button>
                  </div>
                )}

                {/* ========================================================= */}
                {/* RETURNING USER LOGIN (BUYER OR RIDER) */}
                {/* ========================================================= */}
                {false && role !== 'admin' && !registering && mode === 'login' && (
                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Registered Email Address
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                        <input
                          type="email"
                          value={loginData.identifier}
                          onChange={(e) => setLoginData({ ...loginData, identifier: e.target.value })}
                          className={inputWithIconClass}
                          placeholder="you@example.com"
                        />
                      </div>
                      {errors.identifier && (
                        <p className="mt-1.5 text-xs text-rose-600 flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>{errors.identifier}</span>
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Password
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          value={loginData.password}
                          onChange={(e) => setLoginData({ ...loginData, password: e.target.value })}
                          className={`${inputWithIconClass} pr-10`}
                          autoComplete="current-password"
                          placeholder="Enter your password"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-3.5 top-3.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      {errors.password && (
                        <p className="mt-1.5 text-xs text-rose-600 flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>{errors.password}</span>
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-xs text-slate-500 pt-1">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={loginData.rememberMe}
                          onChange={(e) => setLoginData({ ...loginData, rememberMe: e.target.checked })}
                          className="rounded text-emerald-600 focus:ring-emerald-500"
                        />
                        <span>Keep me signed in</span>
                      </label>
                      <button
                        type="button"
                        onClick={handleForgotPassword}
                        className="text-emerald-700 font-semibold cursor-pointer hover:underline"
                      >
                        Forgot password?
                      </button>
                    </div>

                    <motion.button
                      whileHover={{ y: -1 }}
                      whileTap={{ scale: 0.99 }}
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full mt-2 py-4 px-5 text-sm font-bold text-white bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 rounded-2xl transition-all shadow-lg shadow-emerald-700/20 flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span>{isSubmitting ? 'Signing in...' : `Sign In as ${role === 'buyer' ? 'Buyer' : 'Rider'}`}</span>
                      <ArrowRight className="w-4 h-4 text-emerald-100" />
                    </motion.button>
                  </div>
                )}

                {/* ========================================================= */}
                {/* OVERSEAS BUYER SIGNUP */}
                {/* ========================================================= */}
                {role === 'buyer' && registering && mode === 'signup' && (
                  <div className="space-y-4">
                    {/* Full Name */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Full Name
                      </label>
                      <div className="relative">
                        <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                        <input
                          type="text"
                          value={buyerData.fullName}
                          onChange={(e) => setBuyerData({ ...buyerData, fullName: e.target.value })}
                          className={inputWithIconClass}
                          placeholder="Enter your full name"
                        />
                      </div>
                      {errors.fullName && (
                        <p className="mt-1.5 text-xs text-rose-600 flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>{errors.fullName}</span>
                        </p>
                      )}
                    </div>

                    {/* Email & Country */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          Email Address
                        </label>
                        <div className="relative">
                          <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                          <input
                            type="email"
                            value={buyerData.email}
                            readOnly
                            className={inputWithIconClass}
                            placeholder="you@example.com"
                          />
                        </div>
                        {errors.email && (
                          <p className="mt-1.5 text-xs text-rose-600 flex items-center gap-1">
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>{errors.email}</span>
                          </p>
                        )}
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          Destination Country
                        </label>
                        <select
                          value={buyerData.country}
                          onChange={(e) => setBuyerData({ ...buyerData, country: e.target.value })}
                          className={`${inputBaseClass} font-medium`}
                        >
                          <option value="United Kingdom">United Kingdom (UK)</option>
                          <option value="United States">United States (USA)</option>
                          <option value="Canada">Canada</option>
                          <option value="United Arab Emirates">United Arab Emirates (UAE)</option>
                          <option value="Saudi Arabia">Saudi Arabia</option>
                          <option value="Australia">Australia</option>
                          <option value="Germany">Germany</option>
                          <option value="Norway">Norway</option>
                          <option value="Other">Other International</option>
                        </select>
                      </div>
                    </div>

                    {/* International Shipping Address */}
                    <div className="pt-3 border-t border-slate-200/60 space-y-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                        <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                        <span>International Delivery Address (NexGen Worldwide Logistic Services)</span>
                      </div>

                      <div>
                        <input
                          type="text"
                          value={buyerData.streetAddress}
                          onChange={(e) => setBuyerData({ ...buyerData, streetAddress: e.target.value })}
                          className={inputBaseClass}
                          placeholder="Street address, apartment or house number"
                        />
                        {errors.streetAddress && (
                          <p className="mt-1.5 text-xs text-rose-600 flex items-center gap-1">
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>{errors.streetAddress}</span>
                          </p>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-2.5">
                        <input
                          type="text"
                          value={buyerData.city}
                          onChange={(e) => setBuyerData({ ...buyerData, city: e.target.value })}
                          className={inputBaseClass}
                          placeholder="City"
                        />
                        <input
                          type="text"
                          value={buyerData.stateProvince}
                          onChange={(e) => setBuyerData({ ...buyerData, stateProvince: e.target.value })}
                          className={inputBaseClass}
                          placeholder="State / County"
                        />
                        <input
                          type="text"
                          value={buyerData.postalCode}
                          onChange={(e) => setBuyerData({ ...buyerData, postalCode: e.target.value })}
                          className={inputBaseClass}
                          placeholder="Postal Code"
                        />
                      </div>
                    </div>

                    {/* Minimalist ID Document Upload */}
                    <div className="pt-3 border-t border-slate-200/60">
                      <div className="flex items-center justify-between mb-2">
                        <label className="text-xs font-semibold text-slate-800">
                          Identity Verification Document
                        </label>
                        <span className="text-[11px] text-slate-400">Passport or National ID</span>
                      </div>

                      <input
                        type="file"
                        ref={buyerIdRef}
                        onChange={(e) => handleFileSelect(e, (doc) => setBuyerData(previous => ({ ...previous, idDocument: doc })))}
                        className="hidden"
                        accept=".pdf,.png,.jpg,.jpeg"
                      />

                      {!buyerData.idDocument ? (
                        <div
                          onClick={() => buyerIdRef.current?.click()}
                          className={`p-5 rounded-2xl border border-dashed flex items-center gap-4 cursor-pointer transition-all ${
                            errors.idDocument
                              ? 'border-rose-300 bg-rose-50/40'
                              : 'border-emerald-700/25 bg-emerald-950/[0.02] hover:bg-emerald-50/40 hover:border-emerald-600/50'
                          }`}
                        >
                          <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200/60 flex items-center justify-center text-emerald-700 shrink-0">
                            <Upload className="w-4 h-4" />
                          </div>
                          <div className="text-left">
                            <div className="text-xs font-semibold text-slate-800">
                              Upload Passport or Driving License
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              PDF, JPG or PNG · Verified by Admin for customs & escrow
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="p-3.5 bg-emerald-50/70 rounded-2xl border border-emerald-200/80 flex items-center justify-between">
                          <div className="flex items-center gap-3">
                            <FileCheck className="w-5 h-5 text-emerald-700 shrink-0" />
                            <div>
                              <div className="text-xs font-bold text-slate-900 truncate max-w-xs">
                                {buyerData.idDocument.name}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {formatFileSize(buyerData.idDocument.size)} · Ready for verification
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setBuyerData({ ...buyerData, idDocument: null })}
                            className="p-1 text-slate-400 hover:text-rose-600 rounded cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      )}

                      {errors.idDocument && (
                        <p className="mt-1.5 text-xs text-rose-600 flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>{errors.idDocument}</span>
                        </p>
                      )}
                    </div>

                    {/* Submit Button */}
                    <motion.button
                      whileHover={{ y: -1 }}
                      whileTap={{ scale: 0.99 }}
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full mt-2 py-4 px-5 text-sm font-bold text-white bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 rounded-2xl transition-all shadow-lg shadow-emerald-700/20 flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span>{isSubmitting ? 'Creating Account...' : 'Submit Buyer Application'}</span>
                      <ArrowRight className="w-4 h-4 text-emerald-100" />
                    </motion.button>
                  </div>
                )}

                {/* ========================================================= */}
                {/* PAKISTAN RIDER SIGNUP */}
                {/* ========================================================= */}
                {role === 'rider' && registering && mode === 'signup' && (
                  <div className="space-y-4">
                    {/* Full Name */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Full Name (as per CNIC)
                      </label>
                      <div className="relative">
                        <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                        <input
                          type="text"
                          value={riderData.fullName}
                          onChange={(e) => setRiderData({ ...riderData, fullName: e.target.value })}
                          className={inputWithIconClass}
                          placeholder="Enter your full name as per CNIC"
                        />
                      </div>
                      {errors.fullName && (
                        <p className="mt-1.5 text-xs text-rose-600 flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>{errors.fullName}</span>
                        </p>
                      )}
                    </div>

                    {/* Email Address */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Email Address (for Rider Login)
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                        <input
                          type="email"
                          value={riderData.email || ''}
                          readOnly
                          className={inputWithIconClass}
                          placeholder="rider@example.com"
                        />
                      </div>
                      {errors.email && (
                        <p className="mt-1.5 text-xs text-rose-600 flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>{errors.email}</span>
                        </p>
                      )}
                    </div>

                    {/* Phone & City */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          Phone Number (WhatsApp)
                        </label>
                        <div className="relative">
                          <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                          <input
                            type="text"
                            value={riderData.phone}
                            onChange={(e) => setRiderData({ ...riderData, phone: e.target.value })}
                            className={inputWithIconClass}
                            placeholder="0300 1234567"
                          />
                        </div>
                        {errors.phone && (
                          <p className="mt-1.5 text-xs text-rose-600 flex items-center gap-1">
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>{errors.phone}</span>
                          </p>
                        )}
                      </div>

                      <div>
                        <label htmlFor="rider-home-address" className="block text-xs font-semibold text-slate-700 mb-1.5">
                          Home Address (Lahore)
                        </label>
                        <input
                          id="rider-home-address"
                          type="text"
                          required
                          autoComplete="street-address"
                          maxLength={RIDER_ADDRESS_MAX_LENGTH}
                          placeholder="House no., street, area"
                          value={riderData.homeAddress}
                          onChange={(e) => setRiderData({ ...riderData, homeAddress: e.target.value })}
                          className={`${inputBaseClass} font-medium`}
                          aria-invalid={Boolean(errors.homeAddress)}
                          aria-describedby={errors.homeAddress ? 'rider-address-error' : undefined}
                        />
                        {errors.homeAddress && (
                          <p id="rider-address-error" className="mt-1.5 text-xs text-rose-600 flex items-center gap-1">
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>{errors.homeAddress}</span>
                          </p>
                        )}
                      </div>
                    </div>

                    {/* KYC Document Upload Boxes */}
                    <div className="pt-3 border-t border-slate-200/60 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-800">
                          NADRA KYC & Driving License
                        </span>
                        <span className="text-[11px] text-slate-400">Admin Verified</span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {/* CNIC Front */}
                        <div>
                          <input
                            type="file"
                            ref={cnicFrontRef}
                            onChange={(e) =>
                              handleFileSelect(e, (doc) => setRiderData(previous => ({ ...previous, cnicFront: doc })))
                            }
                            className="hidden"
                            accept=".png,.jpg,.jpeg,.pdf"
                          />
                          {!riderData.cnicFront ? (
                            <div
                              onClick={() => cnicFrontRef.current?.click()}
                              className="p-3.5 rounded-2xl border border-dashed border-emerald-700/25 bg-emerald-950/[0.02] hover:bg-emerald-50/40 text-center cursor-pointer transition-all"
                            >
                              <Upload className="w-4 h-4 text-emerald-700 mx-auto mb-1" />
                              <span className="text-xs font-semibold text-slate-700 block">
                                CNIC Front
                              </span>
                            </div>
                          ) : (
                            <div className="p-3 bg-emerald-50/80 rounded-2xl border border-emerald-200 flex items-center justify-between">
                              <span className="text-xs font-bold text-slate-800 truncate">
                                {riderData.cnicFront.name}
                              </span>
                              <button
                                type="button"
                                onClick={() => setRiderData({ ...riderData, cnicFront: null })}
                                className="text-slate-400 hover:text-rose-600 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                          {errors.cnicFront && (
                            <p className="mt-1 text-[11px] text-rose-600">{errors.cnicFront}</p>
                          )}
                        </div>

                        {/* CNIC Back */}
                        <div>
                          <input
                            type="file"
                            ref={cnicBackRef}
                            onChange={(e) =>
                              handleFileSelect(e, (doc) => setRiderData(previous => ({ ...previous, cnicBack: doc })))
                            }
                            className="hidden"
                            accept=".png,.jpg,.jpeg,.pdf"
                          />
                          {!riderData.cnicBack ? (
                            <div
                              onClick={() => cnicBackRef.current?.click()}
                              className="p-3.5 rounded-2xl border border-dashed border-emerald-700/25 bg-emerald-950/[0.02] hover:bg-emerald-50/40 text-center cursor-pointer transition-all"
                            >
                              <Upload className="w-4 h-4 text-emerald-700 mx-auto mb-1" />
                              <span className="text-xs font-semibold text-slate-700 block">
                                CNIC Back
                              </span>
                            </div>
                          ) : (
                            <div className="p-3 bg-emerald-50/80 rounded-2xl border border-emerald-200 flex items-center justify-between">
                              <span className="text-xs font-bold text-slate-800 truncate">
                                {riderData.cnicBack.name}
                              </span>
                              <button
                                type="button"
                                onClick={() => setRiderData({ ...riderData, cnicBack: null })}
                                className="text-slate-400 hover:text-rose-600 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                          {errors.cnicBack && (
                            <p className="mt-1 text-[11px] text-rose-600">{errors.cnicBack}</p>
                          )}
                        </div>

                        {/* Driving License */}
                        <div>
                          <input
                            type="file"
                            ref={licenseRef}
                            onChange={(e) =>
                              handleFileSelect(e, (doc) => setRiderData(previous => ({ ...previous, licenseDoc: doc })))
                            }
                            className="hidden"
                            accept=".png,.jpg,.jpeg,.pdf"
                          />
                          {!riderData.licenseDoc ? (
                            <div
                              onClick={() => licenseRef.current?.click()}
                              className="p-3.5 rounded-2xl border border-dashed border-emerald-700/25 bg-emerald-950/[0.02] hover:bg-emerald-50/40 text-center cursor-pointer transition-all"
                            >
                              <Upload className="w-4 h-4 text-emerald-700 mx-auto mb-1" />
                              <span className="text-xs font-semibold text-slate-700 block">
                                Driving License
                              </span>
                            </div>
                          ) : (
                            <div className="p-3 bg-emerald-50/80 rounded-2xl border border-emerald-200 flex items-center justify-between">
                              <span className="text-xs font-bold text-slate-800 truncate">
                                {riderData.licenseDoc.name}
                              </span>
                              <button
                                type="button"
                                onClick={() => setRiderData({ ...riderData, licenseDoc: null })}
                                className="text-slate-400 hover:text-rose-600 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                          {errors.licenseDoc && (
                            <p className="mt-1 text-[11px] text-rose-600">{errors.licenseDoc}</p>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Submit Rider Button */}
                    <motion.button
                      whileHover={{ y: -1 }}
                      whileTap={{ scale: 0.99 }}
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full mt-2 py-4 px-5 text-sm font-bold text-white bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 rounded-2xl transition-all shadow-lg shadow-emerald-700/20 flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span>{isSubmitting ? 'Submitting...' : 'Submit Rider Application'}</span>
                      <ArrowRight className="w-4 h-4 text-emerald-100" />
                    </motion.button>
                  </div>
                )}
              </motion.form>
            </AnimatePresence>

            <div className="pt-4 border-t border-slate-200/60 flex items-center justify-between text-xs text-slate-400">
              <span>PakWay Payment Protected</span>
              {role === 'admin' && (
                <button
                  type="button"
                  onClick={() => {
                    setRegistrationUid(null);
                    setRole('buyer');
                    setErrors({});
                  }}
                  className="text-slate-600 hover:text-slate-900 font-medium cursor-pointer"
                >
                  &larr; Buyer & Rider Portal
                </button>
              )}
            </div>

          </div>
        </motion.div>
      </main>

      {/* Minimal Footer */}
      <footer className="relative z-10 py-5 text-center text-xs text-slate-400">
        &copy; {new Date().getFullYear()} PakWay · NexGen Worldwide Logistic Services
      </footer>
    </div>
  );
};
