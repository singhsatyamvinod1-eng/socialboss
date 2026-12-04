import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createApplication } from '../server.js';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-lifecycle-'));
  const app = await createApplication(root, { schedulerEnabled: false, offlineByDefault: true,
    automation: { busy: null, accounts: async () => [] },
    assistantProviderStorage: { write: async () => { throw new Error('Fixture storage failure'); } } });
  t.after(async () => {
    await app.close();
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('socialboss-lifecycle-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  return { app, root };
}

test('drain finishes after a rejected prompt mutation or brand file write', async t => {
  const { app, root } = await fixture(t);
  await assert.rejects(app.assistant.deletePrompt('11111111-1111-4111-8111-111111111111'), { status: 404 });
  await assert.doesNotReject(app.drain());
  await fs.mkdir(path.join(root, '.assistant'), { recursive: true });
  await fs.mkdir(path.join(root, '.assistant', 'brand.json'));
  await assert.rejects(app.assistant.saveBrand({ name: 'Fixture', about: '', tone: '', rules: '' }));
  await assert.doesNotReject(app.drain());
});

test('drain still waits for an unfinished assistant write before settling its failure', async t => {
  const { app } = await fixture(t);
  let rejectWrite;
  app.assistant.tail = new Promise((_, reject) => { rejectWrite = reject; });
  let drained = false;
  const pending = app.drain().then(() => { drained = true; });
  await delay(15);
  assert.equal(drained, false);
  rejectWrite(new Error('Fixture write failed after drain started'));
  await pending;
  assert.equal(drained, true);
});

test('backup export is not blocked by earlier rejected assistant or provider settings actions', async t => {
  const { app } = await fixture(t);
  const url = await app.start(0);
  await assert.rejects(app.assistant.deletePrompt('11111111-1111-4111-8111-111111111111'), { status: 404 });
  await assert.rejects(app.assistantProvider.configure({ provider: 'local' }), { status: 500 });
  const response = await fetch(url + '/api/backup/export');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).format, 'socialboss-backup');
});

test('backup export waits for an unfinished assistant write before reading files', async t => {
  const { app } = await fixture(t);
  const url = await app.start(0);
  let finishWrite;
  app.assistant.tail = new Promise(resolve => { finishWrite = resolve; });
  let exported = false;
  const pending = fetch(url + '/api/backup/export').then(response => { exported = true; return response; });
  await delay(25);
  assert.equal(exported, false);
  finishWrite();
  const response = await pending;
  assert.equal(response.status, 200);
  await response.arrayBuffer();
});
