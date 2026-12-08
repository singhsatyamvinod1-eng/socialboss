import test from 'node:test';
import assert from 'node:assert/strict';
import { enableFollowups } from '../../scripts/enable-followups.mjs';

const state = () => ({ token: 'fixture-only', offline: false, features: { followupReplies: true },
  feedSettings: { ownHandle: 'idsspl_official' }, accounts: [{ id: 'instagram', session: 'saved' }], followups: { paused: false } });
const json = data => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
test('host activation uses only loopback, keeps the token out of its status and verifies the saved setting', async () => {
  const calls = [];
  const message = await enableFollowups({ fetcher: async (url, options) => {
    calls.push({ url, options });
    return json(options.method === 'POST' ? { enabled: true, paused: false } : state());
  } });
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.url.startsWith('http://127.0.0.1:4310/')));
  assert.deepEqual(JSON.parse(calls[1].options.body), { enabled: true });
  assert.equal(calls[1].options.headers['X-Socialboss-Token'], 'fixture-only');
  assert.ok(message.startsWith('FOLLOWUPS_ENABLED:'));
  assert.equal(message.includes('fixture-only'), false);
});
test('activation refuses offline, wrong account, missing session and an unresolved earlier submission', async () => {
  for (const patch of [{ offline: true }, { feedSettings: { ownHandle: 'wrong' } }, { accounts: [] }, { followups: { paused: true } }]) {
    let writes = 0;
    await assert.rejects(enableFollowups({ fetcher: async (_, options) => {
      if (options.method === 'POST') writes++;
      return json({ ...state(), ...patch });
    } }));
    assert.equal(writes, 0);
  }
});
