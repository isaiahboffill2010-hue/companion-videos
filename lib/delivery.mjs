export const activeDelivery=delivery=>['submitting','processing','uncertain'].includes(delivery.state)||delivery.state==='scheduled'&&delivery.immediate===true;
export const blocksSubmission=delivery=>Boolean(delivery&&delivery.state!=='cancelled');
export const safeRetry=delivery=>delivery?.state==='upload-failed';
export function deliveryLabel(delivery){
  if(!delivery)return 'Preparing';
  if(delivery.state==='submitting')return delivery.phase==='uploading'?'Uploading':'Preparing';
  if(activeDelivery(delivery))return 'Processing';
  return {published:'Published',scheduled:'Scheduled',failed:'Failed','upload-failed':'Failed',cancelled:'Cancelled'}[delivery.state]||'Checking status';
}
export function confirmedPostLink(platform,value){
  if(typeof value!=='string'||value.length>2048)return null;
  const domain={instagram:'instagram.com',youtube:'youtube.com',tiktok:'tiktok.com',tiktok_business:'tiktok.com'}[platform];
  try{
    const url=new URL(value);
    if(!domain||url.protocol!=='https:'||url.username||url.password||url.port)return null;
    if(url.hostname===domain||url.hostname.endsWith('.'+domain)||platform==='youtube'&&url.hostname==='youtu.be')return url.href;
  }catch{}
  return null;
}
export function providerFailure(reason){
  const detail=typeof reason==='string'?reason:'';
  if(/token|expired|authoriz|permission|scope/i.test(detail))return 'The platform rejected the account authorization. Check or reconnect the account before reviewing the failed delivery.';
  if(/quota|rate limit|too many/i.test(detail))return 'The platform reported a usage limit. Check the account limits before reviewing the failed delivery.';
  if(/video|media|format|aspect|duration/i.test(detail))return 'The platform rejected the media. Check its format, size and duration before reviewing the failed delivery.';
  return 'The platform reported a failed delivery. Check the Post for Me result before attempting any manual repost.';
}
