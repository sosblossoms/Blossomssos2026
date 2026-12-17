function loadEnvFiles() {
  const load = (process as NodeJS.Process & { loadEnvFile?: (path: string) => void }).loadEnvFile;
  if (typeof load !== 'function') return;
  for (const envFile of ['.env.local', '.env']) {
    try {
      load(envFile);
    } catch {
      // Optional file may not exist
    }
  }
}

loadEnvFiles();

import { runNewYearSender, type SesTransport } from '../src/lib/new-year/sender';
import { createFutureSelfStore } from '../src/lib/new-year/store';

function getNumericArg(flag: string): number | undefined {
  const index = process.argv.indexOf(flag);
  if (index === -1) return undefined;
  const parsed = Number(process.argv[index + 1]);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : undefined;
}

function getStringArg(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

function resolveCliTransport(): SesTransport | undefined {
  if (process.argv.includes('--aws-cli')) return 'cli';
  const via = getStringArg('--via')?.trim().toLowerCase();
  if (via === 'cli' || via === 'sdk') return via;
  return undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runSinglePass(options: {
  dryRun: boolean;
  limit?: number;
  maxRuntimeMs?: number;
  testEmail?: string;
  transport?: SesTransport;
}) {
  const { backend, store } = await createFutureSelfStore();
  console.log(
    `Checking New Year 2027 queue (backend=${backend}, transport=${options.transport ?? process.env.SES_TRANSPORT ?? 'sdk'}, cliDryRun=${options.dryRun}, envDryRun=${process.env.DRY_RUN ?? 'true'})`,
  );

  const result = await runNewYearSender(store, {
    dryRun: options.dryRun,
    limit: options.limit,
    maxRuntimeMs: options.maxRuntimeMs,
    testEmail: options.testEmail,
    transport: options.transport,
  });

  if (result.validationIssues.length > 0) {
    for (const issue of result.validationIssues) {
      console.warn(`Validation issue on id=${issue.id}: ${issue.reason}`);
    }
  }

  console.log(
    `Completed pass: transport=${result.transport} dryRun=${result.dryRun} eligible=${result.counts.eligible} sent=${result.counts.sent} skipped=${result.counts.skipped} failed=${result.counts.failed} deferred=${result.counts.deferred} cutoffReached=${result.cutoffReached} quotaStopReached=${result.quotaStopReached}`,
  );
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const watch = process.argv.includes('--watch');
  const intervalMs = Math.max(5_000, getNumericArg('--interval-ms') ?? 30_000);
  const limit = getNumericArg('--limit');
  const maxRuntimeMs = getNumericArg('--max-runtime-ms');
  const testEmail = getStringArg('--test-email');
  const transport = resolveCliTransport();

  if (!watch || testEmail) {
    await runSinglePass({ dryRun, limit, maxRuntimeMs, testEmail, transport });
    return;
  }

  let running = true;
  const stop = () => {
    running = false;
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  console.log(
    `Starting continuous Google Sheet & SES watcher (poll interval=${Math.round(intervalMs / 1000)}s). Edit "Time" in the sheet to a past time or NOW to trigger automatic dispatch.`,
  );

  while (running) {
    try {
      await runSinglePass({ dryRun, limit, maxRuntimeMs, transport });
    } catch (error) {
      console.error('Watcher pass error:', error instanceof Error ? error.message : String(error));
    }
    if (!running) break;
    await sleep(intervalMs);
  }

  console.log('Watcher stopped gracefully.');
}

main().catch((error) => {
  console.error('Sender run failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
