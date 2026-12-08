import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppError } from './platforms.js';
import { writeJson } from './store.js';

const trackedStatuses = new Set(['pending', 'confirmed', 'needs_attention']);
const verifiedReference = reference => /^\d+$/.test(String(reference?.platformCommentId || '')) && /^[A-Za-z0-9_.]+$/.test(reference?.author || '');
export class CommentHistory {
  constructor(projectRoot, automation, { now = () => Date.now() } = {}) {
    Object.assign(this, { projectRoot, automation, now });
    this.folder = path.join(projectRoot, 'comment-history');
    this.entries = new Map(); this.chain = Promise.resolve(); this.task = null; this.checkStarting = false;
    this.meta = { timezone: 'Asia/Kolkata', autoAfterHour: 6, lastAutoDate: null, check: null };
  }
  async initialize() {
    await fs.mkdir(path.join(this.folder, 'entries'), { recursive: true });
    for (const name of await fs.readdir(path.join(this.folder, 'entries'))) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const entry = JSON.parse(await fs.readFile(path.join(this.folder, 'entries', name), 'utf8'));
      this.entries.set(entry.id, entry);
    }
    try { this.meta = { ...this.meta, ...JSON.parse(await fs.readFile(path.join(this.folder, 'state.json'), 'utf8')) }; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (this.meta.check?.status === 'running') {
      this.meta.check.status = 'interrupted'; this.meta.check.message = 'Previous check was interrupted. Check now to refresh.';
      await this.saveMeta();
    }
    // Recover existing automatic-reply receipts without sending or deleting anything.
    const receiptFolder = path.join(this.projectRoot, 'feed-replies', 'receipts');
    let names = [];
    try { names = await fs.readdir(receiptFolder); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    for (const name of names) {
      if (!/^[a-f0-9]{64}\.json$/.test(name) || this.entries.has(name.slice(0, -5))) continue;
      const file = path.join(receiptFolder, name);
      const receipt = JSON.parse(await fs.readFile(file, 'utf8'));
      if (receipt.post?.platform !== 'instagram' || !trackedStatuses.has(receipt.status) || !receipt.text) continue;
      const stat = await fs.stat(file);
      await this.record(name.slice(0, -5), receipt, { createdAt: stat.birthtime.toISOString(), source: 'feed' });
    }
  }
  serial(action) { const next = this.chain.then(action); this.chain = next.catch(() => {}); return next; }
  saveMeta() { return writeJson(path.join(this.folder, 'state.json'), this.meta); }
  get(id) { const entry = this.entries.get(id); if (!entry) throw new AppError('Comment not found.', 404); return entry; }
  async record(id, record, extra = {}) {
    if (!/^[a-f0-9]{64}$/.test(id)) throw new AppError('Invalid history identity.');
    if (record.post?.platform !== 'instagram') return;
    return this.serial(async () => {
      const previous = this.entries.get(id);
      const entry = { schemaVersion: 1, id, createdAt: new Date(this.now()).toISOString(), sampleCount: 0,
        latest: null, deletedAt: null, deleteStatus: null, ...previous,
        source: extra.source || previous?.source || 'feed', post: record.post, parent: record.target || null,
        text: record.text, hashtags: record.matchedHashtags || record.hashtags || [], model: record.model || previous?.model || null,
        runId: record.runId || previous?.runId || null, status: record.status, message: record.message,
        reference: record.sentComment || previous?.reference || null,
        threadParent: extra.threadParent || previous?.threadParent || null,
        updatedAt: new Date(this.now()).toISOString() };
      if (!previous && extra.createdAt) entry.createdAt = extra.createdAt;
      await writeJson(path.join(this.folder, 'entries', `${id}.json`), entry);
      this.entries.set(id, entry); return entry;
    });
  }
  state() {
    const entries = [...this.entries.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const active = entries.filter(entry => trackedStatuses.has(entry.status) && !entry.deletedAt);
    const likes = active.filter(entry => Number.isInteger(entry.latest?.likes));
    return { ...this.meta, entries, summary: { tracked: active.length, deleted: entries.filter(entry => entry.deletedAt).length,
      likes: likes.reduce((sum, entry) => sum + entry.latest.likes, 0), likesKnown: likes.length,
      replies: active.reduce((sum, entry) => sum + (entry.latest?.replyCount ?? entry.latest?.replies?.length ?? 0), 0),
      repliesKnown: active.filter(entry => entry.latest).length,
      repliesPartial: active.some(entry => entry.latest?.partial !== false),
      likeChange: this.meta.check?.likeChange || 0, newReplies: this.meta.check?.newReplies || 0 } };
  }
  morningDate() {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: this.meta.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(this.now()));
    const part = key => parts.find(item => item.type === key).value;
    return Number(part('hour')) < this.meta.autoAfterHour ? null : `${part('year')}-${part('month')}-${part('day')}`;
  }
  async startCheck({ automatic = false, entryIds = null, reservation = null } = {}) {
    const day = automatic ? this.morningDate() : null;
    if (automatic && (!day || day === this.meta.lastAutoDate)) return { started: false, reason: day ? 'already_checked' : 'before_morning' };
    if ((this.automation.busy && this.automation.busy !== reservation) || this.task || this.checkStarting) {
      if (automatic) return { started: false, reason: 'busy', deferred: true };
      throw new AppError('Wait for the current browser task to finish.', 409);
    }
    const entries = [...this.entries.values()].filter(entry => trackedStatuses.has(entry.status) && !entry.deletedAt && (!entryIds || entryIds.includes(entry.id)));
    if (!entries.length) return { started: false, reason: 'empty' };
    // Metrics are read-only in a separate browser context. Don't hold the
    // session's write lock while the browser loads comment threads.
    this.checkStarting = true;
    try {
      const account = (await this.automation.accounts()).find(item => item.id === 'instagram');
      if (account?.session !== 'saved') {
        if (automatic) return { started: false, reason: 'disconnected', deferred: true };
        throw new AppError('Connect Instagram in Accounts before checking comments.');
      }
      this.meta.check = { id: randomUUID(), status: 'running', startedAt: new Date(this.now()).toISOString(), completed: 0,
        total: entries.length, automatic, baseline: !entries.some(entry => entry.latest), likeChange: 0, newReplies: 0, message: 'Checking likes and replies on your Socialboss comments…' };
      if (day || this.morningDate()) this.meta.lastAutoDate = day || this.morningDate();
      await this.saveMeta();
      this.task = this.runCheck(entries).catch(async error => {
        this.meta.check.status = 'failed'; this.meta.check.message = error.status ? error.message : 'Comment check failed. Reconnect Instagram and check again.';
        this.meta.check.finishedAt = new Date(this.now()).toISOString();
        await this.saveMeta();
      }).finally(() => { this.task = null; });
      return { started: true, check: this.meta.check };
    } finally { this.checkStarting = false; }
  }
  async browserJob(body) {
    const job = randomUUID();
    const requestFile = path.join(this.folder, `${job}.request.json`);
    const resultFile = path.join(this.folder, `${job}.result.json`);
    await writeJson(requestFile, { ...body, resultFile });
    try {
      await this.automation.run(['--request', requestFile, '--profile-dir', this.automation.platform('instagram').sessionDirectory], 'linkedin_automation.comment_history_cli');
      try { return JSON.parse(await fs.readFile(resultFile, 'utf8')); }
      catch { return { status: 'needs_attention', message: 'The browser outcome was not confirmed. Check Instagram.' }; }
    } finally { await fs.unlink(requestFile).catch(() => {}); await fs.unlink(resultFile).catch(() => {}); }
  }
  async observe(id, observation) {
    return this.serial(async () => {
      const previous = this.get(id);
      if (previous.deletedAt || previous.deleteStatus === 'pending') return { likeChange: 0, newReplies: 0, ignored: true };
      const sample = { ...observation, schemaVersion: 1, id: randomUUID(), commentId: id, checkedAt: new Date(this.now()).toISOString() };
      await writeJson(path.join(this.folder, 'samples', id, `${sample.id}.json`), sample);
      const entry = { ...previous, sampleCount: previous.sampleCount + 1, lastCheckedAt: sample.checkedAt,
        checkStatus: sample.status, checkMessage: sample.message || '', updatedAt: sample.checkedAt };
      let likeChange = 0, newReplies = 0;
      if (sample.status === 'found') {
        if (Number.isInteger(previous.latest?.likes) && Number.isInteger(sample.likes)) likeChange = sample.likes - previous.latest.likes;
        const known = new Set([...(previous.seenReplyIds || []), ...(previous.latest?.replies?.map(reply => reply.platformCommentId || reply.id) || [])]);
        newReplies = previous.latest ? (sample.replies || []).filter(reply => !known.has(reply.platformCommentId || reply.id)).length : 0;
        entry.seenReplyIds = [...new Set([...known, ...(sample.replies || []).map(reply => reply.platformCommentId || reply.id)])];
        entry.latest = sample;
        entry.reference = verifiedReference(previous.reference) ? previous.reference : sample.reference || previous.reference;
        entry.status = 'confirmed'; entry.message = 'Comment located on Instagram.';
      }
      await writeJson(path.join(this.folder, 'entries', `${id}.json`), entry);
      this.entries.set(id, entry); return { likeChange, newReplies };
    });
  }
  async runCheck(entries) {
    let failed = 0;
    for (let index = 0; index < entries.length; index += 10) {
      const batch = entries.slice(index, index + 10);
      const result = await this.browserJob({ action: 'check', entries: batch });
      const observations = new Map((result.observations || []).map(item => [item.id, item]));
      for (const entry of batch) {
        const observation = observations.get(entry.id) || { status: 'unavailable', message: result.message || 'No confirmed comment result.' };
        const delta = await this.observe(entry.id, observation);
        this.meta.check.likeChange += delta.likeChange; this.meta.check.newReplies += delta.newReplies;
        this.meta.check.completed++;
        if (observation.status !== 'found' && !delta.ignored) failed++;
      }
      this.meta.check.message = `Checked ${this.meta.check.completed} of ${entries.length} comments…`;
      await this.saveMeta();
    }
    this.meta.check.status = failed ? 'partial' : 'completed';
    this.meta.check.finishedAt = new Date(this.now()).toISOString();
    this.meta.check.message = `Checked ${entries.length} ${entries.length === 1 ? 'comment' : 'comments'}.${failed ? ` ${failed} could not be located or read; previous metrics were kept.` : ''}`;
    await this.saveMeta();
  }
  async locate(id) {
    const entry = this.get(id);
    if (this.automation.busy) throw new AppError('Wait for the current browser task to finish.', 409);
    if (entry.deletedAt || !trackedStatuses.has(entry.status)) throw new AppError('This comment cannot be verified for deletion.', 409);
    if (['pending', 'needs_attention'].includes(entry.deleteStatus)) throw new AppError('A previous deletion is uncertain. Check Instagram directly.', 409);
    this.automation.busy = { type: 'locating-comment', platform: 'instagram', commentId: id };
    try {
      const account = (await this.automation.accounts()).find(item => item.id === 'instagram');
      if (account?.session !== 'saved') throw new AppError('Connect Instagram in Accounts before verifying this comment.');
      const result = await this.browserJob({ action: 'locate', entries: [entry] });
      const found = result.status === 'found' && verifiedReference(result.reference);
      const message = found ? 'Comment verified. No deletion was requested.'
        : result.status === 'found' ? 'Instagram did not expose the exact comment and its owner. Nothing was deleted.'
          : result.message || 'The comment could not be located. Nothing was deleted.';
      const stamp = new Date(this.now()).toISOString();
      await this.serial(async () => {
        const next = { ...this.get(id), updatedAt: stamp, lastCheckedAt: stamp, checkStatus: found ? 'found' : 'unavailable', checkMessage: message,
          ...(found ? { reference: result.reference, status: 'confirmed', message } : {}) };
        await writeJson(path.join(this.folder, 'entries', `${id}.json`), next);
        this.entries.set(id, next);
      });
      return { status: found ? 'found' : 'unavailable', message };
    } finally { this.automation.busy = null; }
  }
  async delete(id) {
    const entry = this.get(id);
    if (this.automation.busy) throw new AppError('Wait for the current browser task to finish.', 409);
    if (entry.deletedAt) return { status: 'confirmed', message: 'This comment was already deleted.' };
    if (['pending', 'needs_attention'].includes(entry.deleteStatus)) throw new AppError('A previous deletion is uncertain. Open Instagram to check it before retrying.', 409);
    if (!trackedStatuses.has(entry.status) || !verifiedReference(entry.reference)) throw new AppError('Verify the exact comment and its owner on Instagram before deleting.');
    this.automation.busy = { type: 'deleting-comment', platform: 'instagram', commentId: id };
    try {
      const account = (await this.automation.accounts()).find(item => item.id === 'instagram');
      if (account?.session !== 'saved') throw new AppError('Connect Instagram in Accounts before deleting this comment.');
      const reserved = await this.serial(async () => {
        const next = { ...this.get(id), deleteStatus: 'pending' };
        await writeJson(path.join(this.folder, 'entries', `${id}.json`), next);
        this.entries.set(id, next);
        return next;
      });
      let result;
      try { result = await this.browserJob({ action: 'delete', entries: [reserved] }); }
      catch { result = { status: 'needs_attention', message: 'Deletion could not be confirmed. Check Instagram before retrying.' }; }
      await this.serial(async () => {
        const finished = { ...this.get(id), deleteStatus: result.status, deleteMessage: result.message,
          deletedAt: result.status === 'confirmed' ? new Date(this.now()).toISOString() : null };
        const event = { schemaVersion: 1, id: randomUUID(), commentId: id, type: 'delete', at: new Date(this.now()).toISOString(), ...result };
        await writeJson(path.join(this.folder, 'events', id, `${event.id}.json`), event);
        await writeJson(path.join(this.folder, 'entries', `${id}.json`), finished);
        this.entries.set(id, finished);
      });
      return result;
    } finally { this.automation.busy = null; }
  }
  async export() {
    const readTree = async folder => {
      const result = [];
      for (const id of this.entries.keys()) {
        let names = [];
        try { names = await fs.readdir(path.join(this.folder, folder, id)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        for (const name of names) if (/^[a-f0-9-]+\.json$/.test(name)) result.push(JSON.parse(await fs.readFile(path.join(this.folder, folder, id, name), 'utf8')));
      }
      return result;
    };
    return { schemaVersion: 1, exportedAt: new Date(this.now()).toISOString(), ...this.state(), samples: await readTree('samples'), events: await readTree('events') };
  }
}
