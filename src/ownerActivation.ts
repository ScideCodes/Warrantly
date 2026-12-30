import * as SecureStore from 'expo-secure-store';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { isGmailImportEnabled } from './features.ts';

// Public build configuration. The selector only identifies the allowed account.
// Proof comes from Google over HTTPS, never from an entered or restored address.
const selector = process.env.EXPO_PUBLIC_OWNER_SHA256 ?? '';
const configured = /^[0-9a-f]{64}$/.test(selector);
const KEY = 'warrantly_owner_activation_v1';
const listeners = new Set<() => void>();

export function isOwnerEmail(value: unknown): value is string {
  return isGmailImportEnabled() && configured && typeof value === 'string' &&
    value.trim().length > 0 && bytesToHex(sha256(utf8ToBytes(value.trim().toLowerCase()))) === selector;
}

export function ownerReady(): boolean {
  if (!isGmailImportEnabled()) return true;
  try { return configured && SecureStore.getItem(KEY) === selector; } catch { return false; }
}

export function observeActivation(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Per-install activation is kept outside exported settings and Drive backups.
export function activateVerifiedOwner(profile: { sub?: unknown; email?: unknown; email_verified?: unknown } | null): boolean {
  if (profile?.email_verified !== true || typeof profile.sub !== 'string' || !profile.sub.trim() || !isOwnerEmail(profile.email)) return false;
  SecureStore.setItem(KEY, selector);
  if (!ownerReady()) throw new Error('Activation could not be saved.');
  listeners.forEach(fn => fn());
  return true;
}

export async function forgetOwner(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY);
  listeners.forEach(fn => fn());
}
