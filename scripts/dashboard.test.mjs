import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardAuth,eligible,byteRange,requiresDispatch } from '../lib/rules.mjs';
import { postBody,api,normalizeMetrics } from '../lib/postforme.mjs';
import { status } from '../lib/view.mjs';
test('dashboard fails closed and validates credentials',()=>{
  const req=new Request('https://example.org',{headers:{authorization:'Basic '+Buffer.from('operator:test-token').toString('base64')}});
  assert.equal(dashboardAuth(req,{}),false);
  assert.equal(dashboardAuth(req,{DASHBOARD_USER:'operator',DASHBOARD_PASSWORD:'test-token'}),true);
  assert.equal(dashboardAuth(req,{DASHBOARD_USER:'operator',DASHBOARD_PASSWORD:'invalid'}),false);
});
test('approval does not dispatch and TeacherLyft is never eligible',()=>{
  const a={id:'account1',platform:'youtube',status:'connected',username:'TeacherLyft'};
  assert.equal(eligible(a,[a.id]),false);
  assert.equal(eligible({...a,username:'Companion'},[]),false);
  const accounts=[{...a,allowed:true}];
  for(const params of [['pending',true,true],['approved',true,false],['approved',false,true]]){
    assert.equal(requiresDispatch({review:params[0]},accounts,[a.id],params[1],params[2]),false);
  }
  assert.equal(requiresDispatch({review:'approved'},accounts,[a.id],true,true),true);
});
test('video byte ranges support seeking and invalid ranges',()=>{
  assert.deepEqual(byteRange('bytes=1-5',10),[1,5]);
  assert.deepEqual(byteRange('bytes=7-',10),[7,9]);
  assert.deepEqual(byteRange('bytes=-3',10),[7,9]);
  assert.equal(byteRange('bytes=10-',10),null);
  assert.equal(byteRange('bytes=0-1,3-4',10),null);
});
test('provider scheduling body and successful empty cancellation',async()=>{
  const plan={providerPlatform:'instagram',account:'id',externalId:'stable',copy:{caption:'Test',hashtags:['preview']},scheduleAt:'2099-12-31T00:00:00Z'};
  const body=postBody(plan,'https://example.org/media.mp4',false);
  assert.equal(body.scheduled_at,plan.scheduleAt);
  assert.equal(body.platform_configurations.instagram.placement,'reels');
  const client=api('mock-credential',async(url,options)=>{
    assert.equal(url.origin,'https://api.postforme.dev');
    assert.equal(options.method,'DELETE');
    return new Response(null,{status:204});
  });
  assert.equal(await client.request('DELETE','/v1/social-posts/test'),null);
  await assert.rejects(client.request('GET','https://untrusted.example/v1/test'));
});
test('unknown engagement stays unavailable, metrics normalize, failed uploads surface',()=>{
  assert.equal(normalizeMetrics('youtube',{}).views,null);
  assert.equal(normalizeMetrics('youtube',{estimatedMinutesWatched:2}).watchSeconds,120);
  assert.equal(status({review:'approved'},[{state:'upload-failed'}]),'Failed to publish');
  assert.equal(status({review:'approved'},[{state:'scheduled'}]),'Scheduled');
});
