import path from 'node:path';
import { createHash } from 'node:crypto';
import { writeJson } from './store.js';
import { AppError } from './platforms.js';

const interval = 20 * 60_000;
const defaults = () => ({ enabled: false, enabledAt: null, nextAt: null, lastAt: null, paused: false,
  message: 'Off. Turn on to answer new responses to your comments.' });
const validReference = value => /^\d+$/.test(String(value?.platformCommentId || '')) && /^[A-Za-z0-9_.]+$/.test(value?.author || '');
const handle = value => String(value || '').replace(/^@/, '').toLowerCase();
const keyFor = (post, reply) => createHash('sha256').update(JSON.stringify(['follow-up', post.postUrl, String(reply.platformCommentId)])).digest('hex');

// Uses the existing history, browser lock, AI and daily reply allowance.
// A stored pending receipt is never automatically submitted a second time.
export class FollowupReplies {
  constructor(history, feed, model, { isOnline = () => false, now = Date.now } = {}) {
    Object.assign(this, { history, feed, model, isOnline, now });
    this.automation = history.automation;
    this.task = null; this.timer = null;
  }
  get settings() { return this.history.meta.followups; }
  receipts() {
    return [...this.history.entries.values()].flatMap(entry => Object.entries(entry.followups || {}).map(([key, receipt]) => ({ key, entry, receipt })));
  }
  async initialize() {
    const hadSettings = Boolean(this.history.meta.followups);
    this.history.meta.followups = { ...defaults(), ...this.history.meta.followups };
    if (typeof this.settings.enabled !== 'boolean' || !Number.isFinite(Date.parse(this.settings.enabledAt))) this.settings.enabled = false;
    for (const { key, entry, receipt } of this.receipts()) {
      if (receipt.status === 'pending') {
        await this.saveReceipt(entry.id, key, { ...receipt, status: 'needs_attention', message: 'Interrupted after a reply was reserved. Check Instagram before resuming.' });
        this.settings.paused = true;
      } else if (receipt.status === 'drafting') {
        await this.saveReceipt(entry.id, key, { ...receipt, status: 'failed_before_submit', message: 'Interrupted before sending. Nothing was submitted.' });
      } else if (receipt.status === 'confirmed') await this.trackConfirmed(entry, key, receipt);
    }
    if (this.settings.paused) this.settings.message = 'Paused. A previous follow-up needs checking on Instagram.';
    if (hadSettings || this.settings.paused) await this.history.saveMeta();
  }
  state() {
    const receipts = new Map(this.receipts().map(item => [item.key, item.receipt]));
    return { ...this.settings, intervalMinutes: 20, running: Boolean(this.task),
      confirmed: [...receipts.values()].filter(item => item.status === 'confirmed').length,
      needsAttention: [...receipts.values()].filter(item => ['pending', 'needs_attention'].includes(item.status)).length };
  }
  async configure({ enabled, resume = false }) {
    if (typeof enabled !== 'boolean' || typeof resume !== 'boolean') throw new AppError('Choose whether follow-up replies are on or off.');
    if (resume && !enabled) throw new AppError('Turn on follow-up replies before resuming.');
    const wasEnabled = this.settings.enabled;
    this.settings.enabled = enabled;
    if (enabled && !wasEnabled) this.settings.enabledAt = new Date(this.now()).toISOString();
    if (resume) this.settings.paused = false;
    this.settings.nextAt = enabled ? new Date(this.now()).toISOString() : null;
    this.settings.message = !enabled ? 'Off. No new follow-up replies will be sent.'
      : this.settings.paused ? 'Paused. Check the uncertain reply on Instagram, then resume.' : 'Watching for new replies to your comments.';
    await this.history.saveMeta();
    return this.state();
  }
  startAuto() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick(); }, 15_000);
    this.timer.unref();
    void this.tick();
  }
  stopAuto() { clearInterval(this.timer); this.timer = null; }
  async tick() {
    if (!this.settings.enabled || this.settings.paused || !this.isOnline() || this.task ||
      this.automation.busy || this.history.task || this.history.checkStarting || this.feed.autoTicking ||
      this.feed.settings.autoPaused || Date.parse(this.settings.nextAt || '') > this.now()) return { started: false };
    this.task = this.run().catch(async error => {
      this.settings.message = error instanceof AppError ? error.message : 'Follow-up check could not finish. Previous attempts stay reserved.';
      await this.history.saveMeta();
    }).finally(() => {
      if (this.reservation && this.automation.busy === this.reservation) this.automation.busy = null;
      this.reservation = null; this.task = null;
    });
    return { started: true };
  }
  async saveReceipt(id, key, receipt) {
    return this.history.serial(async () => {
      const entry = this.history.get(id);
      const next = { ...entry, followups: { ...entry.followups, [key]: { ...receipt, updatedAt: new Date(this.now()).toISOString() } } };
      await writeJson(path.join(this.history.folder, 'entries', `${id}.json`), next);
      this.history.entries.set(id, next);
      return next.followups[key];
    });
  }
  async trackConfirmed(entry, key, receipt) {
    if (!this.history.entries.has(key)) await this.history.record(key, { post: entry.post, target: receipt.target,
      text: receipt.text, status: 'confirmed', message: 'Follow-up reply verified on Instagram.', sentComment: receipt.sentComment },
    { source: 'follow-up', createdAt: receipt.confirmedAt, threadParent: entry.threadParent || entry.parent || entry.reference });
    await this.feed.recordDailyConfirmation(key, receipt);
  }
  async run() {
    const startedAt = this.now();
    this.settings.lastAt = new Date(startedAt).toISOString();
    this.settings.nextAt = new Date(startedAt + interval).toISOString();
    const block = this.feed.automaticWindow(startedAt);
    if (block) {
      this.settings.nextAt = new Date(block.next).toISOString();
      this.settings.message = block.reason === 'daily_limit' ? 'Daily reply limit reached. Follow-ups will continue tomorrow.' : 'Quiet hours. Follow-ups will continue afterward.';
      await this.history.saveMeta(); return;
    }
    const ownHandle = handle(this.feed.settings.ownHandle);
    const entries = [...this.history.entries.values()].filter(entry => entry.status === 'confirmed' && !entry.deletedAt &&
      !entry.deleteStatus && validReference(entry.reference) && handle(entry.reference.author) === ownHandle)
      .sort((a, b) => (a.lastCheckedAt || '').localeCompare(b.lastCheckedAt || '')).slice(0, 10);
    if (!entries.length) {
      this.settings.message = 'No verified Socialboss comments to watch yet.';
      await this.history.saveMeta(); return;
    }
    this.settings.message = 'Checking responses to your comments…';
    await this.history.saveMeta();
    const reservation = this.reservation = { type: 'followup-replies', platform: 'instagram' };
    this.automation.busy = reservation;
    const check = await this.history.startCheck({ entryIds: entries.map(entry => entry.id), reservation });
    if (!check.started) return;
    await this.history.task;
    if (!this.settings.enabled || !this.isOnline()) return;
    if (this.automation.busy !== reservation) {
      this.settings.nextAt = new Date(this.now() + 60_000).toISOString();
      this.settings.message = 'Waiting for the active browser task.';
      await this.history.saveMeta(); return;
    }
    let attempted = 0, sent = 0;
    const mention = new RegExp(`@${ownHandle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_.])`, 'i');
    try {
      for (const original of entries) {
        const entry = this.history.get(original.id);
        if (entry.deletedAt || entry.deleteStatus || entry.checkStatus !== 'found' || Date.parse(entry.lastCheckedAt) < startedAt) continue;
        for (const target of entry.latest?.followupReplies || []) {
          if (!this.settings.enabled || !this.isOnline() || this.settings.paused || attempted >= 3 || this.feed.automaticWindow(this.now())) break;
          if (!validReference(target) || handle(target.author) === ownHandle || !mention.test(target.text || '') ||
              !Number.isFinite(Date.parse(target.time)) || Date.parse(target.time) > this.now() + 60_000 ||
              Date.parse(target.time) < Math.max(Date.parse(this.settings.enabledAt), Date.parse(entry.createdAt))) continue;
          const key = keyFor(entry.post, target);
          const previous = this.receipts().find(item => item.key === key)?.receipt;
          if (previous && (previous.status !== 'failed_before_submit' || previous.attempts >= 2)) continue;
          attempted++;
          const base = { target, attempts: (previous?.attempts || 0) + 1, status: 'drafting' };
          await this.saveReceipt(entry.id, key, base);
          let receipt;
          try {
            if (!await this.model.isEnglish(target.text)) {
              await this.saveReceipt(entry.id, key, { ...base, status: 'skipped', message: 'Only clearly English responses are answered automatically.' }); continue;
            }
            const draft = await this.model.reply({ comment: target.text, author: target.author, goal: 'conversation',
              caption: JSON.stringify({ post: String(entry.post.text || '').slice(0, 1200), ourPreviousReply: entry.text, originalComment: entry.parent?.text || '' }),
              tone: 'Continue the existing conversation. Answer the latest response, avoid repeating our previous reply, and do not invent business details.' });
            if (typeof draft.text !== 'string' || !draft.text.trim() || draft.text.length > 240 || /[\r\n]/.test(draft.text) || draft.text.trim() === entry.text.trim()) throw new Error('Invalid follow-up draft.');
            if (!this.settings.enabled || !this.isOnline()) {
              await this.saveReceipt(entry.id, key, { ...base, status: 'cancelled', message: 'Stopped before sending.' }); break;
            }
            if (this.feed.automaticWindow(this.now())) {
              await this.saveReceipt(entry.id, key, { ...base, status: 'failed_before_submit', message: 'Reply limit or quiet hours reached before sending.' }); break;
            }
            await this.saveReceipt(entry.id, key, { ...base, text: draft.text.trim(), status: 'pending' });
            let result;
            try { result = await this.history.browserJob({ action: 'followup', entries: [entry], target,
              text: draft.text.trim(), expectedAccount: ownHandle }); }
            catch { result = { status: 'needs_attention', message: 'Follow-up submission could not be confirmed. Check Instagram.' }; }
            const status = result.status === 'confirmed' && validReference(result.sentComment) && handle(result.sentComment.author) === ownHandle
              ? 'confirmed' : result.status === 'failed_before_submit' ? 'failed_before_submit' : 'needs_attention';
            receipt = { ...base, text: draft.text.trim(), ...result, status,
              ...(status === 'confirmed' ? { confirmedAt: new Date(this.now()).toISOString() } : {}) };
          } catch {
            receipt = { ...base, status: 'failed_before_submit', message: 'Could not prepare a follow-up. Nothing was submitted.' };
          }
          await this.saveReceipt(entry.id, key, receipt);
          if (receipt.status === 'confirmed') { sent++; await this.trackConfirmed(entry, key, receipt); }
          if (receipt.status === 'needs_attention') {
            this.settings.paused = true;
            this.settings.message = 'Paused. A follow-up was submitted but not verified. Check Instagram before resuming.';
            break;
          }
        }
      }
      const unavailable = entries.filter(entry => this.history.get(entry.id).checkStatus !== 'found').length;
      if (!this.settings.paused) this.settings.message = (sent ? `${sent} follow-up ${sent === 1 ? 'reply' : 'replies'} verified on Instagram.`
        : attempted ? 'No follow-up sent. See activity for skipped or failed responses.' : 'No new eligible responses to answer.') +
        (unavailable ? ` ${unavailable} comment threads could not be read.` : '');
    } finally {
      if (this.automation.busy === reservation) this.automation.busy = null;
      if (!this.settings.enabled) { this.settings.nextAt = null; this.settings.message = 'Off. No new follow-up replies will be sent.'; }
      await this.history.saveMeta();
    }
  }
}
