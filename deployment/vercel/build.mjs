import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPhoneAccess } from '../../dashboard/lib/phone-access.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const output = path.join(root, 'public');
const source = path.resolve(root, '../../dashboard/public');
const phoneOrigin = await readPhoneAccess(path.resolve(root, '../..'));
await fs.mkdir(output, { recursive: true });
for (const filename of ['index.html', 'app.js', 'styles.css', 'favicon.svg', 'sculpture-3d.png', 'social-studio-3d.png', 'socialboss-brand.png']) {
  await fs.copyFile(path.join(source, filename), path.join(output, filename));
}
const index = await fs.readFile(path.join(output, 'index.html'), 'utf8');
await fs.writeFile(path.join(output, 'index.html'),
  index.replace('<script src="/app.js"></script>', '<script src="/worker-config.js"></script>\n  <script src="/app.js"></script>'));
await fs.writeFile(path.join(output, 'worker-config.js'),
  `window.SOCIALBOSS_WORKER_ORIGIN = "http://127.0.0.1:4310";\n` +
  `window.SOCIALBOSS_PHONE_ORIGIN = ${JSON.stringify(phoneOrigin)};\n`);
const prebuilt = path.join(root, '.vercel', 'output');
await fs.mkdir(path.join(prebuilt, 'static'), { recursive: true });
for (const filename of ['index.html', 'app.js', 'styles.css', 'favicon.svg', 'sculpture-3d.png', 'social-studio-3d.png', 'socialboss-brand.png', 'worker-config.js']) {
  await fs.copyFile(path.join(output, filename), path.join(prebuilt, 'static', filename));
}
const config = JSON.parse(await fs.readFile(path.join(root, 'vercel.json'), 'utf8'));
const headers = Object.fromEntries(config.headers[0].headers.map(({ key, value }) => [key, value]));
await fs.writeFile(path.join(prebuilt, 'config.json'), JSON.stringify({
  version: 3,
  routes: [{ src: '/(.*)', headers, continue: true }, { handle: 'filesystem' }],
}, null, 2) + '\n');
console.log('Prepared the four dashboard assets and the local worker connection.');
