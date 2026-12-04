import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { PostStore, missedScheduleToleranceMs } from '../lib/store.js';
import { resolveScheduledLocal } from '../lib/schedule-validation.js';
import { readVideoMetadata, validateVideoPublishing } from '../lib/video-validation.js';
import { mp4Fixture } from './mp4-fixture.js';

const now = Date.parse('2026-01-01T00:00:00Z');
const input = overrides => ({ platforms: ['linkedin'], text: 'A scheduled update', mode: 'schedule', timezone: 'Asia/Kolkata', scheduledAt: '2026-01-01T01:00:00Z', ...overrides });
const video = bytes => ({ name: 'clip.mp4', data: bytes.toString('base64') });
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-validation-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^socialboss-validation-/);
    await fs.rm(root, { recursive: true, force: true });
  });
  const store = new PostStore(root); await store.initialize(); return store;
}

test('wall-clock schedules use the chosen zone, including half-hour offsets', () => {
  assert.equal(resolveScheduledLocal('2026-12-10T10:00', 'Asia/Kolkata'), '2026-12-10T04:30:00.000Z');
  assert.equal(resolveScheduledLocal('2026-07-10T10:00', 'America/New_York'), '2026-07-10T14:00:00.000Z');
  assert.equal(resolveScheduledLocal('2026-01-10T10:00', 'America/New_York'), '2026-01-10T15:00:00.000Z');
});

test('impossible dates and DST missing/repeated times are rejected clearly', () => {
  for (const value of ['2026-02-30T10:00', '2026-13-01T10:00', '2026-10-01T24:00', '2026-01-01', '2026-01-01T10:80']) {
    assert.throws(() => resolveScheduledLocal(value, 'UTC'), /valid schedule/);
  }
  assert.throws(() => resolveScheduledLocal('2026-03-08T02:30', 'America/New_York'), /does not exist/);
  assert.throws(() => resolveScheduledLocal('2026-11-01T01:30', 'America/New_York'), /occurs twice/);
  assert.throws(() => resolveScheduledLocal('2026-10-04T02:15', 'Australia/Lord_Howe'), /does not exist/);
  assert.throws(() => resolveScheduledLocal('2026-04-05T01:45', 'Australia/Lord_Howe'), /occurs twice/);
  assert.throws(() => resolveScheduledLocal('2026-10-01T10:00', 'Not/AZone'), /valid time zone/);
});

test('schedule fields persist UTC and local time; edits preserve zone and late policy', async t => {
  const store = await fixture(t);
  const [created] = await store.create(input({ scheduledLocal: '2026-12-10T10:00', missedSchedulePolicy: 'publish' }), now);
  assert.equal(created.scheduledAt, '2026-12-10T04:30:00.000Z');
  assert.equal(created.scheduledLocal, '2026-12-10T10:00');
  const updated = await store.update(created.id, { text: created.text, mode: 'schedule', scheduledLocal: '2026-12-11T10:00' }, now);
  assert.equal(updated.timezone, 'Asia/Kolkata');
  assert.equal(updated.missedSchedulePolicy, 'publish');
  assert.equal(updated.scheduledAt, '2026-12-11T04:30:00.000Z');
  const [legacy] = await store.create(input(), now);
  assert.equal(legacy.scheduledAt, '2026-01-01T01:00:00.000Z');
  assert.equal(legacy.scheduledLocal, '2026-01-01T06:30');
  await assert.rejects(store.create(input({ missedSchedulePolicy: 'whatever' }), now), /missed schedule/);
  await assert.rejects(store.create(input({ scheduledLocal: '2025-01-01T10:00' }), now), /future/);
});

test('overdue schedules become missed even while disconnected, and can be edited or cancelled', async t => {
  const store = await fixture(t);
  const [post] = await store.create(input(), now);
  // Old records without the newly added field are safe by default.
  delete post.missedSchedulePolicy;
  const later = Date.parse(post.scheduledAt) + missedScheduleToleranceMs + 1;
  assert.equal(await store.claimNext(later, []), null);
  assert.equal(store.get(post.id).status, 'missed');
  assert.match(store.get(post.id).error, /more than 30 minutes/);
  const restarted = new PostStore(store.root); await restarted.initialize();
  assert.equal(restarted.get(post.id).status, 'missed');
  assert.equal(await restarted.claimNext(later), null);
  const fixed = await restarted.update(post.id, { text: post.text, mode: 'schedule', scheduledLocal: '2026-01-02T10:00' }, later);
  assert.equal(fixed.status, 'scheduled');
  await restarted.claimNext(Date.parse(fixed.scheduledAt) + missedScheduleToleranceMs + 1, []);
  assert.equal((await restarted.cancel(post.id)).status, 'cancelled');
});

test('30-minute grace boundary and explicit publish-late policy work; queued-now posts retain intent', async t => {
  const store = await fixture(t);
  const [withinGrace] = await store.create(input(), now);
  assert.equal((await store.claimNext(Date.parse(withinGrace.scheduledAt) + missedScheduleToleranceMs)).id, withinGrace.id);
  const [late] = await store.create(input({ missedSchedulePolicy: 'publish' }), now);
  assert.equal((await store.claimNext(now + 5 * 86400000)).id, late.id);
  const [queued] = await store.create(input({ mode: 'now' }), now);
  assert.equal((await store.claimNext(now + 5 * 86400000)).id, queued.id);
});

test('MP4 preflight reads dimensions, rotation, duration, H264 and AAC from bytes', () => {
  const metadata = readVideoMetadata(mp4Fixture({ seconds: 12.5, width: 1920, height: 1080, rotate: true, audio: true }));
  assert.equal(metadata.valid, true, metadata.error);
  assert.equal(metadata.width, 1080); assert.equal(metadata.height, 1920);
  assert.equal(metadata.durationSeconds, 12.5); assert.equal(metadata.videoCodec, 'avc1');
  assert.deepEqual(metadata.audioFormats, [{ codec: 'mp4a', objectType: 2, channels: 2, sampleRate: 44100 }]);
  assert.doesNotThrow(() => validateVideoPublishing(metadata, ['instagram', 'facebook', 'linkedin', 'x'], 'post'));
});

test('truncated files, invalid boxes, missing tracks and malformed codec metadata fail preflight', () => {
  const good = mp4Fixture();
  const brokenSize = Buffer.from(good); brokenSize.writeUInt32BE(0xFFFFFFFF);
  const badConfig = Buffer.from(good); badConfig[badConfig.indexOf('avcC') + 4] = 0;
  const badSps = Buffer.from(good); badSps.writeUInt16BE(0xFFFF, badSps.indexOf('avcC') + 10);
  const noTracks = Buffer.concat([good.subarray(0, 24), Buffer.from([0, 0, 0, 8, 109, 111, 111, 118])]);
  for (const bytes of [good.subarray(0, -1), good.subarray(0, 25), brokenSize, noTracks, badConfig, badSps]) {
    const metadata = readVideoMetadata(bytes); assert.equal(metadata.valid, false);
    assert.throws(() => validateVideoPublishing(metadata, ['facebook'], 'post'), /cannot be scheduled/);
  }
});

test('known codecs, duration, dimensions and story limits are checked per destination', () => {
  const check = (options, platform, placement = 'post') => validateVideoPublishing(readVideoMetadata(mp4Fixture(options)), [platform], placement);
  assert.throws(() => check({ codec: 'hvc1' }, 'facebook'), /H.264/);
  assert.throws(() => check({ audio: true, audioObjectType: 3 }, 'facebook'), /AAC/);
  assert.throws(() => check({ seconds: 141 }, 'x'), /140 seconds/);
  assert.doesNotThrow(() => check({ seconds: 140 }, 'x'));
  assert.throws(() => check({ seconds: 61 }, 'facebook', 'story'), /3 to 60/);
  assert.throws(() => check({ seconds: 2 }, 'linkedin'), /3 seconds/);
  assert.throws(() => check({ width: 320, height: 100 }, 'linkedin'), /256/);
  assert.throws(() => check({ width: 2000, height: 1080 }, 'instagram'), /1920/);
});

test('invalid videos can remain drafts but client metadata cannot permit scheduling', async t => {
  const store = await fixture(t);
  const incomplete = mp4Fixture().subarray(0, 24);
  const [draft] = await store.create(input({ mode: 'draft', video: { ...video(incomplete), videoMetadata: readVideoMetadata(mp4Fixture()) } }), now);
  assert.equal(draft.media[0].videoMetadata.valid, false);
  await assert.rejects(store.update(draft.id, { text: draft.text, mode: 'now', retainedMedia: [draft.media[0].filename] }, now), /cannot be scheduled/);
  assert.equal(store.get(draft.id).status, 'draft');
  await assert.rejects(store.create(input({ video: video(incomplete) }), now), /cannot be scheduled/);
});

test('dispatch rechecks saved bytes and rejects a changed file without blocking other posts', async t => {
  const store = await fixture(t);
  const [bad] = await store.create(input({ mode: 'now', video: video(mp4Fixture()) }), now);
  const [good] = await store.create(input({ mode: 'now', text: 'Next post' }), now + 1);
  await fs.writeFile(store.within(`${bad.folder}/media/${bad.media[0].filename}`), Buffer.from('broken'));
  assert.equal((await store.claimNext(now + 2)).id, good.id);
  assert.equal(store.get(bad.id).status, 'failed');
  assert.match(store.get(bad.id).error, /cannot be scheduled/);
  assert.equal(await store.claimNext(now + 3), null);
});
