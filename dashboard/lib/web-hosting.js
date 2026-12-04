import fs from 'node:fs/promises';
import path from 'node:path';

export async function readWebHosting(projectRoot) {
  let value;
  try { value = JSON.parse(await fs.readFile(path.join(projectRoot, '.socialboss-hosting.json'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  const url = new URL(value.dashboardUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('The hosted dashboard must use an HTTPS origin.');
  }
  if (value.browser !== undefined && value.browser !== 'chrome') {
    throw new Error('Choose Chrome or omit the browser setting for the hosted dashboard.');
  }
  return { dashboardUrl: url.origin, browser: value.browser };
}
