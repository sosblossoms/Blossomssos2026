import crypto from 'node:crypto';
import { cookies } from 'next/headers';

export const ADMIN_SESSION_COOKIE = 'blossoms_ny_admin';
export const ADMIN_SESSION_MAX_AGE_SEC = 12 * 60 * 60;

/**
 * Verifies an Authorization Bearer header against the configured secret using
 * constant-time digest comparison so secret length and prefix cannot be inferred.
 */
export function verifyCronAuthorization(authHeader: string | null): {
  authorized: boolean;
  configured: boolean;
} {
  const expectedSecret = process.env.CRON_SECRET?.trim() || '';
  if (!expectedSecret) {
    return { authorized: false, configured: false };
  }

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { authorized: false, configured: true };
  }

  const providedToken = authHeader.slice('Bearer '.length).trim();
  if (!providedToken) {
    return { authorized: false, configured: true };
  }

  const expectedDigest = crypto.createHash('sha256').update(expectedSecret, 'utf8').digest();
  const providedDigest = crypto.createHash('sha256').update(providedToken, 'utf8').digest();

  return {
    authorized: crypto.timingSafeEqual(expectedDigest, providedDigest),
    configured: true,
  };
}

export function getAdminPassword(): string {
  return process.env.NEW_YEAR_ADMIN_PASSWORD?.trim() || '';
}

export function isAdminPasswordConfigured(): boolean {
  return getAdminPassword().length > 0;
}

export function verifyAdminPassword(candidate: string): boolean {
  const expected = getAdminPassword();
  if (!expected || !candidate) return false;
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const providedDigest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

function getSessionHmacKey(): Buffer {
  const explicit = process.env.NEW_YEAR_ADMIN_COOKIE_SECRET?.trim();
  if (explicit) {
    return crypto.createHash('sha256').update(explicit, 'utf8').digest();
  }
  const base = `${getAdminPassword()}:${process.env.CRON_SECRET?.trim() || 'blossoms-admin'}`;
  return crypto.createHash('sha256').update(base, 'utf8').digest();
}

export function createAdminSessionToken(nowMs = Date.now(), ttlSec = ADMIN_SESSION_MAX_AGE_SEC): string {
  const payload = Buffer.from(
    JSON.stringify({ exp: nowMs + ttlSec * 1000 }),
    'utf8',
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionHmacKey())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyAdminSessionToken(token: string | undefined | null, nowMs = Date.now()): boolean {
  if (!isAdminPasswordConfigured() || !token) return false;
  const dot = token.indexOf('.');
  if (dot <= 0) return false;

  const payloadB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);
  if (!payloadB64 || !sigB64) return false;

  const expectedSig = crypto
    .createHmac('sha256', getSessionHmacKey())
    .update(payloadB64)
    .digest('base64url');

  const expectedDigest = crypto.createHash('sha256').update(expectedSig, 'utf8').digest();
  const providedDigest = crypto.createHash('sha256').update(sigB64, 'utf8').digest();
  if (!crypto.timingSafeEqual(expectedDigest, providedDigest)) {
    return false;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8'),
    ) as { exp?: unknown };
    return typeof parsed.exp === 'number' && parsed.exp > nowMs;
  } catch {
    return false;
  }
}

export async function isRequestAdminAuthenticated(): Promise<boolean> {
  const store = await cookies();
  const token = store.get(ADMIN_SESSION_COOKIE)?.value;
  return verifyAdminSessionToken(token);
}
