import test from 'node:test';
import assert from 'node:assert/strict';
import { authorize,disconnect,listAccounts,publicAccount } from '../lib/social-accounts.mjs';
import { requiresDispatch } from '../lib/rules.mjs';
const prefs={allowed:['companion','historical'],hidden:['historical']};
const a={id:'companion',platform:'youtube',username:'Companion',status:'connected',access_token:'private',refresh_token:'private'};
test('connections on one platform keep separate identities and no credentials reach the browser',async()=>{
  const calls=[];
  const client={async request(method,path){
    calls.push(path);
    return calls.length===1?{data:[a],meta:{next:50,total:2}}:
      {data:[{...a,id:'teacher',username:'TeacherLyft'}],meta:{next:null,total:2}};
  }};
  const accounts=await listAccounts(client,prefs);
  assert.deepEqual(calls,['/v1/social-accounts?limit=50&offset=0','/v1/social-accounts?limit=50&offset=50']);
  assert.deepEqual(accounts.map(x=>[x.id,x.companion,x.allowed]),[['companion',true,true],['teacher',false,false]]);
  assert(!JSON.stringify(accounts).includes('token'));
});
test('reconnect retains existing provider identity and external ID; new connection never reuses it',async()=>{
  const bodies=[];
  const client={async request(method,path,body){
    if(method==='GET'){
      assert.equal(path,'/v1/social-accounts/companion');
      return {...a,platform:'instagram',external_id:'original-brand',metadata:{connection_type:'facebook'}};
    }
    assert.equal(path,'/v1/social-accounts/auth-url');
    bodies.push(body);
    return {url:'https://example.com/oauth'};
  }};
  await authorize(client,{account:'companion',platform:'youtube'});
  await authorize(client,{platform:'instagram',instagramType:'instagram'});
  assert.equal(bodies[0].platform,'instagram');
  assert.equal(bodies[0].external_id,'original-brand');
  assert.equal(bodies[0].platform_data.instagram.connection_type,'facebook');
  assert(!('external_id' in bodies[1]));
  assert.equal(bodies[1].platform_data.instagram.connection_type,'instagram');
});
test('disconnect requires explicit confirmation and respects pending deliveries, without DELETE',async()=>{
  const requests=[];
  const client={async request(method,path){requests.push([method,path]);return a}};
  await assert.rejects(disconnect(client,{account:a.id},async()=>false),{http:403});
  assert.equal(requests.length,0);
  await assert.rejects(disconnect(client,{account:a.id,confirm:true},async()=>true),{http:409});
  assert.deepEqual(requests,[['GET','/v1/social-accounts/companion']]);
  await disconnect(client,{account:a.id,confirm:true},async()=>false);
  assert.deepEqual(requests.at(-1),['POST','/v1/social-accounts/companion/disconnect']);
});
test('hidden, disconnected and protected accounts stay blocked while history and brand identity remain',()=>{
  const video={review:'approved'};
  for(const account of [{...a,id:'historical'},{...a,status:'disconnected'},{...a,username:'TeacherLyft'}]){
    const result=publicAccount(account,prefs);
    assert.equal(result.allowed,false);
    assert.equal(requiresDispatch(video,[result],[account.id],true,true),false);
  }
  assert.equal(publicAccount({...a,id:'historical'},prefs).companion,true);
  assert.equal(requiresDispatch(video,[publicAccount(a,prefs)],[a.id],false,true),false);
});
