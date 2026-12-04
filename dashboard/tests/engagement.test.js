import { createApplication } from '../server.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PostStore } from '../lib/store.js';
import { Engagement } from '../lib/engagement.js';

test('sync saves snapshots; actions are idempotent and cannot race other browser work', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'socialboss-engagement-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('socialboss-engagement-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  const store = new PostStore(path.join(root, 'posts')); await store.initialize();
  const [post] = await store.create({platforms:['facebook'],text:'Fixture',mode:'draft',images:[]});
  await store.setStatus(post.id, 'published', {postUrl:'https://www.facebook.com/fixture/posts/123'});
  let calls=0;
  const automation = {busy:null, platform:()=>({sessionDirectory:path.join(root,'session')}),
    async run(args,module) {
      calls++;
      assert.equal(module,'linkedin_automation.engagement_cli');
      const request = JSON.parse(await fs.readFile(args[1],'utf8'));
      await fs.writeFile(request.resultFile,JSON.stringify({status:'confirmed',message:'Confirmed',snapshot:{comments:[{id:'comment1',author:'Alice',text:'Hello',actionable:true}],syncedAt:new Date().toISOString()}}));
      return {code:0};
    }};
  const service = new Engagement(store,automation);
  await service.perform(post.id,{action:'sync'});
  assert.equal((await service.read(post.id)).comments[0].text,'Hello');
  await service.perform(post.id,{action:'reply',commentId:'comment1',text:'Thanks'});
  await service.perform(post.id,{action:'reply',commentId:'comment1',text:'Thanks'});
  assert.equal(calls,2);
  await assert.rejects(service.perform(post.id,{action:'reply',commentId:'missing',text:'Thanks'}));
  automation.busy={type:'login'};
  await assert.rejects(service.perform(post.id,{action:'sync'}),{status:409});
  automation.busy=null;
  await assert.rejects(service.perform(post.id,{action:'comment',text:''}));
  assert.equal(automation.busy,null);
  automation.accounts = async () => [];
  const app = await createApplication(root, {automation, schedulerEnabled:false, offlineByDefault:false});
  const url = await app.start(0); t.after(() => app.close());
  const state = await (await fetch(url + '/api/state')).json();
  const endpoint = url + `/api/posts/${post.id}/engagement`;
  assert.equal((await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'sync'})})).status,403);
  assert.equal((await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-Socialboss-Token':state.token,Origin:'https://example.org'},body:JSON.stringify({action:'sync'})})).status,403);
  const response = await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-Socialboss-Token':state.token},body:JSON.stringify({action:'sync'})});
  assert.equal(response.status,200);
  assert.equal((await response.json()).snapshot.comments[0].author,'Alice');
});
