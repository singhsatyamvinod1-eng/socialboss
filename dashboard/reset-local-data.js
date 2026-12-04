import fs from 'node:fs/promises';
import path from 'node:path';

// A one-time local account transition. This runs only after the dashboard drains
// and closes, so in-memory post/comment indexes cannot recreate removed records.
export async function resetLocalData(root) {
  const marker = path.join(root, '.socialboss-reset-local-data.json');
  let plan;
  try { plan = JSON.parse(await fs.readFile(marker, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  if (plan.version !== 1 || plan.scope !== 'posts-analytics-and-old-comments' ||
      !Array.isArray(plan.keepCommentIds) ||
      plan.keepCommentIds.some(id => !/^[a-f0-9]{64}$/.test(id))) {
    throw new Error('Invalid Socialboss local reset plan.');
  }
  const keep = new Set(plan.keepCommentIds);
  const confined = (...parts) => {
    const target = path.resolve(root, ...parts);
    if (!target.startsWith(path.resolve(root) + path.sep)) throw new Error('Reset target escaped Socialboss.');
    return target;
  };
  for (const id of keep) {
    const entry = JSON.parse(await fs.readFile(confined('comment-history', 'entries', `${id}.json`), 'utf8'));
    if (entry.id !== id || entry.reference?.author !== 'idsspl_official' || entry.status !== 'confirmed') {
      throw new Error('A retained comment is not confirmed as @idsspl_official.');
    }
  }
  const removeChildren = async (folder, shouldRemove) => {
    let entries = [];
    try { entries = await fs.readdir(confined(...folder), { withFileTypes: true }); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    for (const item of entries) if (shouldRemove(item)) {
      await fs.rm(confined(...folder, item.name), { recursive: item.isDirectory(), force: true });
    }
  };
  await removeChildren(['posts'], item => item.isDirectory() && (/^\d{4}-\d{2}-\d{2}$/.test(item.name) || item.name === 'welcome'));
  await removeChildren(['analytics'], item => item.isFile() && ['post-metrics.json', 'social-metrics.json', 'collection-history.jsonl'].includes(item.name));
  await removeChildren(['comment-history', 'entries'], item => item.isFile() && /^[a-f0-9]{64}\.json$/.test(item.name) && !keep.has(item.name.slice(0, -5)));
  for (const folder of ['samples', 'events']) {
    await removeChildren(['comment-history', folder], item => item.isDirectory() && /^[a-f0-9]{64}$/.test(item.name) && !keep.has(item.name));
  }
  await removeChildren(['feed-replies', 'receipts'], item => item.isFile() && /^[a-f0-9]{64}\.json$/.test(item.name) && !keep.has(item.name.slice(0, -5)));
  await removeChildren(['feed-replies', 'reviews'], item => item.isFile() && item.name.endsWith('.json'));
  await fs.writeFile(confined('comment-history', 'state.json'), JSON.stringify({ timezone: 'Asia/Kolkata', autoAfterHour: 6, lastAutoDate: null, check: null }));
  await fs.unlink(marker);
  return true;
}
