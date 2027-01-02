import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { spawnSync } from 'node:child_process';
import { uploadR2 } from './r2-upload.mjs';

const origin=new URL(process.env.DASHBOARD_ORIGIN??'https://companion-videos.vercel.app');
const token=process.env.STUDIO_SYNC_TOKEN;
if(origin.protocol!=='https:'||origin.username||origin.password||!token)throw Error('Set the HTTPS dashboard origin and Studio worker token.');
const auth={Authorization:'Bearer '+token};
async function call(action,body={}){
  const response=await fetch(new URL('/api/worker',origin),{method:'POST',redirect:'error',
    headers:{...auth,'Content-Type':'application/json'},body:JSON.stringify({action,...body}),signal:AbortSignal.timeout(120000)});
  if(!response.ok)throw Object.assign(Error(action+' returned HTTP '+response.status),{status:response.status});
  return response.json();
}
async function digest(file){
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file))hash.update(chunk);
  return hash.digest('hex');
}
async function* videos(folder){
  for(const entry of await readdir(folder,{withFileTypes:true})){
    const file=join(folder,entry.name);
    if(entry.isDirectory()&&!['node_modules','frames','.git','.venv'].includes(entry.name))yield* videos(file);
    if(entry.isFile()&&/\.mp4$/i.test(entry.name))yield file;
  }
}
async function legacyBackup(row,file){
  const response=await fetch(new URL('/api/migration-source/'+encodeURIComponent(row.id),origin),
    {headers:auth,redirect:'error',signal:AbortSignal.timeout(300000)});
  if(!response.ok||!response.body)throw Error('No matching local backup and the private legacy source returned HTTP '+response.status+'.');
  await pipeline(response.body,createWriteStream(file));
  if((await stat(file)).size!==row.size||await digest(file)!==row.sha)throw Error('Legacy download does not match the registered MP4.');
}
async function migrate(row,local){
  const directory=await mkdtemp(join(tmpdir(),'companion-r2-'));
  try{
    const video=local??join(directory,'video.mp4');
    if(!local)await legacyBackup(row,video);
    const poster=join(directory,'poster.jpg');
    const frame=spawnSync(process.env.FFMPEG_EXE||'ffmpeg',['-v','error','-ss','1','-i',video,'-vf','scale=450:-2','-frames:v','1','-q:v','3',poster],{windowsHide:true});
    if(frame.status!==0)throw Error('Thumbnail extraction failed.');
    const sizes={videoBytes:(await stat(video)).size,posterBytes:(await stat(poster)).size};
    for(const [file,source] of [['video.mp4',video],['poster.jpg',poster]]){
      const request={id:row.id,sha:row.sha,file,bytes:file==='video.mp4'?sizes.videoBytes:sizes.posterBytes,...sizes};
      try{
        const ticket=await call('migration-ticket',request);
        if(!ticket.exists)await uploadR2(ticket,source);
      }catch(error){
        if(![409,412].includes(error.status)||!(await call('migration-ticket',request)).exists)throw error;
      }
    }
    await call('migration-commit',{id:row.id,sha:row.sha});
  }finally{await rm(directory,{recursive:true,force:true})}
}
async function main(){
  if(process.argv.includes('--usage')){console.log(await call('storage-usage'));return}
  const apply=process.argv.includes('--apply');
  const roots=process.argv.slice(2).filter(arg=>!arg.startsWith('--')).map(root=>resolve(root));
  const {writeStore,videos:rows}=await call('storage-inventory');
  if(apply&&writeStore!=='r2')throw Error('Enable R2 uploads on Vercel before applying the backfill.');
  const pending=rows.filter(row=>row.store==='blob');
  const sizes=new Set(pending.map(row=>row.size));
  const wanted=new Set(pending.map(row=>row.sha));
  const local=new Map();
  for(const root of roots)for await(const file of videos(root)){
    if(sizes.has((await stat(file)).size)){const sha=await digest(file);if(wanted.has(sha))local.set(sha,file)}
  }
  let needsAttention=0;
  for(const row of pending){
    if(!/^[a-f0-9]{64}$/.test(row.sha??'')||!Number.isSafeInteger(row.size)||row.size<=0){
      needsAttention++;console.log(row.title+': missing registered hash or size');continue;
    }
    if(!apply){console.log(row.title+(local.has(row.sha)?': matching local backup':': requires private legacy read'));continue}
    try{await migrate(row,local.get(row.sha));console.log(row.title+': migrated')}
    catch(error){needsAttention++;console.error(row.title+': '+error.message)}
  }
  console.log(JSON.stringify({apply,legacy:pending.length,matchingLocal:pending.filter(row=>local.has(row.sha)).length,needsAttention}));
  if(needsAttention)process.exitCode=1;
}
main().catch(error=>{console.error(error.message);process.exitCode=1});
