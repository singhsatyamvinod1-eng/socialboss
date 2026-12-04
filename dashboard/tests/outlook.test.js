import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { OutlookAccount } from '../lib/outlook.js';
import { createApplication } from '../server.js';
import { PostStore } from '../lib/store.js';

const scope = 'https://graph.microsoft.com/User.Read offline_access';
const credentials = { clientId: '11111111-1111-1111-1111-111111111111', tenant: 'common', token_uri: 'https://evil.test/token' };
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-outlook-test-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('socialboss-outlook-test-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  let now = Date.now();
  const requests = [];
  const outlook = new OutlookAccount(root, { now: () => now, fetcher: async (url, options) => {
    requests.push({ url, options });
    if (url === 'https://login.microsoftonline.com/common/oauth2/v2.0/token') return Response.json({ access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token', expires_in: 3600, scope: 'User.Read' });
    assert.equal(url, 'https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName');
    assert.equal(options.headers.Authorization, 'Bearer fixture-access-token');
    return Response.json({ id: 'fixture-user-id', mail: 'example@outlook.com', userPrincipalName: 'example@outlook.com' });
  } });
  await outlook.initialize();
  return { root, outlook, requests, advance: ms => { now += ms; } };
}
function callback(outlook) { return new URLSearchParams({ state: outlook.pending.state, code: 'fixture-code' }); }

test('Outlook saves a verified OAuth account, restores it, and refreshes expired access without leaking credentials', async t => {
  const { outlook, root, requests, advance } = await fixture(t);
  await outlook.configure(credentials);
  const auth = new URL(outlook.begin('http://127.0.0.1:4310').authorizationUrl);
  assert.equal(auth.origin, 'https://login.microsoftonline.com');
  assert.equal(auth.searchParams.get('scope'), scope);
  assert.equal(auth.searchParams.get('redirect_uri'), 'http://localhost:4310/');
  assert.equal(auth.searchParams.get('code_challenge'), createHash('sha256').update(outlook.pending.verifier).digest('base64url'));
  assert.equal(auth.searchParams.has('client_secret'), false);
  const query = callback(outlook);
  const account = await outlook.finish(query);
  assert.equal(account.session, 'saved');
  assert.equal(account.email, 'example@outlook.com');
  assert.equal(account.publishing, false);
  assert.equal(requests[0].options.body.get('code_verifier').length, 43);
  assert.equal(requests[0].options.body.has('client_secret'), false);
  assert.equal(JSON.stringify(account).includes('fixture-'), false);
  await assert.rejects(outlook.finish(query)); // Replayed callbacks cannot exchange again.
  const restored = new OutlookAccount(root, { fetcher: outlook.fetcher, now: outlook.now }); await restored.initialize();
  assert.equal(restored.account().session, 'saved');
  advance(4_000_000);
  assert.equal((await restored.verify()).session, 'saved');
  assert.equal(requests[2].options.body.get('grant_type'), 'refresh_token');
  assert.equal(requests[2].options.body.get('refresh_token'), 'fixture-refresh-token');
});

test('Outlook rejects invalid callbacks and unsuccessful consent while preserving a previous verified account', async t => {
  const { outlook, requests, advance } = await fixture(t);
  await assert.rejects(outlook.configure({ clientId: 'not-a-client' }));
  await assert.rejects(outlook.configure({ ...credentials, tenant: '../../evil.test' }));
  await outlook.configure(credentials);
  outlook.begin('http://127.0.0.1:4310');
  const valid = callback(outlook);
  for (const state of ['wrong', 'é'.repeat(43)]) await assert.rejects(outlook.finish(new URLSearchParams({ state, code: 'bad' })));
  assert.equal(requests.length, 0);
  await outlook.finish(valid);
  outlook.begin('http://127.0.0.1:4310');
  const denied = new URLSearchParams({ state: outlook.pending.state, error: 'access_denied' });
  await assert.rejects(outlook.finish(denied), /cancelled or access was denied/);
  assert.equal(outlook.account().email, 'example@outlook.com');
  assert.equal(outlook.account().session, 'saved');
  outlook.begin('http://127.0.0.1:4310');
  const expired = callback(outlook); advance(11 * 60_000);
  await assert.rejects(outlook.finish(expired), /expired/);
  assert.equal(outlook.account().session, 'saved');
  outlook.begin('http://127.0.0.1:4310');
  outlook.fetcher = async () => Response.json({ access_token: 'fixture', refresh_token: 'fixture', expires_in: 3600, scope: 'other' });
  await assert.rejects(outlook.finish(callback(outlook)), /not granted/);
  assert.equal(outlook.account().session, 'saved');
});

test('revoked authorization needs reconnection; disconnect removes only local Outlook tokens', async t => {
  const { outlook, root, advance } = await fixture(t);
  await outlook.configure(credentials);
  outlook.begin('http://127.0.0.1:4310'); await outlook.finish(callback(outlook));
  advance(4_000_000);
  outlook.fetcher = async () => Response.json({ error: 'invalid_grant' }, { status: 400 });
  await assert.rejects(outlook.verify(), { status: 401 });
  assert.equal(outlook.account().session, 'expired');
  await fs.writeFile(path.join(root, 'preserve-social-receipt.json'), '{}');
  outlook.begin('http://127.0.0.1:4310');
  const stale = callback(outlook);
  await outlook.disconnect();
  await assert.rejects(outlook.finish(stale));
  assert.equal(outlook.account().hasSavedSession, false);
  assert.equal(outlook.account().configured, true);
  await fs.access(path.join(root, '.outlook', 'client.json'));
  await fs.access(path.join(root, 'preserve-social-receipt.json'));
  await assert.rejects(fs.access(path.join(root, '.outlook', 'session.json')), { code: 'ENOENT' });
});

test('Outlook HTTP mutations require the local token, callback requires OAuth state, and email is excluded from post storage', async t => {
  const { outlook, root } = await fixture(t);
  let opened;
  const automation = { accounts: async () => [], busy: null, accountResult: null };
  const app = await createApplication(root, { outlook, automation, schedulerEnabled: false, offlineByDefault: false, openExternal: async url => { opened = url; } });
  const url = await app.start(0); t.after(() => app.close());
  const state = await (await fetch(url + '/api/state')).json();
  assert.equal(state.accounts[0].name, 'Outlook');
  const headers = { 'Content-Type': 'application/json', 'X-Socialboss-Token': state.token };
  for (const action of ['configure', 'connect', 'verify', 'cancel', 'disconnect']) {
    const response = await fetch(url + `/api/accounts/outlook/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(response.status, 403);
  }
  assert.equal((await fetch(url + '/api/accounts/outlook/configure', { method: 'POST', headers, body: JSON.stringify({ credentials }) })).status, 200);
  assert.equal((await fetch(url + '/api/accounts/outlook/connect', { method: 'POST', headers, body: '{}' })).status, 202);
  assert.equal(new URL(opened).hostname, 'login.microsoftonline.com');
  const query = callback(outlook);
  assert.equal((await fetch(url + '/?state=bad&code=bad')).status, 400);
  assert.equal((await fetch(url + '/?' + query.toString())).status, 200);
  const saved = await (await fetch(url + '/api/state')).json();
  assert.equal(saved.accounts[0].email, 'example@outlook.com');
  assert.equal(saved.accounts.some(account => account.id === 'gmail'), false);
  assert.equal((await fetch(url + '/api/accounts/gmail/connect', { method: 'POST', headers, body: '{}' })).status, 404);
  assert.equal(JSON.stringify(saved).includes('fixture-secret'), false);
  assert.equal(JSON.stringify(saved).includes('fixture-access-token'), false);
  assert.equal((await fetch(url + '/.outlook/session.json')).status, 404);
  assert.equal((await fetch(url + '/api/accounts/outlook/disconnect', { method: 'POST', headers, body: '{}' })).status, 400);
  assert.equal((await fetch(url + '/api/accounts/outlook/disconnect', { method: 'POST', headers, body: '{"confirm":true}' })).status, 200);
  const store = new PostStore(path.join(root, 'posts')); await store.initialize();
  await assert.rejects(store.create({ platforms: ['outlook'], text: 'Not a social post', mode: 'draft' }));
});

test('Microsoft refresh-token rotation is saved and profile account identity is preserved', async t => {
  const { outlook, root, advance } = await fixture(t);
  await outlook.configure(credentials);
  outlook.begin('http://127.0.0.1:4310'); await outlook.finish(callback(outlook));
  advance(4_000_000);
  outlook.fetcher = async url => url.includes('/token') ? Response.json({ access_token: 'new-access', refresh_token: 'rotated-refresh', expires_in: 3600 })
    : Response.json({ id: 'fixture-user-id', mail: null, userPrincipalName: 'newalias@outlook.com' });
  const account = await outlook.verify();
  assert.equal(account.email, 'newalias@outlook.com');
  assert.equal(account.session, 'saved');
  const saved = JSON.parse(await fs.readFile(path.join(root, '.outlook', 'session.json'), 'utf8'));
  assert.equal(saved.refreshToken, 'rotated-refresh');
  outlook.fetcher = async () => Response.json({ id: 'other-user', mail: 'example@outlook.com' });
  await assert.rejects(outlook.verify(), /different Outlook account/);
  assert.equal(outlook.account().email, 'newalias@outlook.com');
});
