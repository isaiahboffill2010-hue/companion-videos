'use client';
import {useEffect,useRef,useState} from 'react';
import SocialAccounts from './social-accounts';
import PublishingProgress from './publishing-progress';
import {activeDelivery,blocksSubmission,safeRetry} from '../lib/delivery.mjs';
import {LayoutGrid,Film,Users,CalendarDays,BarChart3,Settings,ArrowUpRight,Play,RefreshCw,Plus,X,ChevronLeft,ChevronRight,Download,Trash2,CheckCircle2,Clock,Radio,Camera,MonitorPlay,Music2} from 'lucide-react';
import {status} from '../lib/view.mjs';
const nav=[['Overview',LayoutGrid],['Video Library',Film],['Social Accounts',Users],['Calendar',CalendarDays],['Analytics',BarChart3],['Settings',Settings]];
const icons={instagram:Camera,youtube:MonitorPlay,tiktok:Music2,tiktok_business:Music2};
const names={instagram:'Instagram',youtube:'YouTube',tiktok:'TikTok',tiktok_business:'TikTok Business','instagram-reels':'Instagram Reels','youtube-shorts':'YouTube Shorts'};
const metrics=[['views','Views'],['likes','Likes'],['comments','Comments'],['shares','Shares'],['followers','Follower growth'],['watchSeconds','Watch time']];
const blank={videos:[],deliveries:[],settings:{target:1,times:['17:00'],zone:'America/New_York',budget:100,allowed:[],destinations:[]}};
const count=(n)=>new Intl.NumberFormat('en',{notation:n>=10000?'compact':'standard',maximumFractionDigits:1}).format(n);
const date=(value,zone,options={month:'short',day:'numeric'})=>new Intl.DateTimeFormat('en',{...options,timeZone:zone}).format(new Date(value));
const sec=n=>`${Math.floor(n/60)}:${String(Math.floor(n%60)).padStart(2,'0')}`;
const tone=s=>s==='Published'?'green':s==='Approved'?'violet':s==='Rejected'||s==='Failed to publish'?'red':['Scheduled','Publishing'].includes(s)?'blue':'amber';
const media=(video,file)=>'/api/media/'+video.id+'/'+file;
const summarize=(rows,key)=>{const found=rows.map(r=>r.metrics?.[key]).filter(n=>typeof n==='number');return found.length?found.reduce((a,b)=>a+b,0):null};
const showMetric=(key,n)=>n===null?'—':key==='watchSeconds'?count(n/60)+' min':count(n);
function Badge({value}){return <span className={'badge '+tone(value)}><i/>{value}</span>}
function Icon({platform,size=17}){const C=icons[platform]||Radio;return <C size={size}/>}
function Empty({icon:C=Film,title,children}){return <div className="empty"><span><C size={24}/></span><h3>{title}</h3>{children&&<p>{children}</p>}</div>}
async function request(path,body){
 const r=await fetch('/api/'+path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const result=await r.json();
 if(!r.ok)throw Error(result.error||'Request failed.');
 return result;
}
function localInput(zone){return new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(Date.now()+3600000)).replace(' ','T')}
function scheduled(value,zone){
 const naive=new Date(value+'Z');
 if(!Number.isFinite(+naive))throw Error('Choose a date and time.');
 let output=naive;
 for(let i=0;i<3;i++){
   const local=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(output).replace(' ','T');
   if(local===value)return output.toISOString();
   output=new Date(+output+(+naive-Date.parse(local+'Z')));
 }
 throw Error('This local time is unavailable. Choose a different time.');
}
export default function Dashboard(){
 const [page,setPage]=useState('Overview'),[data,setData]=useState(blank),[accounts,setAccounts]=useState([]),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[accountError,setAccountError]=useState('');
 const [selected,setSelected]=useState(null),[filter,setFilter]=useState('All videos'),[query,setQuery]=useState('');
 const [storage,setStorage]=useState(undefined);
 useEffect(()=>{
   if(page!=='Overview')return;
   let active=true;
   const refresh=()=>request('storage').then(value=>{if(active)setStorage(value)}).catch(()=>{if(active)setStorage(null)});
   void refresh();
   const timer=setInterval(refresh,300000);
   return ()=>{active=false;clearInterval(timer)};
 },[page]);
 const [range,setRange]=useState('30'),[platform,setPlatform]=useState('all'),[period,setPeriod]=useState('Month'),[anchor,setAnchor]=useState(new Date());
 const [prefs,setPrefs]=useState(blank.settings),[dest,setDest]=useState([]),[tab,setTab]=useState('instagram-reels'),[caption,setCaption]=useState(''),[tags,setTags]=useState(''),[when,setWhen]=useState('');
 const [confirmation,setConfirmation]=useState(null);
 const [progress,setProgress]=useState(null), [progressOpen,setProgressOpen]=useState(false);
 const [dispatching,setDispatching]=useState(false), [pollError,setPollError]=useState(false);
 const dispatchLock=useRef(false);
 const authPoll=useRef(null);
 const zone=data.settings.zone, video=data.videos.find(v=>v.id===selected);
 const deliveries=id=>data.deliveries.filter(d=>d.video===id);
 const active=data.deliveries.filter(activeDelivery);
 const activeVideo=data.videos.find(v=>active.some(d=>d.video===v.id));
 const progressVideo=data.videos.find(v=>v.id===progress?.id);
 const destinationIds=dest.filter(id=>accounts.some(a=>a.id===id&&a.allowed)&&!blocksSubmission(deliveries(video?.id).find(d=>d.account===id)));
 const videoStatus=v=>status(v,deliveries(v.id));
 const byId=id=>data.videos.find(v=>v.id===id);
 async function load(){
   const [stats,social]=await Promise.allSettled([request('overview'),request('accounts')]);
   if(stats.status==='fulfilled'){setData(stats.value);setPrefs(stats.value.settings)}
   else setError(stats.reason.message);
   if(social.status==='fulfilled'){setAccounts(social.value);setAccountError('')}
   else setAccountError(social.reason.message);
   setLoading(false);
 }
 useEffect(()=>{
   const refresh=()=>{void load()};
   const callback=new URL(window.location.href);
   if(callback.searchParams.has('provider')&&callback.searchParams.has('isSuccess')){
     setPage('Social Accounts');
     setNotice(callback.searchParams.get('isSuccess')==='true'?'Authorization completed. Refreshing accounts.':'Authorization did not complete. You can try again.');
     for(const key of ['provider','projectId','isSuccess','accountIds','failedAccountIds','error'])callback.searchParams.delete(key);
     history.replaceState(null,'',callback);
     localStorage.setItem('companion-account-refresh',String(Date.now()));
   }else if(sessionStorage.getItem('companion-account-auth')){
     setPage('Social Accounts');
   }
   sessionStorage.removeItem('companion-account-auth');
   const storage=e=>{if(e.key==='companion-account-refresh'){clearInterval(authPoll.current);refresh()}};
   refresh();
   window.addEventListener('focus',refresh);
   window.addEventListener('pageshow',refresh);
   window.addEventListener('storage',storage);
   return()=>{clearInterval(authPoll.current);window.removeEventListener('focus',refresh);window.removeEventListener('pageshow',refresh);window.removeEventListener('storage',storage)};
 },[]);
 useEffect(()=>{const esc=e=>{if(e.key==='Escape'){if(confirmation)setConfirmation(null);else if(progressOpen)setProgressOpen(false);else setSelected(null)}};window.addEventListener('keydown',esc);return()=>window.removeEventListener('keydown',esc)},[confirmation,progressOpen]);
 const watchPublishing=progressOpen||dispatching||active.length>0;
 useEffect(()=>{
   if(!watchPublishing)return;
   let stopped=false,timer;
   async function refresh(){
     try{
       const state=await request('publishing');
       if(stopped)return;
       setData(previous=>({...previous,deliveries:state.deliveries}));
       setPollError(Boolean(state.errors));
     }catch{if(!stopped)setPollError(true)}
     finally{if(!stopped)timer=setTimeout(refresh,4500)}
   }
   void refresh();
   return()=>{stopped=true;clearTimeout(timer)};
 },[watchPublishing]);
 function copy(v,key){setTab(key);setCaption(v.info.platforms[key]?.caption||'');setTags((v.info.platforms[key]?.hashtags||[]).map(t=>'#'+t).join(' '))}
 function open(v){setSelected(v.id);copy(v,'instagram-reels');setDest(data.settings.destinations.filter(a=>accounts.some(x=>x.id===a&&x.allowed)&&!blocksSubmission(deliveries(v.id).find(d=>d.account===a))));setWhen(localInput(zone))}
 async function connect(body,username){
   const tab=window.open('about:blank','_blank');
   if(tab)tab.opener=null;
   setBusy(true);setError('');setNotice('');
   try{
     const result=await request('connect',body);
     if(!tab){
       sessionStorage.setItem('companion-account-auth','true');
       window.location.assign(result.url);
       return;
     }
     tab.location.replace(result.url);
     setNotice(username?'Choose '+username+' in the authorization tab.':'Choose the profile you want to add. Use the provider’s account switcher if needed.');
     clearInterval(authPoll.current);
     let checks=0;
     authPoll.current=setInterval(async()=>{
       if(++checks>=12||tab.closed){
         clearInterval(authPoll.current);
         void load();
         return;
       }
       try{setAccounts(await request('accounts'));setAccountError('')}catch{}
     },5000);
   }catch(e){tab?.close();setError(e.message)}
   finally{setBusy(false)}
 }
 async function act(path,body,message){
   setBusy(true);setError('');setNotice('');
   try{
     const result=await request(path,body);
     {
       const output=Array.isArray(result)?result.map(x=>nameFor(x.account)+': '+x.state).join(' · '):path==='refresh'&&result.errors?`${result.errors} delivery checks could not be completed.`:message;
       if(path==='delete-video')setSelected(null);
       await load();setNotice(output||'Saved.');
     }
   }catch(e){setError(e.message)}
   finally{setBusy(false)}
 }
 const nameFor=id=>accounts.find(a=>a.id===id)?.username||id;
 const published=data.deliveries.filter(d=>d.state==='published');
 const queued=data.deliveries.filter(d=>d.state==='scheduled'&&!d.immediate).sort((a,b)=>Date.parse(a.date)-Date.parse(b.date));
 const filtered=published.filter(d=>(platform==='all'||platform===d.platform)&&(range==='all'||Date.now()-Date.parse(d.date)<=Number(range)*86400000));
 const finished=v=>!v.info.kind||v.info.kind==='finished';
 const approved=data.videos.filter(v=>finished(v)&&v.review==='approved').length;
 const pending=data.videos.filter(v=>finished(v)&&v.review==='pending').length;
 const engagement=['likes','comments','shares'].map(k=>summarize(published,k));
 const statCards=[
   ['Videos produced',data.videos.length,Film],['Awaiting approval',pending,Clock],['Approved videos',approved,CheckCircle2],
   ['Scheduled videos',new Set(queued.map(d=>d.video)).size,CalendarDays],['Published videos',new Set(published.map(d=>d.video)).size,Radio],
   ['Connected accounts',accounts.filter(a=>a.status==='connected'&&!a.hidden).length,Users],['Total views',showMetric('views',summarize(published,'views')),Play],
   ['Total engagement',engagement.every(n=>n===null)?'—':count(engagement.reduce((a,b)=>a+(b||0),0)),BarChart3]
 ];
 const subtitle={'Overview':'Review your latest videos and keep your publishing on track.','Video Library':'Watch, review and prepare finished videos for release.','Social Accounts':'Manage connections and choose where Companion can publish.','Calendar':'See what’s scheduled and what’s already live.','Analytics':'Measure how your published videos perform.','Settings':'Manage publishing preferences and integrations.'};
 const list=data.videos.filter(v=>(filter==='All videos'||videoStatus(v)===filter)&&v.info.title.toLowerCase().includes(query.toLowerCase()));
 function thumb(v){return <img src={media(v,'poster.jpg')} alt="" loading="lazy"/>}
 function grid(videos){return videos.length?<div className="video-grid">{videos.map(v=><button className="video-card" onClick={()=>open(v)} key={v.id}><div className="poster">{thumb(v)}<span className="play"><Play size={20} fill="currentColor"/></span><span className="duration">{sec(v.info.duration)}</span></div><div className="video-info"><h3>{v.info.title}</h3><p>{date(v.info.created,zone,{month:'short',day:'numeric',year:'numeric'})}</p><Badge value={videoStatus(v)}/></div></button>)}</div>:<Empty title={loading?'Loading videos…':data.videos.length?'No matching videos':'No videos in the library'}>{data.videos.length?'Try a different search or status.':'Finished videos appear here when the Windows studio syncs.'}</Empty>}
 const switchPeriod=delta=>{const next=new Date(anchor);if(period==='Month')next.setMonth(next.getMonth()+delta,1);else next.setDate(next.getDate()+delta*7);setAnchor(next)};
 const dkey=value=>new Intl.DateTimeFormat('sv-SE',{timeZone:zone,dateStyle:'short'}).format(new Date(value));
 const anchorDate=dkey(anchor).split('-').map(Number);
 const virtual=new Date(Date.UTC(anchorDate[0],anchorDate[1]-1,period==='Month'?1:anchorDate[2],12));
 virtual.setUTCDate(virtual.getUTCDate()-((virtual.getUTCDay()+6)%7));
 const days=Array.from({length:period==='Month'?42:7},(_,i)=>new Date(+virtual+i*86400000));
 const confirm=(title,text,callback)=>setConfirmation({title,text,callback});
 function target(id,platform){
   const account=accounts.find(a=>a.id===id);
   return {id,platform:account?.platform||platform,username:account?.username};
 }
 function showProgress(v){
   setProgress({id:v.id,targets:deliveries(v.id).map(d=>target(d.account,d.platform)),messages:{}});
   setProgressOpen(true);
 }
 async function publish(v,ids,date,retry=false){
   if(dispatchLock.current)return;
   dispatchLock.current=true;setDispatching(true);setPollError(false);
   setProgress(previous=>{
     const prior=retry&&previous?.id===v.id?previous:{targets:[],messages:{}};
     const messages={...prior.messages};
     for(const id of ids)delete messages[id];
     return {id:v.id,targets:[...new Map([...prior.targets,...ids.map(id=>target(id))].map(a=>[a.id,a])).values()],messages};
   });
   setProgressOpen(true);
   try{
     const outcome=await request('dispatch',{id:v.id,accounts:ids,date,confirm:true,retry});
     const messages=Object.fromEntries(outcome.filter(x=>x.message).map(x=>[x.account,x.message]));
     setProgress(previous=>previous?.id===v.id?{...previous,messages:{...previous.messages,...messages}}:previous);
   }catch(e){
     const message=e.message==='Failed to fetch'?'Connection interrupted. Check the status before submitting again.':e.message;
     setProgress(previous=>previous?.id===v.id?{...previous,messages:{...previous.messages,...Object.fromEntries(ids.map(id=>[id,message]))}}:previous);
   }finally{
     try{const result=await request('publishing');setData(previous=>({...previous,deliveries:result.deliveries}));setPollError(Boolean(result.errors))}catch{setPollError(true)}
     dispatchLock.current=false;setDispatching(false);
   }
 }
 const schedule=(isNow)=>{let time;try{time=isNow?null:scheduled(when,zone)}catch(e){setError(e.message);return}
   if(!video||!destinationIds.length||dispatchLock.current)return;
   const labels=destinationIds.map(nameFor).join(', ');
   confirm(isNow?'Publish now?':'Confirm scheduled publication',isNow?`Publish “${video.info.title}” to ${labels} now?`:`Publish “${video.info.title}” to ${labels} on ${date(time,zone,{dateStyle:'medium',timeStyle:'short'})} (${zone})?`,()=>publish(video,destinationIds,time));
 };
 return <div className="shell">
 <aside className="sidebar"><a className="brand" href="/" aria-label="Companion Studio home"><span className="brand-icon"><Play size={18} fill="currentColor"/></span><div>Companion<span>Studio</span></div></a><nav aria-label="Main navigation">{nav.map(([label,C])=><button key={label} className={label===page?'active':''} aria-current={label===page?'page':undefined} onClick={()=>{setPage(label);setSelected(null)}} title={label}><C size={19}/><span>{label}</span></button>)}</nav><div className="sidebar-footer"><span className="avatar">CS</span><div>Companion Studio<small>Workspace</small></div></div></aside>
 <main><header className="top"><span>Workspace <ChevronRight size={13}/> {page}</span>{(activeVideo||progressVideo)&&!progressOpen&&<button className="button publishing-shortcut" onClick={()=>progressVideo?setProgressOpen(true):showProgress(activeVideo)}>Publishing progress</button>}<span className="secure"><span/> {data.publishEnabled?'Approval required':'Publishing disabled'}</span></header>
 <section className="content"><div className="heading"><div><h1>{page}</h1><p>{subtitle[page]}</p></div>{['Overview','Calendar','Analytics'].includes(page)&&<button className="button" onClick={()=>act('refresh',{},'Publishing and analytics refreshed.')} disabled={busy||!data.integration}><RefreshCw size={16}/> Refresh</button>}</div>
 {error&&<div className="alert" role="alert">{error}<button aria-label="Dismiss error" onClick={()=>setError('')}><X size={17}/></button></div>}
 {notice&&<div className="alert success" role="status">{notice}<button aria-label="Dismiss message" onClick={()=>setNotice('')}><X size={17}/></button></div>}
 {page==='Overview'&&<section className="panel settings" aria-label="R2 storage usage">
   <h2>Video storage</h2>
   {storage===undefined?<p className="muted">Checking private R2 usage…</p>:!storage?<p role="status">R2 usage is currently unavailable.</p>:<>
     <p><strong>{(storage.bytes/1e9).toFixed(2)} GB stored</strong> · {(storage.reservedBytes/1e9).toFixed(2)} GB reserved · {(storage.limitBytes/1e9).toFixed(0)} GB upload limit</p>
     <progress aria-label="Stored and reserved capacity" max={storage.limitBytes} value={Math.min(storage.limitBytes,storage.bytes+storage.reservedBytes)} />
     {storage.bytes+storage.reservedBytes>=storage.warningBytes&&<p className="alert" role="status">Storage and pending uploads have reached 7 GB. Any upload that would exceed 8 GB stays on the production computer.</p>}
     <p className="muted">Studio operations this month (UTC) · Class A {storage.classA.toLocaleString()} · Class B {storage.classB.toLocaleString()}</p>
     <small className="muted">Class A includes upload authorizations. Account-wide billable usage is available in Cloudflare.</small>
   </>}
 </section>}
 {page==='Overview'&&<><div className="stats">{statCards.map(([label,n,C])=><article className="stat" key={label}><div><span>{label}</span><C size={17}/></div><strong>{loading?'—':n}</strong></article>)}</div><div className="overview-columns"><section><div className="section-head"><h2>Recent videos</h2><button className="link" onClick={()=>setPage('Video Library')}>View library <ArrowUpRight size={15}/></button></div>{grid(data.videos.slice(0,3))}</section><section><div className="section-head"><h2>Upcoming posts</h2><button className="link" onClick={()=>setPage('Calendar')}>Calendar <ArrowUpRight size={15}/></button></div>{queued.length?<div className="panel rows">{queued.slice(0,6).map(d=><button className="row" key={d.video+d.account} onClick={()=>open(byId(d.video))}><Icon platform={d.platform}/><span><strong>{byId(d.video)?.info.title}</strong><small>{date(d.date,zone,{dateStyle:'medium',timeStyle:'short'})}</small></span><ChevronRight size={15}/></button>)}</div>:<Empty icon={CalendarDays} title="The calendar is clear">Scheduled posts will appear here.</Empty>}</section></div></>}
 {page==='Video Library'&&<><div className="toolbar"><input placeholder="Search videos" aria-label="Search videos" value={query} onChange={e=>setQuery(e.target.value)}/><select aria-label="Filter by status" value={filter} onChange={e=>setFilter(e.target.value)}>{['All videos','Awaiting approval','Approved','Rejected','Scheduled','Published','Failed to publish'].map(s=><option key={s}>{s}</option>)}</select></div>{grid(list)}</>}
 {page==='Social Accounts'&&<SocialAccounts accounts={accounts} accountError={accountError} busy={busy} integration={data.integration} act={act} connect={connect} confirm={confirm} refresh={load}/>}
 {page==='Calendar'&&<div className="panel calendar"><div className="toolbar"><div className="pager"><button className="button icon" aria-label="Previous period" onClick={()=>switchPeriod(-1)}><ChevronLeft size={18}/></button><button className="button icon" aria-label="Next period" onClick={()=>switchPeriod(1)}><ChevronRight size={18}/></button></div><h2>{date(anchor,zone,{month:'long',year:'numeric'})}</h2><div className="toggle">{['Month','Week'].map(p=><button className={p===period?'on':''} key={p} onClick={()=>setPeriod(p)}>{p}</button>)}</div></div><div className="calendar-grid">{['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=><div className="weekday" key={d}>{d}</div>)}{days.map(day=>{const k=day.toISOString().slice(0,10);return <div className={'day '+(day.getUTCMonth()!==anchorDate[1]-1?'muted':'')} key={k}><span className={k===dkey(new Date())?'today':''}>{day.getUTCDate()}</span>{[...queued,...published].filter(d=>dkey(d.date)===k).map(d=><button title={byId(d.video)?.info.title+' · '+names[d.platform]} key={d.video+d.account} onClick={()=>open(byId(d.video))}><Icon platform={d.platform} size={12}/><span>{date(d.date,zone,{hour:'numeric',minute:'2-digit'})} · {byId(d.video)?.info.title}</span></button>)}</div>})}</div></div>}
 {page==='Analytics'&&<><div className="toolbar"><select aria-label="Date range" value={range} onChange={e=>setRange(e.target.value)}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="all">All time</option></select><select aria-label="Social platform" value={platform} onChange={e=>setPlatform(e.target.value)}><option value="all">All platforms</option>{Object.entries(icons).map(([id])=><option key={id} value={id}>{names[id]}</option>)}</select></div><div className="stats">{metrics.map(([id,label])=><article className="stat" key={id}><div>{label}</div><strong>{showMetric(id,summarize(filtered,id))}</strong></article>)}</div><p className="muted analytics-note">Lifetime metrics for posts published in the selected period. A dash indicates unavailable data.</p><div className="overview-columns"><section><h2>Best-performing videos</h2><div className="panel rows">{data.videos.filter(v=>summarize(filtered.filter(d=>d.video===v.id),'views')!==null).sort((a,b)=>summarize(filtered.filter(d=>d.video===b.id),'views')-summarize(filtered.filter(d=>d.video===a.id),'views')).slice(0,8).map(v=><button className="row" key={v.id} onClick={()=>open(v)}>{thumb(v)}<span><strong>{v.info.title}</strong><small>{count(summarize(filtered.filter(d=>d.video===v.id),'views'))} views</small></span><ChevronRight size={16}/></button>)}{!filtered.some(d=>d.metrics?.views!=null)&&<Empty icon={BarChart3} title="No view data for this period"/>}</div></section><section><h2>Performance by platform</h2><div className="panel rows">{Object.keys(icons).filter(p=>platform==='all'||platform===p).map(p=><div className="row" key={p}><Icon platform={p}/><span><strong>{names[p]}</strong><small>{filtered.filter(d=>d.platform===p).length} posts in range</small></span><strong>{showMetric('views',summarize(filtered.filter(d=>d.platform===p),'views'))} views</strong></div>)}</div></section></div></>}
 {page==='Settings'&&<form className="panel settings" onSubmit={e=>{e.preventDefault();act('settings',prefs)}}><h2>Publishing preferences</h2><div className="form-grid"><label>Daily video target<select value={prefs.target} onChange={e=>setPrefs({...prefs,target:Number(e.target.value)})}><option value="1">One video</option><option value="2">Two videos</option></select></label><label>Time zone<input required value={prefs.zone} onChange={e=>setPrefs({...prefs,zone:e.target.value})}/></label><label>Preferred publishing times<input type="time" value={prefs.times[0]} required onChange={e=>setPrefs({...prefs,times:[e.target.value,...prefs.times.slice(1)]})}/><input type="time" aria-label="Second publishing time" value={prefs.times[1]||''} onChange={e=>setPrefs({...prefs,times:e.target.value?[prefs.times[0],e.target.value]:[prefs.times[0]]})}/></label><label>Monthly budget limit (USD)<input type="number" min="0" max="100" value={prefs.budget} onChange={e=>setPrefs({...prefs,budget:Number(e.target.value)})}/></label></div><h3>Default Companion destinations</h3>{accounts.filter(a=>a.allowed).map(a=><label key={a.id} className="check"><input type="checkbox" checked={prefs.destinations.includes(a.id)} onChange={e=>setPrefs({...prefs,destinations:e.target.checked?[...prefs.destinations,a.id]:prefs.destinations.filter(id=>id!==a.id)})}/>{names[a.platform]} · {a.username}</label>)}{!accounts.some(a=>a.allowed)&&<p className="muted">Choose Companion destinations in Social Accounts.</p>}<h3>Integrations</h3><p>Post for Me · {data.integration?(accountError?'Connection check failed':'Configured'):'Not configured'}</p><p>Human approval · Always required</p><button className="button primary" disabled={busy}>Save settings</button></form>}
 </section></main>
 {video&&<div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)setSelected(null)}}><section className="modal" role="dialog" aria-modal="true" aria-label={video.info.title}><div className="modal-head"><div><h2>{video.info.title}</h2><Badge value={videoStatus(video)}/></div><button className="button icon" aria-label="Close video" onClick={()=>setSelected(null)}><X size={20}/></button></div>{error&&<div className="alert" role="alert">{error}</div>}{notice&&<div className="alert success" role="status">{notice}</div>}<div className="review"><div><video controls playsInline preload="metadata" poster={media(video,'poster.jpg')} src={media(video,'video.mp4')}/><a className="button" href={media(video,'video.mp4')+'?download=1'}><Download size={16}/> Download MP4</a></div><div className="review-controls"><h3>Review</h3>{video.info.description&&<p className="muted">{video.info.description}</p>}{!finished(video)&&<p className="muted">Archived · {video.review==='pending'?'No historical approval recorded':video.review}</p>}<div className="toolbar"><button className="button primary" disabled={busy||!finished(video)||video.review==='approved'} onClick={()=>act('review',{id:video.id,review:'approved',sha:video.info.sha},'Approved for publishing.')}>Approve</button><button className="button" disabled={busy||!finished(video)||video.review==='rejected'} onClick={()=>act('review',{id:video.id,review:'rejected',sha:video.info.sha},'Video rejected.')}>Reject</button><button className="button account-disconnect" disabled={busy} onClick={()=>confirm('Delete this video?', 'Remove “'+video.info.title+'” from the library and prevent automatic reimport. The Windows project files are kept.',()=>act('delete-video',{id:video.id,sha:video.info.sha,confirm:true},'Video removed from the library.'))}><Trash2 size={16}/> Delete Video</button></div><h3>Publishing copy</h3><select aria-label="Caption platform" value={tab} onChange={e=>copy(video,e.target.value)}>{Object.keys(video.info.platforms).map(k=><option value={k} key={k}>{names[k]||k}</option>)}</select><textarea aria-label="Caption" rows="4" maxLength="2100" value={caption} onChange={e=>setCaption(e.target.value)}/><input aria-label="Hashtags" value={tags} onChange={e=>setTags(e.target.value)}/><button className="button" disabled={busy} onClick={()=>act('copy',{id:video.id,platform:tab,caption,hashtags:tags.trim().split(/\s+/).filter(Boolean).map(t=>t.replace(/^#/,''))},'Publishing copy saved.')}>Save copy</button><h3>Destinations</h3>{accounts.filter(a=>a.allowed).map(a=><label className="check" key={a.id}><input type="checkbox" checked={destinationIds.includes(a.id)} disabled={dispatching||blocksSubmission(deliveries(video.id).find(d=>d.account===a.id))} onChange={e=>setDest(e.target.checked?[...dest,a.id]:dest.filter(id=>id!==a.id))}/><Icon platform={a.platform}/>{a.username}</label>)}{!accounts.some(a=>a.allowed)&&<p className="muted">Assign a connected Companion account first.</p>}<label>Publishing time ({zone})<input type="datetime-local" value={when} onChange={e=>setWhen(e.target.value)}/></label><div className="toolbar"><button className="button primary" disabled={busy||!finished(video)||video.review!=='approved'||dispatching||!destinationIds.length||!data.publishEnabled} onClick={()=>schedule(true)}>Publish now</button><button className="button" disabled={busy||!finished(video)||video.review!=='approved'||dispatching||!destinationIds.length||!data.publishEnabled} onClick={()=>schedule(false)}>Schedule</button></div>{deliveries(video.id).length>0&&<button className="button" onClick={()=>showProgress(video)}>View publishing progress</button>}{deliveries(video.id).map(d=><div className="delivery" key={d.account}><span>{names[d.platform]} · {activeDelivery(d)?'Publishing':d.state} · {date(d.date,zone,{dateStyle:'short',timeStyle:'short'})}</span>{d.canEdit&&<div className="toolbar"><button className="button" disabled={busy} onClick={()=>{let t;try{t=scheduled(when,zone)}catch(e){setError(e.message);return}confirm('Reschedule post?',date(t,zone,{dateStyle:'medium',timeStyle:'short'}),()=>act('reschedule',{id:video.id,account:d.account,date:t,confirm:true}))}}>Reschedule</button><button className="button" disabled={busy} onClick={()=>confirm('Cancel scheduled post?',names[d.platform]+' · '+nameFor(d.account),()=>act('cancel',{id:video.id,account:d.account,confirm:true}))}>Cancel</button></div>}</div>)}</div></div></section></div>}
 {progressOpen&&progressVideo&&<PublishingProgress video={progressVideo} poster={media(progressVideo,'poster.jpg')} targets={progress.targets} deliveries={deliveries(progressVideo.id)} notice={progress} pollError={pollError} PlatformIcon={Icon} names={names} canRetry={!dispatching&&data.publishEnabled&&progressVideo.review==='approved'} close={()=>setProgressOpen(false)} onRetry={id=>{
   const delivery=deliveries(progressVideo.id).find(d=>d.account===id);
   if(safeRetry(delivery))confirm('Retry this upload?','No post was submitted during the failed upload. Retry only '+nameFor(id)+'?',()=>publish(progressVideo,[id],delivery.immediate?null:delivery.date,true));
 }}/>}
 {confirmation&&<div className="overlay confirm"><section className="panel confirmation" role="alertdialog" aria-modal="true" aria-label={confirmation.title}><h2>{confirmation.title}</h2><p>{confirmation.text}</p><div className="toolbar"><button autoFocus className="button" onClick={()=>setConfirmation(null)}>Go back</button><button className="button primary" onClick={()=>{const callback=confirmation.callback;setConfirmation(null);callback()}}>Confirm</button></div></section></div>}
 </div>
}
