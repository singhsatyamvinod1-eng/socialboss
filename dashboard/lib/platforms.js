import os from 'node:os';
import path from 'node:path';

const localData = process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'state');
const socialbossData = process.platform === 'win32' ? path.join(os.homedir(), 'AppData', 'Local') : localData;
export const privateData = process.env.SOCIALBOSS_PRIVATE_DIR || path.join(socialbossData, 'Socialboss');
const sessionDirectory = (platform, fallback) => process.env.SOCIALBOSS_PRIVATE_DIR
  ? path.join(privateData, 'sessions', platform, 'default') : fallback;
export const platforms = [
  { id: 'linkedin', name: 'LinkedIn', short: 'in', login: true, publishing: true, maxImages: 10,
    authCookie: { name: 'li_at', domain: 'linkedin.com' },
    sessionDirectory: sessionDirectory('linkedin', path.join(localData, 'LinkedInAutomation', 'sessions', 'default')) },
  { id: 'instagram', name: 'Instagram', short: 'ig', login: true, publishing: true, maxImages: 10,
    maxCaptionLength: 2200, minImages: 1, publishFormats: ['png', 'jpg', 'jpeg'],
    authCookie: { name: 'sessionid', domain: 'instagram.com' },
    sessionDirectory: path.join(privateData, 'sessions', 'instagram', 'default') },
  { id: 'facebook', name: 'Facebook', short: 'f', login: true, publishing: true, maxImages: 10,
    maxCaptionLength: 3000, publishFormats: ['png', 'jpg', 'jpeg'],
    authCookie: { name: 'c_user', domain: 'facebook.com' },
    sessionDirectory: path.join(privateData, 'sessions', 'facebook', 'default') },
  { id: 'x', name: 'X', short: 'x', login: true, publishing: true, maxImages: 4,
    maxCaptionLength: 280, maxImageBytes: 5 * 1024 ** 2, publishFormats: ['png', 'jpg', 'jpeg'],
    authCookie: { name: 'auth_token', domain: 'x.com' },
    sessionDirectory: path.join(privateData, 'sessions', 'x', 'default') },
];
export const platformById = id => platforms.find(platform => platform.id === id);
export const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

export function dateInZone(value, zone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(value));
  const part = type => parts.find(item => item.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export class AppError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
