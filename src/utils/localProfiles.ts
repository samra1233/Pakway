import type { CustomerProfile, RiderProfile } from '../types/index.ts';

const LOCAL_CUSTOMERS_KEY = 'pakway_local_customers_v1';
const LOCAL_RIDERS_KEY = 'pakway_local_riders_v1';

function normalizeEmailKey(email: string): string {
  return email.trim().toLowerCase();
}

function normalizePhoneOrEmailKey(identifier: string): string {
  const cleaned = identifier.trim().toLowerCase();
  if (cleaned.includes('@')) return cleaned;
  return cleaned.replace(/[^0-9+]/g, '');
}

export function deriveDisplayNameFromIdentifier(
  identifier: string,
  fallbackLabel: string
): string {
  const trimmed = identifier.trim();
  if (!trimmed) return fallbackLabel;
  if (trimmed.includes('@')) {
    const localPart = trimmed.split('@')[0] || '';
    const words = localPart
      .replace(/[._-]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (words.length > 0) {
      return words
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
    }
  }
  return fallbackLabel;
}

export function saveLocalCustomerProfile(profile: CustomerProfile): void {
  if (typeof window === 'undefined' || !profile.email) return;
  try {
    const raw = window.localStorage.getItem(LOCAL_CUSTOMERS_KEY);
    const map: Record<string, CustomerProfile> = raw ? JSON.parse(raw) : {};
    map[normalizeEmailKey(profile.email)] = profile;
    window.localStorage.setItem(LOCAL_CUSTOMERS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function getLocalCustomerProfile(identifier: string): CustomerProfile | null {
  if (typeof window === 'undefined' || !identifier.trim()) return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_CUSTOMERS_KEY);
    if (!raw) return null;
    const map: Record<string, CustomerProfile> = JSON.parse(raw);
    return map[normalizeEmailKey(identifier)] || null;
  } catch {
    return null;
  }
}

export function saveLocalRiderProfile(profile: RiderProfile): void {
  if (typeof window === 'undefined') return;
  const keySource = profile.email || profile.phone;
  if (!keySource) return;
  try {
    const raw = window.localStorage.getItem(LOCAL_RIDERS_KEY);
    const map: Record<string, RiderProfile> = raw ? JSON.parse(raw) : {};
    if (profile.phone) {
      map[normalizePhoneOrEmailKey(profile.phone)] = profile;
    }
    if (profile.email) {
      map[normalizePhoneOrEmailKey(profile.email)] = profile;
    }
    window.localStorage.setItem(LOCAL_RIDERS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function getLocalRiderProfile(identifier: string): RiderProfile | null {
  if (typeof window === 'undefined' || !identifier.trim()) return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_RIDERS_KEY);
    if (!raw) return null;
    const map: Record<string, RiderProfile> = JSON.parse(raw);
    return map[normalizePhoneOrEmailKey(identifier)] || null;
  } catch {
    return null;
  }
}
