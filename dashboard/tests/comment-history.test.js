import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CommentHistory } from '../lib/comment-history.js';
import { createApplication } from '../server.js';

const id = 'a'.repeat(64);
const reference = { platformCommentId: '12345', author: 'me', commentUrl: 'https://www.instagram.com/p/test/c/12345/' };
const record = { post: { platform: 'instagram', postUrl: 'https://www.instagram.com/p/test/', text: 'Post #dance' },
  target: { author: 'Alice', text: 'Lovely!' }, text: 'Thanks!', status: 'confirmed', sentComment: reference };
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-history-test-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('socialboss-history-test-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  let time = Date.parse('2026-10-07T00:00:00Z');
  const calls = [];
  const automation = { busy: null, accounts: async () => [{ id: 'instagram', session: 'saved' }],
    platform: () => ({ sessionDirectory: path.join(root, 'session') }),
    async run(args, module) {
      assert.equal(module, 'linkedin_automation.comment_history_cli');
      const job = JSON.parse(await fs.readFile(args[1], 'utf8')); calls.push(job);
      await fs.writeFile(job.resultFile, JSON.stringify(job.action === 'delete'
        ? { status: 'confirmed', message: 'Deleted.' }
        : job.action === 'locate' ? { status: 'found', reference }
        : { status: 'confirmed', observations: job.entries.map(entry => ({ id: entry.id, status: 'found', likes: 3,
          reference, replies: [{ id: 'r1', text: 'Love it', author: 'Bob' }], replyCount: 1, partial: true })) }));
      return { code: 0 };
    } };
  const history = new CommentHistory(root, automation, { now: () => time }); await history.initialize();
  return { root, history, automation, calls, setTime: value => { time = Date.parse(value); } };
}

test('history keeps independent measurement samples, deltas and failed-check evidence across restart', async t => {
  const { history, root, automation } = await fixture(t);
  await history.record(id, record);
  await history.observe(id, { id, status: 'found', likes: 2, replies: [{ id: 'r1', author: 'Alice', text: 'First' }], reference });
  const delta = await history.observe(id, { id, status: 'found', likes: 5, replies: [{ id: 'r1' }, { id: 'r2' }], reference });
  assert.deepEqual(delta, { likeChange: 3, newReplies: 1 });
  await history.observe(id, { status: 'unavailable', message: 'Hidden' });
  assert.equal(history.get(id).latest.likes, 5);
  assert.equal(history.get(id).sampleCount, 3);
  const restarted = new CommentHistory(root, automation); await restarted.initialize();
  const exported = await restarted.export();
  assert.equal(exported.entries[0].text, record.text);
  assert.equal(exported.samples.length, 3);
  assert.equal(new Set(exported.samples.map(sample => sample.id)).size, 3);
  assert.ok(exported.samples.every(sample => sample.commentId === id));
});

test('targeted verification recovers a missing reference without deleting or replacing saved metrics', async t => {
  const { history, calls, automation } = await fixture(t);
  await history.record(id, { ...record, status: 'needs_attention', sentComment: null });
  await history.observe(id, { status: 'found', likes: 7 });
  await assert.rejects(history.delete(id), /verify the exact comment/i);
  automation.busy = { type: 'feed-replies' };
  await assert.rejects(history.locate(id), { status: 409 });
  automation.busy = null;
  assert.equal((await history.locate(id)).status, 'found');
  assert.deepEqual(calls.map(call => call.action), ['locate']);
  assert.equal(history.get(id).latest.likes, 7);
  assert.equal(history.get(id).sampleCount, 1);
  assert.equal(history.get(id).reference.platformCommentId, reference.platformCommentId);
  assert.equal(history.get(id).deletedAt, null);
});

test('morning checks start after 6 AM India time once per day and survive tabs and restarts', async t => {
  const { history, root, automation, calls, setTime } = await fixture(t);
  await history.record(id, record);
  assert.equal((await history.startCheck({ automatic: true })).reason, 'before_morning');
  setTime('2026-10-07T00:30:00Z');
  assert.equal((await history.startCheck({ automatic: true })).started, true);
  assert.equal((await history.startCheck({ automatic: true })).started, false);
  await history.task;
  assert.equal(history.state().summary.likes, 3);
  const restarted = new CommentHistory(root, automation, { now: () => Date.parse('2026-10-07T06:00:00Z') });
  await restarted.initialize();
  assert.equal((await restarted.startCheck({ automatic: true })).reason, 'already_checked');
  setTime('2026-10-08T00:30:00Z');
  await history.startCheck({ automatic: true }); await history.task;
  assert.equal(calls.length, 2);
});

test('busy/disconnected checks defer without consuming the daily check', async t => {
  const { history, automation, setTime } = await fixture(t);
  await history.record(id, record); setTime('2026-10-07T01:00:00Z');
  automation.busy = { type: 'login' };
  assert.equal((await history.startCheck({ automatic: true })).deferred, true);
  await assert.rejects(history.startCheck(), { status: 409 });
  automation.busy = null; automation.accounts = async () => [];
  assert.equal((await history.startCheck({ automatic: true })).deferred, true);
  assert.equal(history.meta.lastAutoDate, null);
  assert.equal(automation.busy, null);
});

test('deletion retains history and samples; uncertain deletion cannot be repeated', async t => {
  const { history, calls, automation } = await fixture(t);
  await history.record(id, record); await history.observe(id, { status: 'found', likes: 7, reference });
  await history.delete(id); await history.delete(id);
  assert.equal(calls.filter(call => call.action === 'delete').length, 1);
  assert.ok(history.get(id).deletedAt);
  const data = await history.export();
  assert.equal(data.entries[0].text, record.text); assert.equal(data.samples.length, 1);
  assert.equal(data.events[0].type, 'delete');
  assert.equal(data.events[0].commentId, id);
  const second = 'b'.repeat(64); await history.record(second, record);
  automation.run = async () => { throw new Error('Interrupted after submission'); };
  assert.equal((await history.delete(second)).status, 'needs_attention');
  await assert.rejects(history.delete(second), { status: 409 });
  assert.equal(history.get(second).deletedAt, null);
});

test('a background metrics check cannot block deletion or revive a deleted comment', async t => {
  const { history, automation } = await fixture(t);
  await history.record(id, record);
  await history.observe(id, { status: 'found', likes: 7, reference });
  let unblockCheck;
  let announceCheck;
  const checkEntered = new Promise(resolve => { announceCheck = resolve; });
  const holdCheck = new Promise(resolve => { unblockCheck = resolve; });
  const run = automation.run;
  automation.run = async (args, module) => {
    const job = JSON.parse(await fs.readFile(args[1], 'utf8'));
    if (job.action === 'check') { announceCheck(); await holdCheck; }
    return run(args, module);
  };
  const check = await history.startCheck();
  assert.equal(check.started, true);
  await checkEntered;
  const task = history.task;
  try {
    assert.equal(automation.busy, null);
    assert.equal(history.state().check.status, 'running');
    assert.equal((await history.delete(id)).status, 'confirmed');
  } finally {
    unblockCheck();
    await task;
  }
  const data = await history.export();
  assert.ok(data.entries[0].deletedAt);
  assert.equal(data.entries[0].deleteStatus, 'confirmed');
  assert.equal(data.entries[0].latest.likes, 7);
  assert.equal(data.samples.length, 1);
  assert.equal(data.events.length, 1);
});

test('existing feed receipts import once; previews never become posted history', async t => {
  const { root, automation } = await fixture(t);
  const folder = path.join(root, 'feed-replies', 'receipts'); await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, `${id}.json`), JSON.stringify({ ...record, status: 'needs_attention' }));
  const history = new CommentHistory(root, automation); await history.initialize(); await history.initialize();
  assert.equal(history.state().entries.length, 1);
  assert.equal(history.get(id).status, 'needs_attention');
});

test('delete HTTP route requires token, same-origin and explicit confirmation; export is downloadable', async t => {
  const { root, automation } = await fixture(t);
  const app = await createApplication(root, { automation, schedulerEnabled: false, offlineByDefault: false });
  await app.commentHistory.record(id, record);
  const url = await app.start(0); t.after(() => app.close());
  const state = await (await fetch(url + '/api/state')).json();
  const endpoint = url + `/api/comment-history/${id}/delete`;
  const post = (headers, body) => fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  assert.equal((await post({}, { confirm: true })).status, 403);
  assert.equal((await post({ 'X-Socialboss-Token': state.token, Origin: 'https://evil.test' }, { confirm: true })).status, 403);
  assert.equal((await post({ 'X-Socialboss-Token': state.token }, {})).status, 400);
  assert.equal((await post({ 'X-Socialboss-Token': state.token }, { confirm: true })).status, 200);
  const exported = await fetch(url + '/api/comment-history/export');
  assert.match(exported.headers.get('Content-Disposition'), /attachment/);
  assert.equal((await exported.json()).entries[0].text, record.text);
});
