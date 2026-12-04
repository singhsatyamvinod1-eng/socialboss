import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApplication } from '../server.js';
import { Automation } from '../lib/automation.js';

test('X recovery verifies before enabling an explicit draft retry, and never requeues automatically', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-publish-recovery-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('socialboss-publish-recovery-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  let verification = 'not_found', calls = 0;
  const automation = { busy: null, accounts: async () => [], verifyPublication: async (post, folder, { prepareRetry }) => {
    calls++;
    assert.equal(post.platform, 'x');
    assert.ok(folder.startsWith(root));
    if (verification === 'published') return { status: 'published', postUrl: 'https://x.com/me/status/123', publishedAt: '2026-11-10T14:35:00Z' };
    return { status: prepareRetry ? 'retry_prepared' : verification };
  } };
  const app = await createApplication(root, { automation, schedulerEnabled: false, offlineByDefault: false });
  const url = await app.start(0); t.after(() => app.close());
  const [post] = await app.store.create({ requestId: randomUUID(), platforms: ['x'], text: 'testing', mode: 'draft', timezone: 'Asia/Kolkata' });
  await app.store.setStatus(post.id, 'needs_attention', { error: 'Unconfirmed' });
  const { token } = await (await fetch(url + '/api/state')).json();
  const request = (action, body, authorized = true) => fetch(`${url}/api/posts/${post.id}/${action}`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(authorized ? { 'X-Socialboss-Token': token } : {}) }, body: JSON.stringify(body) });
  assert.equal((await request('verify-publication', {}, false)).status, 403);
  assert.equal((await request('prepare-retry', { confirm: true })).status, 409);
  assert.equal((await (await request('verify-publication', {})).json()).status, 'not_found');
  assert.equal(app.store.get(post.id).status, 'needs_attention');
  assert.equal(app.store.get(post.id).publicationCheck.submissionError, 'Unconfirmed');
  assert.equal((await request('prepare-retry', {})).status, 409);
  assert.equal((await (await request('prepare-retry', { confirm: true })).json()).post.status, 'draft');
  assert.equal(app.store.get(post.id).mode, 'draft');
  assert.equal(await app.store.claimNext(Date.now()), null);
  assert.equal(calls, 2);
  await app.store.setStatus(post.id, 'needs_attention');
  verification = 'published';
  const result = await (await request('verify-publication', {})).json();
  assert.equal(result.post.status, 'published');
  assert.equal(result.post.postUrl, 'https://x.com/me/status/123');
});

test('claiming a new attempt clears the previous X check before publishing', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-publish-claim-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('socialboss-publish-claim-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  const app = await createApplication(root, { schedulerEnabled: false, offlineByDefault: false });
  const [post] = await app.store.create({ requestId: randomUUID(), platforms: ['x'], text: 'testing', mode: 'now', timezone: 'Asia/Kolkata' });
  await app.store.setStatus(post.id, 'queued', { publicationCheck: { status: 'retry_prepared', submissionError: 'old attempt' } });
  const claimed = await app.store.claimNext(Date.now(), ['x']);
  assert.equal(claimed.status, 'publishing');
  assert.equal(claimed.publicationCheck, null);
});

test('Instagram link recovery unlocks comments for a confirmed post without publishing again', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-link-recovery-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('socialboss-link-recovery-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  const automation = new Automation(root, { platformRegistry: [{ id: 'instagram', sessionDirectory: root }] });
  automation.accounts = async () => [{ id: 'instagram', session: 'saved' }];
  let calls = 0, output = 'https://instagram.com.example/p/post/';
  automation.run = async (args, module) => {
    calls++;
    assert.equal(module, 'linkedin_automation.instagram_link_cli');
    assert.equal(args.at(-1), path.join(root, 'posts', post.folder, 'post.json'));
    return { code: 0, output };
  };
  const app = await createApplication(root, { automation, schedulerEnabled: false, offlineByDefault: false });
  const url = await app.start(0); t.after(() => app.close());
  const [post] = await app.store.create({
    requestId: randomUUID(), platforms: ['instagram'], text: 'testing', mode: 'draft', timezone: 'Asia/Kolkata',
    images: [{ name: 'photo.png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jVMkAAAAASUVORK5CYII=' }],
  });
  const { token } = await (await fetch(url + '/api/state')).json();
  const base = `${url}/api/posts/${post.id}`;
  const recover = (authorized = true) => fetch(`${base}/recover-link`, { method: 'POST',
    headers: authorized ? { 'X-Socialboss-Token': token } : {} });
  assert.equal((await recover(false)).status, 403);
  assert.equal((await recover()).status, 409);
  assert.equal(calls, 0);

  const publishedAt = '2026-11-10T14:30:14Z';
  await app.store.setStatus(post.id, 'published', { publishedAt });
  assert.equal((await recover()).status, 422);
  assert.equal(app.store.get(post.id).postUrl, null);
  output = 'https://www.instagram.com/p/post/';
  const result = await (await recover()).json();
  assert.equal(result.post.postUrl, output);
  assert.equal(result.post.publishedAt, publishedAt);
  assert.equal(result.post.status, 'published');
  assert.equal((await fetch(`${base}/engagement`)).status, 200);
  assert.equal((await recover()).status, 200);
  assert.equal(calls, 2);
});
