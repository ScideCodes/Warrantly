import { GoogleOneTapSignIn, isSuccessResponse } from 'react-native-nitro-google-signin';
import GoogleAccountToken from '../modules/google-account-token';
import Storage from 'expo-sqlite/kv-store';
import { isGmailImportEnabled } from '@/features';
import { activateVerifiedOwner, isOwnerEmail, ownerReady } from './ownerActivation.ts';
import i18n from '@/i18n';
import { getSetting, setSetting } from '@/settings';

// Public identifier of the "Warrantly Web" OAuth client (not a secret). Credential Manager needs
// it on Android; the Android client (package + SHA-1) is matched by Google automatically.
const WEB_CLIENT_ID = '237650743703-o6i7era4merslmucakbqsqimsls1hg0a.apps.googleusercontent.com';
const GMAIL_READONLY = 'https://www.googleapis.com/auth/gmail.readonly';
const DRIVE_FILE = 'https://www.googleapis.com/auth/drive.file'; // backups: only files this app creates

// Keep account selection and Drive consent separate from Gmail authorization.
export function configureGoogleSignIn(): void {
  GoogleOneTapSignIn.configure({ webClientId: WEB_CLIENT_ID, scopes: [] });
}
configureGoogleSignIn();

let playServicesChecked = false;
async function ensurePlayServices(): Promise<void> {
  if (playServicesChecked) return;
  await GoogleOneTapSignIn.checkPlayServices();
  playServicesChecked = true;
}

// iOS (later): add the "react-native-nitro-google-signin" plugin to app.json with iosUrlScheme from an
// iOS OAuth client. Android needs no plugin: autolinking plus webClientId below is enough.

const IDENTITY_SCOPES = ['openid', 'email'];
const IDENTITY = 'https://openidconnect.googleapis.com/v1/userinfo';
const MAILBOX = 'https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=emailAddress';

async function profileFor(url: typeof IDENTITY | typeof MAILBOX, token: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal });
    if (response.status === 401) throw Object.assign(new Error(i18n.t('owner.retry')), { code: 'TOKEN_EXPIRED' });
    if (!response.ok) throw new Error(i18n.t('owner.retry'));
    return await response.json();
  } finally { clearTimeout(timer); }
}

async function pickOwner(): Promise<string | null> {
  if (!isGmailImportEnabled()) throw new Error(i18n.t('owner.wrong'));
  await ensurePlayServices();
  const res = await GoogleOneTapSignIn.presentExplicitSignIn();
  if (!isSuccessResponse(res)) return null;
  const email = res.data?.user.email;
  if (!isOwnerEmail(email)) {
    await GoogleOneTapSignIn.signOut().catch(() => {});
    throw new Error(i18n.t('owner.wrong'));
  }
  return email.trim().toLowerCase();
}

// Interactive, online, and independent of the Gmail permission. A cached picker result
// by itself cannot activate the app. No mailbox access is requested on this screen.
export async function verifyOwnerSignIn(): Promise<boolean> {
  const email = await pickOwner();
  if (!email) return false;
  const auth = await GoogleOneTapSignIn.requestScopes(IDENTITY_SCOPES);
  const token = auth.accessToken || await GoogleAccountToken.getToken(email, IDENTITY_SCOPES);
  const profile = await profileFor(IDENTITY, token);
  if (!activateVerifiedOwner(profile)) throw new Error(i18n.t('owner.wrong'));
  return true;
}

function requireOwner(email: string): void {
  if (!isOwnerEmail(email) || !ownerReady()) throw new Error(i18n.t('owner.wrong'));
}

async function checkedGmailToken(email: string, initial?: string | null): Promise<string> {
  requireOwner(email);
  let token = initial || await GoogleAccountToken.getToken(email, [GMAIL_READONLY]);
  // Check Google's own mailbox before returning any new token, including on refresh.
  for (let attempt = 0; ; attempt++) {
    try {
      const profile = await profileFor(MAILBOX, token);
      if (!isOwnerEmail(profile?.emailAddress)) throw new Error(i18n.t('owner.wrong'));
      requireOwner(email);
      return token;
    } catch (e) {
      if (attempt || (e as { code?: string })?.code !== 'TOKEN_EXPIRED') throw e;
      await GoogleOneTapSignIn.clearCachedAccessToken(token);
      requireOwner(email);
      token = await GoogleAccountToken.getToken(email, [GMAIL_READONLY]);
    }
  }
}

export async function connectGmail(): Promise<string | null> {
  if (!ownerReady()) throw new Error(i18n.t('owner.wrong'));
  const email = await pickOwner();
  if (!email) return null;
  requireOwner(email);
  const auth = await GoogleOneTapSignIn.requestScopes([GMAIL_READONLY]);
  await checkedGmailToken(email, auth.accessToken);
  return email;
}

// A restored record can contain an old email address. Check it before requesting
// credentials and again before using even a previously verified cached token.
export function gmailTokenFor(email: string): (expired?: string) => Promise<string> {
  let token: string | null = null;
  return async (expired) => {
    requireOwner(email);
    if (expired) {
      await GoogleOneTapSignIn.clearCachedAccessToken(expired);
      token = null;
    }
    token ??= await checkedGmailToken(email);
    requireOwner(email);
    return token;
  };
}

export const needsReconnect = (e: unknown): boolean => (e as { code?: string })?.code === 'CONSENT_REQUIRED';

let cached: { token: string; at: number } | null = null;

// Disconnect: take Warrantly off the account's "third-party access" list at Google. Revoking a token removes the
// whole grant, Drive included, so a backup on this account is turned off: 'backupOff' in that case.
// Best effort: with no network or an error from Google ('failed'), the account is still disconnected on the
// phone, but the grant stays at Google and so does the backup.
export type RevokeResult = 'revoked' | 'backupOff' | 'failed';
export async function revokeGoogleAccess(email: string): Promise<RevokeResult> {
  let token: string;
  try {
    token = await checkedGmailToken(email);
  } catch (e) {
    return needsReconnect(e) ? 'revoked' : 'failed'; // no grant left at Google, or Google not reachable
  }
  try {
    const res = await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `token=${encodeURIComponent(token)}` });
    // 400 invalid_token: the token is already revoked or expired, so the access is gone anyway.
    if (!res.ok && (res.status !== 400 || (await res.json().catch(() => null))?.error !== 'invalid_token')) return 'failed';
    await GoogleOneTapSignIn.clearCachedAccessToken(token).catch(() => {});
  } catch {
    return 'failed';
  }
  if (getSetting('backup_account') !== email) return 'revoked';
  Storage.removeItemSync('backup_account'); // unset, as before any backup (readers treat null as "not chosen")
  cached = null;
  if (getSetting('backup_enabled') !== '1') return 'revoked'; // backup was already off: nothing to tell
  setSetting('backup_enabled', '0');
  return 'backupOff';
}

// Backups go to Google Drive (section 17). `interactive: false` (automatic backups) never shows a dialog.
// The account that granted Drive access is remembered: "the signed-in user" changes whenever another
// Gmail account is connected, and backups must keep going to the same Drive.
export async function ensureDriveAccess(interactive: boolean): Promise<boolean> {
  const account = getSetting('backup_account');
  if (account) {
    if (!interactive) return true;
    try {
      await getAccessToken();
      return true;
    } catch (e) {
      if (!needsReconnect(e)) throw e;
      // The grant is gone at Google. Ask again only for that same account: backups must stay in its Drive.
      if (GoogleOneTapSignIn.getCurrentUser()?.user.email !== account) throw new Error(i18n.t('backupErrors.reconnectDrive', { email: account }));
      const auth = await GoogleOneTapSignIn.requestScopes([DRIVE_FILE]);
      cached = auth.accessToken ? { token: auth.accessToken, at: Date.now() } : null;
      return true;
    }
  }
  // With the person present, ask Google directly (the saved scope list can be stale; see connectGmail).
  if (interactive || !GoogleOneTapSignIn.getCurrentUser()?.scopes.includes(DRIVE_FILE)) {
    if (!interactive) return false;
    if (!GoogleOneTapSignIn.getCurrentUser()) {
      await ensurePlayServices();
      const res = await GoogleOneTapSignIn.presentExplicitSignIn();
      if (!isSuccessResponse(res)) return false;
    }
    const auth = await GoogleOneTapSignIn.requestScopes([DRIVE_FILE]);
    if (auth.accessToken) cached = { token: auth.accessToken, at: Date.now() };
    else cached = null;
  }
  const email = GoogleOneTapSignIn.getCurrentUser()?.user.email;
  if (email) setSetting('backup_account', email);
  return true;
}

// Google access tokens live about an hour. Reuse one instead of asking the native layer before every
// request; after a 401 the provider passes the rejected token back and we fetch a fresh one.
export async function getAccessToken(expired?: string): Promise<string> {
  if (expired) {
    await GoogleOneTapSignIn.clearCachedAccessToken(expired);
    cached = null;
  }
  if (!cached || Date.now() - cached.at > 45 * 60_000) {
    cached = { token: await driveToken(), at: Date.now() };
  }
  return cached.token;
}

// Pick the Google account whose Drive holds the backups (Google's account picker). Returns its email,
// or null if cancelled.
export async function chooseBackupAccount(): Promise<string | null> {
  await ensurePlayServices();
  const res = await GoogleOneTapSignIn.presentExplicitSignIn();
  if (!isSuccessResponse(res)) return null;
  const auth = await GoogleOneTapSignIn.requestScopes([DRIVE_FILE]); // shows consent only if missing (see connectGmail)
  if (auth.accessToken) cached = { token: auth.accessToken, at: Date.now() };
  else cached = null;
  const email = res.data!.user.email;
  if (!email) return null;
  setSetting('backup_account', email);
  return email;
}

// The backup account's token. Never another account's: a backup must not land in the wrong Drive.
async function driveToken(): Promise<string> {
  const account = getSetting('backup_account');
  if (account) return GoogleAccountToken.getToken(account, [DRIVE_FILE]);
  return (await GoogleOneTapSignIn.getTokens()).accessToken;
}
