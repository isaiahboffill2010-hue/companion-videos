import { randomUUID } from 'node:crypto';
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client';
import { mkdtemp, rm } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { database,settings,saveSettings,saveAccountPreference } from './db.mjs';
import { api,postBody,normalizeMetrics,digest } from './postforme.mjs';
import { platformKey,requiresDispatch,byteRange } from './rules.mjs';
import { authorize,disconnect,listAccounts,publicAccount } from './social-accounts.mjs';
import { assetId,nextVideoInfo,syncDecision,validLibraryKey,validSha } from './library.mjs';
import { confirmedPostLink,providerFailure } from './delivery.mjs';
import { objectKey as pathFor, r2Ticket, r2Usage, rowStore, storageGet, storageHead, writeStore } from './storage.mjs';
const provider=()=>api(process.env.POST_FOR_ME_API_KEY);
const fail=(message,status=400)=>Object.assign(new Error(message),{http:status});
const identifier=value=>typeof value==='string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
const endpoint=(kind,id)=>'/v1/'+kind+'/'+encodeURIComponent(id);
const accounts=prefs=>process.env.POST_FOR_ME_API_KEY?listAccounts(provider(),prefs):[];
const pendingDelivery=async(sql,id)=>Boolean((await sql`SELECT 1 FROM deliveries WHERE account=${id} AND state IN ('scheduled','submitting','processing','uncertain') LIMIT 1`)[0]);
const current=async(sql,id)=>(await sql`SELECT * FROM videos WHERE id=${id} AND COALESCE(info->>'removed','false')='false' AND COALESCE(info->>'kind','finished')='finished'`)[0];
const time=value=>{
  if(typeof value!=='string'||!Number.isFinite(Date.parse(value))||Date.parse(value)<Date.now()+60000)throw fail('Choose a publishing time at least one minute from now.');
  return new Date(value).toISOString();
};
async function update(sql,row,state,info){
  await sql`UPDATE deliveries SET state=${state},info=${JSON.stringify(info)}::jsonb WHERE video=${row.video} AND account=${row.account}`;
}
async function records(sql){
  const deliveries=await sql`SELECT d.* FROM deliveries d JOIN videos v ON v.id=d.video WHERE COALESCE(v.info->>'removed','false')='false' AND COALESCE(v.info->>'kind','finished')='finished' ORDER BY d.info->>'date' DESC`;
  return deliveries.map(d=>({video:d.video,account:d.account,state:d.state,platform:d.info.platform,date:d.info.date,metrics:d.info.metrics||null,immediate:d.info.immediate===true,phase:d.info.phase||null,
    upload:d.info.upload||null,error:d.info.error||null,url:d.state==='published'?confirmedPostLink(d.info.platform,d.info.postUrl):null,
    canEdit:d.state==='scheduled'&&d.info.immediate!==true}));
}
export async function overview(){
  const sql=await database(), prefs=await settings(sql);
  const [videos,deliveries]=await Promise.all([sql`SELECT * FROM videos WHERE COALESCE(info->>'removed','false')='false' AND COALESCE(info->>'kind','finished')='finished' ORDER BY info->>'created' DESC`,records(sql)]);
  return {videos,deliveries,settings:prefs,integration:Boolean(process.env.POST_FOR_ME_API_KEY),publishEnabled:process.env.PUBLISH_ENABLED==='true'};
}
export async function storageOverview(){
  return writeStore()==='r2'?r2Usage():null;
}
function publicBody(info,date=info.date){
  const {plan,media}=info;
  return postBody({...plan,scheduleAt:info.immediate?null:date},media,false);
}
async function dispatch(sql,body){
  const {id,confirm}=body, ids=Array.isArray(body.accounts)?[...new Set(body.accounts)]:[];
  if(!ids.length||ids.length>10||!ids.every(identifier))throw fail('Select Companion destinations.');
  const date=body.date?time(body.date):null;
  const prefs=await settings(sql), video=await current(sql,id);
  if(!video||video.info.kind&&video.info.kind!=='finished'||video.review!=='approved'||process.env.PUBLISH_ENABLED!=='true'||confirm!==true)throw fail('Approve this video and explicitly confirm publishing. Publishing must be enabled on the server.',403);
  const connected=await accounts(prefs);
  if(!requiresDispatch(video,connected,ids,true,confirm))throw fail('One or more accounts are unavailable for Companion.',403);
  const client=provider();
  const outcomes=[];
  for(const account of connected.filter(a=>ids.includes(a.id))){
    const latest=publicAccount(await client.request('GET',endpoint('social-accounts',account.id)),await settings(sql));
    if(!latest.allowed){outcomes.push({account:account.id,state:'unavailable',message:'This destination is no longer connected or assigned to Companion.'});continue}
    const plan={providerPlatform:latest.platform,account:latest.id,visibility:'public',externalId:'companion-'+digest([id,account.id]).slice(0,32),
      copy:video.info.platforms[platformKey[latest.platform]],scheduleAt:date};
    const info={platform:latest.platform,date:date||new Date().toISOString(),immediate:!date,plan,
      attempt:randomUUID(),started:new Date().toISOString(),phase:'preparing'};
    const claimed=await sql`WITH approved AS (SELECT id FROM videos WHERE id=${id} AND review='approved' AND info=${JSON.stringify(video.info)}::jsonb FOR UPDATE)
      INSERT INTO deliveries SELECT id,${latest.id},'submitting',${JSON.stringify(info)}::jsonb FROM approved
      ON CONFLICT(video,account) DO UPDATE SET state='submitting', info=EXCLUDED.info WHERE deliveries.state='cancelled' OR (deliveries.state='upload-failed' AND ${body.retry===true}) RETURNING *`;
    if(!claimed.length){outcomes.push({account:account.id,state:'skipped',message:'This destination is already queued or the approved video changed.'});continue}
    const row=claimed[0]; let directory;
    const track=async(state,next)=>{
      const changed=await sql`UPDATE deliveries SET state=${state},info=${JSON.stringify(next)}::jsonb WHERE video=${row.video} AND account=${row.account}
        AND state='submitting' AND info->>'attempt'=${info.attempt} RETURNING account`;
      return changed.length>0;
    };
    try{
      directory=await mkdtemp(join(tmpdir(),'companion-studio-'));
      const file=join(directory,'video.mp4');
      const source=await storageGet(rowStore(video),pathFor(assetId(video),'video.mp4'));
      if(!source?.stream)throw fail('Video unavailable.');
      await pipeline(source.stream,createWriteStream(file));
      info.phase='uploading';
      const size=video.info.size;
      if(Number.isSafeInteger(size)&&size>0)info.upload={bytes:0,total:size};
      if(!await track('submitting',info))throw Error('Delivery preparation expired');
      info.media=await client.upload(file,async({bytes,total})=>{
        info.upload={bytes,total};
        if(!await track('submitting',info))throw Error('Upload attempt expired');
      });
    }catch{
      info.error=info.phase==='preparing'?'The private video could not be prepared. You can safely retry this destination.':'The upload did not finish. No post was submitted, so you can safely retry.';
      await track('upload-failed',info);
      outcomes.push({account:account.id,state:'upload failed'});
      continue;
    }finally{if(directory)await rm(directory,{recursive:true,force:true}).catch(()=>{})}
    // A process can stop after submission. Refresh reconciles the stable reference without resending.
    info.phase='processing';
    if(!await track('uncertain',info)){outcomes.push({account:account.id,state:'skipped',message:'The upload attempt expired. Check the latest status before retrying.'});continue;}
    try{
      const result=await client.request('POST','/v1/social-posts',publicBody(info));
      if(!identifier(result.id)||result.external_id!==plan.externalId)throw Error('Unconfirmed delivery');
      info.remote=result.id;
      const returnedState=result.status==='scheduled'&&!info.immediate?'scheduled':'processing';
      await sql`UPDATE deliveries SET state=${returnedState},info=${JSON.stringify(info)}::jsonb
        WHERE video=${row.video} AND account=${row.account} AND state='uncertain' AND info->>'attempt'=${info.attempt}`;
      outcomes.push({account:account.id,state:result.status});
    }catch{outcomes.push({account:account.id,state:'unconfirmed; refresh before taking action'})}
  }
  return outcomes;
}
async function reconcile(sql,live=false){
  const client=provider();
  await sql`UPDATE deliveries SET state='upload-failed',info=info || '{"error":"The preparation or upload was interrupted before submission. You can safely retry."}'::jsonb
    WHERE state='submitting' AND info ? 'attempt' AND (info->>'started')::timestamptz < NOW()-INTERVAL '6 minutes'`;
  const pending=live
    ?await sql`SELECT * FROM deliveries WHERE (state IN ('processing','uncertain') OR state='scheduled' AND info->>'immediate'='true' OR state='published' AND NOT (info ? 'postUrl'))
        AND (NOT (info ? 'checked') OR (info->>'checked')::timestamptz < NOW()-INTERVAL '4 seconds')
        ORDER BY info->>'checked' NULLS FIRST LIMIT 8`
    :await sql`SELECT * FROM deliveries WHERE state IN ('scheduled','processing','uncertain','published') ORDER BY info->>'checked' NULLS FIRST LIMIT 12`;
  let errors=0;
  for(const row of pending){
    const info={...row.info,checked:new Date().toISOString()};
    try{
      let remote;
      if(info.remote)remote=await client.request('GET',endpoint('social-posts',info.remote));
      else{
        const result=await client.request('GET','/v1/social-posts?external_id='+encodeURIComponent(info.plan.externalId));
        const matches=(result.data||[]).filter(x=>x.external_id===info.plan.externalId);
        if(matches.length===1)remote=matches[0];
      }
      if(!remote){
        if(row.state==='uncertain')info.error='Submission is unconfirmed. Status checks continue and resending is blocked to prevent a duplicate.';
        await syncRefresh(sql,row,row.state,info);continue;
      }
      delete info.error;
      if(remote.status==='scheduled'){await syncRefresh(sql,row,row.state==='published'?'published':info.immediate?'processing':'scheduled',{...info,remote:remote.id,date:info.immediate?info.date:remote.scheduled_at||info.date});continue}
      if(remote.status!=='processed'){await syncRefresh(sql,row,remote.status==='processing'&&row.state!=='published'?'processing':row.state,{...info,remote:remote.id});continue}
      const results=await client.request('GET','/v1/social-post-results?post_id='+encodeURIComponent(remote.id)+'&social_account_id='+encodeURIComponent(row.account));
      const result=results.data?.find(r=>r.post_id===remote.id&&r.social_account_id===row.account);
      if(!result){await syncRefresh(sql,row,row.state==='published'?'published':'processing',{...info,remote:remote.id});continue}
      info.remote=remote.id;
      if(result.success!==true){info.error=providerFailure(result.error);await syncRefresh(sql,row,row.state==='published'?'published':'failed',info);continue}
      info.postUrl=confirmedPostLink(info.platform,result.platform_data?.url);
      if(live){info.date=result.created_at||info.date;await syncRefresh(sql,row,'published',info);continue;}
      info.date=result.created_at||info.date;
      const feed=await client.request('GET',endpoint('social-account-feeds',row.account)+'?expand=metrics&limit=50&social_post_id='+encodeURIComponent(remote.id)).catch(()=>null);
      const item=feed?.data?.find(x=>x.social_account_id===row.account&&(x.social_post_id===remote.id||x.social_post_result_id===result.id));
      if(item){info.metrics=normalizeMetrics(info.platform,item.metrics);info.observed=info.checked}
      await syncRefresh(sql,row,'published',info);
    }catch{errors++;if(live&&row.state!=='published')info.error='The provider status check did not finish. We’ll check again automatically.';await syncRefresh(sql,row,row.state,info)}
  }
  return {checked:pending.length,errors};
}
async function syncRefresh(sql,row,state,info){
  await sql`UPDATE deliveries SET state=${state},info=${JSON.stringify(info)}::jsonb
    WHERE video=${row.video} AND account=${row.account} AND state=${row.state} AND info=${JSON.stringify(row.info)}::jsonb`;
}
export async function mutate(action,body){
  const sql=await database();
  if(action==='dispatch')return dispatch(sql,body);
  if(action==='refresh')return reconcile(sql);
  if(action==='connect')return authorize(provider(),body);
  if(action==='disconnect')return disconnect(provider(),body,id=>pendingDelivery(sql,id));
  if(action==='visibility'){
    if(!identifier(body.account)||typeof body.hidden!=='boolean')throw fail('Invalid account visibility.');
    if(body.hidden&&await pendingDelivery(sql,body.account))throw fail('Resolve this account’s scheduled or in-progress deliveries before hiding it.',409);
    await saveAccountPreference(sql,'hidden',body.account,body.hidden,body.hidden);
    return {saved:true};
  }
  if(action==='settings'){
    const prefs=await settings(sql);
    if(![1,2].includes(body.target)||!Number.isFinite(body.budget)||body.budget<0||body.budget>100||!Array.isArray(body.times)||body.times.length<1||body.times.length>2||!body.times.every(t=>/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t)))throw fail('Check target, budget and publishing times.');
    try{new Intl.DateTimeFormat('en',{timeZone:body.zone})}catch{throw fail('Enter a valid IANA time zone.')}
    const destinations=Array.isArray(body.destinations)?body.destinations.filter(a=>prefs.allowed.includes(a)&&!prefs.hidden.includes(a)):[];
    await saveSettings(sql,{target:body.target,times:body.times,zone:body.zone,budget:body.budget,destinations});
    return {saved:true};
  }
  if(action==='assign'){
    const prefs=await settings(sql);
    if(!identifier(body.account)||typeof body.allowed!=='boolean')throw fail('Invalid destination.');
    if(body.allowed){
      const account=await provider().request('GET',endpoint('social-accounts',body.account));
      if(!publicAccount(account,{...prefs,allowed:[body.account]}).allowed)throw fail('This account cannot be designated for Companion.');
    }
    if(!body.allowed&&await pendingDelivery(sql,body.account))throw fail('Resolve this account’s scheduled or in-progress deliveries before removing it from Companion.',409);
    await saveAccountPreference(sql,'allowed',body.account,body.allowed,!body.allowed);
    return {saved:true};
  }
  if(!identifier(body.id))throw fail('Invalid video.');
  if(action==='delete-video'){
    if(body.confirm!==true||!validSha(body.sha))throw fail('Confirm deletion of this video.',403);
    const removed=await sql`UPDATE videos SET info=info || '{"removed":true}'::jsonb WHERE id=${body.id}
      AND info->>'sha'=${body.sha} AND COALESCE(info->>'removed','false')='false'
      AND NOT EXISTS (SELECT 1 FROM deliveries WHERE video=${body.id} AND state IN ('scheduled','submitting','processing','uncertain')) RETURNING id`;
    if(!removed.length)throw fail('The video changed or has a pending delivery. Refresh before deleting.',409);
    return {saved:true};
  }
  if(action==='review'){
    if(!['approved','rejected'].includes(body.review))throw fail('Invalid review.');
    const changed=await sql`UPDATE videos SET review=${body.review} WHERE id=${body.id} AND info->>'sha'=${body.sha} AND COALESCE(info->>'removed','false')='false' AND COALESCE(info->>'kind','finished')='finished'
      AND NOT EXISTS(SELECT 1 FROM deliveries WHERE video=${body.id} AND state NOT IN ('cancelled','upload-failed','failed')) RETURNING id`;
    if(!changed.length)throw fail('Cancel scheduled deliveries before changing the review.',409);
    return {saved:true};
  }
  if(action==='copy'){
    const key=body.platform, video=await current(sql,body.id);
    if(!video?.info.platforms[key]||typeof body.caption!=='string'||body.caption.length>2100||
      !Array.isArray(body.hashtags)||body.hashtags.length>25||!body.hashtags.every(t=>/^[\p{L}\p{N}_]{1,60}$/u.test(t)))throw fail('Invalid caption or hashtags.');
    await sql`UPDATE videos SET info=jsonb_set(jsonb_set(info,ARRAY['platforms',${key},'caption'],to_jsonb(${body.caption}::text)),ARRAY['platforms',${key},'hashtags'],${JSON.stringify(body.hashtags)}::jsonb) WHERE id=${body.id}`;
    return {saved:true};
  }
  if(action==='reschedule'||action==='cancel'){
    if(body.confirm!==true||!identifier(body.account)||process.env.PUBLISH_ENABLED!=='true')throw fail('Confirm the schedule change and enable publishing.',403);
    const date=action==='reschedule'?time(body.date):null;
    const [row]=await sql`UPDATE deliveries SET state='uncertain' WHERE video=${body.id} AND account=${body.account} AND state='scheduled' RETURNING *`;
    if(!row)throw fail('This post can no longer be changed.',409);
    const client=provider(), info=row.info;
    const remote=await client.request('GET',endpoint('social-posts',info.remote));
    if(remote.status!=='scheduled')throw fail('The provider already started publishing. Refresh the status.',409);
    if(action==='cancel'){
      await client.request('DELETE',endpoint('social-posts',info.remote));
      await update(sql,row,'cancelled',info);
    }else{
      const video=await current(sql,row.video), prefs=await settings(sql), account=await client.request('GET',endpoint('social-accounts',row.account));
      if(video?.review!=='approved'||!publicAccount(account,prefs).allowed)throw fail('Video or destination is no longer approved for scheduling.',403);
      const result=await client.request('PUT',endpoint('social-posts',info.remote),publicBody(info,date));
      await update(sql,row,result.status==='scheduled'?'scheduled':'processing',{...info,date});
    }
    return {saved:true};
  }
  throw fail('Unknown action.',404);
}
export async function publishingProgress(){
  const sql=await database();
  const result=process.env.POST_FOR_ME_API_KEY?await reconcile(sql,true):{checked:0,errors:0};
  return {...result,deliveries:await records(sql)};
}
export async function accountList(){
  const sql=await database();
  return accounts(await settings(sql));
}
function mediaUpload(file,bytes){
  const max=file==='video.mp4'?512*1024*1024:2*1024*1024;
  if(!['video.mp4','poster.jpg'].includes(file)||!Number.isSafeInteger(bytes)||bytes<=0||bytes>max)
    throw fail('Invalid upload request.');
  return file==='video.mp4'?'video/mp4':'image/jpeg';
}
function reservation(id,body){
  const {videoBytes,posterBytes,file,bytes}=body;
  mediaUpload('video.mp4',videoBytes);
  mediaUpload('poster.jpg',posterBytes);
  if(bytes!==(file==='video.mp4'?videoBytes:posterBytes))throw fail('Upload size does not match the media reservation.');
  return {[pathFor(id,'video.mp4')]:videoBytes,[pathFor(id,'poster.jpg')]:posterBytes};
}
async function verifiedAssets(store,id){
  const [video,poster]=await Promise.all(['video.mp4','poster.jpg'].map(file=>storageHead(store,pathFor(id,file))));
  if(video?.contentType!=='video/mp4'||poster?.contentType!=='image/jpeg')throw fail('Private studio assets are missing.');
  return video;
}
export async function worker(body){
  const sql=await database();
  if(body.action==='publishing-status')return publishingProgress();
  if(body.action==='performance'){
    if(process.env.POST_FOR_ME_API_KEY)await reconcile(sql);
    const rows=await sql`SELECT d.info,d.account,v.info AS video FROM deliveries d JOIN videos v ON v.id=d.video WHERE d.state='published' AND d.info ? 'metrics' ORDER BY d.info->>'checked' DESC LIMIT 12`;
    return rows.map(x=>({id:digest([x.info.remote,x.account]).slice(0,32),platform:x.info.platform,observed:x.info.observed||x.info.checked,context:x.video.context,metrics:x.info.metrics}));
  }
  if(body.action==='retire-nonfinal'){
    if(body.confirm!==true)throw fail('Confirm removing test and superseded entries.',403);
    const removed=await sql`UPDATE videos SET info=info || '{"removed":true}'::jsonb WHERE info->>'kind' IN ('test','superseded') AND COALESCE(info->>'removed','false')='false' RETURNING id`;
    return {removed:removed.length};
  }
  if(body.action==='library-state'){
    const status=await libraryState(sql,body);
    return {decision:status.decision,previousSha:status.current?.info.sha??null};
  }
  if(body.action==='storage-usage')return r2Usage();
  if(body.action==='storage-inventory'){
    const rows=await sql`SELECT id,info FROM videos WHERE COALESCE(info->>'removed','false')='false' AND COALESCE(info->>'kind','finished')='finished'`;
    return {writeStore:writeStore(),videos:rows.map(video=>({id:video.id,assetId:assetId(video),title:video.info.title,
      sha:video.info.sha,size:video.info.size,store:rowStore(video)}))};
  }
  if(['migration-ticket','migration-commit'].includes(body.action)){
    if(writeStore()!=='r2'||!identifier(body.id)||!validSha(body.sha))throw fail('Invalid R2 migration request.');
    const video=await current(sql,body.id);
    if(!video||video.info.sha!==body.sha)throw fail('Library version changed; refresh the migration inventory.',409);
    if(rowStore(video)==='r2')return {exists:true};
    const id=assetId(video);
    if(!identifier(id))throw fail('Invalid existing media identity.');
    if(body.action==='migration-ticket'){
      const type=mediaUpload(body.file,body.bytes);
      if(body.file==='video.mp4'&&body.bytes!==video.info.size)throw fail('Backup size does not match the registered video.');
      if(body.videoBytes!==video.info.size)throw fail('Backup size does not match the registered video.');
      return r2Ticket(pathFor(id,body.file),body.bytes,type,reservation(id,body));
    }
    const stored=await verifiedAssets('r2',id);
    if(stored.size!==video.info.size)throw fail('R2 size does not match the registered video.');
    const changed=await sql`UPDATE videos SET info=jsonb_set(info,'{storage}','"r2"') WHERE id=${video.id}
      AND info->>'sha'=${body.sha} AND COALESCE(info->>'removed','false')='false' RETURNING id`;
    if(!changed.length)throw fail('Library version changed; refresh the migration inventory.',409);
    return {saved:true};
  }
  if(body.action==='upload-ticket'){
    const {id,file,bytes}=body;
    const status=await libraryState(sql,body);
    if(status.decision!=='upload'||id!=='sha256-'+body.sha)throw fail('Upload is no longer needed.',409);
    const type=mediaUpload(file,bytes);
    if(!/^sha256-[a-f0-9]{64}$/.test(id))throw fail('Invalid upload request.');
    const pathname=pathFor(id,file);
    if(writeStore()==='r2')return r2Ticket(pathname,bytes,type,reservation(id,body));
    const existing=await storageHead('blob',pathname);
    if(existing){
      if(file==='video.mp4'&&existing.size!==bytes)throw fail('Existing media size differs.',409);
      return {exists:true};
    }
    const token=await generateClientTokenFromReadWriteToken({pathname,maximumSizeInBytes:bytes,
      allowedContentTypes:[file==='video.mp4'?'video/mp4':'image/jpeg'],validUntil:Date.now()+15*60*1000,
      addRandomSuffix:false,allowOverwrite:false});
    return {token};
  }
  if(body.action==='media-check'){
    const output=[];
    for(const [file,headers,download] of [['poster.jpg',{},false],['video.mp4',{Range:'bytes=0-31'},false],['video.mp4',{},true]]){
      const response=await media(new Request('https://local.invalid/'+(download?'?download=1':''),{headers}),body.id,file);
      const reader=response.body.getReader();
      let prefix=Buffer.alloc(0);
      while(prefix.length<12){
        const {value,done}=await reader.read();
        if(done)break;
        prefix=Buffer.concat([prefix,Buffer.from(value.subarray(0,12-prefix.length))]);
      }
      await reader.cancel();
      output.push({file,download,status:response.status,length:Number(response.headers.get('content-length')),attachment:response.headers.has('content-disposition'),
        validHeader:file==='poster.jpg'?prefix[0]===255&&prefix[1]===216:prefix.toString('ascii',4,8)==='ftyp'});
    }
    return output;
  }
  if(body.action==='inventory'){
    const rows=await sql`SELECT id,review,info->>'title' AS title,COALESCE(info->>'kind','finished') AS kind FROM videos WHERE COALESCE(info->>'removed','false')='false' AND COALESCE(info->>'kind','finished')='finished' ORDER BY info->>'created' DESC`;
    const {target,times,zone}=await settings(sql);
    return {videos:rows,productionPreferences:{target,times,zone},publishEnabled:process.env.PUBLISH_ENABLED==='true'};
  }
  if(body.action==='known'){
    if(!identifier(body.id)||body.sha&&!/^[a-f0-9]{64}$/.test(body.sha))throw fail('Invalid media identity.');
    const [row]=await sql`SELECT id FROM videos WHERE id=${body.id} OR info->>'sha'=${body.sha??''} LIMIT 1`;
    return {known:Boolean(row),id:row?.id};
  }
  const info=body.info;
  if(body.action!=='ingest'||!info||!validSha(info.sha)||body.id!=='sha256-'+info.sha||!Number.isFinite(info.duration)||info.duration<=0||
    typeof info.title!=='string'||info.title.length>200||!Number.isFinite(Date.parse(info.created))||
    !['instagram-reels','tiktok','youtube-shorts'].every(k=>{const p=info.platforms?.[k];return p&&typeof p.title==='string'&&typeof p.caption==='string'&&typeof p.description==='string'&&Array.isArray(p.hashtags)&&p.hashtags.every(t=>typeof t==='string')}))throw fail('Invalid finished export.');
  const status=await libraryState(sql,{...body,sha:info.sha,versionAt:info.versionAt});
  if(status.decision!=='upload')return {saved:false,decision:status.decision};
  if(body.previousSha!==(status.current?.info.sha??null))throw fail('Library revision changed; retry.',409);
  const storage=writeStore();
  const video=await verifiedAssets(storage,body.id);
  const clean=nextVideoInfo({current:status.current,id:body.id,key:body.key,info:{
    title:info.title,duration:info.duration,created:status.current?.info.created??info.created,versionAt:info.versionAt,sha:info.sha,
    context:info.context,platforms:info.platforms,size:video.size,storage,description:typeof info.description==='string'?info.description.slice(0,2000):''
  }});
  if(status.current){
    const rows=await sql`UPDATE videos SET review='pending',info=${JSON.stringify(clean)}::jsonb
      WHERE id=${status.current.id} AND info->>'sha'=${body.previousSha} AND COALESCE(info->>'removed','false')='false'
      AND NOT EXISTS (SELECT 1 FROM deliveries WHERE video=${status.current.id} AND state IN ('scheduled','submitting','processing','uncertain'))
      RETURNING id`;
    if(!rows.length)throw fail('Library revision changed or a delivery is pending.',409);
  }else{
    const rows=await sql`INSERT INTO videos(id,review,info) VALUES(${body.id},'pending',${JSON.stringify(clean)}::jsonb)
      ON CONFLICT DO NOTHING RETURNING id`;
    if(!rows.length)throw fail('Library identity changed; retry.',409);
  }
  return {saved:true};
}
async function libraryState(sql,{key,sha,versionAt}){
  if(!validLibraryKey(key)||!validSha(sha)||!Number.isFinite(Date.parse(versionAt)))throw fail('A stable video ID and revision timestamp are required.');
  const [byKey,matches]=await Promise.all([
    sql`SELECT * FROM videos WHERE info->>'libraryKey'=${key} LIMIT 1`,
    sql`SELECT * FROM videos WHERE info->>'sha'=${sha} OR COALESCE(info->'previousShas','[]'::jsonb) ? ${sha} LIMIT 1`
  ]);
  const current=byKey[0], matching=matches[0];
  const decision=syncDecision({current,matching,key,sha,versionAt});
  if(decision==='current'&&!current&&matching&&!matching.info.libraryKey&&(!matching.info.kind||matching.info.kind==='finished')){
    await sql`UPDATE videos SET info=info || ${JSON.stringify({libraryKey:key,versionAt})}::jsonb
      WHERE id=${matching.id} AND NOT (info ? 'libraryKey') AND COALESCE(info->>'removed','false')='false'`;
  }
  return {current,decision};
}
export async function media(request,id,file){
  if(!identifier(id)||!['video.mp4','poster.jpg'].includes(file))throw fail('Media unavailable.',404);
  const sql=await database(), video=await current(sql,id);
  if(!video)throw fail('Media unavailable.',404);
  const range=request.headers.get('range');
  const pathname=pathFor(assetId(video),file);
  const storage=rowStore(video);
  const knownSize=range?(file==='video.mp4'?video.info.size:(await storageHead(storage,pathname))?.size):null;
  if(range&&!knownSize)throw fail('Media unavailable.',404);
  const bounds=range?byteRange(range,knownSize):null;
  if(range&&!bounds)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+knownSize}});
  const result=await storageGet(storage,pathname,bounds?'bytes='+bounds[0]+'-'+bounds[1]:undefined);
  if(!result?.stream)throw fail('Media unavailable.',404);
  let stream=result.stream;
  const expected=bounds?'bytes '+bounds[0]+'-'+bounds[1]+'/'+knownSize:null;
  if(bounds&&result.headers.get('content-range')!==expected){
    const [start,end]=bounds;
    const reader=stream.getReader();
    let offset=0;
    stream=new ReadableStream({async pull(controller){
      try{
        while(offset<=end){
          const {done,value}=await reader.read();
          if(done)break;
          const base=offset;
          offset+=value.length;
          if(offset>start){
            controller.enqueue(value.subarray(Math.max(start-base,0),Math.min(end-base+1,value.length)));
            return;
          }
        }
        controller.close();
        await reader.cancel();
      }catch(error){controller.error(error)}
    },cancel(){return reader.cancel()}});
  }
  const length=bounds?bounds[1]-bounds[0]+1:result.blob.size;
  const download=new URL(request.url).searchParams.has('download');
  const filename=(video.info.title||id).replace(/[^a-zA-Z0-9 _-]/g,'').trim().slice(0,110)||id;
  return new Response(stream,{status:bounds?206:200,headers:{'Content-Type':result.blob.contentType,
    'Cache-Control':'private, no-store','Accept-Ranges':'bytes',...(length?{'Content-Length':String(length)}:{}),
    ...(bounds?{'Content-Range':expected}:{}),
    ...(download?{'Content-Disposition':'attachment; filename="'+filename+'.mp4"'}:{})}});
}

export async function legacyMedia(id){
  if(writeStore()!=='r2'||!identifier(id))throw fail('Migration source unavailable.',404);
  const video=await current(await database(),id);
  if(!video||rowStore(video)!=='blob'||!validSha(video.info.sha))throw fail('Migration source unavailable.',404);
  const source=await storageGet('blob',pathFor(assetId(video),'video.mp4'));
  if(!source?.stream)throw fail('Migration source unavailable.',404);
  return new Response(source.stream,{headers:{'Content-Type':'video/mp4','Cache-Control':'private, no-store'}});
}
