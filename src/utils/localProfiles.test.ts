import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveDisplayNameFromIdentifier,
  getLocalCustomerProfile,
  getLocalRiderProfile,
  saveLocalCustomerProfile,
  saveLocalRiderProfile,
} from './localProfiles.ts';

function setupMockWindowStorage() {
  const store = new Map<string, string>();
  const mockWindow = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => {
        store.set(key, val);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    },
  };
  (globalThis as unknown as { window?: unknown }).window = mockWindow;
}

test('deriveDisplayNameFromIdentifier builds clean display names without hardcoded defaults', () => {
  assert.equal(deriveDisplayNameFromIdentifier('ali.khan@example.com', 'Customer'), 'Ali Khan');
  assert.equal(deriveDisplayNameFromIdentifier('samra_razzaq@gmail.com', 'Customer'), 'Samra Razzaq');
  assert.equal(deriveDisplayNameFromIdentifier('+923001234567', 'Rider'), 'Rider');
});

test('per-user customer profiles are strictly isolated by email', () => {
  setupMockWindowStorage();

  saveLocalCustomerProfile({
    fullName: 'Ayesha Malik',
    email: 'ayesha@example.com',
    phone: '+971 50 111 2222',
    country: 'United Arab Emirates',
    streetAddress: 'Villa 18, Jumeirah 1',
    aptSuite: 'Ground Floor',
    shippingAddress: 'Villa 18, Jumeirah 1, Dubai, UAE',
    city: 'Dubai',
    stateProvince: 'Dubai',
    postalCode: '00000',
    profileCompleted: true,
    verificationStatus: 'Pending Admin Verification',
  });

  saveLocalCustomerProfile({
    fullName: 'Bilal Qureshi',
    email: 'bilal@example.ca',
    phone: '+1 416 555 0199',
    country: 'Canada',
    streetAddress: '95 King Street East',
    aptSuite: 'Suite 902',
    shippingAddress: '95 King Street East, Toronto, ON',
    city: 'Toronto',
    stateProvince: 'Ontario',
    postalCode: 'M5C 1G4',
    profileCompleted: true,
    verificationStatus: 'Verified Buyer',
  });

  const ayesha = getLocalCustomerProfile('AYESHA@example.com');
  const bilal = getLocalCustomerProfile('bilal@example.ca');
  const unknown = getLocalCustomerProfile('nobody@example.com');

  assert.equal(ayesha?.fullName, 'Ayesha Malik');
  assert.equal(ayesha?.city, 'Dubai');
  assert.equal(bilal?.fullName, 'Bilal Qureshi');
  assert.equal(bilal?.city, 'Toronto');
  assert.equal(unknown, null);
});

test('per-user rider profiles lookup works cleanly by phone or email', () => {
  setupMockWindowStorage();

  saveLocalRiderProfile({
    fullName: 'Hamza Raza',
    email: 'hamza.rider@pakway.pk',
    phone: '0321 9988776',
    city: 'Lahore Hub',
    rating: 5.0,
    completedDeliveries: 0,
    totalEarningsPKR: 0,
    vehicleType: 'motorcycle',
    cnicNumber: '35202-9988776-1',
    homeAddress: 'Model Town, Lahore',
    kycStatus: 'Pending Verification',
    profileCompleted: true,
  });

  const byPhone = getLocalRiderProfile('0321-9988776');
  const byEmail = getLocalRiderProfile('HAMZA.RIDER@pakway.pk');
  const missing = getLocalRiderProfile('03000000000');

  assert.equal(byPhone?.fullName, 'Hamza Raza');
  assert.equal(byEmail?.cnicNumber, '35202-9988776-1');
  assert.equal(missing, null);
});
