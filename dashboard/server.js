import { Engagement } from './lib/engagement.js';
import { Ollama } from './lib/ollama.js';
import { FeedReplies } from './lib/feed-replies.js';
import { FollowupReplies } from './lib/followup-replies.js';
import { CommentHistory } from './lib/comment-history.js';
import { OutlookAccount } from './lib/outlook.js';
import { XAuthorization, xCallback, xFlowCookie } from './lib/x-authorization.js';
import { SocialAnalytics } from './lib/social-analytics.js';
import { LiveAnalytics } from './lib/live-analytics.js';
import { ContentBackup, maxBackupBytes } from './lib/backup.js';
import { SocialAssistant } from './lib/assistant.js';
import { AssistantProvider } from './lib/ai-provider.js';
import http from 'node:http';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { maxVideoBytes, PostStore, writeJson } from './lib/store.js';
import { Automation, Scheduler } from './lib/automation.js';
import { AppError, privateData, timezone } from './lib/platforms.js';
import { ProtectedStorage } from './lib/protected-storage.js';
import { DashboardAccess } from './lib/dashboard-access.js';
import { readWebHosting } from './lib/web-hosting.js';
import { readPhoneAccess } from './lib/phone-access.js';
import { resetLocalData } from './reset-local-data.js';

const directory = path.dirname(fileURLToPath(import.meta.url));
const publicRoot = path.join(directory, 'public');
const assets = new Map([['/', 'index.html'], ['/app.js', 'app.js'], ['/styles.css', 'styles.css'], ['/favicon.svg', 'favicon.svg'], ['/socialboss-brand.png', 'socialboss-brand.png'],
  ['/sculpture-3d.png', 'sculpture-3d.png'], ['/social-studio-3d.png', 'social-studio-3d.png']]);
const contentTypes = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const postBodyLimit = 4 * Math.ceil(maxVideoBytes / 3) + 1024 ** 2;
const internetActions = [
  /^\/api\/accounts\/x\/oauth\/(?:begin|verify)$/,
  /^\/api\/accounts\/(?:linkedin|instagram|facebook|x)\/connect$/,
  /^\/api\/accounts\/outlook\/(?:connect|verify)$/,
  /^\/api\/feed-replies\/(?:start|send-preview)$/,
  /^\/api\/comment-history\/(?:check|[a-f0-9]{64}\/(?:locate|delete))$/,
  /^\/api\/analytics\/sync$/,
  /^\/api\/posts\/[a-f0-9-]+\/(?:engagement|recover-link|verify-publication|prepare-retry)$/,
];

async function readBody(request, limit = 36 * 1024 ** 2) {
  let size = 0;
  const chunks = [];
  if (!request.headers['content-type']?.startsWith('application/json')) throw new AppError('Send JSON data.', 415);
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new AppError('This upload is too large.', 413);
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch { throw new AppError('The request must contain a JSON object.'); }
}

async function serveVideo(request, response, file) {
  const { size } = await fs.stat(file);
  const headers = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' };
  let start = 0, end = size - 1, status = 200;
  if (request.headers.range) {
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range);
    if (range?.[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(end, Number(range[2]));
    } else if (range?.[2]) {
      start = Math.max(0, size - Number(range[2]));
    } else {
      start = size;
    }
    if (start > end) {
      response.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` });
      return response.end();
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  response.writeHead(status, { ...headers, 'Content-Length': end - start + 1 });
  if (request.method === 'HEAD' || size === 0) return response.end();
  const stream = createReadStream(file, { start, end });
  response.on('close', () => stream.destroy());
  stream.on('error', error => response.destroy(error));
  stream.pipe(response);
}

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

async function openSystemBrowser(url, browser) {
  let command = process.platform === 'win32' ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  let args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  if (process.platform === 'win32' && browser === 'chrome') {
    const folders = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
    const choices = folders.map(folder => path.join(folder, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    const available = await Promise.all(choices.map(file => fs.access(file).then(() => file, () => null)));
    command = available.find(Boolean);
    if (!command) throw new AppError('Chrome could not be found on this PC.');
    args = [url];
  }
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: 'ignore', shell: false });
    child.once('spawn', resolve); child.once('error', reject);
  });
}

function outlookCallback(response, ok, message, dashboardUrl = '', provider = 'Outlook') {
  const safe = String(message).replace(/[&<>"']/g, value => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[value]);
  response.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' });
  const returnUrl = (dashboardUrl + '/#accounts').replace(/[&<>"]/g, value => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[value]);
  response.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${provider} · Socialboss</title><link rel="stylesheet" href="/styles.css"><body><main class="details-content"><h1>${provider} ${ok ? 'connected' : 'connection needs attention'}</h1><p>${safe}</p><a class="button primary" href="${returnUrl}">Return to Socialboss Accounts</a></main></body></html>`);
}

async function importWelcome(projectRoot, store) {
  const folder = path.join(projectRoot, 'posts', 'welcome');
  let receipt;
  try { receipt = JSON.parse((await fs.readFile(path.join(folder, 'published.json'), 'utf8')).replace(/^\uFEFF/, '')); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  if (receipt.status !== 'published' || !receipt.post_url || store.list().some(post => post.postUrl === receipt.post_url)) return;
  const hash = createHash('sha256').update(receipt.post_url).digest('hex').slice(0, 32);
  const requestId = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20)}`;
  const [post] = await store.create({ requestId, platforms: ['linkedin'], mode: 'draft', timezone,
    text: (await fs.readFile(path.join(folder, 'caption.txt'), 'utf8')).replace(/^\uFEFF/, ''),
    images: [{ name: 'welcome.png', data: (await fs.readFile(path.join(folder, 'welcome.png'))).toString('base64') }],
  }, Date.parse(receipt.published_at));
  await store.setStatus(post.id, 'published', { postUrl: receipt.post_url, publishedAt: receipt.published_at });
}

async function acquireLock(projectRoot) {
  const file = path.join(projectRoot, '.socialboss-server.json');
  const claim = async () => {
    const handle = await fs.open(file, 'wx');
    try { await handle.writeFile(JSON.stringify({ pid: process.pid })); } finally { await handle.close(); }
  };
  try { await claim(); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    let owner;
    try { owner = JSON.parse(await fs.readFile(file, 'utf8')); } catch { throw new Error('The dashboard lock is unreadable. Check .socialboss-server.json.'); }
    if (!Number.isInteger(owner.pid) || owner.pid < 1) throw new Error('The dashboard lock contains an invalid process ID.');
    let alive = true;
    try { process.kill(owner.pid, 0); } catch (check) { if (check.code === 'ESRCH') alive = false; else throw check; }
    if (alive) {
      const error = new Error('Socialboss is already running for this project. Open http://127.0.0.1:4310');
      error.code = 'SOCIALBOSS_RUNNING';
      throw error;
    }
    await fs.unlink(file);
    await claim();
  }
  return () => fs.unlink(file).catch(() => {});
}

export async function createApplication(projectRoot, {
  automation = new Automation(projectRoot), schedulerEnabled = true, offlineByDefault = true,
  model = new Ollama(), outlook = new OutlookAccount(projectRoot), openExternal = openSystemBrowser,
  xAuth = new XAuthorization(path.join(projectRoot, '.x-oauth')),
  access = null, webHosting = null, phoneOrigin = null, phoneAccess = null,
  assistantProviderStorage, assistantProviderFetch,
} = {}) {
  const store = new PostStore(path.join(projectRoot, 'posts'));
  await store.initialize();
  const token = randomBytes(32).toString('hex');
  const scheduler = new Scheduler(store, automation);
  const commentHistory = new CommentHistory(projectRoot, automation);
  await commentHistory.initialize();
  const socialAnalytics = new SocialAnalytics(projectRoot);
  await socialAnalytics.initialize();
    const liveAnalytics = new LiveAnalytics(projectRoot, store, automation, { collectOwned: true, xAuth });
  await liveAnalytics.initialize();
  const engagement = new Engagement(store, automation, commentHistory);
  const feedReplies = new FeedReplies(projectRoot, automation, model, commentHistory);
  await feedReplies.initialize();
  const assistantProvider = new AssistantProvider(projectRoot, { local: model, protectedStorage: assistantProviderStorage,
    fetcher: assistantProviderFetch, isOffline: () => offline || changingMode || draining });
  await assistantProvider.initialize();
  const assistant = new SocialAssistant(projectRoot, { model: assistantProvider, timezone,
    getPosts: () => store.list(), getAccounts: () => automation.accounts(),
    getReport: () => liveAnalytics.report(socialAnalytics.report({ range: 'all' })),
    getComments: id => engagement.read(id),
    getOwnedPosts: () => liveAnalytics.ownedPosts,
    getBrandContext: () => ({ profileContext: feedReplies.settings.profileContext, tone: feedReplies.settings.tone, ownHandle: feedReplies.settings.ownHandle }),
  });
  await assistant.initialize();
  const networkFile = path.join(projectRoot, '.socialboss-network.json');
  let offline = offlineByDefault;
  try {
    const saved = JSON.parse(await fs.readFile(networkFile, 'utf8'));
    offline = saved.offline !== false;
  } catch (error) {
    if (error.code !== 'ENOENT') offline = true;
  }
  let changingMode = false;
  let internetRequests = 0;
  let releaseLock;
  let draining = false;
  const followupModel = new Ollama();
  followupModel.request = (...args) => assistantProvider.request(...args);
  const followups = new FollowupReplies(commentHistory, feedReplies, followupModel,
    { isOnline: () => !offline && !changingMode && !draining });
  await followups.initialize();
  const backup = new ContentBackup(projectRoot, {
    isOffline: () => offline,
    isIdle: () => !changingMode && !draining && !internetRequests && !automation.busy && !outlook.working &&
      !feedReplies.task && !feedReplies.autoTicking && !followups.task && !commentHistory.task && !liveAnalytics.task && !liveAnalytics.autoTicking && !assistant.busy && !assistantProvider.busy,
    reserve: () => {
      automation.busy = { type: 'backup', startedAt: new Date().toISOString() };
      return () => { automation.busy = null; };
    },
    existingPostIds: () => [...store.records.keys()],
    settle: () => Promise.all([store.chain, commentHistory.chain, socialAnalytics.tail,
      assistant.tail.catch(() => {}), assistantProvider.tail.catch(() => {})]),
    onRestore: async records => {
      for (const [name, value] of records) {
        if (name.startsWith('posts/') && name.endsWith('/post.json')) store.records.set(value.id, value);
        else if (name.startsWith('comment-history/entries/')) commentHistory.entries.set(value.id, value);
      }
      if (records.has('comment-history/state.json')) commentHistory.meta = { ...commentHistory.meta, ...records.get('comment-history/state.json') };
      if (records.has('analytics/social-metrics.json')) socialAnalytics.records = records.get('analytics/social-metrics.json').records;
      if (records.has('analytics/post-metrics.json')) {
        liveAnalytics.samples = records.get('analytics/post-metrics.json').samples;
        liveAnalytics.revision = records.get('analytics/post-metrics.json').revision;
      }
      if (records.has('analytics/owned-posts.json')) liveAnalytics.ownedPosts = records.get('analytics/owned-posts.json').posts;
      if (records.has('analytics/owned-cursors.json')) liveAnalytics.ownedCursors = records.get('analytics/owned-cursors.json');
      if (records.has('analytics/auto-sync.json')) liveAnalytics.auto = { ...liveAnalytics.auto, ...records.get('analytics/auto-sync.json') };
      if (records.has('feed-replies/settings.json')) feedReplies.settings = { ...feedReplies.settings, ...records.get('feed-replies/settings.json') };
      if (records.has('feed-replies/last-run.json')) feedReplies.current = records.get('feed-replies/last-run.json');
      if (records.has('.assistant/brand.json')) assistant.restoreBrand(records.get('.assistant/brand.json'));
      if (records.has('.assistant/prompts.json')) assistant.restorePrompts(records.get('.assistant/prompts.json'));
      await followups.initialize();
    },
  });
  const dto = post => ({ ...post, media: post.media.map(item => ({ ...item,
    url: `/api/posts/${encodeURIComponent(post.id)}/media/${encodeURIComponent(item.filename)}` })) });

  const server = http.createServer(async (request, response) => {
    let internetRequest = false;
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('X-DNS-Prefetch-Control', 'off');
    response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const port = server.address().port;
      const phoneHost = phoneOrigin ? new URL(phoneOrigin).host : null;
      const allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`, phoneHost].filter(Boolean);
      if (!allowedHosts.includes(request.headers.host)) throw new AppError('Invalid host.', 403);
      const phoneRequest = request.headers.host === phoneHost;
      const origin = phoneRequest ? phoneOrigin : `http://${request.headers.host}`;
      const remoteOrigin = webHosting?.dashboardUrl;
      const remote = Boolean(remoteOrigin && request.headers.origin === remoteOrigin);
      if (request.headers.origin && request.headers.origin !== origin && !remote) throw new AppError('Invalid origin.', 403);
      if (remote) {
        response.setHeader('Access-Control-Allow-Origin', remoteOrigin);
        response.setHeader('Vary', 'Origin');
        response.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      }
      if (request.method === 'OPTIONS' && remote) {
        response.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS');
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Socialboss-Token');
        response.writeHead(204);
        return response.end();
      }
      if (draining && !['GET', 'HEAD'].includes(request.method)) throw new AppError('Socialboss is applying an update. Please try again shortly.', 503);
      const url = new URL(request.url, origin);
      const route = url.pathname;
      const xReturn = request.method === 'GET' && route === new URL(xCallback).pathname;
      const outlookReturn = request.method === 'GET' && route === '/' &&
        ['state', 'code', 'error'].some(key => url.searchParams.has(key));
      if (request.method === 'POST' && route === '/api/unlock') {
        if (phoneRequest) throw new AppError('Use the phone pairing code to unlock Socialboss.', 403);
        if (!access) return json(response, 200, { unlocked: true });
        if (!remote && (request.headers.origin !== origin || request.headers['sec-fetch-site'] === 'cross-site')) throw new AppError('Invalid origin.', 403);
        const body = await readBody(request, 512);
        const cookie = access.unlock(body.ticket);
        if (!cookie) throw new AppError('Open Socialboss from its launcher to unlock it.', 401);
        if (!remote) response.setHeader('Set-Cookie', cookie);
        return json(response, 200, { unlocked: true, ...(remote ? { accessToken: cookie.split(';')[0].slice('socialboss_access='.length) } : {}) });
      }
      if (request.method === 'POST' && route === '/api/phone-pair') {
        if (!phoneRequest || !phoneAccess || request.headers.origin !== phoneOrigin ||
            request.headers['sec-fetch-site'] === 'cross-site') throw new AppError('Phone pairing is unavailable.', 403);
        const body = await readBody(request, 512);
        const cookie = phoneAccess.pairPhone(body.code);
        if (!cookie) throw new AppError('That phone code is invalid or expired. Generate a new code on the PC.', 401);
        response.setHeader('Set-Cookie', cookie);
        return json(response, 200, { unlocked: true });
      }
      const publicAsset = request.method === 'GET' && assets.has(route);
      // The localhost callback is independently authenticated with OAuth state and PKCE.
      const pendingOutlookReturn = outlookReturn && Boolean(outlook.pending);
      if (phoneRequest && !publicAsset && !phoneAccess?.allows(request)) {
        throw new AppError('Enter the code shown on your PC to unlock Socialboss.', 401);
      }
      if (access && !publicAsset && !pendingOutlookReturn && !access.allows(request) && !access.allowsMedia(request, url)) {
        throw new AppError('Open Socialboss from its launcher to unlock it.', 401);
      }
      if (!['GET', 'HEAD'].includes(request.method) && request.headers['x-socialboss-token'] !== token) {
        throw new AppError('Refresh the dashboard and try again.', 403);
      }
      if (backup.busy && route.startsWith('/api/')) throw new AppError('A backup operation is in progress. Try again shortly.', 409);
      if (request.method === 'GET' && route === '/api/backup/export') {
        const archive = await backup.export();
        response.setHeader('Content-Disposition', `attachment; filename="socialboss-backup-${archive.createdAt.slice(0, 10)}.json"`);
        return json(response, 200, archive);
      }
      if (request.method === 'POST' && route === '/api/backup/preview') {
        const body = await readBody(request, maxBackupBytes + 1024);
        return json(response, 200, await backup.preview(body.backup));
      }
      if (request.method === 'POST' && route === '/api/backup/restore') {
        const body = await readBody(request, maxBackupBytes + 1024);
        if (feedReplies.settings.autoEnabled || followups.settings.enabled || liveAnalytics.auto.enabled) throw new AppError('Turn off automatic replies, follow-up replies and analytics collection before restoring a backup.', 409);
        return json(response, 200, await backup.restore(body.backup, { confirm: body.confirm }));
      }
      if (request.method === 'POST' && route === '/api/phone-code') {
        if (!phoneOrigin || !phoneAccess || phoneRequest) throw new AppError('Phone setup is unavailable on this device.', 403);
        return json(response, 200, { ...phoneAccess.createPhoneCode(), url: phoneOrigin });
      }
      if (request.method === 'POST' && route === '/api/phone-revoke') {
        if (!phoneOrigin || !phoneAccess || phoneRequest) throw new AppError('Phone setup is unavailable on this device.', 403);
        await phoneAccess.revokePhoneSessions();
        return json(response, 200, { revoked: true });
      }
      if (xReturn || outlookReturn || (request.method === 'POST' && internetActions.some(pattern => pattern.test(route)))) {
        if (offline || changingMode || draining) throw new AppError('Offline mode is on. Live account actions need internet.', 503);
        internetRequests++;
        internetRequest = true;
      }
      if (request.method === 'POST' && route === '/api/network-mode') {
        const body = await readBody(request);
        if (typeof body.offline !== 'boolean') throw new AppError('Choose offline or online mode.');
        if (changingMode) throw new AppError('Wait for the mode change to finish.', 409);
        if (body.offline === offline) return json(response, 200, { offline });
        if (body.offline && (internetRequests || automation.busy || outlook.working || followups.task || commentHistory.task || liveAnalytics.task)) {
          throw new AppError('Wait for the current account task to finish before switching offline.', 409);
        }
        changingMode = true;
        if (body.offline) assistantProvider.cancel('The AI request stopped because offline mode is being enabled.', 503);
        try {
        if (body.offline) { scheduler.stop(); feedReplies.stopAuto(); followups.stopAuto(); liveAnalytics.stopAuto(); await feedReplies.stop(); }
          await writeJson(networkFile, { offline: body.offline });
          offline = body.offline;
          if (offline) outlook.cancel();
        } finally {
          changingMode = false;
          if (!offline && schedulerEnabled && !draining) { scheduler.start(); followups.startAuto(); feedReplies.startAuto(); liveAnalytics.startAuto(); }
        }
        return json(response, 200, { offline });
      }
      if (request.method === 'GET' && route === '/api/state') {
        return json(response, 200, { token, timezone, offline, storageRoot: store.root,
          ...(remote && access ? { mediaAccess: access.mediaGrant(request) } : {}),
          features: { assistant: true, backup: true, clearSession: true, importXCookies: true, terminalSocialLogin: process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY, engagement: true, feedReplies: true, commentHistory: true, followupReplies: true, locateComment: true, outlook: true, analytics: true, liveAnalytics: true, autoAnalytics: true, verifyXPublication: true, verifyFacebookPublication: true, phoneAccess: Boolean(phoneOrigin) },
          commentHistory: commentHistory.state(), followups: followups.state(),
          analytics: { ...socialAnalytics.state(), ...liveAnalytics.state() },
          feedReplies: feedReplies.state(),
          feedSettings: feedReplies.settings,
          accounts: [...(await automation.accounts()).map(account => account.id === 'x' ? { ...account, oauth: xAuth.status() } : account), outlook.account()], posts: store.list().map(dto),
          worker: automation.busy?.type === 'checking' ? null : automation.busy,
          phoneUrl: phoneOrigin,
          accountResult: automation.accountResult, scheduler: !schedulerEnabled ? 'disabled' : offline ? 'paused' : 'running' });
      }
      if (xReturn) {
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('Referrer-Policy', 'no-referrer');
        const cookie = request.headers.cookie?.split(/;\s*/).find(item => item.startsWith(xFlowCookie + '='))?.slice(xFlowCookie.length + 1);
        try {
          await xAuth.finish(url.searchParams, cookie);
          response.writeHead(303, { Location: '/#accounts', 'Set-Cookie': xFlowCookie + '=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0' });
          return response.end();
        } catch (error) {
          return outlookCallback(response, false, error.status ? error.message : 'Could not save the connection. Try again in Accounts.', '', 'X');
        }
      }
      if (request.method === 'POST' && route === '/api/accounts/x/oauth/begin') {
        const { credentials } = await readBody(request, 4096);
        const flow = await xAuth.begin(credentials);
        response.setHeader('Set-Cookie', xFlowCookie + '=' + flow.cookie + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600');
        return json(response, 200, { url: flow.url });
      }
      if (request.method === 'POST' && route === '/api/accounts/x/oauth/verify') {
        await xAuth.verify();
        return json(response, 200, xAuth.status());
      }
      if (request.method === 'POST' && route === '/api/accounts/x/oauth/disconnect') {
        const body = await readBody(request, 512);
        if (body.confirm !== true) throw new AppError('Confirm disconnecting X first.');
        await xAuth.disconnect();
        return json(response, 200, xAuth.status());
      }
      if (outlookReturn) {
        try {
          const account = await outlook.finish(url.searchParams);
          automation.accountResult = { at: new Date().toISOString(), platform: 'outlook', ok: true, message: `Outlook connected: ${account.email}` };
          return outlookCallback(response, true, `Connected ${account.email}. You can return to Socialboss.`, webHosting?.dashboardUrl);
        } catch (error) {
          const message = error.status ? error.message : 'Could not save the Outlook connection. Try again in Accounts.';
          automation.accountResult = { at: new Date().toISOString(), platform: 'outlook', ok: false, message };
          return outlookCallback(response, false, message, webHosting?.dashboardUrl);
        }
      }
      const outlookRoute = route.match(/^\/api\/accounts\/outlook\/(configure|connect|verify|cancel|disconnect)$/);
      if (request.method === 'POST' && outlookRoute) {
        const body = await readBody(request);
        const action = outlookRoute[1];
        if (action === 'configure') return json(response, 200, await outlook.configure(body.credentials));
        if (action === 'connect') {
          const result = outlook.begin(`http://127.0.0.1:${port}`);
          try { await openExternal(result.authorizationUrl); }
          catch { outlook.cancel(); throw new AppError('Could not open Microsoft sign-in in your default browser. Try again.', 502); }
          return json(response, 202, { started: true, expiresAt: result.expiresAt });
        }
        if (action === 'cancel') return json(response, 200, outlook.cancel());
        if (action === 'disconnect') {
          if (body.confirm !== true) throw new AppError('Confirm disconnecting Outlook first.');
          return json(response, 200, await outlook.disconnect());
        }
        const account = await outlook.verify();
        automation.accountResult = { at: new Date().toISOString(), platform: 'outlook', ok: true, message: `Outlook connection verified: ${account.email}` };
        return json(response, 200, account);
      }
      if (request.method === 'POST' && route === '/api/posts') {
        return json(response, 201, { posts: (await store.create(await readBody(request, postBodyLimit))).map(dto) });
      }
      const engagementRoute = route.match(/^\/api\/posts\/([a-f0-9-]+)\/engagement$/);
      if (request.method === 'GET' && route === '/api/assistant') return json(response, 200, await assistant.view());
      if (request.method === 'GET' && route === '/api/assistant/provider') return json(response, 200, assistantProvider.state());
      if (request.method === 'PUT' && route === '/api/assistant/provider') return json(response, 200, await assistantProvider.configure(await readBody(request, 4096)));
      if (request.method === 'DELETE' && route === '/api/assistant/provider/key') return json(response, 200, await assistantProvider.removeKey());
      if (request.method === 'POST' && route === '/api/assistant/provider/test') {
        const body = await readBody(request, 512);
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) throw new AppError('The AI connection test does not accept workspace content.');
        const cancel = () => { if (!response.writableEnded) assistantProvider.cancel('The AI request was cancelled.', 409); };
        response.once('close', cancel);
        try { return json(response, 200, await assistantProvider.test()); }
        finally { response.off('close', cancel); }
      }
      if (request.method === 'PUT' && route === '/api/assistant/brand') return json(response, 200, await assistant.saveBrand(await readBody(request, 32_768)));
      if (request.method === 'POST' && route === '/api/assistant/chat') {
        const body = await readBody(request, 80_000);
        const cancel = () => { if (!response.writableEnded) assistantProvider.cancel('The AI request was cancelled.', 409); };
        response.once('close', cancel);
        try { return json(response, 200, await assistant.chat(body)); }
        finally { response.off('close', cancel); }
      }
      if (request.method === 'POST' && route === '/api/assistant/prompts') return json(response, 201, await assistant.savePrompt(await readBody(request, 16_384)));
      const assistantPrompt = route.match(/^\/api\/assistant\/prompts\/([a-f0-9-]+)$/);
      if (request.method === 'DELETE' && assistantPrompt) return json(response, 200, await assistant.deletePrompt(assistantPrompt[1]));
      if (request.method === 'GET' && route === '/api/ai/status') return json(response, 200, await model.status());
      if (request.method === 'POST' && route === '/api/ai/reply') return json(response, 200, await model.reply(await readBody(request)));
      if (request.method === 'POST' && route === '/api/feed-replies/start') return json(response, 202, await feedReplies.start(await readBody(request)));
      if (request.method === 'POST' && route === '/api/feed-replies/send-preview') return json(response, 200, await feedReplies.sendPreview(await readBody(request)));
      if (request.method === 'POST' && route === '/api/feed-replies/settings') {
        const body = await readBody(request);
        return json(response, 200, await feedReplies.configure(body.hashtags, body));
      }
      if (request.method === 'POST' && route === '/api/feed-replies/stop') return json(response, 200, await feedReplies.stop());
      if (request.method === 'POST' && route === '/api/comment-history/check') {
        const body = await readBody(request);
        return json(response, 202, await commentHistory.startCheck({ automatic: body.automatic === true }));
      }
      if (request.method === 'POST' && route === '/api/comment-history/followups/settings') {
        return json(response, 200, await followups.configure(await readBody(request)));
      }
      if (request.method === 'GET' && route === '/api/comment-history/export') {
        response.setHeader('Content-Disposition', 'attachment; filename="socialboss-comment-history.json"');
        return json(response, 200, await commentHistory.export());
      }
      if (request.method === 'GET' && route === '/api/analytics') {
        return json(response, 200, liveAnalytics.report(socialAnalytics.report(Object.fromEntries(url.searchParams))));
      }
      if (request.method === 'GET' && route === '/api/analytics/export') {
        response.setHeader('Content-Disposition', 'attachment; filename="socialboss-analytics.json"');
        return json(response, 200, liveAnalytics.report(socialAnalytics.report(Object.fromEntries(url.searchParams))));
      }
      if (request.method === 'GET' && route === '/api/analytics/collection-history') {
        const file = path.join(projectRoot, 'analytics', 'collection-history.jsonl');
        let contents;
        try { contents = await fs.readFile(file); }
        catch (error) { if (error.code !== 'ENOENT') throw error; contents = Buffer.alloc(0); }
        response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Content-Disposition': 'attachment; filename="socialboss-analytics-history.jsonl"' });
        return response.end(contents);
      }
      if (request.method === 'POST' && route === '/api/analytics/sync') return json(response, 202, await liveAnalytics.start(socialAnalytics.report(await readBody(request))));
      if (request.method === 'POST' && route === '/api/analytics/auto') return json(response, 200, await liveAnalytics.configureAuto((await readBody(request)).enabled));
      if (request.method === 'GET' && route === '/api/analytics/template') {
        const csv = socialAnalytics.template(Object.fromEntries(url.searchParams));
        response.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="socialboss-analytics-template.csv"' });
        return response.end(csv);
      }
      if (request.method === 'POST' && route === '/api/analytics/import') return json(response, 200, await socialAnalytics.import(await readBody(request)));
      const commentAction = route.match(/^\/api\/comment-history\/([a-f0-9]{64})\/(locate|delete)$/);
      if (request.method === 'POST' && commentAction) {
        if (commentAction[2] === 'locate') {
          const result = await commentHistory.locate(commentAction[1]);
          if (result.status === 'found') await feedReplies.reconcileLocated(commentAction[1]);
          return json(response, 200, result);
        }
        if ((await readBody(request)).confirm !== true) throw new AppError('Confirm deleting the Instagram comment first.');
        return json(response, 200, await commentHistory.delete(commentAction[1]));
      }
      if (engagementRoute) {
        if (request.method === 'GET') return json(response, 200, await engagement.read(engagementRoute[1]));
        if (request.method === 'POST') return json(response, 200, await engagement.perform(engagementRoute[1], await readBody(request)));
      }
      const postRoute = route.match(/^\/api\/posts\/([a-f0-9-]+)(?:\/(cancel|delete|json|media|verify-publication|prepare-retry|recover-link)(?:\/([^/]+))?)?$/);
      if (postRoute) {
        const [, id, action, filename] = postRoute;
        if (request.method === 'PATCH' && !action) return json(response, 200, { post: dto(await store.update(id, await readBody(request, postBodyLimit))) });
        if (request.method === 'POST' && action === 'cancel') return json(response, 200, { post: dto(await store.cancel(id)) });
        if (request.method === 'POST' && action === 'delete' && !filename) {
          if ((await readBody(request)).confirm !== true) throw new AppError('Confirm deleting the saved post first.');
          return json(response, 200, { deleted: await store.remove(id) });
        }
        const post = store.get(id);
        if (request.method === 'POST' && action === 'recover-link' && !filename) {
          if (post.platform !== 'instagram' || post.status !== 'published') throw new AppError('Only a published Instagram post can use link recovery.', 409);
          if (post.postUrl) return json(response, 200, { post: dto(post) });
          const postUrl = await automation.recoverInstagramLink(post, store.within(post.folder));
          return json(response, 200, { post: dto(await store.setStatus(id, 'published', { postUrl })) });
        }
        if (request.method === 'POST' && ['verify-publication', 'prepare-retry'].includes(action) && !filename) {
          const prepareRetry = action === 'prepare-retry';
          if (!['x', 'facebook'].includes(post.platform) || post.status !== 'needs_attention'
              || (prepareRetry && post.platform !== 'x')) throw new AppError('This publication cannot be checked.', 409);
          if (prepareRetry && ((await readBody(request)).confirm !== true || post.publicationCheck?.status !== 'not_found')) {
            throw new AppError('Check X for the post and confirm before preparing a retry.', 409);
          }
          const result = await automation.verifyPublication(post, store.within(post.folder), { prepareRetry });
          const submissionError = post.publicationCheck ? post.publicationCheck.submissionError : post.error;
          const publicationCheck = { status: result.status, checkedAt: new Date().toISOString(), ...(submissionError ? { submissionError } : {}) };
          if (result.status === 'published') {
            return json(response, 200, { status: result.status, post: dto(await store.setStatus(id, 'published', {
              postUrl: result.postUrl, publishedAt: result.publishedAt, error: null, publicationCheck })) });
          }
          if (result.status === 'retry_prepared') {
            return json(response, 200, { status: result.status, post: dto(await store.setStatus(id, 'draft', {
              mode: 'draft', scheduledAt: null, error: null, publicationCheck,
              lastFailure: post.error ? { error: post.error, failedAt: post.updatedAt } : post.lastFailure || null })) });
          }
          const error = post.platform === 'facebook' ? 'Could not yet verify this post on Facebook. You can check again from Post details.'
            : result.status === 'not_found'
            ? 'No matching post appeared on your X profile. Review your profile before preparing another attempt.'
            : 'Could not verify this attempt on X. It will stay on hold to avoid a duplicate.';
          return json(response, 200, { status: result.status, post: dto(await store.setStatus(id, 'needs_attention', { error, publicationCheck })) });
        }
        if (request.method === 'GET' && action === 'json') {
          response.setHeader('Content-Disposition', `attachment; filename="${post.id}-${post.platform}.json"`);
          return json(response, 200, post);
        }
        if (['GET', 'HEAD'].includes(request.method) && action === 'media') {
          const name = decodeURIComponent(filename || '');
          const attachment = post.media.find(item => item.filename === name);
          if (path.basename(name) !== name || !attachment) throw new AppError('Attachment not found.', 404);
          const file = store.within(`${post.folder}/media/${name}`);
          if (attachment.kind === 'video') return await serveVideo(request, response, file);
          const data = await fs.readFile(file);
          response.writeHead(200, { 'Content-Type': contentTypes[path.extname(name)] || 'application/octet-stream', 'Content-Length': data.length });
          return response.end(request.method === 'HEAD' ? undefined : data);
        }
      }
      if (request.method === 'POST' && route === '/api/accounts/x/import-cookies') {
        return json(response, 200, await automation.importXCookies((await readBody(request)).cookies));
      }
      const accountRoute = route.match(/^\/api\/accounts\/(linkedin|instagram|facebook|x)\/(connect|connect-fresh|clear-session)$/);
      if (request.method === 'POST' && accountRoute) {
        if (accountRoute[2] === 'connect') return json(response, 202, await automation.connect(accountRoute[1]));
        if (accountRoute[2] === 'connect-fresh') return json(response, 202, await automation.connect(accountRoute[1], { fresh: true }));
        const body = await readBody(request);
        if (body.confirm !== true) throw new AppError('Confirm clearing the saved session first.');
        return json(response, 200, await automation.clearSession(accountRoute[1]));
      }
      if (publicAsset) {
        const file = assets.get(route);
        response.writeHead(200, { 'Content-Type': contentTypes[path.extname(file)] });
        return response.end(await fs.readFile(path.join(publicRoot, file)));
      }
      throw new AppError('Not found.', 404);
    } catch (error) {
      if (!error.status) console.error(error);
      // Cloudflare replaces origin 502 responses with its own HTML error page.
      // Keep dependency failures as JSON so the dashboard can show the real cause.
      const status = error.status === 502 ? 424 : error.status || 500;
      if (!response.headersSent) json(response, status, { error: error.status ? error.message : 'Something went wrong while saving or reading the post. Check the server window.' });
      else response.end();
    } finally { if (internetRequest) internetRequests--; }
  });
  server.requestTimeout = 60_000;
  return { server, store, automation, scheduler, feedReplies, commentHistory, followups, outlook, assistant, assistantProvider,
    async start(port = 4310) {
      releaseLock = await acquireLock(projectRoot);
      try {
        if (access) await access.initialize();
        if (phoneAccess) await phoneAccess.initialize();
        await outlook.initialize();
        await xAuth.initialize();
        await automation.protectSavedSessions?.();
        await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
        await store.recover();
        await importWelcome(projectRoot, store);
        if (schedulerEnabled && !offline) { scheduler.start(); followups.startAuto(); feedReplies.startAuto(); liveAnalytics.startAuto(); }
        return `http://127.0.0.1:${server.address().port}`;
      } catch (error) { if (server.listening) server.close(); await releaseLock(); throw error; }
    },
    async drain() {
      draining = true;
      followups.stopAuto();
      assistantProvider.cancel('Socialboss is applying an update. Please try again shortly.', 503);
      scheduler.stop();
      feedReplies.stopAuto();
      liveAnalytics.stopAuto();
      await feedReplies.stop();
      while (automation.busy || outlook.working || changingMode || internetRequests) await new Promise(resolve => setTimeout(resolve, 250));
      await liveAnalytics.task;
      await commentHistory.task;
      await followups.task;
      outlook.cancel();
      await store.chain;
      await commentHistory.chain;
      await assistant.tail.catch(() => {});
      await assistantProvider.tail.catch(() => {});
    },
    async close() {
      draining = true;
      followups.stopAuto();
      await followups.task;
      assistantProvider.cancel('Socialboss is closing.', 503);
      await assistantProvider.tail.catch(() => {});
      scheduler.stop();
      feedReplies.stopAuto();
      liveAnalytics.stopAuto();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      if (releaseLock) await releaseLock();
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const projectRoot = path.resolve(process.env.SOCIALBOSS_ROOT || path.join(directory, '..'));
  const storage = new ProtectedStorage(projectRoot);
  const openDashboard = async url => {
    const hosting = await readWebHosting(projectRoot);
    return openSystemBrowser(hosting?.dashboardUrl || url, hosting?.browser);
  };
  try {
    const protectedStorage = process.platform === 'win32' ? storage : null;
    const phoneOrigin = await readPhoneAccess(projectRoot);
    const app = await createApplication(projectRoot, {
      automation: new Automation(projectRoot, { protectedStorage }),
      outlook: new OutlookAccount(projectRoot, { protectedStorage }),
      xAuth: new XAuthorization(path.join(privateData, 'x-oauth'), { protectedStorage }),
      webHosting: await readWebHosting(projectRoot),
      phoneOrigin,
      phoneAccess: phoneOrigin ? new DashboardAccess(storage, path.join(privateData, 'phone-access.json')) : null,
    });
    const url = await app.start(Number(process.env.SOCIALBOSS_PORT || 4310));
    console.log(`\nSocialboss is ready: ${url}\nPosts: ${app.store.root}\nKeep this window open for scheduled posts. Press Ctrl+C to stop.\n`);
    if (process.argv.includes('--open')) void openDashboard(url).catch(error => console.error(error.message));
    let shuttingDown = false;
    const shutdown = async (code) => {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log(code === 75 ? 'Applying backend update after active work finishes…' : 'Finishing active work before stopping…');
      await app.drain();
      await app.close();
      await resetLocalData(projectRoot); // Apply a requested local account reset once.
      process.exitCode = code;
      if (process.connected) process.disconnect();
    };
    process.on('message', message => {
      if (message?.type === 'reload') void shutdown(75);
      if (message?.type === 'stop') void shutdown(0);
    });
    if (process.send) process.send({type:'ready'});
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void shutdown(0); });
  } catch (error) {
    console.error(error.message);
    if (error.code === 'SOCIALBOSS_RUNNING' && process.argv.includes('--open')) {
      try { await openDashboard(`http://127.0.0.1:${Number(process.env.SOCIALBOSS_PORT || 4310)}`); }
      catch (launchError) { console.error(launchError.message); process.exitCode = 1; }
    } else process.exitCode = 1;
  }
}
