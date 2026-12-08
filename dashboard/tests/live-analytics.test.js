import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { buildLiveReport, LiveAnalytics } from '../lib/live-analytics.js';
import { buildSocialAnalytics } from '../lib/social-analytics.js';

const now = Date.parse('2026-11-10T14:00:00Z');
const published = (postUrl, extra = {}) => ({ platform: 'linkedin', postUrl, status: 'published', publishedAt: '2026-10-08T08:00:00Z', ...extra });
const urls = ['https://www.linkedin.com/feed/update/urn:li:activity:1/', 'https://www.linkedin.com/feed/update/urn:li:activity:2/'];
const key = n => `linkedin:/feed/update/urn:li:activity:${n}`;
const reading = { impressions: 123, likes: 10, comments: 2, clicks: 3, membersReached: 78, recordedAt: new Date(now).toISOString() };

test('live totals use known counts for saved published posts and never add unique reach across posts', () => {
  const all = buildSocialAnalytics([], { now, range: 'all', platform: 'linkedin' });
  const posts = [published(urls[0]), published(urls[0] + '?tracking=true'), published(urls[1]),
    published('https://example.test/some-post'), published('https://www.linkedin.com/feed/update/urn:li:activity:3/', { status: 'draft' })];
  const report = buildLiveReport(all, posts, { [key(1)]: reading, [key(2)]: { ...reading, likes: null, comments: 0 } });
  assert.equal(report.trackedPosts, 2);
  assert.equal(report.summary.impressions, 246);
  assert.equal(report.summary.likes, 10);
  assert.equal(report.summary.comments, 2);
  assert.equal(report.summary.membersReached, null);
  assert.deepEqual(report.coverage.likes, { measured: 1, total: 2 });
  assert.equal(report.summary.engagementRate, 12.2);
  assert.deepEqual(report.engagement, { method: 'interactions-impressions', measured: 1, total: 2, value: 12.2 });
  assert.deepEqual(report.reach, { kind: 'average-post', measured: 2, total: 2, value: 78 });
  const single = buildLiveReport(all, [posts[0]], { [key(1)]: reading });
  assert.equal(single.summary.membersReached, 78);
  assert.equal(single.summary.engagementRate, 12.2);
  assert.equal(buildLiveReport(buildSocialAnalytics([], { now, range: '30' }), posts, {}).trackedPosts, 0);
});

test('engagement pairs each numerator with its own denominator and never assumes missing counts are zero', () => {
  const all = buildSocialAnalytics([], { now, range: 'all' });
  const posts = [published(urls[0]), published(urls[1]), published('https://www.instagram.com/p/one/', { platform: 'instagram' })];
  const report = buildLiveReport(all, posts, {
    [key(1)]: { impressions: 100, likes: 10, comments: 0, clicks: 0 },
    [key(2)]: { impressions: 900, likes: null, comments: 50, clicks: 20 },
    'instagram:/p/one': { likes: 200, comments: 5 }
  });
  assert.equal(report.summary.engagementRate, 10);
  assert.equal(report.engagement.measured, 1);
  assert.equal(report.engagement.total, 3);
  assert.equal(report.summary.membersReached, null);
  assert.equal(report.reach.value, null);
});

test('Instagram engagement by views uses the widest matched cohort and labels its basis', () => {
  const all = buildSocialAnalytics([], { now, range: 'all', platform: 'instagram' });
  const posts = ['one', 'two', 'three'].map(id => published(`https://www.instagram.com/p/${id}/`, { platform: 'instagram' }));
  const report = buildLiveReport(all, posts, {
    'instagram:/p/one': { views: 100, likes: 10, comments: 0, membersReached: 80 },
    'instagram:/p/two': { views: 300, likes: 2, comments: 4, membersReached: 160 },
    'instagram:/p/three': { views: 500, likes: null, comments: 100 }
  });
  assert.deepEqual(report.engagement, { method: 'likes-comments-views', measured: 2, total: 3, value: 4 });
  assert.deepEqual(report.reach, { kind: 'average-post', measured: 2, total: 3, value: 120 });
  assert.equal(report.summary.membersReached, null);
  const zeros = buildLiveReport(all, [posts[0]], { 'instagram:/p/one': { views: 100, likes: 0, comments: 0, membersReached: 0 } });
  assert.equal(zeros.summary.engagementRate, 0);
  assert.equal(zeros.reach.value, 0);
  const noViews = buildLiveReport(all, [posts[0]], { 'instagram:/p/one': { views: 0, likes: 0, comments: 0 } });
  assert.equal(noViews.summary.engagementRate, null);
});

test('platform-reported rates are weighted using only their measured posts, and cross-platform reach is never unique', () => {
  const all = buildSocialAnalytics([], { now, range: 'all' });
  const posts = [published(urls[0]), published(urls[1]), published('https://www.instagram.com/p/one/', { platform: 'instagram' })];
  const report = buildLiveReport(all, posts, {
    [key(1)]: { impressions: 100, engagementRate: 10, membersReached: 80 },
    [key(2)]: { impressions: 300, engagementRate: 2, membersReached: 160 },
    'instagram:/p/one': { membersReached: 0 }
  });
  assert.deepEqual(report.engagement, { method: 'platform-impressions', measured: 2, total: 3, value: 4 });
  assert.equal(report.summary.membersReached, null);
  assert.equal(report.reach.value, 80);
  const twoPlatforms = buildLiveReport(all, [posts[0], posts[2]], {
    [key(1)]: { membersReached: 80 }, 'instagram:/p/one': { membersReached: 80 }
  });
  assert.equal(twoPlatforms.summary.membersReached, null);
  assert.equal(twoPlatforms.reach.value, 80);
});

test('read-only sync persists measurements, preserves them after failures, and keeps imported and historical reports separate', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-live-analytics-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('socialboss-live-analytics-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  const store = { list: () => [published(urls[0]), published('https://www.instagram.com/p/test/', { platform: 'instagram' })] };
  let available = true;
  const automation = { busy: { platform: 'instagram' }, accounts: async () => [{ id: 'linkedin', session: 'saved' }, { id: 'instagram', session: 'saved' }],
    platform: () => ({ sessionDirectory: root }), run: async (args, module) => {
      assert.equal(module, 'linkedin_automation.analytics_cli');
      const request = JSON.parse(await fs.readFile(args[1], 'utf8'));
      assert.equal(request.platform, 'linkedin');
      assert.equal(request.posts.length, 1);
      if (available) await fs.writeFile(request.resultFile, JSON.stringify({ [key(1)]: reading }));
    } };
  const live = new LiveAnalytics(root, store, automation, { now: () => now });
  await live.initialize();
  const all = buildSocialAnalytics([], { now, range: 'all' });
  await live.start(all);
  await assert.rejects(live.start(all), { status: 409 });
  await live.task;
  assert.equal(live.state().sync.measured, 1);
  assert.equal(live.state().sync.eligible, 2);
  assert.equal(live.report(all).summary.impressions, 123);
  available = false;
  await live.start(all); await live.task;
  assert.equal(live.state().sync.status, 'unavailable');
  const history = (await fs.readFile(path.join(root, 'analytics', 'collection-history.jsonl'), 'utf8'))
    .trim().split('\n').map(line => JSON.parse(line));
  assert.equal(history.length, 2);
  assert.equal(history[0].measured, 1);
  assert.equal(history[0].readings[key(1)].impressions, 123);
  assert.equal(history[1].measured, 0);
  assert.deepEqual(history[1].readings, {});
  const restarted = new LiveAnalytics(root, store, automation, { now: () => now });
  await restarted.initialize();
  assert.equal(restarted.report(all).summary.impressions, 123);
  const imported = buildSocialAnalytics([{ platform: 'linkedin', from: null, to: all.to, impressions: 500, recordedAt: reading.recordedAt }], { now, range: 'all' });
  assert.equal(restarted.report(imported).summary.impressions, 500);
  await assert.rejects(restarted.start(imported), /imported account report/);
  const historical = buildSocialAnalytics([], { now, range: 'all', to: '2026-11-09' });
  assert.equal(restarted.report(historical).summary.impressions, null);
  await assert.rejects(restarted.start(historical), /ending today/);
});

test('automatic analytics collects available saved-post metrics every 20 minutes', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-auto-analytics-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    await fs.rm(root, { recursive: true, force: true });
  });
  const store = { list: () => [published(urls[0])] };
  let runs = 0;
  const automation = { busy: null, accounts: async () => [{ id: 'linkedin', session: 'saved' }],
    platform: () => ({ sessionDirectory: root }), async run(args) {
      runs++;
      const request = JSON.parse(await fs.readFile(args[1], 'utf8'));
      await fs.writeFile(request.resultFile, JSON.stringify({ [key(1)]: reading }));
    } };
  const live = new LiveAnalytics(root, store, automation, { now: () => now });
  await live.initialize();
  await live.configureAuto(true);
  await live.autoTick(now);
  assert.equal(runs, 1);
  assert.equal(live.state().autoSync.nextAt, new Date(now + 20 * 60 * 1000).toISOString());
  assert.equal(live.report(buildSocialAnalytics([], { now, range: 'all' })).summary.impressions, 123);
  await live.autoTick(now + 10 * 60 * 1000);
  assert.equal(runs, 1);
  const restarted = new LiveAnalytics(root, store, automation, { now: () => now });
  await restarted.initialize();
  assert.equal(restarted.state().autoSync.enabled, true);
  assert.equal(restarted.state().autoSync.intervalMinutes, 20);
  await restarted.autoTick(now + 20 * 60 * 1000);
  assert.equal(runs, 2);
});

test('sync discovers connected account posts when Socialboss has no saved posts', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-owned-analytics-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    await fs.rm(root, { recursive: true, force: true });
  });
  const owned = { platform: 'instagram', postUrl: 'https://www.instagram.com/p/owned123/',
    publishedAt: '2026-11-10T04:00:00Z', text: 'IDSSPL post', source: 'Instagram post insights',
    metrics: { views: 43, membersReached: 17, likes: 2, comments: 0, clicks: 0 } };
  const offsets = [];
  const automation = { busy: null, accounts: async () => [{ id: 'instagram', session: 'saved' },
    { id: 'linkedin', session: 'saved' }],
    platform: () => ({ sessionDirectory: root }), async run(args, module) {
      assert.equal(module, 'linkedin_automation.owned_analytics_cli');
      const request = JSON.parse(await fs.readFile(args[1], 'utf8'));
      assert.equal(request.platform, 'instagram');
      offsets.push(request.offset);
      await fs.writeFile(request.resultFile, JSON.stringify({ posts: [owned], warning: null, hasMore: offsets.length === 1 }));
      return { code: 0 };
    } };
  const live = new LiveAnalytics(root, { list: () => [] }, automation, { now: () => now, collectOwned: true });
  await live.initialize();
  const all = buildSocialAnalytics([], { now, range: 'all', platform: 'instagram' });
  await live.start(all); await live.task;
  const report = live.report(all);
  assert.equal(report.trackedPosts, 1);
  assert.equal(report.summary.views, 43);
  assert.equal(report.summary.likes, 2);
  assert.equal(report.summary.impressions, null);
  assert.equal(report.summary.membersReached, 17);
  assert.equal(report.postDetails[0].postUrl, owned.postUrl);
  assert.equal(live.state().olderPostsPending, true);
  const restarted = new LiveAnalytics(root, { list: () => [] }, automation, { now: () => now, collectOwned: true });
  await restarted.initialize();
  assert.equal(restarted.report(all).summary.views, 43);
  await restarted.start(all); await restarted.task;
  assert.deepEqual(offsets, [0, 0]); // Manual sync refreshes recent posts, not the backfill cursor.
  assert.equal(restarted.state().olderPostsPending, false);
});

test('automatic backfill refreshes recent counters and recovers from an empty last page', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-analytics-freshness-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const offsets = [];
  const owned = { platform: 'instagram', postUrl: 'https://www.instagram.com/p/recent123/',
    publishedAt: '2026-11-10T04:00:00Z', text: 'Recent company post',
    source: 'Instagram post insights', metrics: { views: 99, likes: 2, comments: 0 } };
  const automation = { busy: null, accounts: async () => [{ id: 'instagram', session: 'saved' }],
    platform: () => ({ sessionDirectory: root }), async run(args) {
      const request = JSON.parse(await fs.readFile(args[1], 'utf8'));
      offsets.push(request.offset);
      const result = request.offset === 0 ? { posts: [owned], hasMore: true, warning: null }
        : { posts: [], hasMore: false, warning: null };
      await fs.writeFile(request.resultFile, JSON.stringify(result));
      return { code: 0 };
    } };
  const live = new LiveAnalytics(root, { list: () => [] }, automation, { now: () => now, collectOwned: true });
  await live.initialize();
  live.ownedCursors.instagram = 24;
  const report = buildSocialAnalytics([], { now, range: 'all', platform: 'instagram' });
  await live.start(report, { automatic: true }); await live.task;
  assert.deepEqual(offsets, [0, 24]);
  assert.equal(live.report(report).summary.views, 99);
  assert.equal(live.ownedCursors.instagram, 0);
  const restarted = new LiveAnalytics(root, { list: () => [] }, automation, { now: () => now, collectOwned: true });
  await restarted.initialize();
  assert.equal(restarted.ownedCursors.instagram, 0);
  assert.equal(restarted.report(report).summary.views, 99);
});
