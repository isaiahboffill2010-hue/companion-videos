import { NextResponse } from 'next/server';
import { dashboardAuth, workerAuth } from './lib/rules.mjs';
export function proxy(req) {
  const path=req.nextUrl.pathname;
  const workerRoute=path==='/api/worker'||/^\/api\/migration-source\/[\w-]+$/.test(path);
  if (dashboardAuth(req) || (workerRoute && workerAuth(req))) return NextResponse.next();
  return new NextResponse('Authentication required',{status:401,headers:{'WWW-Authenticate':'Basic realm="Companion Studio", charset="UTF-8"','Cache-Control':'no-store'}});
}
export const config={matcher:['/((?!_next/static|_next/image).*)']};
