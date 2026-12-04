import fs from 'node:fs/promises';
import path from 'node:path';
import { AppError } from './platforms.js';
import { ProtectedStorage } from './protected-storage.js';

export const geminiModel = 'gemini-3.8-flash';
export const geminiFallbackModel = 'gemini-3.5-flash-lite';
const cloudModels = [geminiModel, geminiFallbackModel];
const object = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const keys = (value, allowed) => object(value) && Object.keys(value).every(key => allowed.includes(key));
const validKey = value => typeof value === 'string' && /^[\x21-\x7E]{16,300}$/.test(value);
const empty = () => ({ schemaVersion: 1, provider: 'auto', cloudConsent: false, apiKey: null });
const retryable = error => { error.allowLocalFallback = true; return error; };

// Gemini documents anyOf and enum in responseJsonSchema. These transformations preserve
// the assistant's disjoint type/delivery branches; the assistant still validates the result.
export function geminiSchema(schema, depth = 0) {
  if (!object(schema) || depth > 14) throw new AppError('The assistant output format is invalid.');
  const allowed = ['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const', 'oneOf', 'anyOf', 'minItems', 'maxItems', 'minLength', 'maxLength', 'uniqueItems', 'description'];
  if (Object.keys(schema).some(key => !allowed.includes(key))) throw new AppError('The assistant output format is unsupported.');
  const result = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'uniqueItems') continue; // Validated by SocialAssistant.
    if (key === 'const') { result.enum = [value]; result.type ||= typeof value; }
    else if (key === 'oneOf' || key === 'anyOf') {
      if (!Array.isArray(value) || !value.length || value.length > 10) throw new AppError('The assistant output format is invalid.');
      result.anyOf = value.map(item => geminiSchema(item, depth + 1));
      if (result.anyOf.every(item => item.type === 'object')) result.type ||= 'object';
    } else if (key === 'properties') {
      if (!object(value)) throw new AppError('The assistant output format is invalid.');
      result.properties = Object.fromEntries(Object.entries(value).map(([name, item]) => [name, geminiSchema(item, depth + 1)]));
    } else if (key === 'items') result.items = geminiSchema(value, depth + 1);
    else result[key] = value;
  }
  return result;
}

function geminiBody(body) {
  if (!keys(body, ['model', 'stream', 'messages', 'format', 'options']) || body.stream !== false || !Array.isArray(body.messages) ||
      !body.messages.length || body.messages.length > 8 || body.messages.some(message => !keys(message, ['role', 'content']) ||
        !['system', 'user', 'assistant'].includes(message.role) || typeof message.content !== 'string' || message.content.length > 60_000) ||
      body.messages.reduce((total, message) => total + message.content.length, 0) > 100_000 || !object(body.format) || JSON.stringify(body.format).length > 40_000) {
    throw new AppError('The assistant request is invalid.');
  }
  const system = body.messages.filter(message => message.role === 'system').map(message => message.content).join('\n');
  const contents = body.messages.filter(message => message.role !== 'system').map(message => ({ role: message.role === 'assistant' ? 'model' : 'user', parts: [{ text: message.content }] }));
  if (!contents.length) throw new AppError('Enter a message for the assistant.');
  return { ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents,
    generationConfig: { candidateCount: 1, responseMimeType: 'application/json', responseJsonSchema: geminiSchema(body.format),
      maxOutputTokens: Math.max(1024, Math.min(4096, Number.isInteger(body.options?.num_predict) ? body.options.num_predict * 3 : 1536)),
      thinkingConfig: { thinkingLevel: 'LOW', includeThoughts: false } } };
}

async function readResponse(response) {
  if (Number(response.headers?.get('content-length')) > 1_048_576) throw new AppError('Gemini returned an oversized response.', 502);
  const reader = response.body?.getReader();
  if (!reader) throw new AppError('Gemini returned an unreadable response.', 502);
  const chunks = []; let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 1_048_576) { await reader.cancel(); throw new AppError('Gemini returned an oversized response.', 502); }
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('Gemini returned an unreadable response. Try again.', 502);
  } finally { reader.releaseLock(); }
}

export class AssistantProvider {
  constructor(root, { local, protectedStorage = new ProtectedStorage(root), fetcher = fetch, isOffline = () => true, now = Date.now, cloudTimeoutMs = 60_000 } = {}) {
    Object.assign(this, { local, protectedStorage, fetcher, isOffline, now, cloudTimeoutMs });
    this.file = path.join(root, '.assistant', 'provider.key');
    this.config = empty(); this.warning = null; this.tail = Promise.resolve(); this.pendingWrites = 0; this.active = null; this.revision = 0;
    this.cooldownUntil = 0; this.cooldownReason = ''; this.lastUsed = null;
    this.cloudCooldowns = new Map();
  }
  get availableCloudModels() { return cloudModels.filter(model => (this.cloudCooldowns.get(model) || 0) <= this.now()); }
  get cloudModel() { return this.config.provider === 'gemini' ? geminiModel : this.availableCloudModels[0] || geminiModel; }
  get effectiveProvider() {
    if (this.config.provider !== 'auto') return this.config.provider;
    return this.config.apiKey && this.config.cloudConsent && !this.isOffline() && this.availableCloudModels.length ? 'gemini' : 'local';
  }
  get model() { return this.effectiveProvider === 'gemini' ? this.cloudModel : this.local?.model || 'gemma3:4b'; }
  get reason() {
    if (this.config.provider === 'local') return 'Using local AI.';
    if (this.config.provider === 'gemini') return this.isOffline() ? 'Gemini needs online mode.' : 'Using Gemini.';
    if (!this.config.apiKey) return 'Using local AI. No Gemini key is saved.';
    if (!this.config.cloudConsent) return 'Using local AI. Cloud access is off.';
    if (this.isOffline()) return 'Using local AI while offline.';
    if (!this.availableCloudModels.length) return this.cooldownReason;
    if (this.cloudModel === geminiFallbackModel) return 'Using Gemini 3.5 Flash-Lite while Gemini 3.8 Flash recovers.';
    return 'Using Gemini; local AI is available if Google is unavailable.';
  }
  get busy() { return Boolean(this.active) || this.pendingWrites > 0; }
  state() { return { provider: this.config.provider, effectiveProvider: this.effectiveProvider, configured: Boolean(this.config.apiKey), model: this.model,
    cloudConsent: this.config.cloudConsent, reason: this.reason, ...(this.warning ? { warning: this.warning } : {}) }; }
  async initialize() {
    try {
      const stat = await fs.stat(this.file);
      if (stat.size > 16_384) throw new Error('Oversized credential');
      const config = await this.protectedStorage.read(this.file);
      if (!keys(config, ['schemaVersion', 'provider', 'cloudConsent', 'apiKey']) || config.schemaVersion !== 1 ||
          !['auto', 'local', 'gemini'].includes(config.provider) || typeof config.cloudConsent !== 'boolean' ||
          (config.apiKey !== null && !validKey(config.apiKey)) ||
          (config.provider === 'gemini' && (!config.apiKey || !config.cloudConsent)) ||
          (config.provider === 'local' && config.cloudConsent)) throw new Error('Invalid provider settings');
      this.config = config;
    } catch (error) {
      if (error.code !== 'ENOENT') this.warning = 'Saved AI settings could not be opened. Choose Local or save a new Gemini key to continue.';
    }
  }
  cancel(message = 'The AI request was cancelled because its settings changed.', status = 409) {
    this.revision++;
    this.active?.abort(new AppError(message, status));
  }
  enqueue(task) {
    this.pendingWrites++; this.cancel();
    const result = this.tail.catch(() => {}).then(task).catch(error => {
      if (error instanceof AppError) throw error;
      throw new AppError('The AI settings could not be saved with Windows protection. The previous settings were kept.', 500);
    }).finally(() => { this.pendingWrites--; });
    this.tail = result; return result;
  }
  configure(body) {
    if (!keys(body, ['provider', 'apiKey', 'cloudConsent']) || !['auto', 'local', 'gemini'].includes(body.provider) ||
        (body.cloudConsent !== undefined && typeof body.cloudConsent !== 'boolean') ||
        (body.apiKey !== undefined && (!validKey(body.apiKey) || body.provider === 'local'))) throw new AppError('Choose automatic, local or Gemini AI and enter a valid API key when needed.');
    if ((body.provider === 'gemini' || body.apiKey !== undefined) && body.cloudConsent !== true) throw new AppError('Confirm sending assistant prompts and relevant saved context to Google before enabling Gemini.');
    const input = { ...body };
    return this.enqueue(async () => {
      const config = { schemaVersion: 1, provider: input.provider, cloudConsent: input.provider === 'local' ? false : input.cloudConsent ?? this.config.cloudConsent, apiKey: input.apiKey ?? this.config.apiKey };
      if (config.provider === 'gemini' && !config.apiKey) throw new AppError('Add your Gemini API key first.');
      await this.protectedStorage.write(this.file, config);
      this.config = config; this.warning = null; this.cooldownUntil = 0; this.cooldownReason = ''; this.cloudCooldowns.clear(); return this.state();
    });
  }
  removeKey() {
    return this.enqueue(async () => {
      await fs.unlink(this.file).catch(error => { if (error.code !== 'ENOENT') throw error; });
      this.config = empty(); this.warning = null; this.cooldownUntil = 0; this.cooldownReason = ''; this.cloudCooldowns.clear(); return this.state();
    });
  }
  async request(route, body, timeout = 180_000) {
    const started = performance.now(), revision = this.revision;
    const budget = Math.max(1, Math.min(Number.isFinite(timeout) ? timeout : 180_000, 180_000));
    const selected = this.effectiveProvider, automatic = this.config.provider === 'auto';
    this.lastUsed = null;
    try {
      let actual = selected, actualModel = this.model, reason = this.reason, result;
      if (selected === 'local') result = await this.requestOne(route, body, budget, 'local');
      else {
        const choices = automatic ? this.availableCloudModels : [geminiModel];
        for (const [index, cloudModel] of choices.entries()) {
          const remaining = Math.floor(budget - (performance.now() - started));
          const reserve = automatic ? Math.min(60_000, Math.floor(budget / 2)) : 0;
          const attemptTime = Math.min(remaining - reserve, index ? 30_000 : this.cloudTimeoutMs);
          if (attemptTime < 1) break;
          try {
            result = await this.requestOne(route, body, attemptTime, 'gemini', cloudModel);
            actualModel = cloudModel;
            if (cloudModel === geminiFallbackModel) reason = 'Using Gemini 3.5 Flash-Lite while Gemini 3.8 Flash recovers.';
            break;
          } catch (error) {
            if (!automatic || !error.allowLocalFallback || revision !== this.revision || this.pendingWrites) throw error;
            this.cooldownUntil = this.now() + 5 * 60_000;
            this.cloudCooldowns.set(cloudModel, this.cooldownUntil);
            this.cooldownReason = error.status === 429 ? 'Gemini reached its limit. Using local AI for 5 minutes.'
              : error.status === 400 ? 'Gemini did not accept this key. Using local AI for 5 minutes; check the key in Google AI Studio.'
              : error.status === 504 ? 'Gemini took too long. Using local AI for 5 minutes.'
              : 'Gemini is unavailable. Using local AI for 5 minutes.';
          }
        }
        if (!result) {
          if (!automatic) throw new AppError('The Gemini request took too long. Please try again.', 504);
          const remaining = Math.floor(budget - (performance.now() - started));
          if (remaining < 1) throw new AppError('The AI request took too long. Please try again.', 504);
          actual = 'local'; actualModel = this.local?.model || 'gemma3:4b'; reason = this.cooldownReason || 'Using local AI to finish within the available time.';
          result = await this.requestOne(route, body, remaining, 'local');
        }
      }
      this.lastUsed = { provider: actual, model: actualModel, reason };
      return result;
    } catch (error) { this.lastUsed = null; throw error; }
  }
  async requestOne(route, body, timeout, selected, cloudModel = geminiModel) {
    if (route !== '/api/chat') throw new AppError('This AI endpoint is not available.');
    if (!cloudModels.includes(cloudModel)) throw new AppError('This AI model is not available.');
    if (this.warning && selected !== 'local') throw new AppError(this.warning, 503);
    if (this.pendingWrites) throw new AppError('AI settings are being saved. Try again shortly.', 409);
    if (this.active) throw new AppError('An AI request is already running. Wait for it to finish.', 409);
    const config = { ...this.config, provider: selected }, revision = this.revision;
    if (config.provider === 'gemini' && this.isOffline()) throw new AppError('Gemini needs online mode. Choose Local to use AI while offline.', 503);
    if (config.provider === 'gemini' && (!config.cloudConsent || !config.apiKey)) throw new AppError('Set up Gemini and confirm cloud access first.', 400);
    const controller = new AbortController(); this.active = controller;
    const duration = Math.max(1, Math.min(timeout, config.provider === 'gemini' ? this.cloudTimeoutMs : 180_000));
    const timer = setTimeout(() => controller.abort(config.provider === 'gemini' ? retryable(new AppError('Gemini took too long. Please try again.', 504)) : new AppError('The local AI request took too long. Please try again.', 504)), duration);
    const aborted = new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true }));
    try {
      let result;
      if (config.provider === 'local') {
        if (typeof this.local?.request !== 'function') throw new AppError('The local AI model is unavailable. Start Ollama and try again.', 502);
        result = await Promise.race([this.local.request(route, { ...body, model: this.local.model || 'gemma3:4b' }, duration), aborted]);
      } else {
        const payload = geminiBody(body);
        // URL and headers are constructed here; caller data cannot select endpoints, tools or credentials.
        const operation = (async () => {
          const response = await this.fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${cloudModel}:generateContent`, { method: 'POST', redirect: 'error', credentials: 'omit',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.apiKey }, body: JSON.stringify(payload), signal: controller.signal });
          if (!response.ok) {
            // Do not read or propagate provider errors: they can repeat headers or prompt content.
            await response.body?.cancel().catch(() => {});
            if (response.status === 429) throw retryable(new AppError('Gemini quota or rate limit reached. Check your Google AI Studio limits and try later.', 429));
            if ([401, 403].includes(response.status)) throw retryable(new AppError('Gemini rejected this key. Check its permissions in Google AI Studio.', 400));
            if (response.status === 404) throw retryable(new AppError('This Gemini model is unavailable for this key or project.', 502));
            if (response.status >= 500) throw retryable(new AppError('Gemini is temporarily unavailable. Try again later or use automatic mode.', 503));
            throw retryable(new AppError('Gemini could not process this request. Check your model access and try a shorter prompt.', 502));
          }
          const data = await readResponse(response);
          if (data.promptFeedback?.blockReason) throw new AppError('Gemini could not answer this request. Rephrase it and try again.', 422);
          const candidate = data.candidates?.[0];
          if (candidate?.finishReason === 'MAX_TOKENS') throw new AppError('Gemini returned an incomplete answer. Try a shorter request.', 502);
          if (candidate?.finishReason !== 'STOP' || !Array.isArray(candidate?.content?.parts)) throw new AppError('Gemini did not return a complete answer. Rephrase the request and try again.', 502);
          const content = candidate.content.parts.filter(part => !part.thought && typeof part.text === 'string').map(part => part.text).join('');
          if (!content.trim() || content.length > 30_000 || candidate.content.parts.some(part => part.functionCall || part.executableCode)) throw new AppError('Gemini returned an invalid answer. Please try again.', 502);
          try { JSON.parse(content); } catch { throw new AppError('Gemini returned an unreadable answer. Please try again.', 502); }
          return { message: { content } };
        })();
        result = await Promise.race([operation, aborted]);
      }
      if (revision !== this.revision || controller.signal.aborted) throw new AppError('The AI request was cancelled because its settings changed.', 409);
      if (config.provider === 'gemini' && this.isOffline()) throw new AppError('Gemini stopped because offline mode is on.', 503);
      return result;
    } catch (error) {
      if (controller.signal.aborted) throw controller.signal.reason;
      if (error instanceof AppError) throw error;
      if (config.provider === 'gemini') throw retryable(new AppError('Could not reach Gemini. Check the internet connection and try again.', 502));
      throw new AppError('Could not reach the local AI model. Start Ollama and try again.', 502);
    } finally { clearTimeout(timer); if (this.active === controller) this.active = null; }
  }
  async test() {
    const result = await this.request('/api/chat', { model: this.model, stream: false,
      messages: [{ role: 'user', content: 'Connection test. Return JSON with reply equal to OK.' }],
      options: { num_predict: 24, num_ctx: 2048, temperature: 0 },
      format: { type: 'object', properties: { reply: { const: 'OK' } }, required: ['reply'], additionalProperties: false } });
    let answer; try { answer = JSON.parse(result?.message?.content); } catch {}
    if (!keys(answer, ['reply']) || answer.reply !== 'OK') throw new AppError('The AI connection returned an unexpected answer. Please try again.', 502);
    return { ok: true, ...this.lastUsed, checkedAt: new Date(this.now()).toISOString() };
  }
}
