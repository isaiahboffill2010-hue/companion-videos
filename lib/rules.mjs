import {activeDelivery} from './delivery.mjs';
import { createHash, timingSafeEqual } from 'node:crypto';
const hash = value => createHash('sha256').update(value).digest();
export const same = (left,right) => Boolean(right) && timingSafeEqual(hash(left||''),hash(right));
export function dashboardAuth(request, env=process.env) {
  const header=request.headers.get('authorization')||'';
  if (!header.startsWith('Basic ') || !env.DASHBOARD_USER || !env.DASHBOARD_PASSWORD) return false;
  return same(Buffer.from(header.slice(6),'base64').toString(),env.DASHBOARD_USER+':'+env.DASHBOARD_PASSWORD);
}
export const workerAuth = request => same(request.headers.get('authorization'),'Bearer '+(process.env.STUDIO_SYNC_TOKEN||'').trim()) && Boolean(process.env.STUDIO_SYNC_TOKEN?.trim());
export const supported = ['instagram','tiktok','tiktok_business','youtube'];
export const platformKey = {instagram:'instagram-reels',tiktok:'tiktok',tiktok_business:'tiktok',youtube:'youtube-shorts'};
export const eligible = (account,allowed) => supported.includes(account.platform) && allowed.includes(account.id) && account.status==='connected' && !/teacherlyft/i.test(account.username||'');
export function status(video,deliveries) {
  if (deliveries.some(activeDelivery)) return 'Publishing';
  if (deliveries.some(d=>d.state==='scheduled')) return 'Scheduled';
  if (deliveries.some(d=>d.state==='failed')) return 'Failed to publish';
  if (deliveries.some(d=>d.state==='published')) return 'Published';
  return {pending:'Awaiting approval',approved:'Approved',rejected:'Rejected'}[video.review];
}
export function requiresDispatch(video,accounts,ids,enabled,confirm) {
  return enabled && confirm===true && video.review==='approved' && ids.length>0 &&
    ids.every(id=>accounts.some(a=>a.id===id && a.allowed && a.status==='connected'));
}
export function byteRange(value,size) {
  if (!value) return [0,size-1];
  const match=/^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1]&&!match[2])) return null;
  const start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2]));
  const end=match[1]&&match[2]?Math.min(size-1,Number(match[2])):size-1;
  return start<=end?[start,end]:null;
}
