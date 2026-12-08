// Run on the Socialboss host after deployment. Tokens stay in memory, never output.
import { pathToFileURL } from 'node:url';

export async function enableFollowups({ fetcher = fetch, now = Date.now,
  pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)), waitMs = 60_000 } = {}) {
  const base = 'http://127.0.0.1:4310';
  const deadline = now() + waitMs;
  let state;
  do {
    try {
      const response = await fetcher(`${base}/api/state`, { signal: AbortSignal.timeout(5000) });
      if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
        const data = await response.json();
        if (data.features?.followupReplies && typeof data.token === 'string') { state = data; break; }
      }
    } catch { /* A supervised backend may be draining or starting. */ }
    if (now() >= deadline) break;
    await pause(1000);
  } while (now() <= deadline);
  if (!state) throw new Error('Updated backend is not ready. Wait for the current task to finish, then run this command again.');
  if (state.offline) throw new Error('Socialboss is offline. Turn online mode on before enabling follow-ups.');
  if (state.feedSettings?.ownHandle?.replace(/^@/, '').toLowerCase() !== 'idsspl_official') throw new Error('Check the configured Instagram account before enabling follow-ups.');
  if (!state.accounts?.some(account => account.id === 'instagram' && account.session === 'saved')) throw new Error('Reconnect Instagram in Accounts first.');
  if (state.followups?.paused) throw new Error('A previous follow-up needs checking. Review Instagram and use Resume after checking.');
  const response = await fetcher(`${base}/api/comment-history/followups/settings`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Socialboss-Token': state.token },
    body: JSON.stringify({ enabled: true }), signal: AbortSignal.timeout(5000),
  });
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error('Could not save follow-up settings. Use Comment history to enable them.');
  const result = await response.json();
  if (result.enabled !== true || result.paused) throw new Error('Follow-ups were not enabled. Check Comment history.');
  return 'FOLLOWUPS_ENABLED: checking new responses every 20 minutes. Actual delivery is verified separately.';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  enableFollowups().then(message => console.log(message)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
