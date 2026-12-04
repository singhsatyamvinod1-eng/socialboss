import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import vm from 'node:vm';
import { createApplication } from '../server.js';
import { DashboardAccess } from '../lib/dashboard-access.js';
import { readPhoneAccess } from '../lib/phone-access.js';

const request = (base, route, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const address = new URL(route, base);
  const connection = http.request(address, { method, headers }, response => {
    const chunks = [];
    response.on('data', chunk => chunks.push(chunk));
    response.on('end', () => resolve({ status: response.statusCode, headers: response.headers,
      json: () => JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
  });
  connection.on('error', reject);
  connection.end(body === undefined ? undefined : JSON.stringify(body));
});

test('phone dashboard redirects away from the Vercel loopback connection', async () => {
  const script = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const replaced = [];
  vm.runInNewContext(script, {
    window: { SOCIALBOSS_PHONE_ORIGIN: 'https://socialboss-pc.example.ts.net' },
    navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile/15E148' },
    location: { origin: 'https://socialboss-dashboard.vercel.app', hash: '#feed',
      replace: url => replaced.push(url) },
  });
  assert.deepEqual(replaced, ['https://socialboss-pc.example.ts.net/#feed']);
});

test('phone pairing requires the private host, PC token, and a single-use code', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-phone-test-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^socialboss-phone-test-/);
    await fs.rm(root, { recursive: true, force: true });
  });
  const phoneOrigin = 'https://socialboss-pc.example.ts.net';
  await fs.writeFile(path.join(root, '.socialboss-phone.json'), JSON.stringify({ origin: phoneOrigin }));
  assert.equal(await readPhoneAccess(root), phoneOrigin);
  const storage = { saved: null, read() { return this.saved; }, write(_, value) { this.saved = value; } };
  const phoneAccess = new DashboardAccess(storage, 'phone-key');
  const app = await createApplication(root, { phoneOrigin, phoneAccess, schedulerEnabled: false,
    automation: { busy: null, accounts: async () => [], protectSavedSessions: async () => {} } });
  const url = await app.start(0);
  t.after(() => app.close());
  const host = new URL(phoneOrigin).host;
  const phoneHeaders = { Host: host, Origin: phoneOrigin, 'Content-Type': 'application/json' };
  assert.equal((await request(url, '/api/state', { headers: { Host: host } })).status, 401);
  assert.equal((await request(url, '/api/phone-pair', { method: 'POST', headers: phoneHeaders,
    body: { code: '1234567890' } })).status, 401);
  const local = await (await fetch(`${url}/api/state`)).json();
  assert.equal(local.features.phoneAccess, true);
  assert.equal((await fetch(`${url}/api/phone-code`, { method: 'POST' })).status, 403);
  const pair = await (await fetch(`${url}/api/phone-code`, { method: 'POST',
    headers: { 'X-Socialboss-Token': local.token } })).json();
  assert.match(pair.code, /^\d{10}$/);
  assert.equal(pair.url, phoneOrigin);
  const unlocked = await request(url, '/api/phone-pair', { method: 'POST', headers: phoneHeaders,
    body: { code: pair.code } });
  assert.equal(unlocked.status, 200);
  assert.match(unlocked.headers['set-cookie'][0], /HttpOnly; Secure; SameSite=Strict/);
  const cookie = unlocked.headers['set-cookie'][0].split(';')[0];
  assert.equal((await request(url, '/api/state', { headers: { Host: host, Cookie: cookie } })).status, 200);
  assert.equal((await request(url, '/api/phone-pair', { method: 'POST', headers: phoneHeaders,
    body: { code: pair.code } })).status, 401);
  assert.equal((await request(url, '/api/state', { headers: { Host: 'other.example', Cookie: cookie } })).status, 403);
  assert.equal((await fetch(`${url}/api/phone-revoke`, { method: 'POST',
    headers: { 'X-Socialboss-Token': local.token } })).status, 200);
  assert.equal((await request(url, '/api/state', { headers: { Host: host, Cookie: cookie } })).status, 401);
});
