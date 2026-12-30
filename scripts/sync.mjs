import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, readdir, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { put } from '@vercel/blob';
const origin=process.env.DASHBOARD_ORIGIN;
const token=process.env.STUDIO_SYNC_TOKEN;
const studio=resolve(process.argv[2]||'../Companion-Marketing/Studio');
const checkOnly=process.argv.includes('--check-only');
const read=async path=>JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''));
const fingerprint=async path=>{const h=createHash('sha256');for await(const chunk of createReadStream(path))h.update(chunk);return h.digest('hex')};
async function call(action,extra={}){
  const url=new URL('/api/worker',origin);
  if(url.protocol!=='https:'&&!['localhost','127.0.0.1'].includes(url.hostname))throw Error('Dashboard origin must use HTTPS.');
  const r=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(290000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({action,...extra})});
  if(!r.ok)throw Error('Dashboard worker returned HTTP '+r.status);
  return r.json();
}
async function candidate(folder,job){
  const draftPath=join(folder,'distributionDraft.json');
  const [draft,exp,technical,review]=await Promise.all([read(draftPath),read(join(folder,'export.json')),read(join(folder,'technical.json')),read(join(folder,'creativeReview.json'))]);
  if(exp.status!=='approved-for-local-review'||technical.pass!==true||review.pass!==true||
    !/^[a-f0-9]{64}$/.test(exp.sha256)||draft.sha256!==exp.sha256||review.mediaHash!==exp.sha256)return null;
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
  return {id:job.slice(0,75)+'-'+exp.sha256.slice(0,16),video,
    info:{title:draft.content.title,duration,created:mtime.toISOString(),sha:exp.sha256,context:{topic,hook,category,storyStyle,seconds:duration},platforms}};
}
async function upload(path,file,contentType){
  try{
    await put(path,createReadStream(file),{access:'private',contentType,addRandomSuffix:false,allowOverwrite:false,multipart:contentType==='video/mp4'});
  }catch(error){
    if(!/already exists/i.test(error.message))throw Error('Private media upload failed.');
  }
}
async function ingest(x){
  if((await call('known',{id:x.id})).known)return;
  const dir=await mkdtemp(join(tmpdir(),'companion-poster-'));
  try{
    const poster=join(dir,'poster.jpg');
    const ff=spawnSync(process.env.FFMPEG_EXE||'ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-ss',String(Math.min(1.5,x.info.duration/2)),'-i',x.video,'-vf','scale=450:-2','-frames:v','1','-q:v','3',poster],{windowsHide:true});
    if(ff.status!==0)throw Error('FFmpeg thumbnail extraction failed.');
    await upload('studio/'+x.id+'/video.mp4',x.video,'video/mp4');
    await upload('studio/'+x.id+'/poster.jpg',poster,'image/jpeg');
    await call('ingest',{id:x.id,info:x.info});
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
async function main(){
  if(!checkOnly&&(!origin||!token||!process.env.BLOB_READ_WRITE_TOKEN))throw Error('Configure dashboard origin, worker token and Blob token.');
  let failures=0;
  const root=join(studio,'state','jobs');
  for(const dir of await readdir(root,{withFileTypes:true})){
    if(!dir.isDirectory()||!/^[a-zA-Z0-9_-]+$/.test(dir.name))continue;
    try{
      const x=await candidate(join(root,dir.name),dir.name);
      if(!x)continue;
      if(checkOnly)console.log('Eligible: '+x.info.title+' ('+x.info.duration+' seconds)');
      else{await ingest(x);console.log('Synced or already present: '+x.id)}
    }catch(e){if(e.code!=='ENOENT'){failures++;console.error('Sync failed for '+dir.name+'.')}}
  }
  if(!checkOnly)await importPerformance();
  if(failures)process.exitCode=1;
}
main().catch(()=>{console.error('Worker failed. Verify service configuration and connectivity.');process.exitCode=1});
