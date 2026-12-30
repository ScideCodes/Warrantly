import type { SharedWarranty, Db } from './db/repo.ts';
import { serialFields, serialSummary } from './serialNumbers.ts';

type Fields = SharedWarranty['warranty'];
type Choice = 'both' | 'skip' | 'cancel';
const legacyKey = (w: Fields) => {
  const clean = (x: unknown) => typeof x === 'string' ? x : null;
  return JSON.stringify([clean(w.product_name), clean(w.store_name), clean(w.purchase_date), clean(w.coverage),
    serialFields(w).serial_numbers, clean(w.order_number)]);
};
export function describePurchase(w: Fields): string {
  return [w.product_name, w.store_name, w.purchase_date, w.order_number, serialSummary(w),
    w.warranty_months, [w.price, w.currency].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
}

// Resolve ambiguity before starting a write transaction. Never let a flag in the file
// authorize a second copy, and never let a cancelled comparison partially import a list.
export async function planLegacyImport(db: Db, items: SharedWarranty[], ask: (saved: Fields, incoming: Fields) => Promise<Choice>) {
  const keep = new Set<SharedWarranty>();
  const accepted: SharedWarranty[] = [];
  if (items.every(i => typeof i?.warranty?.public_id === 'string' && /^[a-f0-9]{32}$/.test(i.warranty.public_id))) {
    return { accepted: items, keep };
  }
  const existing = await db.getAllAsync<Fields>(
    `SELECT product_name, store_name, purchase_date, coverage, serial_number, serial_numbers, order_number, price, currency, warranty_months
       FROM warranties WHERE status != 'ignored' AND deleted_at IS NULL`, []);
  const byKey = new Map(existing.map(w => [legacyKey(w), w]));
  for (const item of items) {
    const incoming = item?.warranty;
    if (!incoming || typeof incoming !== 'object') continue;
    const key = legacyKey(incoming);
    const saved = byKey.get(key);
    if (saved && !(typeof incoming.public_id === 'string' && /^[a-f0-9]{32}$/.test(incoming.public_id))) {
      const decision = await ask(saved, incoming);
      if (decision === 'cancel') return null;
      if (decision === 'skip') continue;
      keep.add(item);
    }
    byKey.set(key, incoming);
    accepted.push(item);
  }
  return { accepted, keep };
}
