import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { activeDelivery,blocksSubmission,confirmedPostLink,deliveryLabel,providerFailure,safeRetry } from '../lib/delivery.mjs';
import { status } from '../lib/view.mjs';
import { api } from '../lib/postforme.mjs';
test('provider queue for immediate posts is Publishing and never Scheduled or Published',()=>{
  const approved={review:'approved'};
  assert.equal(status(approved,[{state:'scheduled',immediate:true}]),'Publishing');
  assert.equal(status(approved,[{state:'processing',immediate:true}]),'Publishing');
  assert.equal(status(approved,[{state:'published'},{state:'submitting',phase:'uploading'}]),'Publishing');
  assert.equal(status(approved,[{state:'scheduled',immediate:false}]),'Scheduled');
  assert.equal(status(approved,[{state:'published'}]),'Published');
  assert.equal(deliveryLabel({state:'submitting',phase:'uploading'}),'Uploading');
  assert.equal(deliveryLabel({state:'submitting',phase:'preparing'}),'Preparing');
  assert(activeDelivery({state:'uncertain'}));
});
test('only pre-submission failure can safely retry and returned post links must match the platform',()=>{
  for(const state of ['submitting','processing','published','uncertain','failed']){
    assert(blocksSubmission({state}));
    assert(!safeRetry({state}));
  }
  assert(safeRetry({state:'upload-failed'}));
  assert.equal(confirmedPostLink('instagram','https://www.instagram.com/reel/123/'),'https://www.instagram.com/reel/123/');
  assert.equal(confirmedPostLink('instagram','https://instagram.com.example.net/p/123'),null);
  assert.equal(confirmedPostLink('instagram','javascript:alert(1)'),null);
  assert.match(providerFailure('expired access token PRIVATE'),/authorization/i);
  assert(!providerFailure('expired access token PRIVATE').includes('PRIVATE'));
});
test('upload awaits measured bytes and only marks complete once storage accepts the file',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'companion-upload-test-'));
  try{
    const video=join(dir,'test.mp4'), data=Buffer.alloc(150177,4), events=[];
    await writeFile(video,data);
    let accepted=false;
    const client=api('local-test',async(url,opts)=>{
      if(opts.method==='POST')return Response.json({upload_url:'https://example.org/upload',media_url:'https://example.org/video.mp4'});
      const file=await new Response(opts.body).arrayBuffer();
      assert.equal(file.byteLength,data.length);
      assert(events.length>0&&events.every(x=>!x.complete));
      accepted=true;
      return new Response(null,{status:204});
    });
    const location=await client.upload(video,async event=>{
      await Promise.resolve();
      assert.equal(event.total,data.length);
      assert(event.bytes>0&&event.bytes<=data.length);
      if(event.complete)assert(accepted);
      events.push(event);
    });
    assert.equal(location,'https://example.org/video.mp4');
    assert.deepEqual(events.at(-1),{bytes:data.length,total:data.length,complete:true});
  }finally{await rm(dir,{recursive:true,force:true})}
});
