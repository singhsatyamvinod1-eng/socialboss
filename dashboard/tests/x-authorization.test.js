import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { XAuthorization, xCallback } from '../lib/x-authorization.js';

test('X approval is browser-bound, single-use, verified, persisted and renewable', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-x-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let handle = 'other', clock = Date.now(), challenge;
  const opts = { now: () => clock, fetcher: async (url, options) => {
    if (url.endsWith('/users/me')) return Response.json({ data: { id: '123', username: handle } });
    assert.equal(url, 'https://api.x.com/2/oauth2/token');
    if (options.body.get('grant_type') === 'authorization_code') {
      assert.equal(options.body.get('redirect_uri'), xCallback);
      assert.equal(createHash('sha256').update(options.body.get('code_verifier')).digest('base64url'), challenge);
    } else assert.equal(options.body.get('grant_type'), 'refresh_token');
    return Response.json({ access_token: randomUUID(), refresh_token: randomUUID(), expires_in: 300 });
  } };
  let auth = new XAuthorization(dir, opts);
  async function begin(credentials) {
    const { url, cookie } = await auth.begin(credentials);
    const query = new URL(url).searchParams;
    challenge = query.get('code_challenge');
    assert.equal(query.get('code_challenge_method'), 'S256');
    return { params: new URLSearchParams({ state: query.get('state'), code: randomUUID() }), cookie };
  }
  const wrong = await begin({ clientId: randomUUID(), clientSecret: randomUUID() });
  await assert.rejects(auth.finish(wrong.params, randomUUID()), /expired/);
  await assert.rejects(auth.finish(wrong.params, wrong.cookie), /Choose @Idsspl_pvt/);
  assert.equal(auth.status().connected, false);
  handle = 'Idsspl_pvt';
  const right = await begin();
  await auth.finish(right.params, right.cookie);
  await assert.rejects(auth.finish(right.params, right.cookie), /expired/);
  auth = new XAuthorization(dir, opts);
  await auth.initialize();
  assert.equal(auth.status().username, handle);
  assert.equal(auth.status().connected, true);
  clock += 301000;
  assert.equal(auth.status().connected, false);
  await auth.verify();
  assert.equal(auth.status().connected, true);
  await auth.disconnect();
  assert.equal(auth.status().connected, false);
});
