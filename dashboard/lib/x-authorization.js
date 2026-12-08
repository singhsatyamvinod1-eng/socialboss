import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppError } from './platforms.js';
import { writeJson } from './store.js';

export const xCallback = 'https://socialbox.idsspl.com/oauth/x/callback';
export const xFlowCookie = '__Host-socialboss_x_flow';
const expectedHandle = 'Idsspl_pvt';
const random = () => randomBytes(32).toString('base64url');

export class XAuthorization {
  constructor(folder, { fetcher = fetch, now = Date.now, protectedStorage = null } = {}) {
    Object.assign(this, { folder, fetcher, now, protectedStorage });
    this.pending = new Map();
    this.client = null;
    this.session = null;
    this.busy = false;
  }

  async initialize() {
    for (const name of ['client', 'session']) {
      const file = path.join(this.folder, name + '.json');
      try { await fs.access(file); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      this[name] = this.protectedStorage ? await this.protectedStorage.read(file) : JSON.parse(await fs.readFile(file, 'utf8'));
    }
  }

  async save(name, value) {
    const file = path.join(this.folder, name + '.json');
    await fs.mkdir(this.folder, { recursive: true, mode: 0o700 });
    if (!value) await fs.rm(file, { force: true });
    else if (this.protectedStorage) await this.protectedStorage.write(file, value);
    else await writeJson(file, value);
    this[name] = value;
  }

  status() {
    const session = this.session;
    return { configured: Boolean(this.client), connected: Boolean(session && session.expiresAt > this.now()),
      username: session?.username || null, verifiedAt: session?.verifiedAt || null };
  }

  async exclusive(work) {
    if (this.busy) throw new AppError('Another X account check is running. Try again shortly.', 409);
    this.busy = true;
    try { return await work(); } finally { this.busy = false; }
  }

  async begin(credentials) {
    return this.exclusive(async () => {
      if (!this.client || credentials) {
        const { clientId, clientSecret } = credentials || {};
        if (this.session) throw new AppError('Disconnect X before replacing the app settings.');
        if (typeof clientId !== 'string' || !/^[A-Za-z0-9._:-]{8,256}$/.test(clientId)
          || typeof clientSecret !== 'string' || !/^[!-~]{1,512}$/.test(clientSecret))
          throw new AppError('Enter the OAuth 2.0 Client ID and Client Secret for your X web app.');
        await this.save('client', { clientId, clientSecret });
        this.pending.clear();
      }
      for (const [key, value] of this.pending) if (value.until <= this.now()) this.pending.delete(key);
      if (this.pending.size >= 32) throw new AppError('Too many sign-in attempts. Try again in ten minutes.', 429);
      const state = random(), verifier = random(), cookie = random();
      this.pending.set(state, { verifier, cookie, until: this.now() + 600_000 });
      const query = new URLSearchParams({ response_type: 'code', client_id: this.client.clientId,
        redirect_uri: xCallback, scope: 'tweet.read users.read offline.access', state,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' });
      return { url: 'https://x.com/i/oauth2/authorize?' + query, cookie };
    });
  }

  async request(url, options) {
    try { return await this.fetcher(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(15_000) }); }
    catch { throw new AppError('Socialboss could not reach X. Try again shortly.', 502); }
  }

  async token(fields) {
    const basic = Buffer.from(this.client.clientId + ':' + this.client.clientSecret).toString('base64');
    const response = await this.request('https://api.x.com/2/oauth2/token', { method: 'POST',
      headers: { Authorization: 'Basic ' + basic }, body: new URLSearchParams(fields) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token || !(Number(data.expires_in) > 0))
      throw new AppError('X could not authorize this app. Check the app settings and reconnect.',
        data.error === 'invalid_grant' ? 401 : 502);
    return data;
  }

  async identity(accessToken) {
    const response = await this.request('https://api.x.com/2/users/me', { headers: { Authorization: 'Bearer ' + accessToken } });
    if (!response.ok) throw new AppError('X could not verify the signed-in account. Check the app’s X API access.',
      response.status === 401 ? 401 : 502);
    const account = (await response.json().catch(() => ({}))).data;
    if (!account?.id || account.username?.toLowerCase() !== expectedHandle.toLowerCase())
      throw new AppError('Choose @Idsspl_pvt on X and authorize again. No new account was connected.', 403);
    return account.username;
  }

  async finish(params, cookie) {
    return this.exclusive(async () => {
      const key = params.get('state'), flow = this.pending.get(key);
      if (!flow || flow.cookie !== cookie || flow.until <= this.now())
        throw new AppError('Sign-in expired. Open Accounts in the same browser and try again.');
      this.pending.delete(key);
      if (params.has('error') || !params.get('code')) throw new AppError('Authorization was cancelled. You can try again in Accounts.');
      const token = await this.token({ grant_type: 'authorization_code', code: params.get('code'), redirect_uri: xCallback, code_verifier: flow.verifier });
      const username = await this.identity(token.access_token);
      await this.save('session', { username, access: token.access_token, refresh: token.refresh_token || null,
        verifiedAt: new Date(this.now()).toISOString(), expiresAt: this.now() + token.expires_in * 1000 });
      this.pending.clear();
    });
  }

  async verify() {
    return this.exclusive(async () => {
      let session = this.session;
      if (!session) throw new AppError('Connect your X account first.');
      try {
        if ((session.tokenExpiresAt || session.expiresAt) <= this.now() + 30_000) {
          if (!session.refresh) throw new AppError('Reconnect X to renew access.', 401);
          const next = await this.token({ grant_type: 'refresh_token', refresh_token: session.refresh });
          // Persist rotated credentials before the separate identity request.
          session = { ...session, access: next.access_token, refresh: next.refresh_token || session.refresh,
            expiresAt: 0, tokenExpiresAt: this.now() + next.expires_in * 1000 };
          await this.save('session', session);
        }
        const username = await this.identity(session.access);
        await this.save('session', { ...session, username, expiresAt: session.tokenExpiresAt || session.expiresAt,
          verifiedAt: new Date(this.now()).toISOString() });
      } catch (error) {
        if (error.status === 401 || error.status === 403) await this.save('session', null);
        throw error;
      }
    });
  }

  async disconnect() {
    return this.exclusive(async () => { this.pending.clear(); await this.save('session', null); });
  }
}
