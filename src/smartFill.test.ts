import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeScan, readAnswer, smartRead } from './smartFill.ts';
import { reviewDraft } from './importReview.ts';

const text = 'MEDIA MARKT SATURN Kft.\nSzatyor  99 Ft\nSAMSUNG UE55CU7172 TV  149 990 Ft\nÖSSZESEN:  150 089 Ft\nJótállás 2 év\n2026.11.20 14:32';
const answer = JSON.stringify({ product: 'Samsung UE55CU7172 TV', store: 'Media Markt', date: '2026-11-20', price: 149990, currency: 'HUF', warrantyMonths: 24, orderNumber: null, serialNumber: null });

test('a fenced answer is read, and its values replace the rules', () => {
  const smart = readAnswer('```json\n' + answer + '\n```', text, '2026-12-11');
  assert.deepEqual(smart, { productName: 'Samsung UE55CU7172 TV', storeName: 'Media Markt', purchaseDate: '2026-11-20', warrantyMonths: 24, price: 149990, currency: 'HUF' });
  assert.equal(mergeScan(text, '2026-12-11', smart).price, 149990);
});

test('invented values are dropped', () => {
  const made = JSON.stringify({ product: 'Sony Bravia', store: 'Euronics', date: '2031-01-01', price: 5000, currency: 'HUF', warrantyMonths: 999, serialNumber: 'SN123456' });
  assert.deepEqual(readAnswer(made, text, '2026-12-11'), {});
  assert.deepEqual(readAnswer(JSON.stringify({ warrantyMonths: 24 }), 'TV 149 990 Ft', '2026-12-11'), {}); // no warranty written
  assert.deepEqual(readAnswer('I cannot read this.', text, '2026-12-11'), {});
});

test('no model, a failure or a slow answer leaves the rules alone', async () => {
  assert.deepEqual(await smartRead(text, '2026-12-11', async () => null), {});
  assert.deepEqual(await smartRead(text, '2026-12-11', async () => { throw new Error('quota'); }), {});
  assert.deepEqual(await smartRead(text, '2026-12-11', () => new Promise(() => {}), 10), {});
});

test('the review screen takes the model product and price for a one-product receipt', async () => {
  const draft = reviewDraft(text, '2026-12-11', {}, await smartRead(text, '2026-12-11', async () => answer));
  assert.deepEqual(draft.products.map(p => [p.name, p.months, p.price, p.currency]), [['Samsung UE55CU7172 TV', '24', '149990', 'HUF']]);
  assert.equal(draft.store, 'Media Markt');
});

test('a net price becomes the price with tax', () => {
  const invoice = 'Samsung TV  118 102 Ft  27%  31 888 Ft  149 990 Ft';
  assert.equal(readAnswer('{"price":118102,"currency":"HUF"}', invoice, '2026-12-11').price, 149990);
  assert.equal(readAnswer('{"price":149990,"currency":"HUF"}', invoice, '2026-12-11').price, 149990);
  assert.equal(readAnswer('{"price":100,"currency":"CHF"}', 'Kettle CHF 100.00 MWST 8,1% 8.10 108.10', '2026-12-11').price, 108.1);
  assert.equal(readAnswer('{"price":100,"currency":"EUR"}', 'Lamp EUR 100.00, 20% off next time', '2026-12-11').price, 100);
});
