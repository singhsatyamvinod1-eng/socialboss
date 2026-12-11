import { parseXCookies } from './x-cookies.js';
import { writeJson } from './store.js';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { platforms, AppError } from './platforms.js';

const FACEBOOK_PAGE_URL = 'https://www.facebook.com/IDSSPLTechnology/';
const INSTAGRAM_PROFILE_URL = 'https://www.instagram.com/idsspl_official/';
const LINKEDIN_COMPANY_URL = 'https://www.linkedin.com/company/112565186/admin/dashboard/';
const X_PROFILE_URL = 'https://x.com/Idsspl_pvt';
const X_PROFILE_HANDLE = 'Idsspl_pvt';

export class Automation {
  constructor(projectRoot, { platformRegistry = platforms, protectedStorage = null,
    browser = process.env.SOCIALBOSS_BROWSER || 'chrome' } = {}) {
    this.projectRoot = projectRoot;
    this.pythonRoot = path.join(projectRoot, 'linkedin-automation');
    this.python = process.env.SOCIALBOSS_PYTHON || path.join(this.pythonRoot, '.venv', 'Scripts', 'python.exe');
    this.busy = null;
    this.accountResult = null;
    this.platforms = platformRegistry;
    this.protectedStorage = protectedStorage;
    this.browser = browser;
    this.sessionChecks = new Map();
  }
  platform(id) { return this.platforms.find(platform => platform.id === id); }
  async protectSavedSessions() {
    if (this.protectedStorage) await this.accounts();
  }
  async accounts() {
    return Promise.all(this.platforms.map(async platform => {
      const result = { id: platform.id, name: platform.name, login: platform.login, publishing: platform.publishing,
        maxCaptionLength: platform.maxCaptionLength || 3000, minImages: platform.minImages || 0,
        publishFormats: platform.publishFormats || ['png', 'jpg', 'jpeg', 'webp'],
        session: platform.login ? 'missing' : 'coming_soon', lastSaved: null, hasSavedSession: false,
        ...(platform.id === 'instagram' ? { targetPage: { name: '@idsspl_official', url: INSTAGRAM_PROFILE_URL } } : {}),
        ...(platform.id === 'facebook' ? { targetPage: { name: 'Idsspl Technologies Pvt. Ltd.', url: FACEBOOK_PAGE_URL } } : {}),
        ...(platform.id === 'linkedin' ? { targetPage: { name: 'IDSSPL Technologies Pvt. Ltd.', url: LINKEDIN_COMPANY_URL } } : {}),
        ...(platform.id === 'x' ? { targetPage: { name: '@Idsspl_pvt', url: X_PROFILE_URL } } : {}) };
      try {
        const file = path.join(platform.sessionDirectory, 'session.json');
        const stat = await fs.stat(file);
        result.hasSavedSession = true;
        result.lastSaved = stat.mtime.toISOString();
        if (!platform.login) return result;
        let expiries;
        if (this.protectedStorage) {
          const version = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
          let cached = this.sessionChecks.get(platform.id);
          if (cached?.version !== version) {
            cached = { version, expiries: this.protectedStorage.expiries(file, platform.authCookie) };
            this.sessionChecks.set(platform.id, cached);
          }
          try { expiries = await cached.expiries; }
          catch (error) {
            if (this.sessionChecks.get(platform.id) === cached) this.sessionChecks.delete(platform.id);
            throw error;
          }
          if (!expiries) { result.hasSavedSession = false; result.lastSaved = null; return result; }
        } else {
          const data = JSON.parse(await fs.readFile(file, 'utf8'));
          expiries = data.cookies.filter(cookie => cookie.name === platform.authCookie.name && cookie.value
            && (cookie.domain === platform.authCookie.domain || cookie.domain?.endsWith(`.${platform.authCookie.domain}`)))
            .map(cookie => cookie.expires);
        }
        result.session = expiries.some(value => value === -1 || value * 1000 > Date.now()) ? 'saved' : 'expired';
      } catch (error) {
        if (error.code === 'ENOENT') { result.hasSavedSession = false; result.lastSaved = null; }
        else result.session = 'invalid';
      }
      return result;
    }));
  }
  async importXCookies(text) {
    if (this.busy) throw new AppError('Close the active login window or wait for the browser task to finish first.', 409);
    const state = parseXCookies(text);
    this.busy = { type: 'importing-session', platform: 'x' };
    try {
      const file = path.join(this.platform('x').sessionDirectory, 'session.json');
      if (this.protectedStorage) await this.protectedStorage.write(file, state);
      else await writeJson(file, state);
      const message = 'X cookies saved. Use Verify / reconnect to check that X accepts this session.';
      this.accountResult = { platform: 'x', ok: true, message, at: new Date().toISOString() };
      return { imported: true, message };
    } finally { this.busy = null; }
  }
  async clearSession(id) {
    const platform = this.platform(id);
    if (!platform) throw new AppError('Unknown platform.', 404);
    if (this.busy) throw new AppError('Wait for the current browser task to finish before clearing its session.', 409);
    // Reserve before disk I/O: login and publishing cannot restore a session while it is cleared.
    this.busy = { type: 'clearing-session', platform: id };
    try {
      const directory = path.resolve(platform.sessionDirectory);
      let entries;
      try { entries = await fs.readdir(directory, { withFileTypes: true }); }
      catch (error) { if (error.code === 'ENOENT') entries = []; else throw error; }
      const names = new Set(['session.json', ...entries
        .filter(entry => !entry.isDirectory() && /^\.session-[A-Za-z0-9_-]+\.tmp$/.test(entry.name))
        .map(entry => entry.name)]);
      for (const name of names) {
        // Unlink only known authentication files; never recursively delete the profile directory.
        await fs.unlink(path.join(directory, name)).catch(error => { if (error.code !== 'ENOENT') throw error; });
      }
      this.sessionChecks.delete(id);
      const message = `${platform.name} saved session cleared. Reconnect to use this account again.`;
      this.accountResult = { platform: id, ok: true, message, at: new Date().toISOString() };
      return { cleared: true, platform: id, message };
    } finally { this.busy = null; }
  }
  run(args, module = 'linkedin_automation') {
    return new Promise((resolve, reject) => {
      const child = spawn(this.python, ['-u', '-m', module, ...args], {
        cwd: this.pythonRoot, windowsHide: true, shell: false,
        env: { ...process.env, PYTHONUTF8: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output = (output + chunk.toString()).slice(-20000); });
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal, output }));
    });
  }
  async connect(id, { fresh = false } = {}) {
    const platform = this.platform(id);
    if (!platform?.login) throw new AppError('Login for this platform is coming in a later integration.');
    if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
      throw new AppError(`This server has no display for sign-in. In your MobaXterm SSH tab with X11 forwarding, run: cd ~/socialboss && ./scripts/connect-account.sh ${id}`, 409);
    }
    if (fresh && !['linkedin', 'x'].includes(id)) throw new AppError('Switch account is available for LinkedIn and X only.');
    if (this.busy) throw new AppError('Wait for the current browser task to finish.', 409);
    // A saved session that Windows cannot read must not block reconnection.
    // LinkedIn also needs a clean sign-in for an expired or missing session.
    if (!fresh) {
      const account = (await this.accounts()).find(item => item.id === id);
      fresh = id === 'linkedin' ? account?.session !== 'saved' : account?.session === 'invalid';
      if (this.busy) throw new AppError('Wait for the current browser task to finish.', 409);
    }
    this.busy = { type: 'login', platform: id, fresh, startedAt: new Date().toISOString() };
    this.accountResult = null;
    void this.run(['login', '--platform', id, '--browser', this.browser, '--profile-dir', platform.sessionDirectory,
      ...(id === 'facebook' ? ['--facebook-page-url', FACEBOOK_PAGE_URL] : []),
      ...(id === 'linkedin' ? ['--linkedin-company-url', LINKEDIN_COMPANY_URL] : []),
      ...(id === 'x' ? ['--x-expected-handle', X_PROFILE_HANDLE] : []),
      ...(fresh ? ['--fresh-login'] : []),
      '--close-on-success', '--no-keep-open-on-error']).then(result => {
      const detail = (result.output || '').split(/\r?\n/).filter(line => /ERROR/.test(line)).at(-1)?.replace(/^.*?ERROR\s*/, '');
      this.accountResult = { platform: id, ok: result.code === 0, at: new Date().toISOString(),
        message: result.code === 0 ? `${platform.name} login verified and session saved.`
          : (detail || `${platform.name} login was not completed. Reconnect and finish any verification in the browser.`).slice(0, 700) };
    }).catch(() => {
      this.accountResult = { platform: id, ok: false, message: 'Could not start the login browser. Check the Python environment.', at: new Date().toISOString() };
    }).finally(() => { this.busy = null; });
    return { started: true };
  }
  async publish(post, folder) {
    const platform = this.platform(post.platform);
    if (!platform?.publishing) throw new AppError('Publishing is not available for this platform.');
    const story = post.placement === 'story';
    const browserPlatform = story ? this.platform('facebook') : platform;
    const hash = createHash('sha256');
    if (story) hash.update(`story\0${post.platform}\0`);
    hash.update(post.text.trim()).update('\0');
    const attachments = post.video ? [post.video] : post.images;
    for (const [index, name] of attachments.entries()) {
      if (index) hash.update('\0');
      for await (const chunk of createReadStream(path.join(folder, name))) hash.update(chunk);
    }
    const receiptPath = path.join(browserPlatform.sessionDirectory, 'publications', `${hash.digest('hex')}.json`);
    const receipt = async () => {
      try { return JSON.parse(await fs.readFile(receiptPath, 'utf8')); }
      catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    };
    let recorded = await receipt();
    if (recorded?.status === 'published') return { status: 'published', postUrl: recorded.post_url, publishedAt: recorded.published_at };
    if (recorded) return { status: 'needs_attention', error: `A previous attempt has an uncertain outcome. Check ${platform.name}; this post was not submitted again.` };
    const result = await this.run(['start-post', '--platform', browserPlatform.id, '--browser', this.browser, '--headless', '--profile-dir', browserPlatform.sessionDirectory,
      ...(!story && browserPlatform.id === 'facebook' ? ['--facebook-page-url', FACEBOOK_PAGE_URL] : []),
      ...(browserPlatform.id === 'linkedin' ? ['--linkedin-company-url', LINKEDIN_COMPANY_URL] : []),
      ...(browserPlatform.id === 'x' ? ['--x-expected-handle', X_PROFILE_HANDLE] : []),
      '--post-file', path.join(folder, 'post.json'), '--publish', '--close-on-success', '--no-keep-open-on-error']);
    recorded = await receipt();
    if (recorded?.status === 'published') return { status: 'published', postUrl: recorded.post_url, publishedAt: recorded.published_at };
    const lines = (result.output || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const detail = lines.filter(line => /ERROR/.test(line)).at(-1)?.replace(/^.*?ERROR\s*/, '')
      || lines.filter(line => !/Session directory:/.test(line)).at(-1)
      || `${platform.name} browser exited ${result.signal ? `on ${result.signal}` : `with code ${result.code}`}.`;
    if (recorded || result.code === 0) return { status: 'needs_attention', error: (detail || `Publication could not be confirmed. Check ${platform.name} before retrying.`).slice(0, 700) };
    return { status: 'failed', error: (detail || 'The post was not published. Check your saved login and try again.').slice(0, 700) };
  }
  async verifyPublication(post, folder, { prepareRetry = false } = {}) {
    const platform = this.platform(post.platform);
    if (!platform || !['x', 'facebook'].includes(post.platform) || post.status !== 'needs_attention'
        || (prepareRetry && post.platform !== 'x')) throw new AppError('This publication cannot be checked.', 409);
    if (this.busy) throw new AppError('Wait for the current browser task to finish.', 409);
    this.busy = { type: 'verify-publication', platform: post.platform, postId: post.id };
    const resultFile = path.join(folder, `.verify-${randomUUID()}.json`);
    try {
      const account = (await this.accounts()).find(account => account.id === post.platform);
      if (account?.session !== 'saved') throw new AppError(`Reconnect ${platform.name} in Accounts before checking this post.`);
      const args = ['--profile-dir', platform.sessionDirectory, '--post-file', path.join(folder, 'post.json'), '--result-file', resultFile];
      if (post.platform === 'facebook') args.push('--facebook-page-url', FACEBOOK_PAGE_URL);
      if (prepareRetry) args.push('--prepare-retry');
      const result = await this.run(args, `linkedin_automation.${post.platform}_verify_cli`);
      if (result.code !== 0) return { status: 'inconclusive' };
      const output = JSON.parse(await fs.readFile(resultFile, 'utf8'));
      if (output.status === 'published') {
        const pattern = post.platform === 'x'
          ? /^https:\/\/x\.com\/[A-Za-z0-9_]+\/status\/\d+$/
          : /^https:\/\/www\.facebook\.com\/(?:(?:[^/?#]+\/posts\/[A-Za-z0-9]+|reel\/\d+)\/?|(?:permalink|story)\.php\?story_fbid=[^&#]+&id=[^&#]+)$/;
        if (!pattern.test(output.post_url || '') || !Number.isFinite(Date.parse(output.published_at))) return { status: 'inconclusive' };
        return { status: 'published', postUrl: output.post_url, publishedAt: output.published_at };
      }
      return { status: output.status === 'not_found' || (prepareRetry && output.status === 'retry_prepared') ? output.status : 'inconclusive' };
    } finally { await fs.unlink(resultFile).catch(() => {}); this.busy = null; }
  }
  async recoverInstagramLink(post, folder) {
    if (this.busy) throw new AppError('Wait for the current browser task to finish.', 409);
    this.busy = { type: 'recover-post-link', platform: 'instagram', postId: post.id };
    try {
      const account = (await this.accounts()).find(account => account.id === 'instagram');
      if (account?.session !== 'saved') throw new AppError('Reconnect Instagram in Accounts before recovering the link.');
      const result = await this.run([
        '--profile-dir', this.platform('instagram').sessionDirectory,
        '--post-file', path.join(folder, 'post.json'),
      ], 'linkedin_automation.instagram_link_cli');
      const link = result.output.trim();
      const pattern = post.video ? /^https:\/\/www\.instagram\.com\/reel\/[A-Za-z0-9_-]+\/$/
        : /^https:\/\/www\.instagram\.com\/p\/[A-Za-z0-9_-]+\/$/;
      if (result.code !== 0 || !pattern.test(link)) {
        throw new AppError('Could not verify a matching post on your Instagram profile. Check your connection and try again.', 422);
      }
      return link;
    } finally { this.busy = null; }
  }
}

export class Scheduler {
  constructor(store, automation, interval = 5000) { Object.assign(this, { store, automation, interval }); this.ticking = false; }
  start() {
    if (this.timer) return;
    const run = () => this.tick().catch(error => console.error('Scheduler:', error.message));
    this.timer = setInterval(run, this.interval); this.timer.unref(); void run();
  }
  stop() { clearInterval(this.timer); this.timer = undefined; }
  async tick(now = Date.now()) {
    if (this.ticking || this.automation.busy) return;
    this.ticking = true;
    // Reserve the browser before awaiting disk I/O so login cannot race a publish.
    this.automation.busy = { type: 'checking' };
    let post;
    try {
      const readyPlatforms = (await this.automation.accounts())
        .filter(account => account.publishing && account.session === 'saved').map(account => account.id);
      post = await this.store.claimNext(now, readyPlatforms);
      if (!post) return;
      this.automation.busy = { type: 'publishing', platform: post.platform, postId: post.id };
      const result = await this.automation.publish(post, this.store.within(post.folder));
      await this.store.setStatus(post.id, result.status, result);
    } catch (error) {
      console.error('Post processing failed:', error.message);
      if (post) await this.store.setStatus(post.id, 'needs_attention', { error: 'Processing was interrupted. Review this post before trying again.' });
    } finally { this.ticking = false; this.automation.busy = null; }
  }
}
