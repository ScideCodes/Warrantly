import { serialEntries } from './serialNumbers.ts';
// Likely duplicates (shortlist 10): the same purchase entered twice (a Gmail import and a scan, or a manual
// entry). Only suggested with the reasons shown; the user decides. Pure, tested in Node.
import { daysUntil, plain } from './warranty.ts';

export type MatchReason = 'order' | 'serial' | 'name' | 'store' | 'date';
export interface DuplicatePair<W> { a: W; b: W; reasons: MatchReason[] }

interface Item {
  id: number;
  product_name: string | null;
  store_name: string;
  purchase_date: string;
  order_number: string | null;
  serial_number: string | null;
  serial_numbers?: string | null;
  coverage: string | null;
  replacement_of?: number | null;
  bundle_id: number | null;
  status: string;
}

const code = (s: string | null) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const words = (s: string | null) => plain(s ?? '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
const DAYS = 14;

// Same order or serial number is a strong sign on its own. The same product name counts only together with
// the same store or purchase dates at most 14 days apart. Never a pair: different covers (an extended plan
// beside the standard one), two products of one bundle, ignored mails, or a pair the user said is not one.
export function duplicatePairs<W extends Item>(list: W[], dismissed: Set<string>, importing = false): DuplicatePair<W>[] {
  const out: DuplicatePair<W>[] = [];
  const items = list.filter((w) => w.status !== 'ignored');
  const keys = items.map(w => ({
    order: code(w.order_number), serial: new Set(serialEntries(w).map(e => code(e.value)).filter(v => v.length >= 4)),
    words: words(w.product_name), store: plain(w.store_name).trim(),
    day: daysUntil(w.purchase_date, '2000-01-01'),
  }));
  const parents = new Map(items.filter(w => w.replacement_of).map(w => [w.id, w.replacement_of]));
  const ancestor = (child: number, parent: number) => {
    if (!parents.has(child)) return false;
    const seen = new Set<number>();
    let cursor = parents.get(child);
    while (cursor && !seen.has(cursor)) {
      if (cursor === parent) return true;
      seen.add(cursor); cursor = parents.get(cursor);
    }
    return false;
  };
  // The shorter name contributes its rarest token. Every valid ordered superset
  // has that token too. Exact order and serial matches use independent indexes.
  const index = new Map<string, number[]>();
  function add(key: string, i: number) {
    const group = index.get(key);
    if (group) group.push(i); else index.set(key, [i]);
  }
  keys.forEach((k,i) => {
    if (k.order.length >= 4) add('o:' + k.order, i);
    k.serial.forEach(s => add('s:' + s, i));
    new Set(k.words).forEach(s => add('w:' + s, i));
  });
  const checked = new Set<number>();
  const pairs: [number, number][] = [];
  keys.forEach((k,i) => {
    const collect = (indices: number[]) => {
      for (const j of indices) {
        if (j === i) continue;
        const lo = Math.min(i,j), hi = Math.max(i,j);
        const key = lo * items.length + hi;
        if (checked.has(key)) continue;
        checked.add(key);
        pairs.push([lo,hi]);
      }
    };
    if (importing) {
      if (items[i].id < 0) collect(items.flatMap((w,j) => w.id > 0 ? [j] : []));
      return;
    }
    if (k.order.length >= 4) collect(index.get('o:' + k.order)!);
    k.serial.forEach(s => collect(index.get('s:' + s)!));
    if (k.words.length) {
      const shortest = k.words.map(s => index.get('w:' + s)!).reduce((a,b) => a.length <= b.length ? a : b);
      collect(shortest);
    }
  });
  for (const [i,j] of pairs.sort((a,b) => a[0]-b[0] || a[1]-b[1])) {
    const [a,b] = items[i].id < items[j].id ? [items[i],items[j]] : [items[j],items[i]];
    if (ancestor(a.id,b.id) || ancestor(b.id,a.id) || dismissed.has(`${a.id}:${b.id}`)) continue;
    if ((a.coverage ?? null) !== (b.coverage ?? null) || (a.bundle_id !== null && a.bundle_id === b.bundle_id)) continue;
    const ka = keys[i], kb = keys[j];
    const reasons: MatchReason[] = [];
    if (ka.order.length >= 4 && ka.order === kb.order) reasons.push('order');
    if ([...ka.serial].some(v => kb.serial.has(v))) reasons.push('serial');
    const strong = !!reasons.length;
    const sameName = ka.words.length > 0 && kb.words.length > 0 && (ka.words.join(' ') === kb.words.join(' ') ||
      (Math.min(ka.words.length, kb.words.length) >= 2 && contains(ka.words,kb.words)));
    const sameStore = ka.store === kb.store, closeDates = Math.abs(ka.day-kb.day) <= DAYS;
    if (sameName) reasons.push('name');
    if (sameStore) reasons.push('store');
    if (closeDates) reasons.push('date');
    if (strong || (sameName && (sameStore || closeDates))) out.push({ a,b,reasons });
  }
  return out;
}

// One name's words all appear in the other, in order ("Bosch Serie 6 WAU28PH9BY" in the long shop name).
function contains(a: string[], b: string[]): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  let k = 0;
  for (const w of long) if (w === short[k]) k++;
  return k === short.length;
}
