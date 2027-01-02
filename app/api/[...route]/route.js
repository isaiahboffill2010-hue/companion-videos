import { dashboardAuth,workerAuth } from '../../../lib/rules.mjs';
import { accountList,legacyMedia,media,mutate,overview,publishingProgress,storageOverview,worker } from '../../../lib/service.mjs';
export const runtime='nodejs';
export const maxDuration=300;
const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
const errorResponse=error=>json({error:error.http||error.status||String(error.message).startsWith('Set DATABASE_URL')?error.message:'The request failed. Check the database, storage and provider configuration.'},error.http||502);
export async function GET(request,{params}){
  const [action,id,file]= (await params).route;
  if(action==='migration-source'){
    if(!workerAuth(request))return json({error:'Authentication required.'},401);
    try{return await legacyMedia(id)}catch(error){return errorResponse(error)}
  }
  if(!dashboardAuth(request))return json({error:'Authentication required.'},401);
  try{
    if(action==='media')return await media(request,id,file);
    if(action==='accounts')return json(await accountList());
    if(action==='publishing')return json(await publishingProgress());
    if(action==='overview')return json(await overview());
    if(action==='storage')return json(await storageOverview());
    return json({error:'Not found.'},404);
  }catch(error){return errorResponse(error)}
}
export async function POST(request,{params}){
  const [action]=(await params).route;
  const sync=action==='worker';
  if(!(sync?workerAuth(request):dashboardAuth(request)))return json({error:'Authentication required.'},401);
  if(!sync&&request.headers.get('origin')!==(process.env.DASHBOARD_ORIGIN||new URL(request.url).origin))return json({error:'Unexpected request origin.'},403);
  if(!request.headers.get('content-type')?.startsWith('application/json'))return json({error:'Expected JSON.'},415);
  try{
    const body=await request.json();
    return json(sync?await worker(body):await mutate(action,body));
  }catch(error){return errorResponse(error)}
}
