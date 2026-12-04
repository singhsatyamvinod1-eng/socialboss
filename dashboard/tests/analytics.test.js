import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildAnalytics } from '../lib/analytics.js';
import { createApplication } from '../server.js';

const now = Date.parse('2026-10-08T12:00:00Z');
const entry = (id, extra = {}) => ({ id, status: 'confirmed', createdAt: '2026-10-07T12:00:00Z',
  text: 'Useful comment', hashtags: ['#FinTech', 'fintech'], ...extra });
const report = (entries, samples = [], options = {}) => buildAnalytics({ timezone: 'Asia/Kolkata', entries, samples }, { now, ...options });

test('analytics contains comment engagement only and distinguishes partial totals from unknown counts', () => {
  const data = report([entry('a', { latest: { likes: 3, replies: [], partial: true } }), entry('b')]);
  assert.equal(data.summary.comments, 2);
  assert.equal(data.summary.likes, 3);
  assert.equal(data.summary.likesMeasured, 1);
  assert.equal(data.summary.reactions, 3);
  assert.equal(data.summary.replies, 0);
  assert.equal(data.summary.repliesPartial, 1);
  assert.equal(data.summary.clicks, null);
  assert.equal(data.summary.impressions, null);
  assert.equal(data.summary.reactingMembers, null);
  assert.equal(data.summary.engagementRate, null);
  assert.equal(data.summary.unmeasured, 1);
  assert.deepEqual(data.reactionTypes, [{ type: 'like', total: 3 }]);
  assert.equal(data.hashtags.length, 1);
  assert.equal(data.hashtags[0].comments, 2);
  assert.equal('publishing' in data, false);
  assert.equal('published' in data.summary, false);
  assert.ok(data.daily.every(day => !('posts' in day)));
});

test('zero readings are measured; absent or invalid counts stay unknown', () => {
  const data = report([entry('a', { latest: { likes: 0, replyCount: 0, clicks: 0, impressions: 0 } }),
    entry('b', { latest: { likes: -1, replyCount: '4', clicks: 1.2 } })]);
  assert.equal(data.summary.likes, 0);
  assert.equal(data.summary.likesMeasured, 1);
  assert.equal(data.summary.repliesMeasured, 1);
  assert.equal(data.summary.engagementRate, null);
  assert.equal(data.topComments.find(row => row.id === 'b').likes, null);
  assert.equal(report([entry('c')]).summary.likes, null);
  assert.equal(report([]).summary.comments, 0);
});

test('India calendar boundaries exclude old, future, deleted and unconfirmed performance records', () => {
  const data = report([entry('boundary', { createdAt: '2026-10-01T18:30:00Z', latest: { likes: 1 } }),
    entry('old', { createdAt: '2026-10-01T18:29:59Z', latest: { likes: 100 } }),
    entry('deleted', { deletedAt: '2026-10-08T02:00:00Z', latest: { likes: 100 } }),
    entry('pending', { status: 'needs_attention', latest: { likes: 100 } }),
    entry('failed', { status: 'failed_before_submit' }), entry('bad', { createdAt: 'invalid' }),
    entry('future', { createdAt: '2026-10-08T13:00:00Z' })], [], { range: '7' });
  assert.equal(data.from, '2026-10-02');
  assert.equal(data.summary.comments, 1);
  assert.equal(data.summary.likes, 1);
  assert.equal(data.summary.deleted, 1);
  assert.equal(data.summary.unconfirmed, 1);
  assert.equal(data.summary.failedSubmissions, 1);
  assert.equal(data.daily[0].comments, 1);
});

test('weighted engagement rate counts likes once inside reactions and needs complete same-group coverage', () => {
  const a = entry('a', { latest: { likes: 10, reactions: 12, reactionCounts: { like: 10, love: 2 },
    replyCount: 3, clicks: 5, impressions: 100 } });
  const b = entry('b', { latest: { likes: 1, replyCount: 1, clicks: 0, impressions: 300 } });
  const data = report([a, b]);
  assert.equal(data.topComments[0].engagementRate, 20);
  assert.equal(data.summary.engagementRate, 5.5); // 22 / 400, not average of per-comment percentages.
  assert.equal(data.hashtags[0].engagementRate, 5.5);
  assert.equal(report([a, entry('missing')]).summary.engagementRate, null);
  assert.equal(report([entry('partial', { latest: { likes: 1, replies: [], partial: true, clicks: 0, impressions: 10 } })]).summary.engagementRate, null);
});

test('reaction members deduplicate across comments and are separate from reply authors', () => {
  const data = report([entry('a', { latest: { likes: 2, reactingMembers: [{ username: 'Alice' }, { username: 'alice' }], replies: [{ author: 'Bob' }] } }),
    entry('b', { latest: { likes: 1, reactingMembers: [{ username: 'Alice' }], reactingMembersPartial: false } })]);
  assert.equal(data.summary.reactingMembers, 1);
  assert.equal(data.summary.membersPartial, true);
  assert.equal(data.summary.membersMeasured, 2);
  assert.deepEqual(data.reactingMembers, [{ id: null, username: 'Alice', name: '', comments: 2 }]);
});

test('trends preserve successful baselines across failed and unreadable checks and allow likes to decrease', () => {
  const sample = (id, date, values) => ({ id, commentId: 'a', checkedAt: date, status: 'found', ...values });
  const data = report([entry('a')], [
    sample('1', '2026-10-01T10:00:00Z', { likes: 5, replies: [{ id: 'r1' }] }),
    sample('2', '2026-10-03T10:00:00Z', { status: 'unavailable', likes: 100 }),
    sample('3', '2026-10-04T10:00:00Z', { likes: null }),
    sample('4', '2026-10-05T10:00:00Z', { likes: 8, replies: [{ id: 'r2' }] }),
    sample('5', '2026-10-06T10:00:00Z', { likes: 6, replies: [{ id: 'r1' }, { id: 'r2' }, { platformCommentId: 'r3' }, { id: 'r3' }] }),
    sample('future', '2026-10-09T10:00:00Z', { likes: 999 }),
    { ...sample('other', '2026-10-05T10:00:00Z', { likes: 999 }), commentId: 'other' }
  ], { range: '7' });
  const fifth = data.daily.find(day => day.date === '2026-10-05');
  const sixth = data.daily.find(day => day.date === '2026-10-06');
  assert.equal(fifth.likeChange, 3);
  assert.equal(fifth.newReplies, 1);
  assert.equal(sixth.likeChange, -2);
  assert.equal(sixth.newReplies, 1);
  assert.equal(data.daily[0].likeChange, null);
  assert.equal(data.quality.likeComparisons, 2);
  assert.equal(data.quality.samples, 4);
});

test('all-time totals include earlier comments while chart is bounded to 90 days; tags overlap', () => {
  const data = report([entry('a', { createdAt: '2025-01-01T00:00:00Z', hashtags: ['fintech', 'banking'], latest: { likes: 2 } })], [], { range: 'all' });
  assert.equal(data.summary.comments, 1);
  assert.equal(data.daily.length, 90);
  assert.equal(data.daily.reduce((sum, day) => sum + day.comments, 0), 0);
  assert.equal(data.hashtags.reduce((sum, row) => sum + row.comments, 0), 2);
  assert.equal(data.from, null);
  assert.throws(() => report([], [], { range: '365' }), { status: 400 });
});

test('social account analytics excludes outgoing comment history; import and export enforce local access', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-analytics-test-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('socialboss-analytics-test-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  const automation = { busy: null, accounts: async () => [], run: () => { throw new Error('Analytics must not launch a browser'); } };
  const app = await createApplication(root, { automation, schedulerEnabled: false });
  const id = 'a'.repeat(64);
  await app.commentHistory.record(id, { post: { platform: 'instagram', postUrl: 'https://www.instagram.com/p/test/' }, text: 'Hello', status: 'confirmed' });
  await app.commentHistory.observe(id, { status: 'found', likes: 4 });
  const url = await app.start(0); t.after(() => app.close());
  const response = await fetch(url + '/api/analytics?range=all');
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.scope, 'saved-posts');
  assert.equal(data.summary.likes, null);
  assert.equal(data.summary.comments, null);
  const { token } = await (await fetch(url + '/api/state')).json();
  const to = data.to;
  const body = JSON.stringify({ records: [{ platform: 'instagram', from: null, to, likes: 8, source: 'Instagram Insights' }] });
  const upload = headers => fetch(url + '/api/analytics/import', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });
  assert.equal((await upload({})).status, 403);
  assert.equal((await upload({ 'X-Socialboss-Token': token, Origin: 'https://evil.test' })).status, 403);
  assert.equal((await upload({ 'X-Socialboss-Token': token })).status, 200);
  const selected = await (await fetch(url + '/api/analytics?range=all&platform=instagram')).json();
  assert.equal(selected.summary.likes, 8);
  assert.equal(selected.coverage.likes.total, 1);
  const template = await fetch(url + '/api/analytics/template?range=all&platform=instagram');
  assert.match(template.headers.get('Content-Disposition'), /attachment/);
  assert.match(await template.text(), /membersReached,source\r\ninstagram,,/);
  const exported = await fetch(url + '/api/analytics/export?range=all');
  assert.match(exported.headers.get('Content-Disposition'), /attachment; filename="socialboss-analytics.json"/);
  assert.equal((await exported.json()).range, 'all');
  assert.equal((await fetch(url + '/api/analytics?range=bad')).status, 400);
  assert.equal((await fetch(url + '/api/analytics', { headers: { Origin: 'https://evil.test' } })).status, 403);
});
