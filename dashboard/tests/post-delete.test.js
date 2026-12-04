import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PostStore } from '../lib/store.js';

test('deleting a saved post removes its folder and record, including after restart', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-post-delete-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('socialboss-post-delete-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  const store = new PostStore(root);
  await store.initialize();
  const [post] = await store.create({ text: 'A saved draft', platforms: ['linkedin'], mode: 'draft' });
  const folder = store.within(post.folder);
  assert.equal((await fs.stat(folder)).isDirectory(), true);
  await store.remove(post.id);
  assert.deepEqual(store.list(), []);
  await assert.rejects(fs.stat(folder), { code: 'ENOENT' });
  const restarted = new PostStore(root);
  await restarted.initialize();
  assert.deepEqual(restarted.list(), []);
});

test('an in-progress publication cannot be deleted', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-post-delete-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('socialboss-post-delete-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  const store = new PostStore(root);
  await store.initialize();
  const [post] = await store.create({ text: 'Publishing', platforms: ['linkedin'], mode: 'draft' });
  await store.setStatus(post.id, 'publishing');
  await assert.rejects(store.remove(post.id), { status: 409 });
  assert.equal((await fs.stat(store.within(post.folder))).isDirectory(), true);
  assert.equal(store.get(post.id).status, 'publishing');
});
