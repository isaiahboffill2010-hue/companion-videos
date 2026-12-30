import { NextResponse } from 'next/server';
import { dashboardAuth, workerAuth } from './lib/rules.mjs';
export function proxy(req) {
  if (dashboardAuth(req) || (req.nextUrl.pathname==='/api/worker' && workerAuth(req))) return NextResponse.next();
  return new NextResponse('Authentication required',{status:401,headers:{'WWW-Authenticate':'Basic realm="Companion Studio", charset="UTF-8"','Cache-Control':'no-store'}});
}
export const config={matcher:['/((?!_next/static|_next/image).*)']};
