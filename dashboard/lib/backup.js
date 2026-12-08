import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { AppError } from './platforms.js';

export const maxBackupBytes = 50 * 1024 ** 2;
const maxFiles = 5000;
const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const postPrefix = `posts/\\d{4}-\\d{2}-\\d{2}/${uuid}-(?:linkedin|instagram|facebook|x)/`;
const allowedPaths = [
  new RegExp(`^${postPrefix}(?:post\\.json|caption\\.txt|engagement\\.json|media/[a-zA-Z0-9_-]+\\.(?:png|jpg|jpeg|webp|mp4)|engagement-actions/[a-f0-9]{64}\\.json)$`),
  /^analytics\/(?:social-metrics|post-metrics|owned-posts|owned-cursors|auto-sync)\.json$/,
  /^analytics\/collection-history\.jsonl$/,
  /^comment-history\/(?:state\.json|entries\/[a-f0-9]{64}\.json)$/,
  new RegExp(`^comment-history/(?:samples|events)/[a-f0-9]{64}/${uuid}\\.json$`),
  /^feed-replies\/(?:settings|last-run)\.json$/,
  /^feed-replies\/receipts\/[a-f0-9]{64}\.json$/,
  new RegExp(`^feed-replies/reviews/${uuid}\\.json$`),
  /^\.assistant\/(?:brand|prompts)\.json$/,
];
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const jsonBytes = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const validTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const forbiddenKeys = /^(?:password|accessToken|refreshToken|clientSecret|apiKey|cookies|storageState|privateKey|authorization|__proto__|prototype|constructor)$/i;

function rejectPrivateFields(value, depth = 0) {
  if (depth > 40) throw new AppError('Backup data is nested too deeply.');
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (forbiddenKeys.test(key)) throw new AppError('Backups must not contain login credentials or private keys.');
    rejectPrivateFields(child, depth + 1);
  }
}

function validateJson(name, data) {
  if (!object(data)) throw new AppError(`Invalid record in ${name}.`);
  rejectPrivateFields(data);
  if (name.endsWith('/post.json')) {
    const folder = name.slice(6, -10);
    const suffix = folder.split('/').at(-1);
    if (!new RegExp(`^${uuid}$`).test(data.id || '') || suffix !== `${data.id}-${data.platform}` ||
        !['linkedin', 'instagram', 'facebook', 'x'].includes(data.platform) ||
        typeof data.text !== 'string' || !validTime(data.createdAt) || !validTime(data.updatedAt) ||
        !['draft', 'schedule', 'now'].includes(data.mode) || typeof data.timezone !== 'string' ||
        !Array.isArray(data.media) || data.media.length > 10 ||
        !['draft', 'scheduled', 'queued', 'publishing', 'published', 'failed', 'needs_attention', 'cancelled', 'awaiting_integration', 'missed'].includes(data.status) ||
        !['post', 'story'].includes(data.placement || 'post') || (data.folder && data.folder !== folder)) {
      throw new AppError(`Invalid post record in ${name}.`);
    }
    try { new Intl.DateTimeFormat('en', { timeZone: data.timezone }).format(); }
    catch { throw new AppError('Invalid post timezone.'); }
    const names = new Set();
    for (const media of data.media) {
      if (!object(media) || !/^[a-zA-Z0-9_-]+\.(?:png|jpg|jpeg|webp|mp4)$/.test(media.filename || '') || names.has(media.filename)) {
        throw new AppError(`Invalid media reference in ${name}.`);
      }
      names.add(media.filename);
    }
    if (data.images && (!Array.isArray(data.images) || data.images.some(file => !names.has(String(file).replace(/^media\//, '')) || !/^media\//.test(file)))) throw new AppError('Invalid post image path.');
    if (data.video && (!/^media\//.test(data.video) || !names.has(data.video.slice(6)))) throw new AppError('Invalid post video path.');
    if (data.caption_file && data.caption_file !== 'caption.txt') throw new AppError('Invalid caption path.');
  }
  if (name === 'analytics/social-metrics.json' && (!Array.isArray(data.records) || data.records.some(record => !object(record)))) throw new AppError('Invalid analytics records.');
  if (name === 'analytics/post-metrics.json' && (!object(data.samples) || !Number.isInteger(data.revision))) throw new AppError('Invalid post metrics.');
  if (name === 'analytics/owned-posts.json' && (!Array.isArray(data.posts) || data.posts.some(post => !object(post)))) throw new AppError('Invalid collected posts.');
  if (/^comment-history\/entries\//.test(name) && (data.id !== path.basename(name, '.json') || !validTime(data.createdAt) || typeof data.text !== 'string')) throw new AppError('Invalid comment history entry.');
  if (/^comment-history\/entries\//.test(name) && data.latest && (!object(data.latest) || (data.latest.replies && !Array.isArray(data.latest.replies)))) throw new AppError('Invalid comment measurements.');
  if ((name === 'feed-replies/last-run.json' || /^feed-replies\/reviews\//.test(name)) && (!Array.isArray(data.items) || data.items.some(item => !object(item)))) throw new AppError('Invalid reply run history.');
  if (name === 'feed-replies/settings.json' && (!Array.isArray(data.hashtags) || data.hashtags.some(tag => typeof tag !== 'string'))) throw new AppError('Invalid reply settings.');
  if (name === '.assistant/brand.json') {
    const limits = { name: 80, about: 2000, tone: 300, rules: 2000 };
    if (Object.keys(data).some(key => ![...Object.keys(limits), 'updatedAt'].includes(key)) ||
        Object.entries(limits).some(([key, limit]) => typeof data[key] !== 'string' || data[key].length > limit) ||
        (data.updatedAt !== null && !validTime(data.updatedAt))) throw new AppError('Invalid AI brand settings.');
  }
  if (name === '.assistant/prompts.json') {
    const validText = (value, limit) => typeof value === 'string' && value.trim().length > 0 && value.length <= limit &&
      !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value);
    const ids = new Set();
    if (Object.keys(data).some(key => !['schemaVersion', 'prompts'].includes(key)) || data.schemaVersion !== 1 ||
        !Array.isArray(data.prompts) || data.prompts.length > 12) throw new AppError('Invalid saved AI prompts.');
    for (const prompt of data.prompts) {
      if (!object(prompt) || Object.keys(prompt).some(key => !['id', 'title', 'prompt', 'createdAt'].includes(key)) ||
          !new RegExp(`^${uuid}$`).test(prompt.id || '') || ids.has(prompt.id) ||
          !validText(prompt.title, 60) || !validText(prompt.prompt, 2000) || !validTime(prompt.createdAt)) {
        throw new AppError('Invalid saved AI prompts.');
      }
      ids.add(prompt.id);
    }
  }
}

function validateMedia(name, bytes) {
  const ext = path.extname(name).toLowerCase();
  const valid = ext === '.png' ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : ['.jpg', '.jpeg'].includes(ext) ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
    : ext === '.webp' ? bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
    : ext === '.mp4' ? bytes.toString('ascii', 4, 8) === 'ftyp' : false;
  if (!valid) throw new AppError(`Invalid media file: ${name}.`);
}

export class ContentBackup {
  constructor(root, { now = () => Date.now(), isOffline = () => true, isIdle = () => true,
    existingPostIds = () => [], onRestore = () => {}, settle = async () => {}, reserve = () => () => {} } = {}) {
    Object.assign(this, { root: path.resolve(root), now, isOffline, isIdle, existingPostIds, onRestore, settle, reserve });
    this.busy = false;
    this.previewed = new Map();
  }
  async safePath(relative, { missing = true } = {}) {
    if (typeof relative !== 'string' || relative.includes('\\') || !allowedPaths.some(pattern => pattern.test(relative))) throw new AppError('This file is not allowed in a Socialboss backup.');
    const full = path.resolve(this.root, ...relative.split('/'));
    if (!full.startsWith(this.root + path.sep)) throw new AppError('Invalid backup file location.');
    let current = this.root;
    for (const part of relative.split('/')) {
      current = path.join(current, part);
      try { if ((await fs.lstat(current)).isSymbolicLink()) throw new AppError('Backup files cannot use symbolic links.'); }
      catch (error) { if (error.code === 'ENOENT' && missing) break; throw error; }
    }
    return full;
  }
  async export() {
    if (this.busy || !this.isIdle()) throw new AppError('Wait for the current task to finish before creating a backup.', 409);
    this.busy = true;
    const release = this.reserve();
    try {
      await this.settle();
      const files = [];
      let encodedBytes = 0;
      const visit = async relative => {
        let entries;
        try { entries = await fs.readdir(path.join(this.root, relative), { withFileTypes: true }); }
        catch (error) { if (error.code === 'ENOENT') return; throw error; }
        for (const entry of entries) {
          const name = `${relative}/${entry.name}`;
          if (entry.isSymbolicLink()) throw new AppError('A content folder contains a symbolic link; remove it before backing up.');
          if (entry.isDirectory()) { await visit(name); continue; }
          if (!entry.isFile() || !allowedPaths.some(pattern => pattern.test(name))) continue;
          const full = await this.safePath(name, { missing: false });
          const stat = await fs.stat(full);
          encodedBytes += 4 * Math.ceil(stat.size / 3) + name.length + 120;
          if (files.length >= maxFiles || encodedBytes > maxBackupBytes) throw new AppError('This backup exceeds 50 MB. Export large media separately.', 413);
          const bytes = await fs.readFile(full);
          files.push({ path: name, data: bytes.toString('base64'), sha256: hash(bytes) });
        }
      };
      for (const directory of ['posts', 'analytics', 'comment-history', 'feed-replies', '.assistant']) {
        try { if ((await fs.lstat(path.join(this.root, directory))).isSymbolicLink()) throw new AppError('Content folders cannot use symbolic links.'); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        await visit(directory);
      }
      const backup = { format: 'socialboss-backup', version: 1, createdAt: new Date(this.now()).toISOString(), files };
      await this.validate(backup);
      return backup;
    } finally { release(); this.busy = false; }
  }
  async validate(backup) {
    let serialized;
    try { serialized = JSON.stringify(backup); } catch { throw new AppError('The backup must be a JSON object.'); }
    if (!object(backup) || backup.format !== 'socialboss-backup' || backup.version !== 1 || !validTime(backup.createdAt) ||
        !Array.isArray(backup.files) || backup.files.length > maxFiles) throw new AppError('Choose a supported Socialboss backup file.');
    if (Buffer.byteLength(serialized) > maxBackupBytes) throw new AppError('Backups must be 50 MB or smaller.', 413);
    const files = [], seen = new Set(), posts = new Set(), parsed = new Map();
    let totalBytes = 0;
    for (const entry of backup.files) {
      if (!object(entry) || typeof entry.path !== 'string' || seen.has(entry.path.toLowerCase())) throw new AppError('The backup contains duplicate or invalid file paths.');
      const full = await this.safePath(entry.path);
      seen.add(entry.path.toLowerCase());
      if (typeof entry.data !== 'string' || entry.data.length % 4 || /[^A-Za-z0-9+/=]/.test(entry.data) || !/^[a-f0-9]{64}$/.test(entry.sha256 || '')) throw new AppError('A backup file has invalid encoded data.');
      const bytes = Buffer.from(entry.data, 'base64');
      if (bytes.toString('base64') !== entry.data || hash(bytes) !== entry.sha256) throw new AppError('A backup file failed its integrity check.');
      totalBytes += bytes.length;
      if (entry.path.endsWith('.json') || entry.path.endsWith('.jsonl')) {
        let data;
        try { data = entry.path.endsWith('.jsonl') ? bytes.toString('utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : JSON.parse(bytes.toString('utf8')); }
        catch { throw new AppError(`Invalid JSON in ${entry.path}.`); }
        if (entry.path.endsWith('.jsonl')) for (const record of data) validateJson(entry.path, record);
        else validateJson(entry.path, data);
        parsed.set(entry.path, data);
        if (entry.path.endsWith('/post.json')) {
          if (posts.has(data.id)) throw new AppError('The backup contains duplicate post IDs.');
          posts.add(data.id);
        }
      } else if (entry.path.includes('/media/')) validateMedia(entry.path, bytes);
      files.push({ path: entry.path, full, bytes });
    }
    for (const [name, data] of parsed) if (name.endsWith('/post.json')) {
      for (const media of data.media) {
        const file = files.find(item => item.path === name.replace(/post\.json$/, `media/${media.filename}`));
        if (!file || (media.bytes != null && media.bytes !== file.bytes.length)) throw new AppError('A post is missing media or its size does not match.');
      }
    }
    return { files, parsed, posts, totalBytes, digest: hash(serialized) };
  }
  async conflicts(validated) {
    const conflicts = [];
    for (const file of validated.files) {
      await this.safePath(file.path);
      try { await fs.lstat(file.full); conflicts.push(file.path); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    for (const id of this.existingPostIds()) if (validated.posts.has(id) && !conflicts.some(name => name.includes(id))) conflicts.push(`Post ${id} already exists`);
    return conflicts;
  }
  async preview(backup) {
    if (this.busy) throw new AppError('Wait for the current backup operation to finish.', 409);
    const valid = await this.validate(backup), conflicts = await this.conflicts(valid);
    for (const [key, expiry] of this.previewed) if (expiry < this.now()) this.previewed.delete(key);
    if (this.previewed.size >= 10) this.previewed.delete(this.previewed.keys().next().value);
    this.previewed.set(valid.digest, this.now() + 10 * 60_000);
    return { fileCount: valid.files.length, totalBytes: valid.totalBytes, postCount: valid.posts.size,
      createdAt: backup.createdAt, conflictCount: conflicts.length, conflicts: conflicts.slice(0, 20),
      canRestore: !conflicts.length && valid.files.length > 0, requiresOffline: true,
      safetyNote: 'Existing files will not be overwritten. Pending posts become drafts and automatic replies and analytics stay off.' };
  }
  async restore(backup, { confirm = false } = {}) {
    if (confirm !== true) throw new AppError('Confirm restoring the previewed backup first.');
    if (this.busy || !this.isIdle()) throw new AppError('Wait for the current task to finish before restoring.', 409);
    if (!this.isOffline()) throw new AppError('Switch Socialboss to Offline mode before restoring a backup.', 409);
    this.busy = true;
    const release = this.reserve();
    const created = [];
    try {
      await this.settle();
      const valid = await this.validate(backup);
      if (!(this.previewed.get(valid.digest) >= this.now())) throw new AppError('Preview this backup again before restoring.', 409);
      if (!valid.files.length) throw new AppError('This backup has no content to restore.');
      if ((await this.conflicts(valid)).length) throw new AppError('This backup conflicts with existing content. Nothing was overwritten.', 409);
      let drafts = 0;
      const restoredAt = new Date(this.now()).toISOString();
      for (const [name, data] of valid.parsed) {
        if (name.endsWith('/post.json') && ['scheduled', 'queued', 'publishing'].includes(data.status)) {
          Object.assign(data, { status: 'draft', mode: 'draft', scheduledAt: null, restoredAt, updatedAt: restoredAt }); drafts++;
        }
        if (name === 'feed-replies/settings.json') Object.assign(data, { autoEnabled: false, autoPaused: true, autoPauseReason: 'stopped', autoNextAt: null, autoStatus: 'Restored from backup. Review settings before enabling automatic replies.' });
        if (name === 'analytics/auto-sync.json') Object.assign(data, { enabled: false, nextAt: null, status: 'Restored from backup. Automatic collection is off.' });
        if (name === 'feed-replies/last-run.json' && data.status === 'running') Object.assign(data, { status: 'interrupted', finishedAt: restoredAt, message: 'Restored run. Check Instagram before sending again.' });
        if (name === 'comment-history/state.json' && data.check?.status === 'running') Object.assign(data.check, { status: 'interrupted', finishedAt: restoredAt, message: 'Restored check. Run a fresh check when ready.' });
        if (name === 'comment-history/state.json' && data.followups) Object.assign(data.followups, { enabled: false, nextAt: null, paused: true, message: 'Restored follow-ups. Review history before enabling.' });
      }
      for (const file of valid.files) {
        await this.safePath(file.path);
        await fs.mkdir(path.dirname(file.full), { recursive: true });
        await this.safePath(file.path);
        const handle = await fs.open(file.full, 'wx');
        created.push(file.full);
        try { await handle.writeFile(valid.parsed.has(file.path) && file.path.endsWith('.json') ? jsonBytes(valid.parsed.get(file.path)) : file.bytes); }
        finally { await handle.close(); }
      }
      await this.onRestore(valid.parsed);
      this.previewed.delete(valid.digest);
      return { restored: valid.files.length, posts: valid.posts.size, drafts, restoredAt,
        message: 'Backup restored. Review your content before turning online features back on.' };
    } catch (error) {
      for (const file of created.reverse()) await fs.unlink(file).catch(() => {});
      throw error;
    } finally { release(); this.busy = false; }
  }
}
