import {eligible} from './rules.mjs';
export const oauthPlatforms=['instagram','tiktok','tiktok_business','youtube','facebook','linkedin','x','pinterest','threads'];
const accountPath=id=>'/v1/social-accounts/'+encodeURIComponent(id);
export const validId=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(value);
export const protectedAccount=(account,ids=process.env.PROTECTED_SOCIAL_ACCOUNT_IDS||'')=>
  /teacherlyft/i.test(account.username||'')||ids.split(',').map(id=>id.trim()).includes(account.id);
export function publicAccount(account,prefs){
  const hidden=prefs.hidden.includes(account.id), protectedBrand=protectedAccount(account);
  let picture=null;
  try{const url=new URL(account.profile_photo_url);if(url.protocol==='https:'&&!url.username&&!url.password)picture=url.href}catch{}
  return {id:account.id,platform:account.platform,username:account.username,status:account.status,picture,hidden,
    companion:prefs.allowed.includes(account.id)&&!protectedBrand,allowed:!hidden&&!protectedBrand&&eligible(account,prefs.allowed),
    protected:protectedBrand,reconnectable:oauthPlatforms.includes(account.platform)};
}
export async function listAccounts(client,prefs){
  const items=new Map();
  let offset=0;
  for(let page=0;page<50;page++){
    const {data=[],meta}=await client.request('GET','/v1/social-accounts?limit=50&offset='+offset);
    for(const account of data)if(validId(account.id))items.set(account.id,publicAccount(account,prefs));
    const next=meta?.next;
    if(next==null&&!(Number.isFinite(meta?.total)&&offset+data.length<meta.total))break;
    const nextOffset=typeof next==='number'?next:offset+data.length;
    if(nextOffset<=offset||!data.length)break;
    offset=nextOffset;
  }
  return [...items.values()];
}
const error=(message,http=400)=>Object.assign(new Error(message),{http});
export async function authorize(client,body){
  const reconnect=body.account!==undefined;
  if(reconnect&&!validId(body.account))throw error('Invalid social account.');
  const existing=reconnect?await client.request('GET',accountPath(body.account)):null;
  const platform=existing?.platform??body.platform;
  if(!oauthPlatforms.includes(platform))throw error('Reconnect this platform in the Post for Me dashboard.');
  const connection=existing?.metadata?.connection_type;
  const instagramType=body.instagramType??(connection==='facebook'?'facebook':'instagram');
  if(platform==='instagram'&&!['instagram','facebook'].includes(instagramType))throw error('Invalid Instagram login type.');
  const response=await client.request('POST','/v1/social-accounts/auth-url',{
    platform,
    permissions:['posts','feeds'],
    ...(existing?.external_id?{external_id:existing.external_id}:{}),
    ...(platform==='instagram'?{platform_data:{instagram:{connection_type:instagramType}}}:{}),
    ...(platform==='linkedin'?{platform_data:{linkedin:{connection_type:connection==='personal'?'personal':'organization'}}}:{})
  });
  const url=new URL(response.url);
  if(url.protocol!=='https:'||url.username||url.password)throw error('Invalid authorization URL.');
  return {url:url.href};
}
export async function disconnect(client,body,hasPending){
  if(!validId(body.account)||body.confirm!==true)throw error('Confirm the account disconnection.',403);
  const path=accountPath(body.account);
  const account=await client.request('GET',path);
  if(account.status==='disconnected')return {saved:true};
  if(await hasPending(body.account))throw error('Resolve this account’s scheduled or in-progress deliveries before disconnecting it.',409);
  await client.request('POST',path+'/disconnect');
  return {saved:true};
}
