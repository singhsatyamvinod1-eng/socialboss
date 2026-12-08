import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CommentHistory } from '../lib/comment-history.js';
import { FollowupReplies } from '../lib/followup-replies.js';

const id = 'a'.repeat(64);
const reference = { author: 'idsspl_official', platformCommentId: '123' };
const parent = { id: 'root', author: 'alice', platformCommentId: '100', text: 'Original comment' };
const post = { platform: 'instagram', postUrl: 'https://www.instagram.com/p/fixture/', text: 'Banking software' };

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-followup-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('socialboss-followup-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  let now = Date.parse('2026-12-08T07:00:00Z'), online = true, english = true, block = null;
  let incoming = [{ id: 'incoming', platformCommentId: '456', author: 'alice', authorUrl: '/alice/',
    text: '@idsspl_official How does this work?', time: new Date(now + 60_000).toISOString() }];
  let outcome = { status: 'confirmed', sentComment: { author: 'idsspl_official', platformCommentId: '789' } };
  const calls = [], confirmations = new Map();
  const automation = { busy: null, accounts: async () => [{ id: 'instagram', session: 'saved' }],
    platform: () => ({ sessionDirectory: path.join(root, 'session') }),
    async run(args) {
      const job = JSON.parse(await fs.readFile(args[1], 'utf8')); calls.push(job);
      const result = job.action === 'check' ? { status: 'confirmed', observations: job.entries.map(entry => ({
        id: entry.id, status: 'found', reference: entry.reference, replies: incoming, followupReplies: incoming, partial: true })) } : outcome;
      await fs.writeFile(job.resultFile, JSON.stringify(result));
      return { code: 0 };
    } };
  const history = new CommentHistory(root, automation, { now: () => now }); await history.initialize();
  await history.record(id, { post, target: parent, text: 'Our original reply.', status: 'confirmed', sentComment: reference });
  const feed = { autoTicking: false, settings: { ownHandle: 'idsspl_official' },
    automaticWindow: () => block,
    async recordDailyConfirmation(key, receipt) { confirmations.set(key, receipt.confirmedAt); } };
  const model = { isEnglish: async () => english, reply: async () => ({ text: 'It connects the relevant steps in the workflow.' }) };
  const service = new FollowupReplies(history, feed, model, { now: () => now, isOnline: () => online });
  await service.initialize();
  await service.configure({ enabled: true }); now += 120_000;
  const run = async () => { const result = await service.tick(); if (service.task) await service.task; return result; };
  return { root, service, history, feed, automation, model, calls, confirmations, run,
    advance: () => { now += 21 * 60_000; }, setIncoming: value => { incoming = value; },
    setOutcome: value => { outcome = value; }, setEnglish: value => { english = value; },
    setOnline: value => { online = value; }, setBlock: value => { block = value; } };
}

test('answers an incoming response once, verifies it, records history and shares the daily allowance', async t => {
  const f = await fixture(t);
  assert.equal((await f.run()).started, true);
  assert.deepEqual(f.calls.map(job => job.action), ['check', 'followup']);
  assert.equal(f.calls[1].expectedAccount, 'idsspl_official');
  assert.equal(f.service.state().confirmed, 1);
  assert.equal(f.confirmations.size, 1);
  const child = [...f.history.entries.values()].find(entry => entry.source === 'follow-up');
  assert.equal(child.parent.platformCommentId, '456');
  assert.deepEqual(child.threadParent, parent);
  assert.equal(f.automation.busy, null);
  f.advance(); await f.run();
  assert.equal(f.calls.filter(job => job.action === 'followup').length, 1);
  const restarted = new FollowupReplies(f.history, f.feed, f.model);
  await restarted.initialize();
  assert.equal(restarted.state().confirmed, 1);
});

test('skips own replies, old replies, unrelated mentions, missing identities and non-English responses', async t => {
  const f = await fixture(t);
  const old = '2026-12-01T07:00:00Z', fresh = '2026-12-08T07:01:00Z';
  f.setIncoming([
    { author: 'idsspl_official', platformCommentId: '1', text: '@idsspl_official Own response', time: fresh },
    { author: 'alice', platformCommentId: '2', text: '@idsspl_official Old response', time: old },
    { author: 'alice', platformCommentId: '3', text: '@someone_else Thanks!', time: fresh },
    { author: 'alice', text: '@idsspl_official No identity', time: fresh },
    { author: 'alice', platformCommentId: '4', text: '@idsspl_official gracias amigo', time: fresh },
  ]);
  f.setEnglish(false);
  await f.run();
  assert.equal(f.calls.filter(job => job.action === 'followup').length, 0);
  assert.equal(f.service.receipts().length, 1);
  assert.equal(f.service.receipts()[0].receipt.status, 'skipped');
});

test('uncertain submission pauses follow-ups and is not repeated after resume or restart', async t => {
  const f = await fixture(t);
  f.setOutcome({ status: 'needs_attention', message: 'Submitted but not verified.' });
  await f.run();
  assert.equal(f.service.state().paused, true);
  assert.equal(f.service.state().confirmed, 0);
  assert.equal(f.service.state().needsAttention, 1);
  await f.service.configure({ enabled: true, resume: true });
  f.advance(); await f.run();
  assert.equal(f.calls.filter(job => job.action === 'followup').length, 1);
  const receipt = f.service.receipts()[0];
  await f.service.saveReceipt(receipt.entry.id, receipt.key, { ...receipt.receipt, status: 'pending' });
  const restarted = new FollowupReplies(f.history, f.feed, f.model);
  await restarted.initialize();
  assert.equal(restarted.state().paused, true);
  assert.equal(restarted.receipts()[0].receipt.status, 'needs_attention');
});

test('offline, busy worker, daily limits and quiet hours prevent sends; stopping during AI prevents submission', async t => {
  const f = await fixture(t);
  f.setOnline(false); assert.equal((await f.run()).started, false);
  f.setOnline(true); f.automation.busy = { type: 'publishing' };
  assert.equal((await f.run()).started, false);
  f.automation.busy = null;
  f.setBlock({ reason: 'daily_limit', next: Date.now() + 86_400_000 });
  await f.run(); assert.equal(f.calls.length, 0);
  f.setBlock(null); await f.service.configure({ enabled: true });
  f.model.reply = async () => { await f.service.configure({ enabled: false }); return { text: 'A drafted response.' }; };
  await f.run();
  assert.equal(f.calls.filter(job => job.action === 'followup').length, 0);
  assert.equal(f.automation.busy, null);
});

test('pre-submit failures have a bounded retry; a missing verified outgoing identity never counts as success', async t => {
  const f = await fixture(t);
  f.setOutcome({ status: 'failed_before_submit', message: 'No Reply control.' });
  await f.run(); f.advance(); await f.run(); f.advance(); await f.run();
  assert.equal(f.calls.filter(job => job.action === 'followup').length, 2);
  const g = await fixture(t);
  g.setOutcome({ status: 'confirmed', sentComment: null });
  await g.run();
  assert.equal(g.service.state().confirmed, 0);
  assert.equal(g.service.state().paused, true);
});

test('two concurrent ticks cannot submit twice and a read-only check keeps the browser reserved', async t => {
  const f = await fixture(t);
  const original = f.automation.run;
  f.automation.run = async (...args) => {
    assert.equal(f.automation.busy.type, 'followup-replies');
    return original(...args);
  };
  const results = await Promise.all([f.service.tick(), f.service.tick()]);
  await f.service.task;
  assert.equal(results.filter(result => result.started).length, 1);
  assert.equal(f.calls.filter(job => job.action === 'followup').length, 1);
});

test('a response seen under multiple tracked comments is answered once, and each check sends at most three', async t => {
  const f = await fixture(t);
  await f.history.record('b'.repeat(64), { post, target: parent, text: 'Another own reply.', status: 'confirmed',
    sentComment: { ...reference, platformCommentId: '124' } });
  await f.run();
  assert.equal(f.calls.filter(job => job.action === 'followup').length, 1);
  const g = await fixture(t);
  g.setIncoming([1, 2, 3, 4].map(index => ({ id: `response-${index}`, platformCommentId: String(450 + index),
    author: 'alice', text: `@idsspl_official Question number ${index}`, time: '2026-12-08T07:01:00Z' })));
  let counter = 0;
  g.model.reply = async () => {
    counter++;
    g.setOutcome({ status: 'confirmed', sentComment: { author: 'idsspl_official', platformCommentId: String(800 + counter) } });
    return { text: `A different answer for question ${counter}.` };
  };
  await g.run();
  assert.equal(g.calls.filter(job => job.action === 'followup').length, 3);
  assert.equal(g.confirmations.size, 3);
});
