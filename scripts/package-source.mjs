import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'exports', 'socialboss-source');
const directories = [
  'dashboard/lib', 'dashboard/public', 'dashboard/tests',
  'linkedin-automation/src/linkedin_automation', 'linkedin-automation/tests', 'scripts',
];
const files = [
  '.gitignore', 'GITHUB-SETUP.md',
  'Start-Socialboss.bat', 'Start-Facebook.bat', 'Start-Instagram.bat',
  'Start-LinkedIn.bat', 'Start-LinkedIn.ps1', 'Start-X.bat',
  'dashboard/server.js', 'dashboard/launcher.js', 'dashboard/reset-local-data.js', 'dashboard/package.json',
  'linkedin-automation/pyproject.toml', 'linkedin-automation/README.md', 'linkedin-automation/.gitignore',
  'deployment/vercel/build.mjs', 'deployment/vercel/vercel.json', 'deployment/vercel/package.json',
];
const excluded = new Set(['__pycache__', 'node_modules', '.venv', '.pytest_cache', '.ruff_cache']);
async function collect(directory) {
  for (const entry of await fs.readdir(path.join(root, directory), { withFileTypes: true })) {
    if (excluded.has(entry.name) || entry.name.endsWith('.egg-info')) continue;
    const relative = `${directory}/${entry.name}`;
    if (entry.isDirectory()) await collect(relative);
    else if (entry.isFile() && !/\.(?:pyc|log|tmp)$/.test(entry.name)) files.push(relative);
  }
}
for (const directory of directories) await collect(directory);
await fs.mkdir(output, { recursive: true });
const manifest = [];
for (const relative of [...new Set(files)].sort()) {
  const target = path.join(output, relative);
  await fs.mkdir(path.dirname(target), { recursive: true });
  const bytes = await fs.readFile(path.join(root, relative));
  await fs.writeFile(target, bytes);
  manifest.push({ path: relative, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
}
await fs.copyFile(path.join(root, 'GITHUB-SETUP.md'), path.join(output, 'README.md'));
await fs.writeFile(path.join(output, 'SOURCE-MANIFEST.json'), JSON.stringify({
  generatedAt: new Date().toISOString(), files: manifest,
  excludes: 'Saved logins, runtime data, local access settings, dependencies, test artifacts, deployment credentials, and unrelated media projects.',
}, null, 2) + '\n');
console.log(`Prepared ${manifest.length + 2} source files at ${output}`);
