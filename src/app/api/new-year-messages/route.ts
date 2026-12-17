import { NextResponse } from 'next/server';
import { verifyCronAuthorization } from '@/lib/new-year/auth';
import {
  buildNewRecord,
  createFutureSelfStore,
  findDuplicateSubmission,
} from '@/lib/new-year/store';
import { validateFutureSelfSubmission } from '@/lib/new-year/validation';
import { buildControlPanelWorkbook } from '@/lib/new-year/xlsx';

export const runtime = 'nodejs';

const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 10;
const ipBuckets = new Map<string, number[]>();

function getClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  return realIp || 'unknown';
}

function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW_MS;

  if (ipBuckets.size > 500) {
    for (const [key, timestamps] of ipBuckets.entries()) {
      const active = timestamps.filter((ts) => ts >= windowStart);
      if (active.length === 0) {
        ipBuckets.delete(key);
      } else {
        ipBuckets.set(key, active);
      }
    }
  }

  const timestamps = (ipBuckets.get(ip) ?? []).filter((ts) => ts >= windowStart);
  if (timestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldestActive = timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldestActive + RATE_LIMIT_WINDOW_MS - now) / 1000));
    ipBuckets.set(ip, timestamps);
    return { allowed: false, retryAfterSec };
  }

  timestamps.push(now);
  ipBuckets.set(ip, timestamps);
  return { allowed: true, retryAfterSec: 0 };
}

export async function POST(request: Request) {
  const clientIp = getClientIp(request);
  const rate = checkRateLimit(clientIp);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Too many submissions in a short window. Please wait a few minutes and try again.' },
      {
        status: 429,
        headers: { 'Retry-After': String(rate.retryAfterSec) },
      },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Invalid JSON request payload.' },
      { status: 400 },
    );
  }

  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return NextResponse.json(
      { ok: false, error: 'Request payload must be a JSON object.' },
      { status: 400 },
    );
  }

  const validated = validateFutureSelfSubmission(body as Record<string, unknown>);
  if (!validated.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: validated.error,
        fieldErrors: validated.fieldErrors,
      },
      { status: 400 },
    );
  }

  // Silently return success to basic bots that fill the hidden honeypot field
  if (validated.data.isHoneypotTriggered) {
    return NextResponse.json(
      {
        ok: true,
        id: 'queued',
        scheduleTime: validated.data.scheduleTime,
      },
      { status: 201 },
    );
  }

  try {
    const { backend, store } = await createFutureSelfStore();
    const isDuplicate = await findDuplicateSubmission(
      store,
      validated.data.email,
      validated.data.message,
      validated.data.scheduleTime,
    );

    if (isDuplicate) {
      return NextResponse.json(
        {
          ok: false,
          error: 'This exact message is already scheduled for that email address.',
        },
        { status: 409 },
      );
    }

    const record = buildNewRecord(validated.data);
    await store.appendRecord(record);

    console.log(
      `New Year 2027 message stored: backend=${backend} id=${record.id} schedule=${record.scheduleTime}`,
    );

    return NextResponse.json(
      {
        ok: true,
        id: record.id,
        backend,
        scheduleTime: record.scheduleTime,
      },
      { status: 201 },
    );
  } catch (error) {
    const errName = error instanceof Error ? error.name : 'StorageError';
    console.error(`Failed to store New Year 2027 message (${errName})`);
    return NextResponse.json(
      { ok: false, error: 'Unable to save your message right now. Please try again shortly.' },
      { status: 500 },
    );
  }
}

/**
 * Protected admin download of the formatted Excel (.xlsx) control panel.
 * Requires Authorization: Bearer <CRON_SECRET>.
 */
export async function GET(request: Request) {
  const auth = verifyCronAuthorization(request.headers.get('authorization'));
  if (!auth.configured) {
    return NextResponse.json(
      { ok: false, error: 'CRON_SECRET is not configured on the server.' },
      { status: 503 },
    );
  }
  if (!auth.authorized) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 });
  }

  try {
    const { store } = await createFutureSelfStore();
    const records = await store.listRecords();
    const workbookBuffer = await buildControlPanelWorkbook(records);

    return new NextResponse(new Uint8Array(workbookBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="new-year-2027-control-panel.xlsx"',
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    const errName = error instanceof Error ? error.name : 'ExportError';
    console.error(`Control panel export failed (${errName})`);
    return NextResponse.json({ ok: false, error: 'Failed to export workbook.' }, { status: 500 });
  }
}
