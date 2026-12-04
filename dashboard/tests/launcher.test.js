import { createApplication } from '../server.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('launcher reloads an isolated backend and stops gracefully without PID management', {timeout:20000}, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-launcher-test-'));
  const dashboard = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const copy = path.join(root,'dashboard');
  await fs.mkdir(copy);
  for (const file of ['launcher.js','server.js','reset-local-data.js','package.json']) await fs.copyFile(path.join(dashboard,file),path.join(copy,file));
  await fs.cp(path.join(dashboard,'lib'),path.join(copy,'lib'),{recursive:true});
  const pythonRoot = path.resolve(dashboard, '..', 'linkedin-automation');
  const helper = path.join('src', 'linkedin_automation', 'protected_storage.py');
  const fixturePythonRoot = path.join(root, 'linkedin-automation');
  await fs.mkdir(path.dirname(path.join(fixturePythonRoot, helper)), { recursive: true });
  await fs.copyFile(path.join(pythonRoot, helper), path.join(fixturePythonRoot, helper));
  const child = fork(path.join(copy,'launcher.js'), [], {
    env:{...process.env,SOCIALBOSS_ROOT:root,SOCIALBOSS_PORT:'0',
      SOCIALBOSS_PRIVATE_DIR:path.join(root,'private'),
      SOCIALBOSS_PYTHON:process.env.SOCIALBOSS_PYTHON || path.join(pythonRoot,'.venv','Scripts','python.exe')},
    silent:true, windowsHide:true,
  });
  let output='';
  child.stdout.on('data',data=>{output+=data;});
  child.stderr.on('data',data=>{output+=data;});
  const exited = new Promise(resolve=>child.once('exit',resolve));
  async function waitFor(predicate) {
    const deadline=Date.now()+8000;
    while(!predicate()) {
      if(Date.now()>deadline) throw new Error(output || 'Launcher did not respond');
      await new Promise(resolve=>setTimeout(resolve,50));
    }
  }
  try {
    await waitFor(()=>output.includes('Socialboss is ready:'));
    const first=JSON.parse(await fs.readFile(path.join(root,'.socialboss-server.json'),'utf8')).pid;
    await fs.appendFile(path.join(copy,'lib','platforms.js'),'\n// isolated reload test\n');
    await waitFor(()=>output.split('Socialboss is ready:').length===3);
    const second=JSON.parse(await fs.readFile(path.join(root,'.socialboss-server.json'),'utf8')).pid;
    assert.notEqual(first,second);
    assert.match(output,/Applying backend update after active work finishes/);
  } finally {
    if(child.connected) child.send({type:'stop'});
    await exited;
    assert.equal(path.dirname(root),path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('socialboss-launcher-test-'));
    await fs.rm(root,{recursive:true,force:true});
  }
});


test('reload waits for active browser work and rejects new mutations while draining', async () => {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'socialboss-launcher-test-'));
  const automation={busy:{type:'publishing'},accounts:async()=>[]};
  const app=await createApplication(root,{automation,schedulerEnabled:false});
  try {
    const url=await app.start(0);
    const state=await (await fetch(url+'/api/state')).json();
    let drained=false;
    const pending=app.drain().then(()=>{drained=true;});
    await new Promise(resolve=>setTimeout(resolve,60));
    assert.equal(drained,false);
    const response=await fetch(url+'/api/posts',{method:'POST',headers:{'Content-Type':'application/json','X-Socialboss-Token':state.token},body:'{}'});
    assert.equal(response.status,503);
    automation.busy=null;
    await pending;
    assert.equal(drained,true);
  } finally {
    await app.close();
    assert.equal(path.dirname(root),path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('socialboss-launcher-test-'));
    await fs.rm(root,{recursive:true,force:true});
  }
});
