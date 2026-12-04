import { parseXCookies } from '../lib/x-cookies.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PostStore } from '../lib/store.js';
import { Automation, Scheduler } from '../lib/automation.js';
import { createApplication } from '../server.js';
import { platforms } from '../lib/platforms.js';
import { DashboardAccess } from '../lib/dashboard-access.js';
import { mp4Fixture } from './mp4-fixture.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==';
const now = Date.parse('2026-09-28T20:00:00Z');
const input = (overrides = {}) => ({ platforms: ['linkedin'], text: 'A real idea.\n\nA second paragraph.', mode: 'draft', timezone: 'Asia/Kolkata', images: [], ...overrides });
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-test-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^socialboss-test-/);
    await fs.rm(root, { recursive: true, force: true });
  });
  const store = new PostStore(path.join(root, 'posts'));
  await store.initialize();
  return { root, store };
}
const fakeAutomation = () => ({ busy: null, accountResult: null, calls: 0,
  async accounts() { return [{ id: 'linkedin', name: 'LinkedIn', publishing: true, session: 'saved', lastSaved: null }]; },
  async connect() { return { started: true }; },
  async publish() { this.calls++; return { status: 'published', postUrl: 'https://www.linkedin.com/feed/update/test/', publishedAt: new Date().toISOString() }; },
});

test('Meta stories save per destination and require media before publishing', async t => {
  const { store } = await fixture(t);
  await assert.rejects(store.create(input({ placement: 'story', platforms: ['linkedin'], text: '', images: [] }), now),
    /only to Facebook and Instagram/);
  await assert.rejects(store.create(input({ placement: 'story', platforms: ['instagram'], text: '', mode: 'now' }), now),
    /Add one image or MP4 video/);
  const records = await store.create(input({ placement: 'story', platforms: ['instagram', 'facebook'],
    text: '', mode: 'now', images: [{ name: 'story.png', data: png }] }), now);
  assert.equal(records.length, 2);
  assert.deepEqual(records.map(record => record.platform), ['instagram', 'facebook']);
  assert.ok(records.every(record => record.placement === 'story' && record.status === 'queued'));
  assert.equal((await store.claimNext(now, ['facebook'])).placement, 'story');
  assert.equal((await store.claimNext(now, ['facebook'])).placement, 'story');
});

test('the dashboard unlock is one-time and protects saved data and mutations', async t => {
  const { root } = await fixture(t);
  let saved = null;
  const access = new DashboardAccess({ read: async () => saved, write: async (_, value) => { saved = value; } });
  const app = await createApplication(root, { access, automation: fakeAutomation(), schedulerEnabled: false });
  const url = await app.start(0);
  t.after(() => app.close());
  assert.equal((await fetch(url)).status, 200);
  assert.equal((await fetch(url + '/api/state')).status, 401);
  assert.equal((await fetch(url + '/api/comment-history/export')).status, 401);
  assert.equal((await fetch(url + '/api/analytics/export')).status, 401);
  const ticket = new URL(await access.launchUrl(url)).hash.slice(8);
  assert.ok(!ticket.includes(saved.key));
  const unlock = (origin = url) => fetch(url + '/api/unlock', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket }),
  });
  assert.equal((await unlock('https://other.example')).status, 403);
  const granted = await unlock();
  assert.equal(granted.status, 200);
  assert.equal((await unlock()).status, 401);
  const setCookie = granted.headers.get('Set-Cookie');
  assert.match(setCookie, /HttpOnly; SameSite=Strict/);
  const cookie = setCookie.split(';')[0];
  const state = await (await fetch(url + '/api/state', { headers: { Cookie: cookie } })).json();
  assert.ok(state.token);
  assert.equal((await fetch(url + '/api/state', { headers: { Cookie: cookie + 'invalid' } })).status, 401);
  const save = (headers = {}) => fetch(url + '/api/posts', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(input({ images: [{ name: 'test.png', data: png }] })),
  });
  assert.equal((await save({ 'X-Socialboss-Token': state.token })).status, 401);
  assert.equal((await save({ Cookie: cookie })).status, 403);
  const { posts: [post] } = await (await save({ Cookie: cookie, 'X-Socialboss-Token': state.token })).json();
  assert.equal((await fetch(url + post.media[0].url)).status, 401);
  assert.equal((await fetch(url + post.media[0].url, { headers: { Cookie: cookie } })).status, 200);
});

test('only the configured hosted dashboard can unlock and read the local worker', async t => {
  const { root } = await fixture(t);
  let saved = null;
  const access = new DashboardAccess({ read: async () => saved, write: async (_, value) => { saved = value; } });
  const hosted = 'https://socialboss.example.vercel.app';
  const app = await createApplication(root, { access, automation: fakeAutomation(),
    schedulerEnabled: false, webHosting: { dashboardUrl: hosted } });
  const url = await app.start(0);
  t.after(() => app.close());
  const preflight = await fetch(url + '/api/state', { method: 'OPTIONS', headers: { Origin: hosted } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), hosted);
  const ticket = new URL(await access.launchUrl(hosted)).hash.slice(8);
  const denied = await fetch(url + '/api/unlock', { method: 'POST',
    headers: { Origin: 'https://other.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket }) });
  assert.equal(denied.status, 403);
  const unlocked = await fetch(url + '/api/unlock', { method: 'POST',
    headers: { Origin: hosted, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket }) });
  assert.equal(unlocked.status, 200);
  assert.equal(unlocked.headers.get('Set-Cookie'), null);
  const { accessToken } = await unlocked.json();
  const headers = { Origin: hosted, Authorization: 'Bearer ' + accessToken };
  const state = await (await fetch(url + '/api/state', { headers })).json();
  assert.ok(state.mediaAccess);
  assert.equal(access.allowsMedia({ method: 'GET' }, new URL(`${url}/api/state?mediaAccess=${state.mediaAccess}`)), false);
  const created = await fetch(url + '/api/posts', { method: 'POST',
    headers: { ...headers, 'X-Socialboss-Token': state.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(input({ images: [{ name: 'test.png', data: png }] })) });
  const { posts: [post] } = await created.json();
  const media = `${url}${post.media[0].url}?mediaAccess=${state.mediaAccess}`;
  assert.equal((await fetch(media)).status, 200);
  assert.equal((await fetch(media.replace(state.mediaAccess, state.mediaAccess + 'x'))).status, 401);
  assert.equal((await fetch(url + '/api/state', { headers: { ...headers, Origin: 'https://other.example' } })).status, 403);
});

test('offline mode pauses due posts and blocks live routes while allowing local work', async t => {
  const { root } = await fixture(t);
  const automation = fakeAutomation();
  const model = { reply: async ({ comment }) => ({ text: `Reply to ${comment}` }) };
  const app = await createApplication(root, { automation, model });
  let closed = false;
  t.after(async () => { if (!closed) await app.close(); });
  const url = await app.start(0);
  const networkState = () => fetch(url + '/api/state').then(response => response.json());
  const initial = await networkState();
  assert.equal(initial.offline, true);
  assert.equal(initial.scheduler, 'paused');
  const post = (route, body = {}) => fetch(url + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Socialboss-Token': initial.token },
    body: JSON.stringify(body),
  });
  const saved = await (await post('/api/posts', input({ mode: 'now' }))).json();
  const queued = saved.posts[0];
  assert.equal(queued.status, 'queued');
  for (const route of [
    '/api/accounts/linkedin/connect', '/api/accounts/instagram/connect', '/api/accounts/facebook/connect',
    '/api/accounts/x/connect', '/api/accounts/outlook/connect', '/api/accounts/outlook/verify',
    '/api/feed-replies/start', '/api/feed-replies/send-preview', '/api/analytics/sync',
    '/api/comment-history/check', `/api/comment-history/${'a'.repeat(64)}/locate`,
    `/api/comment-history/${'a'.repeat(64)}/delete`, `/api/posts/${queued.id}/engagement`,
    `/api/posts/${queued.id}/recover-link`, `/api/posts/${queued.id}/verify-publication`,
    `/api/posts/${queued.id}/prepare-retry`,
  ]) assert.equal((await post(route)).status, 503, route);
  assert.equal((await fetch(url + '/?code=fixture&state=fixture')).status, 503);
  assert.equal((await fetch(url + '/api/comment-history/export')).status, 200);
  assert.equal((await fetch(url + '/api/analytics?range=all')).status, 200);
  assert.equal((await (await post('/api/ai/reply', { comment: 'great post' })).json()).text, 'Reply to great post');
  assert.equal(automation.calls, 0);
  assert.equal(app.scheduler.timer, undefined);

  assert.equal((await post('/api/network-mode', { offline: false })).status, 200);
  for (let tries = 0; tries < 50 && (automation.busy || automation.calls === 0); tries++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(app.store.get(queued.id).status, 'published');
  assert.equal(automation.calls, 1);
  assert.equal((await post('/api/network-mode', { offline: true })).status, 200);
  assert.equal((await networkState()).scheduler, 'paused');
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(root, '.socialboss-network.json'), 'utf8')), { offline: true });
  await app.close();
  closed = true;
  const restarted = await createApplication(root, { automation, offlineByDefault: false });
  t.after(() => restarted.close());
  const restartedUrl = await restarted.start(0);
  assert.equal((await (await fetch(restartedUrl + '/api/state')).json()).offline, true);
});

async function sessionFixture(t) {
  const { root, store } = await fixture(t);
  const platformRegistry = ['linkedin', 'x'].map(id => ({ ...platforms.find(platform => platform.id === id),
    sessionDirectory: path.join(root, 'sessions', id) }));
  const sessionFile = path.join(platformRegistry[0].sessionDirectory, 'session.json');
  const state = JSON.stringify({ cookies: [{ name: 'li_at', value: 'test-cookie-not-a-real-login', domain: '.linkedin.com', expires: -1 }], origins: [] });
  for (const platform of platformRegistry) {
    await fs.mkdir(platform.sessionDirectory, { recursive: true });
    await fs.writeFile(path.join(platform.sessionDirectory, 'session.json'), state);
  }
  const automation = new Automation(root, { platformRegistry });
  return { root, store, platformRegistry, sessionFile, state, automation };
}

test('Instagram has independent login, session validation, publishing dispatch, and clearing', async t => {
  const { root, store } = await fixture(t);
  const platformRegistry = platforms.map(platform => ({ ...platform,
    sessionDirectory: path.join(root, 'sessions', platform.id) }));
  const automation = new Automation(root, { platformRegistry });
  const instagram = platformRegistry.find(platform => platform.id === 'instagram');
  const linkedin = platformRegistry.find(platform => platform.id === 'linkedin');
  for (const platform of [instagram, linkedin]) await fs.mkdir(platform.sessionDirectory, { recursive: true });
  const file = path.join(instagram.sessionDirectory, 'session.json');
  const linkedinFile = path.join(linkedin.sessionDirectory, 'session.json');
  await fs.writeFile(linkedinFile, 'preserve-linkedin-fixture');
  const saved = { cookies: [{ name: 'sessionid', domain: '.instagram.com', value: 'fake-instagram-token', expires: -1 }], origins: [] };
  for (const [overrides, expected] of [[{}, 'saved'], [{ expires: 1 }, 'expired'], [{ domain: '.notinstagram.com' }, 'expired'], [{ value: '' }, 'expired']]) {
    await fs.writeFile(file, JSON.stringify({ ...saved, cookies: [{ ...saved.cookies[0], ...overrides }] }));
    const account = (await automation.accounts()).find(account => account.id === 'instagram');
    assert.equal(account.login, true);
    assert.equal(account.publishing, true);
    assert.equal(account.session, expected);
    assert.equal(JSON.stringify(account).includes('fake-instagram-token'), false);
  }
  let args;
  automation.run = async arguments_ => { args = arguments_; return { code: 0 }; };
  await automation.connect('instagram');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(args.slice(0, 3), ['login', '--platform', 'instagram']);
  assert.ok(args.includes(instagram.sessionDirectory));
  assert.match(automation.accountResult.message, /Instagram login verified/);
  await assert.rejects(automation.connect('unknown'));
  const [post] = await store.create(input({ platforms: ['instagram'], mode: 'now', images: [{ name: 'photo.png', data: png }] }), now);
  assert.equal(post.status, 'queued');
  assert.equal((await automation.publish(post, store.within(post.folder))).status, 'needs_attention');
  assert.deepEqual(args.slice(0, 3), ['start-post', '--platform', 'instagram']);
  await automation.clearSession('instagram');
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
  assert.equal(await fs.readFile(linkedinFile, 'utf8'), 'preserve-linkedin-fixture');
  assert.equal((await automation.accounts()).find(account => account.id === 'instagram').session, 'missing');
});

test('expired LinkedIn login starts fresh while a valid saved login can be verified', async t => {
  const { root } = await fixture(t);
  const platformRegistry = platforms.map(platform => ({ ...platform,
    sessionDirectory: path.join(root, 'sessions', platform.id) }));
  const linkedin = platformRegistry.find(platform => platform.id === 'linkedin');
  await fs.mkdir(linkedin.sessionDirectory, { recursive: true });
  const sessionFile = path.join(linkedin.sessionDirectory, 'session.json');
  const automation = new Automation(root, { platformRegistry });
  const calls = [];
  automation.run = async args => { calls.push(args); return { code: 0 }; };
  const session = expires => JSON.stringify({ cookies: [{ name: 'li_at', domain: '.linkedin.com',
    value: 'fixture-cookie', expires }], origins: [] });

  await fs.writeFile(sessionFile, session(1));
  await automation.connect('linkedin');
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(calls[0].includes('--fresh-login'));
  assert.ok(calls[0].includes('https://www.linkedin.com/company/112565186/admin/dashboard/'));

  await fs.writeFile(sessionFile, session(-1));
  await automation.connect('linkedin');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls[1].includes('--fresh-login'), false);
});

test('an unreadable Instagram session opens a clean login without deleting the saved file', async t => {
  const { root } = await fixture(t);
  const platformRegistry = platforms.map(platform => ({ ...platform,
    sessionDirectory: path.join(root, 'sessions', platform.id) }));
  const instagram = platformRegistry.find(platform => platform.id === 'instagram');
  await fs.mkdir(instagram.sessionDirectory, { recursive: true });
  const sessionFile = path.join(instagram.sessionDirectory, 'session.json');
  await fs.writeFile(sessionFile, 'unreadable-session-fixture');
  const automation = new Automation(root, { platformRegistry });
  let args;
  automation.run = async value => { args = value; return { code: 0 }; };
  await automation.connect('instagram');
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(args.includes('--fresh-login'));
  assert.equal(await fs.readFile(sessionFile, 'utf8'), 'unreadable-session-fixture');
});

test('Instagram publishing validates images and captions before changing posts, while drafts stay editable', async t => {
  const { store } = await fixture(t);
  const [draft] = await store.create(input({ platforms: ['instagram'], text: 'x'.repeat(2300) }), now);
  const photo = { name: 'photo.png', data: png };
  for (const overrides of [
    { images: [] },
    { images: [photo], text: 'x'.repeat(2201) },
    { images: [{ name: 'photo.webp', data: Buffer.from('RIFF0000WEBPfixture').toString('base64') }] },
  ]) await assert.rejects(store.create(input({ platforms: ['instagram'], mode: 'now', ...overrides }), now));
  await assert.rejects(store.update(draft.id, input({ mode: 'schedule', scheduledAt: '2026-10-10T10:00:00Z' }), now));
  assert.equal(store.get(draft.id).folder, draft.folder);
  assert.equal(store.get(draft.id).status, 'draft');
  const updated = await store.update(draft.id, input({ images: [photo], mode: 'now' }), now);
  assert.equal(updated.status, 'queued');
  assert.equal((await store.claimNext(now, ['instagram'])).id, draft.id);
});

test('video drafts keep their attachment when scheduled and serve bytes for playback', async t => {
  const { root } = await fixture(t);
  const app = await createApplication(root, { automation: fakeAutomation(), schedulerEnabled: false });
  const url = await app.start(0);
  t.after(() => app.close());
  const { token } = await (await fetch(url + '/api/state')).json();
  const request = (route, method, body) => fetch(url + route, {
    method, headers: { 'Content-Type': 'application/json', 'X-Socialboss-Token': token },
    body: JSON.stringify(body),
  });
  const bytes = mp4Fixture();
  const video = { name: 'clip.MP4', data: bytes.toString('base64') };
  const draft = input({ platforms: ['instagram'], text: '', video });
  assert.equal((await request('/api/posts', 'POST', { ...draft, images: [{ name: 'a.png', data: png }] })).status, 400);
  assert.equal((await request('/api/posts', 'POST', { ...draft, video: { ...video, data: png } })).status, 400);
  const saved = await request('/api/posts', 'POST', draft);
  assert.equal(saved.status, 201);
  const { posts: [post] } = await saved.json();
  assert.equal(post.text, '');
  assert.equal(post.media[0].kind, 'video');
  assert.deepEqual(post.images, []);
  const mediaUrl = url + post.media[0].url;
  const partial = await fetch(mediaUrl, { headers: { Range: 'bytes=4-7' } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('Content-Type'), 'video/mp4');
  assert.equal(partial.headers.get('Content-Range'), `bytes 4-7/${bytes.length}`);
  assert.equal(await partial.text(), 'ftyp');
  assert.equal((await fetch(mediaUrl, { headers: { Range: `bytes=${bytes.length + 1}-` } })).status, 416);
  const updated = await request(`/api/posts/${post.id}`, 'PATCH', input({
    text: '', mode: 'schedule', scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
    retainedMedia: [post.media[0].filename],
  }));
  assert.equal(updated.status, 200);
  const { post: scheduled } = await updated.json();
  assert.equal(scheduled.status, 'scheduled');
  assert.equal(scheduled.video, post.video);
  assert.deepEqual(Buffer.from(await (await fetch(mediaUrl)).arrayBuffer()), bytes);
});

test('clear session removes only authentication files and preserves posts, receipts and other accounts', async t => {
  const { root, store, automation, sessionFile, platformRegistry } = await sessionFixture(t);
  const sessionDirectory = path.dirname(sessionFile);
  const receipt = path.join(sessionDirectory, 'publications', 'receipt.json');
  await fs.mkdir(path.dirname(receipt));
  await fs.writeFile(receipt, '{"status":"published"}');
  await fs.writeFile(path.join(sessionDirectory, '.session-fixture_123.tmp'), 'partial test session');
  await fs.writeFile(path.join(sessionDirectory, 'notes.txt'), 'Keep this');
  const [post] = await store.create(input(), now);
  assert.equal((await automation.accounts())[0].hasSavedSession, true);
  const clearing = automation.clearSession('linkedin');
  assert.equal(automation.busy.type, 'clearing-session');
  await assert.rejects(automation.connect('linkedin'), error => error.status === 409);
  assert.equal((await clearing).cleared, true);
  await assert.rejects(fs.access(sessionFile), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(sessionDirectory, '.session-fixture_123.tmp')), { code: 'ENOENT' });
  assert.equal(await fs.readFile(receipt, 'utf8'), '{"status":"published"}');
  assert.equal(await fs.readFile(path.join(sessionDirectory, 'notes.txt'), 'utf8'), 'Keep this');
  await fs.access(path.join(platformRegistry[1].sessionDirectory, 'session.json'));
  await fs.access(path.join(root, 'posts', post.folder, 'post.json'));
  assert.equal((await automation.accounts())[0].session, 'missing');
  assert.equal((await automation.accounts())[0].hasSavedSession, false);
  assert.equal(automation.busy, null);
  assert.equal((await automation.clearSession('linkedin')).cleared, true);
  await assert.rejects(automation.clearSession('../linkedin'), error => error.status === 404);
});

test('clearing refuses active browser work and can remove invalid or expired sessions', async t => {
  const { automation, sessionFile } = await sessionFixture(t);
  for (const type of ['login', 'publishing', 'checking', 'clearing-session']) {
    automation.busy = { type };
    await assert.rejects(automation.clearSession('linkedin'), error => error.status === 409);
    await fs.access(sessionFile);
  }
  automation.busy = null;
  for (const contents of ['invalid JSON', JSON.stringify({ cookies: [], origins: [] })]) {
    await fs.writeFile(sessionFile, contents);
    assert.equal((await automation.accounts())[0].hasSavedSession, true);
    await automation.clearSession('linkedin');
    await assert.rejects(fs.access(sessionFile), { code: 'ENOENT' });
  }
});

test('queued posts wait after clearing, survive restart, and resume after reconnection', async t => {
  const { root, store, automation, sessionFile, state, platformRegistry } = await sessionFixture(t);
  const [post] = await store.create(input({ mode: 'now' }), now);
  await automation.clearSession('linkedin');
  const restarted = new Automation(root, { platformRegistry });
  let calls = 0;
  restarted.publish = async () => { calls++; return { status: 'published', postUrl: 'https://www.linkedin.com/feed/update/test/' }; };
  const scheduler = new Scheduler(store, restarted);
  await scheduler.tick(now);
  assert.equal(calls, 0);
  assert.equal(store.get(post.id).status, 'queued');
  await fs.writeFile(sessionFile, state);
  await scheduler.tick(now);
  assert.equal(calls, 1);
  assert.equal(store.get(post.id).status, 'published');
});

test('clear-session endpoint requires a same-origin token and explicit confirmation', async t => {
  const { root, automation, sessionFile } = await sessionFixture(t);
  const app = await createApplication(root, { automation, schedulerEnabled: false });
  const url = await app.start(0); t.after(() => app.close());
  const state = await (await fetch(`${url}/api/state`)).json();
  assert.equal(state.features.clearSession, true);
  assert.equal(state.accounts[0].hasSavedSession, true);
  assert.equal(JSON.stringify(state).includes('test-cookie-not-a-real-login'), false);
  const endpoint = `${url}/api/accounts/linkedin/clear-session`;
  const headers = { 'Content-Type': 'application/json', 'X-Socialboss-Token': state.token };
  assert.equal((await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"confirm":true}' })).status, 403);
  assert.equal((await fetch(endpoint, { method: 'POST', headers: { ...headers, Origin: 'https://example.com' }, body: '{"confirm":true}' })).status, 403);
  assert.equal((await fetch(endpoint, { method: 'POST', headers, body: '{}' })).status, 400);
  await fs.access(sessionFile);
  const result = await fetch(endpoint, { method: 'POST', headers, body: '{"confirm":true}' });
  assert.equal(result.status, 200);
  assert.equal((await result.json()).cleared, true);
  await assert.rejects(fs.access(sessionFile), { code: 'ENOENT' });
  const updated = await (await fetch(`${url}/api/state`)).json();
  assert.equal(updated.accounts[0].session, 'missing');
});

test('each platform gets its own dated JSON, caption and image; group retries are idempotent', async t => {
  const { store } = await fixture(t);
  const requestId = randomUUID();
  const posts = await store.create(input({ requestId, platforms: ['linkedin', 'instagram', 'facebook', 'x'], images: [{ name: '../a.png', data: png }] }), now);
  assert.equal(posts.length, 4);
  assert.equal(new Set(posts.map(post => post.id)).size, 4);
  for (const post of posts) {
    assert.equal(post.date, '2026-09-29');
    assert.match(post.folder, new RegExp(`^2026-09-29/[a-f0-9-]+-${post.platform}$`));
    const json = JSON.parse(await fs.readFile(store.within(`${post.folder}/post.json`), 'utf8'));
    assert.equal(json.text, input().text);
    assert.equal(await fs.readFile(store.within(`${post.folder}/caption.txt`), 'utf8'), input().text);
    assert.deepEqual(await fs.readFile(store.within(`${post.folder}/images/../media/image-01.png`)), Buffer.from(png, 'base64'));
  }
  assert.equal((await store.create(input({ requestId }), now)).length, 4);
  assert.equal(store.list().length, 4);
});

test('schedule date uses selected timezone and each platform is claimed once', async t => {
  const { store } = await fixture(t);
  const scheduledAt = '2026-09-30T20:00:00Z';
  const posts = await store.create(input({ platforms: ['linkedin', 'facebook'], mode: 'schedule', scheduledAt }), now);
  assert.equal(posts[0].date, '2026-10-01');
  assert.equal(posts[1].status, 'scheduled');
  assert.equal(await store.claimNext(now), null);
  const claimed = await Promise.all([store.claimNext(Date.parse(scheduledAt)), store.claimNext(Date.parse(scheduledAt))]);
  assert.equal(claimed.filter(Boolean).length, 2);
  assert.deepEqual(new Set(claimed.map(post => post.platform)), new Set(['linkedin', 'facebook']));
});

test('editing moves the unique folder, updates caption, keeps selected images and survives restart', async t => {
  const { store } = await fixture(t);
  const [post] = await store.create(input({ images: [{ name: 'photo.png', data: png }] }), now);
  const changed = await store.update(post.id, input({ text: 'Revised', mode: 'schedule', scheduledAt: '2026-10-03T09:00:00Z', retainedMedia: ['image-01.png'] }), now);
  assert.equal(changed.folder, `2026-10-03/${post.id}-linkedin`);
  await assert.rejects(fs.access(store.within(post.folder)), { code: 'ENOENT' });
  assert.equal((await fs.readFile(store.within(`${changed.folder}/caption.txt`), 'utf8')), 'Revised');
  assert.equal(changed.media.length, 1);
  const reload = new PostStore(store.root); await reload.initialize();
  assert.equal(reload.get(post.id).text, 'Revised');
  assert.equal(reload.get(post.id).media[0].filename, 'image-01.png');
});

test('editing a failed post keeps the previous failure available after saving a draft', async t => {
  const { store } = await fixture(t);
  const [post] = await store.create(input({ mode: 'now' }), now);
  await store.setStatus(post.id, 'failed', { error: 'Image upload did not complete.' });
  const failed = store.get(post.id);
  const updated = await store.update(post.id, input({ text: 'Revised caption', mode: 'draft' }), now);
  assert.equal(updated.status, 'draft');
  assert.equal(updated.error, null);
  assert.deepEqual(updated.lastFailure, { error: 'Image upload did not complete.', failedAt: failed.updatedAt });
  const restart = new PostStore(store.root); await restart.initialize();
  assert.equal(restart.get(post.id).lastFailure.error, 'Image upload did not complete.');
});

test('invalid input and paths are rejected before posts are created', async t => {
  const { store } = await fixture(t);
  for (const overrides of [{ text: '' }, { platforms: {} }, { platforms: ['unknown'] }, { mode: 'schedule', scheduledAt: new Date(now - 1).toISOString() }, { timezone: 'not-a-zone' }, { images: [{ name: 'photo.png', data: Buffer.from('<script>').toString('base64') }] }]) {
    await assert.rejects(store.create(input(overrides), now), error => error.status === 400);
  }
  assert.throws(() => store.within('../session.json'));
  assert.equal(store.list().length, 0);
});

test('scheduler publishes a due record once and excludes cancelled posts', async t => {
  const { store } = await fixture(t);
  const [post] = await store.create(input({ mode: 'now' }), now);
  const [cancelled] = await store.create(input({ mode: 'now', text: 'Cancel me' }), now);
  await store.cancel(cancelled.id);
  const automation = fakeAutomation();
  const scheduler = new Scheduler(store, automation);
  await Promise.all([scheduler.tick(now), scheduler.tick(now)]);
  await scheduler.tick(now);
  assert.equal(automation.calls, 1);
  assert.equal(store.get(post.id).status, 'published');
  assert.equal(store.get(cancelled.id).status, 'cancelled');
  await assert.rejects(store.update(post.id, input(), now), error => error.status === 409);
});

test('interrupted publishing is never automatically retried after restart', async t => {
  const { store } = await fixture(t);
  const [post] = await store.create(input({ mode: 'now' }), now);
  await store.claimNext(now);
  const reload = new PostStore(store.root); await reload.initialize(); await reload.recover();
  assert.equal(reload.get(post.id).status, 'needs_attention');
  const automation = fakeAutomation(); await new Scheduler(reload, automation).tick(now);
  assert.equal(automation.calls, 0);
});

test('worker reserves the browser during disk operations and handles uncertain failures', async t => {
  const { store } = await fixture(t);
  const [post] = await store.create(input({ mode: 'now' }), now);
  const automation = fakeAutomation();
  automation.publish = async () => { throw new Error('Simulated interruption'); };
  const scheduler = new Scheduler(store, automation);
  const tick = scheduler.tick(now);
  assert.equal(automation.busy.type, 'checking');
  await tick;
  assert.equal(store.get(post.id).status, 'needs_attention');
  assert.equal(automation.busy, null);
});

test('HTTP creates and serves posts while rejecting foreign origins, missing tokens and private paths', async t => {
  const { root } = await fixture(t);
  const app = await createApplication(root, { automation: fakeAutomation(), schedulerEnabled: false });
  const url = await app.start(0); t.after(() => app.close());
  const state = await (await fetch(`${url}/api/state`)).json();
  assert.ok(state.token);
  assert.equal(JSON.stringify(state.accounts).includes('cookies'), false);
  const headers = { 'Content-Type': 'application/json', 'X-Socialboss-Token': state.token };
  assert.equal((await fetch(`${url}/api/posts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
  assert.equal((await fetch(`${url}/api/posts`, { method: 'POST', headers: { ...headers, Origin: 'https://example.com' }, body: '{}' })).status, 403);
  const response = await fetch(`${url}/api/posts`, { method: 'POST', headers, body: JSON.stringify(input({ images: [{ name: 'test.png', data: png }] })) });
  assert.equal(response.status, 201);
  const post = (await response.json()).posts[0];
  const image = await fetch(`${url}${post.media[0].url}`);
  assert.equal(image.status, 200); assert.equal(image.headers.get('content-type'), 'image/png');
  for (const route of ['/api/accounts/linkedin/session.json', '/lib/platforms.js', '/session.json', `/api/posts/${post.id}/media/session.json`]) {
    assert.equal((await fetch(`${url}${route}`)).status, 404);
  }
  const record = await (await fetch(`${url}/api/posts/${post.id}/json`)).json();
  assert.equal(record.text, input().text);
  const cancelled = await fetch(`${url}/api/posts/${post.id}/cancel`, { method: 'POST', headers });
  assert.equal((await cancelled.json()).post.status, 'cancelled');
});


test('X login dispatch, cookie validation and clearing are isolated', async t => {
  const { root } = await fixture(t);
  const platformRegistry = platforms.map(platform => ({ ...platform,
    sessionDirectory: path.join(root, 'sessions', platform.id) }));
  const automation = new Automation(root, { platformRegistry });
  const x = platformRegistry.find(platform => platform.id === 'x');
  const instagram = platformRegistry.find(platform => platform.id === 'instagram');
  for (const platform of [x, instagram]) await fs.mkdir(platform.sessionDirectory, { recursive: true });
  const file = path.join(x.sessionDirectory, 'session.json');
  const other = path.join(instagram.sessionDirectory, 'session.json');
  await fs.writeFile(other, 'preserve-instagram');
  for (const [domain, expires, expected] of [['.x.com', -1, 'saved'], ['.notx.com', -1, 'expired'], ['.x.com', 1, 'expired']]) {
    await fs.writeFile(file, JSON.stringify({ cookies: [{ name: 'auth_token', value: 'fixture-x-token', domain, expires }], origins: [] }));
    const account = (await automation.accounts()).find(account => account.id === 'x');
    assert.equal(account.login, true);
    assert.equal(account.publishing, true);
    assert.equal(account.session, expected);
    assert.equal(JSON.stringify(account).includes('fixture-x-token'), false);
  }
  let args;
  automation.run = async values => { args = values; return { code: 0 }; };
  await automation.connect('x');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(args.slice(0, 3), ['login', '--platform', 'x']);
  assert.ok(args.includes(x.sessionDirectory));
  await automation.clearSession('x');
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
  assert.equal(await fs.readFile(other, 'utf8'), 'preserve-instagram');
});


test('X pasted cookies normalize safely and preserve existing sessions on invalid import', async t => {
  assert.equal(parseXCookies('auth_token=fixture; ct0=csrf').cookies.length, 2);
  assert.equal(parseXCookies(JSON.stringify([{ name: 'auth_token', value: 'fixture', domain: '.x.com', sameSite: 'no_restriction', session: true }])).cookies[0].sameSite, 'None');
  for (const text of ['{}', 'ct0=only', 'auth_token=', '[{"name":"auth_token","value":"fixture","domain":".evil.com"}]', '[{"name":"auth_token","value":"fixture","expires":1}]']) {
    assert.throws(() => parseXCookies(text));
  }
  const { root } = await fixture(t);
  const platformRegistry = platforms.map(p => ({ ...p, sessionDirectory: path.join(root, p.id) }));
  const automation = new Automation(root, { platformRegistry });
  await automation.importXCookies('auth_token=fixture; ct0=csrf');
  const file = path.join(root, 'x', 'session.json');
  const before = await fs.readFile(file, 'utf8');
  await assert.rejects(automation.importXCookies('invalid'));
  assert.equal(await fs.readFile(file, 'utf8'), before);
  automation.busy = { type: 'login' };
  await assert.rejects(automation.importXCookies('auth_token=replacement'), { status: 409 });
  automation.busy = null;
  const app = await createApplication(root, { automation, schedulerEnabled: false });
  const url = await app.start(0);
  t.after(() => app.close());
  const state = await (await fetch(url + '/api/state')).json();
  const route = url + '/api/accounts/x/import-cookies';
  assert.equal((await fetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cookies: 'auth_token=fixture' }) })).status, 403);
  const result = await fetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Socialboss-Token': state.token }, body: JSON.stringify({ cookies: 'auth_token=replacement' }) });
  assert.equal(result.status, 200);
  assert.equal((await result.text()).includes('replacement'), false);
  await automation.clearSession('x');
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
});


test('X publishing validates captions and photo count before queueing', async t => {
  const { store } = await fixture(t);
  const [post] = await store.create(input({ platforms: ['x'], mode: 'now' }), now);
  assert.equal(post.status, 'queued');
  await assert.rejects(store.create(input({ platforms: ['x'], mode: 'now', text: 'a'.repeat(281) }), now));
  await assert.rejects(store.create(input({ platforms: ['x'], mode: 'now', images: Array.from({length: 5}, () => ({name:'a.png',data:png})) }), now));
});


test('Facebook connects and clears its isolated session with publishing available', async t => {
  const { root } = await fixture(t);
  const platformRegistry = platforms.map(p => ({ ...p, sessionDirectory: path.join(root, p.id) }));
  const automation = new Automation(root, { platformRegistry });
  const file = path.join(root, 'facebook', 'session.json');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ cookies: [{name:'c_user',value:'fixture',domain:'.facebook.com',expires:-1}], origins:[] }));
  const account = (await automation.accounts()).find(p => p.id === 'facebook');
  assert.equal(account.login, true);
  assert.equal(account.publishing, true);
  assert.equal(account.session, 'saved');
  let args;
  automation.run = async values => { args=values; return {code:0}; };
  await automation.connect('facebook');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(args.slice(0,3), ['login','--platform','facebook']);
  await automation.clearSession('facebook');
  await assert.rejects(fs.access(file), {code:'ENOENT'});
});
