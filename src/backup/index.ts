import { sha256 } from '@noble/hashes/sha2.js';
import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync, getRandomBytes } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { changeCount, markBackedUp } from '@/db/features.ts';
import { deleteAccount, dumpAccount, getDisconnectBackup, restoreAccount, saveDisconnectBackup, type Account, type AccountRows, type Db } from '@/db/repo.ts';
import { deleteDocuments, documentExists, readDocument, writeDocument } from '@/documents';
import { ensureDriveAccess, getAccessToken, revokeGoogleAccess, type RevokeResult } from '@/google';
import i18n from '@/i18n';
import { applySnapshot, getSetting, setSetting, settingsSnapshot } from '@/settings';
import { BACKUP_PREFIX, driveClient, uploadAndPrune } from './drive.ts';
import {
  backupDue, deriveKey, docBackupName, dumpDb, fromBase64, KDF, resealDisconnectBackups, restoreDb, seal, sealBytes, toBase64, unseal, unsealBytes,
  type Aead, type BackupData, type BackupInterval, type KdfParams,
} from './format.ts';

// The key derived from the backup password, so scheduled backups never ask for it (section 17).
const KEY = 'backup_key';
type StoredKey = { kdf: KdfParams; key: string };
const storedKey = (): StoredKey | null => JSON.parse(SecureStore.getItem(KEY) ?? 'null');

const aead: Aead = {
  async encrypt(key, plain) {
    const sealed = await aesEncryptAsync(plain, await AESEncryptionKey.import(key));
    return { iv: await sealed.iv('bytes'), data: await sealed.ciphertext({ encoding: 'bytes', includeTag: true }) };
  },
  async decrypt(key, iv, data) {
    return aesDecryptAsync(AESSealedData.fromParts(iv, data), await AESEncryptionKey.import(key), { output: 'bytes' });
  },
};

export const hasBackupPassword = (): boolean => storedKey() !== null;

export async function setBackupPassword(password: string): Promise<void> {
  const kdf = { ...KDF, salt: toBase64(getRandomBytes(16)) };
  SecureStore.setItem(KEY, JSON.stringify({ kdf, key: toBase64(await deriveKey(password, kdf)) }));
}

const drive = () => driveClient(() => getAccessToken());

// What a long backup or restore is doing now, so the screen can say it (a first backup can take minutes).
export type BackupStep = { step: 'drive' | 'read' | 'docs' | 'save' | 'download' | 'restore'; done?: number; total?: number };
export type OnBackupStep = (s: BackupStep) => void;

// The same queue covers manual, scheduled and restore operations, including the final database swap.
let tail: Promise<unknown> = Promise.resolve();
function exclusive<T>(job: () => Promise<T>): Promise<T> {
  const result = tail.then(job);
  tail = result.catch(() => {});
  return result;
}
const digest = (bytes: Uint8Array) => toBase64(sha256(bytes));
const nonce = () => Array.from(getRandomBytes(12), b => b.toString(16).padStart(2, '0')).join('');

export function runBackup(db: Db, interactive: boolean, now = new Date(), onStep?: OnBackupStep) {
  return exclusive(async () => {
    try {
      const stored = storedKey();
      if (!stored) throw new Error(i18n.t('backupErrors.noPassword'));
      onStep?.({ step: 'drive' });
      if (!(await ensureDriveAccess(interactive))) throw new Error(i18n.t('backupErrors.driveNeeded'));
      const account = getSetting('backup_account');
      if (!account) throw new Error(i18n.t('backupErrors.driveNeeded'));
      const key = fromBase64(stored.key);
      onStep?.({ step: 'read' });
      const changes = await changeCount(db);
      const data = await dumpDb(db, settingsSnapshot(), now);
      const d = drive();
      const listed = await d.list();
      const paths = await allPaths(data, key);
      const inventory: NonNullable<BackupData['inventory']> = Object.create(null);
      const previous = listed.find(f => f.name.startsWith(BACKUP_PREFIX));
      const last = previous ? await d.download(previous.id).then(s => unseal(aead, s, async () => key)).catch(() => null) : null;
      const available = new Map(listed.map(f => [f.name, f.id]));
      let cursor = 0, done = 0;
      const checkAccount = () => {
        if (getSetting('backup_account') !== account) throw new Error(i18n.t('upgrade.accountChanged'));
      };
      async function worker() {
        while (cursor < paths.length) {
          const path = paths[cursor++];
          checkAccount();
          const prior = last?.inventory?.[path];
          let name = prior?.name ?? docBackupName(path);
          const id = available.get(name);
          const local = documentExists(path) ? await readDocument(path) : null;
          const remote = id ? await d.download(id).then(text => unsealBytes(aead, key, text)).catch(() => null) : null;
          if (!local?.length && (!remote?.length || (prior && digest(remote) !== prior.hash))) {
            throw new Error(i18n.t('upgrade.missingBackup', { file: path }));
          }
          const hash = digest(local?.length ? local : remote!);
          if (!remote || digest(remote) !== hash) {
            name = 'doc-v2-' + nonce() + '.enc';
            checkAccount();
            const upload = await d.upload(name, await sealBytes(aead, key, local!));
            const checked = await unsealBytes(aead, key, await d.download(upload));
            if (digest(checked) !== hash) throw new Error(i18n.t('upgrade.verifyFailed'));
          }
          inventory[path] = { name, hash };
          onStep?.({ step: 'docs', done: ++done, total: paths.length });
        }
      }
      // Wait for both workers even if one fails. Never publish an incomplete snapshot.
      const workers = await Promise.allSettled([worker(), worker()]);
      for (const w of workers) if (w.status === 'rejected') throw w.reason;
      data.inventory = inventory;
      checkAccount();
      onStep?.({ step: 'save' });
      await uploadAndPrune(d, `${BACKUP_PREFIX}${now.toISOString().replace(/[:.]/g, '-')}.json`, await seal(aead, key, stored.kdf, data), checkAccount);
      checkAccount();
      await db.withTransactionAsync(() => markBackedUp(db, changes, paths));
      setSetting('verified_account', account ?? '');
      setSetting('verified_count', String(done));
      setSetting('last_backup_at', now.toISOString());
      setSetting('last_backup_error', '');
      setSetting('last_backup_error_at', '');
    } catch (e) {
      setSetting('last_backup_error', e instanceof Error ? e.message : String(e));
      setSetting('last_backup_error_at', now.toISOString());
      throw e;
    }
  });
}

// On app open: back up when switched on and the interval has passed. Never interrupts the user.
let running = false; // the list loads often; never start two uploads at once
export async function runDueBackup(db: Db): Promise<void> {
  if (running) return;
  const interval = (getSetting('backup_interval') ?? 'weekly') as BackupInterval;
  const verified = getSetting('backup_account') && getSetting('backup_account') === getSetting('verified_account');
  if (getSetting('backup_enabled') !== '1' || !hasBackupPassword() || (verified && !backupDue(getSetting('last_backup_at'), interval))) return;
  running = true;
  await runBackup(db, false)
    .catch(() => {}) // the error is saved and shown in Settings
    .finally(() => (running = false));
}

export async function listBackups() {
  if (!(await ensureDriveAccess(true))) throw new Error(i18n.t('backupErrors.driveNeeded'));
  return (await drive().list()).filter(f => f.name.startsWith(BACKUP_PREFIX));
}
export const latestBackup = async () => (await listBackups())[0] ?? null;

export const withBackupQueue = exclusive;
export async function deleteDriveBackups(expected?: string) {
  if (!(await ensureDriveAccess(true))) throw new Error(i18n.t('backupErrors.driveNeeded'));
  const d = drive();
  const account = getSetting('backup_account');
  if (!account) throw new Error(i18n.t('backupErrors.driveNeeded'));
  if (expected !== account) throw new Error(i18n.t('upgrade.accountChanged'));
  const owned = (name: string) => name.startsWith(BACKUP_PREFIX) || name.startsWith('warrantly-disconnect-') || /^doc-.*\.enc$/.test(name);
  for (const f of await d.list()) if (owned(f.name)) {
    if (getSetting('backup_account') !== account) throw new Error(i18n.t('upgrade.accountChanged'));
    await d.remove(f.id);
  }
  if ((await d.list()).some(f => owned(f.name))) throw new Error(i18n.t('upgrade.verifyFailed'));
  return account;
}

export class PasswordNeededError extends Error {}
export type RecoveryCounts = { tickets: number; total: number; verified: number; reminders: number; missing: string[]; sample?: string };
export type RecoverySource = string | { portable: string };
type RecoveryOptions = { inspect?: boolean; partial?: boolean; counts?: (v: RecoveryCounts) => void };

function pathsOf(data: BackupData): string[] {
  return [
    ...(data.tables.attachments ?? []).map(a => String(a.local_path)),
    ...(data.tables.inbox ?? []).map(a => String(a.local_path)),
    ...(data.tables.warranties ?? []).flatMap(w => [w.photo_path, w.found_photo_path].filter((p): p is string => typeof p === 'string')),
  ];
}
async function allPaths(data: BackupData, key: Uint8Array) {
  const paths = pathsOf(data);
  for (const copy of data.tables.disconnect_backups ?? []) {
    const nested = await unseal(aead, String(copy.envelope), async () => key);
    paths.push(...pathsOf(nested));
  }
  return [...new Set(paths)];
}

// The portable envelope is independent of Google. Limit it before constructing a large base64 string.
export const PORTABLE_LIMIT = 48 * 1024 * 1024;
export const portableBackup = (db: Db, password: string) => exclusive(async () => {
  if (password.length < 8) throw new PasswordNeededError();
  const data = await dumpDb(db, settingsSnapshot());
  const kdf = { ...KDF, salt: toBase64(getRandomBytes(16)) };
  const key = await deriveKey(password, kdf);
  const old = storedKey();
  for (const copy of data.tables.disconnect_backups ?? []) {
    if (!old) throw new PasswordNeededError();
    const inner = await unseal(aead, String(copy.envelope), async () => fromBase64(old.key));
    copy.envelope = await seal(aead, key, kdf, inner);
  }
  const paths = await allPaths(data, key);
  const docs: Record<string, string> = Object.create(null);
  const inventory: NonNullable<BackupData['inventory']> = Object.create(null);
  let length = new TextEncoder().encode(JSON.stringify(data)).length;
  for (const path of paths) {
    if (!documentExists(path)) throw new Error(i18n.t('upgrade.missingBackup', { file: path }));
    const bytes = await readDocument(path);
    if (!bytes.length) throw new Error(i18n.t('upgrade.verifyFailed'));
    length += Math.ceil(bytes.length / 3) * 4;
    if (length > PORTABLE_LIMIT * 0.72) throw new Error(i18n.t('upgrade.tooLarge'));
    docs[path] = toBase64(bytes);
    inventory[path] = { name: path, hash: digest(bytes) };
  }
  data.inventory = inventory;
  data.portable = docs;
  const text = await seal(aead, key, kdf, data);
  if (text.length > PORTABLE_LIMIT) throw new Error(i18n.t('upgrade.tooLarge'));
  return { text, count: paths.length };
});

export function restoreBackup(db: Db, source: RecoverySource, password: string | null, onStep?: OnBackupStep, options: RecoveryOptions = {}): Promise<number> {
  return exclusive(async () => {
    onStep?.({ step: 'download' });
    const old = storedKey();
    const d = drive();
    const portable = typeof source !== 'string';
    const account = getSetting('backup_account');
    const checkAccount = () => {
      if (!portable && getSetting('backup_account') !== account) throw new Error(i18n.t('upgrade.accountChanged'));
    };
    const text = portable ? source.portable : await d.download(source);
    let next: StoredKey | undefined;
    const data = await unseal(aead, text, async kdf => {
      if (old?.kdf.salt === kdf.salt) { next = old; return fromBase64(old.key); }
      if (!password) throw new PasswordNeededError();
      const key = await deriveKey(password, kdf);
      next = { kdf, key: toBase64(key) };
      return key;
    });
    if (!next || data.app !== 'warrantly' || !Array.isArray(data.tables?.warranties) || !data.settings || (portable && !data.portable)) {
      throw new Error(i18n.t('upgrade.verifyFailed'));
    }
    const schema = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version', []);
    if (!Number.isInteger(data.schema) || data.schema > (schema?.user_version ?? 0)) throw new Error(i18n.t('upgrade.newerBackup'));
    const key = fromBase64(next.key);
    const paths = await allPaths(data, key);
    const listed = portable ? [] : await d.list();
    const files = new Map(listed.map(f => [f.name, f.id]));
    const counts: RecoveryCounts = {
      tickets: data.tables.warranties.filter(w => !w.deleted_at && w.status !== 'ignored').length,
      reminders: (data.tables.custom_reminders?.length ?? 0) +
        (data.tables.claims ?? []).filter(c => c.follow_up && c.status !== 'resolved').length, total: paths.length, verified: 0, missing: [],
    };
    const created: string[] = [];
    const cloud = new Set<string>();
    let committed = false;
    const originalSettings = settingsSnapshot();
    try {
      for (const [i, path] of paths.entries()) {
        checkAccount();
        const ref = data.inventory?.[path];
        if (data.inventory && (!ref || !ref.hash || !ref.name)) throw new Error(i18n.t('upgrade.verifyFailed'));
        const id = files.get(ref?.name ?? docBackupName(path));
        const available = documentExists(path) ? await readDocument(path).catch(() => null) : null;
        const remote = portable ? (data.portable?.[path] ? fromBase64(data.portable[path]) : null)
          : id ? await d.download(id).then(s => unsealBytes(aead, key, s)).catch(() => null) : null;
        const valid = (bytes: Uint8Array | null) => !!bytes?.length && (!ref || digest(bytes) === ref.hash);
        const remoteGood = valid(remote);
        const localGood = valid(available) && (!remoteGood || digest(available!) === digest(remote!));
        if (remoteGood && !portable) cloud.add(path);
        if (!localGood && !remoteGood) counts.missing.push(path);
        else {
          // A filename collision must never overwrite the existing library.
          if (!localGood && documentExists(path)) throw new Error(i18n.t('upgrade.collision', { file: path }));
          if (!localGood && !options.inspect) {
            created.push(path);
            await writeDocument(path, remote!);
            if (digest(await readDocument(path)) !== digest(remote!)) throw new Error(i18n.t('upgrade.verifyFailed'));
          }
          counts.verified++;
          if (path.toLowerCase().endsWith('.pdf')) counts.sample ??= path;
        }
        onStep?.({ step: 'docs', done: i + 1, total: paths.length });
      }
      checkAccount();
      options.counts?.(counts);
      if (options.inspect || (counts.missing.length && !options.partial)) return counts.missing.length;
      onStep?.({ step: 'restore' });
      const selected = next;
      try {
        await restoreDb(db, data, async tx => {
          if (old && old.key !== selected.key && data.tables.disconnect_backups === undefined) {
            await resealDisconnectBackups(tx, aead, fromBase64(old.key), key, selected.kdf);
          }
          await markBackedUp(tx, portable || counts.missing.length ? -1 : await changeCount(tx), [...cloud]);
          checkAccount();
          applySnapshot(data.settings);
          SecureStore.setItem(KEY, JSON.stringify(selected));
        });
        committed = true;
      } catch (error) {
        applySnapshot(originalSettings);
        if (old) SecureStore.setItem(KEY, JSON.stringify(old));
        else await SecureStore.deleteItemAsync(KEY);
        throw error;
      }
      if (portable || counts.missing.length) setSetting('backup_enabled', '0');
      setSetting('verified_account', portable || counts.missing.length ? '' : account ?? '');
      setSetting('verified_count', String(cloud.size));
      setSetting('last_backup_at', portable || counts.missing.length ? '' : data.createdAt);
      setSetting('last_backup_error', '');
      return counts.missing.length;
    } finally {
      if (!committed && created.length) deleteDocuments(created);
    }
  });
}

// --- Disconnect / reconnect an account (section 15) ---

// Encrypted with the backup key (so a backup password must exist), kept on the phone, and also uploaded
// when automatic backup is on. Then the account's warranties are removed. Manual entries stay.
// Also removes Warrantly's access at Google; resolves how that went (see revokeGoogleAccess).
export function disconnectAccount(db: Db, account: Account, now = new Date()): Promise<RevokeResult> {
  return exclusive(() => disconnect(db, account, now));
}

async function disconnect(db: Db, account: Account, now: Date): Promise<RevokeResult> {
  const stored = storedKey();
  if (!stored) throw new Error(i18n.t('backupErrors.noPassword'));
  const rows = await dumpAccount(db, account.id);
  // Already gone (a second tap while the first disconnect ran): never replace the good copy with an empty one.
  if (!rows.account) throw new Error(i18n.t('backupErrors.alreadyDisconnected'));
  const payload = { app: 'warrantly' as const, schema: 0, createdAt: now.toISOString(), tables: { accounts: [rows.account], warranties: rows.warranties, sources: rows.sources, store_rules: [], attachments: rows.attachments!.filter(keptOnDisconnect), returns: [], history: rows.history ?? [], claims: rows.claims ?? [], custom_reminders: rows.custom_reminders ?? [] }, settings: {} };
  const text = await seal(aead, fromBase64(stored.key), stored.kdf, payload);
  await saveDisconnectBackup(db, account.email, text, now.toISOString());
  if (getSetting('backup_enabled') === '1' && (await ensureDriveAccess(false))) {
    await drive().upload(`warrantly-disconnect-${account.email}-${now.toISOString().replace(/[:.]/g, '-')}.json`, text).catch(() => {}); // the copy on the phone is enough
  }
  // Downloaded mail PDFs go too (a restore downloads them again). Scans and imports exist nowhere else,
  // so their files stay for the restore.
  // shortcut: those files stay on the phone if the account is never restored; clean up when that matters.
  deleteDocuments((await deleteAccount(db, account.id)).filter((f) => f.startsWith('mail-')));
  return revokeGoogleAccess(account.email);
}

const keptOnDisconnect = (a: Record<string, unknown>) => !String(a.local_path).startsWith('mail-');

export async function disconnectBackupDate(db: Db, email: string): Promise<string | null> {
  return (await getDisconnectBackup(db, email))?.created_at ?? null;
}

export function restoreDisconnected(db: Db, account: Account): Promise<void> {
  return exclusive(() => reconnect(db, account));
}

async function reconnect(db: Db, account: Account): Promise<void> {
  const saved = await getDisconnectBackup(db, account.email);
  const stored = storedKey();
  if (!saved || !stored) throw new Error(i18n.t('backupErrors.noAccountBackup'));
  const data = await unseal(aead, saved.envelope, async () => fromBase64(stored.key));
  const savedAccount = data.tables.accounts?.[0];
  if (!savedAccount) throw new Error(i18n.t('backupErrors.damaged'));
  const rows: AccountRows = { account: savedAccount, warranties: data.tables.warranties ?? [], sources: data.tables.sources ?? [], attachments: data.tables.attachments, history: data.tables.history, claims: data.tables.claims, custom_reminders: data.tables.custom_reminders };
  await restoreAccount(db, account.id, rows);
}

export interface CleanupReview { account: string; ids: string[] }

// Only new, uniquely named objects are eligible. Never infer ownership from a user filename.
// Older, unreadable or detached records can block cleanup but cannot cause loss of a receipt.
export function reviewDriveCleanup(approved?: CleanupReview, now = Date.now()) {
  return exclusive(async (): Promise<CleanupReview> => {
    const stored = storedKey();
    if (!stored || !(await ensureDriveAccess(true))) throw new Error(i18n.t('backupErrors.driveNeeded'));
    const account = getSetting('backup_account');
    if (!account || (approved && approved.account !== account)) throw new Error(i18n.t('upgrade.accountChanged'));
    const key = fromBase64(stored.key);
    const d = drive();
    const files = await d.list();
    const manifests = files.filter(f => f.name.startsWith(BACKUP_PREFIX) || f.name.startsWith('warrantly-disconnect-'));
    if (!manifests.some(f => f.name.startsWith(BACKUP_PREFIX))) throw new Error(i18n.t('upgrade.unsafeCleanup'));
    const used = new Set<string>();
    for (const manifest of manifests) {
      const data = await unseal(aead, await d.download(manifest.id), async () => key);
      if (data.app !== 'warrantly' || !Array.isArray(data.tables?.warranties) || data.schema > 17) {
        throw new Error(i18n.t('upgrade.unsafeCleanup'));
      }
      for (const path of await allPaths(data, key)) {
        const name = data.inventory?.[path]?.name;
        if (manifest.name.startsWith('warrantly-disconnect-') && !name) throw new Error(i18n.t('upgrade.unsafeCleanup'));
        if (data.inventory && !name) throw new Error(i18n.t('upgrade.unsafeCleanup'));
        used.add(name ?? docBackupName(path));
      }
      for (const ref of Object.values(data.inventory ?? {})) used.add(ref.name);
    }
    const ids = files.filter(f => /^doc-v2-[a-f0-9]{24}\.enc$/.test(f.name) && !used.has(f.name) &&
      Date.parse(f.createdTime) < now - 7 * 86400000).map(f => f.id);
    if (!approved) return { account, ids };
    const accepted = ids.filter(id => approved.ids.includes(id));
    // Cancel if another device created a snapshot while we were checking references.
    const allIds = (list: typeof files) => list.map(f => f.id).sort().join(',');
    if (allIds(files) !== allIds(await d.list())) throw new Error(i18n.t('upgrade.unsafeCleanup'));
    for (const id of accepted) {
      if (account !== getSetting('backup_account')) throw new Error(i18n.t('upgrade.accountChanged'));
      await d.remove(id);
    }
    return { account, ids: accepted };
  });
}
