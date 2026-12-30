export const platformKey = {instagram:'instagram-reels',tiktok:'tiktok',tiktok_business:'tiktok',youtube:'youtube-shorts'};
export function status(video,deliveries) {
  if (deliveries.some(d=>['scheduled','submitting','processing','uncertain'].includes(d.state))) return 'Scheduled';
  if (deliveries.some(d=>['failed','upload-failed'].includes(d.state))) return 'Failed to publish';
  if (deliveries.some(d=>d.state==='published')) return 'Published';
  return {pending:'Awaiting approval',approved:'Approved',rejected:'Rejected'}[video.review];
}


