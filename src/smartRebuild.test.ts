import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addManual, getWarranty, migrate, updateWarranty } from './db/repo.ts';
import { nodeDb } from './db/testDb.ts';
import { rebuild } from './smartRebuild.ts';

const receipt = 'MEDIA MARKT SATURN Kft.\nSAMSUNG UE55CU7172 55" 4K UHD SMART LED TV  149 990 Ft\nGyári szám: 0ABC3XYZ900123\n2026.11.20';

async function saved() {
  const db = nodeDb(); await migrate(db);
  const id = await addManual(db, { account_id: null, product_name: 'SAMSUNG UE55CU7172 55" 4K UHD SMART LED TV', store_name: 'MEDIA MARKT SATURN Kft.',
    purchase_date: '2026-11-20', warranty_start_date: '2026-11-20', warranty_months: 24, order_number: null, serial_number: null,
    contact_email: null, contact_phone: null, website_url: null, notes: 'keep me' });
  return { db, id, w: (await getWarranty(db, id))! };
}

test('rebuild shortens names, fills what the receipt states, and saves only on request', async () => {
  const { db, id, w } = await saved();
  const answer = JSON.stringify({ product: 'Samsung UE55CU7172 TV', store: 'Media Markt', date: '2026-11-20', price: 149990, currency: 'HUF', serialNumber: '0ABC3XYZ900123', category: 'electronics' });
  const { changes, input } = rebuild(w, answer, receipt, '2026-12-11');
  assert.deepEqual(changes.map((c) => c.field), ['product', 'store', 'serial', 'price', 'category']);
  assert.equal((await getWarranty(db, id))!.product_name, w.product_name); // nothing written yet
  await updateWarranty(db, id, input);
  const after = (await getWarranty(db, id))!;
  assert.deepEqual([after.product_name, after.store_name, after.serial_number, after.price, after.category, after.notes],
    ['Samsung UE55CU7172 TV', 'Media Markt', '0ABC3XYZ900123', 149990, 'electronics', 'keep me']);
});

test('rebuild ignores invented values and an unreadable answer', async () => {
  const { w } = await saved();
  const made = JSON.stringify({ product: 'Sony Bravia', serialNumber: 'FAKE999', price: 12, currency: 'HUF', category: 'spaceships' });
  assert.deepEqual(rebuild(w, made, receipt, '2026-12-11').changes, []);
  assert.deepEqual(rebuild(w, 'sorry', receipt, '2026-12-11').changes, []);
});
