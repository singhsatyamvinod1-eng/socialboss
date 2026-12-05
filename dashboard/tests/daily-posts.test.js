import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { indiaClock, loadItem, runDaily } from '../../scripts/daily-posts.mjs';

const image = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000b49444154789c636000020000050001a5f645400000000049454e44ae426082', 'hex');

test('daily content validates all four captions before it can queue', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-daily-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const folder = path.join(root, '001');
  await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, 'photo.png'), image);
  await fs.writeFile(path.join(folder, 'caption.txt'), 'A'.repeat(281));
  await assert.rejects(loadItem(root, '001'), /x caption is over 280/);
  await fs.writeFile(path.join(folder, 'x.txt'), 'Short X caption');
  const item = await loadItem(root, '001');
  assert.equal(item.captions.x, 'Short X caption');
  assert.equal(item.captions.instagram.length, 281);
});

test('queues once per day, then advances to the next folder', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-daily-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const contentDir = path.join(root, 'content');
  const stateFile = path.join(root, 'state.json');
  for (const slug of ['001', '002']) {
    const folder = path.join(contentDir, slug);
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, 'photo.png'), image);
    await fs.writeFile(path.join(folder, 'caption.txt'), `Caption ${slug}`);
  }
  const posts = [];
  const server = http.createServer(async (request, response) => {
    response.setHeader('content-type', 'application/json');
    if (request.url === '/api/state') {
      response.end(JSON.stringify({ token: 'test', offline: false, scheduler: 'running',
        accounts: ['instagram', 'facebook', 'linkedin', 'x'].map(id => ({ id, session: 'saved' })) }));
      return;
    }
    let body = '';
    for await (const chunk of request) body += chunk;
    const post = JSON.parse(body);
    posts.push(post);
    response.end(JSON.stringify({ posts: [{ platform: post.platforms[0] }] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const first = new Date('2026-12-05T04:30:00Z');
  assert.deepEqual(indiaClock(first), { date: '2026-12-05', hour: 10 });
  await runDaily({ contentDir, stateFile, baseUrl, now: first });
  await runDaily({ contentDir, stateFile, baseUrl, now: first });
  assert.equal(posts.length, 4);
  assert.equal(new Set(posts.map(post => post.requestId)).size, 4);
  await runDaily({ contentDir, stateFile, baseUrl, now: new Date('2026-12-06T04:30:00Z') });
  assert.equal(posts.length, 8);
  assert.equal(posts[4].text, 'Caption 002');
});
