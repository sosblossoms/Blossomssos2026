import { NextResponse } from 'next/server';
import { verifyCronAuthorization } from '@/lib/new-year/auth';
import { runNewYearSender } from '@/lib/new-year/sender';
import { createFutureSelfStore } from '@/lib/new-year/store';

export const runtime = 'nodejs';
export const maxDuration = 60;

async function handleCron(request: Request) {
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

  const url = new URL(request.url);
  const dryRunParam = url.searchParams.get('dryRun');
  const limitParam = Number(url.searchParams.get('limit') || '0');
  const maxRuntimeParam = Number(url.searchParams.get('maxRuntimeMs') || '45000');

  try {
    const { backend, store } = await createFutureSelfStore();
    const result = await runNewYearSender(store, {
      dryRun: dryRunParam === 'true',
      limit: Number.isFinite(limitParam) && limitParam > 0 ? Math.floor(limitParam) : undefined,
      maxRuntimeMs:
        Number.isFinite(maxRuntimeParam) && maxRuntimeParam > 0
          ? Math.min(Math.floor(maxRuntimeParam), 50_000)
          : 45_000,
    });

    return NextResponse.json({ ok: true, backend, ...result }, { status: 200 });
  } catch (error) {
    const errName = error instanceof Error ? error.name : 'SenderError';
    console.error(`Cron sender execution failed (${errName})`);
    return NextResponse.json({ ok: false, error: 'Cron sender execution failed.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  return handleCron(request);
}

export async function GET(request: Request) {
  return handleCron(request);
}
