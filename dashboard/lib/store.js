import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppError, dateInZone, platformById, timezone } from './platforms.js';
import { formatScheduledLocal, resolveScheduledLocal } from './schedule-validation.js';
import { readVideoMetadata, validateVideoPublishing } from './video-validation.js';

export const maxVideoBytes = 50 * 1024 ** 2;
export const missedScheduleToleranceMs = 30 * 60 * 1000;

export async function writeJson(file, data) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  await fs.mkdir(path.dirname(file), { recursive: true });
  try {
    await fs.writeFile(temporary, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
    await fs.rename(temporary, file);
  } finally { await fs.unlink(temporary).catch(() => {}); }
}

function imageType(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  throw new AppError('Please use PNG, JPEG, or WebP images.');
}

function decodeImages(images = []) {
  if (!Array.isArray(images) || images.length > 10) throw new AppError('Choose up to 10 images.');
  let total = 0;
  return images.map(image => {
    if (typeof image?.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(image.data)) {
      throw new AppError('An image could not be read. Please choose it again.');
    }
    const bytes = Buffer.from(image.data, 'base64');
    total += bytes.length;
    if (bytes.length > 8 * 1024 ** 2 || total > 24 * 1024 ** 2) {
      throw new AppError('Use images under 8 MB each, up to 24 MB in total.');
    }
    return { bytes, extension: imageType(bytes), originalName: String(image.name || 'image').slice(0, 180) };
  });
}

function decodeVideo(video) {
  if (video == null) return [];
  if (typeof video.data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(video.data)) {
    throw new AppError('The video could not be read. Choose the MP4 file again.');
  }
  if (video.data.length > 4 * Math.ceil(maxVideoBytes / 3)) throw new AppError('Choose an MP4 video up to 50 MB.');
  const bytes = Buffer.from(video.data, 'base64');
  if (bytes.length > maxVideoBytes) throw new AppError('Choose an MP4 video up to 50 MB.');
  if (bytes.length < 16 || bytes.toString('ascii', 4, 8) !== 'ftyp' ||
      !/\.mp4$/i.test(String(video.name || ''))) {
    throw new AppError('Choose a valid MP4 video.');
  }
  return [{ kind: 'video', extension: 'mp4', bytes, originalName: String(video.name).slice(0, 180), videoMetadata: readVideoMetadata(bytes) }];
}

function validate(input, selectedPlatforms, now, hasVideo) {
  const text = String(input.text || '').trim();
  const placement = input.placement || 'post';
  if (!['post', 'story'].includes(placement)) throw new AppError('Choose a post or story.');
  if (placement === 'story' && selectedPlatforms.some(id => !['instagram', 'facebook'].includes(id))) {
    throw new AppError('Stories can be shared only to Facebook and Instagram.');
  }
  if (placement === 'post' && !text && !hasVideo) throw new AppError('Add some text to your post.');
  if (text.length > 3000) throw new AppError('Keep the caption within 3,000 characters for this version.');
  if (!Array.isArray(selectedPlatforms) || !selectedPlatforms.length ||
      selectedPlatforms.some(id => !platformById(id))) throw new AppError('Select at least one supported platform.');
  const mode = input.mode || 'draft';
  if (!['draft', 'schedule', 'now'].includes(mode)) throw new AppError('Choose a delivery option.');
  const zone = String(input.timezone || timezone);
  try { dateInZone(now, zone); } catch { throw new AppError('Select a valid time zone.'); }
  const missedSchedulePolicy = input.missedSchedulePolicy ?? 'review';
  if (!['review', 'publish'].includes(missedSchedulePolicy)) throw new AppError('Choose whether a missed schedule should wait for review or publish late.');
  let scheduledAt = null, scheduledLocal = null;
  if (mode === 'schedule') {
    const resolved = input.scheduledLocal !== undefined ? resolveScheduledLocal(input.scheduledLocal, zone) : input.scheduledAt;
    const value = new Date(resolved).getTime();
    if (!Number.isFinite(value) || value <= now) throw new AppError('Choose a schedule time in the future.');
    scheduledAt = new Date(value).toISOString();
    scheduledLocal = formatScheduledLocal(scheduledAt, zone);
  }
  return { text, placement, mode, timezone: zone, scheduledAt, scheduledLocal, missedSchedulePolicy, date: dateInZone(scheduledAt || now, zone) };
}

function initialStatus(mode, platform) {
  if (mode === 'draft') return 'draft';
  if (!platformById(platform).publishing) return 'awaiting_integration';
  return mode === 'schedule' ? 'scheduled' : 'queued';
}

function validatePublishing(values, selected, media) {
  const videos = media.filter(item => item.kind === 'video');
  if (values.placement === 'story') {
    if (media.length > 1) throw new AppError('Choose one image or MP4 video per story.');
    if (values.mode !== 'draft' && media.length !== 1) throw new AppError('Add one image or MP4 video before sharing a story.');
    if (media.length && media[0].kind !== 'video') {
      const extension = media[0].extension || path.extname(media[0].filename).slice(1).toLowerCase();
      if (!['png', 'jpg', 'jpeg'].includes(extension) && values.mode !== 'draft') {
        throw new AppError('Use a PNG or JPEG image for a Meta story.');
      }
    }
  }
  if (videos.length && media.length !== 1) throw new AppError('Attach one video or up to ten images per post.');
  if (media.length > 10) throw new AppError('Choose up to 10 images.');
  const sizes = media.map(item => item.bytes.length ?? item.bytes);
  if (!videos.length && sizes.reduce((total, bytes) => total + bytes, 0) > 24 * 1024 ** 2) {
    throw new AppError('Use images under 8 MB each, up to 24 MB in total.');
  }
  if (values.mode === 'draft') return;
  if (videos.length) validateVideoPublishing(videos[0].videoMetadata, selected, values.placement);
  for (const id of selected) {
    const platform = platformById(id);
    if (!platform.publishing) continue;
    if (values.placement !== 'story' && values.text.length > (platform.maxCaptionLength || 3000)) {
      throw new AppError(`${platform.name} captions must be within ${platform.maxCaptionLength.toLocaleString('en-US')} characters.`);
    }
    if (videos.length || values.placement === 'story') continue;
    const extensions = media.map(item => item.extension || path.extname(item.filename).slice(1).toLowerCase());
    if (extensions.length > platform.maxImages) throw new AppError(`${platform.name} supports up to ${platform.maxImages} images.`);
    if (extensions.length < (platform.minImages || 0)) throw new AppError(`${platform.name} needs at least one photo. Add an image or save a draft.`);
    if (platform.publishFormats && extensions.some(extension => !platform.publishFormats.includes(extension))) {
      throw new AppError(`Use PNG or JPEG photos for ${platform.name} publishing. Other formats can be saved as drafts.`);
    }
    if (platform.maxImageBytes && sizes.some(bytes => bytes > platform.maxImageBytes)) throw new AppError('X photos must be under 5 MB.');
  }
}

function mediaPaths(media) {
  const video = media.find(item => item.kind === 'video');
  return {
    images: media.filter(item => item.kind !== 'video').map(item => `media/${item.filename}`),
    video: video ? `media/${video.filename}` : undefined,
  };
}

export class PostStore {
  constructor(root) { this.root = path.resolve(root); this.records = new Map(); this.chain = Promise.resolve(); }
  serial(action) {
    const result = this.chain.then(action);
    this.chain = result.catch(() => {});
    return result;
  }
  within(relative) {
    const absolute = path.resolve(this.root, relative);
    if (!absolute.startsWith(this.root + path.sep)) throw new AppError('Invalid post location.');
    return absolute;
  }
  async initialize() {
    await fs.mkdir(this.root, { recursive: true });
    for (const date of await fs.readdir(this.root, { withFileTypes: true })) {
      if (!date.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(date.name)) continue;
      for (const entry of await fs.readdir(this.within(date.name), { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const folder = `${date.name}/${entry.name}`;
        try {
          const record = JSON.parse(await fs.readFile(this.within(`${folder}/post.json`), 'utf8'));
          if (!record.id || !platformById(record.platform) || !Array.isArray(record.media)) continue;
          record.folder = folder;
          this.records.set(record.id, record);
        } catch (error) { console.warn(`Skipped an unreadable post: ${folder} (${error.code || 'invalid JSON'})`); }
      }
    }
  }
  list() { return [...this.records.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)); }
  get(id) {
    const record = this.records.get(id);
    if (!record) throw new AppError('Post not found.', 404);
    return record;
  }
  async persist(record) {
    await writeJson(this.within(`${record.folder}/post.json`), record);
    this.records.set(record.id, record);
    return record;
  }
  async inspectSavedMedia(post, media) {
    return Promise.all(media.map(async item => {
      if (item.kind !== 'video') return item;
      let videoMetadata, bytes = item.bytes;
      try {
        const file = this.within(`${post.folder}/media/${item.filename}`);
        bytes = (await fs.stat(file)).size;
        videoMetadata = bytes > maxVideoBytes
          ? { valid: false, error: 'Choose an MP4 video up to 50 MB.' }
          : readVideoMetadata(await fs.readFile(file));
      }
      catch { videoMetadata = { valid: false, error: 'The saved video file is missing or cannot be read. Choose the file again.' }; }
      return { ...item, bytes, videoMetadata };
    }));
  }
  async create(input, now = Date.now()) {
    return this.serial(async () => {
      if (!Array.isArray(input.platforms)) throw new AppError('Select at least one supported platform.');
      const selected = [...new Set(input.platforms)];
      const uploads = [...decodeImages(input.images), ...decodeVideo(input.video)];
      const values = validate(input, selected, now, uploads.some(item => item.kind === 'video'));
      validatePublishing(values, selected, uploads);
      const groupId = input.requestId || randomUUID();
      if (!/^[a-f0-9-]{36}$/.test(groupId)) throw new AppError('Invalid request identifier.');
      const existing = this.list().filter(record => record.groupId === groupId);
      if (existing.length) return existing;
      const created = [];
      for (const platform of selected) {
        const id = randomUUID();
        const folder = `${values.date}/${id}-${platform}`;
        const media = [];
        await fs.mkdir(this.within(`${folder}/media`), { recursive: true });
        for (const [index, upload] of uploads.entries()) {
          const filename = upload.kind === 'video' ? 'video-01.mp4'
            : `image-${String(index + 1).padStart(2, '0')}.${upload.extension}`;
          await fs.writeFile(this.within(`${folder}/media/${filename}`), upload.bytes);
          media.push({ filename, originalName: upload.originalName, bytes: upload.bytes.length, ...(upload.kind && { kind: upload.kind }), ...(upload.videoMetadata && { videoMetadata: upload.videoMetadata }) });
        }
        await fs.writeFile(this.within(`${folder}/caption.txt`), values.text, 'utf8');
        created.push(await this.persist({
          schemaVersion: 1, id, groupId, platform, ...values,
          status: initialStatus(values.mode, platform), folder, media,
          ...mediaPaths(media), caption_file: 'caption.txt',
          createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(),
          publishedAt: null, postUrl: null, error: null,
        }));
      }
      return created;
    });
  }
  async update(id, input, now = Date.now()) {
    return this.serial(async () => {
      const old = this.get(id);
      if (!['draft', 'scheduled', 'queued', 'awaiting_integration', 'failed', 'missed', 'cancelled'].includes(old.status)) {
        throw new AppError('This post cannot be edited in its current state.', 409);
      }
      const retained = input.retainedMedia || [];
      if (!Array.isArray(retained) || retained.some(name => !old.media.some(item => item.filename === name))) {
        throw new AppError('Invalid retained attachment.');
      }
      const media = await this.inspectSavedMedia(old, old.media.filter(item => retained.includes(item.filename)));
      const uploads = [...decodeImages(input.images), ...decodeVideo(input.video)];
      const attachments = [...media, ...uploads];
      const values = validate({ ...input, placement: input.placement || old.placement,
        timezone: input.timezone ?? old.timezone, missedSchedulePolicy: input.missedSchedulePolicy ?? old.missedSchedulePolicy }, [old.platform], now,
        attachments.some(item => item.kind === 'video'));
      validatePublishing(values, [old.platform], attachments);
      for (const upload of uploads) {
        const filename = `${upload.kind || 'image'}-${randomUUID()}.${upload.extension}`;
        await fs.writeFile(this.within(`${old.folder}/media/${filename}`), upload.bytes);
        media.push({ filename, originalName: upload.originalName, bytes: upload.bytes.length, ...(upload.kind && { kind: upload.kind }), ...(upload.videoMetadata && { videoMetadata: upload.videoMetadata }) });
      }
      const folder = `${values.date}/${old.id}-${old.platform}`;
      if (folder !== old.folder) {
        await fs.mkdir(this.within(values.date), { recursive: true });
        // Both directories are validated children of the posts root before moving.
        await fs.rename(this.within(old.folder), this.within(folder));
      }
      await fs.writeFile(this.within(`${folder}/caption.txt`), values.text, 'utf8');
      return this.persist({ ...old, ...values, folder, media,
        ...mediaPaths(media),
        lastFailure: old.status === 'failed' && old.error ? { error: old.error, failedAt: old.updatedAt } : old.lastFailure || null,
        status: initialStatus(values.mode, old.platform), error: null, updatedAt: new Date(now).toISOString() });
    });
  }
  async setStatus(id, status, details = {}) {
    return this.serial(() => this.persist({ ...this.get(id), ...details, status, updatedAt: new Date().toISOString() }));
  }
  async cancel(id) {
    return this.serial(async () => {
      const post = this.get(id);
      if (!['draft', 'scheduled', 'queued', 'awaiting_integration', 'failed', 'missed'].includes(post.status)) {
        throw new AppError('This post cannot be cancelled now.', 409);
      }
      return this.persist({ ...post, status: 'cancelled', updatedAt: new Date().toISOString() });
    });
  }
  async remove(id) {
    return this.serial(async () => {
      const post = this.get(id);
      if (post.status === 'publishing') throw new AppError('Wait for publishing to finish before deleting this post.', 409);
      const date = post.folder.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || post.folder !== `${date}/${post.id}-${post.platform}`) {
        throw new AppError('This post has an invalid saved location.', 409);
      }
      await fs.rm(this.within(post.folder), { recursive: true, force: true });
      this.records.delete(id);
      return { id };
    });
  }
  async claimNext(now, readyPlatforms = null) {
    return this.serial(async () => {
      // Review every overdue schedule before choosing work, including accounts
      // currently disconnected. An explicit "Publish now" queue is not a schedule.
      for (const post of this.list().filter(item => item.status === 'scheduled')) {
        const scheduled = Date.parse(post.scheduledAt);
        if (!Number.isFinite(scheduled) || (now - scheduled > missedScheduleToleranceMs && post.missedSchedulePolicy !== 'publish')) {
          await this.persist({ ...post, status: 'missed', missedAt: new Date(now).toISOString(),
            error: Number.isFinite(scheduled)
              ? 'This post missed its scheduled time by more than 30 minutes. Review it and choose a new time, publish now, or cancel it.'
              : 'This post has an unreadable schedule. Review it and choose a new time before publishing.',
            updatedAt: new Date(now).toISOString() });
        }
      }
      const candidates = this.list().filter(post => platformById(post.platform).publishing &&
        (readyPlatforms === null || readyPlatforms.includes(post.placement === 'story' ? 'facebook' : post.platform)) &&
        (post.status === 'queued' || (post.status === 'scheduled' && Date.parse(post.scheduledAt) <= now)))
        .sort((a, b) => (a.scheduledAt || a.createdAt).localeCompare(b.scheduledAt || b.createdAt));
      for (const next of candidates) {
        // Re-read the file at dispatch: neither old metadata nor client-supplied
        // metadata can authorize an unreadable or replaced video for publishing.
        const media = await this.inspectSavedMedia(next, next.media);
        try {
          const video = media.find(item => item.kind === 'video');
          if (video) validateVideoPublishing(video.videoMetadata, [next.platform], next.placement);
        } catch (error) {
          await this.persist({ ...next, media, status: 'failed', error: error.message, updatedAt: new Date(now).toISOString() });
          continue;
        }
        return this.persist({ ...next, media, status: 'publishing', error: null, publicationCheck: null, updatedAt: new Date(now).toISOString() });
      }
      return null;
    });
  }
  async recover() {
    for (const post of this.list().filter(item => item.status === 'publishing')) {
      await this.setStatus(post.id, 'needs_attention', { error: `The dashboard stopped during publishing. Check ${platformById(post.platform).name} before retrying.` });
    }
  }
}
