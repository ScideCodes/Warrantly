import type { MailProvider, SyncResult } from '../mail/provider.ts';
import { fetchAndParse } from '../mail/provider.ts';
import { parseEmail } from '../parser/parse.ts';
import type { MailMessage, ParseResult, StoreRules } from '../parser/types.ts';
import {
  addAttachment, hasAttachmentNamed, isDocsBackfilled, knownMessageIds, loadStoreRules, matchReturns, saveResult, setDocsBackfilled,
  setLastSynced, syncedMessages, upsertAccount, warrantiesForDocument, type Db,
} from './repo.ts';

// Where downloaded PDFs are written (the app's attachments folder on the phone; memory in tests).
export interface DocumentStore {
  save(bytes: Uint8Array, filename: string): Promise<string>; // returns the stored file's name
}

const DEFAULT_FIRST_SYNC_MONTHS = 24; // section 7: matches the most common legal warranty length

// Where a sync starts: after the last sync, else as far back as the user chose (0 = all mail).
export function syncStart(lastSynced: string | null, firstSyncDays: number | null, now: Date): Date | null {
  if (lastSynced) return new Date(lastSynced);
  if (firstSyncDays === 0) return null;
  const start = new Date(now);
  // Gmail takes an absolute Unix time. A local clock change must not shorten a selected day range.
  if (firstSyncDays === null) {
    const day = start.getUTCDate();
    start.setUTCMonth(start.getUTCMonth() - DEFAULT_FIRST_SYNC_MONTHS, 1);
    const last = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
    start.setUTCDate(Math.min(day, last));
  } else start.setUTCDate(start.getUTCDate() - firstSyncDays);
  return start;
}

// Sync one mail account into the database. Mails seen before are skipped, each result is saved
// as soon as it is parsed, and the sync marker only moves forward when nothing failed, so mails
// that hit a quota error are retried next time.
export async function syncAccount(
  db: Db,
  provider: MailProvider,
  email: string,
  onProgress?: (done: number, total: number) => void,
  now = new Date(),
  docs?: DocumentStore,
): Promise<SyncResult['failed']> {
  const account = await upsertAccount(db, email);
  const after = syncStart(account.last_synced_at, account.first_sync_days, now);

  const storeRules = await loadStoreRules(db);
  const finish = (id: string) => db.runAsync('UPDATE sources SET pending_docs=0 WHERE account_id=? AND message_id=?', [account.id, id]);
  const pending: SyncResult['failed'] = [];
  if (docs) for (const { message_id, warranty_ids } of await syncedMessages(db, account.id, true)) {
    try {
      const msg = await provider.getMessage(message_id);
      await attachMailDocuments(db, provider, docs, account.id, parseEmail(msg, storeRules), msg, warranty_ids);
      await finish(message_id);
    } catch (e) { pending.push({ id: message_id, error: String(e) }); }
  }
  const { failed } = await fetchAndParse(provider, after, {
    storeRules,
    skip: await knownMessageIds(db, account.id),
    onProgress,
    onResult: async (r, msg) => {
      const needsFiles = !!docs && msg.attachments.length > 0;
      const ids = await saveResult(db, account.id, r, undefined, needsFiles);
      if (docs && needsFiles) {
        try {
          await attachMailDocuments(db, provider, docs, account.id, r, msg, ids);
          await finish(msg.id);
        } catch (e) { pending.push({ id: msg.id, error: String(e) }); }
      }
    },
  });
  if (!failed.length) await setLastSynced(db, account.id, now.toISOString());
  await matchReturns(db, account.id);
  if (docs && !(await isDocsBackfilled(db, account.id))) await backfillDocuments(db, provider, docs, account.id, storeRules);
  return [...failed, ...pending];
}

// Build step 4: keep a mail's PDFs with its warranty. A purchase mail's PDFs go to the warranties it
// created; any other mail's PDF goes to the same store's warranty whose order number it names.
async function attachMailDocuments(db: Db, provider: MailProvider, docs: DocumentStore, accountId: number, r: ParseResult, msg: MailMessage, ids: number[]) {
  const pdfs = msg.attachments.filter((a) => a.id && (a.mimeType === 'application/pdf' || /\.pdf$/i.test(a.filename)));
  for (const pdf of pdfs) {
    const targets = r.kind === 'purchase' ? ids : await warrantiesForDocument(db, accountId, r.storeDomain, `${pdf.filename}\n${msg.subject}\n${msg.text}`);
    let bytes: Uint8Array | null = null;
    for (const id of targets) {
      if (await hasAttachmentNamed(db, id, pdf.filename)) continue; // the same invoice often comes in several mails
      bytes ??= await provider.getAttachment(msg.id, pdf.id!);
      await addAttachment(db, id, pdf.filename, await docs.save(bytes, pdf.filename)); // own copy each: deleting one keeps the others
    }
  }
}

// Mails synced before PDFs were downloaded: read them once more for their PDFs. Retried next sync if
// any mail could not be read.
async function backfillDocuments(db: Db, provider: MailProvider, docs: DocumentStore, accountId: number, storeRules: StoreRules) {
  let complete = true;
  for (const { message_id, warranty_ids } of await syncedMessages(db, accountId)) {
    try {
      const msg = await provider.getMessage(message_id);
      if (!msg.attachments.some((a) => /\.pdf$/i.test(a.filename) || a.mimeType === 'application/pdf')) continue;
      const r = parseEmail(msg, storeRules);
      await attachMailDocuments(db, provider, docs, accountId, { ...r, kind: warranty_ids.length ? 'purchase' : 'ignored' }, msg, warranty_ids);
    } catch {
      complete = false;
    }
  }
  if (complete) await setDocsBackfilled(db, accountId);
}
