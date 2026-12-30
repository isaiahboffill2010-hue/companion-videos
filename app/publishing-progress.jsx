'use client';
import {ArrowUpRight,CheckCircle2,Clock,LoaderCircle,TriangleAlert,X} from 'lucide-react';
import {activeDelivery,deliveryLabel,safeRetry} from '../lib/delivery.mjs';

const bytes=value=>{
  const scale=value>=1048576?1048576:1024;
  return new Intl.NumberFormat('en',{maximumFractionDigits:1}).format(value/scale)+(scale===1048576?' MB':' KB');
};
function Destination({account,delivery,message,PlatformIcon,platformName,canRetry,onRetry}){
  const label=message&&!delivery?'Failed':deliveryLabel(delivery);
  const running=delivery?activeDelivery(delivery):!message;
  const uploaded=label==='Uploading'&&Number.isFinite(delivery?.upload?.bytes)&&Number.isFinite(delivery?.upload?.total)&&delivery.upload.total>0;
  const Icon=running?LoaderCircle:label==='Published'?CheckCircle2:label==='Failed'?TriangleAlert:Clock;
  return <li className="publish-destination">
    <div className="publish-account"><span className="publish-platform"><PlatformIcon platform={account.platform} size={18}/></span><span><strong>{account.username||platformName||account.id}</strong><small>{platformName||account.platform}</small></span></div>
    <div className={'publish-state '+(label==='Published'?'is-published':label==='Failed'?'is-failed':'')}><Icon size={16} className={running?'publishing-spin':''}/>{label}</div>
    {uploaded&&<div className="publish-transfer"><progress aria-label="Bytes transferred" value={delivery.upload.bytes} max={delivery.upload.total}/><small>{bytes(delivery.upload.bytes)} / {bytes(delivery.upload.total)} sent</small></div>}
    {(delivery?.error||message)&&<p className="publish-detail">{delivery?.error||message}</p>}
    {delivery?.state==='failed'&&!delivery.error&&<p className="publish-detail">Post for Me marked this delivery as failed. Check the provider result before any manual repost.</p>}
    {delivery?.url&&label==='Published'&&<a className="link publish-detail" href={delivery.url} target="_blank" rel="noopener noreferrer">View published post <ArrowUpRight size={15}/></a>}
    {safeRetry(delivery)&&<button className="button publish-retry" disabled={!canRetry} onClick={onRetry}>Retry upload</button>}
  </li>;
}
export default function PublishingProgress({video,poster,targets,deliveries,notice,pollError,PlatformIcon,names,canRetry,onRetry,close}){
  const entries=targets.map(target=>({target,delivery:deliveries.find(row=>row.account===target.id),message:notice.messages?.[target.id]}));
  const done=entries.filter(e=>e.delivery?.state==='published').length;
  const running=entries.some(e=>e.delivery?activeDelivery(e.delivery):!e.message);
  const allPublished=done===entries.length&&done>0;
  return <div className="overlay publish-overlay"><section className="modal publish-modal" role="dialog" aria-modal="true" aria-labelledby="publish-progress-title" onKeyDown={event=>{
    if(event.key!=='Tab')return;
    const nodes=event.currentTarget.querySelectorAll('button:not(:disabled),a[href]');
    const first=nodes[0],last=nodes[nodes.length-1];
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
  }}>
    <div className="modal-head"><div><h2 id="publish-progress-title">{allPublished?'Publication complete':running?'Publishing progress':'Publication results'}</h2><p className="muted">{done} of {entries.length} destinations confirmed published</p></div><button autoFocus className="button icon" aria-label="Close publishing progress" onClick={close}><X size={20}/></button></div>
    <div className="publish-video"><img src={poster} alt=""/><div><h3>{video.info.title}</h3><p className="muted">{running?'You can close this window while publishing continues.':allPublished?'Post for Me confirmed delivery to every selected account.':'Review each destination’s latest status below.'}</p></div>{running&&<LoaderCircle className="publishing-spin" size={26}/>}</div>
    {pollError&&<p className="publish-poll-note" role="status">Status check unavailable. We’ll check again automatically.</p>}
    <ul className="publish-list" aria-label="Publishing destinations" aria-live="polite">{entries.map(({target,delivery,message})=><Destination key={target.id} account={target} delivery={delivery} message={message}
      PlatformIcon={PlatformIcon} platformName={names[target.platform]} canRetry={canRetry} onRetry={()=>onRetry(target.id)}/>)}</ul>
    <div className="publish-footer"><button className="button" onClick={close}>{allPublished?'Done':'Close'}</button></div>
  </section></div>;
}
