import crypto from 'node:crypto';
import { cookies } from 'next/headers';

export const ADMIN_SESSION_COOKIE = 'blossoms_ny_admin';
export const ADMIN_SESSION_MAX_AGE_SEC = 12 * 60 * 60;

// SHA-256 digest of the default admin password; overridden whenever NEW_YEAR_ADMIN_PASSWORD is set.
const DEFAULT_ADMIN_PASSWORD_SHA256 =
  '5b4ebdb0987db819a0cebaaa70c0bb99d6132ba4166697c7914828c2760343a1';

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
  return Boolean(getAdminPassword() || DEFAULT_ADMIN_PASSWORD_SHA256);
}

export function verifyAdminPassword(candidate: string): boolean {
  if (!candidate) return false;
  const envPassword = getAdminPassword();
  const expectedDigest = envPassword
    ? crypto.createHash('sha256').update(envPassword, 'utf8').digest()
    : Buffer.from(DEFAULT_ADMIN_PASSWORD_SHA256, 'hex');
  const providedDigest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

function getSessionHmacKey(): Buffer {
  const explicit = process.env.NEW_YEAR_ADMIN_COOKIE_SECRET?.trim();
  if (explicit) {
    return crypto.createHash('sha256').update(explicit, 'utf8').digest();
  }
  const serverSecret =
    process.env.CRON_SECRET?.trim() ||
    process.env.NEW_YEAR_AWS_SECRET_ACCESS_KEY?.trim() ||
    'blossoms-admin';
  const passwordFactor = getAdminPassword() || DEFAULT_ADMIN_PASSWORD_SHA256;
  return crypto.createHash('sha256').update(`${passwordFactor}:${serverSecret}`, 'utf8').digest();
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
