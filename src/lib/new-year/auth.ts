import crypto from 'node:crypto';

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
