import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

const cookieName = 'socialboss_access';
const lifetime = 12 * 60 * 60;
const ticketLifetime = 90;
const keyPattern = /^[A-Za-z0-9_-]{43}$/;
const equal = (left, right) => typeof left === 'string' && left.length === right.length &&
  /^[A-Za-z0-9_.-]+$/.test(left) && timingSafeEqual(Buffer.from(left), Buffer.from(right));

export class DashboardAccess {
  constructor(storage, file) {
    Object.assign(this, { storage, file });
    this.usedTickets = new Map();
  }
  async initialize() {
    let saved = await this.storage.read(this.file);
    if (saved === null) {
      saved = { key: randomBytes(32).toString('base64url') };
      await this.storage.write(this.file, saved);
    }
    if (typeof saved.key !== 'string' || !keyPattern.test(saved.key)) throw new Error('Socialboss could not load its private dashboard key.');
    this.key = saved.key;
  }
  async launchUrl(url) {
    const saved = await this.storage.read(this.file);
    if (!keyPattern.test(saved?.key || '')) throw new Error('Open Socialboss again once the server is ready.');
    const expires = Math.floor(Date.now() / 1000) + ticketLifetime;
    const payload = `${expires}.${randomBytes(32).toString('base64url')}`;
    const proof = createHmac('sha256', saved.key).update('launch:' + payload).digest('base64url');
    return `${url}/#unlock=${payload}.${proof}`;
  }
  signature(payload) {
    return createHmac('sha256', this.key).update(payload).digest('base64url');
  }
  allows(request) {
    const values = (request.headers.cookie || '').split(';').map(value => value.trim());
    const cookie = values.find(value => value.startsWith(cookieName + '='));
    const bearer = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(request.headers.authorization || '');
    return this.validSession(bearer?.[1] || cookie?.slice(cookieName.length + 1) || '');
  }
  validSession(value) {
    const [timestamp, nonce, signature, ...extra] = value.split('.');
    if (extra.length || !/^\d{10,11}$/.test(timestamp) || !keyPattern.test(nonce || '')) return false;
    const now = Math.floor(Date.now() / 1000);
    const expiry = Number(timestamp);
    return expiry > now && expiry <= now + lifetime &&
      equal(signature, this.signature(`session:${timestamp}.${nonce}`));
  }
  mediaGrant(request) {
    const bearer = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(request.headers.authorization || '');
    if (!bearer || !this.validSession(bearer[1])) return null;
    const expires = Math.min(Number(bearer[1].split('.')[0]), Math.floor(Date.now() / 1000) + 600);
    const payload = `${expires}.${randomBytes(32).toString('base64url')}`;
    return `${payload}.${this.signature('media:' + payload)}`;
  }
  allowsMedia(request, url) {
    if (!['GET', 'HEAD'].includes(request.method) ||
        !/^\/api\/posts\/[a-f0-9-]+\/media\/[^/]+$/.test(url.pathname)) return false;
    const [timestamp, nonce, proof, ...extra] = (url.searchParams.get('mediaAccess') || '').split('.');
    if (extra.length || !/^\d{10,11}$/.test(timestamp) || !keyPattern.test(nonce || '')) return false;
    const now = Math.floor(Date.now() / 1000);
    return Number(timestamp) > now && Number(timestamp) <= now + 600 &&
      equal(proof, this.signature(`media:${timestamp}.${nonce}`));
  }
  unlock(ticket) {
    if (typeof ticket !== 'string' || ticket.length > 110) return null;
    const [timestamp, nonce, proof, ...extra] = ticket.split('.');
    if (extra.length || !/^\d{10,11}$/.test(timestamp) || !keyPattern.test(nonce || '')) return null;
    const now = Math.floor(Date.now() / 1000);
    const expiresAt = Number(timestamp);
    for (const [used, expiry] of this.usedTickets) if (expiry <= now) this.usedTickets.delete(used);
    if (expiresAt <= now || expiresAt > now + ticketLifetime || this.usedTickets.has(nonce) ||
        !equal(proof, this.signature(`launch:${timestamp}.${nonce}`))) return null;
    this.usedTickets.set(nonce, expiresAt);
    const expires = Math.floor(Date.now() / 1000) + lifetime;
    const payload = `${expires}.${randomBytes(32).toString('base64url')}`;
    return `${cookieName}=${payload}.${this.signature('session:' + payload)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${lifetime}`;
  }
  createPhoneCode() {
    const code = String(randomInt(0, 10 ** 10)).padStart(10, '0');
    const expiresAt = Date.now() + 5 * 60_000;
    this.phoneCode = { code, expiresAt, attempts: 0 };
    return { code, expiresAt: new Date(expiresAt).toISOString() };
  }
  pairPhone(code) {
    const pending = this.phoneCode;
    if (!pending || Date.now() >= pending.expiresAt || pending.attempts >= 5) return null;
    pending.attempts++;
    if (typeof code !== 'string' || !/^\d{10}$/.test(code) || !equal(code, pending.code)) return null;
    this.phoneCode = null;
    const expires = Math.floor(Date.now() / 1000) + lifetime;
    const payload = `${expires}.${randomBytes(32).toString('base64url')}`;
    return `${cookieName}=${payload}.${this.signature('session:' + payload)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${lifetime}`;
  }
  async revokePhoneSessions() {
    const saved = { key: randomBytes(32).toString('base64url') };
    await this.storage.write(this.file, saved);
    this.key = saved.key;
    this.phoneCode = null;
  }
}
