import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
const socket=createServer();
await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
const port=socket.address().port;
await new Promise(resolve=>socket.close(resolve));
const origin='http://127.0.0.1:'+port;
const config={...process.env,HOSTNAME:'127.0.0.1',PORT:String(port),DASHBOARD_ORIGIN:origin,DASHBOARD_USER:'smoke',DASHBOARD_PASSWORD:'local-smoke-only',STUDIO_SYNC_TOKEN:'local-test-worker',PUBLISH_ENABLED:'false',DATABASE_URL:''};
const processHandle=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(port)],{env:config,stdio:'ignore'});
const auth={Authorization:'Basic '+Buffer.from('smoke:local-smoke-only').toString('base64')};
try{
  let ready=false;
  for(let attempt=0;attempt<30;attempt++){
    try{ready=(await fetch(origin)).status===401;if(ready)break}catch{}
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  assert(ready,'Production server must challenge anonymous requests');
  const page=await fetch(origin,{headers:auth});
  assert.equal(page.status,200);
  const html=await page.text();
  for(const label of ['Overview','Video Library','Social Accounts','Calendar','Analytics','Settings'])assert(html.includes(label));
  assert(!html.includes('local-smoke-only'));
  for(const route of ['/api/overview','/api/media/test/video.mp4','/api/worker']){
    const result=await fetch(origin+route);
    assert.equal(result.status,401);
  }
  const post=await fetch(origin+'/api/dispatch',{method:'POST',headers:{...auth,Origin:'https://example.org','Content-Type':'application/json'},body:'{}'});
  assert.equal(post.status,403);
  const worker=await fetch(origin+'/api/worker',{method:'POST',headers:{...auth,'Content-Type':'application/json'},body:'{}'});
  assert.equal(worker.status,401);
  console.log('Production HTTP smoke passed: authenticated shell, protected data and media, cross-origin write blocked, worker credential isolation.');
}finally{processHandle.kill()}
