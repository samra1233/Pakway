import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateEmail,
  validatePakistaniPhone,
  validateBuyerSignup,
  validateRiderSignup,
  validateRiderKycOnboarding,
  validateLogin,
  validateAdminLogin,
  formatFileSize,
  hasRiderSubmittedKycDocs,
  isRiderApprovedForPortal,
} from './auth-validation.ts';

test('email validation checks standard formats', () => {
  assert.equal(validateEmail('buyer@example.com'), true);
  assert.equal(validateEmail('john.doe@sub.domain.co.uk'), true);
  assert.equal(validateEmail('invalid-email'), false);
  assert.equal(validateEmail('user@'), false);
  assert.equal(validateEmail(''), false);
});

test('pakistani phone validation handles international and local formats', () => {
  assert.equal(validatePakistaniPhone('+923001234567'), true);
  assert.equal(validatePakistaniPhone('+92 321 9876543'), true);
  assert.equal(validatePakistaniPhone('03001234567'), true);
  assert.equal(validatePakistaniPhone('0345-7654321'), true);
  assert.equal(validatePakistaniPhone('12345'), false);
  assert.equal(validatePakistaniPhone('+14155552671'), false);
});

test('buyer signup validation requires address and ID document', () => {
  const invalidResult = validateBuyerSignup({
    fullName: '',
    email: 'bad',
    phone: '',
    password: '123',
    confirmPassword: '456',
    country: '',
    streetAddress: '',
    city: '',
    stateProvince: '',
    postalCode: '',
    idDocument: null,
  });
  assert.equal(invalidResult.isValid, false);
  assert.ok(invalidResult.errors.fullName);
  assert.ok(invalidResult.errors.idDocument);
  assert.ok(invalidResult.errors.country);

  const validResult = validateBuyerSignup({
    fullName: 'Sara Ahmed',
    email: 'sara@example.co.uk',
    phone: '+44 7911 123456',
    password: 'securepassword123',
    confirmPassword: 'securepassword123',
    country: 'United Kingdom',
    streetAddress: '42 Baker Street, Marylebone',
    city: 'London',
    stateProvince: 'Greater London',
    postalCode: 'NW1 6XE',
    idDocument: {
      name: 'passport_sara.pdf',
      size: 1024 * 350,
      type: 'application/pdf',
      uploadedAt: new Date().toISOString(),
    },
  });
  assert.equal(validResult.isValid, true);
  assert.deepEqual(validResult.errors, {});
});

test('rider signup requires Pakistani phone, home address, CNIC front/back and license', () => {
  const incompleteRider = validateRiderSignup({
    fullName: 'Hamza Khan',
    phone: '03001234567',
    password: 'password123',
    confirmPassword: 'password123',
    homeAddress: '   ',
    vehicleType: 'motorcycle',
    cnicFront: null,
    cnicBack: null,
    licenseDoc: null,
  });
  assert.equal(incompleteRider.isValid, false);
  assert.ok(incompleteRider.errors.homeAddress);
  assert.ok(validateRiderKycOnboarding({ homeAddress: 'a'.repeat(301) }).homeAddress);
  assert.equal(validateRiderKycOnboarding({ homeAddress: 'a'.repeat(300) }).homeAddress, undefined);
  assert.ok(incompleteRider.errors.cnicFront);
  assert.ok(incompleteRider.errors.cnicBack);
  assert.ok(incompleteRider.errors.licenseDoc);

  const completeRider = validateRiderSignup({
    fullName: 'Hamza Khan',
    email: 'hamza.rider@example.com',
    phone: '+92 300 1234567',
    password: 'password123',
    confirmPassword: 'password123',
    homeAddress: 'House 42, Demo Road, Gulberg',
    vehicleType: 'motorcycle',
    cnicFront: { name: 'cnic_f.jpg', size: 50000, type: 'image/jpeg', uploadedAt: '2026-01-01' },
    cnicBack: { name: 'cnic_b.jpg', size: 50000, type: 'image/jpeg', uploadedAt: '2026-01-01' },
    licenseDoc: { name: 'license.jpg', size: 80000, type: 'image/jpeg', uploadedAt: '2026-01-01' },
  });
  assert.equal(completeRider.isValid, true);

  const badEmailRider = validateRiderSignup({
    fullName: 'Hamza Khan',
    email: 'not-an-email',
    phone: '+92 300 1234567',
    password: 'password123',
    confirmPassword: 'password123',
    homeAddress: 'House 42, Demo Road, Gulberg',
    vehicleType: 'motorcycle',
    cnicFront: { name: 'cnic_f.jpg', size: 50000, type: 'image/jpeg', uploadedAt: '2026-01-01' },
    cnicBack: { name: 'cnic_b.jpg', size: 50000, type: 'image/jpeg', uploadedAt: '2026-01-01' },
    licenseDoc: { name: 'license.jpg', size: 80000, type: 'image/jpeg', uploadedAt: '2026-01-01' },
  });
  assert.equal(badEmailRider.isValid, false);
  assert.ok(badEmailRider.errors.email);
});

test('admin login validates email format and password length', () => {
  const bad = validateAdminLogin({ email: 'notanemail', password: '123', securityPin: '' });
  assert.equal(bad.isValid, false);

  const good = validateAdminLogin({ email: 'admin@pakconcierge.pk', password: 'supersecretpass', securityPin: '9921' });
  assert.equal(good.isValid, true);
});

test('file size formatting formats B, KB, MB', () => {
  assert.equal(formatFileSize(500), '500 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(1024 * 1024 * 3.5), '3.5 MB');
});

test('rider KYC gate blocks riders without uploaded KYC documents or Admin approval', () => {
  const kycCheckMissing = validateRiderKycOnboarding({
    phone: '',
    homeAddress: '',
    cnicFront: null,
    cnicBack: null,
    licenseDoc: null,
  });
  assert.ok(kycCheckMissing.phone);
  assert.ok(kycCheckMissing.homeAddress);
  assert.ok(kycCheckMissing.cnicFront);
  assert.ok(kycCheckMissing.cnicBack);
  assert.ok(kycCheckMissing.licenseDoc);

  assert.equal(
    hasRiderSubmittedKycDocs({
      fullName: 'Google Rider',
      phone: '',
      city: 'Lahore Hub',
      profileCompleted: false,
    }),
    false
  );

  assert.equal(
    hasRiderSubmittedKycDocs({
      fullName: 'Bilal Rider',
      phone: '03001234567',
      city: 'Lahore Hub',
      cnicFrontUrl: 'cnic_front.jpg',
      cnicBackUrl: 'cnic_back.jpg',
      licenseUrl: 'license.jpg',
      profileCompleted: true,
    }),
    true
  );

  assert.equal(isRiderApprovedForPortal({ kycStatus: 'Pending Verification' }), false);
  assert.equal(isRiderApprovedForPortal({ kycStatus: 'Rejected' }), false);
  assert.equal(isRiderApprovedForPortal({ kycStatus: 'KYC Verified' }), true);
});
