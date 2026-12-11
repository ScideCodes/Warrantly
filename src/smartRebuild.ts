// Smart rebuild of one saved warranty: the phone's AI model reads its receipt and saved fields again, and the
// differences are shown before anything is saved. Pure, tested in Node.
import type { WarrantyInput, Warranty } from './db/repo.ts';
import { readAnswer } from './smartFill.ts';
import { serialEntries, serialFields } from './serialNumbers.ts';
import { CATEGORIES } from './warranty.ts';

export type RebuildField = 'product' | 'store' | 'date' | 'months' | 'order' | 'serial' | 'price' | 'category';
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
  change('date', w.purchase_date, receipt ? found.purchaseDate : null, () => {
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
