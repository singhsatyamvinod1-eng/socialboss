import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const platforms = ['instagram', 'facebook', 'linkedin', 'x'];
const limits = { instagram: 2200, facebook: 3000, linkedin: 3000, x: 280 };
const zone = 'Asia/Kolkata';
const defaultContentDir = path.join(os.homedir(), '.local', 'share', 'Socialboss', 'daily');
const defaultStateFile = path.join(os.homedir(), '.local', 'state', 'Socialboss', 'daily-posts.json');

export function indiaClock(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const part = type => parts.find(item => item.type === type).value;
  return { date: `${part('year')}-${part('month')}-${part('day')}`, hour: Number(part('hour')) };
}

export function requestId(slug, platform) {
  const bytes = createHash('sha256').update(`socialboss-daily\0${slug}\0${platform}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function regularFile(file) {
  const stat = await fs.lstat(file);
  if (!stat.isFile()) throw new Error(`Expected a regular file: ${path.basename(file)}`);
  return fs.readFile(file);
}

async function optionalText(file) {
  try { return (await regularFile(file)).toString('utf8').replace(/^\uFEFF/, '').trim(); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export async function loadItem(contentDir, slug) {
  const folder = path.join(contentDir, slug);
  const names = (await fs.readdir(folder, { withFileTypes: true }))
    .filter(entry => entry.isFile() && /\.(png|jpe?g)$/i.test(entry.name)).map(entry => entry.name);
  if (names.length !== 1) throw new Error(`${slug}: provide exactly one PNG or JPEG image.`);
  const name = names[0];
  const bytes = await regularFile(path.join(folder, name));
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (!jpeg && !png) throw new Error(`${slug}: the image is not a valid PNG or JPEG.`);
  if (!bytes.length || bytes.length > 5 * 1024 ** 2) throw new Error(`${slug}: keep the image under 5 MB for X.`);
  const common = await optionalText(path.join(folder, 'caption.txt'));
  if (!common) throw new Error(`${slug}: caption.txt is required.`);
  const captions = {};
  for (const platform of platforms) {
    const text = (await optionalText(path.join(folder, `${platform}.txt`))) || common;
    if (text.length > limits[platform]) {
      throw new Error(`${slug}: ${platform} caption is over ${limits[platform]} characters${platform === 'x' ? '; add x.txt' : ''}.`);
    }
    captions[platform] = text;
  }
  return { slug, image: { name, data: bytes.toString('base64') }, captions };
}

async function listItems(contentDir) {
  await fs.mkdir(contentDir, { recursive: true, mode: 0o700 });
  return (await fs.readdir(contentDir, { withFileTypes: true }))
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
    .map(entry => entry.name).sort((a, b) => a.localeCompare(b, 'en'));
}

async function readState(file) {
  try {
    const value = JSON.parse(await fs.readFile(file, 'utf8'));
    return { lastDate: value.lastDate || null, used: value.used || {}, active: value.active || null };
  } catch (error) {
    if (error.code === 'ENOENT') return { lastDate: null, used: {}, active: null };
    throw error;
  }
}

async function writeState(file, state) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
    await fs.rename(temporary, file);
  } finally { await fs.unlink(temporary).catch(() => {}); }
}

async function getApplicationState(baseUrl) {
  const response = await fetch(`${baseUrl}/api/state`, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Socialboss status returned HTTP ${response.status}.`);
  return response.json();
}

async function queuePost(baseUrl, token, item, platform) {
  const response = await fetch(`${baseUrl}/api/posts`, {
    method: 'POST', signal: AbortSignal.timeout(60000),
    headers: { 'content-type': 'application/json', 'x-socialboss-token': token },
    body: JSON.stringify({ text: item.captions[platform], platforms: [platform],
      images: [item.image], mode: 'now', timezone: zone, requestId: requestId(item.slug, platform) }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.posts?.[0]?.platform !== platform) {
    throw new Error(`${platform}: queue request failed (${response.status}): ${body.error || 'unexpected response'}`);
  }
}

export async function runDaily({ contentDir = defaultContentDir, stateFile = defaultStateFile,
  baseUrl = 'http://127.0.0.1:4310', now = new Date(), check = false } = {}) {
  const folders = await listItems(contentDir);
  if (check) {
    for (const slug of folders) await loadItem(contentDir, slug);
    console.log(`Validated ${folders.length} daily content folder(s).`);
    return;
  }
  const clock = indiaClock(now);
  if (clock.hour < 10 || clock.hour >= 20) return console.log('Outside the 10:00–20:00 India-time publishing window.');
  const app = await getApplicationState(baseUrl);
  if (app.offline || app.scheduler !== 'running') return console.log('Socialboss is offline or its scheduler is paused.');
  const missing = platforms.filter(id => !app.accounts.some(account => account.id === id && account.session === 'saved'));
  if (missing.length) return console.log(`Waiting for saved sign-ins: ${missing.join(', ')}.`);
  const state = await readState(stateFile);
  if (state.lastDate === clock.date && !state.active) return console.log(`Today's content was already queued.`);
  const slug = state.active?.slug || folders.find(name => !Object.hasOwn(state.used, name));
  if (!slug) return console.log('No unused daily content folders.');
  const item = await loadItem(contentDir, slug);
  if (!state.active) {
    state.active = { slug, queued: [] };
    await writeState(stateFile, state);
  }
  for (const platform of platforms) {
    if (state.active.queued.includes(platform)) continue;
    await queuePost(baseUrl, app.token, item, platform);
    state.active.queued.push(platform);
    await writeState(stateFile, state);
    console.log(`Queued ${slug} for ${platform}.`);
  }
  state.used[slug] = clock.date;
  state.lastDate = clock.date;
  state.active = null;
  await writeState(stateFile, state);
  console.log(`Daily content ${slug} queued on all four platforms.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runDaily({ check: process.argv.includes('--check') }).catch(error => {
    console.error(`Daily posting: ${error.message}`);
    process.exitCode = 1;
  });
}
