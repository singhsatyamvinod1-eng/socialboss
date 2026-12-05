import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { AppError } from './platforms.js';
import { writeJson } from './store.js';
import { normalizeHashtags, matchingHashtags } from './hashtags.js';

const defaultTone = 'Helpful, specific and curiosity-building. Invite a profile visit only when relevant.';
const AUTO_INTERVAL_MINUTES = 20;
const AUTO_REPLIES_PER_RUN = 3;
const AUTO_RETRY_MS = 2 * 60 * 1000;
const AUTO_SCAN_POSTS = 10;
const DEFAULT_AUTO_TIMEZONE = 'Asia/Kolkata';
const dateFormatters = new Map();
const validClockTime = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const clockMinutes = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
const validTimezone = value => {
  if (typeof value !== 'string' || value.length > 100 || !/^[A-Za-z][A-Za-z0-9_+\/-]*$/.test(value)) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: value }).format(0); return true; } catch { return false; }
};
function localTime(now, timezone) {
  if (!dateFormatters.has(timezone)) dateFormatters.set(timezone, new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }));
  const parts = Object.fromEntries(dateFormatters.get(timezone).formatToParts(now).map(part => [part.type, part.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

// Feed activity is independent of the user's content library.
export class FeedReplies {
  constructor(projectRoot, automation, model, history = null) {
    Object.assign(this, { automation, model, history });
    this.folder = path.join(projectRoot, 'feed-replies');
    this.current = null;
    this.task = null;
    this.autoTimer = null;
    this.autoTicking = false;
    this.now = () => Date.now();
    this.autoConfirmations = new Map();
    this.settings = { hashtags: [], nextTagIndex: 0, tone: defaultTone, profileContext: '', ownHandle: 'idsspl_official', replyGoal: 'profile_visits',
      minPostLikes: 100, minPostComments: 10,
      autoEnabled: false, autoIntervalMinutes: AUTO_INTERVAL_MINUTES, autoRepliesPerCycle: AUTO_REPLIES_PER_RUN, autoNextAt: null,
      autoLastAt: null, autoStatus: '', autoPaused: false, autoPauseReason: null,
      autoDailyLimit: 30, autoQuietEnabled: false, autoQuietStart: '22:00', autoQuietEnd: '08:00', autoTimezone: DEFAULT_AUTO_TIMEZONE,
      autoDay: null, autoTodayConfirmed: 0, autoBlockedReason: null, autoReadyAt: null,
      autoRetryAttempts: 0, autoRetryDelayMinutes: 0,
      autoBatchCompletedAt: null, autoLastCompletedAt: null, autoCompletedCycles: 0,
      autoBatchStartedAt: null, autoBatchConfirmed: 0, autoBatchRunId: null, autoBatchRecorded: 0 };
  }
  async initialize() {
    try { this.settings = { ...this.settings, ...JSON.parse(await fs.readFile(path.join(this.folder, 'settings.json'), 'utf8')) }; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    // Older settings did not store a reply target. Preserve any valid saved interval.
    if (!Number.isInteger(this.settings.autoRepliesPerCycle) || this.settings.autoRepliesPerCycle < 1 || this.settings.autoRepliesPerCycle > 10) this.settings.autoRepliesPerCycle = AUTO_REPLIES_PER_RUN;
    if (!Number.isInteger(this.settings.autoIntervalMinutes) || this.settings.autoIntervalMinutes < 1 || this.settings.autoIntervalMinutes > 1440) this.settings.autoIntervalMinutes = AUTO_INTERVAL_MINUTES;
    if (!Number.isInteger(this.settings.autoDailyLimit) || this.settings.autoDailyLimit < 1 || this.settings.autoDailyLimit > 500) this.settings.autoDailyLimit = 30;
    if (!validTimezone(this.settings.autoTimezone)) this.settings.autoTimezone = DEFAULT_AUTO_TIMEZONE;
    if (!validClockTime(this.settings.autoQuietStart)) this.settings.autoQuietStart = '22:00';
    if (!validClockTime(this.settings.autoQuietEnd)) this.settings.autoQuietEnd = '08:00';
    this.settings.autoQuietEnabled = this.settings.autoQuietEnabled === true && this.settings.autoQuietStart !== this.settings.autoQuietEnd;
    if (!this.settings.autoReadyAt) this.settings.autoReadyAt = this.settings.autoNextAt;
    await this.loadAutoConfirmations();
    try { this.current = JSON.parse(await fs.readFile(path.join(this.folder, 'last-run.json'), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (this.current?.status === 'running') {
      this.current.status = 'interrupted';
      this.current.message = 'Previous run was interrupted. Check Instagram before starting again; reserved replies will be skipped.';
      await this.save();
    }
    for (const item of this.current?.items || []) if (item.status === 'needs_attention' && item.post && item.target) {
      await this.reconcileLocated(this.receiptKey(item.post, item.target));
    }
    if (this.settings.autoBatchRunId === this.current?.id) {
      this.recordAutoConfirmations();
      if (['needs_attention', 'interrupted', 'stopped'].includes(this.current.status) || this.current.items.some(item => item.status === 'pending')) {
        this.settings.autoPaused = true;
        this.settings.autoPauseReason = ['interrupted', 'stopped'].includes(this.current.status) ? this.current.status : 'needs_attention';
      }
      const finished = Date.parse(this.current.finishedAt || '');
      this.completeAutoCycle(Number.isFinite(finished) ? finished : this.now());
      await writeJson(path.join(this.folder, 'settings.json'), this.settings);
    }
    if (this.current?.autoBatch) for (const record of this.current.items || []) {
      if (record.status === 'confirmed' && record.post && record.target) await this.recordDailyConfirmation(this.receiptKey(record.post, record.target), record);
    }
    this.updateAutomaticAvailability();
  }
  state() { this.syncAutomaticDay(); return this.current; }
  recordAutoConfirmations() {
    if (this.settings.autoBatchRunId !== this.current?.id) return;
    const confirmed = this.current.items.filter(item => item.status === 'confirmed').length;
    const recorded = Number(this.settings.autoBatchRecorded) || 0;
    this.settings.autoBatchConfirmed = (Number(this.settings.autoBatchConfirmed) || 0) + Math.max(0, confirmed - recorded);
    this.settings.autoBatchRecorded = confirmed;
  }
  completeAutoCycle(now = this.now()) {
    if (!this.settings.autoBatchStartedAt || this.settings.autoBatchCompletedAt ||
        this.settings.autoBatchConfirmed < this.settings.autoRepliesPerCycle) return false;
    this.settings.autoBatchCompletedAt = new Date(now).toISOString();
    this.settings.autoLastCompletedAt = this.settings.autoBatchCompletedAt;
    this.settings.autoCompletedCycles = (Number(this.settings.autoCompletedCycles) || 0) + 1;
    this.resetRetryWait();
    if (this.settings.autoEnabled) this.settings.autoReadyAt = this.settings.autoNextAt = new Date(now + this.settings.autoIntervalMinutes * 60_000).toISOString();
    return true;
  }
  async loadAutoConfirmations() {
    try {
      const saved = JSON.parse(await fs.readFile(path.join(this.folder, 'automatic-confirmations.json'), 'utf8'));
      for (const [key, at] of Object.entries(saved.confirmed || {})) if (/^[a-f0-9]{64}$/.test(key) && Number.isFinite(Date.parse(at))) this.autoConfirmations.set(key, at);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    // Recover a confirmation whose receipt reached disk before the daily counter did.
    let receipts = [];
    try { receipts = await fs.readdir(path.join(this.folder, 'receipts')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    for (const filename of receipts.filter(name => /^[a-f0-9]{64}\.json$/.test(name))) {
      const record = JSON.parse(await fs.readFile(path.join(this.folder, 'receipts', filename), 'utf8'));
      const at = record.submittedAt || record.confirmedAt;
      if (record.automatic === true && record.status === 'confirmed' && Number.isFinite(Date.parse(at))) this.autoConfirmations.set(filename.slice(0, -5), at);
    }
    const cutoff = this.now() - 7 * 24 * 60 * 60_000;
    for (const [key, at] of this.autoConfirmations) if (Date.parse(at) < cutoff) this.autoConfirmations.delete(key);
    this.syncAutomaticDay();
  }
  syncAutomaticDay(now = this.now()) {
    const day = localTime(now, this.settings.autoTimezone).day;
    this.settings.autoDay = day;
    this.settings.autoTodayConfirmed = this.confirmationsOnDay(day);
  }
  confirmationsOnDay(day) {
    let count = 0;
    for (const at of this.autoConfirmations.values()) if (localTime(Date.parse(at), this.settings.autoTimezone).day === day) count++;
    return count;
  }
  async recordDailyConfirmation(key, record) {
    const at = record.submittedAt || record.confirmedAt;
    if (record.status !== 'confirmed' || !Number.isFinite(Date.parse(at)) || this.autoConfirmations.has(key)) return;
    this.autoConfirmations.set(key, at);
    // A week retains every relevant local day even if the timezone is changed.
    const cutoff = this.now() - 7 * 24 * 60 * 60_000;
    for (const [savedKey, at] of this.autoConfirmations) if (Date.parse(at) < cutoff) this.autoConfirmations.delete(savedKey);
    await writeJson(path.join(this.folder, 'automatic-confirmations.json'), { confirmed: Object.fromEntries(this.autoConfirmations) });
    this.syncAutomaticDay();
  }
  isQuiet(now) {
    if (!this.settings.autoQuietEnabled) return false;
    const minute = localTime(now, this.settings.autoTimezone).minute;
    const start = clockMinutes(this.settings.autoQuietStart), end = clockMinutes(this.settings.autoQuietEnd);
    return start < end ? minute >= start && minute < end : minute >= start || minute < end;
  }
  nextWindowBoundary(now, predicate) {
    // Search real UTC minutes so skipped/repeated wall-clock times across DST remain correct.
    const first = Math.floor(now / 60_000) * 60_000 + 60_000;
    for (let candidate = first; candidate <= first + 48 * 60 * 60_000; candidate += 60_000) if (predicate(candidate)) return candidate;
    throw new AppError('Could not calculate the next reply window. Check your timezone and quiet hours.');
  }
  automaticWindow(now) {
    const day = localTime(now, this.settings.autoTimezone).day;
    if (this.confirmationsOnDay(day) >= this.settings.autoDailyLimit) {
      const nextDay = this.nextWindowBoundary(now, candidate => localTime(candidate, this.settings.autoTimezone).day !== day);
      const next = this.isQuiet(nextDay) ? this.nextWindowBoundary(nextDay, candidate => !this.isQuiet(candidate)) : nextDay;
      return { reason: 'daily_limit', next };
    }
    return this.isQuiet(now) ? { reason: 'quiet_hours', next: this.nextWindowBoundary(now, candidate => !this.isQuiet(candidate)) } : null;
  }
  updateAutomaticAvailability(now = this.now()) {
    this.syncAutomaticDay(now);
    this.settings.autoBlockedReason = null;
    if (!this.settings.autoEnabled || this.settings.autoPaused) { this.settings.autoNextAt = null; return; }
    const ready = Date.parse(this.settings.autoReadyAt || '');
    const currentBlock = this.automaticWindow(now);
    let due = Number.isFinite(ready) ? ready : now;
    const dueBlock = this.automaticWindow(Math.max(now, due));
    if (dueBlock) due = dueBlock.next;
    this.settings.autoNextAt = new Date(due).toISOString();
    this.settings.autoBlockedReason = currentBlock?.reason || (this.settings.autoRetryAttempts > 0 && ready > now ? 'retry_wait' : null);
  }
  setRetryWait(now) {
    this.settings.autoRetryAttempts = Math.min(100, (Number(this.settings.autoRetryAttempts) || 0) + 1);
    this.settings.autoRetryDelayMinutes = Math.min(30, 2 ** Math.min(this.settings.autoRetryAttempts, 5));
    this.settings.autoReadyAt = new Date(now + this.settings.autoRetryDelayMinutes * 60_000).toISOString();
    this.settings.autoStatus += ` Retrying in ${this.settings.autoRetryDelayMinutes} minutes.`;
  }
  resetRetryWait() { this.settings.autoRetryAttempts = 0; this.settings.autoRetryDelayMinutes = 0; }
  async waitForAutomaticWindow(record = null) {
    if (!this.current?.autoBatch) return false;
    this.syncAutomaticDay();
    const block = this.automaticWindow(this.now());
    if (!block) return false;
    this.current.status = 'waiting';
    this.current.message = block.reason === 'daily_limit' ? 'Daily automatic reply limit reached. The cycle will continue tomorrow.' : 'Quiet hours are active. The cycle will continue after quiet hours.';
    if (record) { record.status = 'draft'; record.message = 'Not sent. ' + this.current.message; }
    this.updateAutomaticAvailability();
    await this.save();
    await writeJson(path.join(this.folder, 'settings.json'), this.settings);
    return true;
  }
  startAuto() {
    if (this.autoTimer) return;
    this.autoTimer = setInterval(() => { void this.autoTick(); }, 15_000);
    this.autoTimer.unref();
    void this.autoTick();
  }
  stopAuto() {
    if (this.autoTimer) clearInterval(this.autoTimer);
    this.autoTimer = null;
  }
  async autoTick(now = this.now()) {
    if (this.autoTicking) return;
    const previousSettings = JSON.stringify(this.settings);
    this.updateAutomaticAvailability(now);
    if (!this.settings.autoEnabled || this.settings.autoPaused || !this.settings.hashtags?.length || this.automation.busy || this.task ||
        (this.settings.autoNextAt && Date.parse(this.settings.autoNextAt) > now)) {
      if (previousSettings !== JSON.stringify(this.settings)) await writeJson(path.join(this.folder, 'settings.json'), this.settings);
      return;
    }
    this.autoTicking = true;
    try {
      if (!this.settings.autoBatchStartedAt || this.settings.autoBatchCompletedAt) {
        this.settings.autoBatchStartedAt = new Date(now).toISOString();
        this.settings.autoBatchCompletedAt = null;
        this.settings.autoBatchConfirmed = 0;
        this.settings.autoBatchRunId = null;
        this.settings.autoBatchRecorded = 0;
      }
      this.settings.autoLastAt = new Date(now).toISOString();
      this.settings.autoReadyAt = this.settings.autoNextAt = new Date(now + AUTO_RETRY_MS).toISOString();
      const target = this.settings.autoRepliesPerCycle;
      const previousConfirmed = this.settings.autoBatchConfirmed;
      this.settings.autoStatus = `Checking eligible English comments… ${this.settings.autoBatchConfirmed}/${target} confirmed.`;
      await writeJson(path.join(this.folder, 'settings.json'), this.settings);
      try {
        await this.start({ mode: 'send', maxPosts: Math.min(target - this.settings.autoBatchConfirmed, this.settings.autoDailyLimit - this.settings.autoTodayConfirmed), hashtags: this.settings.hashtags,
          tone: this.settings.tone, profileContext: this.settings.profileContext }, { automatic: true });
        await this.task;
        if (this.current?.status === 'needs_attention' && this.history) {
          const uncertain = this.current.items.find(item => item.status === 'needs_attention' && item.post && item.target);
          if (uncertain) {
            const key = this.receiptKey(uncertain.post, uncertain.target);
            try {
              if ((await this.history.locate(key)).status === 'found') await this.reconcileLocated(key);
            } catch { /* Keep the attempt on hold when verification cannot read Instagram. */ }
          }
        }
        this.recordAutoConfirmations();
        const total = this.settings.autoBatchConfirmed;
        this.settings.autoStatus = `${total}/${target} confirmed. ${this.current?.message || 'Check finished.'}`;
        this.settings.autoPaused = ['needs_attention', 'interrupted', 'stopped'].includes(this.current?.status);
        this.settings.autoPauseReason = this.settings.autoPaused ? this.current.status : null;
        const finished = Math.max(now, this.now());
        this.completeAutoCycle(finished);
        const failed = this.current?.status === 'failed' || (total === previousConfirmed && this.current?.items.some(item => item.status === 'failed_before_submit'));
        if (!this.settings.autoPaused && !this.settings.autoBatchCompletedAt && failed) this.setRetryWait(finished);
        else if (!this.settings.autoPaused) {
          this.resetRetryWait();
          if (!this.settings.autoBatchCompletedAt) this.settings.autoReadyAt = new Date(finished + AUTO_RETRY_MS).toISOString();
        }
      } catch (error) {
        this.settings.autoStatus = `${this.settings.autoBatchConfirmed}/${target} confirmed. ${error.message || 'Automatic check failed.'}`;
        this.setRetryWait(Math.max(now, this.now()));
      }
      this.updateAutomaticAvailability(Math.max(now, this.now()));
      await writeJson(path.join(this.folder, 'settings.json'), this.settings);
    } finally { this.autoTicking = false; }
  }
  settingsFor(value, options = {}) {
    const hashtags = normalizeHashtags(value);
    const tone = options.tone ?? this.settings.tone ?? defaultTone;
    const profileContext = options.profileContext ?? this.settings.profileContext ?? '';
    const ownHandle = String(options.ownHandle ?? this.settings.ownHandle ?? '').trim().replace(/^@/, '').toLowerCase();
    const minPostLikes = options.minPostLikes ?? this.settings.minPostLikes ?? 100;
    const minPostComments = options.minPostComments ?? this.settings.minPostComments ?? 10;
    if (typeof tone !== 'string' || !tone.trim() || tone.length > 300) throw new AppError('Enter a reply style within 300 characters.');
    if (typeof profileContext !== 'string' || profileContext.length > 1000) throw new AppError('Keep the page description within 1,000 characters.');
    if (!/^[a-z0-9_.]{1,30}$/.test(ownHandle)) throw new AppError('Enter the Instagram account handle used by Socialboss.');
    if (!Number.isInteger(minPostLikes) || minPostLikes < 1 || minPostLikes > 10000000 ||
        !Number.isInteger(minPostComments) || minPostComments < 1 || minPostComments > 1000000) {
      throw new AppError('Enter valid minimum post likes and comments.');
    }
    const autoEnabled = options.autoEnabled ?? this.settings.autoEnabled ?? false;
    if (typeof autoEnabled !== 'boolean') throw new AppError('Choose whether automatic replies are on or off.');
    if (options.resumeAuto !== undefined && typeof options.resumeAuto !== 'boolean') throw new AppError('Choose whether to resume automatic replies.');
    if (options.resumeAuto && !autoEnabled) throw new AppError('Turn on automatic replies before resuming.');
    const autoRepliesPerCycle = options.autoRepliesPerCycle !== undefined ? options.autoRepliesPerCycle : this.settings.autoRepliesPerCycle ?? AUTO_REPLIES_PER_RUN;
    const autoIntervalMinutes = options.autoIntervalMinutes !== undefined ? options.autoIntervalMinutes : this.settings.autoIntervalMinutes ?? AUTO_INTERVAL_MINUTES;
    const autoDailyLimit = options.autoDailyLimit !== undefined ? options.autoDailyLimit : this.settings.autoDailyLimit;
    const autoQuietEnabled = options.autoQuietEnabled !== undefined ? options.autoQuietEnabled : this.settings.autoQuietEnabled;
    const autoQuietStart = options.autoQuietStart !== undefined ? options.autoQuietStart : this.settings.autoQuietStart;
    const autoQuietEnd = options.autoQuietEnd !== undefined ? options.autoQuietEnd : this.settings.autoQuietEnd;
    const autoTimezone = options.autoTimezone !== undefined ? options.autoTimezone : this.settings.autoTimezone;
    if (!Number.isInteger(autoRepliesPerCycle) || autoRepliesPerCycle < 1 || autoRepliesPerCycle > 10) throw new AppError('Choose between 1 and 10 successful replies per cycle.');
    if (!Number.isInteger(autoIntervalMinutes) || autoIntervalMinutes < 1 || autoIntervalMinutes > 1440) throw new AppError('Choose a wait time between 1 and 1,440 minutes.');
    if (!Number.isInteger(autoDailyLimit) || autoDailyLimit < 1 || autoDailyLimit > 500) throw new AppError('Choose a daily limit between 1 and 500 automatic replies.');
    if (typeof autoQuietEnabled !== 'boolean') throw new AppError('Choose whether quiet hours are on or off.');
    if (!validClockTime(autoQuietStart) || !validClockTime(autoQuietEnd) || (autoQuietEnabled && autoQuietStart === autoQuietEnd)) throw new AppError('Choose different quiet-hour start and end times using HH:MM.');
    if (!validTimezone(autoTimezone)) throw new AppError('Choose a valid timezone, such as Asia/Kolkata.');
    const autoPaused = !options.resumeAuto && autoEnabled && Boolean(this.settings.autoEnabled) && Boolean(this.settings.autoPaused);
    const sameTags = JSON.stringify(hashtags) === JSON.stringify(this.settings.hashtags);
    const changed = !sameTags || tone.trim() !== this.settings.tone || profileContext.trim() !== this.settings.profileContext || ownHandle !== this.settings.ownHandle ||
      this.settings.replyGoal !== 'profile_visits' || autoEnabled !== Boolean(this.settings.autoEnabled) ||
      Boolean(options.resumeAuto && this.settings.autoPaused) ||
      autoRepliesPerCycle !== this.settings.autoRepliesPerCycle || autoIntervalMinutes !== this.settings.autoIntervalMinutes ||
      autoDailyLimit !== this.settings.autoDailyLimit || autoQuietEnabled !== this.settings.autoQuietEnabled ||
      autoQuietStart !== this.settings.autoQuietStart || autoQuietEnd !== this.settings.autoQuietEnd || autoTimezone !== this.settings.autoTimezone ||
      minPostLikes !== this.settings.minPostLikes || minPostComments !== this.settings.minPostComments;
    return { ...this.settings, hashtags, tone: tone.trim(), profileContext: profileContext.trim(), ownHandle,
      minPostLikes, minPostComments, replyGoal: 'profile_visits',
      nextTagIndex: sameTags ? this.settings.nextTagIndex || 0 : 0,
      autoEnabled, autoIntervalMinutes, autoRepliesPerCycle, autoDailyLimit, autoQuietEnabled, autoQuietStart, autoQuietEnd, autoTimezone,
      autoReadyAt: options.resumeAuto || (autoEnabled && !this.settings.autoEnabled) ? new Date(this.now()).toISOString() : this.settings.autoReadyAt,
      autoNextAt: autoEnabled ? options.resumeAuto || !this.settings.autoEnabled ? new Date(this.now()).toISOString() : this.settings.autoNextAt : null,
      autoPaused, autoPauseReason: autoPaused ? this.settings.autoPauseReason || null : null,
      autoStatus: options.resumeAuto ? 'Resumed after review. Previous reply attempts remain reserved.' : autoEnabled && Boolean(this.settings.autoEnabled) ? this.settings.autoStatus || '' : '',
      updatedAt: changed ? new Date(this.now()).toISOString() : this.settings.updatedAt };
  }
  async configure(value, options = {}) {
    if (this.task || this.autoTicking || this.automation.busy?.type === 'feed-replies') throw new AppError('Stop the current hashtag run before changing targets.', 409);
    const settings = this.settingsFor(value, options);
    const previous = this.settings;
    this.settings = settings;
    try {
      if (options.resumeAuto) this.resetRetryWait();
      this.completeAutoCycle();
      if (settings.autoEnabled && settings.autoBatchCompletedAt &&
          (!previous.autoEnabled || options.resumeAuto || settings.autoIntervalMinutes !== previous.autoIntervalMinutes)) {
        settings.autoReadyAt = new Date(Math.max(this.now(), Date.parse(settings.autoBatchCompletedAt) + settings.autoIntervalMinutes * 60_000)).toISOString();
      }
      this.updateAutomaticAvailability();
      if (JSON.stringify(settings) !== JSON.stringify(previous)) await writeJson(path.join(this.folder, 'settings.json'), settings);
    } catch (error) { this.settings = previous; throw error; }
    return this.settings;
  }
  async save() { this.current.updatedAt = new Date(this.now()).toISOString(); await writeJson(path.join(this.folder, 'last-run.json'), this.current); }
  async start(body, { automatic = false } = {}) {
    if (this.automation.busy || this.task) throw new AppError('Wait for the current browser task to finish.', 409);
    if (!['preview', 'send'].includes(body.mode)) throw new AppError('Choose preview or send.');
    if (!Number.isInteger(body.maxPosts) || body.maxPosts < 1 || body.maxPosts > 10) throw new AppError('Choose between 1 and 10 replies per run.');
    const settings = this.settingsFor(body.hashtags, body);
    const { hashtags, tone, profileContext, replyGoal } = settings;
    this.automation.busy = { type: 'feed-replies', platform: 'instagram' };
    try {
      const account = (await this.automation.accounts()).find(item => item.id === 'instagram');
      if (account?.session !== 'saved') throw new AppError('Connect Instagram in Accounts before browsing the feed.');
      await this.model.status();
      if (JSON.stringify(settings) !== JSON.stringify(this.settings)) {
        await writeJson(path.join(this.folder, 'settings.json'), settings);
        this.settings = settings;
      }
      const offset = (this.settings.nextTagIndex || 0) % hashtags.length;
      const searchHashtags = [...hashtags.slice(offset), ...hashtags.slice(0, offset)];
      this.current = { id: randomUUID(), status: 'running', mode: body.mode, maxPosts: body.maxPosts, hashtags,
        autoBatch: automatic,
        searchHashtags,
        tone, profileContext, replyGoal, model: this.model.model, startedAt: new Date(this.now()).toISOString(), stopRequested: false,
        message: `Browsing ${hashtags.map(tag => '#' + tag).join(', ')} and reading comments…`, items: [] };
      if (automatic) {
        this.settings.autoBatchRunId = this.current.id;
        this.settings.autoBatchRecorded = 0;
        await writeJson(path.join(this.folder, 'settings.json'), this.settings);
      }
      await this.save();
      this.task = this.run().catch(async error => {
        this.current.status = 'failed';
        this.current.message = error.status ? error.message : 'Feed browsing failed. Reconnect Instagram or check the server window.';
        await this.save();
      }).finally(() => { this.automation.busy = null; this.task = null; });
      return this.current;
    } catch (error) { this.automation.busy = null; throw error; }
  }
  async stop() {
    if (this.current?.status === 'running') {
      this.current.stopRequested = true;
      this.current.message = 'Stopping after the current operation finishes…';
      await writeJson(path.join(this.folder, `${this.current.id}.stop`), { stop: true });
      await this.save();
    }
    return this.current;
  }
  async browserJob(job, module) {
    const id = randomUUID();
    const requestFile = path.join(this.folder, `${id}.request.json`);
    const resultFile = path.join(this.folder, `${id}.result.json`);
    await writeJson(requestFile, { ...job, resultFile });
    try {
      await this.automation.run(['--request', requestFile, '--profile-dir', this.automation.platform('instagram').sessionDirectory], module);
      try { return JSON.parse(await fs.readFile(resultFile, 'utf8')); }
      catch { return { status: 'needs_attention', message: 'Browser result was not confirmed. Check Instagram before retrying.' }; }
    } finally {
      await fs.unlink(requestFile).catch(() => {});
      await fs.unlink(resultFile).catch(() => {});
    }
  }
  receiptKey(post, target) { return createHash('sha256').update(JSON.stringify([post.postUrl, target.id])).digest('hex'); }
  async priorReceipt(key) {
    try { return JSON.parse(await fs.readFile(path.join(this.folder, 'receipts', `${key}.json`), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
  }
  async reconcileLocated(key) {
    const entry = this.history?.entries?.get(key);
    if (!entry || entry.status !== 'confirmed' || !entry.reference?.platformCommentId ||
        this.current?.id !== entry.runId) return false;
    const record = this.current.items.find(item => item.status === 'needs_attention' &&
      item.post && item.target && this.receiptKey(item.post, item.target) === key);
    if (!record) return false;
    record.status = 'confirmed'; record.sentComment = entry.reference;
    record.confirmedAt = record.updatedAt = new Date(this.now()).toISOString();
    record.message = 'Comment located on Instagram after submission.';
    await writeJson(path.join(this.folder, 'receipts', `${key}.json`),
      { ...record, automatic: Boolean(this.current.autoBatch), runId: this.current.id, model: this.current.model || this.model.model });
    if (this.current.autoBatch) await this.recordDailyConfirmation(key, record);
    if (!this.current.items.some(item => item.status === 'needs_attention')) {
      this.current.status = 'completed';
      this.current.message = 'Reply confirmed on Instagram after a second check.';
      if (this.settings.autoPaused && this.settings.autoBatchRunId === this.current.id) {
        this.settings.autoPaused = false;
        this.settings.autoPauseReason = null;
        this.settings.autoStatus = this.current.message;
      }
    }
    this.recordAutoConfirmations();
    this.completeAutoCycle();
    this.updateAutomaticAvailability();
    await writeJson(path.join(this.folder, 'settings.json'), this.settings);
    await this.save();
    return true;
  }
  async submitRecord(record, hashtags, key, source = 'feed', run = this.current, saveRun = () => this.save()) {
    if (run === this.current && run.autoBatch && await this.waitForAutomaticWindow(record)) return { status: 'waiting', message: run.message };
    const receiptFile = path.join(this.folder, 'receipts', `${key}.json`);
    const persist = async () => {
      record.updatedAt = new Date(this.now()).toISOString();
      const saved = { ...record, automatic: Boolean(run.autoBatch), runId: run.id, model: run.model || this.model.model };
      await writeJson(receiptFile, saved);
      if (run.autoBatch) await this.recordDailyConfirmation(key, record);
      await this.history?.record(key, saved, { source });
      await saveRun();
      if (run === this.current && this.settings.autoBatchRunId === run.id) {
        this.recordAutoConfirmations();
        this.settings.autoStatus = `${this.settings.autoBatchConfirmed}/${this.settings.autoRepliesPerCycle} confirmed. ${record.message || ''}`;
        await writeJson(path.join(this.folder, 'settings.json'), this.settings);
      }
    };
    record.status = 'pending'; record.message = 'Reply reserved.';
    record.submittedAt = new Date(this.now()).toISOString();
    await persist();
    let outcome;
    try {
      outcome = await this.browserJob({ action: 'reply', text: record.text, target: record.target, post: record.post,
        allowedHashtags: hashtags, expectedAccount: this.settings.ownHandle }, 'linkedin_automation.engagement_cli');
    } catch {
      outcome = { status: 'needs_attention', message: 'Reply could not be confirmed. Check Instagram before retrying.' };
    }
    record.status = ['confirmed', 'failed_before_submit'].includes(outcome.status) ? outcome.status : 'needs_attention';
    record.message = outcome.message;
    record.sentComment = outcome.sentComment || null;
    if (record.status === 'confirmed') record.confirmedAt = new Date(this.now()).toISOString();
    await persist();
    return { ...outcome, status: record.status };
  }
  async sendPreview({ runId, postUrl, targetId, draftText, approvedText, confirm }) {
    if (confirm !== true) throw new AppError('Review and explicitly approve the reply before sending.');
    if (this.automation.busy || this.task) throw new AppError('Wait for the current browser task to finish.', 409);
    this.automation.busy = { type: 'feed-replies', platform: 'instagram' };
    try {
    let run = this.current;
    let saveRun = () => this.save();
    if (run?.id !== runId && typeof runId === 'string' && /^[a-f0-9-]{36}$/.test(runId)) {
      const reviewFile = path.join(this.folder, 'reviews', `${runId}.json`);
      try { run = JSON.parse(await fs.readFile(reviewFile, 'utf8')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      saveRun = () => writeJson(reviewFile, run);
    }
    if (!run || run.id !== runId || run.mode !== 'preview' || run.status !== 'completed') throw new AppError('That preview is no longer available. Review the latest preview first.', 409);
    const matches = run.items.filter(item => item.post?.postUrl === postUrl && item.target?.id === targetId);
    const record = matches.length === 1 ? matches[0] : null;
    if (!record || record.status !== 'draft' || record.language !== 'english' || !record.target.actionable || record.text !== draftText) {
      throw new AppError('The selected draft or comment has changed. Review it again before sending.', 409);
    }
    if (record.target.author?.toLowerCase() === this.settings.ownHandle) throw new AppError('Socialboss cannot reply to its own Instagram comment.', 409);
    if ((record.post.engagement?.likes ?? -1) < this.settings.minPostLikes ||
        (record.post.engagement?.comments ?? -1) < this.settings.minPostComments) {
      throw new AppError('This post does not meet the saved minimum likes and comments.', 409);
    }
    if (typeof approvedText !== 'string' || approvedText !== approvedText.trim() || !approvedText || approvedText.length > 240 || /[\r\n\p{Cc}]/u.test(approvedText)) throw new AppError('Approve a single reply up to 240 characters.');
    if (record.reviewText && record.reviewText !== approvedText) throw new AppError('The wording does not match the reviewed reply.', 409);
    const hashtags = normalizeHashtags(this.settings.hashtags).filter(tag => run.hashtags.includes(tag));
    if (!matchingHashtags(record.post.text, hashtags).length) throw new AppError('The post no longer matches the saved hashtags.', 409);
    const key = this.receiptKey(record.post, record.target);
      const previous = await this.priorReceipt(key);
      if (previous && previous.status !== 'failed_before_submit') throw new AppError('This comment already has a reply attempt. Check Instagram before doing anything else.', 409);
      const account = (await this.automation.accounts()).find(item => item.id === 'instagram');
      if (account?.session !== 'saved') throw new AppError('Connect Instagram in Accounts before sending the approved reply.');
      record.text = approvedText;
      const result = await this.submitRecord(record, hashtags, key, 'feed-approved', run, saveRun);
      run.message = record.status === 'confirmed' ? 'Approved reply sent.' : record.message;
      await saveRun();
      return { status: record.status, message: record.message, sentComment: result.sentComment || null };
    } finally { this.automation.busy = null; }
  }
  async run() {
    const stopFile = path.join(this.folder, `${this.current.id}.stop`);
    try {
      const hashtags = normalizeHashtags(this.current.hashtags);
      const scan = await this.browserJob({ maxPosts: this.current.autoBatch ? AUTO_SCAN_POSTS : this.current.maxPosts,
        hashtags: this.current.searchHashtags || hashtags, stopFile,
        expectedAccount: this.settings.ownHandle }, 'linkedin_automation.instagram_feed_cli');
      if (scan.status !== 'confirmed') throw new AppError(scan.message || 'Could not read the Instagram feed.', 502);
      this.current.searchedHashtags = scan.searchedHashtags || [];
      this.current.searchNotes = scan.searchNotes || [];
      this.current.scannedPosts = scan.scannedPosts;
      this.current.matchingPosts = scan.matchingPosts;
      this.current.commentPosts = scan.commentPosts;
      const searched = this.current.searchedHashtags.length || Math.min(this.current.maxPosts, hashtags.length);
      this.settings.nextTagIndex = ((this.settings.nextTagIndex || 0) + searched) % hashtags.length;
      await writeJson(path.join(this.folder, 'settings.json'), this.settings);
      let count = 0;
      for (const item of scan.items || []) {
        if (this.current.stopRequested || count >= this.current.maxPosts) break;
        if (await this.waitForAutomaticWindow()) return;
        const { images = [], ...context } = item;
        const record = { ...context, createdAt: new Date(this.now()).toISOString(), status: 'skipped', message: item.message || 'No unique visible comment to reply to.' };
        this.current.items.push(record);
        await this.save();
        record.matchedHashtags = matchingHashtags(item.post?.text, hashtags);
        if (!record.matchedHashtags.length) {
          record.message = item.message || 'Skipped: the post caption does not contain a selected hashtag.';
          await this.save(); continue;
        }
        if ((item.post?.engagement?.likes ?? -1) < this.settings.minPostLikes ||
            (item.post?.engagement?.comments ?? -1) < this.settings.minPostComments) {
          record.message = `Skipped: post needs at least ${this.settings.minPostLikes} likes and ${this.settings.minPostComments} comments with visible counts.`;
          await this.save(); continue;
        }
        if (!item.target?.actionable) continue;
        this.current.message = 'Checking for an English comment…';
        record.status = 'checking_language'; record.message = 'English comments only.';
        await this.save();
        const candidates = (item.comments || [item.target]).filter(comment =>
          comment.actionable && comment.author?.toLowerCase() !== this.settings.ownHandle).slice(0, 10);
        if (!candidates.length) {
          record.status = 'skipped'; record.message = 'Only comments from the connected page were loaded; skipped.';
          await this.save(); continue;
        }
        let target = null;
        for (const candidate of candidates) {
          if (this.current.stopRequested) break;
          if (await this.model.isEnglish(candidate.text)) { target = candidate; break; }
        }
        if (this.current.stopRequested) {
          record.status = 'skipped'; record.message = 'Stopped before generating or sending.';
          await this.save(); break;
        }
        if (!target) {
          record.status = 'skipped'; record.message = 'Skipped: English comments only. No clearly English comment among the top loaded comments.';
          await this.save(); continue;
        }
        record.target = target; record.language = 'english';
        const key = this.receiptKey(item.post, target);
        const previous = await this.priorReceipt(key);
        if (previous && previous.status !== 'failed_before_submit') {
          record.status = 'skipped';
          record.message = 'Already replied or previously reserved; skipped to avoid a duplicate.';
          await this.save(); continue;
        }
        this.current.message = `Writing a reply to ${target.author} with ${this.model.model}…`;
        record.status = 'generating'; record.message = 'Generating a reply…';
        await this.save();
        const draft = await this.model.reply({ caption: item.post.text, author: target.author, comment: target.text, tone: this.current.tone, profileContext: this.current.profileContext, goal: this.current.replyGoal, images, visualContext: item.visualContext });
        record.text = draft.text;
        if (this.current.stopRequested) { record.status = 'draft'; record.message = 'Stopped before sending.'; await this.save(); break; }
        if (this.current.mode === 'preview') {
          record.status = 'draft'; record.message = 'Preview only. Nothing sent.';
          count++;
        } else {
          this.current.message = `Replying to ${target.author}…`;
          const outcome = await this.submitRecord(record, hashtags, key);
          if (outcome.status === 'waiting') return;
          if (outcome.status === 'failed_before_submit') { await this.save(); continue; }
          if (outcome.status !== 'confirmed') {
            this.current.status = 'needs_attention';
            this.current.message = outcome.message;
            return;
          }
          count++;
        }
        await this.save();
      }
      this.current.status = this.current.stopRequested ? 'stopped' : 'completed';
      const checked = Number.isInteger(scan.scannedPosts) ? ` Checked ${scan.scannedPosts} posts.` : '';
      const empty = scan.scannedPosts === 0 ? 'Instagram returned no posts to check.'
        : scan.matchingPosts === 0 ? 'No checked captions contained an exact saved hashtag.'
        : scan.commentPosts === 0 ? 'Matching posts had no replyable comments loaded.'
        : 'No clearly English, unreplied comment was available on the matching posts.';
      this.current.message = this.current.stopRequested ? 'Stopped.' : !count
        ? `${empty}${checked} Nothing sent.`
        : this.current.mode === 'preview' ? `Finished: ${count} reply ${count === 1 ? 'preview' : 'previews'}. Nothing sent.${checked}`
          : `Finished: ${count} ${count === 1 ? 'reply' : 'replies'} confirmed.${checked}`;
    } finally {
      this.current.finishedAt = new Date(this.now()).toISOString();
      await this.save();
      await fs.unlink(stopFile).catch(() => {});
    }
  }
}
