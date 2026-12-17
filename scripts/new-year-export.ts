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

import { createFutureSelfStore, exportStoreToXlsx } from '../src/lib/new-year/store';
import { resolveLocalPaths } from '../src/lib/new-year/local-adapter';

function getArgValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

async function main() {
  const outArg = getArgValue('--out') ?? getArgValue('--file');
  const outputPath = outArg || resolveLocalPaths().xlsxPath;
  const { backend, store } = await createFutureSelfStore();
  const result = await exportStoreToXlsx(store, outputPath);
  console.log(
    `Exported ${result.count} records from backend="${backend}" to ${result.outputPath}`,
  );
}

main().catch((error) => {
  console.error('Export failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
