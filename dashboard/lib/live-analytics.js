import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppError, dateInZone, platforms } from './platforms.js';
import { buildSocialAnalytics } from './social-analytics.js';
import { writeJson } from './store.js';

export const liveKeys = ['impressions', 'views', 'clicks', 'likes', 'reactions', 'comments', 'reposts', 'membersReached'];
const ownedPlatforms = new Set(['instagram', 'linkedin', 'facebook']);
const platformHosts = { linkedin: 'linkedin.com', instagram: 'instagram.com', facebook: 'facebook.com', x: 'x.com' };
const zone = 'Asia/Kolkata';
const AUTO_INTERVAL_MS = 20 * 60 * 1000;
const count = value => Number.isSafeInteger(value) && value >= 0;

function engagementFor(readings, total) {
  // Each candidate uses the same posts for both sides of its formula. Never
  // divide partial interaction totals by impressions from a different cohort.
  const definitions = [
    { method: 'interactions-impressions', denominator: 'impressions',
      accepts: sample => ['likes', 'comments', 'clicks', 'impressions'].every(key => count(sample?.[key])),
      numerator: sample => sample.likes + sample.comments + sample.clicks },
    { method: 'platform-impressions', denominator: 'impressions',
      accepts: sample => Number.isFinite(sample?.engagementRate) && sample.engagementRate >= 0 && count(sample?.impressions),
      numerator: sample => sample.engagementRate / 100 * sample.impressions },
    { method: 'likes-comments-views', denominator: 'views',
      accepts: sample => ['likes', 'comments', 'views'].every(key => count(sample?.[key])),
      numerator: sample => sample.likes + sample.comments }
  ];
  const candidates = definitions.map(definition => {
    const eligible = readings.filter(sample => definition.accepts(sample) && sample[definition.denominator] > 0);
    const denominator = eligible.reduce((sum, sample) => sum + sample[definition.denominator], 0);
    return { method: definition.method, measured: eligible.length, total,
      value: denominator ? Math.round(eligible.reduce((sum, sample) => sum + definition.numerator(sample), 0) / denominator * 10_000) / 100 : null };
  });
  // Prefer the widest measured cohort; ties preserve the standard formula.
  return candidates.reduce((best, candidate) => candidate.measured > best.measured ? candidate : best,
    { method: null, measured: 0, total, value: null });
}

function publishedPosts(posts, { platform, from, to, range }) {
  const unique = new Map();
  for (const post of posts) {
    if (post.status !== 'published' || !Object.hasOwn(platformHosts, post.platform) || (platform !== 'all' && post.platform !== platform)) continue;
    const timestamp = Date.parse(post.publishedAt);
    if (!Number.isFinite(timestamp) && range !== 'all') continue;
    if (Number.isFinite(timestamp)) {
      const date = dateInZone(timestamp, zone);
      if (date > to || (from && date < from)) continue;
    }
    try {
      const url = new URL(post.postUrl), host = platformHosts[post.platform];
      if (url.protocol !== 'https:' || ![host, `www.${host}`].includes(url.hostname) || url.username || url.password || url.port) continue;
      const pathname = url.pathname.replace(/\/$/, '');
      const key = `${post.platform}:${post.platform === 'x' ? pathname.split('/').at(-1) : pathname}${post.platform === 'facebook' ? ':' + (url.searchParams.get('story_fbid') || url.searchParams.get('id') || '') : ''}`;
      unique.set(key, { key, platform: post.platform, postUrl: url.href, timestamp, text: post.text,
        source: post.source || 'Socialboss published post' });
    } catch { /* Ignore invalid post links. */ }
  }
  return [...unique.values()].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
}

export function buildLiveReport(report, posts, samples) {
  const tracked = publishedPosts(posts, report);
  const channels = report.channels.map(channel => {
    const selected = tracked.filter(post => post.platform === channel.id);
    const readings = selected.map(post => samples[post.key]);
    const metricCoverage = {};
    const metrics = Object.fromEntries(liveKeys.map(key => {
      const measured = readings.filter(sample => Number.isSafeInteger(sample?.[key]) && sample[key] >= 0);
      // Unique viewers of multiple posts overlap; only a platform's account report can deduplicate them.
      const valid = key === 'membersReached' && selected.length !== 1 ? [] : measured;
      metricCoverage[key] = valid.length;
      return [key, valid.length ? valid.reduce((sum, sample) => sum + sample[key], 0) : null];
    }));
    const measuredAt = readings.flatMap(sample => sample?.recordedAt ? [sample.recordedAt] : []).sort().at(-1) || null;
    const engagement = engagementFor(readings, selected.length);
    return { ...channel, ...metrics, measuredAt, source: measuredAt ? 'Connected account posts' : null,
      posts: selected.length, measuredPosts: readings.filter(Boolean).length, metricCoverage,
      engagementRate: engagement.value, engagement };
  });
  const coverage = {}, summary = {};
  for (const key of liveKeys) {
    const eligible = channels.filter(channel => channel[key] !== null);
    coverage[key] = { measured: eligible.reduce((sum, channel) => sum + channel.metricCoverage[key], 0), total: tracked.length };
    summary[key] = eligible.length ? eligible.reduce((sum, channel) => sum + channel[key], 0) : null;
  }
  const readings = tracked.map(post => samples[post.key]);
  const engagement = engagementFor(readings, tracked.length);
  summary.engagementRate = engagement.value;
  coverage.engagementRate = { measured: engagement.measured, total: tracked.length };
  // Even one post on each of two platforms can reach the same person.
  if (tracked.length !== 1) {
    summary.membersReached = null;
    coverage.membersReached = { measured: 0, total: tracked.length };
  }
  const reached = readings.filter(sample => count(sample?.membersReached));
  const reach = { kind: tracked.length === 1 ? 'post' : 'average-post', measured: reached.length, total: tracked.length,
    value: reached.length ? Math.round(reached.reduce((sum, sample) => sum + sample.membersReached, 0) / reached.length) : null };
  const postDetails = tracked.map(post => ({ platform: post.platform, postUrl: post.postUrl, text: post.text,
    publishedAt: Number.isFinite(post.timestamp) ? new Date(post.timestamp).toISOString() : null,
    source: post.source, ...(samples[post.key] || {}) }));
  // Keep the original scope token readable by dashboard bundles already deployed on Vercel.
  return { ...report, scope: 'saved-posts', collection: 'connected-account-posts', summary, coverage, channels, postDetails, engagement, reach,
    trackedPosts: tracked.length, measuredPosts: channels.reduce((sum, channel) => sum + channel.measuredPosts, 0) };
}

export class LiveAnalytics {
  constructor(root, store, automation, { now = () => Date.now(), collectOwned = false, xAuth = null } = {}) {
    this.xAuth = xAuth;
    this.folder = path.join(root, 'analytics'); this.store = store; this.automation = automation;
    this.now = now; this.collectOwned = collectOwned; this.samples = {}; this.ownedPosts = []; this.ownedCursors = {};
    this.job = null; this.revision = 0;
    this.autoFile = path.join(this.folder, 'auto-sync.json');
    this.auto = { enabled: false, intervalMinutes: 20, nextAt: null, lastAt: null, status: '' };
    this.autoTimer = null; this.autoTicking = false;
  }
  async initialize() {
    try {
      const data = JSON.parse(await fs.readFile(path.join(this.folder, 'post-metrics.json'), 'utf8'));
      this.samples = data.samples; this.revision = data.revision;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    try { this.auto = { ...this.auto, ...JSON.parse(await fs.readFile(this.autoFile, 'utf8')) }; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    try { this.ownedPosts = JSON.parse(await fs.readFile(path.join(this.folder, 'owned-posts.json'), 'utf8')).posts || []; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    try { this.ownedCursors = JSON.parse(await fs.readFile(path.join(this.folder, 'owned-cursors.json'), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  state() { return { liveRevision: this.revision, sync: this.job, autoSync: this.auto,
    olderPostsPending: Object.values(this.ownedCursors).some(value => value > 0) }; }
  async configureAuto(enabled) {
    if (typeof enabled !== 'boolean') throw new AppError('Choose whether automatic analytics collection is on or off.');
    this.auto = { ...this.auto, enabled, intervalMinutes: 20,
      nextAt: enabled ? this.auto.enabled ? this.auto.nextAt : new Date(this.now()).toISOString() : null,
      status: enabled ? this.auto.status : '' };
    await writeJson(this.autoFile, this.auto);
    return this.auto;
  }
  startAuto() {
    if (this.autoTimer) return;
    const tick = () => { void this.autoTick().catch(error => { console.error('Automatic analytics check failed:', error); }); };
    this.autoTimer = setInterval(tick, 15_000);
    this.autoTimer.unref(); tick();
  }
  stopAuto() { if (this.autoTimer) clearInterval(this.autoTimer); this.autoTimer = null; }
  async autoTick(now = this.now()) {
    if (this.autoTicking || !this.auto.enabled || this.starting || this.task || this.automation.busy ||
        (this.auto.nextAt && Date.parse(this.auto.nextAt) > now)) return;
    this.autoTicking = true;
    try {
      this.auto.lastAt = new Date(now).toISOString();
      this.auto.nextAt = new Date(now + AUTO_INTERVAL_MS).toISOString();
      this.auto.status = 'Reading posts and metrics from connected social accounts…';
      await writeJson(this.autoFile, this.auto);
      try {
        await this.start(buildSocialAnalytics([], { range: 'all', now: this.now() }), { automatic: true });
        await this.task;
        this.auto.status = this.job.measured
          ? `Updated metrics for ${this.job.measured} of ${this.job.checked} posts.`
          : `No readable metrics from ${this.job.checked} posts; saved values were kept.`;
      } catch (error) { this.auto.status = error.message || 'Analytics collection was unavailable.'; }
      await writeJson(this.autoFile, this.auto);
    } finally { this.autoTicking = false; }
  }
  report(report) {
    if (report.range === 'recent' || report.to !== dateInZone(this.now(), zone) || report.channels.some(channel => channel.measuredAt)) return report;
    return buildLiveReport(report, [...this.store.list(), ...this.ownedPosts], this.samples);
  }
  async start(report, { automatic = false } = {}) {
    if (report.range === 'recent' || report.to !== dateInZone(this.now(), zone)) throw new AppError('Choose a report ending today to sync current post metrics.');
    if (report.channels.some(channel => channel.measuredAt)) throw new AppError('This selection is showing an imported account report. Change the period or platform to sync saved posts.');
    if (this.starting || this.task) throw new AppError('An analytics sync is already running.', 409);
    const tracked = publishedPosts([...this.store.list(), ...this.ownedPosts], report);
    this.starting = true;
    try {
      const accounts = await this.automation.accounts();
      const ready = new Set(accounts.filter(account => account.session === 'saved').map(account => account.id));
      // Browser sessions and API authorization are separate. Only explicit syncs read the X API.
      const xAuthorized = this.collectOwned && Boolean(this.xAuth?.status().username);
      if (xAuthorized) ready.delete('x');
      const busyPlatform = this.automation.busy?.platform;
      // Readers use independent contexts and never save browser sessions. Leave the active account alone.
      const groups = platforms.filter(platform => ready.has(platform.id) && platform.id !== busyPlatform &&
        (report.platform === 'all' || report.platform === platform.id) &&
        ((this.collectOwned && ownedPlatforms.has(platform.id)) || tracked.some(post => post.platform === platform.id))).map(platform => ({ platform,
        posts: tracked.filter(post => post.platform === platform.id && post.source === 'Socialboss published post').slice(0, 15),
        owned: this.collectOwned && ownedPlatforms.has(platform.id) }));
      if (xAuthorized && !automatic && ['all', 'x'].includes(report.platform))
        groups.push({ platform: platforms.find(platform => platform.id === 'x'), posts: [], oauth: true });
      if (!groups.length) throw new AppError('Connect an IDSSPL account or wait for its active browser task, then sync again.');
      this.job = { status: 'running', total: groups.reduce((sum, group) => sum + group.posts.length + (group.owned ? 12 : 0), 0),
        eligible: tracked.length, checked: 0, measured: 0, startedAt: new Date(this.now()).toISOString(), results: [] };
      this.task = this.run(groups, { automatic }).catch(() => { this.job.status = 'failed'; }).finally(() => {
        this.job.finishedAt = new Date(this.now()).toISOString(); this.task = null;
      });
      return { started: true };
    } finally { this.starting = false; }
  }
  async run(groups, { automatic = false } = {}) {
    for (const { platform, posts, owned, oauth } of groups) {
      if (oauth) {
        this.job.platform = platform.name;
        let result;
        try { result = await this.xAuth.readOwnedPosts(); }
        catch (error) { result = { posts: [], warning: error instanceof AppError ? error.message : 'X could not return post metrics.' }; }
        this.job.total += result.posts.length;
        await this.saveOwned(platform, result, true);
        continue;
      }
      if (owned) {
        // Refresh recent posts on every sync. Backfilling older posts must not
        // leave the newest post's counters unchanged for hours.
        await this.runOwned(platform, { latestOnly: true });
        if (automatic && this.ownedCursors[platform.id] > 0) {
          this.job.total += 12;
          await this.runOwned(platform);
        }
      }
      if (!posts.length) continue;
      const id = randomUUID(), requestFile = path.join(this.folder, `${id}.request.json`), resultFile = path.join(this.folder, `${id}.result.json`);
      this.job.platform = platform.name;
      let results = {};
      try {
        await writeJson(requestFile, { platform: platform.id, posts, resultFile });
        await this.automation.run(['--request', requestFile, '--profile-dir', this.automation.platform(platform.id).sessionDirectory], 'linkedin_automation.analytics_cli');
        results = JSON.parse(await fs.readFile(resultFile, 'utf8'));
      } catch {
        // A failed browser run must not erase existing readings.
        results = { _diagnostics: { browser_error: posts.length } };
      }
      finally { await Promise.all([requestFile, resultFile].map(file => fs.unlink(file).catch(() => {}))); }
      const next = { ...this.samples };
      let measured = 0;
      const readings = {};
      for (const post of posts) {
        const value = results?.[post.key];
        const metrics = Object.fromEntries(liveKeys.map(key => [key, Number.isSafeInteger(value?.[key]) && value[key] >= 0 ? value[key] : null]));
        if (Object.values(metrics).every(metric => metric === null)) continue;
        next[post.key] = { ...metrics, recordedAt: new Date(this.now()).toISOString() }; measured++;
        readings[post.key] = metrics;
      }
      if (measured) {
        const revision = this.revision + 1;
        await writeJson(path.join(this.folder, 'post-metrics.json'), { revision, samples: next });
        this.revision = revision; this.samples = next;
      }
      await fs.appendFile(path.join(this.folder, 'collection-history.jsonl'), JSON.stringify({ schemaVersion: 1,
        checkedAt: new Date(this.now()).toISOString(), platform: platform.id, checked: posts.length, measured,
        readings }) + '\n', 'utf8');
      this.job.checked += posts.length; this.job.measured += measured;
      this.job.results.push({ platform: platform.name, checked: posts.length, measured,
        diagnostics: results?._diagnostics || null });
    }
    this.job.status = this.job.measured ? 'completed' : 'unavailable';
  }
  async runOwned(platform, { latestOnly = false } = {}) {
    const id = randomUUID(), requestFile = path.join(this.folder, `${id}.owned-request.json`),
      resultFile = path.join(this.folder, `${id}.owned-result.json`);
    this.job.platform = platform.name;
    let result = { posts: [], warning: 'Account insights were unavailable.' };
    try {
      const offset = !latestOnly && Number.isSafeInteger(this.ownedCursors[platform.id]) ? this.ownedCursors[platform.id] : 0;
      await writeJson(requestFile, { platform: platform.id, limit: 12, offset, resultFile });
      const process = await this.automation.run(['--request', requestFile, '--profile-dir',
        this.automation.platform(platform.id).sessionDirectory], 'linkedin_automation.owned_analytics_cli');
      if (process.code !== 0) throw new Error(process.output || 'Account collector failed.');
      result = JSON.parse(await fs.readFile(resultFile, 'utf8'));
    } catch { /* Preserve previous readings when a platform is unavailable. */ }
    finally { await Promise.all([requestFile, resultFile].map(file => fs.unlink(file).catch(() => {}))); }
    await this.saveOwned(platform, result, latestOnly);
  }
  async saveOwned(platform, result, latestOnly) {
    await fs.mkdir(this.folder, { recursive: true });
    const incoming = Array.isArray(result.posts) ? result.posts.filter(post => post.platform === platform.id &&
      typeof post.postUrl === 'string' && typeof post.source === 'string') : [];
    const merged = new Map(this.ownedPosts.map(post => [`${post.platform}:${post.postUrl}`, post]));
    for (const post of incoming) merged.set(`${post.platform}:${post.postUrl}`, { ...post, status: 'published' });
    const nextPosts = [...merged.values()];
    const tracked = publishedPosts(incoming.map(post => ({ ...post, status: 'published' })),
      { platform: platform.id, range: 'all', from: null, to: dateInZone(this.now(), zone) });
    const next = { ...this.samples }, readings = {};
    let measured = 0;
    for (const post of tracked) {
      const source = incoming.find(item => item.postUrl === post.postUrl);
      const metrics = Object.fromEntries(liveKeys.map(key => [key,
        Number.isSafeInteger(source?.metrics?.[key]) && source.metrics[key] >= 0 ? source.metrics[key] : null]));
      if (Object.values(metrics).every(value => value === null)) continue;
      next[post.key] = { ...metrics, ...(Number.isFinite(source.metrics.engagementRate)
        ? { engagementRate: source.metrics.engagementRate } : {}), recordedAt: new Date(this.now()).toISOString() }; measured++;
      readings[post.key] = metrics;
    }
    if (incoming.length) {
      await writeJson(path.join(this.folder, 'owned-posts.json'), { posts: nextPosts });
      this.ownedPosts = nextPosts;
    }
    if (typeof result.hasMore === 'boolean' && (incoming.length || result.hasMore || !result.warning)) {
      const nextOffset = result.hasMore
        ? latestOnly ? this.ownedCursors[platform.id] || 12 : (this.ownedCursors[platform.id] || 0) + 12
        : 0;
      this.ownedCursors = { ...this.ownedCursors, [platform.id]: nextOffset };
      await writeJson(path.join(this.folder, 'owned-cursors.json'), this.ownedCursors);
    }
    if (measured) {
      const revision = this.revision + 1;
      await writeJson(path.join(this.folder, 'post-metrics.json'), { revision, samples: next });
      this.revision = revision; this.samples = next;
    }
    await fs.appendFile(path.join(this.folder, 'collection-history.jsonl'), JSON.stringify({ schemaVersion: 2,
      checkedAt: new Date(this.now()).toISOString(), platform: platform.id, checked: incoming.length, measured,
      source: 'connected-account-posts', readings, warning: result.warning || null }) + '\n', 'utf8');
    this.job.checked += incoming.length; this.job.measured += measured;
    this.job.results.push({ platform: platform.name, checked: incoming.length, measured,
      diagnostics: result.warning ? { warning: result.warning } : null });
  }
}
