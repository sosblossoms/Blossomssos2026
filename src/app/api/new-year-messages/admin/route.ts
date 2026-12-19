import { NextResponse } from 'next/server';
import { isAdminPasswordConfigured, isRequestAdminAuthenticated } from '@/lib/new-year/auth';
import { normalizeSendToggle } from '@/lib/new-year/schema';
import { createFutureSelfStore } from '@/lib/new-year/store';
import { normalizeScheduleIso } from '@/lib/new-year/validation';
import { buildControlPanelWorkbook } from '@/lib/new-year/xlsx';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  if (!isAdminPasswordConfigured()) {
    return NextResponse.json(
      { ok: false, error: 'NEW_YEAR_ADMIN_PASSWORD is not configured on the server.' },
      { status: 503 },
    );
  }
  if (!(await isRequestAdminAuthenticated())) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 });
  }

  try {
    const { backend, store } = await createFutureSelfStore();
    const records = await store.listRecords();

    const url = new URL(request.url);
    if (url.searchParams.get('format') === 'xlsx') {
      const workbookBuffer = await buildControlPanelWorkbook(records);
      return new NextResponse(new Uint8Array(workbookBuffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="new-year-2027-responses.xlsx"',
          'Cache-Control': 'no-store',
        },
      });
    }

    const total = records.length;
    const sent = records.filter((r) => r.mailSent).length;
    const paused = records.filter((r) => !r.mailSent && r.sendToggle === 'NO').length;
    const errored = records.filter((r) => !r.mailSent && Boolean(r.error)).length;
    const pending = records.filter((r) => !r.mailSent && r.sendToggle === 'YES' && !r.error).length;

    return NextResponse.json(
      {
        ok: true,
        backend,
        summary: { total, sent, pending, paused, errored },
        records: [...records].reverse(),
      },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
  } catch (error) {
    const errName = error instanceof Error ? error.name : 'StoreError';
    console.error(`Admin list failed (${errName})`);
    return NextResponse.json(
      { ok: false, error: 'Unable to load responses from storage.' },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  if (!isAdminPasswordConfigured()) {
    return NextResponse.json(
      { ok: false, error: 'NEW_YEAR_ADMIN_PASSWORD is not configured on the server.' },
      { status: 503 },
    );
  }
  if (!(await isRequestAdminAuthenticated())) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON payload.' }, { status: 400 });
  }

  if (typeof body !== 'object' || body === null) {
    return NextResponse.json({ ok: false, error: 'Invalid request body.' }, { status: 400 });
  }

  const input = body as {
    id?: unknown;
    sendToggle?: unknown;
    scheduleTime?: unknown;
    clearError?: unknown;
  };
  const id = typeof input.id === 'string' ? input.id.trim() : '';
  if (!id) {
    return NextResponse.json({ ok: false, error: 'Missing submission ID.' }, { status: 400 });
  }

  try {
    const { store } = await createFutureSelfStore();
    const records = await store.listRecords();
    const target = records.find((r) => r.id === id);
    if (!target) {
      return NextResponse.json({ ok: false, error: 'Submission not found.' }, { status: 404 });
    }
    if (target.mailSent) {
      return NextResponse.json(
        { ok: false, error: 'Sent messages are immutable and cannot be modified.' },
        { status: 409 },
      );
    }

    const patch: Partial<typeof target> = {};
    if (typeof input.sendToggle === 'string') {
      patch.sendToggle = normalizeSendToggle(input.sendToggle, target.sendToggle);
    }
    if (typeof input.scheduleTime === 'string') {
      const normalized = normalizeScheduleIso(input.scheduleTime);
      if (!normalized) {
        return NextResponse.json({ ok: false, error: 'Invalid Time format.' }, { status: 400 });
      }
      patch.scheduleTime = normalized;
    }
    if (input.clearError === true) {
      patch.error = '';
    }

    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ ok: false, error: 'No valid fields provided to update.' }, { status: 400 });
    }

    await store.updateRecordsById([{ id, patch }]);
    return NextResponse.json({ ok: true, id, patch }, { status: 200 });
  } catch (error) {
    const errName = error instanceof Error ? error.name : 'StoreError';
    console.error(`Admin update failed (${errName})`);
    return NextResponse.json({ ok: false, error: 'Unable to update submission.' }, { status: 500 });
  }
}
