import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { resetLocalData } from '../reset-local-data.js';

test('local account reset clears old records but keeps confirmed current comments and sessions', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-reset-'));
  const current = 'a'.repeat(64), old = 'b'.repeat(64);
  const write = async (relative, value = '{}') => {
    const file = path.join(root, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, value);
  };
  try {
    await write('posts/2026-11-10/post/post.json');
    await write('posts/welcome/published.json');
    await write('analytics/post-metrics.json');
    await write('analytics/collection-history.jsonl');
    await write('comment-history/entries/' + current + '.json', JSON.stringify({ id: current, status: 'confirmed', reference: { author: 'idsspl_official' } }));
    await write('comment-history/entries/' + old + '.json', JSON.stringify({ id: old, status: 'confirmed', reference: { author: 'old_account' } }));
    await write('comment-history/samples/' + old + '/sample.json');
    await write('feed-replies/receipts/' + current + '.json');
    await write('feed-replies/receipts/' + old + '.json');
    await write('feed-replies/settings.json', '{"autoEnabled":true}');
    await write('sessions/instagram/cookies.json', '{"saved":true}');
    await write('.socialboss-reset-local-data.json', JSON.stringify({ version: 1, scope: 'posts-analytics-and-old-comments', keepCommentIds: [current] }));
    assert.equal(await resetLocalData(root), true);
    assert.equal((await fs.readdir(path.join(root, 'posts'))).length, 0);
    assert.deepEqual(await fs.readdir(path.join(root, 'analytics')), []);
    assert.deepEqual(await fs.readdir(path.join(root, 'comment-history', 'entries')), [current + '.json']);
    assert.deepEqual(await fs.readdir(path.join(root, 'feed-replies', 'receipts')), [current + '.json']);
    assert.equal(JSON.parse(await fs.readFile(path.join(root, 'sessions/instagram/cookies.json'))).saved, true);
    assert.equal(JSON.parse(await fs.readFile(path.join(root, 'feed-replies/settings.json'))).autoEnabled, true);
    assert.equal(await resetLocalData(root), false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
