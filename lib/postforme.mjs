import fs from "node:fs";
import {createHash} from "node:crypto";
import {Readable,Transform} from "node:stream";

const origin="https://api.postforme.dev";
export const platforms={"instagram-reels":["instagram"],tiktok:["tiktok","tiktok_business"],"youtube-shorts":["youtube"]};
export const digest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const scalar=(n,f=1)=>typeof n==="number"&&Number.isFinite(n)?n*f:null;
export class ProviderError extends Error{
  constructor(operation,status){
    super(`Post for Me ${operation}: ${status? "HTTP "+status:"outcome unknown"}`);
    this.status=status;
  }
}
function boundedPath(value){
  const url=new URL(value,origin);
  if(url.origin!==origin||!url.pathname.startsWith("/v1/")||url.username||url.password)throw Error("Invalid API destination");
  return url;
}
export function api(key,transport=fetch){
  if(!key)throw Error("Post for Me API key is not configured");
  async function request(method,route,body){
    const url=boundedPath(route);
    for(let i=0;i<3;i++){
      let response;
      try{response=await transport(url,{method,redirect:"error",signal:AbortSignal.timeout(20000),
        headers:{Authorization:"Bearer "+key,...(body?{"Content-Type":"application/json"}:{})},
        ...(body?{body:JSON.stringify(body)}:{})});}
      catch{if(method==="GET"&&i<2){await new Promise(r=>setTimeout(r,250*(i+1)));continue;}throw new ProviderError(method,0);}
      if(response.ok){
        if(response.status===204)return null;
        try{return await response.json();}catch{throw new ProviderError(method,0);}
      }
      if(method==="GET"&&(response.status===429||response.status>=500)&&i<2){
        const retry=Number(response.headers.get("retry-after")??0);
        if(retry>3)throw new ProviderError(method,response.status);
        await new Promise(r=>setTimeout(r,Math.max(400*(i+1),retry*1000)));continue;
      }
      throw new ProviderError(method,response.status);
    }
  }
  async function upload(video,progress){
    const ticket=await request("POST","/v1/media/create-upload-url");
    const url=new URL(ticket.upload_url), media=new URL(ticket.media_url);
    if([url,media].some(u=>u.protocol!=="https:"||u.username||u.password))throw Error("Invalid media ticket");
    const total=fs.statSync(video).size;
    let sent=0,last=-10;
    const meter=new Transform({transform(chunk,encoding,done){
      sent+=chunk.length;
      const pct=Math.floor(sent*100/total);
      if(pct<last+10)return done(null,chunk);
      last=pct;
      Promise.resolve().then(()=>progress({bytes:sent,total,complete:false})).then(()=>done(null,chunk),done);
    }});
    const input=fs.createReadStream(video);
    input.on("error",error=>meter.destroy(error));
    try{
      const response=await transport(url,{method:"PUT",redirect:"error",duplex:"half",
        headers:{"Content-Type":"video/mp4","Content-Length":String(total)},body:Readable.toWeb(input.pipe(meter)),
        signal:AbortSignal.timeout(240000)});
      if(!response.ok)throw new ProviderError("media upload",response.status);
    }catch(error){
      if(error instanceof ProviderError)throw error;
      throw new ProviderError("media upload",0);
    }finally{input.destroy();meter.destroy();}
    await progress({bytes:total,total,complete:true});
    return media.href;
  }
  return {request,upload};
}
export function postBody(plan,media,draft){
  if(typeof draft!=="boolean")throw Error("Explicit delivery mode required");
  const {providerPlatform,account,externalId,copy,scheduleAt}=plan;
  const tags=copy.hashtags.map(t=>"#"+t).join(" ");
  const caption=[copy.caption,tags].filter(Boolean).join("\n\n");
  let options;
  if(providerPlatform==="instagram")options={caption,placement:"reels",is_ai_generated:true};
  else if(providerPlatform==="youtube")options={title:copy.title,description:[copy.description,tags].filter(Boolean).join("\n\n"),
    tags:copy.hashtags,privacy_status:plan.visibility,contains_synthetic_media:true,made_for_kids:false};
  else if(["tiktok","tiktok_business"].includes(providerPlatform))options={caption,
    privacy_status:plan.visibility,is_draft:false,is_ai_generated:true,auto_add_music:false};
  else throw Error("Unsupported platform");
  return {external_id:externalId,caption,social_accounts:[account],media:[{url:media}],
    platform_configurations:{[providerPlatform]:options},isDraft:draft,scheduled_at:draft?null:scheduleAt};
}
export function normalizeMetrics(platform,m){
  m=m??{};
  if(platform==="instagram")return {
    views:scalar(m.views),likes:scalar(m.likes),comments:scalar(m.comments),shares:scalar(m.shares),
    followers:scalar(m.follows),watchSeconds:scalar(m.ig_reels_video_view_total_time,.001),averageWatchSeconds:scalar(m.ig_reels_avg_watch_time,.001)};
  if(platform==="youtube")return {
    views:scalar(m.views),likes:scalar(m.likes),comments:scalar(m.comments),shares:scalar(m.shares),
    followers:scalar(m.subscribersGained),watchSeconds:scalar(m.estimatedMinutesWatched,60),averageWatchSeconds:scalar(m.averageViewDuration)};
  if(platform==="tiktok_business")return {
    views:scalar(m.video_views),likes:scalar(m.likes),comments:scalar(m.comments),shares:scalar(m.shares),
    followers:scalar(m.new_followers),watchSeconds:scalar(m.total_time_watched),averageWatchSeconds:scalar(m.average_time_watched)};
  return {views:scalar(m.view_count),likes:scalar(m.like_count),comments:scalar(m.comment_count),shares:scalar(m.share_count),
    followers:null,watchSeconds:null,averageWatchSeconds:null};
}
