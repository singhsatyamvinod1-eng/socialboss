// Isolated fixture: no browser automation or real account access is possible here.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApplication } from '../server.js';
import { platforms } from '../lib/platforms.js';
import { DashboardAccess } from '../lib/dashboard-access.js';
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-ui-test-'));
const savedSessions = new Set(['linkedin', 'instagram']);
const targetProfiles = {
  instagram: { name: '@idsspl_official', url: 'https://www.instagram.com/idsspl_official/' },
};
const automation = { busy: null, accountResult: null,
  async accounts() { return platforms.map(({ id, name, login, publishing }) => ({ id, name, login, publishing,
    session: login ? savedSessions.has(id) ? 'saved' : 'missing' : 'coming_soon',
    hasSavedSession: login && savedSessions.has(id), lastSaved: null, targetPage: targetProfiles[id] })); },
  async connect() { return { started: true }; },
  async clearSession(id) {
    if (!['linkedin', 'instagram'].includes(id)) throw new Error('Unexpected account in test fixture.');
    savedSessions.delete(id);
    return { cleared: true, platform: id, message: 'Saved session cleared. Reconnect to use this account again.' };
  },
  async publish() { throw new Error('Real publishing is disabled in UI tests.'); },
};
const phoneTest = process.env.SOCIALBOSS_UI_PHONE_TEST === '1';
const phoneStorage = { saved: null, read() { return this.saved; }, write(_, value) { this.saved = value; } };
const app = await createApplication(root, { automation, schedulerEnabled: false, offlineByDefault: false,
  ...(phoneTest ? { phoneOrigin: 'https://socialboss-test.example.ts.net',
    phoneAccess: new DashboardAccess(phoneStorage, 'phone-test') } : {}) });
console.log(JSON.stringify({ url: await app.start(Number(process.argv[2] || 4320)), root }));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void app.close().then(() => process.exit(0)); });
