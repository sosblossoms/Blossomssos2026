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

import { createFutureSelfStore, importXlsxToStore } from '../src/lib/new-year/store';
import { resolveLocalPaths } from '../src/lib/new-year/local-adapter';

function getArgValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const inArg = getArgValue('--in') ?? getArgValue('--file');
  const inputPath = inArg || resolveLocalPaths().xlsxPath;

  const { backend, store } = await createFutureSelfStore();
  const summary = await importXlsxToStore(store, inputPath, { dryRun });

  console.log(
    `Import ${dryRun ? '(dry-run preview)' : 'applied'} on backend="${backend}": rows=${summary.totalSheetRows}, matched=${summary.matched}, updated=${summary.updated}, unchanged=${summary.unchanged}, skippedAlreadySent=${summary.skippedAlreadySent}, unknownIds=${summary.unknownIds.length}, validationErrors=${summary.validationErrors.length}`,
  );

  if (summary.validationErrors.length > 0) {
    for (const issue of summary.validationErrors) {
      console.warn(`Row ${issue.rowNumber} (id=${issue.id}): ${issue.reason}`);
    }
  }
  if (summary.unknownIds.length > 0) {
    console.warn(`Unknown IDs not found in store: ${summary.unknownIds.join(', ')}`);
  }
}

main().catch((error) => {
  console.error('Import failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
