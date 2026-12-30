'use client';
import {useState} from 'react';
import {Camera, MonitorPlay, Music2, AtSign, Pin, Globe, Plus, RefreshCw, Ellipsis, EyeOff, Eye, Link2, Unplug, Users} from 'lucide-react';

const Facebook=({size=17})=><span aria-hidden="true" style={{fontSize:size,fontWeight:800}}>f</span>;
const Linkedin=({size=17})=><span aria-hidden="true" style={{fontSize:size,fontWeight:800}}>in</span>;
const XMark=({size=17})=><span aria-hidden="true" style={{fontSize:size}}>𝕏</span>;
const platforms=[
  ['instagram','Instagram',Camera],['tiktok','TikTok',Music2],['tiktok_business','TikTok Business',Music2],
  ['youtube','YouTube',MonitorPlay],['facebook','Facebook',Facebook],['linkedin','LinkedIn',Linkedin],
  ['x','X',XMark],['pinterest','Pinterest',Pin],['threads','Threads',AtSign]
];

function AccountRow({account:a,busy,integration,act,connect,confirm}){
  const [imageError,setImageError]=useState(false);
  const [,label,PlatformIcon]=platforms.find(([id])=>id===a.platform)??[a.platform,a.platform,Globe];
  const username=a.username||'Unnamed account';
  const connected=a.status==='connected';
  const status=connected?'Connected':a.status==='disconnected'?'Disconnected':(a.status||'Unknown').replaceAll('_',' ');
  function remove(){
    confirm('Disconnect '+username+'?',
      'This revokes access in the shared Post for Me project for '+label+'. Other workspaces using this connection will lose access too. The account record and history are preserved.',
      ()=>act('disconnect',{account:a.id,confirm:true},'Disconnected '+username+'. Account history was kept.'));
  }
  function authorize(){
    if(!a.reconnectable){window.open('https://app.postforme.dev/','_blank','noopener,noreferrer');return}
    connect({account:a.id},username);
  }
  return <div className="row managed-account">
    <div className="account-face">{a.picture&&!imageError?<img className="profile" src={a.picture} onError={()=>setImageError(true)} alt="" referrerPolicy="no-referrer"/>:<span className="avatar"><PlatformIcon size={18}/></span>}<span className="platform-mark" title={label}><PlatformIcon size={12}/></span></div>
    <div className="account-identity"><strong>{username}</strong><small>{label}{a.protected?' · Protected account':''}{a.hidden&&a.companion?' · Companion':''}</small></div>
    <span className={'badge account-status '+(connected?'green':'amber')}><i/>{status}</span>
    <div className="account-actions">
      <button className="button" disabled={busy||!integration} onClick={authorize}><RefreshCw size={14}/> Reconnect</button>
      <button className="button account-disconnect" disabled={busy||!integration||a.status==='disconnected'} onClick={remove}>Disconnect</button>
      <details className="account-menu">
        <summary className="button icon" aria-label={'Manage '+username}><Ellipsis size={19}/></summary>
        <div className="account-menu-panel" onClick={e=>e.currentTarget.closest('details').open=false}>
          <button disabled={busy||!integration} onClick={authorize}><RefreshCw size={15}/> Reconnect</button>
          <button disabled={busy||!integration||a.status==='disconnected'} onClick={remove}><Unplug size={15}/> Disconnect</button>
          <button disabled={busy} onClick={()=>act('visibility',{account:a.id,hidden:!a.hidden},a.hidden?'Account is visible in Companion Studio.':'Account hidden from Companion Studio.')}>{a.hidden?<Eye size={15}/>:<EyeOff size={15}/>} {a.hidden?'Show in workspace':'Hide from workspace'}</button>
          {(!a.protected&&['instagram','youtube','tiktok','tiktok_business'].includes(a.platform))&&<button disabled={busy||(!a.companion&&(a.hidden||!connected))} onClick={()=>act('assign',{account:a.id,allowed:!a.companion},a.companion?'Account removed from Companion destinations.':'Account added to Companion destinations.')}><Link2 size={15}/> {a.companion?'Remove from Companion':'Add to Companion'}</button>}
        </div>
      </details>
    </div>
  </div>;
}
export default function SocialAccounts({accounts,accountError,busy,integration,act,connect,confirm,refresh}){
  const [platform,setPlatform]=useState('instagram');
  const [instagramType,setInstagramType]=useState('instagram');
  const common={busy,integration,act,connect,confirm};
  const groups=[
    ['Companion accounts',accounts.filter(a=>a.companion&&!a.hidden),'Add accounts explicitly to make them available for Companion publishing.'],
    ['Other accounts',accounts.filter(a=>!a.companion&&!a.hidden),'New connections appear here until you add them to Companion.'],
    ['Hidden accounts',accounts.filter(a=>a.hidden),'Hidden accounts remain connected when authorized and stay out of publishing selections.']
  ];
  return <>
    <div className="toolbar account-toolbar">
      <select aria-label="Platform to connect" value={platform} onChange={e=>setPlatform(e.target.value)}>{platforms.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select>
      {platform==='instagram'&&<select aria-label="Instagram login method" value={instagramType} onChange={e=>setInstagramType(e.target.value)}><option value="instagram">Instagram login</option><option value="facebook">Facebook login</option></select>}
      <button className="button primary" disabled={busy||!integration} onClick={()=>connect({platform,...(platform==='instagram'?{instagramType}:{})})}><Plus size={16}/> Connect another account</button>
      <button className="button" onClick={refresh}><RefreshCw size={16}/> Refresh</button>
    </div>
    {accountError&&<div className="alert" role="alert">{accountError}</div>}
    {groups.map(([title,group,description])=><section key={title} className="account-section"><div className="section-head"><h2>{title}</h2><span className="muted">{group.length}</span></div>
      <p className="muted">{description}</p>
      <div className="panel account-rows">{group.length?group.map(a=><AccountRow key={a.id+'|'+a.picture} account={a} {...common}/>):<div className="account-empty muted"><Users size={18}/> No {title.toLowerCase()}</div>}</div>
    </section>)}
  </>;
}
