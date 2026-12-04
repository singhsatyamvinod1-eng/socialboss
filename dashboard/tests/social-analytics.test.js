import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildSocialAnalytics, SocialAnalytics } from '../lib/social-analytics.js';

const now = Date.parse('2026-10-08T12:00:00Z');
const options = { now, range: '30' };
const row = (platform, extra = {}) => ({ platform, from: '2026-09-09', to: '2026-10-08',
  impressions: 1000, clicks: 20, likes: 70, comments: 10, membersReached: 600,
  source: 'Platform account analytics export', recordedAt: '2026-10-08T11:00:00Z', ...extra });
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-social-analytics-test-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('socialboss-social-analytics-test-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  const store = new SocialAnalytics(root, { now: () => now }); await store.initialize();
  return { root, store };
}

test('six social metrics cover four platforms; complete counts give a weighted rate', () => {
  const report = buildSocialAnalytics([row('instagram'), row('linkedin', { impressions: 3000 }), row('facebook'), row('x')], options);
  assert.equal(report.channels.length, 4);
  assert.deepEqual(Object.keys(report.summary), ['impressions', 'clicks', 'likes', 'comments', 'membersReached', 'engagementRate']);
  assert.equal(report.summary.impressions, 6000);
  assert.equal(report.summary.membersReached, 2400);
  assert.equal(report.summary.engagementRate, 6.67);
  assert.equal(report.coverage.impressions.measured, 4);
  assert.equal(buildSocialAnalytics([row('instagram')], { ...options, platform: 'instagram' }).summary.engagementRate, 10);
});

test('unknown is distinct from zero and a partial platform group cannot fabricate an engagement rate', () => {
  const report = buildSocialAnalytics([row('instagram', { clicks: 0 })], options);
  assert.equal(report.summary.clicks, 0);
  assert.equal(report.coverage.clicks.measured, 1);
  assert.equal(report.summary.engagementRate, null);
  assert.equal(buildSocialAnalytics([], options).summary.comments, null);
  assert.equal(buildSocialAnalytics([row('instagram', { clicks: null })], { ...options, platform: 'instagram' }).summary.engagementRate, null);
  assert.equal(buildSocialAnalytics([row('instagram', { impressions: 0 })], { ...options, platform: 'instagram' }).summary.engagementRate, null);
});

test('select exact account period and latest revision without adding overlapping reach or cumulative snapshots', () => {
  const report = buildSocialAnalytics([row('instagram'), row('instagram', { membersReached: 700 }),
    row('instagram', { from: '2026-10-02', membersReached: 200 }),
    row('instagram', { to: '2026-10-07', membersReached: 100 }),
    row('x', { from: null })], { ...options, platform: 'instagram' });
  assert.equal(report.summary.membersReached, 700);
  assert.equal(report.summary.impressions, 1000);
  assert.equal(buildSocialAnalytics([row('x', { from: null })], { ...options, range: 'all', platform: 'x' }).summary.likes, 70);
  assert.equal(buildSocialAnalytics([row('x')], { ...options, to: '2026-10-07' }).summary.likes, null);
});

test('custom date range selects only matching account totals and carries through to the CSV template', async t => {
  const custom = { range: 'custom', from: '2026-10-02', to: '2026-10-08', platform: 'instagram', now };
  const report = buildSocialAnalytics([row('instagram'), row('instagram', { from: custom.from, likes: 9 })], custom);
  assert.equal(report.from, custom.from);
  assert.equal(report.to, custom.to);
  assert.equal(report.summary.likes, 9);
  const { store } = await fixture(t);
  assert.match(store.template(custom), /instagram,2026-10-02,2026-10-08,,,,,,\r\n/);
});

test('filters reject invalid dates, platforms and ranges, using India calendar dates', () => {
  assert.equal(buildSocialAnalytics([], { now: Date.parse('2026-10-07T19:00:00Z'), range: '7' }).to, '2026-10-08');
  for (const invalid of [{ range: '20' }, { platform: 'gmail' }, { to: '2026-02-30' }, { to: '2027-01-01' },
    { range: 'custom' }, { range: 'custom', from: '2026-02-30' },
    { range: 'custom', from: '2026-10-09' }]) {
    assert.throws(() => buildSocialAnalytics([], { ...options, ...invalid }), { status: 400 });
  }
});

test('recent updates show the newest ten imports, retain revisions and follow the platform filter across periods', () => {
  const records = Array.from({ length: 12 }, (_, index) => row(index % 2 ? 'instagram' : 'linkedin',
    { id: String(index), from: '2026-10-02', likes: index }));
  records.push(row('facebook', { id: 'future', from: '2026-10-02', recordedAt: '2026-10-09T00:00:00Z' }),
    row('x', { id: 'invalid', from: '2026-10-02', recordedAt: 'invalid' }));
  const report = buildSocialAnalytics(records, options);
  assert.deepEqual(report.recentUpdates.map(update => update.id), ['11', '10', '9', '8', '7', '6', '5', '4', '3', '2']);
  assert.equal(report.summary.likes, null); // Recent imports can describe a different reporting period.
  assert.equal(report.recentUpdates[0].likes, 11);
  assert.equal(report.recentUpdates[0].name, 'Instagram');
  const selected = buildSocialAnalytics(records, { ...options, platform: 'linkedin' });
  assert.equal(selected.recentUpdates.length, 6);
  assert.ok(selected.recentUpdates.every(update => update.platform === 'linkedin'));
  assert.deepEqual(buildSocialAnalytics([], options).recentUpdates, []);
});

test('recent updates sort by actual import time before insertion order', () => {
  const records = [row('instagram', { id: 'new', recordedAt: '2026-10-08T10:00:00Z' }),
    row('linkedin', { id: 'old', recordedAt: '2026-10-07T11:00:00Z' })];
  assert.deepEqual(buildSocialAnalytics(records, options).recentUpdates.map(update => update.id), ['new', 'old']);
});

test('recent reporting mode lists imports across periods without aggregating mismatched totals', async t => {
  const records = [row('instagram'), row('x', { from: null })];
  const report = buildSocialAnalytics(records, { ...options, range: 'recent', to: '2020-01-01' });
  assert.equal(report.range, 'recent');
  assert.equal(report.scope, 'social-updates');
  assert.equal(report.from, null);
  assert.equal(report.to, '2026-10-08');
  assert.equal(report.recentUpdates.length, 2);
  assert.ok(Object.values(report.summary).every(value => value === null));
  assert.equal(buildSocialAnalytics(records, { ...options, range: 'recent', platform: 'instagram' }).recentUpdates.length, 1);
  const { store } = await fixture(t);
  assert.throws(() => store.template({ range: 'recent' }), /dated reporting period/);
});

test('CSV import validates all rows before persistence, handles quoted sources and retains report revisions after restart', async t => {
  const { root, store } = await fixture(t);
  const csv = 'platform,from,to,impressions,clicks,likes,comments,membersReached,source\r\n'
    + 'instagram,2026-09-09,2026-10-08,1000,20,70,10,600,"Insights, October"\r\n';
  assert.equal((await store.import({ csv })).imported, 1);
  assert.equal(store.report().summary.likes, 70);
  assert.equal(store.report().channels.find(channel => channel.id === 'instagram').source, 'Insights, October');
  await store.import({ records: [row('instagram', { likes: 80 })] });
  const resumed = new SocialAnalytics(root, { now: () => now }); await resumed.initialize();
  assert.equal(resumed.state().revision, 2);
  assert.equal(resumed.report().summary.likes, 80);
  assert.equal(resumed.report().recentUpdates.length, 2);
  assert.equal(resumed.report().recentUpdates[0].likes, 80);
  for (const records of [[row('instagram'), row('facebook', { likes: -1 })], [row('instagram'), row('instagram')],
    [row('outlook')], [row('instagram', { source: '' })], [row('instagram', { to: '2026-10-09' })],
    [row('instagram', { from: '2026-10-09' })], [row('instagram', { membersReached: 1.5 })]]) {
    await assert.rejects(resumed.import({ records }), { status: 400 });
    assert.equal(resumed.state().revision, 2);
  }
});

test('CSV template preserves blanks, accepts reordered columns, and import errors do not block the next import', async t => {
  const { store } = await fixture(t);
  const template = store.template({ range: '7', platform: 'x' });
  assert.match(template, /x,2026-10-02,2026-10-08,,,,,,\r\n/);
  await assert.rejects(store.import({ csv: template }), /at least one measured value/);
  await assert.rejects(store.import({ csv: 'platform,platform\nx,x' }), /template columns/);
  await assert.rejects(store.import({ csv: '"unfinished' }), /unfinished/);
  const csv = '\uFEFFsource,members reached,comments,likes,clicks,impressions,to,from,platform\n'
    + 'X account analytics,,0,0,,10,2026-10-08,2026-10-02,Twitter\n';
  await store.import({ csv });
  const report = store.report({ range: '7', platform: 'x' });
  assert.equal(report.summary.comments, 0);
  assert.equal(report.summary.likes, 0);
  assert.equal(report.summary.clicks, null);
  assert.equal(report.summary.membersReached, null);
});
