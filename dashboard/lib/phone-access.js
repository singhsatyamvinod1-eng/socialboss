import fs from 'node:fs/promises';
import path from 'node:path';

export async function readPhoneAccess(projectRoot) {
  // A single exact tailnet host is accepted; the local worker stays on loopback.
  let config;
  try { config = JSON.parse(await fs.readFile(path.join(projectRoot, '.socialboss-phone.json'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  const url = new URL(config.origin);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net$/.test(url.hostname) ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Phone access must use this PC’s private Tailscale HTTPS address.');
  }
  return url.origin;
}
