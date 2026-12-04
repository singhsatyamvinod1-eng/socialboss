import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { AppError } from './platforms.js';
import { writeJson } from './store.js';

const scope = 'https://graph.microsoft.com/User.Read offline_access';
const guid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const hasProfileScope = value => String(value || '').split(/\s+/).some(item => item.toLowerCase().replace('https://graph.microsoft.com/', '') === 'user.read');

// OAuth credentials stay on this computer; account DTOs never expose tokens.
export class OutlookAccount {
  constructor(projectRoot, { fetcher = fetch, now = Date.now, protectedStorage = null } = {}) {
    this.folder = path.join(projectRoot, '.outlook');
    Object.assign(this, { fetcher, now, protectedStorage });
    this.client = null;
    this.session = null;
    this.pending = null;
    this.working = false;
  }
  async initialize() {
    for (const [key, filename] of [['client', 'client.json'], ['session', 'session.json']]) {
      try {
        const file = path.join(this.folder, filename);
        this[key] = key === 'session' && this.protectedStorage
          ? await this.protectedStorage.read(file) : JSON.parse(await fs.readFile(file, 'utf8'));
      }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  async saveSession(session) {
    const file = path.join(this.folder, 'session.json');
    if (this.protectedStorage) await this.protectedStorage.write(file, session);
    else await writeJson(file, session);
  }
  account() {
    if (this.pending && this.pending.expiresAt <= this.now()) this.pending = null;
    return { id: 'outlook', name: 'Outlook', login: true, publishing: false, kind: 'email',
      configured: Boolean(this.client), email: this.session?.email || null,
      session: this.pending || this.working ? 'connecting' : this.session ? this.session.needsReconnect ? 'expired' : 'saved' : 'missing',
      hasSavedSession: Boolean(this.session), lastSaved: this.session?.savedAt || null };
  }
  async configure(credentials) {
    if (this.pending || this.working) throw new AppError('Finish or cancel the Outlook connection first.', 409);
    const { clientId, tenant = 'common' } = credentials || {};
    if (typeof clientId !== 'string' || !guid.test(clientId.trim())) throw new AppError('Enter a valid Microsoft Application (client) ID.');
    if (typeof tenant !== 'string' || !(['common', 'organizations', 'consumers'].includes(tenant.trim().toLowerCase()) || guid.test(tenant.trim()))) {
      throw new AppError('Use common, organizations, consumers or a valid Directory (tenant) ID.');
    }
    const client = { clientId: clientId.trim().toLowerCase(), tenant: tenant.trim().toLowerCase() };
    if (this.session && (this.client?.clientId !== client.clientId || this.client?.tenant !== client.tenant)) throw new AppError('Disconnect Outlook before replacing its app registration.');
    await writeJson(path.join(this.folder, 'client.json'), client);
    this.client = client;
    return this.account();
  }
  begin(origin) {
    if (!this.client) throw new AppError('Set up the Microsoft OAuth client before connecting Outlook.');
    if (this.working || this.account().session === 'connecting') throw new AppError('Finish or cancel the Outlook connection first.', 409);
    const local = new URL(origin);
    if (local.protocol !== 'http:' || local.hostname !== '127.0.0.1' || !local.port || local.username || local.password) throw new AppError('Outlook requires the local dashboard address.');
    const verifier = randomBytes(32).toString('base64url');
    const state = randomBytes(32).toString('base64url');
    // Microsoft's desktop system-browser flow uses localhost; ports are ignored
    // when matching a registered localhost redirect URI.
    const redirectUri = `http://localhost:${local.port}/`;
    this.pending = { verifier, state, redirectUri, expiresAt: this.now() + 10 * 60_000 };
    const url = new URL(`https://login.microsoftonline.com/${this.client.tenant}/oauth2/v2.0/authorize`);
    url.search = new URLSearchParams({ client_id: this.client.clientId, redirect_uri: redirectUri,
      response_type: 'code', response_mode: 'query', scope, state, prompt: 'select_account',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' });
    return { authorizationUrl: url.href, expiresAt: new Date(this.pending.expiresAt).toISOString() };
  }
  cancel() {
    if (this.working) throw new AppError('Wait for Microsoft verification to finish.', 409);
    this.pending = null; return this.account();
  }
  async request(url, options = {}) {
    let response;
    try { response = await this.fetcher(url, { ...options, signal: AbortSignal.timeout(15_000) }); }
    catch { throw new AppError('Could not reach Microsoft. Check the connection and try again.', 502); }
    let data;
    try { data = await response.json(); }
    catch { throw new AppError('Microsoft returned an unreadable response. Try connecting again.', 502); }
    if (!response.ok) {
      if (data.error === 'invalid_grant' || response.status === 401) throw new AppError('Outlook authorization has expired or was revoked. Reconnect Outlook.', 401);
      throw new AppError('Microsoft could not verify Outlook. Check the app registration, supported account types and localhost desktop redirect, then reconnect.', 502);
    }
    return data;
  }
  token(body) { return this.request(`https://login.microsoftonline.com/${this.client.tenant}/oauth2/v2.0/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: this.client.clientId, scope, ...body }) }); }
  profile(accessToken) { return this.request('https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName', {
    headers: { Authorization: `Bearer ${accessToken}` } }); }
  async finish(query) {
    const pending = this.pending;
    const state = query.get('state') || '';
    if (!pending || pending.expiresAt <= this.now() || !/^[A-Za-z0-9_-]{43}$/.test(state) ||
        !timingSafeEqual(Buffer.from(state), Buffer.from(pending.state))) {
      throw new AppError('Outlook sign-in expired or did not match this connection. Start again in Accounts.');
    }
    this.pending = null; // Consume a matching callback once, including denied consent.
    if (query.has('error')) throw new AppError('Microsoft sign-in was cancelled or access was denied. Your previous Outlook connection was kept.');
    const code = query.get('code');
    if (!code || code.length > 4096) throw new AppError('Microsoft did not provide a valid authorization code. Connect again.');
    this.working = true;
    try {
      const tokens = await this.token({ code, code_verifier: pending.verifier, redirect_uri: pending.redirectUri, grant_type: 'authorization_code' });
      if (!tokens.access_token || !tokens.refresh_token || !Number.isFinite(tokens.expires_in) || tokens.expires_in <= 0) throw new AppError('Microsoft did not grant a reusable Outlook connection. Connect again and approve access.');
      if (!hasProfileScope(tokens.scope)) throw new AppError('Microsoft profile access was not granted. Connect again and approve the requested permission.');
      const profile = await this.profile(tokens.access_token);
      const email = profile.mail || profile.userPrincipalName;
      if (typeof profile.id !== 'string' || !profile.id || typeof email !== 'string' || !email.includes('@')) throw new AppError('Microsoft did not return an account address. Connect again.');
      const session = { accessToken: tokens.access_token, refreshToken: tokens.refresh_token,
        expiresAt: this.now() + tokens.expires_in * 1000, accountId: profile.id, email, savedAt: new Date(this.now()).toISOString(), needsReconnect: false };
      await this.saveSession(session);
      this.session = session;
      this.working = false;
      return this.account();
    } finally { this.working = false; }
  }
  async verify() {
    if (!this.session || !this.client) throw new AppError('Connect Outlook first.');
    if (this.working || this.pending) throw new AppError('Wait for the current Outlook connection to finish.', 409);
    this.working = true;
    try {
      let session = { ...this.session };
      if (session.expiresAt <= this.now() + 60_000) {
        const tokens = await this.token({ refresh_token: session.refreshToken, grant_type: 'refresh_token' });
        if (!tokens.access_token || !Number.isFinite(tokens.expires_in) || tokens.expires_in <= 0) throw new AppError('Microsoft could not refresh Outlook access. Reconnect Outlook.');
        session = { ...session, accessToken: tokens.access_token, refreshToken: tokens.refresh_token || session.refreshToken, expiresAt: this.now() + tokens.expires_in * 1000 };
      }
      const profile = await this.profile(session.accessToken);
      if (profile.id !== session.accountId) throw new AppError('Microsoft returned a different Outlook account. Reconnect Outlook.');
      const email = profile.mail || profile.userPrincipalName;
      if (typeof email !== 'string' || !email.includes('@')) throw new AppError('Microsoft did not return an account address. Reconnect Outlook.');
      session.email = email;
      session.needsReconnect = false;
      session.savedAt = new Date(this.now()).toISOString();
      await this.saveSession(session);
      this.session = session;
      this.working = false;
      return this.account();
    } catch (error) {
      if (error.status === 401) {
        this.session.needsReconnect = true;
        await this.saveSession(this.session);
      }
      throw error;
    } finally { this.working = false; }
  }
  async disconnect() {
    if (this.working) throw new AppError('Wait for the current Outlook operation to finish.', 409);
    this.pending = null;
    await fs.unlink(path.join(this.folder, 'session.json')).catch(error => { if (error.code !== 'ENOENT') throw error; });
    this.session = null;
    return this.account();
  }
}
