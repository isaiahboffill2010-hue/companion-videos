export const validLibraryKey=value=>typeof value==='string'&&/^[a-z0-9][a-z0-9-]{1,63}$/.test(value);
export const validSha=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export const assetId=video=>video.info.assetId??video.id;
export function syncDecision({current,matching,key,sha,versionAt}){
  if(current?.info.removed||matching?.info.removed)return 'retired';
  if(current?.info.previousShas?.includes(sha)||matching?.info.sha!==undefined&&matching.info.sha!==sha)return 'superseded';
  if(matching?.info.libraryKey&&matching.info.libraryKey!==key)return 'duplicate';
  if(current?.info.sha===sha||matching?.info.sha===sha)return 'current';
  if(current&&Date.parse(versionAt)<=Date.parse(current.info.versionAt||current.info.created))return 'superseded';
  return 'upload';
}
export function nextVideoInfo({current,info,id,key}){
  const previous=current?.info;
  return {...info,kind:'finished',assetId:id,libraryKey:key,
    previousShas:[...new Set([...(previous?.previousShas||[]),...(previous?.sha?[previous.sha]:[])])]};
}
