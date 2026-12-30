// These tests run only against simulated Google responses and a fresh in-memory keystore.
import { beforeEach, test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import config from '../app.config.js';

const owner = 'owner@example.test';
const other = 'other@example.test';
const digest = createHash('sha256').update(owner).digest('hex');
const gmail = 'https://www.googleapis.com/auth/gmail.readonly';
const identity = 'https://openidconnect.googleapis.com/v1/userinfo';
const mailbox = 'https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=emailAddress';
const state = globalThis.ownerTest = {};
process.env.EXPO_PUBLIC_GMAIL_IMPORT = '1';
process.env.EXPO_PUBLIC_OWNER_SHA256 = digest;

const mocks = {
  'react-native-nitro-google-signin': `
    const s = globalThis.ownerTest;
    export const isSuccessResponse = v => v.success;
    export const GoogleOneTapSignIn = {
      configure: v => s.config = v,
      checkPlayServices: async () => {},
      presentExplicitSignIn: async () => ({success: !!s.email, data: {user: {email: s.email}}}),
      requestScopes: async scopes => {s.scopes.push(scopes); return {accessToken:'interactive'};},
      clearCachedAccessToken: async token => s.invalid.push(token),
      signOut: async () => {}
    };`,
  '../modules/google-account-token': `export default {getToken: async (email, scopes) => {
    const s = globalThis.ownerTest; s.requests.push({email,scopes}); return 'token' + s.requests.length;
  }};`,
  'expo-secure-store': `
    const s = globalThis.ownerTest;
    export function getItem(k) { if (s.locked) throw Error('unavailable'); return s.keystore.get(k) ?? null; }
    export const setItem = (k,v) => s.keystore.set(k,v);
    export const deleteItemAsync = async k => s.keystore.delete(k);`,
  'expo-sqlite/kv-store': 'export default {};',
  '@/settings': 'export const getSetting = () => null, setSetting = () => {};',
  '@/i18n': 'export default {t:key=>key};',
  '@/features': "export {isGmailImportEnabled} from '" + new URL('../src/features.ts',import.meta.url).href + "';",
};
const hooks = registerHooks({
  resolve(spec, ctx, next) {
    return Object.hasOwn(mocks, spec) ? {shortCircuit:true, url:'data:text/javascript,' + encodeURIComponent(mocks[spec])} : next(spec,ctx);
  }
});
const google = await import('../src/google.ts');
const activation = await import('../src/ownerActivation.ts');
hooks.deregister();
beforeEach(() => {
  process.env.EXPO_PUBLIC_GMAIL_IMPORT = '1';
  process.env.EXPO_PUBLIC_OWNER_SHA256 = digest;
  Object.assign(state, {email:owner, requests:[], invalid:[], profiles:[], scopes:[], keystore:new Map(), locked:false,
    user:{email:owner, email_verified:true, sub:'one'}, mail:{emailAddress:owner}, status:[]});
  globalThis.fetch = async (url, opts) => {
    assert.ok([identity,mailbox].includes(url));
    assert.ok(opts.headers.Authorization.startsWith('Bearer '));
    state.profiles.push(url);
    const status = state.status.shift() ?? 200;
    return {ok:status===200, status, json:async () => url===identity ? state.user : state.mail};
  };
});

test('owner build disables public updates and fails without the account selector', () => {
  const input = { config:{updates:{enabled:true}} };
  assert.equal(config(input).updates.enabled,false);
  for (const hash of ['', 'a', 'G'.repeat(64)]) {
    process.env.EXPO_PUBLIC_OWNER_SHA256 = hash;
    assert.throws(() => config(input));
  }
});
test('public build needs no activation and cannot request mail permissions', async () => {
  process.env.EXPO_PUBLIC_GMAIL_IMPORT = '0';
  assert.equal(activation.ownerReady(),true);
  await assert.rejects(google.connectGmail());
  await assert.rejects(google.gmailTokenFor(owner)());
  assert.deepEqual(state.scopes,[]);
  assert.deepEqual(state.requests,[]);
});
test('only an exact owner address qualifies, allowing case changes', () => {
  assert.ok(activation.isOwnerEmail(' OWNER@example.test '));
  for (const value of [null, 8, '', other, 'owner+tag@example.test', 'owner@example.test.net']) {
    assert.equal(activation.isOwnerEmail(value),false);
  }
});
test('cancel and wrong account leave the app closed before consent',async () => {
  assert.deepEqual(state.config.scopes,[]);
  state.email = null;
  assert.equal(await google.verifyOwnerSignIn(),false);
  state.email = other;
  await assert.rejects(google.verifyOwnerSignIn(),/owner.wrong/);
  assert.deepEqual(state.scopes,[]);
  assert.deepEqual(state.profiles,[]);
  assert.equal(activation.ownerReady(),false);
});
test('the picker cannot replace verified Google identity',async () => {
  for (const user of [null, {...state.user,email:other}, {...state.user,email_verified:'true'}, {...state.user,sub:''}]) {
    state.user = user;
    await assert.rejects(google.verifyOwnerSignIn());
    assert.equal(activation.ownerReady(),false);
  }
  state.status = [503];
  await assert.rejects(google.verifyOwnerSignIn());
  assert.deepEqual(state.requests,[]);
  assert.equal(activation.ownerReady(),false);
});
test('activation requests identity alone, keeps a local marker and resets on wipe',async () => {
  const changes = [];
  const off = activation.observeActivation(() => changes.push(activation.ownerReady()));
  assert.equal(await google.verifyOwnerSignIn(),true);
  assert.deepEqual(state.profiles,[identity]);
  assert.deepEqual(state.scopes,[['openid','email']]);
  assert.deepEqual([...state.keystore.values()],[digest]);
  state.locked = true;
  assert.equal(activation.ownerReady(),false);
  state.locked = false;
  await activation.forgetOwner();
  off();
  assert.deepEqual(changes,[true,false]);
});
test('Gmail is denied before activation and for another account after activation',async () => {
  await assert.rejects(google.connectGmail());
  await assert.rejects(google.gmailTokenFor(owner)());
  await google.verifyOwnerSignIn();
  state.email = other;
  await assert.rejects(google.connectGmail());
  await assert.rejects(google.gmailTokenFor(other)());
  assert.equal(await google.revokeGoogleAccess(other),'failed');
  assert.deepEqual(state.requests,[]);
  assert.deepEqual(state.scopes,[['openid','email']]);
});
test('Gmail consent is read-only and the returned mailbox has to match',async () => {
  await google.verifyOwnerSignIn();
  state.mail.emailAddress = other;
  await assert.rejects(google.connectGmail());
  state.mail.emailAddress = owner;
  assert.equal(await google.connectGmail(),owner);
  assert.deepEqual(state.scopes,[['openid','email'],[gmail],[gmail]]);
  assert.deepEqual(state.profiles,[identity,mailbox,mailbox]);
});
test('silent import validates fresh tokens, rejects mailbox changes and stops after wipe',async () => {
  await google.verifyOwnerSignIn();
  const get = google.gmailTokenFor(owner);
  assert.equal(await get(),'token1');
  assert.equal(await get(),'token1');
  assert.deepEqual(state.requests,[{email:owner,scopes:[gmail]}]);
  state.mail.emailAddress = other;
  await assert.rejects(get('token1'),/owner.wrong/);
  state.mail.emailAddress = owner;
  assert.equal(await get(),'token3');
  assert.deepEqual(state.profiles,[identity,mailbox,mailbox,mailbox]);
  await activation.forgetOwner();
  await assert.rejects(get());
});
test('an expired profile token is retried once and other server errors fail closed',async () => {
  await google.verifyOwnerSignIn();
  state.status = [401,200];
  assert.equal(await google.gmailTokenFor(owner)(),'token2');
  assert.deepEqual(state.invalid,['token1']);
  state.status = [401,401];
  await assert.rejects(google.gmailTokenFor(owner)());
  state.status = [403];
  await assert.rejects(google.gmailTokenFor(owner)());
  assert.equal(state.requests.length,5);
});
