// CBC provider keys: cbc_<label>_<reference>, at most 49 characters (LLD §3.2).
const KEY = /^[A-Za-z0-9_-]{1,49}$/;
export const MERCHANT_REFERENCE = /^[A-Za-z0-9_-]{1,40}$/;

export function providerKey(label: string, reference: string): string {
  const key = `cbc_${label}_${reference}`;
  if (!KEY.test(key)) throw new Error(`${key} must be at most 49 letters, digits, "_" or "-".`);
  return key;
}

export function utcStamp(date = new Date()): string {
  return date.toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

export function randomTag(length = 4): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
}

/** RFC 4122 v4 UUID; crypto.randomUUID is missing on plain-http origins other than localhost. */
export function uuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** th = merchant to house (TO_HOUSE), adj = house to merchant (ADJUSTMENT). */
export function transferKey(category: 'th' | 'adj'): string {
  return providerKey(category, `TR-${utcStamp()}-${randomTag()}`);
}

/** One merchant-to-house transfer per credited inbound fund: the key is derived from the fund's short reference. */
export function fundTransferKey(fundReference: string): string {
  return providerKey('th', fundReference.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 42));
}

export function sweepKey(currency: string): string {
  return providerKey('st', `HS-${currency}-${utcStamp().slice(0, 8)}-${randomTag(6)}`);
}

/** Settlement payouts (home sweeps) carry the st category in unique_request_id. */
export function isSweepKey(value?: string | null): boolean {
  return Boolean(value && value.startsWith('cbc_st_'));
}

const CATEGORIES: Record<string, string> = {
  th: 'To house',
  adj: 'Adjustment',
  st: 'Settlement',
  rf: 'Refund',
  rt: 'Return',
};

export function keyCategory(value?: string | null): string | null {
  const match = /^cbc_([a-z]+)_/.exec(value || '');
  return match ? CATEGORIES[match[1]] || null : null;
}
