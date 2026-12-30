// Reading a receipt with the phone's own AI model (Gemini Nano): the question, and what of its answer is
// believed. A model can invent things, so a value is kept only when the receipt's text backs it. Pure, tested in Node.
import { currencyData } from './currencyData.ts';
import { amounts, findDate, findScanWarrantyMonths, parseScanText, withTax, type ScanResult } from './parser/scan.ts';
import { isValidYmd } from './warranty.ts';

// shortcut: the model's window is about 4000 tokens, so only the start of a long document is read.
// The purchase facts are on the first page.
const MAX_CHARS = 6000;

export const receiptPrompt = (text: string): string => `Below is the text of a receipt, invoice or warranty card, read by OCR. It may be in Hungarian or English.
Reply with only one JSON object with these keys, using null for anything the text does not state:
"product": the main product bought, the one that would have a warranty. Not a bag, fee, delivery, cable add-on or total.
"store": the shop or company that sold it, never the buyer or the courier.
"date": the purchase date as YYYY-MM-DD.
"price": the price paid for that product including VAT or tax (gross, bruttó), never the net price, as a number.
"currency": the three-letter code, e.g. HUF or EUR.
"warrantyMonths": the warranty length in months, only if written.
"orderNumber": the order, invoice or receipt number.
"serialNumber": the product's serial number, only if written.

TEXT:
${text.slice(0, MAX_CHARS)}`;

// Letters and digits only, without accents or case, so spacing and OCR accents do not matter.
const bare = (s: string) => s.normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

// The fields of the answer that hold up. An unreadable answer gives none.
export function readAnswer(answer: string, text: string, today: string): Partial<ScanResult> {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1));
  } catch {
    return {};
  }
  if (!raw || typeof raw !== 'object') return {};
  const source = bare(text);
  const written = (v: unknown, max: number): string | undefined => {
    const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
    // Every word of it must be on the receipt: the model may reorder or tidy, but not add.
    return s.length >= 2 && s.length <= max && s.split(' ').every((word) => source.includes(bare(word))) ? s : undefined;
  };
  const out: Partial<ScanResult> = {};
  const product = written(raw.product, 120);
  const store = written(raw.store, 60);
  const order = written(raw.orderNumber, 40);
  const serial = written(raw.serialNumber, 40);
  if (product) out.productName = product;
  if (store) out.storeName = store;
  if (order) out.orderNumber = order;
  if (serial && serial !== order) {
    out.serialNumber = serial;
    out.serialNumbers = [serial];
  }
  if (typeof raw.date === 'string' && isValidYmd(raw.date) && raw.date <= today && findDate(text, today) === raw.date) out.purchaseDate = raw.date;
  const months = Number(raw.warrantyMonths);
  if (Number.isInteger(months) && months >= 1 && months <= 120 && findScanWarrantyMonths(text) === months) out.warrantyMonths = months;
  const price = typeof raw.price === 'number' ? raw.price : 0;
  const currency = typeof raw.currency === 'string' ? raw.currency.toUpperCase() : '';
  if (price > 0 && Object.hasOwn(currencyData, currency) && text.split('\n').some(line => amounts(line).some(a => a.currency === currency && a.price === price))) {
    out.price = withTax(price, currency, text);
    out.currency = currency;
  }
  return out;
}

// The rules' reading, corrected by the model's where it has one. `ask` returns null on a phone without the
// model; a failure or a slow answer leaves the rules' reading.
export async function smartRead(text: string, today: string, ask: (prompt: string) => Promise<string | null>, timeoutMs = 20000): Promise<Partial<ScanResult>> {
  if (!text.trim()) return {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const answer = await Promise.race([
      ask(receiptPrompt(text)),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); }),
    ]);
    return answer ? readAnswer(answer, text, today) : {};
  } catch (e) {
    console.warn('smart fill', e);
    return {};
  } finally {
    clearTimeout(timer);
  }
}

export const mergeScan = (text: string, today: string, smart: Partial<ScanResult>): ScanResult => ({ ...parseScanText(text, today), ...smart });
