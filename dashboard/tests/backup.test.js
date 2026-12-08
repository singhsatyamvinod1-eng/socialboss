import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ContentBackup, maxBackupBytes } from '../lib/backup.js';
import { PostStore, writeJson } from '../lib/store.js';
import { createApplication } from '../server.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==';
const stamp = '2026-12-04T10:00:00.000Z';
const digest = data => createHash('sha256').update(data).digest('hex');
const entry = (name, value) => {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
  return { path: name, data: bytes.toString('base64'), sha256: digest(bytes) };
};
const archive = files => ({ format: 'socialboss-backup', version: 1, createdAt: stamp, files });

async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-backup-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('socialboss-backup-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  return root;
}
async function populated(t) {
  const root = await temporary(t), store = new PostStore(path.join(root, 'posts'));
  await store.initialize();
  const [post] = await store.create({ text: 'Saved content', platforms: ['instagram'], mode: 'draft',
    images: [{ name: 'image.png', data: png }] }, Date.parse(stamp));
  await store.setStatus(post.id, 'scheduled', { mode: 'schedule', scheduledAt: '2099-12-04T10:00:00.000Z' });
  await writeJson(path.join(root, 'feed-replies', 'settings.json'), { hashtags: ['banking'], autoEnabled: true, autoRepliesPerCycle: 3, autoIntervalMinutes: 20 });
  await writeJson(path.join(root, 'feed-replies', 'last-run.json'), { id: 'run', status: 'running', startedAt: stamp, items: [] });
  await writeJson(path.join(root, 'analytics', 'auto-sync.json'), { enabled: true, intervalMinutes: 20, nextAt: stamp });
  await writeJson(path.join(root, 'analytics', 'social-metrics.json'), { records: [] });
  await writeJson(path.join(root, 'comment-history', 'state.json'), { followups: { enabled: true, nextAt: stamp } });
  await writeJson(path.join(root, '.assistant', 'brand.json'), { name: 'Fixture brand', about: 'Our work', tone: 'Clear', rules: '', updatedAt: stamp });
  await writeJson(path.join(root, '.assistant', 'prompts.json'), { schemaVersion: 1, prompts: [
    { id: '21a71111-1111-4111-8111-111111111111', title: 'Explain results', prompt: 'Explain my latest results in simple terms.', createdAt: stamp },
  ] });
  return { root, store, post };
}

test('backup exports content/media/settings but excludes sessions, credentials and temporary jobs', async t => {
  const { root, post } = await populated(t);
  for (const name of ['.outlook/token.json', '.socialboss-phone.json', 'feed-replies/session.json', 'feed-replies/abc.request.json']) {
    await writeJson(path.join(root, name), { accessToken: 'private-fixture-token' });
  }
  const result = await new ContentBackup(root).export();
  assert.ok(result.files.some(file => file.path === `posts/${post.folder}/media/image-01.png`));
  assert.ok(result.files.some(file => file.path === 'feed-replies/settings.json'));
  assert.ok(result.files.some(file => file.path === '.assistant/brand.json'));
  assert.ok(result.files.some(file => file.path === '.assistant/prompts.json'));
  assert.equal(JSON.stringify(result).includes('private-fixture-token'), false);
  assert.equal(result.files.some(file => /session|request|outlook|phone/.test(file.path)), false);
});

test('preview then restore preserves media while pending posts become drafts and schedules turn off', async t => {
  const source = await populated(t), target = await temporary(t);
  const data = await new ContentBackup(source.root).export();
  let loaded;
  const restore = new ContentBackup(target, { onRestore: records => { loaded = records; } });
  const preview = await restore.preview(data);
  assert.equal(preview.postCount, 1);
  assert.equal(preview.conflictCount, 0);
  assert.equal(preview.canRestore, true);
  assert.equal(preview.requiresOffline, true);
  const result = await restore.restore(data, { confirm: true });
  assert.equal(result.drafts, 1);
  const post = loaded.get(`posts/${source.post.folder}/post.json`);
  assert.equal(post.status, 'draft'); assert.equal(post.mode, 'draft'); assert.equal(post.scheduledAt, null);
  assert.equal(loaded.get('feed-replies/settings.json').autoEnabled, false);
  assert.equal(loaded.get('analytics/auto-sync.json').enabled, false);
  assert.equal(loaded.get('comment-history/state.json').followups.enabled, false);
  assert.equal(loaded.get('comment-history/state.json').followups.paused, true);
  assert.equal(loaded.get('feed-replies/last-run.json').status, 'interrupted');
  assert.equal(loaded.get('.assistant/brand.json').name, 'Fixture brand');
  assert.equal(loaded.get('.assistant/prompts.json').prompts[0].title, 'Explain results');
  assert.deepEqual(await fs.readFile(path.join(target, 'posts', source.post.folder, 'media/image-01.png')), Buffer.from(png, 'base64'));
});

test('restore requires exact fresh preview, confirmation, offline mode and idle worker', async t => {
  const root = await temporary(t), data = archive([entry('analytics/social-metrics.json', { records: [] })]);
  let offline = true, idle = true, now = Date.parse(stamp);
  const service = new ContentBackup(root, { isOffline: () => offline, isIdle: () => idle, now: () => now });
  await assert.rejects(service.restore(data), /Confirm/);
  await assert.rejects(service.restore(data, { confirm: true }), /Preview/);
  await service.preview(data);
  offline = false;
  await assert.rejects(service.restore(data, { confirm: true }), /Offline mode/);
  offline = true; idle = false;
  await assert.rejects(service.restore(data, { confirm: true }), /current task/);
  idle = true;
  await assert.rejects(service.restore({ ...data, createdAt: '2026-12-04T10:01:00Z' }, { confirm: true }), /Preview/);
  now += 11 * 60_000;
  await assert.rejects(service.restore(data, { confirm: true }), /Preview/);
  assert.equal(service.busy, false);
});

test('conflicts are previewed and rechecked without overwriting existing files', async t => {
  const root = await temporary(t), data = archive([entry('analytics/social-metrics.json', { records: [] })]);
  const service = new ContentBackup(root);
  await service.preview(data);
  await writeJson(path.join(root, 'analytics/social-metrics.json'), { records: [{ source: 'Existing content' }] });
  await assert.rejects(service.restore(data, { confirm: true }), /conflicts/);
  const preview = await service.preview(data);
  assert.equal(preview.conflictCount, 1); assert.equal(preview.canRestore, false);
  assert.match(await fs.readFile(path.join(root, 'analytics/social-metrics.json'), 'utf8'), /Existing content/);
});

test('backup rejects traversal, private fields, bad hashes, duplicate paths and unsupported versions', async t => {
  const service = new ContentBackup(await temporary(t));
  for (const name of ['../private.json', 'analytics/../../private.json', 'C:/secret.json', 'analytics\\social-metrics.json', '.socialboss-phone.json', 'feed-replies/session.json']) {
    await assert.rejects(service.preview(archive([entry(name, { records: [] })])), /not allowed/);
  }
  await assert.rejects(service.preview(archive([entry('feed-replies/settings.json', { hashtags: [], accessToken: 'secret' })])), /credentials/);
  await assert.rejects(service.preview(archive([entry('.assistant/brand.json', { name: 'x'.repeat(81), about: '', tone: '', rules: '', updatedAt: stamp })])), /brand settings/);
  await assert.rejects(service.preview(archive([entry('.assistant/brand.json', { name: 'Brand', about: '', tone: '', rules: '', updatedAt: stamp, conversation: 'Not backed up' })])), /brand settings/);
  const prompt = { id: '21a71111-1111-4111-8111-111111111111', title: 'Explain results', prompt: 'Explain results.', createdAt: stamp };
  for (const prompts of [[prompt, prompt], [{ ...prompt, prompt: ' ' }], [{ ...prompt, prompt: 'x'.repeat(2001) }],
    [{ ...prompt, title: 'bad\u0000title' }], [{ ...prompt, secret: 'Unexpected property' }]]) {
    await assert.rejects(service.preview(archive([entry('.assistant/prompts.json', { schemaVersion: 1, prompts })])), /saved AI prompts/);
  }
  const valid = entry('analytics/social-metrics.json', { records: [] });
  await assert.rejects(service.preview(archive([valid, valid])), /duplicate/);
  await assert.rejects(service.preview(archive([{ ...valid, sha256: '0'.repeat(64) }])), /integrity/);
  await assert.rejects(service.preview({ ...archive([valid]), version: 2 }), /supported/);
  await assert.rejects(service.preview({ ...archive([valid]), padding: 'x'.repeat(maxBackupBytes) }), { status: 413 });
});

test('backup rejects malformed records, duplicate post IDs, missing media and broken media signatures', async t => {
  const { root, post } = await populated(t), data = await new ContentBackup(root).export();
  const target = new ContentBackup(await temporary(t));
  const manifest = data.files.find(file => file.path.endsWith('/post.json'));
  const duplicate = { ...manifest, path: manifest.path.replace('2026-12-04', '2026-12-05') };
  const duplicatePost = JSON.parse(Buffer.from(duplicate.data, 'base64'));
  duplicatePost.folder = duplicatePost.folder.replace('2026-12-04', '2026-12-05');
  await assert.rejects(target.preview({ ...data, files: [...data.files, entry(duplicate.path, duplicatePost)] }), /duplicate post IDs/);
  await assert.rejects(target.preview({ ...data, files: data.files.filter(file => !file.path.includes('/media/')) }), /missing media/);
  const bad = entry(`posts/${post.folder}/media/image-01.png`, Buffer.from('not an image'));
  await assert.rejects(target.preview({ ...data, files: data.files.map(file => file.path === bad.path ? bad : file) }), /Invalid media/);
  await assert.rejects(target.preview(archive([entry('analytics/social-metrics.json', { records: 'wrong' })])), /Invalid analytics/);
});

test('restore rejects symbolic directory links and rolls back only newly-created files on failure', async t => {
  const root = await temporary(t), outside = await temporary(t), data = archive([entry('analytics/social-metrics.json', { records: [] })]);
  await fs.symlink(outside, path.join(root, 'analytics'), 'junction');
  await assert.rejects(new ContentBackup(root).preview(data), /symbolic/);
  const target = await temporary(t);
  await fs.writeFile(path.join(target, 'existing.txt'), 'Keep this');
  const failing = new ContentBackup(target, { onRestore: () => { throw new Error('Fixture reload failed'); } });
  await failing.preview(data);
  await assert.rejects(failing.restore(data, { confirm: true }), /Fixture reload/);
  await assert.rejects(fs.stat(path.join(target, 'analytics/social-metrics.json')), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(target, 'existing.txt'), 'utf8'), 'Keep this');
  assert.equal(failing.busy, false);
});

test('HTTP backup routes enforce token/offline/preview and refresh cached posts after restore', async t => {
  const source = await populated(t), target = await temporary(t), data = await new ContentBackup(source.root).export();
  const automation = { busy: null, accountResult: null, accounts: async () => [], publish: async () => { throw new Error('Must never publish'); } };
  const app = await createApplication(target, { automation, schedulerEnabled: false });
  const url = await app.start(0);
  t.after(() => app.close());
  const state = await (await fetch(url + '/api/state')).json();
  assert.equal(state.features.backup, true);
  const send = (route, body, auth = true) => fetch(url + route, { method: 'POST', headers: {
    'Content-Type': 'application/json', ...(auth ? { 'X-Socialboss-Token': state.token } : {}) }, body: JSON.stringify(body) });
  assert.equal((await send('/api/backup/preview', { backup: data }, false)).status, 403);
  assert.equal((await send('/api/backup/restore', { backup: data, confirm: true })).status, 409);
  const preview = await send('/api/backup/preview', { backup: data });
  assert.equal(preview.status, 200); assert.equal((await preview.json()).postCount, 1);
  app.feedReplies.settings.autoEnabled = true;
  const scheduled = await send('/api/backup/restore', { backup: data, confirm: true });
  assert.equal(scheduled.status, 409);
  assert.match((await scheduled.json()).error, /Turn off automatic replies/);
  app.feedReplies.settings.autoEnabled = false;
  const restored = await send('/api/backup/restore', { backup: data, confirm: true });
  assert.equal(restored.status, 200, await restored.text());
  const current = await (await fetch(url + '/api/state')).json();
  assert.equal(current.posts.length, 1); assert.equal(current.posts[0].status, 'draft');
  assert.equal(current.feedSettings.autoEnabled, false); assert.equal(current.analytics.autoSync.enabled, false);
  const exported = await fetch(url + '/api/backup/export');
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('Content-Disposition'), /socialboss-backup/);
  assert.equal((await exported.json()).format, 'socialboss-backup');
});
