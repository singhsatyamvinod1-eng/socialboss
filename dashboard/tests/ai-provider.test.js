import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AssistantProvider, geminiModel, geminiFallbackModel, geminiSchema } from '../lib/ai-provider.js';
import { createApplication } from '../server.js';

const key = 'test-key-private-1234567890';
const replacement = 'replacement-key-private-0987654321';
const body = () => ({ model: 'gemma3:4b', stream: false,
  messages: [{ role: 'system', content: 'Return a reviewed plan only.' }, { role: 'user', content: 'Draft a caption.' }],
  options: { num_predict: 500, temperature: 0.35, num_ctx: 4096 },
  format: { oneOf: [{ type: 'object', properties: { type: { const: 'answer' }, message: { type: 'string' } }, required: ['type', 'message'], additionalProperties: false }] } });
const modelText = JSON.stringify({ type: 'answer', message: 'A useful draft.' });
const success = (text = modelText) => new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] }), { status: 200 });

async function fixture(t, overrides = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-provider-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^socialboss-provider-/);
    await fs.rm(root, { recursive: true, force: true });
  });
  let stored = null, offline = false, now = 1_800_000_000_000;
  const calls = [], localCalls = [];
  const storage = { read: async () => structuredClone(stored), write: async (file, config) => {
    await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, '{"encryptedFixture":true}'); stored = structuredClone(config);
  } };
  const local = { model: 'gemma3:4b', request: async (...args) => { localCalls.push(args); return { message: { content: modelText } }; } };
  const dependencies = { local, protectedStorage: storage, fetcher: async (...args) => { calls.push(args); return success(); }, isOffline: () => offline, now: () => now, ...overrides };
  const provider = new AssistantProvider(root, dependencies); await provider.initialize();
  return { root, provider, dependencies, storage, local, calls, localCalls, setOffline: value => { offline = value; }, advance: ms => { now += ms; },
    stored: () => stored };
}
const enable = (provider, type = 'auto') => provider.configure({ provider: type, apiKey: key, cloudConsent: true });

test('automatic is local by default, forwards local requests and never sends workspace data without consent', async t => {
  const { provider, calls, localCalls } = await fixture(t);
  assert.equal(provider.state().provider, 'auto'); assert.equal(provider.state().effectiveProvider, 'local');
  assert.equal(provider.state().configured, false);
  assert.equal((await provider.request('/api/chat', body())).message.content, modelText);
  assert.equal(calls.length, 0); assert.equal(localCalls.length, 1);
  assert.equal(provider.lastUsed.provider, 'local');
  await provider.configure({ provider: 'auto', cloudConsent: false });
  await assert.rejects(enable(provider, 'gemini').then(() => provider.configure({ provider: 'gemini', cloudConsent: false })), /Confirm sending/);
});

test('key and provider selection are protected atomically, restart safely and never appear in public state', async t => {
  const { provider, root, dependencies, stored } = await fixture(t);
  const state = await enable(provider);
  assert.equal(state.effectiveProvider, 'gemini'); assert.equal(state.model, geminiModel);
  assert.equal(stored().apiKey, key);
  assert.doesNotMatch(JSON.stringify(state), new RegExp(key));
  assert.doesNotMatch(await fs.readFile(provider.file, 'utf8'), new RegExp(key));
  const restored = new AssistantProvider(root, dependencies); await restored.initialize();
  assert.deepEqual(restored.state(), provider.state());
  await restored.configure({ provider: 'auto', cloudConsent: false });
  assert.equal(restored.state().configured, true); assert.equal(restored.state().effectiveProvider, 'local');
  const cleared = await restored.removeKey();
  assert.equal(cleared.provider, 'auto'); assert.equal(cleared.configured, false); assert.equal(cleared.cloudConsent, false);
  await assert.rejects(fs.stat(restored.file), { code: 'ENOENT' });
});

test('provider input rejects unsafe keys, unknown fields, cloud without consent and unsupported choices', async t => {
  const { provider, calls } = await fixture(t);
  for (const value of [{ provider: 'other' }, { provider: 'gemini', apiKey: key }, { provider: 'auto', apiKey: key, cloudConsent: false },
    { provider: 'local', apiKey: key }, { provider: 'auto', apiKey: 'short', cloudConsent: true }, { provider: 'auto', apiKey: 'x'.repeat(301), cloudConsent: true },
    { provider: 'auto', apiKey: key + '\n', cloudConsent: true }, { provider: 'auto', endpoint: 'https://evil.example' }, { provider: 'auto', cloudConsent: 'yes' }]) {
    await assert.rejects(async () => provider.configure(value), { status: 400 });
  }
  await assert.rejects(provider.configure({ provider: 'gemini', cloudConsent: true }), /Add your Gemini/);
  assert.equal(calls.length, 0);
});

test('unreadable protected settings are reported without plaintext or silently selecting cloud', async t => {
  const { root, dependencies } = await fixture(t);
  const file = path.join(root, '.assistant', 'provider.key'); await fs.mkdir(path.dirname(file)); await fs.writeFile(file, 'broken');
  const provider = new AssistantProvider(root, { ...dependencies, protectedStorage: { ...dependencies.protectedStorage, read: async () => { throw new Error(key); } } });
  await provider.initialize();
  assert.equal(provider.state().effectiveProvider, 'local'); assert.match(provider.state().warning, /could not be opened/);
  assert.doesNotMatch(JSON.stringify(provider.state()), new RegExp(key));
  await provider.request('/api/chat', body());
  assert.equal(provider.lastUsed.provider, 'local');
  await provider.removeKey(); assert.equal(provider.state().warning, undefined);
});

test('Gemini uses only its fixed endpoint, safe schema and text without tools or thoughts', async t => {
  const { provider, calls, localCalls } = await fixture(t);
  await enable(provider);
  const input = body(), original = structuredClone(input.format);
  const result = await provider.request('/api/chat', input);
  assert.equal(result.message.content, modelText); assert.equal(localCalls.length, 0);
  const [url, options] = calls[0];
  assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  assert.equal(options.headers['x-goog-api-key'], key); assert.equal(options.redirect, 'error'); assert.equal(options.credentials, 'omit');
  const payload = JSON.parse(options.body);
  assert.equal(payload.contents[0].role, 'user'); assert.equal(payload.systemInstruction.parts[0].text, input.messages[0].content);
  assert.equal(payload.tools, undefined); assert.equal(payload.generationConfig.responseMimeType, 'application/json');
  assert.equal(payload.generationConfig.thinkingConfig.thinkingLevel, 'LOW');
  assert.deepEqual(payload.generationConfig.responseJsonSchema.anyOf[0].properties.type, { enum: ['answer'], type: 'string' });
  assert.deepEqual(input.format, original); assert.equal(provider.lastUsed.provider, 'gemini');
  assert.doesNotMatch(options.body, new RegExp(key));
});

test('invalid routes, function tools, images and remote schema references never reach Google', async t => {
  const { provider, calls } = await fixture(t); await enable(provider);
  await assert.rejects(provider.request('/api/other', body()), { status: 400 });
  for (const input of [{ ...body(), tools: [{ name: 'run' }] }, { ...body(), messages: [{ role: 'user', content: 'hi', images: ['data'] }] },
    { ...body(), format: { $ref: 'https://evil.example/schema' } }, { ...body(), messages: [{ role: 'tool', content: 'run' }] }]) {
    await assert.rejects(provider.request('/api/chat', input), { status: 400 });
  }
  assert.equal(calls.length, 0);
  assert.throws(() => geminiSchema({ oneOf: [] }), { status: 400 });
});

test('offline automatic mode uses local and manual Gemini fails before any external request', async t => {
  const { provider, setOffline, calls, localCalls } = await fixture(t); await enable(provider); setOffline(true);
  assert.equal(provider.state().effectiveProvider, 'local');
  await provider.request('/api/chat', body()); assert.equal(localCalls.length, 1); assert.equal(calls.length, 0);
  await provider.configure({ provider: 'gemini', cloudConsent: true });
  await assert.rejects(provider.request('/api/chat', body()), { status: 503 }); assert.equal(calls.length, 0);
});

test('auto quota failure falls back once with the correct local model and cooldown, without exposing upstream errors', async t => {
  const { provider, calls, localCalls, advance } = await fixture(t); await enable(provider);
  provider.fetcher = async (...args) => { calls.push(args); return new Response(JSON.stringify({ error: key }), { status: 429 }); };
  await provider.request('/api/chat', { ...body(), model: geminiModel });
  assert.equal(calls.length, 2); assert.equal(localCalls[0][1].model, 'gemma3:4b');
  assert.equal(provider.lastUsed.provider, 'local'); assert.match(provider.lastUsed.reason, /limit/);
  assert.equal(provider.state().effectiveProvider, 'local'); assert.doesNotMatch(JSON.stringify(provider.state()), new RegExp(key));
  await provider.request('/api/chat', body()); assert.equal(calls.length, 2);
  advance(5 * 60_000 + 1); assert.equal(provider.state().effectiveProvider, 'gemini');
  provider.fetcher = async () => success();
  await provider.request('/api/chat', body()); assert.equal(provider.lastUsed.provider, 'gemini');
});

test('automatic routing uses the free-tier Flash-Lite alternative during primary overload and reports its actual model', async t => {
  const { provider, calls, localCalls, advance } = await fixture(t);
  await enable(provider);
  provider.fetcher = async (url, options) => { calls.push([url, options]); return url.includes(geminiModel + ':') ? new Response('Busy', { status: 503 }) : success(); };
  await provider.request('/api/chat', body());
  assert.equal(calls.length, 2); assert.match(calls[1][0], /gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(localCalls.length, 0); assert.equal(provider.lastUsed.model, geminiFallbackModel);
  assert.equal(provider.state().effectiveProvider, 'gemini'); assert.equal(provider.state().model, geminiFallbackModel);
  await provider.request('/api/chat', body());
  assert.equal(calls.length, 3); assert.match(calls[2][0], /gemini-3\.5-flash-lite:generateContent$/);
  advance(5 * 60_000 + 1); assert.equal(provider.state().model, geminiModel);
});

test('auto can recover locally from network, access and service errors while manual Gemini reports sanitized errors', async t => {
  for (const status of [401, 403, 404, 500, 503]) {
    const { provider, localCalls } = await fixture(t, { fetcher: async () => new Response(key, { status }) });
    await enable(provider); await provider.request('/api/chat', body()); assert.equal(localCalls.length, 1);
    await provider.configure({ provider: 'gemini', cloudConsent: true });
    await assert.rejects(provider.request('/api/chat', body()), error => error.status >= 400 && !error.message.includes(key));
    assert.equal(localCalls.length, 1); assert.equal(provider.lastUsed, null);
  }
  const { provider, localCalls } = await fixture(t, { fetcher: async () => { throw new Error(key); } });
  await enable(provider); await provider.request('/api/chat', body()); assert.equal(localCalls.length, 1);
});

test('cloud timeout aborts the network request and auto preserves the remaining local deadline', async t => {
  let signal;
  const { provider, localCalls } = await fixture(t, { cloudTimeoutMs: 10, fetcher: async (_, options) => { signal = options.signal; return new Promise(() => {}); } });
  await enable(provider); await provider.request('/api/chat', body(), 1000);
  assert.equal(signal.aborted, true); assert.equal(provider.lastUsed.provider, 'local');
  assert.ok(localCalls[0][2] > 0 && localCalls[0][2] < 1000);
  await provider.configure({ provider: 'gemini', cloudConsent: true });
  await assert.rejects(provider.request('/api/chat', body(), 1000), { status: 504 });
  assert.equal(provider.busy, false);
});

test('safety blocks and malformed output never trigger another provider to bypass the failure', async t => {
  const malformed = [new Response('{broken'), new Response(JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } })),
    new Response(JSON.stringify({ candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] })),
    new Response(JSON.stringify({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{}' }] } }] })),
    success('not JSON'), new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ functionCall: { name: 'run' } }] } }] })),
    new Response('x', { headers: { 'content-length': '2000000' } })];
  const { provider, localCalls } = await fixture(t); await enable(provider);
  for (const response of malformed) {
    provider.fetcher = async () => response;
    await assert.rejects(provider.request('/api/chat', body()), error => [422, 502].includes(error.status));
    assert.equal(provider.lastUsed, null);
  }
  assert.equal(localCalls.length, 0);
});

test('key replacement and deletion cancel in-flight cloud work and cannot trigger an automatic resend', async t => {
  let started, signal;
  const waiting = new Promise(resolve => { started = resolve; });
  const { provider, localCalls } = await fixture(t, { fetcher: async (_, options) => { signal = options.signal; started(); return new Promise(() => {}); } });
  await enable(provider);
  const request = provider.request('/api/chat', body());
  const rejected = assert.rejects(request, { status: 409 });
  await waiting; await provider.configure({ provider: 'auto', apiKey: replacement, cloudConsent: true });
  await rejected; assert.equal(signal.aborted, true); assert.equal(localCalls.length, 0);
  const next = provider.request('/api/chat', body()); const nextRejected = assert.rejects(next, { status: 409 });
  await provider.removeKey(); await nextRejected;
  assert.equal(provider.state().configured, false); assert.equal(provider.lastUsed, null);
});

test('removing cloud consent cancels pending Google work, retains the private key and makes future requests local', async t => {
  let signal;
  const { provider, localCalls, calls } = await fixture(t, { fetcher: async (_, options) => { signal = options.signal; return new Promise(() => {}); } });
  await enable(provider);
  const pending = provider.request('/api/chat', body());
  const rejected = assert.rejects(pending, { status: 409 });
  await provider.configure({ provider: 'auto', cloudConsent: false }); await rejected;
  assert.equal(signal.aborted, true); assert.equal(provider.state().configured, true);
  assert.equal(provider.state().effectiveProvider, 'local'); assert.equal(localCalls.length, 0);
  await provider.request('/api/chat', body()); assert.equal(localCalls.length, 1); assert.equal(calls.length, 0);
});

test('provider changes serialize writes, block requests during saves, and preserve prior state after failed writes', async t => {
  const { provider, storage, stored } = await fixture(t); await enable(provider);
  let release;
  const originalWrite = storage.write;
  storage.write = async (...args) => { await new Promise(resolve => { release = resolve; }); return originalWrite(...args); };
  const saving = provider.configure({ provider: 'local' });
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(provider.request('/api/chat', body()), { status: 409 });
  release(); await saving; assert.equal(stored().provider, 'local');
  storage.write = async () => { throw new Error(key); };
  await assert.rejects(provider.configure({ provider: 'auto', apiKey: replacement, cloudConsent: true }), error => error.status === 500 && !error.message.includes(key));
  assert.equal(provider.state().provider, 'local');
  storage.write = originalWrite;
  await Promise.all([provider.configure({ provider: 'auto', apiKey: replacement, cloudConsent: true }), provider.configure({ provider: 'local' })]);
  assert.equal(stored().provider, 'local'); assert.equal(stored().apiKey, replacement);
});

test('connection test sends only a fixed minimal prompt and reports the provider actually used', async t => {
  const { provider, calls } = await fixture(t); await enable(provider);
  provider.fetcher = async (...args) => { calls.push(args); return success('{"reply":"OK"}'); };
  const result = await provider.test(); assert.equal(result.ok, true); assert.equal(result.provider, 'gemini');
  const payload = JSON.parse(calls[0][1].body);
  assert.equal(payload.systemInstruction, undefined); assert.equal(payload.contents.length, 1);
  assert.equal(payload.contents[0].parts[0].text, 'Connection test. Return JSON with reply equal to OK.');
  assert.doesNotMatch(JSON.stringify(result), new RegExp(key));
});

test('HTTP provider routes preserve auth, isolate feed replies, block offline cloud and exclude keys from backups', async t => {
  const { root, storage, local } = await fixture(t);
  let clouds = 0;
  const app = await createApplication(root, { model: local, automation: { busy: null, accounts: async () => [] }, schedulerEnabled: false,
    assistantProviderStorage: storage, assistantProviderFetch: async () => { clouds++; return success('{"reply":"OK"}'); } });
  const url = await app.start(0); t.after(() => app.close());
  const state = await (await fetch(url + '/api/state')).json(); const headers = { 'Content-Type': 'application/json', 'X-Socialboss-Token': state.token };
  const call = (route, data, options = {}) => fetch(url + route, { method: 'POST', headers, body: JSON.stringify(data), ...options });
  assert.equal(app.feedReplies.model, local);
  const initial = await (await fetch(url + '/api/assistant/provider')).json(); assert.equal(initial.provider, 'auto');
  assert.equal((await call('/api/assistant/provider', { provider: 'auto' }, { method: 'PUT', headers: { 'Content-Type': 'application/json' } })).status, 403);
  assert.equal((await call('/api/assistant/provider', { provider: 'auto' }, { method: 'PUT', headers: { ...headers, Origin: 'https://evil.example' } })).status, 403);
  const configured = await call('/api/assistant/provider', { provider: 'gemini', apiKey: key, cloudConsent: true }, { method: 'PUT' });
  assert.equal(configured.status, 200); assert.doesNotMatch(await configured.text(), new RegExp(key));
  assert.equal((await call('/api/assistant/provider/test', {})).status, 503); assert.equal(clouds, 0);
  assert.equal((await call('/api/network-mode', { offline: false })).status, 200);
  assert.equal((await call('/api/assistant/provider/test', { message: 'PRIVATE_WORKSPACE' })).status, 400);
  const tested = await call('/api/assistant/provider/test', {}); assert.equal(tested.status, 200); assert.equal((await tested.json()).provider, 'gemini');
  await call('/api/network-mode', { offline: true });
  const archive = await (await fetch(url + '/api/backup/export')).text(); assert.doesNotMatch(archive, /provider\.key|test-key-private/);
  assert.equal((await fetch(url + '/api/assistant/provider/key', { method: 'DELETE' })).status, 403);
  assert.equal((await fetch(url + '/api/assistant/provider/key', { method: 'DELETE', headers })).status, 200);
  assert.equal(app.assistantProvider.state().effectiveProvider, 'local');
});
