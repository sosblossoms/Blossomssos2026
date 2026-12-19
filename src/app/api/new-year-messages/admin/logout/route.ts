import { NextResponse } from 'next/server';
import { ADMIN_SESSION_COOKIE } from '@/lib/new-year/auth';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const proto =
    request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase() ||
    new URL(request.url).protocol.replace(':', '').toLowerCase();
  const isHttps = proto === 'https';

  const response = NextResponse.json({ ok: true }, { status: 200 });
  response.cookies.set(ADMIN_SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    path: '/',
    maxAge: 0,
  });
  return response;
}
