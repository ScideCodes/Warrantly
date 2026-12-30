import { scryptAsync } from '@noble/hashes/scrypt.js';
import { tableColumns, type Db } from '../db/repo.ts';

// Backup (brainstorm section 17): the database as JSON plus settings, encrypted on the phone with a key
// from the user's backup password. Google Drive only ever sees the sealed envelope.

// `returns` points at warranty ids, so it must travel with them (old backups without it restore as empty).
// v13 tables (bundles, claims, collections, custom reminders, the inbox and "not a duplicate" answers) travel
// too; a backup made before them restores with those tables empty. The text read from documents travels too,
// so a restored phone need not read every document again, and so do the saved copies of disconnected accounts.
export const TABLES = ['accounts', 'warranties', 'sources', 'store_rules', 'attachments', 'returns', 'history', 'bundles', 'claims', 'collections',
  'collection_items', 'custom_reminders', 'inbox', 'duplicate_dismissals', 'doc_text', 'disconnect_backups'] as const;
// A backup made before these tables travelled leaves this phone's rows as they are instead of emptying them.
const KEPT_IF_ABSENT = new Set<string>(['disconnect_backups']);

export interface BackupData {
  // Stored only inside the encrypted envelope. Older backups used docBackupName(path).
  inventory?: Record<string, { name: string; hash: string }>;
  portable?: Record<string, string>;
  app: 'warrantly';
  schema: number; // PRAGMA user_version of the database the rows came from
  createdAt: string;
  tables: Partial<Record<(typeof TABLES)[number], Record<string, unknown>[]>>;
  settings: Record<string, string | null>;
}

function snapshot(db: Db, work: (tx: Db) => Promise<void>) {
  return db.isolatedTransaction ? db.isolatedTransaction(work) : db.withTransactionAsync(() => work(db));
}

export async function dumpDb(db: Db, settings: Record<string, string | null>, now = new Date()): Promise<BackupData> {
  const schema = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version', []))?.user_version ?? 0;
  const tables = {} as BackupData['tables'];
  await snapshot(db, async tx => {
    for (const t of TABLES) tables[t] = await tx.getAllAsync<Record<string, unknown>>(`SELECT * FROM ${t}`, []);
  });
  return { app: 'warrantly', schema, createdAt: now.toISOString(), tables, settings };
}

// Replaces everything on this phone with the backup. Only columns this app version knows are copied,
// so a backup from an older version restores into a newer schema.
export async function restoreDb(db: Db, data: BackupData, beforeCommit?: (tx: Db) => Promise<void>): Promise<void> {
  if (data?.app !== 'warrantly' || typeof data.tables !== 'object' || data.tables === null) throw new Error('Not a Warrantly backup');
  for (const t of TABLES) if (data.tables[t] !== undefined && !Array.isArray(data.tables[t])) throw new Error('Damaged backup');
  const current = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version', []))?.user_version ?? 0;
  if (data.schema > current) throw new Error('This backup is from a newer app version. Update Warrantly first.');
  await snapshot(db, async tx => {
    for (const t of [...TABLES].reverse()) if (data.tables[t] !== undefined || !KEPT_IF_ABSENT.has(t)) await tx.runAsync(`DELETE FROM ${t}`, []);
    for (const t of TABLES) {
      const known = await tableColumns(tx, t);
      for (const row of data.tables[t] ?? []) {
        if (typeof row !== 'object' || row === null) throw new Error('Damaged backup');
        const cols = Object.keys(row).filter((c) => known.has(c));
        if (!cols.length) continue;
        await tx.runAsync(
          `INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
          cols.map((c) => row[c] as string | number | null),
        );
      }
    }
    await beforeCommit?.(tx);
  });
}

// AES-256-GCM, supplied by expo-crypto on the phone and node:crypto in tests. `data` has the tag appended.
export interface Aead {
  encrypt(key: Uint8Array, plain: Uint8Array): Promise<{ iv: Uint8Array; data: Uint8Array }>;
  decrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array>; // throws if tampered or wrong key
}

export interface KdfParams {
  N: number;
  r: number;
  p: number;
  salt: string; // base64
}
// scrypt cost: about 1-3 s on a phone, run only when setting the password or restoring on a new phone.
export const KDF = { N: 2 ** 15, r: 8, p: 1 };

// The parameters are read from the backup file, so they are bounded: a crafted file must not make the phone
// spend minutes or gigabytes of memory before the password is even checked. scrypt memory is 128*N*r bytes:
// N*r <= 2^18 keeps it at 32 MB (the default N=2^15, r=8 is exactly that).
export function checkKdf(kdf: KdfParams): KdfParams {
  const pow2 = Number.isInteger(kdf?.N) && kdf.N >= 2 ** 10 && kdf.N <= 2 ** 18 && (kdf.N & (kdf.N - 1)) === 0;
  if (!pow2 || !Number.isInteger(kdf.r) || kdf.r < 1 || kdf.N * kdf.r > 2 ** 18 || !Number.isInteger(kdf.p) || kdf.p < 1 || kdf.p > 4 || typeof kdf.salt !== 'string') {
    throw new Error('Damaged backup');
  }
  return kdf;
}
export const deriveKey = (password: string, kdf: KdfParams): Promise<Uint8Array> => {
  const k = checkKdf(kdf);
  return scryptAsync(password, fromBase64(k.salt), { N: k.N, r: k.r, p: k.p, dkLen: 32 });
};

export class WrongPasswordError extends Error {}

interface Envelope {
  format: 'warrantly-backup';
  v: 1;
  createdAt: string; // readable without the password, so the restore screen can show the date
  kdf: KdfParams;
  iv: string;
  data: string;
}

export async function seal(aead: Aead, key: Uint8Array, kdf: KdfParams, payload: BackupData): Promise<string> {
  const { iv, data } = await aead.encrypt(key, new TextEncoder().encode(JSON.stringify(payload)));
  const env: Envelope = { format: 'warrantly-backup', v: 1, createdAt: payload.createdAt, kdf, iv: toBase64(iv), data: toBase64(data) };
  return JSON.stringify(env);
}

export function readEnvelope(text: string): Envelope {
  const env = JSON.parse(text) as Envelope;
  if (env.format !== 'warrantly-backup' || env.v !== 1) throw new Error('Not a Warrantly backup');
  return env;
}

// `keyFor` returns the stored key when the salt matches, else derives one from the password.
export async function unseal(aead: Aead, text: string, keyFor: (kdf: KdfParams) => Promise<Uint8Array>): Promise<BackupData> {
  const env = readEnvelope(text);
  const key = await keyFor(env.kdf); // its own errors (e.g. "password needed") pass through unchanged
  let plain: Uint8Array;
  try {
    plain = await aead.decrypt(key, fromBase64(env.iv), fromBase64(env.data));
  } catch {
    throw new WrongPasswordError('Wrong backup password');
  }
  return JSON.parse(new TextDecoder().decode(plain)) as BackupData;
}

// After restoring an older backup without disconnect_backups, this phone's kept rows are still sealed with its
// old key while the restored key replaces it: seal them again with the new key. A row the old key cannot open
// is left as it was rather than dropped.
export async function resealDisconnectBackups(db: Db, aead: Aead, oldKey: Uint8Array, newKey: Uint8Array, newKdf: KdfParams): Promise<void> {
  for (const row of await db.getAllAsync<{ email: string; envelope: string }>('SELECT email, envelope FROM disconnect_backups', [])) {
    let payload: BackupData;
    try {
      payload = await unseal(aead, row.envelope, async () => oldKey);
    } catch {
      continue;
    }
    await db.runAsync('UPDATE disconnect_backups SET envelope = ? WHERE email = ?', [await seal(aead, newKey, newKdf, payload), row.email]);
  }
}

// Documents (PDFs) are backed up as their own encrypted files, uploaded once each, so a backup stays small.
export const docBackupName = (localPath: string): string => `doc-${localPath}.enc`;

export async function sealBytes(aead: Aead, key: Uint8Array, bytes: Uint8Array): Promise<string> {
  const { iv, data } = await aead.encrypt(key, bytes);
  return JSON.stringify({ format: 'warrantly-doc', v: 1, iv: toBase64(iv), data: toBase64(data) });
}

export async function unsealBytes(aead: Aead, key: Uint8Array, text: string): Promise<Uint8Array> {
  const env = JSON.parse(text) as { format: string; iv: string; data: string };
  if (env.format !== 'warrantly-doc') throw new Error('Not a Warrantly document');
  try {
    return await aead.decrypt(key, fromBase64(env.iv), fromBase64(env.data));
  } catch {
    throw new WrongPasswordError('Wrong backup password');
  }
}

export type BackupInterval = 'weekly' | 'monthly' | '3m' | '6m';
const DAYS: Record<BackupInterval, number> = { weekly: 7, monthly: 30, '3m': 91, '6m': 182 };

// Section 17: background timing is not guaranteed, so a due backup also runs on app open.
export function backupDue(lastIso: string | null, interval: BackupInterval, now = new Date()): boolean {
  return !lastIso || now.getTime() - new Date(lastIso).getTime() >= DAYS[interval] * 86_400_000;
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

const SHARED_DOC_MAX_BYTES = 30 * 1024 * 1024;
// A document inside someone else's Warrantly file: kept only if it is a PDF of a bounded size, since it is
// stored as .pdf and opened by the viewer. Size is checked on the base64 text, before it is decoded.
export function sharedPdf(data: unknown): Uint8Array | null {
  if (typeof data !== 'string' || data.length > (SHARED_DOC_MAX_BYTES / 3) * 4) return null;
  const bytes = fromBase64(data);
  return String.fromCharCode(...bytes.subarray(0, 4)) === '%PDF' ? bytes : null;
}
