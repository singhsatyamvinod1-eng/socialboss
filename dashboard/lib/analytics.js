import { AppError, dateInZone } from './platforms.js';

const dayMs = 86_400_000;
const count = value => Number.isInteger(value) && value >= 0 ? value : null;
const time = value => typeof value === 'string' && value ? Date.parse(value) : NaN;
const tagsOf = entry => [...new Set((entry.hashtags || []).filter(tag => typeof tag === 'string')
  .map(tag => tag.replace(/^#/, '').normalize('NFC').toLowerCase()).filter(Boolean))];
function metrics(sample) {
  const replies = count(sample?.replyCount);
  const loaded = Array.isArray(sample?.replies) ? sample.replies.length : null;
  const likes = count(sample?.likes);
  // All measurements must describe this comment, never its parent post.
  // Instagram currently records like reactions only. Likes are part of reactions.
  const reactionCounts = sample?.reactionCounts && typeof sample.reactionCounts === 'object'
    && !Array.isArray(sample.reactionCounts) ? Object.fromEntries(Object.entries(sample.reactionCounts)
      .filter(([type, value]) => type && count(value) !== null)) : likes === null ? {} : { like: likes };
  const reactions = count(sample?.reactions) ?? (Object.keys(reactionCounts).length
    ? Object.values(reactionCounts).reduce((sum, value) => sum + value, 0) : null);
  const result = { likes, replies: replies ?? loaded,
    partial: replies === null && loaded !== null && sample.partial !== false,
    reactions, reactionCounts, clicks: count(sample?.clicks), impressions: count(sample?.impressions),
    reactingMembers: Array.isArray(sample?.reactingMembers) ? sample.reactingMembers.filter(member =>
      member && typeof member === 'object' && (member.id || member.username)) : null,
    membersPartial: sample?.reactingMembersPartial !== false };
  result.engagementRate = rate(result);
  return result;
}
function rate(row) {
  return !row.partial && row.impressions > 0 && ['reactions', 'replies', 'clicks'].every(key => row[key] !== null)
    ? Math.round((row.reactions + row.replies + row.clicks) / row.impressions * 10_000) / 100 : null;
}
function totals(rows) {
  const result = { comments: rows.length,
    repliesPartial: rows.filter(row => row.partial).length,
    unmeasured: rows.filter(row => row.likes === null && row.replies === null).length };
  for (const key of ['likes', 'replies', 'reactions', 'clicks', 'impressions']) {
    const measured = rows.filter(row => row[key] !== null);
    result[key] = measured.length ? measured.reduce((sum, row) => sum + row[key], 0) : rows.length ? null : 0;
    result[key + 'Measured'] = measured.length;
  }
  // A weighted rate is only valid when numerator and denominator cover the same comments.
  result.partial = result.repliesPartial > 0;
  result.engagementRate = rows.length && ['reactions', 'replies', 'clicks', 'impressions'].every(key => result[key + 'Measured'] === rows.length)
    ? rate(result) : null;
  return result;
}

// Pure calculations over locally recorded evidence. No social-platform requests.
export function buildAnalytics(history, { range = '30', now = Date.now() } = {}) {
  if (!['7', '30', '90', 'all'].includes(range)) throw new AppError('Choose 7, 30, 90 days or all time.');
  const timezone = history.timezone || 'Asia/Kolkata';
  const day = value => Number.isFinite(time(value)) ? dateInZone(time(value), timezone) : null;
  const today = dateInZone(now, timezone);
  const dateAt = offset => new Date(Date.parse(today + 'T00:00:00Z') + offset * dayMs).toISOString().slice(0, 10);
  const from = range === 'all' ? null : dateAt(1 - Number(range));
  const inPeriod = value => { const date = day(value); return date && date <= today && (!from || date >= from) && time(value) <= now; };
  const entries = (history.entries || []).filter(entry => inPeriod(entry.createdAt));
  const confirmed = entries.filter(entry => entry.status === 'confirmed' && !entry.deletedAt);
  const comments = confirmed.map(entry => ({ id: entry.id, text: entry.text || '', author: entry.parent?.author || '',
    createdAt: entry.createdAt, hashtags: tagsOf(entry), postUrl: entry.post?.postUrl || null,
    commentUrl: entry.reference?.commentUrl || null, checkedAt: entry.latest?.checkedAt || null,
    ...metrics(entry.latest) }));
  const summary = totals(comments);
  summary.unconfirmed = entries.filter(entry => ['pending', 'needs_attention'].includes(entry.status) && !entry.deletedAt).length;
  summary.deleted = entries.filter(entry => entry.deletedAt).length;
  summary.failedSubmissions = entries.filter(entry => entry.status === 'failed_before_submit').length;
  const reactionTypes = new Map(), members = new Map();
  for (const comment of comments) {
    for (const [type, value] of Object.entries(comment.reactionCounts)) reactionTypes.set(type, (reactionTypes.get(type) || 0) + value);
    for (const member of comment.reactingMembers || []) {
      const key = String(member.id || member.username).normalize('NFC').toLowerCase();
      if (!members.has(key)) members.set(key, { id: member.id || null, username: member.username || '', name: member.name || '', comments: new Set() });
      members.get(key).comments.add(comment.id);
    }
  }
  summary.membersMeasured = comments.filter(comment => comment.reactingMembers !== null).length;
  summary.membersPartial = comments.some(comment => comment.reactingMembers !== null && comment.membersPartial);
  summary.reactingMembers = summary.membersMeasured ? members.size : null;
  const hashtags = new Map();
  for (const comment of comments) for (const tag of comment.hashtags) {
    if (!hashtags.has(tag)) hashtags.set(tag, []);
    hashtags.get(tag).push(comment);
  }
  const hashtagRows = [...hashtags].map(([tag, rows]) => ({ tag, ...totals(rows) }));
  const interactions = row => row.reactions === null && row.replies === null ? -1 : (row.reactions || 0) + (row.replies || 0);
  hashtagRows.sort((a, b) => interactions(b) - interactions(a) || b.comments - a.comments || a.tag.localeCompare(b.tag));
  comments.sort((a, b) => interactions(b) - interactions(a) || b.createdAt.localeCompare(a.createdAt));

  const chartDays = range === 'all' ? 90 : Number(range);
  const chartFrom = dateAt(1 - chartDays);
  const daily = Array.from({ length: chartDays }, (_, index) => ({ date: dateAt(index + 1 - chartDays),
    comments: 0, likeChange: null, newReplies: null, likeComparisons: 0, replyComparisons: 0 }));
  const days = new Map(daily.map(row => [row.date, row]));
  for (const entry of confirmed) { const row = days.get(day(entry.createdAt)); if (row) row.comments++; }
  const activeIds = new Set(confirmed.map(entry => entry.id));
  const previous = new Map();
  const samples = (history.samples || []).filter(sample => activeIds.has(sample.commentId) && sample.status === 'found' && Number.isFinite(time(sample.checkedAt)) && time(sample.checkedAt) <= now)
    .sort((a, b) => time(a.checkedAt) - time(b.checkedAt) || String(a.id).localeCompare(String(b.id)));
  for (const sample of samples) {
    const seen = previous.get(sample.commentId) || { likes: null, replies: null };
    const row = days.get(day(sample.checkedAt));
    const likes = count(sample.likes);
    if (likes !== null) {
      if (seen.likes !== null && row) { row.likeChange = (row.likeChange || 0) + likes - seen.likes; row.likeComparisons++; }
      seen.likes = likes;
    }
    if (Array.isArray(sample.replies)) {
      const ids = new Set(sample.replies.map(reply => reply.platformCommentId || reply.id).filter(Boolean));
      if (seen.replies && row) {
        row.newReplies = (row.newReplies || 0) + [...ids].filter(id => !seen.replies.has(id)).length;
        row.replyComparisons++;
      }
      seen.replies = new Set([...(seen.replies || []), ...ids]);
    }
    previous.set(sample.commentId, seen);
  }
  return { schemaVersion: 1, generatedAt: new Date(now).toISOString(), range, timezone, from, to: today,
    chartFrom, summary, daily, hashtags: hashtagRows,
    reactionTypes: [...reactionTypes].map(([type, total]) => ({ type, total })),
    reactingMembers: [...members.values()].map(member => ({ ...member, comments: member.comments.size })),
    topComments: comments.slice(0, 20),
    quality: { lastCheck: history.check || null, samples: samples.length,
      failedLatestChecks: confirmed.filter(entry => entry.checkStatus && entry.checkStatus !== 'found').length,
      likeComparisons: daily.reduce((sum, row) => sum + row.likeComparisons, 0),
      replyComparisons: daily.reduce((sum, row) => sum + row.replyComparisons, 0) } };
}
