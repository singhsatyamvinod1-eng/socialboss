import { spawn } from 'node:child_process';
import path from 'node:path';

export class ProtectedStorage {
  constructor(projectRoot) {
    this.cwd = path.join(projectRoot, 'linkedin-automation');
    this.python = process.env.SOCIALBOSS_PYTHON || path.join(this.cwd, '.venv', 'Scripts', 'python.exe');
    this.helper = path.join(this.cwd, 'src', 'linkedin_automation', 'protected_storage.py');
  }
  request(operation, file, { value, args = [] } = {}) {
    return new Promise((resolve, reject) => {
      const child = spawn(this.python, [this.helper, operation, file, ...args], {
        windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], timeout: 15_000,
      });
      const chunks = [];
      child.stdout.on('data', chunk => chunks.push(chunk));
      child.stdin.on('error', reject);
      child.once('error', reject);
      child.once('close', code => {
        if (code !== 0) return reject(new Error('Windows could not open or protect this saved Socialboss credential.'));
        if (operation === 'write') return resolve();
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { reject(new Error('Windows credential storage returned an invalid result.')); }
      });
      child.stdin.end(value === undefined ? undefined : JSON.stringify(value));
    });
  }
  read(file) { return this.request('read', file); }
  write(file, value) { return this.request('write', file, { value }); }
  expiries(file, { name, domain }) { return this.request('account', file, { args: [name, domain] }); }
}
