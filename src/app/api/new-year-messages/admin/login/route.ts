import { NextResponse } from 'next/server';
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_MAX_AGE_SEC,
  createAdminSessionToken,
  isAdminPasswordConfigured,
  verifyAdminPassword,
} from '@/lib/new-year/auth';

export const runtime = 'nodejs';

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 8;
const loginAttemptsByIp = new Map<string, number[]>();

function getClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return request.headers.get('x-real-ip')?.trim() || 'unknown';
}

function checkLoginRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const windowStart = now - LOGIN_WINDOW_MS;

  if (loginAttemptsByIp.size > 300) {
    for (const [key, list] of loginAttemptsByIp.entries()) {
      const active = list.filter((ts) => ts >= windowStart);
      if (active.length === 0) loginAttemptsByIp.delete(key);
      else loginAttemptsByIp.set(key, active);
    }
  }

  const timestamps = (loginAttemptsByIp.get(ip) ?? []).filter((ts) => ts >= windowStart);
  if (timestamps.length >= LOGIN_MAX_ATTEMPTS) {
    const oldest = timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + LOGIN_WINDOW_MS - now) / 1000));
    loginAttemptsByIp.set(ip, timestamps);
    return { allowed: false, retryAfterSec };
  }

  timestamps.push(now);
  loginAttemptsByIp.set(ip, timestamps);
  return { allowed: true, retryAfterSec: 0 };
}

export async function POST(request: Request) {
  if (!isAdminPasswordConfigured()) {
    return NextResponse.json(
      {
        ok: false,
        error: 'NEW_YEAR_ADMIN_PASSWORD is not configured on the server.',
      },
      { status: 503 },
    );
  }

  const ip = getClientIp(request);
  const rate = checkLoginRateLimit(ip);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Too many login attempts. Please wait a few minutes and try again.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const password =
    typeof body === 'object' && body !== null && 'password' in body && typeof body.password === 'string'
      ? body.password
      : '';

  if (!verifyAdminPassword(password)) {
    return NextResponse.json({ ok: false, error: 'Incorrect admin password.' }, { status: 401 });
  }

  // Clear attempt history on successful login
  loginAttemptsByIp.delete(ip);

  const proto =
    request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase() ||
    new URL(request.url).protocol.replace(':', '').toLowerCase();
  const isHttps = proto === 'https';

  const token = createAdminSessionToken();
  const response = NextResponse.json({ ok: true }, { status: 200 });
  response.cookies.set(ADMIN_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    path: '/',
    maxAge: ADMIN_SESSION_MAX_AGE_SEC,
  });

  return response;
}
