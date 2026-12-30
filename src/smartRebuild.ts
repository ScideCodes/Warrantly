// Smart rebuild of one saved warranty: the phone's AI model reads its receipt and saved fields again, and the
// differences are shown before anything is saved. Pure, tested in Node.
import type { WarrantyInput, Warranty } from './db/repo.ts';
import { reviewDraft } from './importReview.ts';
import { readAnswer } from './smartFill.ts';
import { serialEntries, serialFields } from './serialNumbers.ts';
import { CATEGORIES } from './warranty.ts';

export type RebuildField = 'product' | 'store' | 'date' | 'months' | 'order' | 'serial' | 'price' | 'category' | 'start';
export interface Change { field: RebuildField; before: string; after: string }
export interface Rebuild { changes: Change[]; input: WarrantyInput }

const saved = (w: Warranty) => ({
  product: w.product_name ?? '', store: w.store_name, date: w.purchase_date, months: w.warranty_months,
  orderNumber: w.order_number, serialNumber: serialEntries(w)[0]?.value ?? null, price: w.price, currency: w.currency,
});

export const rebuildPrompt = (w: Warranty, receipt: string): string => `Tidy up the saved record of a purchase, using its receipt.
Reply with only one JSON object with these keys, using null for anything you cannot tell:
"product": a short, readable product name: brand, model and what it is, at most 40 characters. Drop marketing words, colours, specifications and codes that repeat. Use only words from the record or receipt.
"store": the shop's short everyday name, without legal forms such as Kft or GmbH.
"date": the purchase date as YYYY-MM-DD.
"price": the price paid for this product including VAT or tax (gross, bruttó), never the net price, as a number.
"currency": the three-letter code.
"warrantyMonths": the warranty length in months, only if written.
"orderNumber": the order, invoice or receipt number.
"serialNumber": this product's serial number, only if written.
"category": one of ${CATEGORIES.join(', ')}.

RECORD:
${JSON.stringify(saved(w))}

RECEIPT:
${receipt.slice(0, 5000) || '(none)'}`;

// What the answer would change. Like autofill, a value counts only when the receipt or the record backs it.
export function rebuild(w: Warranty, answer: string, receipt: string, today: string): Rebuild {
  // Only what is written counts as evidence: the record's own values, then the receipt.
  const source = `${Object.values(saved(w)).filter((v) => v !== null).join('\n')}\n${receipt}`;
  const found = readAnswer(answer, source, today);
  // A prior saved date is not evidence that the printed date agrees.
  if (receipt) found.purchaseDate = readAnswer(answer, receipt, today).purchaseDate;
  let category: unknown;
  try {
    category = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)).category;
  } catch { /* readAnswer gave nothing either */ }

  const input: WarrantyInput = {
    account_id: w.account_id, product_name: w.product_name ?? '', store_name: w.store_name, purchase_date: w.purchase_date,
    warranty_start_date: w.warranty_start_date, warranty_months: w.warranty_months, order_number: w.order_number,
    serial_number: w.serial_number, serial_numbers: w.serial_numbers, contact_email: w.contact_email,
    contact_phone: w.contact_phone, website_url: w.website_url, notes: w.notes, price: w.price, currency: w.currency,
    category: w.category, coverage: w.coverage,
  };
  const changes: Change[] = [];
  const change = (field: RebuildField, before: unknown, after: unknown, apply: () => void) => {
    const [a, b] = [String(before ?? ''), String(after ?? '')];
    if (!b || a === b) return;
    changes.push({ field, before: a, after: b });
    apply();
  };
  change('product', w.product_name, found.productName, () => { input.product_name = found.productName!; });
  change('store', w.store_name, found.storeName, () => { input.store_name = found.storeName!; });
  // A start date that was just the purchase date moves with it; one set apart (delivery) stays.
  change('date', w.purchase_date, receipt && (w.warranty_start_date === w.purchase_date || (found.purchaseDate ?? '') <= w.warranty_start_date) ? found.purchaseDate : null, () => {
    input.purchase_date = found.purchaseDate!;
    if (w.warranty_start_date === w.purchase_date) input.warranty_start_date = found.purchaseDate!;
  });
  change('months', w.warranty_months, found.warrantyMonths, () => { input.warranty_months = found.warrantyMonths!; });
  change('order', w.order_number, found.orderNumber, () => { input.order_number = found.orderNumber!; });
  // Only the first serial is replaced; labels and further units stay.
  const serials = serialEntries(w);
  const serial = found.serialNumber;
  if (serial && !serials.some((s) => s.value.toUpperCase() === serial.toUpperCase())) {
    change('serial', serials[0]?.value, serial, () => {
      const next = [{ label: serials[0]?.label ?? '', value: serial }, ...serials.slice(1)];
      Object.assign(input, serialFields({ serial_numbers: JSON.stringify(next) }));
    });
  }
  const money = (price: number | null | undefined, currency: string | null | undefined) => (price == null ? '' : `${price} ${currency ?? ''}`.trim());
  if (found.price != null) {
    change('price', money(w.price, w.currency), money(found.price, found.currency), () => { input.price = found.price; input.currency = found.currency; });
  }
  if (typeof category === 'string' && (CATEGORIES as readonly string[]).includes(category)) {
    change('category', w.category, category, () => { input.category = category as string; });
  }
  return { changes, input };
}

// On-device comparison for older scans. Ambiguous baskets must be reviewed part by part.
// A saved serial may be one of several units. Only offer to fill a missing one.
export function compareReceipt(w: Warranty, text: string, today: string): Rebuild {
  const draft = reviewDraft(text, today);
  const candidate = draft.products.length === 1 ? draft.products[0] :
    draft.products.find(p => p.name.trim().toLowerCase() === w.product_name?.trim().toLowerCase());
  const changes: Change[] = [];
  const input: WarrantyInput = { ...w, product_name: w.product_name ?? '' };
  if (draft.date && draft.date !== w.purchase_date && (w.warranty_start_date === w.purchase_date || draft.date <= w.warranty_start_date)) {
    changes.push({ field: 'date', before: w.purchase_date, after: draft.date });
    input.purchase_date = draft.date;
    if (w.warranty_start_date === w.purchase_date) input.warranty_start_date = draft.date;
  }
  if (candidate?.start && candidate.start !== w.warranty_start_date && candidate.start >= input.purchase_date && candidate.start >= w.purchase_date) {
    changes.push({ field: 'start', before: w.warranty_start_date, after: candidate.start });
    input.warranty_start_date = candidate.start;
  }
  if (candidate?.months && Number(candidate.months) !== w.warranty_months && Number(candidate.months) >= 1 && Number(candidate.months) <= 120) {
    changes.push({ field: 'months', before: String(w.warranty_months), after: candidate.months });
    input.warranty_months = Number(candidate.months);
  }
  if (candidate?.price && candidate.currency && (Number(candidate.price) !== w.price || candidate.currency !== w.currency)) {
    changes.push({ field: 'price', before: w.price == null ? '' : `${w.price} ${w.currency ?? ''}`, after: `${candidate.price} ${candidate.currency}` });
    input.price = Number(candidate.price);
    input.currency = candidate.currency;
  }
  if (!serialEntries(w).length && candidate?.serials?.length === 1) {
    changes.push({ field: 'serial', before: '', after: candidate.serials[0].value });
    Object.assign(input, serialFields({ serial_numbers: JSON.stringify(candidate.serials) }));
  }
  return { input, changes };
}

// Apply only checked differences to the current ticket. The date pair and money pair stay coherent.
export function selectedChanges(w: Warranty, result: Rebuild, fields: ReadonlySet<RebuildField>): WarrantyInput {
  const next: WarrantyInput = { ...w, product_name: w.product_name ?? '' };
  const input = result.input;
  for (const { field } of result.changes) {
    if (!fields.has(field)) continue;
    switch (field) {
      case 'date':
        next.purchase_date = input.purchase_date;
        if (w.warranty_start_date === w.purchase_date) next.warranty_start_date = input.purchase_date;
        break;
      case 'start': next.warranty_start_date = input.warranty_start_date; break;
      case 'months': next.warranty_months = input.warranty_months; break;
      case 'price': next.price = input.price; next.currency = input.currency; break;
      case 'serial': next.serial_number = input.serial_number; next.serial_numbers = input.serial_numbers; break;
      case 'category': next.category = input.category; break;
      case 'product': next.product_name = input.product_name; break;
      case 'store': next.store_name = input.store_name; break;
      case 'order': next.order_number = input.order_number; break;
    }
  }
  return next;
}
