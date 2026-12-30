// Warrantly • Node 24 • npm run test:recovery
// Synthetic records and platform adapters. Use WARRANTLY_BENCH=1 for the optional timing sample.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { registerHooks } from 'node:module';

const src = (file) => pathToFileURL(resolve('src', file)).href;
const load = (file) => import(src(file));
const { nodeDb } = await load('db/testDb.ts');
const repo = await load('db/repo.ts');
const dbTools = await load('db/features.ts');
const { saveReviewedImport } = await load('db/importReview.ts');
const { parseScanText, findPrice } = await load('parser/scan.ts');
const { reviewDraft, reviewValid } = await load('importReview.ts');
const { readAnswer } = await load('smartFill.ts');
const { stickerLink, stickerId, resolveSticker } = await load('sticker.ts');
const { productIcon, todayYmd, reminderPlan } = await load('warranty.ts');
const { driveClient } = await load('backup/drive.ts');
const { syncAccount } = await load('db/sync.ts');
const { parseEmail } = await load('parser/parse.ts');
const fixture = JSON.parse(readFileSync(resolve('src/parser/fixtures/emails.json'), 'utf8'))
  .find(x => x.message.id === 'synthetic-en-warranty').message;

const row = { product_name:'Kettle', store_name:'Shop', purchase_date:'2026-01-10',
  warranty_start_date:'2026-01-10', warranty_months:24, account_id:null, order_number:null,
  serial_number:null, contact_email:null, contact_phone:null, website_url:null, notes:null };
async function fresh(t) {
  const db = nodeDb();
  t.after(() => db.raw.close());
  await repo.migrate(db);
  return db;
}

// Service and platform adapters, user preferences and translation are isolated. The SQL, backup
// orchestration, file naming, serialisation, reminder planning and undo queue come from src/.
// The crypto adapter runs ordinary AES-GCM on synthetic data, like the repository's Node tests.
const adapters = {
  'expo-sqlite': 'export const openDatabaseAsync = async () => globalThis.warrantlyTest.db;',
  'expo-file-system': `
    const entries = new Map();
    const path = (parent, name) => parent ? parent.uri + '/' + name : name;
    class Entry {
      constructor(parent,name) {
        this.uri = path(parent, name);
        this.name = name;
        this.parent = parent?.uri;
      }
      get exists() {return entries.has(this.uri);}
      create() {entries.set(this.uri,this);}
      delete() {entries.delete(this.uri);}
    }
    export class Directory extends Entry {
      list() {return [...entries.values()].filter(x => x.parent === this.uri);}
      delete() {this.list().forEach(x => x.delete()); super.delete();}
    }
    export class File extends Entry {}
    export const Paths = {cache:new Directory(null,'cache'),document:new Directory(null,'document')};
    for (const root of Object.values(Paths)) root.create();`,
  'expo-sqlite/kv-store': `export default {
    getItemSync: k => globalThis.warrantlyTest.settings.get(k) ?? null,
    setItemSync: (k,v) => globalThis.warrantlyTest.settings.set(k,v),
    removeItemSync: k => globalThis.warrantlyTest.settings.delete(k)
  };`,
  'expo-calendar': `
    export const EntityTypes = {EVENT:'event'};
    export const getCalendarPermissions = async () => ({status:globalThis.warrantlyTest.denied ? 'denied':'granted'});
    export const getCalendars = async () => globalThis.warrantlyTest.calendars;`,
  'expo-crypto': `
    import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
    export const AESEncryptionKey = {import: async key => key};
    export const AESSealedData = {fromParts: (iv, data) => ({iv, data: Buffer.from(data)})};
    export const getRandomBytes = randomBytes;
    export async function aesEncryptAsync(plain, key) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      const data = Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
      return {iv: async () => iv, ciphertext: async () => data};
    }
    export async function aesDecryptAsync({iv,data}, key) {
      const d = createDecipheriv('aes-256-gcm', key, iv);
      d.setAuthTag(data.subarray(-16));
      return Buffer.concat([d.update(data.subarray(0,-16)), d.final()]);
    }`,
  'expo-secure-store': `
    export const deleteItemAsync = async key => globalThis.warrantlyTest.secure.delete(key);
    export const getItem = key => globalThis.warrantlyTest.secure.get(key) ?? null;
    export const setItem = (key, value) => globalThis.warrantlyTest.secure.set(key,value);`,
  '@/google': `
    export const ensureDriveAccess = async () => true;
    export const getAccessToken = async () => 'test';
    export const revokeGoogleAccess = async () => 'revoked';`,
  '@/db/client': 'export const getDb = async () => globalThis.warrantlyTest.db;',
  '@/documents': `
    export const documentExists = path => globalThis.warrantlyTest.disk.has(path);
    export const readDocument = async path => globalThis.warrantlyTest.disk.get(path);
    export const writeDocument = async (path, data) => globalThis.warrantlyTest.disk.set(path,data);
    export const deleteDocuments = paths => paths.forEach(p => globalThis.warrantlyTest.disk.delete(p));`,
  '@/settings': `
    export const applySnapshot = () => {};
    export const getSetting = key => globalThis.warrantlyTest.settings.get(key) ?? null;
    export const setSetting = (key,val) => globalThis.warrantlyTest.settings.set(key,val);
    export const settingsSnapshot = () => ({});
    export const getReminderGroups = () => ['90','60','30','weekly','0'];
    export const getReminderTime = () => 30;
    export const getRemindersEnabled = () => globalThis.warrantlyTest.alerts;
    export const getReturnRemindersEnabled = () => true;`,
  '@/i18n': 'export default {t: key => key};',
  '@/lock/store': 'export const isLockEnabled = () => false;',
  '@/calendarSync': 'export const syncCalendar = async items => {globalThis.warrantlyTest.calendar = items;};',
  'expo-router': 'export const router = {}, usePathname = () => "/";',
  'react-native': 'export const Platform = {OS:"android"};',
  'expo-notifications': `
    export const AndroidImportance = {}, AndroidNotificationVisibility = {}, SchedulableTriggerInputTypes = {};
    export const setNotificationHandler = () => {}, setNotificationChannelAsync = async () => {};
    export const getPermissionsAsync = async () => ({granted: !globalThis.warrantlyTest.denied});
    export const requestPermissionsAsync = getPermissionsAsync;
    export const dismissAllNotificationsAsync = async () => {};
    export const scheduleNotificationAsync = async job => globalThis.warrantlyTest.jobs.push(job);
    export const cancelAllScheduledNotificationsAsync = async () => {globalThis.warrantlyTest.jobs = [];};`,
  './drive.ts': `
    export const BACKUP_PREFIX = 'warrantly-backup-';
    export const driveClient = () => ({
      list: async () => globalThis.warrantlyTest.cloud.map(({id,name,createdTime}) => ({id,name,createdTime})),
      remove: async id => {const t = globalThis.warrantlyTest; t.cloud = t.cloud.filter(f => f.id !== id);},
      upload: async (name,data) => {
        const {cloud} = globalThis.warrantlyTest;
        const id = 'file-' + cloud.length;
        cloud.push({id,name,data});
        return id;
      },
      download: async id => globalThis.warrantlyTest.cloud.find(f => f.id === id).data
    });
    export const uploadAndPrune = (d,name,data) => d.upload(name,data);`
};
const hooks = registerHooks({
  resolve(spec, ctx, next) {
    if (Object.hasOwn(adapters,spec)) {
      return {shortCircuit:true, url:'data:text/javascript,' + encodeURIComponent(adapters[spec])};
    }
    if (spec.startsWith('@/')) return {shortCircuit:true, url:src(spec.slice(2) + (spec.endsWith('.ts') ? '' : '.ts'))};
    return next(spec,ctx);
  }
});
const undo = await load('undo.ts');
const backup = await load('backup/index.ts');
const reminders = await load('reminders.ts');
const calendar = await load('calendarSync.ts');
const realSettings = await load('settings.ts');
const realDbClient = await load('db/client.ts');
const tmpFiles = await load('temporaryFiles.ts');
const platformDisk = await import('expo-file-system');
hooks.deregister();
function world(t,db) {
  const s = {db, secure:new Map(), disk:new Map(), cloud:[], settings:new Map([['backup_account','test@example.org']]), alerts:true, jobs:[], calendar:[]};
  globalThis.warrantlyTest = s;
  t.after(() => { delete globalThis.warrantlyTest; });
  return s;
}

test('D1  Removing two documents quickly still allows the second deletion to be undone', async t => {
  const db = await fresh(t);
  const state = world(t,db);
  const id = await repo.addManual(db,row);
  const actions = [];
  for (const name of ['a.pdf','b.pdf']) {
    state.disk.set(name,Buffer.from('test receipt'));
    const doc = await repo.addAttachment(db,id,name,name);
    const deletion = await dbTools.softDeleteAttachment(db,doc);
    // Matches removeDocument in src/app/warranty/[id].tsx. Record the promise so the
    // test waits for the previous commit before tapping Undo on the new action.
    undo.showUndo({message:name, undo:() => dbTools.undoDeleteAttachment(db,doc,deletion.token),
      commit:() => {
        const commit = undo.commitDeletion(deletion);
        actions.push(commit);
        return commit;
      }});
  }
  await Promise.all(actions);
  await undo.runUndo();
  assert.deepEqual({rows:(await repo.listAttachments(db,id)).map(d => d.filename),disk:[...state.disk.keys()]},
    {rows:['b.pdf'],disk:['b.pdf']});
});

async function savedBackup(t, copies = 1) {
  const db = await fresh(t);
  const s = world(t,db);
  await backup.setBackupPassword('Synthetic local test only');
  s.disk.set('proof.pdf',Buffer.from('sample receipt'));
  for (let i=0;i<copies;i++) {
    const id = await repo.addManual(db,{...row,product_name:'Product ' + i});
    await repo.addAttachment(db,id,'proof.pdf','proof.pdf','receipt');
  }
  await backup.runBackup(db,true);
  s.disk.clear();
  const manifest = s.cloud.find(x => x.name.startsWith('warrantly-backup-'));
  assert.ok(manifest);
  return {s,manifest,other:await fresh(t)};
}
test('B0  Control: a complete backup restores the proof and reports zero missing',async t => {
  const {s,manifest,other} = await savedBackup(t);
  assert.equal(await backup.restoreBackup(other,manifest.id,null),0);
  assert.equal(Buffer.from(s.disk.get('proof.pdf')).toString(),'sample receipt');
});
test('B1  A receipt absent from the Drive listing is reported during restore', async t => {
  const {s,manifest,other} = await savedBackup(t);
  s.cloud = [manifest];
  const missing = await backup.restoreBackup(other,manifest.id,null);
  assert.equal(s.disk.has('proof.pdf'),false);
  assert.equal(missing,1);
});
test('B2  One receipt shared by two tickets is uploaded once', async t => {
  const {s,manifest} = await savedBackup(t,2);
  assert.equal(s.cloud.filter(f => f.id !== manifest.id).length,1);
});
test('B3  A Drive listing continues when the API returns another page token',async () => {
  const drive = driveClient(async () => 'test',async url => {
    const params = new URL(url).searchParams;
    if (params.get('q')?.includes('mimeType')) return Response.json({files:[{id:'folder'}]});
    if (params.get('pageToken') === 'more') return Response.json({files:[{id:'second',name:'b'}]});
    return Response.json({files:[{id:'first',name:'a'}],nextPageToken:'more'});
  });
  assert.deepEqual((await drive.list()).map(f => f.name),['a','b']);
});

test('B4  A missing local receipt with no copy on Drive blocks a complete backup',async t => {
  const db = await fresh(t);
  const s = world(t,db);
  const id = await repo.addManual(db,row);
  await repo.addAttachment(db,id,'lost.pdf','lost.pdf','receipt');
  await backup.setBackupPassword('Synthetic local test only');
  let error;
  try { await backup.runBackup(db,true); } catch (e) { error = e; }
  assert.deepEqual({published:s.cloud.some(f => f.name.startsWith('warrantly-backup-')),
    marked:!!s.settings.get('last_backup_at')}, {published:false, marked:false});
  assert.ok(error,'Expected a visible missing-file error');
});

const today = '2026-12-30';
const receipt = ['MediaMarkt','Vásárlás dátuma: 2026.01.10.','Garancia kezdete: 2026.01.17.',
  'Samsung monitor  199 990 Ft','Garancia: 24 hónap','Gyári szám: ABC123456'].join('\n');
test('S0  Control: ordinary whole-forint amounts and labelled receipt fields parse correctly',() => {
  const r = parseScanText(receipt,today);
  assert.deepEqual([r.price,r.serialNumber,r.warrantyStartDate],[199990,'ABC123456','2026-01-17']);
});
test('S1  HUF printed with decimal zeros retains the correct magnitude',() => {
  assert.deepEqual(findPrice('Fizetendő: 19 990,00 Ft'),{price:19990,currency:'HUF'});
});
test('S2  A single-item review preserves the explicit start, expiry and labelled serial',async t => {
  const db = await fresh(t);
  await dbTools.addInbox(db,{text:receipt,source_key:'scan:1',local_path:'proof.pdf',filename:'proof.pdf'});
  const draft = reviewDraft(receipt,today);
  assert.ok(reviewValid(draft));
  const [id] = await saveReviewedImport(db,1,draft);
  const w = await repo.getWarranty(db,id);
  assert.deepEqual([w.warranty_start_date,w.end_date,w.serial_number],['2026-01-17','2028-01-17','ABC123456']);
});
test('S3  A two-product basket total is not the price of the first product',() => {
  const value = reviewDraft('Alza.hu\nSamsung monitor  199 990 Ft\nLogitech egér  10 000 Ft\nFizetendő: 209 990 Ft',today);
  assert.notEqual(value.products[0].price,'209990');
});
test('S4  An unsupported model date, duration, amount and currency cannot override the receipt',() => {
  const text = 'Purchase date: 2026-01-10\nWarranty: 12 months\nTotal: EUR 89.00';
  const answer = {date:'2026-10-25',price:89.99,currency:'USD',warrantyMonths:60};
  assert.deepEqual(readAnswer(JSON.stringify(answer),text,today),{});
});

test('I1  Importing two units of the same model with different serials keeps both',async t => {
  const from = await fresh(t), to = await fresh(t);
  const a = await repo.addManual(from,{...row,serial_number:'SN1111'});
  const b = await repo.addManual(from,{...row,serial_number:'SN2222'});
  const items = await repo.sharedWarranties(from,[a,b]);
  await repo.importShared(to,items,async () => null);
  assert.deepEqual((await repo.listWarranties(to,'complete')).map(w => w.serial_number).sort(),['SN1111','SN2222']);
});
test('I2  A sticker for a deleted item must never open an unrelated new item',async t => {
  const db = await fresh(t);
  const id = await repo.addManual(db,row);
  const label = stickerLink((await repo.getWarranty(db,id)).public_id);
  assert.equal(await resolveSticker(db,stickerId(label)),id);
  await repo.deleteWarranty(db,id);
  await repo.addManual(db,{...row,product_name:'Laptop'});
  const hit = await resolveSticker(db,stickerId(label));
  assert.equal(hit === null ? null : (await repo.getWarranty(db,hit))?.product_name ?? null,null);
});
test('I3  A merge retains the link between the original and its replacement',async t => {
  const db = await fresh(t);
  const a = await repo.addManual(db,row), b = await repo.addManual(db,row);
  const replacement = await repo.addManualWithDocument(db,{...row,serial_number:'NEW123'},null,b);
  await dbTools.mergeWarranties(db,a,b);
  assert.equal((await repo.getWarranty(db,replacement)).replacement_of,a);
});
test('I4  Product icons distinguish headphones, a TV and a Hungarian watch label',() => {
  assert.deepEqual(['Headphones','Samsung TV','óra'].map(x => productIcon(x,null)),['headphones','television','watch-variant']);
});

test('R1  Disabling expiry notifications preserves a separately enabled calendar return deadline',async t => {
  const db = await fresh(t);
  const s = world(t,db);
  s.alerts = false;
  const now = new Date(), start = todayYmd(now);
  const deadline = todayYmd(new Date(now.getFullYear(),now.getMonth(),now.getDate()+14));
  const id = await repo.addManual(db,{...row, purchase_date:start, warranty_start_date:start});
  await db.runAsync('UPDATE warranties SET return_by = ? WHERE id = ?',[deadline,id]);
  await reminders.rescheduleReminders(db);
  assert.equal(s.calendar[0].return_by,deadline);
});
test('R2  A custom note survives a same-day automatic reminder', async t => {
  const db = await fresh(t);
  const s = world(t,db);
  const start = new Date().getFullYear() + '-01-01';
  const id = await repo.addManual(db,{...row,purchase_date:start,warranty_start_date:start,warranty_months:24});
  const w = await repo.getWarranty(db,id);
  await dbTools.addCustomReminder(db,id,w.end_date,'Call the shop about repair 42');
  await reminders.rescheduleReminders(db);
  assert.ok(s.jobs.some(j => j.content.body.includes('repair 42')), 'The scheduled reminder lost the custom note');
});

// Proposed behavior for a rolling schedule when users do not reopen the app.
// If a future planner groups reminders by date, check the tickets covered by each digest.
test('R3  Ten simultaneous expiries retain their final alerts within 60 slots', () => {
  const tickets = Array.from({length:10},(_,i) => ({id:i+1,end_date:'2027-06-30'}));
  const jobs = reminderPlan(tickets,today);
  assert.ok(jobs.length <= 60);
  assert.equal(new Set(jobs.filter(j => j.kind === 'expiry' && j.daysLeft === 0)
    .map(j => j.warrantyId)).size, tickets.length);
});

// Owner build only. A fake provider exercises local sync without calling Gmail.
test('G1  A failed PDF download retries when the same message is synced again',async t => {
  const db = await fresh(t);
  let attempts = 0;
  const provider = {
    listMessageIds:async () => [fixture.id],
    getMessage:async () => ({...fixture,attachments:[{id:'doc',filename:'receipt.pdf',mimeType:'application/pdf'}]}),
    getAttachment:async () => { if (++attempts === 1) throw Error('Temporary interruption'); return Buffer.from('sample'); }
  };
  const sync = () => syncAccount(db,provider,'user@example.com',undefined,new Date(),{save:async () => 'proof.pdf'});
  await sync().catch(e => assert.match(e.message,/Temporary interruption/));
  await sync();
  assert.equal((await repo.listAttachments(db,1)).length,1);
});
test('G2  Two different orders of the same item one week apart remain separate',async t => {
  const db = await fresh(t);
  const a = await repo.upsertAccount(db,'user@example.com');
  const first = parseEmail(fixture,{});
  await repo.saveResult(db,a.id,first);
  await repo.saveResult(db,a.id,{...first, messageId:'new-order',orderNumber:'55502',
    purchaseDate:'2026-03-09',suggestedStartDate:'2026-03-09',receivedAt:'2026-03-09T12:00:00Z'});
  assert.equal((await repo.listWarranties(db,'complete')).length,2);
});

// Optional measurement; no timing threshold. 50 rows warm the same implementation.
if (process.env.WARRANTLY_BENCH === '1') {
  test('Benchmark duplicate detection on distinct products', async () => {
    const {duplicatePairs} = await load('duplicates.ts');
    for (const n of [50,100,250,500,1000]) {
      const rows = Array.from({length:n},(_,i) => ({
        id:i+1, product_name:'Monitor SC'+i,store_name:'Store '+i%9,
        purchase_date:'2026-01-'+String(1+i%28).padStart(2,'0'),serial_number:'SN'+(i+2000),
        order_number:'ORDER'+(i+4000),coverage:null,bundle_id:null,status:'complete',
      }));
      const times = [];
      for (let i=0;i<5;i++) {
        const start = performance.now();
        const pairs = duplicatePairs(rows,new Set());
        times.push(Math.round(performance.now()-start));
        assert.equal(pairs.length,0);
      }
      console.log(n, 'tickets  |  ms', times, '  |  median', times.slice().sort((a,b)=>a-b)[2]);
    }
  });
}

test('v16 upgrade keeps tickets, bundle keys and existing attachments across reopen',async t => {
  const db = nodeDb();
  t.after(() => db.raw.close());
  for (const sql of repo.MIGRATIONS_FOR_TEST.slice(0,16)) db.raw.exec(sql);
  db.raw.exec('PRAGMA user_version=16');
  const first = await repo.addManual(db,row);
  const second = await repo.addManual(db,row);
  await repo.addAttachment(db,first,'invoice.pdf','original.pdf');
  await dbTools.bundleTogether(db,[first,second]);
  await repo.migrate(db);
  const [a,b] = await repo.listWarranties(db,'complete');
  assert.match(a.public_id,/^[a-f0-9]{32}$/);
  assert.notEqual(a.public_id,b.public_id);
  const bundle = db.raw.prepare('SELECT public_id FROM bundles').get();
  const code = stickerId(stickerLink('set-' + bundle.public_id));
  assert.equal(await resolveSticker(db,code),first);
  await repo.migrate(db);
  assert.equal((await repo.getWarranty(db,a.id)).public_id,a.public_id);
  assert.equal((await repo.listAttachments(db,first))[0].local_path,'original.pdf');
  assert.equal(await resolveSticker(db,String(first)),null);
});

test('Two deletes at the same instant, undo and restart preserve shared proof until the last reference',async t => {
  const db = await fresh(t);
  const a = await repo.addManualWithDocument(db,row,'same.pdf');
  const b = await repo.addManualWithDocument(db,row,'same.pdf');
  const op = await dbTools.softDeleteWarranties(db,[a],today);
  const next = await dbTools.softDeleteWarranties(db,[b],today);
  assert.notEqual(op.token,next.token);
  assert.deepEqual(await dbTools.purgeDeleted(db,op),[]);
  await dbTools.undoDeleteWarranties(db,[b],next.token);
  assert.deepEqual(await dbTools.purgeDeleted(db,'2031-01-10'),[]);
  assert.equal((await repo.listAttachments(db,b)).length,1);
  await dbTools.softDeleteWarranties(db,[b],today);
  assert.deepEqual(await dbTools.purgeDeleted(db,next),[]);
  assert.deepEqual(await dbTools.purgeDeleted(db,'2031-01-10'),['same.pdf']);
});

test('A repeated share survives local renaming and stores a common proof once',async t => {
  const from = await fresh(t), to = await fresh(t);
  const ids = await Promise.all(['UNIT1','UNIT2'].map(serial_number => repo.addManual(from,{...row,serial_number})));
  const items = await repo.sharedWarranties(from,ids);
  for (const item of items) item.documents = [{filename:'receipt.pdf',data:'same bytes'}];
  let files = 0;
  const receive = () => repo.importShared(to,items,async () => 'copy-' + (++files) + '.pdf');
  assert.equal(await receive(),2);
  await repo.updateWarranty(to,1,{...row,product_name:'Kitchen appliance',serial_number:'UNIT1'});
  assert.equal(await receive(),0);
  assert.equal(files,1);
  assert.equal((await repo.listWarranties(to,'complete')).length,2);
  assert.equal((await repo.listAttachments(to,2))[0].local_path,'copy-1.pdf');
});

test('A reviewed invoice keeps separate coverage, label and replacement choice for PC parts',async t => {
  const db = await fresh(t);
  const first = await repo.addManual(db,{...row,product_name:'Old SSD'});
  await dbTools.addInbox(db,{text:'Shop',source_key:'build',local_path:'parts.pdf',filename:'parts.pdf'});
  await db.runAsync('UPDATE inbox SET replacement_key = (SELECT public_id FROM warranties WHERE id=?)',[first]);
  const draft = {date:row.purchase_date,store:'Shop',order:'123',label:'warranty_card',products:
    ['GPU','SSD','Mainboard'].map((name,i) => ({name,original:name,months:String((i+1)*12),selected:true,
      start:'2026-01-17',serials:[{label:'',value:'UNIT000'+i}]}))};
  await assert.rejects(saveReviewedImport(db,1,draft));
  assert.equal((await repo.listWarranties(db,'complete')).length,1);
  const ids = await saveReviewedImport(db,1,{...draft,replacementIndex:1});
  const parts = await Promise.all(ids.map(id => repo.getWarranty(db,id)));
  assert.equal(new Set(parts.map(p => p.bundle_id)).size,1);
  assert.ok(parts[0].bundle_id);
  assert.deepEqual(parts.map(p => p.replacement_of),[null,first,null]);
  assert.deepEqual(parts.map(p => p.end_date),['2027-01-17','2028-01-17','2029-01-17']);
  for (const [i,id] of ids.entries()) {
    assert.equal(parts[i].serial_number,'UNIT000'+i);
    assert.equal((await repo.listAttachments(db,id))[0].label,'warranty_card');
  }
});

test('Claim keeps its reviewed evidence and clears its follow-up on resolution',async t => {
  const db = await fresh(t);
  const id = await repo.addManual(db,row);
  const claim = await dbTools.addClaim(db,id,{title:'Repair',submitted_on:'2026-01-10',caseNumber:'ABC123',followUp:'2026-01-21',evidence:['redacted-receipt.pdf']});
  const [pending] = await dbTools.plannedCustomReminders(db);
  assert.equal(pending.note,'Repair ABC123');
  assert.equal(pending.date,'2026-01-21');
  await dbTools.updateClaim(db,claim,{status:'resolved'},'2026-01-18');
  assert.deepEqual(await dbTools.plannedCustomReminders(db),[]);
  assert.equal((await dbTools.listClaims(db,id))[0].evidence,'redacted-receipt.pdf');
});

test('Offline move checks the password and previews counts without writing before confirmation',async t => {
  const db = await fresh(t), other = await fresh(t);
  const s = world(t,db);
  const id = await repo.addManualWithDocument(db,row,'proof.pdf');
  await dbTools.addCustomReminder(db,id,'2027-03-01','Call');
  await dbTools.addClaim(db,id,{title:'Shop',submitted_on:'2026-03-01',followUp:'2027-01-10'});
  const before = (await repo.getWarranty(db,id)).public_id;
  s.disk.set('proof.pdf',Buffer.from('%PDF-1.6 test move'));
  const password = 'Test temporary pass';
  const file = await backup.portableBackup(db,password);
  assert.ok(!file.text.includes('Kettle'));
  const src = {portable:file.text};
  s.disk.clear();
  await repo.addManual(other,{...row,product_name:'Current phone'});
  await assert.rejects(backup.restoreBackup(other,src,'different password'));
  let counts;
  await backup.restoreBackup(other,src,password,undefined,{inspect:true,counts:x => counts=x});
  assert.deepEqual(counts,{tickets:1,reminders:2,total:1,verified:1,missing:[],sample:'proof.pdf'});
  assert.equal(s.disk.size,0);
  assert.equal(s.secure.size,0);
  assert.equal((await repo.getWarranty(other,1)).product_name,'Current phone');
  assert.equal(await backup.restoreBackup(other,src,password),0);
  assert.equal(Buffer.from(s.disk.get('proof.pdf')).toString(),'%PDF-1.6 test move');
  assert.equal(await resolveSticker(other,'key-'+before),1);
  assert.equal(s.settings.get('backup_enabled'),'0');
  assert.equal(s.cloud.length,0);
});

test('A failed database write rolls back both the library and staged files',async t => {
  const {s,manifest,other} = await savedBackup(t);
  await repo.addManualWithDocument(other,{...row,product_name:'Current phone'},'existing.pdf');
  s.disk.set('existing.pdf',Buffer.from('original'));
  other.raw.exec("CREATE TRIGGER stop_restore BEFORE INSERT ON attachments BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  await assert.rejects(backup.restoreBackup(other,manifest.id,null),/disk full/);
  assert.equal((await repo.getWarranty(other,1)).product_name,'Current phone');
  assert.deepEqual([...s.disk.keys()],['existing.pdf']);
  assert.equal(s.disk.get('existing.pdf').toString(),'original');
});

test('A corrupted receipt requires explicit partial recovery and disables automatic backup',async t => {
  const {s,manifest,other} = await savedBackup(t);
  await repo.addManual(other,{...row,product_name:'Current phone'});
  s.cloud.find(x => x.id !== manifest.id).data = 'damaged';
  assert.equal(await backup.restoreBackup(other,manifest.id,null),1);
  assert.equal((await repo.getWarranty(other,1)).product_name,'Current phone');
  assert.equal(await backup.restoreBackup(other,manifest.id,null,undefined,{partial:true}),1);
  assert.equal((await repo.getWarranty(other,1)).product_name,'Product 0');
  assert.equal(s.settings.get('backup_enabled'),'0');
  assert.equal(s.disk.size,0);
});

test('Different bytes under the same name leave the original intact',async t => {
  const {s,manifest,other} = await savedBackup(t);
  s.disk.set('proof.pdf',Buffer.from('other proof'));
  await assert.rejects(backup.restoreBackup(other,manifest.id,null),/collision/);
  assert.equal(s.disk.get('proof.pdf').toString(),'other proof');
  assert.equal((await repo.listWarranties(other,'complete')).length,0);
});

test('An unchanged alert plan checks permission again and uses durable links',async t => {
  const db = await fresh(t);
  const s = world(t,db);
  const id = await repo.addManual(db,row);
  await dbTools.addCustomReminder(db,id,'2035-02-10','Repair');
  await reminders.cancelReminders();
  await reminders.rescheduleReminders(db);
  assert.match(s.jobs[0].content.data.url,/^\/warranty\/key-[0-9a-f]{32}$/);
  s.denied = true;
  assert.equal(await reminders.rescheduleReminders(db),'denied');
  assert.equal(s.jobs.length,0);
});

test('Legacy receipts can be compared, skipped, imported separately, or cancelled before writes',async t => {
  const {planLegacyImport} = await load('legacyShare.ts');
  const db = await fresh(t);
  await repo.addManual(db,row);
  const old = [{warranty:{...row,warranty_months:36},history:[],documents:[]}];
  assert.equal(await planLegacyImport(db,old,async () => 'cancel'),null);
  const skip = await planLegacyImport(db,old,async () => 'skip');
  assert.equal(skip.accepted.length,0);
  const both = await planLegacyImport(db,old,async (a,b) => {
    assert.equal(a.warranty_months,24); assert.equal(b.warranty_months,36); return 'both';
  });
  assert.equal(await repo.importShared(db,both.accepted,async () => null,undefined,both.keep),1);
  assert.equal((await repo.listWarranties(db,'complete')).length,2);
});

test('Correct only the approved price and start on a previously misread receipt',async t => {
  const {compareReceipt,selectedChanges} = await load('smartRebuild.ts');
  const db = await fresh(t);
  const id = await repo.addManual(db,{...row,price:19999000,currency:'HUF',notes:'keep this'});
  const w = await repo.getWarranty(db,id);
  const diff = compareReceipt(w,receipt.replace('199 990 Ft','199 990,00 Ft'),today);
  assert.deepEqual(diff.changes.map(c => c.field),['start','price','serial']);
  assert.equal((await repo.getWarranty(db,id)).price,19999000);
  await repo.updateWarranty(db,id,selectedChanges(w,diff,new Set(['price','start'])),undefined,false);
  const saved = await repo.getWarranty(db,id);
  assert.deepEqual([saved.price,saved.warranty_start_date,saved.serial_number,saved.notes],[199990,'2026-01-17',null,'keep this']);
});

test('Multiple printed amounts on an item require the purchaser to supply a price',() => {
  const d = reviewDraft('Shop\nSamsung TV  100 000 Ft  99 990 Ft\n2026.01.10.',today);
  assert.equal(d.products[0].checkPrice,true);
  assert.equal(d.products[0].price,undefined);
});

test('Expanding a grouped day restores all tickets and personal notes within 60 slots',async t => {
  const db = await fresh(t), s = world(t,db);
  const date = '2035-02-10';
  for(let i=0;i<65;i++) {
    const id = await repo.addManual(db,{...row,product_name:'Part '+i});
    await dbTools.addCustomReminder(db,id,date,'Review '+i);
  }
  await reminders.cancelReminders();
  await reminders.rescheduleReminders(db);
  assert.ok(s.jobs.length<=60);
  assert.ok(s.jobs.some(j => j.content.data.url==='/reminder-day?date='+date));
  const rows = await reminders.remindersOnDay(db,date);
  assert.equal(rows.length,65);
  assert.ok(rows.some(r => r.notes.includes('Review 64')));
});

test('Drive cleanup protects current and disconnected backups, observes a grace period and asks twice',async t => {
  const {s,manifest} = await savedBackup(t);
  const now = Date.parse('2030-01-20');
  for(const entry of s.cloud) entry.createdTime = '2030-01-01';
  const keep = s.cloud.map(f => f.id);
  s.cloud.push({name:'doc-v2-'+'f'.repeat(24)+'.enc',id:'orphan',createdTime:'2030-01-01'});
  s.cloud.push({name:'doc-v2-'+'1'.repeat(24)+'.enc',id:'recent',createdTime:'2030-01-19'});
  s.cloud.push({name:'doc-other.enc',id:'older',createdTime:'2030-01-01'});
  const review = await backup.reviewDriveCleanup(undefined,now);
  assert.deepEqual(review.ids,['orphan']);
  assert.ok(s.cloud.some(f => f.id==='orphan'));
  s.cloud.push({...manifest,id:'unreadable',name:'warrantly-disconnect-older.json',data:'broken'});
  await assert.rejects(backup.reviewDriveCleanup(review,now));
  assert.ok(s.cloud.some(f => f.id==='orphan'));
  s.cloud.pop();
  s.settings.set('backup_account','another@example.org');
  await assert.rejects(backup.reviewDriveCleanup(review,now),/accountChanged/);
  s.settings.set('backup_account',review.account);
  await backup.reviewDriveCleanup(review,now);
  assert.deepEqual(s.cloud.map(f => f.id),[...keep,'recent','older']);
});

test('Erasing backups verifies the selected account and leaves unrelated Drive files untouched',async t => {
  const {s} = await savedBackup(t);
  s.cloud.push({id:'mine',name:'manual.pdf'});
  await assert.rejects(backup.deleteDriveBackups('elsewhere@example.org'),/accountChanged/);
  assert.equal(s.cloud.length,3);
  assert.equal(await backup.deleteDriveBackups('test@example.org'),'test@example.org');
  assert.deepEqual(s.cloud,[{id:'mine',name:'manual.pdf'}]);
});

test('A damaged manifest is rejected before deleting any old backup',async () => {
  const {uploadAndPrune} = await load('backup/drive.ts');
  const deleted = [];
  const d = {upload:async () => 'id',download:async () => 'wrong bytes',
    list:async () => Array.from({length:6},(_,i) => ({name:'warrantly-backup-'+i,id:i})),remove:async id => deleted.push(id)};
  await assert.rejects(uploadAndPrune(d,'warrantly-backup-new','expected bytes'),/read-back/);
  assert.deepEqual(deleted,[]);
});

test('Calendar cleanup keeps the link on denial or failure, and deletes only the linked calendar on retry', async t => {
  const s = world(t,await fresh(t));
  s.settings.set('calendar_sync','1');
  s.settings.set('calendar_id','owned');
  const removed = [];
  s.calendars = [{id:'personal',delete:async () => removed.push('personal')},
    {id:'owned',delete:async () => { throw new Error('device busy'); }}];
  s.denied = true;
  await assert.rejects(calendar.disableCalendarSync(),/calendarRetry/);
  assert.equal(s.settings.get('calendar_id'),'owned');
  s.denied = false;
  await assert.rejects(calendar.disableCalendarSync(),/device busy/);
  assert.equal(calendar.getCalendarSync(),true);
  s.calendars[1].delete = async () => removed.push('owned');
  await calendar.disableCalendarSync();
  assert.deepEqual(removed,['owned']);
  assert.equal(s.settings.has('calendar_id'),false);
  assert.equal(calendar.getCalendarSync(),false);
});

test('Moving an old hour preference preserves local time and never imports device-specific data',async t => {
  const s = world(t,await fresh(t));
  s.settings.set('reminder_hour','17');
  s.settings.set('calendar_id','owned');
  realSettings.setRecentText('private');
  const before = realSettings.settingsSnapshot();
  assert.equal(before.reminder_time,'m:1020');
  for (const k of ['recent','calendar_id','backup_account']) assert.equal(Object.hasOwn(before,k),false);
  s.settings.clear();
  realSettings.applySnapshot({...before,calendar_id:'other',recent:'other'});
  assert.equal(realSettings.getReminderTime(),17*60);
  assert.equal(realSettings.getRecentText(),null);
  assert.equal(s.settings.has('calendar_id'),false);
  s.settings.set('reminder_hour','2');
  realSettings.applySnapshot({reminder_time:null});
  assert.equal(realSettings.getReminderTime(),540);
  realSettings.setReminderTime(3);
  assert.equal(realSettings.getReminderTime(),3);
});

test('Hungarian and English translations have matching keys and interpolation fields', () => {
  function structure(lang) {
    const texts = JSON.parse(readFileSync('src/i18n/'+lang+'.json','utf8'));
    const schema = {};
    function add(p,x) {
      if (typeof x === 'string') schema[p] = [...new Set(x.match(/{{[^}]+}}/g))].sort();
      else for (const [k,v] of Object.entries(x)) add(p+'.'+k,v);
    }
    add('',texts);
    return schema;
  }
  const hu = structure('hu'), en = structure('en');
  for (const key of new Set([...Object.keys(hu),...Object.keys(en)])) assert.deepEqual(hu[key],en[key],key);
});

// Generate only in the emulator job. The Android app must read a transfer produced
// outside its own process and show the actual sample receipt without a Google login.
if (process.env.WARRANTLY_DEVICE_FIXTURE === '1') test('Device fixture', async t => {
  const db = await fresh(t), s = world(t,db);
  const id = await repo.addManualWithDocument(db,{...row,product_name:'Offline kettle'},'proof.pdf');
  s.disk.set('proof.pdf',readFileSync('fixture-invoice.pdf'));
  await dbTools.addCustomReminder(db,id,'2032-01-02','Follow up');
  const {text} = await backup.portableBackup(db,'Receipt1234');
  assert.ok(!text.includes('Offline kettle'));
  writeFileSync('fixture-transfer.json',text);
});

test('Expiry removes stale exports, render caches and review copies while wipe removes fresh temporary files', () => {
  const {Directory,File,Paths} = platformDisk;
  const now = 1800000000000;
  const before = now-86_400_001;
  function dir(root,name) {const d = new Directory(root,name); d.create(); return d;}
  function create(f,stamp) {f.create(); f.modificationTime = stamp; return f;}
  const stale = [create(tmpFiles.temporaryFile('claim.zip'),before),
    create(new File(Paths.cache,'warrantly-list.csv'),before)];
  const current = [create(tmpFiles.temporaryFile('move.json'),now)];
  for (const name of ['pdf-pages','pdf-thumbs','pdf-text','DocumentPicker','Print']) {
    const d = dir(dir(Paths.cache,name),'nested');
    stale.push(create(new File(d,'before.jpg'),before));
    current.push(create(new File(d,'current.jpg'),now));
  }
  const docs = dir(Paths.document,'attachments');
  const actual = create(new File(docs,'real.pdf'),before);
  stale.push(create(new File(docs,'reviewed-17699999-abc4.pdf'),before));
  const other = create(new File(Paths.cache,'unrelated.zip'),before);
  tmpFiles.cleanTemporaryFiles(false,now);
  assert.ok(stale.every(f => !f.exists));
  assert.ok(current.every(f => f.exists));
  tmpFiles.cleanTemporaryFiles(true,now);
  assert.ok(current.every(f => !f.exists));
  assert.ok(other.exists && actual.exists);
});

test('Queries wait for an isolated restore to finish, including rollback, then resume normally', {timeout: 5000}, async t => {
  const db = nodeDb();
  t.after(() => db.raw.close());
  world(t,db);
  db.withExclusiveTransactionAsync = (task) => db.withTransactionAsync(() => task(db));
  const client = await realDbClient.getDb();
  await repo.addManual(client,row);
  const read = () => client.getFirstAsync('SELECT product_name FROM warranties',[]);
  for (const rollback of [true,false]) {
    const entered = Promise.withResolvers();
    const finish = Promise.withResolvers();
    const action = client.isolatedTransaction(async tx => {
      await tx.runAsync('UPDATE warranties SET product_name=?',['New ticket']);
      entered.resolve();
      await finish.promise;
      if (rollback) throw new Error('test failure');
    });
    await entered.promise;
    let readDone = false;
    const pending = read().then(value => { readDone = true; return value; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(readDone,false);
    finish.resolve();
    if (rollback) await assert.rejects(action,/test failure/);
    else await action;
    assert.equal((await pending).product_name,rollback?'Kettle':'New ticket');
  }
  assert.equal((await read()).product_name,'New ticket');
});

test('Duplicate index keeps ordered word matches, any serial and order matches while ignoring replacement chains',async () => {
  const {duplicatePairs} = await load('duplicates.ts');
  const item = (id,name,fields={}) => ({...row,id,product_name:name,coverage:null,status:'complete',bundle_id:null,...fields});
  const items = [item(1,'Bosch 6400'),item(2,'New Bosch Series 6400 silver'),item(3,'Bosch 6400',{replacement_of:1}),
    item(4,'Bosch 6400',{replacement_of:3}),item(5,'Kettle',{serial_number:'NEW-1234'}),item(6,'Water heater',{serial_number:'NEW1234'}),
    item(7,'Other',{order_number:'ORDER-890'}),item(8,'Different',{order_number:'ORDER890'})];
  const matches = (list,dismissed=new Set(),adding=false) => duplicatePairs(list,dismissed,adding).map(p=>p.a.id+':'+p.b.id);
  assert.deepEqual(matches(items),['1:2','2:3','2:4','5:6','7:8']);
  assert.deepEqual(matches(items,new Set(['5:6'])),['1:2','2:3','2:4','7:8']);
  assert.deepEqual(matches([...items,item(-1,'Water heater')],new Set(),true),['-1:6']);
});

test('Gmail leaves two same-day purchases without order numbers for manual duplicate review',async t => {
  const {duplicatePairs} = await load('duplicates.ts');
  const db = await fresh(t);
  const a = await repo.upsertAccount(db,'user@example.com');
  const parsed = {...parseEmail(fixture,{}),orderNumber:null};
  await repo.saveResult(db,a.id,parsed);
  await repo.saveResult(db,a.id,{...parsed,messageId:'another-order'});
  const both = await repo.listWarranties(db,'complete');
  assert.equal(both.length,2);
  assert.equal(duplicatePairs(both,new Set()).length,1);
});

test('A return with a conflicting order number cannot prompt removal of the earlier item',async t => {
  const db = await fresh(t);
  const a = await repo.upsertAccount(db,'user@example.com');
  const first = parseEmail(fixture,{});
  await repo.saveResult(db,a.id,first);
  await repo.saveResult(db,a.id,{...first,kind:'return',messageId:'other-return',orderNumber:'99999'});
  await repo.matchReturns(db,a.id);
  assert.equal((await repo.listReturnPrompts(db)).length,0);
});

test('Retention stops before removing old backups if the Drive account changed during pagination',async () => {
  const {uploadAndPrune} = await load('backup/drive.ts');
  let changed = false;
  const removed = [];
  const d = {
    upload: async () => 'current',
    download: async () => 'data',
    list: async () => {
      changed = true;
      return Array.from({length:7},(_,i) => ({id:String(i),name:'warrantly-backup-'+i}));
    },
    remove: async id => { removed.push(id); },
  };
  await assert.rejects(uploadAndPrune(d,'warrantly-backup-new','data',() => {
    if (changed) throw new Error('account changed');
  }),/account changed/);
  assert.deepEqual(removed,[]);
});
