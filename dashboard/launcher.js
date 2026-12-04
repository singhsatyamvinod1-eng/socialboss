// Keep one dashboard worker and reload backend edits only after its work drains.
import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
let child;
let timer;
let stopping = false;
let restartRequested = false;
const watchers = [];

function start(open = false) {
  restartRequested = false;
  child = spawn(process.execPath, [path.join(directory, 'server.js'), ...(open ? ['--open'] : [])], {
    stdio: ['inherit', 'inherit', 'inherit', 'ipc'], windowsHide: true,
    env: process.env,
  });
  child.once('error', error => { console.error(error.message); stopWatching(); process.exitCode = 1; });
  child.once('exit', code => {
    if (!stopping && code === 75) start();
    else { stopWatching(); process.exitCode = code || 0; if (process.connected) process.disconnect(); }
  });
  child.on('message', message => {
    if (message?.type === 'ready' && restartRequested && child.connected) child.send({type:'reload'});
  });
}

function stopWatching() {
  clearTimeout(timer);
  for (const watcher of watchers) watcher.close();
}

function changed() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    restartRequested = true;
    if (child?.connected) child.send({type:'reload'}, () => {});
  }, 750);
}

watchers.push(watch(directory, (_, filename) => {
  if (filename === 'server.js') changed();
}));
watchers.push(watch(path.join(directory, 'lib'), (_, filename) => {
  if (filename?.endsWith('.js')) changed();
}));
watchers.push(watch(path.resolve(directory, '..'), (_, filename) => {
  if (filename === '.socialboss-phone.json') changed();
}));
function stop() {
  stopping = true;
  stopWatching();
  if (child?.connected) child.send({type:'stop'}, () => {});
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);
process.on('message', message => { if (message?.type === 'stop') stop(); });
console.log('Socialboss launcher: backend updates reload automatically when browser work finishes.');
start(process.argv.includes('--open'));
