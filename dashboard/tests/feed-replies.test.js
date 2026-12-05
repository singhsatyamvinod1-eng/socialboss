import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FeedReplies } from '../lib/feed-replies.js';
import { AppError } from '../lib/platforms.js';
import { Ollama } from '../lib/ollama.js';
import { createApplication } from '../server.js';
import { normalizeHashtags, matchingHashtags } from '../lib/hashtags.js';
import { CommentHistory } from '../lib/comment-history.js';

const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9WQAAAAASUVORK5CYII=';

async function fixture(t, outcome = 'confirmed', extraCandidates = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-feed-test-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('socialboss-feed-test-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  const items = [1, 2].map(number => ({ post: { platform: 'instagram', postUrl: `https://www.instagram.com/p/test${number}/`, text: 'A dance #dance', engagement: { likes: 200, comments: 20 } },
    target: { id: `c${number}`, author: 'Alice', authorUrl: '/alice/', text: 'Off beat 😂', actionable: true },
    images: [image], visualContext: { kind: 'photo', imageCount: 1 } }));
  const calls = [];
  const automation = { busy: null, accounts: async () => [{ id: 'instagram', session: 'saved' }],
    platform: () => ({ sessionDirectory: path.join(root, 'session') }),
    async run(args, module) {
      const job = JSON.parse(await fs.readFile(args[1], 'utf8'));
      calls.push({ module, job });
      await fs.writeFile(job.resultFile, JSON.stringify(module.endsWith('instagram_feed_cli')
        ? { status: 'confirmed', items: extraCandidates ? items : items.slice(0, job.maxPosts),
            ...(extraCandidates ? { scannedPosts: items.length, matchingPosts: items.filter(item => matchingHashtags(item.post.text, job.hashtags).length).length } : {}) }
        : { status: outcome, message: outcome }));
      return { code: 0 };
    } };
  const prompts = [];
  const model = { model: 'gemma3:4b', status: async () => ({ ready: true }), isEnglish: async () => true,
    async reply(input) { prompts.push(input); return { text: 'Still a fun dance 😂', model: this.model }; } };
  const service = new FeedReplies(root, automation, model);
  await service.initialize();
  return { root, service, automation, model, calls, prompts, items };
}

test('model uses fresh comment context and rejects invalid output and unavailable Ollama', async () => {
  let body;
  const model = new Ollama({ fetcher: async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    body = JSON.parse(options.body);
    return Response.json({ message: { content: JSON.stringify({ reply: 'Still fun 😂' }) } });
  } });
  assert.equal((await model.reply({ comment: 'Off beat 😂', caption: 'A dance' })).text, 'Still fun 😂');
  assert.equal(body.messages.length, 2);
  assert.deepEqual(JSON.parse(body.messages[1].content), { postCaption: 'A dance', commentAuthor: '', comment: 'Off beat 😂' });
  assert.equal(body.model, 'gemma3:4b');
  model.fetcher = async () => Response.json({ message: { content: '{}' } });
  await assert.rejects(model.reply({ comment: 'Hello' }), { status: 502 });
  model.fetcher = async () => { throw new Error('offline'); };
  await assert.rejects(model.status(), { status: 502 });
});

test('profile interest goal uses page facts and keeps the actual comment central', async () => {
  let request;
  const model = new Ollama({ fetcher: async (url, options) => {
    request = JSON.parse(options.body);
    return Response.json({ message: { content: '{"reply":"Which part of the lending process needs the most follow-up for your team?"}' } });
  } });
  await model.reply({ caption: 'Loan workflows #NBFC', comment: 'Manual follow-ups slow us down', goal: 'profile_visits', profileContext: 'Example page: loan workflow software.' });
  assert.equal(JSON.parse(request.messages[1].content).commentingPageDescription, 'Example page: loan workflow software.');
  assert.match(request.messages[0].content, /actual meaning of the person's comment/);
  assert.match(request.messages[0].content, /giving a concrete reason grounded only in that description/);
  assert.match(request.messages[0].content, /If no page description is supplied/);
  assert.match(request.messages[0].content, /Never invent what the page publishes/);
  await assert.rejects(model.reply({ comment: 'Hello', goal: 'bad' }), { status: 400 });
  await assert.rejects(model.reply({ comment: 'Hello', profileContext: 'a'.repeat(1001) }), { status: 400 });
});

test('page description and profile interest style persist and reach generated replies', async t => {
  const { service, root, automation, model, prompts } = await fixture(t);
  await service.configure(['dance', 'banking'], { tone: 'Useful and curious', profileContext: 'Our page explains banking workflows.' });
  service.settings.nextTagIndex = 1;
  await service.configure(['dance', 'banking'], { profileContext: 'Our page explains banking workflows and payments.' });
  assert.equal(service.settings.nextTagIndex, 1);
  const restarted = new FeedReplies(root, automation, model); await restarted.initialize();
  assert.equal(restarted.settings.tone, 'Useful and curious');
  await restarted.start({ mode: 'preview', hashtags: ['dance', 'banking'], maxPosts: 1 }); await restarted.task;
  assert.equal(prompts[0].goal, 'profile_visits');
  assert.equal(prompts[0].tone, 'Useful and curious');
  assert.equal(prompts[0].profileContext, 'Our page explains banking workflows and payments.');
  await assert.rejects(restarted.configure(['dance'], { profileContext: 123 }), { status: 400 });
  await assert.rejects(restarted.configure(['dance'], { tone: ' ' }), { status: 400 });
});

test('feed replies never target the connected Instagram account', async t => {
  const { service, items, calls, prompts, root, automation, model } = await fixture(t);
  await service.configure(['dance'], { ownHandle: '@Idsspl_Official' });
  assert.equal(service.settings.ownHandle, 'idsspl_official');
  items[0].target = { id: 'own', author: 'IDSSPL_Official', text: 'Our earlier comment', actionable: true };
  items[0].comments = [items[0].target];
  await service.start({ hashtags: ['dance'], mode: 'send', maxPosts: 1 }); await service.task;
  assert.equal(prompts.length, 0);
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 0);
  assert.match(service.current.items[0].message, /Only comments from the connected page/);
  items[0].comments.push({ id: 'other', author: 'OtherPerson', text: 'How does this work?', actionable: true });
  await service.start({ hashtags: ['dance'], mode: 'send', maxPosts: 1 }); await service.task;
  assert.equal(prompts[0].author, 'OtherPerson');
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 1);
  const restarted = new FeedReplies(root, automation, model); await restarted.initialize();
  assert.equal(restarted.settings.ownHandle, 'idsspl_official');
});

test('preview never submits; send records replies and restart skips duplicate targets', async t => {
  const { service, root, automation, model, calls, prompts } = await fixture(t);
  await service.start({ hashtags: ['dance'], mode: 'preview', maxPosts: 2 }); await service.task;
  assert.equal(calls.length, 1);
  assert.ok(service.current.items.every(item => item.status === 'draft'));
  assert.equal(prompts[0].caption, 'A dance #dance');
  assert.deepEqual(prompts[0].images, [image]);
  assert.deepEqual(prompts[0].visualContext, { kind: 'photo', imageCount: 1 });
  assert.equal(service.current.items[0].images, undefined);
  assert.ok(!(await fs.readFile(path.join(root, 'feed-replies', 'last-run.json'), 'utf8')).includes(image));
  await service.start({ hashtags: ['dance'], mode: 'send', maxPosts: 2 }); await service.task;
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 2);
  assert.equal(service.current.status, 'completed');
  const receipts = await fs.readdir(path.join(root, 'feed-replies', 'receipts'));
  for (const receipt of receipts) assert.ok(!(await fs.readFile(path.join(root, 'feed-replies', 'receipts', receipt), 'utf8')).includes(image));
  const restarted = new FeedReplies(root, automation, model); await restarted.initialize();
  await restarted.start({ hashtags: ['dance'], mode: 'send', maxPosts: 2 }); await restarted.task;
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 2);
  assert.ok(restarted.current.items.every(item => item.status === 'skipped'));
});

test('automatic feed cycle sends at most three replies every 20 minutes and survives restart', async t => {
  const { root, service, automation, model, calls, items } = await fixture(t);
  items.push({ post: { platform: 'instagram', postUrl: 'https://www.instagram.com/p/test3/', text: 'A dance #dance', engagement: { likes: 200, comments: 20 } },
    target: { id: 'c3', author: 'Bob', authorUrl: '/bob/', text: 'Great post!', actionable: true },
    images: [image], visualContext: { kind: 'photo', imageCount: 1 } });
  await service.configure(['dance'], { autoEnabled: true });
  const firstDue = Date.parse(service.settings.autoNextAt);
  await service.autoTick(firstDue);
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 3);
  assert.equal(service.current.mode, 'send');
  assert.equal(service.current.maxPosts, 3);
  assert.ok(Date.parse(service.settings.autoNextAt) >= firstDue + 20 * 60 * 1000);
  await service.autoTick(firstDue + 10 * 60 * 1000);
  assert.equal(calls.filter(call => call.module.endsWith('instagram_feed_cli')).length, 1);
  const restarted = new FeedReplies(root, automation, model); await restarted.initialize();
  assert.equal(restarted.settings.autoEnabled, true);
  await restarted.autoTick(Date.parse(restarted.settings.autoNextAt));
  assert.equal(calls.filter(call => call.module.endsWith('instagram_feed_cli')).length, 2);
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 3);
});

test('automatic cycle retries the remaining confirmed replies across restart', async t => {
  const { root, service, automation, model, calls, items } = await fixture(t);
  await service.configure(['dance'], { autoEnabled: true });
  await service.autoTick(Date.parse(service.settings.autoNextAt));
  assert.equal(service.settings.autoBatchConfirmed, 2);
  assert.equal(service.settings.autoPaused, false);
  assert.equal(service.current.maxPosts, 3);
  assert.equal(calls[0].job.maxPosts, 10);
  const nextDue = Date.parse(service.settings.autoNextAt);
  items.push({ post: { platform: 'instagram', postUrl: 'https://www.instagram.com/p/test3/', text: 'A dance #dance', engagement: { likes: 400, comments: 40 } },
    target: { id: 'c3', author: 'Bob', text: 'Great post!', actionable: true }, images: [] });
  const restarted = new FeedReplies(root, automation, model); await restarted.initialize();
  await restarted.autoTick(nextDue);
  assert.equal(restarted.current.maxPosts, 1);
  assert.equal(restarted.settings.autoBatchConfirmed, 3);
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 3);
  assert.ok(Date.parse(restarted.settings.autoNextAt) >= nextDue + 20 * 60 * 1000);
});

test('automatic cycle retries a model failure without losing its confirmed target', async t => {
  const { service, model, calls, items } = await fixture(t);
  items.push({ post: { platform: 'instagram', postUrl: 'https://www.instagram.com/p/test3/', text: 'A dance #dance', engagement: { likes: 400, comments: 40 } },
    target: { id: 'c3', author: 'Bob', text: 'Great post!', actionable: true }, images: [] });
  const reply = model.reply;
  let attempts = 0;
  model.reply = async function(input) {
    if (++attempts === 2) throw new AppError('The model did not return one short reply.', 502);
    return reply.call(this, input);
  };
  await service.configure(['dance'], { autoEnabled: true });
  await service.autoTick(Date.parse(service.settings.autoNextAt));
  assert.equal(service.current.status, 'failed');
  assert.equal(service.settings.autoPaused, false);
  assert.equal(service.settings.autoBatchConfirmed, 1);
  await service.autoTick(Date.parse(service.settings.autoNextAt));
  assert.equal(service.current.maxPosts, 2);
  assert.equal(service.settings.autoBatchConfirmed, 3);
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 3);
});

test('confirmed failures before submission allow the batch to try the next post', async t => {
  const { service, calls } = await fixture(t, 'failed_before_submit');
  await service.start({ hashtags: ['dance'], mode: 'send', maxPosts: 2 }); await service.task;
  assert.equal(service.current.status, 'completed');
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 2);
  assert.ok(service.current.items.every(item => item.status === 'failed_before_submit'));
});

test('feed replies skip posts below minimum visible likes or comments', async t => {
  const { service, items, calls } = await fixture(t);
  items[0].post.engagement.likes = 99;
  items[1].post.engagement.comments = 9;
  await service.start({ hashtags: ['dance'], mode: 'send', maxPosts: 2 }); await service.task;
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 0);
  assert.ok(service.current.items.every(item => item.status === 'skipped'));
  items[0].post.engagement.likes = 100;
  items[1].post.engagement = { likes: null, comments: null };
  await service.start({ hashtags: ['dance'], mode: 'send', maxPosts: 2 }); await service.task;
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 1);
  assert.equal(service.current.items[0].status, 'confirmed');
  assert.equal(service.current.items[1].status, 'skipped');
  await assert.rejects(service.configure(['dance'], { minPostLikes: 0 }), { status: 400 });
});

test('automatic cycle pauses after an unconfirmed submission', async t => {
  const { service, calls } = await fixture(t, 'needs_attention');
  await service.configure(['dance'], { autoEnabled: true });
  const firstDue = Date.parse(service.settings.autoNextAt);
  await service.autoTick(firstDue);
  assert.equal(service.current.status, 'needs_attention');
  assert.equal(service.settings.autoPaused, true);
  assert.equal(service.settings.autoPauseReason, 'needs_attention');
  await service.autoTick(firstDue + 20 * 60 * 1000);
  assert.equal(calls.filter(call => call.module.endsWith('instagram_feed_cli')).length, 1);
  await service.configure(['dance'], { autoEnabled: false });
  assert.equal(service.settings.autoPauseReason, null);
  await service.configure(['dance'], { autoEnabled: true });
  assert.equal(service.settings.autoPaused, false);
  assert.equal(service.settings.autoPauseReason, null);
});

test('automatic cycle verifies an uncertain reply before deciding whether to pause', async t => {
  const { service, calls } = await fixture(t, 'needs_attention');
  const entries = new Map();
  service.history = { entries,
    async record(id, record) { entries.set(id, { status: record.status, runId: record.runId, reference: record.sentComment }); },
    async locate(id) {
      const entry = entries.get(id);
      entry.status = 'confirmed';
      entry.reference = { platformCommentId: '12345', author: 'idsspl_official' };
      return { status: 'found' };
    } };
  await service.configure(['dance'], { autoEnabled: true });
  await service.autoTick(Date.parse(service.settings.autoNextAt));
  assert.equal(service.current.status, 'completed');
  assert.equal(service.current.items[0].status, 'confirmed');
  assert.equal(service.settings.autoPaused, false);
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 1);
});

test('existing custom interval and due date survive restart', async t => {
  const { root, service, automation, model } = await fixture(t);
  await service.configure(['dance'], { autoEnabled: true });
  service.settings.autoIntervalMinutes = 30;
  service.settings.autoLastAt = '2026-12-01T12:00:00.000Z';
  service.settings.autoNextAt = '2026-12-01T12:30:00.000Z';
  delete service.settings.autoReadyAt;
  await fs.writeFile(path.join(root, 'feed-replies', 'settings.json'), JSON.stringify(service.settings));
  const restarted = new FeedReplies(root, automation, model); await restarted.initialize();
  assert.equal(restarted.settings.autoIntervalMinutes, 30);
  assert.equal(restarted.settings.autoRepliesPerCycle, 3);
  assert.equal(restarted.settings.autoNextAt, '2026-12-01T12:30:00.000Z');
});

test('automatic schedule validates and persists editable count and wait time', async t => {
  const { root, service, automation, model } = await fixture(t);
  for (const value of [0, 11, 1.5, '3', NaN, true, null, [], {}]) await assert.rejects(service.configure(['dance'], { autoRepliesPerCycle: value }), { status: 400 });
  for (const value of [0, 1441, 1.5, '20', NaN, true, null, [], {}]) await assert.rejects(service.configure(['dance'], { autoIntervalMinutes: value }), { status: 400 });
  await assert.rejects(service.configure(['dance'], { resumeAuto: 'yes' }), { status: 400 });
  await assert.rejects(service.configure(['dance'], { resumeAuto: true }), { status: 400 });
  await service.configure(['dance'], { autoEnabled: true, autoRepliesPerCycle: 5, autoIntervalMinutes: 45 });
  const restarted = new FeedReplies(root, automation, model); await restarted.initialize();
  assert.equal(restarted.settings.autoRepliesPerCycle, 5);
  assert.equal(restarted.settings.autoIntervalMinutes, 45);
});

test('custom cycle keeps successes across target edits and restart, then waits the selected interval', async t => {
  const { root, service, automation, model, items, calls } = await fixture(t);
  await service.configure(['dance'], { autoEnabled: true, autoRepliesPerCycle: 4, autoIntervalMinutes: 45 });
  await service.autoTick(Date.parse(service.settings.autoNextAt));
  assert.equal(service.settings.autoBatchConfirmed, 2);
  assert.equal(service.settings.autoCompletedCycles, 0);
  await service.configure(['dance'], { autoRepliesPerCycle: 5 });
  assert.equal(service.settings.autoBatchConfirmed, 2);
  for (let number = 3; number <= 5; number++) items.push({ post: { platform: 'instagram', postUrl: `https://www.instagram.com/p/test${number}/`, text: 'A dance #dance', engagement: { likes: 200, comments: 20 } },
    target: { id: `c${number}`, author: 'Bob', text: 'Great post!', actionable: true }, images: [] });
  const restarted = new FeedReplies(root, automation, model); await restarted.initialize();
  const due = Date.parse(restarted.settings.autoNextAt);
  await restarted.autoTick(due);
  assert.equal(restarted.current.maxPosts, 3);
  assert.equal(restarted.settings.autoBatchConfirmed, 5);
  assert.equal(restarted.settings.autoCompletedCycles, 1);
  assert.equal(restarted.settings.autoBatchCompletedAt, restarted.settings.autoLastCompletedAt);
  assert.equal(Date.parse(restarted.settings.autoNextAt) - Date.parse(restarted.settings.autoLastCompletedAt), 45 * 60_000);
  const twice = new FeedReplies(root, automation, model); await twice.initialize();
  assert.equal(twice.settings.autoCompletedCycles, 1);
  assert.equal(twice.settings.autoBatchConfirmed, 5);
  await twice.autoTick(Date.parse(twice.settings.autoNextAt) - 1);
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 5);
  await twice.configure(['dance'], { autoIntervalMinutes: 60 });
  assert.equal(Date.parse(twice.settings.autoNextAt) - Date.parse(twice.settings.autoLastCompletedAt), 60 * 60_000);
  await twice.autoTick(Date.parse(twice.settings.autoNextAt));
  assert.equal(twice.settings.autoBatchConfirmed, 0);
  assert.equal(twice.settings.autoCompletedCycles, 1);
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 5);
});

test('lowering a partial cycle target completes it without discarding successes or recounting', async t => {
  const { root, service, automation, model } = await fixture(t);
  await service.configure(['dance'], { autoEnabled: true, autoRepliesPerCycle: 5 });
  await service.autoTick(Date.parse(service.settings.autoNextAt));
  await service.configure(['dance'], { autoRepliesPerCycle: 1 });
  assert.equal(service.settings.autoBatchConfirmed, 2);
  assert.equal(service.settings.autoCompletedCycles, 1);
  assert.ok(service.settings.autoBatchCompletedAt);
  await service.configure(['dance'], { autoEnabled: false });
  await service.configure(['dance'], { autoEnabled: true });
  const restarted = new FeedReplies(root, automation, model); await restarted.initialize();
  assert.equal(restarted.settings.autoBatchConfirmed, 2);
  assert.equal(restarted.settings.autoCompletedCycles, 1);
});

test('confirmed progress and item timestamps are available before a cycle finishes', async t => {
  const { root, service, model } = await fixture(t);
  let release;
  let attempt = 0;
  model.reply = async () => ++attempt === 1 ? { text: 'First reply' } : new Promise(resolve => { release = resolve; });
  await service.configure(['dance'], { autoEnabled: true, autoRepliesPerCycle: 2 });
  const tick = service.autoTick(Date.parse(service.settings.autoNextAt));
  while (!release) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(service.settings.autoBatchConfirmed, 1);
  const item = service.current.items[0];
  for (const field of ['createdAt', 'updatedAt', 'submittedAt', 'confirmedAt']) assert.ok(Number.isFinite(Date.parse(item[field])), field);
  assert.equal(JSON.parse(await fs.readFile(path.join(root, 'feed-replies', 'settings.json'), 'utf8')).autoBatchConfirmed, 1);
  release({ text: 'Second reply' }); await tick;
  assert.equal(service.settings.autoBatchConfirmed, 2);
  assert.equal(service.settings.autoCompletedCycles, 1);
  assert.ok(Number.isFinite(Date.parse(service.current.updatedAt)));
});

test('explicit resume preserves successful replies and skips uncertain reserved targets', async t => {
  const { service, automation, items, calls } = await fixture(t);
  const run = automation.run;
  let submissions = 0;
  automation.run = async function(args, module) {
    const result = await run.call(this, args, module);
    if (module.endsWith('engagement_cli') && ++submissions === 2) {
      const job = JSON.parse(await fs.readFile(args[1], 'utf8'));
      await fs.writeFile(job.resultFile, JSON.stringify({ status: 'needs_attention', message: 'Submission not confirmed.' }));
    }
    return result;
  };
  await service.configure(['dance'], { autoEnabled: true, autoRepliesPerCycle: 2 });
  await service.autoTick(Date.parse(service.settings.autoNextAt));
  assert.equal(service.settings.autoPaused, true);
  assert.equal(service.settings.autoPauseReason, 'needs_attention');
  assert.equal(service.settings.autoBatchConfirmed, 1);
  await service.configure(['dance'], { autoIntervalMinutes: 30 });
  assert.equal(service.settings.autoPaused, true);
  items.push({ post: { platform: 'instagram', postUrl: 'https://www.instagram.com/p/test3/', text: 'A dance #dance', engagement: { likes: 200, comments: 20 } },
    target: { id: 'c3', author: 'Bob', text: 'Great post!', actionable: true }, images: [] });
  await service.configure(['dance'], { resumeAuto: true });
  assert.equal(service.settings.autoBatchConfirmed, 1);
  assert.equal(service.settings.autoPaused, false);
  assert.equal(service.settings.autoPauseReason, null);
  await service.autoTick(Date.parse(service.settings.autoNextAt));
  assert.equal(service.settings.autoBatchConfirmed, 2);
  assert.equal(service.settings.autoCompletedCycles, 1);
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 3);
  assert.equal(calls.filter(call => call.job.action === 'reply' && call.job.target.id === 'c2').length, 1);
});

test('stopped schedule keeps its pause reason when a manual preview replaces the latest run', async t => {
  const { root, service, automation, model } = await fixture(t);
  let release;
  const reply = model.reply;
  model.reply = () => new Promise(resolve => { release = resolve; });
  await service.configure(['dance'], { autoEnabled: true });
  const tick = service.autoTick(Date.parse(service.settings.autoNextAt));
  while (!release) await new Promise(resolve => setTimeout(resolve, 5));
  await service.stop(); release({ text: 'Not sent' }); await tick;
  assert.equal(service.settings.autoPauseReason, 'stopped');
  model.reply = reply;
  await service.start({ mode: 'preview', hashtags: ['dance'], maxPosts: 1 }); await service.task;
  const restarted = new FeedReplies(root, automation, model); await restarted.initialize();
  assert.equal(restarted.current.mode, 'preview');
  assert.equal(restarted.settings.autoPaused, true);
  assert.equal(restarted.settings.autoPauseReason, 'stopped');
  await restarted.configure(['dance'], { resumeAuto: true });
  assert.equal(restarted.settings.autoPauseReason, null);
});

test('legacy interrupted automatic run gets a persisted review pause reason on restart', async t => {
  const { root, service, automation, model } = await fixture(t);
  await service.configure(['dance'], { autoEnabled: true });
  await service.autoTick(Date.parse(service.settings.autoNextAt));
  service.current.status = 'running';
  await service.save();
  delete service.settings.autoPauseReason;
  await fs.writeFile(path.join(root, 'feed-replies', 'settings.json'), JSON.stringify(service.settings));
  const restarted = new FeedReplies(root, automation, model); await restarted.initialize();
  assert.equal(restarted.settings.autoPaused, true);
  assert.equal(restarted.settings.autoPauseReason, 'interrupted');
  assert.equal(JSON.parse(await fs.readFile(path.join(root, 'feed-replies', 'settings.json'), 'utf8')).autoPauseReason, 'interrupted');
});

test('daily limit and quiet-hour settings validate and survive restart', async t => {
  const { root, service, automation, model } = await fixture(t);
  for (const value of [0, 501, 1.5, '30', null, true]) await assert.rejects(service.configure(['dance'], { autoDailyLimit: value }), { status: 400 });
  for (const value of ['yes', 1, null]) await assert.rejects(service.configure(['dance'], { autoQuietEnabled: value }), { status: 400 });
  for (const value of ['24:00', '9:00', '12:60', '', null]) await assert.rejects(service.configure(['dance'], { autoQuietStart: value }), { status: 400 });
  for (const value of ['Not/A_Timezone', '+05:30', '', null]) await assert.rejects(service.configure(['dance'], { autoTimezone: value }), { status: 400 });
  await assert.rejects(service.configure(['dance'], { autoQuietEnabled: true, autoQuietStart: '22:00', autoQuietEnd: '22:00' }), { status: 400 });
  await service.configure(['dance'], { autoDailyLimit: 42, autoQuietEnabled: true, autoQuietStart: '21:30', autoQuietEnd: '08:15', autoTimezone: 'America/New_York' });
  const restarted = new FeedReplies(root, automation, model); await restarted.initialize();
  assert.equal(restarted.settings.autoDailyLimit, 42);
  assert.equal(restarted.settings.autoQuietStart, '21:30');
  assert.equal(restarted.settings.autoQuietEnd, '08:15');
  assert.equal(restarted.settings.autoQuietEnabled, true);
  assert.equal(restarted.settings.autoTimezone, 'America/New_York');
});

test('daily cap limits a partial cycle, survives receipt recovery, and resets at local midnight', async t => {
  const { root, service, automation, model, calls } = await fixture(t);
  let now = Date.parse('2026-12-04T18:29:00Z'); // 23:59 in India.
  service.now = () => now;
  await service.configure(['dance'], { autoEnabled: true, autoDailyLimit: 1, autoRepliesPerCycle: 3, autoTimezone: 'Asia/Kolkata' });
  await service.autoTick();
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 1);
  assert.equal(service.settings.autoBatchConfirmed, 1);
  assert.equal(service.settings.autoTodayConfirmed, 1);
  assert.equal(service.settings.autoDay, '2026-12-04');
  assert.equal(service.settings.autoBlockedReason, 'daily_limit');
  // A completed check still has its two-minute retry floor, beyond midnight in this case.
  assert.equal(service.settings.autoNextAt, '2026-12-04T18:31:00.000Z');
  await fs.unlink(path.join(root, 'feed-replies', 'automatic-confirmations.json'));
  const restarted = new FeedReplies(root, automation, model); restarted.now = () => now; await restarted.initialize();
  assert.equal(restarted.settings.autoTodayConfirmed, 1);
  await restarted.autoTick();
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 1);
  now = Date.parse('2026-12-04T18:30:00Z');
  restarted.state();
  assert.equal(restarted.settings.autoDay, '2026-12-05');
  assert.equal(restarted.settings.autoTodayConfirmed, 0);
  now = Date.parse(restarted.settings.autoNextAt);
  await restarted.autoTick();
  assert.equal(restarted.settings.autoBatchConfirmed, 2);
  assert.equal(restarted.settings.autoTodayConfirmed, 1);
  assert.equal(restarted.settings.autoBlockedReason, 'daily_limit');
  assert.equal(restarted.settings.autoNextAt, '2026-12-05T18:30:00.000Z');
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 2);
});

test('daily counts follow timezone edits and include confirmed automatic sends only', async t => {
  const { service, calls } = await fixture(t);
  let now = Date.parse('2026-12-04T23:30:00Z');
  service.now = () => now;
  await service.start({ mode: 'send', maxPosts: 1, hashtags: ['dance'] }); await service.task;
  assert.equal(service.settings.autoTodayConfirmed, 0);
  await service.configure(['dance'], { autoEnabled: true, autoDailyLimit: 1, autoTimezone: 'UTC' });
  await service.autoTick();
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 2);
  assert.equal(service.settings.autoTodayConfirmed, 1);
  assert.equal(service.settings.autoDay, '2026-12-04');
  await service.configure(['dance'], { autoTimezone: 'Asia/Kolkata' });
  assert.equal(service.settings.autoTodayConfirmed, 1);
  assert.equal(service.settings.autoDay, '2026-12-05');
});

test('quiet hours block overnight and same-day windows, with end boundary allowed', async t => {
  const { service, calls } = await fixture(t);
  let now = Date.parse('2026-12-04T22:00:00Z');
  service.now = () => now;
  await service.configure(['dance'], { autoEnabled: true, autoQuietEnabled: true, autoQuietStart: '22:00', autoQuietEnd: '08:00', autoTimezone: 'UTC' });
  await service.autoTick();
  assert.equal(calls.length, 0);
  assert.equal(service.settings.autoBlockedReason, 'quiet_hours');
  assert.equal(service.settings.autoNextAt, '2026-12-05T08:00:00.000Z');
  now = Date.parse(service.settings.autoNextAt);
  await service.autoTick();
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 2);
  now = Date.parse('2026-12-05T10:00:00Z');
  await service.configure(['dance'], { autoQuietStart: '10:00', autoQuietEnd: '11:00' });
  await service.autoTick();
  assert.equal(service.settings.autoBlockedReason, 'quiet_hours');
  assert.equal(service.settings.autoNextAt, '2026-12-05T11:00:00.000Z');
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 2);
});

test('quiet hours beginning during AI generation prevent submission and preserve cycle progress', async t => {
  const { service, model, calls } = await fixture(t);
  let now = Date.parse('2026-12-04T21:59:59Z');
  service.now = () => now;
  model.reply = async () => { now = Date.parse('2026-12-04T22:00:00Z'); return { text: 'Not sent during quiet hours' }; };
  await service.configure(['dance'], { autoEnabled: true, autoQuietEnabled: true, autoTimezone: 'UTC' });
  await service.autoTick();
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 0);
  assert.equal(service.current.status, 'waiting');
  assert.equal(service.current.items[0].status, 'draft');
  assert.equal(service.settings.autoBatchConfirmed, 0);
  assert.equal(service.settings.autoTodayConfirmed, 0);
  assert.equal(service.settings.autoBlockedReason, 'quiet_hours');
  assert.equal(service.settings.autoNextAt, '2026-12-05T08:00:00.000Z');
});

test('quiet-hour end uses real clock boundaries through daylight-saving changes', async t => {
  const { service, calls } = await fixture(t);
  let now = Date.parse('2026-11-01T05:30:00Z'); // First 01:30; clocks repeat 01:00.
  service.now = () => now;
  await service.configure(['dance'], { autoEnabled: true, autoQuietEnabled: true, autoQuietStart: '00:00', autoQuietEnd: '02:00', autoTimezone: 'America/New_York' });
  await service.autoTick();
  assert.equal(service.settings.autoNextAt, '2026-11-01T07:00:00.000Z');
  now = Date.parse('2026-03-08T06:30:00Z'); // 01:30; 02:30 does not exist today.
  await service.configure(['dance'], { autoQuietStart: '01:00', autoQuietEnd: '02:30', resumeAuto: true });
  await service.autoTick();
  assert.equal(service.settings.autoNextAt, '2026-03-08T07:00:00.000Z');
  assert.equal(calls.length, 0);
});

test('retryable failures back off to thirty minutes, persist, and reset after a successful check', async t => {
  const { root, service, automation, model } = await fixture(t);
  let now = Date.parse('2026-12-04T12:00:00Z');
  service.now = () => now;
  model.status = async () => { throw new AppError('Model unavailable', 502); };
  await service.configure(['dance'], { autoEnabled: true, autoTimezone: 'UTC' });
  let active = service;
  for (const [index, delay] of [2, 4, 8, 16, 30, 30].entries()) {
    await active.autoTick();
    assert.equal(active.settings.autoRetryAttempts, index + 1);
    assert.equal(active.settings.autoRetryDelayMinutes, delay);
    assert.equal(active.settings.autoBlockedReason, 'retry_wait');
    assert.equal(Date.parse(active.settings.autoNextAt) - now, delay * 60_000);
    assert.equal(active.settings.autoBatchConfirmed, 0);
    assert.equal(active.settings.autoTodayConfirmed, 0);
    if (index === 2) {
      active = new FeedReplies(root, automation, model); active.now = () => now; await active.initialize();
      assert.equal(active.settings.autoRetryAttempts, 3);
      await active.autoTick();
      assert.equal(active.settings.autoRetryAttempts, 3);
    }
    now = Date.parse(active.settings.autoNextAt);
  }
  model.status = async () => ({ ready: true });
  await active.autoTick();
  assert.equal(active.settings.autoRetryAttempts, 0);
  assert.equal(active.settings.autoRetryDelayMinutes, 0);
  assert.equal(active.settings.autoBlockedReason, null);
  assert.equal(active.settings.autoBatchConfirmed, 2);
});

test('uncertain replies stop the batch and remain reserved', async t => {
  const { service, calls } = await fixture(t, 'needs_attention');
  await service.start({ hashtags: ['dance'], mode: 'send', maxPosts: 2 }); await service.task;
  assert.equal(service.current.status, 'needs_attention');
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 1);
  await service.start({ hashtags: ['dance'], mode: 'send', maxPosts: 1 }); await service.task;
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 1);
});

test('stop while generating does not send; browser work and invalid inputs are rejected', async t => {
  const { service, automation, model, calls } = await fixture(t);
  automation.busy = { type: 'login' };
  await assert.rejects(service.start({ hashtags: ['dance'], mode: 'send', maxPosts: 1 }), { status: 409 });
  automation.busy = null;
  await assert.rejects(service.start({ hashtags: ['dance'], mode: 'send', maxPosts: 11 }));
  let release;
  model.reply = () => new Promise(resolve => { release = resolve; });
  await service.start({ hashtags: ['dance'], mode: 'send', maxPosts: 2 });
  while (!release) await new Promise(resolve => setTimeout(resolve, 5));
  await service.stop(); release({ text: 'Thanks' }); await service.task;
  assert.equal(service.current.status, 'stopped');
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 0);
  assert.equal(automation.busy, null);
});

test('feed and model HTTP actions require the dashboard token', async t => {
  const { root, automation, model } = await fixture(t);
  const app = await createApplication(root, { automation, model, schedulerEnabled: false, offlineByDefault: false });
  const url = await app.start(0); t.after(() => app.close());
  const state = await (await fetch(url + '/api/state')).json();
  assert.equal(state.features.feedReplies, true);
  for (const endpoint of ['/api/ai/reply', '/api/feed-replies/start', '/api/feed-replies/stop', '/api/feed-replies/settings', '/api/feed-replies/send-preview']) {
    assert.equal((await fetch(url + endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
  }
  const configured = await fetch(url + '/api/feed-replies/settings', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Socialboss-Token': state.token }, body: JSON.stringify({ hashtags: '#NBFC#IDSSPL #nbfc', autoRepliesPerCycle: 4, autoIntervalMinutes: 35 }) });
  assert.equal(configured.status, 200);
  const configuredSettings = await configured.json();
  assert.deepEqual(configuredSettings.hashtags, ['nbfc', 'idsspl']);
  assert.equal(configuredSettings.autoRepliesPerCycle, 4);
  assert.equal(configuredSettings.autoIntervalMinutes, 35);
  const savedSettings = (await (await fetch(url + '/api/state')).json()).feedSettings;
  assert.deepEqual(savedSettings.hashtags, ['nbfc', 'idsspl']);
  assert.equal(savedSettings.autoRepliesPerCycle, 4);
  assert.equal(savedSettings.autoIntervalMinutes, 35);
  const response = await fetch(url + '/api/feed-replies/start', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Socialboss-Token': state.token }, body: JSON.stringify({ mode: 'preview', maxPosts: 1, hashtags: ['dance'] }) });
  assert.equal(response.status, 202); await app.feedReplies.task;
});

test('AI dependency failure stays readable through the hosted gateway', async t => {
  const { root, automation, model } = await fixture(t);
  model.status = async () => { throw new AppError('Ollama is unavailable or took too long. Start Ollama and try again.', 502); };
  const app = await createApplication(root, { automation, model, schedulerEnabled: false, offlineByDefault: false });
  const url = await app.start(0); t.after(() => app.close());
  const state = await (await fetch(url + '/api/state')).json();
  const response = await fetch(url + '/api/feed-replies/start', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Socialboss-Token': state.token },
    body: JSON.stringify({ mode: 'preview', maxPosts: 1, hashtags: ['dance'] }),
  });
  assert.equal(response.status, 424);
  assert.match(response.headers.get('content-type'), /application\/json/);
  assert.match((await response.json()).error, /Ollama is unavailable/);
});

test('disconnected Instagram or unavailable model releases browser reservation before scanning', async t => {
  const { service, automation, model, calls } = await fixture(t);
  const accounts = automation.accounts;
  automation.accounts = async () => [{ id: 'instagram', session: 'expired' }];
  await assert.rejects(service.start({ hashtags: ['dance'], mode: 'preview', maxPosts: 1 }));
  assert.equal(automation.busy, null);
  automation.accounts = accounts;
  model.status = async () => { throw new Error('offline'); };
  await assert.rejects(service.start({ hashtags: ['dance'], mode: 'send', maxPosts: 1 }));
  assert.equal(automation.busy, null);
  assert.equal(calls.length, 0);
});

test('vision input includes image bytes and frame limits; text-only fallback and malformed images are handled', async () => {
  const requests = [];
  const model = new Ollama({ fetcher: async (url, options) => {
    requests.push(JSON.parse(options.body));
    return Response.json({ message: { content: '{"reply":"Love those colors!"}' } });
  } });
  await model.reply({ comment: 'Beautiful!', images: [image], visualContext: { kind: 'photo' } });
  assert.deepEqual(requests[0].messages[1].images, [image]);
  assert.match(requests[0].messages[0].content, /displayed post photo is attached/);
  await model.reply({ comment: 'Beautiful!', images: [image], visualContext: { kind: 'video_frame' } });
  assert.match(requests[1].messages[0].content, /do not infer motion, audio/);
  await model.reply({ comment: 'Beautiful!', images: [] });
  assert.equal(requests[2].messages[1].images, undefined);
  assert.match(requests[2].messages[0].content, /No image is attached/);
  for (const images of [['https://example.org/picture.jpg'], ['dGV4dA=='], Array(4).fill(image), 'bad']) {
    await assert.rejects(model.reply({ comment: 'Hello', images }), { status: 400 });
  }
  assert.equal(requests.length, 3);
});

test('English detection rejects other scripts, emoji-only text, transliteration and uncertain classifications', async () => {
  const requests = [];
  const model = new Ollama({ fetcher: async (url, options) => {
    const body = JSON.parse(options.body); requests.push(body);
    const comment = JSON.parse(body.messages[1].content).comment;
    const language = comment === 'Nice dance 😂' ? 'english' : comment === 'super' ? 'uncertain' : 'non_english';
    return Response.json({ message: { content: JSON.stringify({ language }) } });
  } });
  for (const comment of ['बहुत अच्छा है', 'Love this बहुत अच्छा', 'مرحبا', '😂🔥', '@alice #nice https://example.org']) {
    assert.equal(await model.isEnglish(comment), false);
  }
  assert.equal(requests.length, 0);
  assert.equal(await model.isEnglish('Nice dance 😂'), true);
  assert.equal(await model.isEnglish('bahut accha hai'), false);
  assert.equal(await model.isEnglish('This bahut accha hai'), false);
  assert.equal(await model.isEnglish('hola amigo'), false);
  assert.equal(await model.isEnglish('super'), false);
  assert.ok(requests.every(body => body.messages[1].images === undefined));
  model.fetcher = async () => Response.json({ message: { content: '{"language":"en"}' } });
  assert.equal(await model.isEnglish('Nice dance'), false);
  model.fetcher = async () => Response.json({ message: { content: 'invalid JSON' } });
  assert.equal(await model.isEnglish('Nice dance'), false);
});

test('preview and send skip non-English comments and select the first English candidate', async t => {
  for (const mode of ['preview', 'send']) {
    const { service, model, calls, prompts, items } = await fixture(t);
    items[0].target.text = 'बहुत अच्छा है';
    items[1].target.text = 'bahut accha hai';
    const english = { ...items[1].target, id: 'english-comment', text: 'Nice dance 😂' };
    items[1].comments = [items[1].target, english];
    const checked = [];
    model.isEnglish = async comment => { checked.push(comment); return comment === 'Nice dance 😂'; };
    await service.start({ hashtags: ['dance'], mode, maxPosts: 2 }); await service.task;
    assert.deepEqual(checked, ['बहुत अच्छा है', 'bahut accha hai', 'Nice dance 😂']);
    assert.equal(prompts.length, 1);
    assert.equal(prompts[0].comment, english.text);
    assert.equal(service.current.items[0].status, 'skipped');
    assert.match(service.current.items[0].message, /English comments only/);
    assert.equal(service.current.items[1].target.id, english.id);
    const sends = calls.filter(call => call.job.action === 'reply');
    assert.equal(sends.length, mode === 'send' ? 1 : 0);
    if (sends.length) assert.equal(sends[0].job.target.id, english.id);
  }
});

test('failed language checks and stop requests never reach reply submission', async t => {
  const { service, model, calls, prompts } = await fixture(t);
  model.isEnglish = async () => { throw new Error('classifier unavailable'); };
  await service.start({ hashtags: ['dance'], mode: 'send', maxPosts: 1 }); await service.task;
  assert.equal(service.current.status, 'failed');
  assert.equal(prompts.length, 0);
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 0);
  let release;
  model.isEnglish = () => new Promise(resolve => { release = resolve; });
  await service.start({ hashtags: ['dance'], mode: 'send', maxPosts: 1 });
  while (!release) await new Promise(resolve => setTimeout(resolve, 5));
  await service.stop(); release(true); await service.task;
  assert.equal(service.current.status, 'stopped');
  assert.equal(prompts.length, 0);
});

test('hashtag scope requires valid tags and exact matches, never substring matches', () => {
  assert.deepEqual(normalizeHashtags('#Dance, #Fitness dance'), ['dance', 'fitness']);
  assert.deepEqual(normalizeHashtags(['#Café', 'café']), ['café']);
  for (const value of [undefined, '', [], ['#'], ['dance/path'], ['nice.tag'], Array.from({ length: 31 }, (_, i) => `tag${i}`)]) {
    assert.throws(() => normalizeHashtags(value), { status: 400 });
  }
  assert.deepEqual(matchingHashtags('Love #Dance! #fitness', ['dance', 'fitness']), ['dance', 'fitness']);
  assert.deepEqual(matchingHashtags('Love #dancer #dance_moves', ['dance']), []);
  assert.deepEqual(matchingHashtags('Worddance and dance', ['dance']), []);
  assert.deepEqual(normalizeHashtags('#NBFC#IDSSPL #NBFC #CreditSocieties#IDSSPL'), ['nbfc', 'idsspl', 'creditsocieties']);
  assert.deepEqual(normalizeHashtags(Array(40).fill('dance')), ['dance']);
  assert.deepEqual(matchingHashtags('#NBFC#IDSSPL #NBFCsoftware', ['nbfc', 'idsspl']), ['nbfc', 'idsspl']);
});

test('saved targets survive restart and browsing rotates through the full list', async t => {
  const { service, root, automation, model, calls } = await fixture(t);
  const hashtags = Array.from({ length: 19 }, (_, i) => `bank${i}`);
  await service.configure(hashtags);
  await service.start({ mode: 'preview', maxPosts: 10, hashtags }); await service.task;
  assert.deepEqual(calls[0].job.hashtags, hashtags);
  const restarted = new FeedReplies(root, automation, model); await restarted.initialize();
  assert.deepEqual(restarted.settings.hashtags, hashtags);
  await restarted.start({ mode: 'preview', maxPosts: 10, hashtags }); await restarted.task;
  assert.deepEqual(calls[1].job.hashtags, [...hashtags.slice(10), ...hashtags.slice(0, 10)]);
  assert.deepEqual(restarted.current.hashtags, hashtags);
  await restarted.configure('#NewTarget#Banking');
  assert.equal(restarted.settings.nextTagIndex, 0);
});

test('hashtag scope is passed to browsing and rechecked before sending; unrelated results are skipped', async t => {
  const { service, model, calls, prompts, items } = await fixture(t);
  items[0].post.text = 'Recommended post #dancer';
  items[0].matchedHashtags = ['dance']; // Never trust a result's claimed scope.
  const checked = [];
  model.isEnglish = async text => { checked.push(text); return true; };
  await service.start({ mode: 'send', maxPosts: 2, hashtags: '#DANCE' }); await service.task;
  assert.deepEqual(service.current.hashtags, ['dance']);
  assert.deepEqual(calls[0].job.hashtags, ['dance']);
  assert.equal(prompts.length, 1); assert.equal(checked.length, 1);
  assert.equal(service.current.items[0].status, 'skipped');
  assert.match(service.current.items[0].message, /selected hashtag/);
  const replies = calls.filter(call => call.job.action === 'reply');
  assert.equal(replies.length, 1);
  assert.deepEqual(replies[0].job.allowedHashtags, ['dance']);
  assert.equal(replies[0].job.post.postUrl, items[1].post.postUrl);
});

test('a wider scan can find a preview beyond irrelevant results without exceeding the reply limit', async t => {
  const { service, calls, prompts, items } = await fixture(t, 'confirmed', true);
  items[0].post.text = 'Keyword search result about dance #dancer';
  await service.start({ mode: 'preview', maxPosts: 1, hashtags: ['dance'] }); await service.task;
  assert.equal(prompts.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(service.current.scannedPosts, 2);
  assert.match(service.current.message, /1 reply preview.*Checked 2 posts/);
  items[0].post.text = 'Now eligible #dance';
  await service.start({ mode: 'send', maxPosts: 1, hashtags: ['dance'] }); await service.task;
  assert.equal(calls.filter(call => call.job.action === 'reply').length, 1);
  assert.match(service.current.message, /1 reply confirmed/);
});

test('no exact matches reports why a preview is empty without calling the model', async t => {
  const { service, calls, prompts, items } = await fixture(t, 'confirmed', true);
  for (const item of items) item.post.text = 'Unrelated #dancer';
  await service.start({ mode: 'preview', maxPosts: 1, hashtags: ['dance'] }); await service.task;
  assert.equal(calls.length, 1);
  assert.equal(prompts.length, 0);
  assert.match(service.current.message, /No checked captions contained an exact saved hashtag.*Checked 2 posts/);
});

test('missing hashtags cannot start any preview, generation or browser work', async t => {
  const { service, calls, prompts, automation } = await fixture(t);
  for (const mode of ['preview', 'send']) {
    await assert.rejects(service.start({ mode, maxPosts: 1 }), { status: 400 });
  }
  assert.equal(calls.length, 0); assert.equal(prompts.length, 0);
  assert.equal(automation.busy, null);
});

test('only real reply attempts enter comment history; generated previews are excluded', async t => {
  const { service, automation, root } = await fixture(t);
  const history = new CommentHistory(root, automation); await history.initialize();
  service.history = history;
  await service.start({ mode: 'preview', hashtags: ['dance'], maxPosts: 1 }); await service.task;
  assert.equal(history.state().entries.length, 0);
  await service.start({ mode: 'send', hashtags: ['dance'], maxPosts: 1 }); await service.task;
  assert.equal(history.state().entries.length, 1);
  assert.equal(history.state().entries[0].status, 'confirmed');
  assert.deepEqual(history.state().entries[0].hashtags, ['dance']);
  assert.equal(history.state().entries[0].model, 'gemma3:4b');
});

test('approved preview sends only the reviewed target and exact approved words, once', async t => {
  const { service, calls, prompts } = await fixture(t);
  await service.start({ hashtags: ['dance'], mode: 'preview', maxPosts: 2 }); await service.task;
  const [first, second] = service.current.items;
  const body = { runId: service.current.id, postUrl: second.post.postUrl, targetId: second.target.id, draftText: second.text,
    approvedText: 'That timing still made me smile.', confirm: true };
  for (const bad of [{ confirm: false }, { draftText: 'Edited after review' }, { postUrl: first.post.postUrl }, { runId: 'stale' }]) {
    await assert.rejects(service.sendPreview({ ...body, ...bad }));
  }
  assert.equal(calls.length, 1);
  const result = await service.sendPreview(body);
  assert.equal(result.status, 'confirmed');
  assert.equal(calls[1].job.text, body.approvedText);
  assert.equal(calls[1].job.target.id, second.target.id);
  assert.equal(calls[1].job.post.postUrl, second.post.postUrl);
  assert.equal(prompts.length, 2);
  assert.equal(first.status, 'draft');
  await assert.rejects(service.sendPreview(body), { status: 409 });
  assert.equal(calls.length, 2);
});

test('an archived review stays pinned after a new preview replaces the last run', async t => {
  const { service, root, calls } = await fixture(t);
  await service.start({ hashtags: ['dance'], mode: 'preview', maxPosts: 1 }); await service.task;
  const id = service.current.id;
  const snapshot = structuredClone(service.current);
  const [draft] = snapshot.items;
  draft.reviewText = 'That timing still made me smile.';
  const reviews = path.join(root, 'feed-replies', 'reviews');
  await fs.mkdir(reviews);
  await fs.writeFile(path.join(reviews, `${id}.json`), JSON.stringify(snapshot));
  await service.start({ hashtags: ['dance'], mode: 'preview', maxPosts: 1 }); await service.task;
  const currentId = service.current.id;
  assert.notEqual(currentId, id);
  const body = { runId: id, postUrl: draft.post.postUrl, targetId: draft.target.id, draftText: draft.text, confirm: true };
  await assert.rejects(service.sendPreview({ ...body, approvedText: 'Unexpected edit.' }), { status: 409 });
  assert.equal(calls.length, 2);
  assert.equal((await service.sendPreview({ ...body, approvedText: draft.reviewText })).status, 'confirmed');
  assert.equal(service.current.id, currentId);
  assert.equal(service.current.items[0].status, 'draft');
  assert.equal(JSON.parse(await fs.readFile(path.join(reviews, `${id}.json`), 'utf8')).items[0].status, 'confirmed');
});
