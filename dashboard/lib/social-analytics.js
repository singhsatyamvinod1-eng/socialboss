import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppError, dateInZone, platforms } from './platforms.js';
import { writeJson } from './store.js';

const keys = ['impressions', 'clicks', 'likes', 'comments', 'membersReached'];
const headers = ['platform', 'from', 'to', ...keys, 'source'];
const zone = 'Asia/Kolkata';
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const metric = (value, label) => {
  if (value === null || value === undefined || value === '') return null;
  const number = typeof value === 'number' ? value : /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(number) || number < 0) throw new AppError(`${label} must be a non-negative whole number or blank.`);
  return number;
};

// CSV records represent one account's aggregate for the entire specified period.
// Native export formats differ; the downloadable template is our normalized format.
function parseCsv(csv) {
  if (typeof csv !== 'string' || csv.length > 1_000_000) throw new AppError('Choose a CSV under 1 MB.');
  const rows = [], row = []; let field = '', quoted = false, closed = false;
  for (let i = 0; i < csv.length; i++) {
    const character = csv[i];
    if (quoted) {
      if (character === '"') {
        if (csv[i + 1] === '"') { field += '"'; i++; } else { quoted = false; closed = true; }
      } else field += character;
    } else if (character === '"' && !field && !closed) quoted = true;
    else if (character === ',' || character === '\n' || character === '\r') {
      row.push(field.trim()); field = ''; closed = false;
      if (character !== ',') {
        if (row.some(Boolean)) rows.push([...row]); row.length = 0;
        if (character === '\r' && csv[i + 1] === '\n') i++;
      }
    } else {
      if (character === '"' || (closed && character.trim())) throw new AppError('Invalid CSV quoting. Use the downloaded template.');
      if (!closed) field += character;
    }
  }
  if (quoted) throw new AppError('A CSV quoted value is unfinished.');
  row.push(field.trim()); if (row.some(Boolean)) rows.push(row);
  const columnNames = (rows.shift() || []).map(value => value.replace(/^\uFEFF/, '').replace(/[ _-]/g, '').toLowerCase());
  const normalized = headers.map(value => value.toLowerCase());
  if (columnNames.length !== new Set(columnNames).size || normalized.some(name => !columnNames.includes(name))) {
    throw new AppError('Use the CSV template columns: ' + headers.join(', ') + '.');
  }
  return rows.map(values => {
    if (values.length !== columnNames.length) throw new AppError('Every CSV row must match its column headings.');
    return Object.fromEntries(headers.map((key, index) => [key, values[columnNames.indexOf(normalized[index])]]));
  });
}

function period({ range = '30', platform = 'all', from = '', to = '', now = Date.now() } = {}) {
  if (!['7', '30', '90', 'custom', 'all', 'recent'].includes(range)) throw new AppError('Choose 7, 30, 90 days, a custom range, all time or recent updates.');
  if (platform !== 'all' && !platforms.some(item => item.id === platform)) throw new AppError('Choose a supported social platform.');
  const today = dateInZone(now, zone);
  to = range === 'recent' ? today : to || today;
  if (!validDate(to) || to > today) throw new AppError('Choose a valid report end date up to today.');
  if (range === 'custom' && (!validDate(from) || from > to)) throw new AppError('Choose a valid start date on or before the end date.');
  from = ['all', 'recent'].includes(range) ? null : range === 'custom' ? from : new Date(Date.parse(to) - (Number(range) - 1) * 86_400_000).toISOString().slice(0, 10);
  return { range, platform, from, to, timezone: zone };
}

export function buildSocialAnalytics(records, options = {}) {
  const selection = period(options), latest = new Map();
  // Do not add overlapping periods or per-post reach: that would count viewers twice.
  for (const record of records) if (selection.range !== 'recent' && record.from === selection.from && record.to === selection.to) latest.set(record.platform, record);
  const channels = platforms.filter(item => selection.platform === 'all' || item.id === selection.platform).map(item => {
    const record = latest.get(item.id);
    const counts = Object.fromEntries(keys.map(key => [key, record?.[key] ?? null]));
    return { id: item.id, name: item.name, ...counts, source: record?.source || null, measuredAt: record?.recordedAt || null };
  });
  const summary = {}, coverage = {};
  for (const key of keys) {
    const measured = channels.filter(channel => channel[key] !== null);
    coverage[key] = { measured: measured.length, total: channels.length };
    summary[key] = measured.length ? measured.reduce((sum, channel) => sum + channel[key], 0) : null;
  }
  // Consistent Socialboss rate, distinct from platform-specific engagement formulas.
  summary.engagementRate = ['impressions', 'likes', 'comments', 'clicks'].every(key => coverage[key].measured === channels.length)
    && summary.impressions > 0 ? Math.round((summary.likes + summary.comments + summary.clicks) / summary.impressions * 10_000) / 100 : null;
  const recentUpdates = records.map((record, index) => ({ record, index }))
    .filter(({ record }) => platforms.some(item => item.id === record.platform)
      && (selection.platform === 'all' || record.platform === selection.platform)
      && Number.isFinite(Date.parse(record.recordedAt)) && Date.parse(record.recordedAt) <= (options.now ?? Date.now()))
    .sort((a, b) => Date.parse(b.record.recordedAt) - Date.parse(a.record.recordedAt) || b.index - a.index)
    .slice(0, 10).map(({ record }) => ({ id: record.id, platform: record.platform,
      name: platforms.find(item => item.id === record.platform).name,
      from: record.from, to: record.to, source: record.source, recordedAt: record.recordedAt,
      ...Object.fromEntries(keys.map(key => [key, record[key] ?? null])) }));
  return { schemaVersion: 2, scope: selection.range === 'recent' ? 'social-updates' : 'social-accounts', generatedAt: new Date(options.now ?? Date.now()).toISOString(),
    ...selection, summary, coverage, channels, recentUpdates };
}

export class SocialAnalytics {
  constructor(root, { now = () => Date.now() } = {}) {
    this.file = path.join(root, 'analytics', 'social-metrics.json'); this.now = now;
    this.records = []; this.tail = Promise.resolve();
  }
  async initialize() {
    try { this.records = JSON.parse(await fs.readFile(this.file, 'utf8')).records; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!Array.isArray(this.records)) throw new Error('Social analytics storage is invalid.');
  }
  state() { return { revision: this.records.length }; }
  report(options = {}) { return buildSocialAnalytics(this.records, { ...options, now: this.now() }); }
  template(options = {}) {
    const selected = period({ ...options, now: this.now() });
    if (selected.range === 'recent') throw new AppError('Choose a dated reporting period to download an import template.');
    return headers.join(',') + '\r\n' + platforms.filter(item => selected.platform === 'all' || item.id === selected.platform)
      .map(item => [item.id, selected.from || '', selected.to, '', '', '', '', '', ''].join(',')).join('\r\n') + '\r\n';
  }
  async import(body) {
    const incoming = body.csv !== undefined ? parseCsv(body.csv) : body.records;
    if (!Array.isArray(incoming) || !incoming.length || incoming.length > 500) throw new AppError('Import 1 to 500 analytics records.');
    const today = dateInZone(this.now(), zone), seen = new Set();
    const records = incoming.map(row => {
      if (!row || typeof row !== 'object') throw new AppError('Each analytics record must be an object.');
      const platform = String(row.platform || '').trim().toLowerCase().replace(/^twitter$/, 'x');
      const from = row.from || null, to = row.to;
      if (!platforms.some(item => item.id === platform)) throw new AppError('Use linkedin, instagram, facebook or x as the platform.');
      if ((from !== null && !validDate(from)) || !validDate(to) || (from && from > to) || to > today) throw new AppError('Each row needs a valid reporting period ending no later than today. Blank from means all time.');
      const identity = JSON.stringify([platform, from, to]);
      if (seen.has(identity)) throw new AppError('Include only one aggregate per platform and reporting period in each import.');
      seen.add(identity);
      const counts = Object.fromEntries(keys.map(key => [key, metric(row[key], key)]));
      if (Object.values(counts).every(value => value === null)) throw new AppError('Each row needs at least one measured value. Remove unfilled rows from the template.');
      const source = String(row.source || '').trim();
      if (!source || source.length > 200) throw new AppError('Add the measurement source in each row (up to 200 characters).');
      return { id: randomUUID(), platform, from, to, ...counts, source, recordedAt: new Date(this.now()).toISOString() };
    });
    const work = this.tail.then(async () => {
      const combined = [...this.records, ...records];
      await writeJson(this.file, { schemaVersion: 1, records: combined });
      this.records = combined;
      return { imported: records.length, revision: combined.length };
    });
    this.tail = work.catch(() => {}); return work;
  }
}
