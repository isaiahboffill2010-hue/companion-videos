import {activeDelivery} from './delivery.mjs';
export const platformKey = {instagram:'instagram-reels',tiktok:'tiktok',tiktok_business:'tiktok',youtube:'youtube-shorts'};
export function status(video,deliveries) {
  if(video.info?.kind==='test')return 'Test';
  if(video.info?.kind==='superseded')return 'Superseded';
  if (deliveries.some(activeDelivery)) return 'Publishing';
  if (deliveries.some(d=>d.state==='scheduled')) return 'Scheduled';
  if (deliveries.some(d=>['failed','upload-failed'].includes(d.state))) return 'Failed to publish';
  if (deliveries.some(d=>d.state==='published')) return 'Published';
  return {pending:'Awaiting approval',approved:'Approved',rejected:'Rejected'}[video.review];
}
