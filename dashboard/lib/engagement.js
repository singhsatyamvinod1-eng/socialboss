import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { AppError } from './platforms.js';
import { writeJson } from './store.js';

export class Engagement {
  constructor(store, automation, history = null) { Object.assign(this, { store, automation, history }); }
  folder(id) {
    const post = this.store.get(id);
    if (post.status !== 'published' || !post.postUrl) throw new AppError('A published post link is required.');
    return this.store.within(post.folder);
  }
  async read(id) {
    try { return JSON.parse(await fs.readFile(path.join(this.folder(id), 'engagement.json'), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return { comments: [], syncedAt: null }; throw error; }
  }
  async perform(id, body) {
    const folder = this.folder(id);
    const post = this.store.get(id);
    if (!['sync', 'like', 'comment', 'reply'].includes(body.action)) throw new AppError('Unknown engagement action.');
    if (this.automation.busy) throw new AppError('Wait for the current browser task to finish.', 409);
    const text = String(body.text || '').trim();
    if (['comment', 'reply'].includes(body.action) && (!text || text.length > (post.platform === 'x' ? 280 : 2000))) {
      throw new AppError('Enter a comment within the displayed character limit.');
    }
    this.automation.busy = { type: 'engagement', platform: post.platform, postId: id };
    let requestFile;
    try {
      const snapshot = await this.read(id);
      const target = body.commentId ? snapshot.comments.find(comment => comment.id === body.commentId) : null;
      if (body.commentId && !target) throw new AppError('Sync comments again before using this action.');
      if (body.action === 'reply' && !target) throw new AppError('Select a comment to reply to.');
      const fingerprint = createHash('sha256').update(JSON.stringify([body.action, body.commentId || '', text])).digest('hex');
      const actionFolder = path.join(folder, 'engagement-actions');
      const receiptFile = path.join(actionFolder, `${fingerprint}.json`);
      const historyId = createHash('sha256').update(JSON.stringify([post.postUrl, fingerprint])).digest('hex');
      const tracked = post.platform === 'instagram' && ['comment', 'reply'].includes(body.action);
      if (body.action !== 'sync') {
        try {
          const previous = JSON.parse(await fs.readFile(receiptFile, 'utf8'));
          if (previous.status !== 'failed_before_submit') return previous;
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        await writeJson(receiptFile, { status: 'pending', message: 'Action started; sync before retrying if interrupted.' });
        if (tracked) await this.history?.record(historyId, { post, target, text, status: 'pending', message: 'Comment submission started.' }, { source: 'post-panel' });
      }
      const jobId = randomUUID();
      requestFile = path.join(actionFolder, `${jobId}.request.json`);
      const resultFile = path.join(actionFolder, `${jobId}.result.json`);
      await writeJson(requestFile, { action: body.action, text, target, post, resultFile });
      const platform = this.automation.platform(post.platform);
      const result = await this.automation.run(['--request', requestFile, '--profile-dir', platform.sessionDirectory], 'linkedin_automation.engagement_cli');
      let outcome;
      try { outcome = JSON.parse(await fs.readFile(resultFile, 'utf8')); }
      catch { outcome = { status: 'needs_attention', message: 'Could not confirm the action. Check the platform before trying again.' }; }
      if (outcome.snapshot) await writeJson(path.join(folder, 'engagement.json'), outcome.snapshot);
      if (body.action !== 'sync') await writeJson(receiptFile, outcome);
      if (tracked) await this.history?.record(historyId, { post, target, text, ...outcome }, { source: 'post-panel' });
      if (result.code !== 0 && body.action === 'sync') throw new AppError(outcome.message || 'Sync failed. Reconnect the account and try again.', 502);
      return outcome;
    } finally {
      if (requestFile) await fs.unlink(requestFile).catch(() => {});
      this.automation.busy = null;
    }
  }
}
