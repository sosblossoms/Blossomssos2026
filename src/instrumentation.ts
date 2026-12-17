/**
 * Optional in-process Sheet watcher started on Next.js Node server boot when
 * `ENABLE_SHEET_WATCHER=true` and `DRY_RUN=false` are configured.
 * Checks the active store periodically and dispatches any row whose `Time` is due.
 */
export async function register() {
  if (
    process.env.NEXT_RUNTIME !== 'nodejs' ||
    process.env.NEXT_PHASE === 'phase-production-build' ||
    process.env.ENABLE_SHEET_WATCHER?.trim().toLowerCase() !== 'true'
  ) {
    return;
  }

  const globalFlag = '__blossomsNewYearWatcherStarted';
  const g = globalThis as Record<string, unknown>;
  if (g[globalFlag]) return;
  g[globalFlag] = true;

  const intervalMs = Math.max(
    15_000,
    Number(process.env.WATCH_INTERVAL_MS || '30000') || 30_000,
  );

  const { createFutureSelfStore } = await import('@/lib/new-year/store');
  const { runNewYearSender } = await import('@/lib/new-year/sender');

  const tick = async () => {
    try {
      const { store } = await createFutureSelfStore();
      await runNewYearSender(store, { maxRuntimeMs: Math.max(10_000, intervalMs - 5_000) });
    } catch (error) {
      const name = error instanceof Error ? error.name : 'WatcherError';
      if (!name.includes('already active')) {
        console.error(`New Year sheet watcher tick error (${name})`);
      }
    }
  };

  console.log(`New Year 2027 Sheet watcher enabled (polling every ${Math.round(intervalMs / 1000)}s).`);
  const timer = setInterval(() => {
    void tick();
  }, intervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
}
