import { BuyerSignupData, RiderSignupData, LoginData, AdminLoginData, ValidationResult, RiderProfile, UploadedDoc } from '../types/index.ts';

export function validateEmail(email: string): boolean {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email.trim());
}

export function validatePakistaniPhone(phone: string): boolean {
  // Accepts formats like +92 300 1234567, 03001234567, +923001234567, 0300-1234567
  const cleaned = phone.replace(/[\s\-\(\)]/g, '');
  return /^(\+92|0092|0)?3\d{9}$/.test(cleaned);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function validateBuyerSignup(data: BuyerSignupData, requirePassword = true): ValidationResult {
  const errors: Record<string, string> = {};

  if (!data.fullName || data.fullName.trim().length < 2) {
    errors.fullName = 'Full name must be at least 2 characters.';
  }

  if (!data.email || !validateEmail(data.email)) {
    errors.email = 'Please provide a valid email address.';
  }

  if (requirePassword && (!data.password || data.password.length < 8)) {
    errors.password = 'Password must be at least 8 characters.';
  }

  if (requirePassword && data.password !== data.confirmPassword) {
    errors.confirmPassword = 'Passwords do not match.';
  }

  if (!data.country || data.country.trim() === '') {
    errors.country = 'Please select your country of residence.';
  }

  if (!data.streetAddress || data.streetAddress.trim().length < 5) {
    errors.streetAddress = 'Please provide your full street shipping address.';
  }

  if (!data.city || data.city.trim().length < 2) {
    errors.city = 'Please enter your destination city.';
  }

  if (!data.postalCode || data.postalCode.trim().length < 3) {
    errors.postalCode = 'Please enter a valid postal / ZIP code.';
  }

  if (!data.idDocument) {
    errors.idDocument = 'Government ID or passport upload is required for admin verification.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export const RIDER_CITY_HUB = 'Lahore Hub';
export const RIDER_ADDRESS_MAX_LENGTH = 300;

/** The operating hub is assigned automatically. Only the address is entered by the rider. */
export function validateRiderKycOnboarding(input: {
  phone?: string;
  homeAddress?: string;
  cnicFront?: UploadedDoc | null;
  cnicBack?: UploadedDoc | null;
  licenseDoc?: UploadedDoc | null;
}): Record<string, string> {
  const errors: Record<string, string> = {};

  if (!input.phone || !validatePakistaniPhone(input.phone)) {
    errors.phone = 'Please provide a valid Pakistani mobile number (e.g. 0300 1234567).';
  }

  if (!input.homeAddress?.trim()) {
    errors.homeAddress = 'Please enter your home address in Lahore.';
  } else if (input.homeAddress.trim().length > RIDER_ADDRESS_MAX_LENGTH) {
    errors.homeAddress = `Please limit the address to ${RIDER_ADDRESS_MAX_LENGTH} characters.`;
  }

  if (!input.cnicFront) {
    errors.cnicFront = 'Front image of your CNIC is required.';
  }

  if (!input.cnicBack) {
    errors.cnicBack = 'Back image of your CNIC is required.';
  }

  if (!input.licenseDoc) {
    errors.licenseDoc = 'Driving license or police character certificate is required.';
  }

  return errors;
}

export function validateRiderSignup(data: RiderSignupData, requirePassword = true): ValidationResult {
  const errors: Record<string, string> = {};

  if (!data.fullName || data.fullName.trim().length < 2) {
    errors.fullName = 'Full name must be at least 2 characters.';
  }

  if (data.email !== undefined && (!data.email || !validateEmail(data.email))) {
    errors.email = 'Please provide a valid email address.';
  }

  Object.assign(errors, validateRiderKycOnboarding(data));

  if (requirePassword && (!data.password || data.password.length < 8)) {
    errors.password = 'Password must be at least 8 characters.';
  }

  if (requirePassword && data.password !== data.confirmPassword) {
    errors.confirmPassword = 'Passwords do not match.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

/** Returns true when a Rider has submitted all required KYC documents and contact fields. */
export function hasRiderSubmittedKycDocs(
  rider: Pick<
    RiderProfile,
    'fullName' | 'phone' | 'city' | 'cnicFrontUrl' | 'cnicBackUrl' | 'licenseUrl' | 'profileCompleted'
  > | null | undefined
): boolean {
  if (!rider) return false;
  return Boolean(
    rider.fullName?.trim() &&
      rider.phone?.trim() &&
      rider.city?.trim() &&
      rider.cnicFrontUrl?.trim() &&
      rider.cnicBackUrl?.trim() &&
      rider.licenseUrl?.trim() &&
      rider.profileCompleted !== false
  );
}

/** Returns true only when Admin has verified the Rider's KYC documents. */
export function isRiderApprovedForPortal(
  rider: Pick<RiderProfile, 'kycStatus'> | null | undefined
): boolean {
  return Boolean(rider && rider.kycStatus === 'KYC Verified');
}

export function validateLogin(data: LoginData): ValidationResult {
  const errors: Record<string, string> = {};

  if (!data.identifier || data.identifier.trim().length < 3) {
    errors.identifier = 'Please enter your registered email or phone number.';
  }

  if (!data.password || data.password.length < 6) {
    errors.password = 'Please enter your password.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validateAdminLogin(data: AdminLoginData): ValidationResult {
  const errors: Record<string, string> = {};

  if (!data.email || !validateEmail(data.email)) {
    errors.email = 'Valid administrator email required.';
  }

  if (!data.password || data.password.length < 8) {
    errors.password = 'Admin password must be at least 8 characters.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}
