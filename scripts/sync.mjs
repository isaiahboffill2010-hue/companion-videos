import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { put } from '@vercel/blob/client';
import { validLibraryKey } from '../lib/library.mjs';
import { uploadR2 } from './r2-upload.mjs';
const origin=process.env.DASHBOARD_ORIGIN?.trim();
const token=process.env.STUDIO_SYNC_TOKEN?.trim();
const studio=resolve(process.argv[2]||'../Companion-Marketing/Studio');
const checkOnly=process.argv.includes('--check-only');
const marketing=dirname(studio);
const register=process.argv.indexOf('--register');
const jobFlag=process.argv.indexOf('--job'), onlyJob=jobFlag>=0?process.argv[jobFlag+1]:null;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const read=async path=>JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''));
const fingerprint=async path=>{const h=createHash('sha256');for await(const chunk of createReadStream(path))h.update(chunk);return h.digest('hex')};
async function call(action,extra={}){
  const url=new URL('/api/worker',origin);
  if(url.protocol!=='https:'&&!['localhost','127.0.0.1'].includes(url.hostname))throw Error('Dashboard origin must use HTTPS.');
  const r=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(290000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({action,...extra})});
  if(!r.ok)throw Object.assign(Error(r.status===507?'R2 storage limit or reservation conflict. Finished files remain saved locally.':'Dashboard worker returned HTTP '+r.status),{status:r.status});
  return r.json();
}
async function candidate(folder,job){
  const draftPath=join(folder,'distributionDraft.json');
  const [draft,exp,technical,review]=await Promise.all([read(draftPath),read(join(folder,'export.json')),read(join(folder,'technical.json')),read(join(folder,'creativeReview.json'))]);
  if(exp.status!=='approved-for-local-review'||technical.pass!==true||review.pass!==true||
    !/^[a-f0-9]{64}$/.test(exp.sha256)||draft.sha256!==exp.sha256||(review.mediaHash&&review.mediaHash!==exp.sha256)||(technical.sha256&&technical.sha256!==exp.sha256))return null;
  const [root,video]=await Promise.all([realpath(folder),realpath(exp.video)]);
  const rel=relative(root,video);
  if(rel.startsWith('..')||isAbsolute(rel)||!video.toLowerCase().endsWith('.mp4')||await fingerprint(video)!==exp.sha256)return null;
  const duration=Number(exp.seconds||draft.content.seconds), {mtime}=await stat(video);
  if(!(duration>0)||!['instagram-reels','tiktok','youtube-shorts'].every(k=>draft.platforms?.[k]))return null;
  const {topic,hook,category,storyStyle}=draft.content;
  const platforms=Object.fromEntries(['instagram-reels','tiktok','youtube-shorts'].map(k=>{
    const p=draft.platforms[k];
    return [k,{title:p.title,caption:p.caption,description:p.description,hashtags:p.hashtags}];
  }));
  return {id:'sha256-'+exp.sha256,key:'studio-'+job,video,
    info:{title:draft.content.title,description:draft.content.takeaway||platforms['youtube-shorts'].description,duration,created:mtime.toISOString(),versionAt:mtime.toISOString(),sha:exp.sha256,context:{topic,hook,category,storyStyle,seconds:duration},platforms}};
}
async function upload(x,identity,name,file,contentType,sizes){
  const id=x.id;
  const ticket=await call('upload-ticket',{...identity,...sizes,id,file:name,bytes:(await stat(file)).size});
  if(ticket.exists)return;
  if(ticket.store==='r2')return uploadR2(ticket,file);
  try{
    await put('studio/'+id+'/'+name,createReadStream(file),{access:'private',token:ticket.token,contentType,multipart:name==='video.mp4'});
  }catch(error){
    const code=error.statusCode||error.status;
    const reason=String(error.message).match(/quota|rate limit|forbidden|unauthorized|storage limit|invalid token|bad request|network|fetch failed|multipart|maximum|timeout|bandwidth/i)?.[0];
    if(!/already exists/i.test(error.message))throw Error('Private '+name+' upload failed ('+error.name+(code?', HTTP '+code:'')+(reason?', '+reason:'')+').');
  }
}
async function ingest(x){
  const identity={key:x.key,sha:x.info.sha,versionAt:x.info.versionAt};
  const {decision,previousSha}=await call('library-state',identity);
  if(decision!=='upload')return decision;
  const dir=await mkdtemp(join(tmpdir(),'companion-poster-'));
  try{
    const poster=join(dir,'poster.jpg');
    const ff=spawnSync(process.env.FFMPEG_EXE||'ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-ss',String(Math.min(4,x.info.duration*.23)),'-i',x.video,'-vf','scale=450:-2','-frames:v','1','-q:v','3',poster],{windowsHide:true});
    if(ff.status!==0||!(await stat(poster)).size)throw Error('FFmpeg thumbnail extraction failed.');
    const sizes={videoBytes:(await stat(x.video)).size,posterBytes:(await stat(poster)).size};
    await upload(x,identity,'video.mp4',x.video,'video/mp4',sizes);
    await upload(x,identity,'poster.jpg',poster,'image/jpeg',sizes);
    const result=await call('ingest',{key:x.key,id:x.id,info:x.info,previousSha});
    return result.saved?'synced':result.decision;
  }finally{await rm(dir,{recursive:true,force:true})}
}
async function importPerformance(){
  const observations=await call('performance');
  if(!observations.length)return;
  const db=new DatabaseSync(join(studio,'state','studio.sqlite'));
  try{
    db.exec('PRAGMA busy_timeout=5000');
    db.exec('CREATE TABLE IF NOT EXISTS post_metrics(job TEXT,platform TEXT,captured TEXT,remote TEXT,context TEXT,figures TEXT,PRIMARY KEY(job,platform,captured))');
    const insert=db.prepare('INSERT OR REPLACE INTO post_metrics VALUES (?,?,?,?,?,?)');
    for(const x of observations){
      insert.run('dashboard-'+x.id,x.platform,x.observed,x.id,JSON.stringify(x.context),JSON.stringify(x.metrics));
    }
  }finally{db.close()}
}
const allowedPlatforms=['instagram-reels','tiktok','youtube-shorts'];
async function contained(file){
  const base=await realpath(marketing), video=await realpath(resolve(marketing,file));
  const inside=relative(base,video);
  if(!inside||inside.startsWith('..')||isAbsolute(inside)||!video.toLowerCase().endsWith('.mp4'))throw Error('Export must be a Companion MP4 inside the marketing workspace.');
  return video;
}
const nonfinal=/(?:^|[\/\\ _.-])(?:test|preview|smoke|fixture|benchmark|proxy|picture|captioned|draft|intermediate|assets|workbench)(?=$|[\/\\ _.-])/i;
function checkFinalPath(video){
  if(nonfinal.test(relative(marketing,video)))throw Error('Register only the final production export, outside test and intermediate paths.');
}
async function fromFile(entry){
  if(!validLibraryKey(entry.key))throw Error('A stable video ID is required.');
  const video=await contained(entry.file);
  const ff=spawnSync(process.env.FFPROBE_EXE||'ffprobe',['-v','error','-show_entries','format=duration:stream=codec_type','-of','json',video],{encoding:'utf8',windowsHide:true});
  if(ff.status!==0)throw Error('FFprobe could not read the export.');
  const probe=JSON.parse(ff.stdout), duration=Number(probe.format?.duration);
  if(!probe.streams?.some(x=>x.codec_type==='video')||!Number.isFinite(duration)||duration<=0)throw Error('Export has no valid video stream.');
  if(typeof entry.title!=='string'||!entry.title.trim()||typeof entry.description!=='string'||!entry.description.trim())throw Error('Export title and description are required.');
  const sha=await fingerprint(video), {mtime}=await stat(video);
  if(entry.sha&&entry.sha!==sha)throw Error('The registered file changed. Register the finished correction again with the same video ID.');
  const platforms=entry.platforms??Object.fromEntries(allowedPlatforms.map(k=>[k,{title:entry.title.slice(0,100),caption:entry.description,description:entry.description,hashtags:['Companion']}]));
  return {id:'sha256-'+sha,key:entry.key,video,info:{sha,title:entry.title,description:entry.description,
    created:entry.created||mtime.toISOString(),versionAt:entry.versionAt||mtime.toISOString(),duration,kind:'finished',context:{topic:entry.title,seconds:duration},platforms}};
}
async function withRetry(x){
 for(let attempt=0;attempt<3;attempt++){
   try{return await ingest(x)}catch(error){
     if(attempt===2||[400,401,403,413,415,507].includes(error.status))throw error;
     await sleep(1000*2**attempt);
   }
 }
}
async function main(){
  if(register>=0){
    const [file,key,title,description]=process.argv.slice(register+1);
    if(!file||!validLibraryKey(key)||!title?.trim()||!description?.trim())throw Error('Pass the finished MP4 path, stable video ID, title and description.');
    const video=await contained(file);
    checkFinalPath(video);
    const sidecar=video+'.dashboard.json';
    let previous;
    try{previous=await read(sidecar)}catch(error){if(error.code!=='ENOENT')throw error}
    if(previous?.key&&previous.key!==key)throw Error('This export was registered to another video ID.');
    await writeFile(sidecar,JSON.stringify({key,title,description,versionAt:new Date().toISOString(),sha:await fingerprint(video)},null,2)+'\n');
  }
  if(!checkOnly&&(!origin||!token))throw Error('Set DASHBOARD_ORIGIN and STUDIO_SYNC_TOKEN in the shared .env.local. Registered files remain queued.');
  const report={timestamp:new Date().toISOString(),eligible:0,synced:0,failures:[]};
  const seen=new Set();
  async function processVideo(label,load){
    try{
      const x=await load();
      if(!x||seen.has(x.info.sha+'|'+x.key))return;
      seen.add(x.info.sha+'|'+x.key);
      report.eligible++;
      if(checkOnly)console.log('Eligible: '+x.info.title+' ('+x.info.duration+' seconds; '+(x.info.kind||'finished')+'; '+(x.initialReview||'pending')+')');
      else{const result=await withRetry(x);if(result==='synced'||result==='current')report.synced++;console.log(result+': '+x.info.title)}
    }catch(error){
      report.failures.push({title:label,reason:error.message});
      console.error('Sync failed for '+label+': '+error.message);
    }
  }
  if(onlyJob&&!/^[a-zA-Z0-9_-]+$/.test(onlyJob))throw Error('Invalid Studio job.');
  const backlog=onlyJob?[]:await read(new URL('./companion-backlog.json',import.meta.url));
  for(const entry of backlog)await processVideo(entry.title,()=>fromFile(entry));
  for(const folder of onlyJob?[]:await readdir(marketing,{withFileTypes:true,recursive:true})){
    if(!folder.isFile()||!folder.name.endsWith('.mp4.dashboard.json'))continue;
    const meta=join(folder.parentPath,folder.name), file=meta.slice(0,-'.dashboard.json'.length);
    const entry=await read(meta).catch(()=>null);
    if(!entry?.key||!entry.sha)continue;
    await processVideo(folder.name,async()=>{checkFinalPath(await contained(file));return fromFile({...entry,file})});
  }
  const root=join(studio,'state','jobs');
  for(const dir of await readdir(root,{withFileTypes:true})){
    if(!dir.isDirectory()||!/^[a-zA-Z0-9_-]+$/.test(dir.name)||onlyJob&&dir.name!==onlyJob)continue;
    await processVideo(dir.name,async()=>{
      try{return await candidate(join(root,dir.name),dir.name)}catch(e){if(e.code==='ENOENT')return null;throw e}
    });
  }
  if(!checkOnly){
    try{if(!onlyJob)await importPerformance()}catch{report.failures.push({title:'Analytics',reason:'Performance sync could not finish.'});console.error('Performance sync could not finish.')}
    if(!onlyJob&&process.env.STUDIO_R2_MONITOR==='1'){
      const file=join(studio,'state','r2-usage.json');
      const previous=await read(file).catch(()=>null);
      const checkedAt=new Date().toISOString();
      if(previous?.checkedAt?.slice(0,10)!==checkedAt.slice(0,10)){
        try{
          const usage=await call('storage-usage');
          const warning=usage.bytes+usage.reservedBytes>=usage.warningBytes;
          await writeFile(file,JSON.stringify({...usage,warning},null,2)+'\n');
          if(warning)console.warn('Studio R2 storage and pending uploads total at least 7 GB.');
        }catch{
          await writeFile(file,JSON.stringify({checkedAt,error:'R2 usage check failed',lastKnown:previous?.bytes??previous?.lastKnown??null})+'\n');
          console.warn('R2 usage check failed.');
        }
      }
    }
    await writeFile(join(studio,'state','dashboard-sync-latest.json'),JSON.stringify(report,null,2)+'\n');
  }
  if(report.failures.length||onlyJob&&!report.eligible)process.exitCode=1;
}
main().catch(error=>{console.error(error.message);process.exitCode=1});
