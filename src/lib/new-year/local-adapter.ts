import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import type { FutureSelfRecord } from './schema';
import { writeControlPanelXlsxFile } from './xlsx';

const SLEEP_MS = 35;
const LOCK_STALE_MS = 30_000;

export function resolveLocalPaths() {
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  const defaultDir = isServerless ? os.tmpdir() : 'data';

  const storePath = path.resolve(
    /*turbopackIgnore: true*/ process.env.NEW_YEAR_STORE_PATH?.trim() ||
      path.join(defaultDir, 'new-year-messages.json'),
  );
  const xlsxPath = path.resolve(
    /*turbopackIgnore: true*/ process.env.NEW_YEAR_XLSX_PATH?.trim() ||
      path.join(defaultDir, 'new-year-2027-control-panel.xlsx'),
  );
  const lockPath = path.resolve(
    /*turbopackIgnore: true*/ process.env.NEW_YEAR_LOCK_PATH?.trim() ||
      path.join(defaultDir, 'new-year-sender.lock'),
  );
  return { storePath, xlsxPath, lockPath };
}

export async function withFileLock<T>(
  lockPath: string,
  fn: () => Promise<T>,
  timeoutMs = 15_000,
): Promise<T> {
  const resolved = path.resolve(/*turbopackIgnore: true*/ lockPath);
  await fs.mkdir(path.dirname(resolved), { recursive: true });

  const deadline = Date.now() + timeoutMs;
  let acquired = false;

  while (!acquired) {
    try {
      const handle = await fs.open(resolved, 'wx');
      await handle.writeFile(`${process.pid}:${new Date().toISOString()}`);
      await handle.close();
      acquired = true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') {
        throw error;
      }

      try {
        const stats = await fs.stat(resolved);
        if (Date.now() - stats.mtimeMs > LOCK_STALE_MS) {
          await fs.unlink(resolved).catch(() => undefined);
          continue;
        }
      } catch {
        // Lock was released concurrently
      }

      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for file lock at ${resolved}`);
      }

      await new Promise((resolve) => setTimeout(resolve, SLEEP_MS));
    }
  }

  try {
    return await fn();
  } finally {
    await fs.unlink(resolved).catch(() => undefined);
  }
}

async function readJsonRecords(storePath: string): Promise<FutureSelfRecord[]> {
  try {
    const raw = await fs.readFile(storePath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as FutureSelfRecord[]) : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

async function writeJsonAtomic(storePath: string, records: FutureSelfRecord[]): Promise<void> {
  await fs.mkdir(path.dirname(storePath), { recursive: true });
  const tempPath = `${storePath}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(tempPath, JSON.stringify(records, null, 2), 'utf8');
  await fs.rename(tempPath, storePath);
}

export class LocalWorkbookStore {
  private readonly storePath: string;
  private readonly xlsxPath: string;
  private readonly lockPath: string;

  constructor(paths = resolveLocalPaths()) {
    this.storePath = paths.storePath;
    this.xlsxPath = paths.xlsxPath;
    this.lockPath = `${paths.storePath}.lock`;
  }

  async listRecords(): Promise<FutureSelfRecord[]> {
    return readJsonRecords(this.storePath);
  }

  async appendRecord(record: FutureSelfRecord): Promise<void> {
    await withFileLock(this.lockPath, async () => {
      const records = await readJsonRecords(this.storePath);
      records.push(record);
      await writeJsonAtomic(this.storePath, records);
      await writeControlPanelXlsxFile(this.xlsxPath, records);
    });
  }

  async updateRecordsById(
    updates: Array<{ id: string; patch: Partial<FutureSelfRecord> }>,
    options: { syncXlsx?: boolean } = {},
  ): Promise<number> {
    if (updates.length === 0) return 0;
    const syncXlsx = options.syncXlsx ?? true;

    return withFileLock(this.lockPath, async () => {
      const records = await readJsonRecords(this.storePath);
      const patchById = new Map(updates.map((u) => [u.id, u.patch]));
      let updatedCount = 0;

      const next = records.map((record) => {
        const patch = patchById.get(record.id);
        if (!patch) return record;
        updatedCount += 1;
        return { ...record, ...patch, id: record.id };
      });

      if (updatedCount > 0) {
        await writeJsonAtomic(this.storePath, next);
        if (syncXlsx) {
          await writeControlPanelXlsxFile(this.xlsxPath, next);
        }
      }

      return updatedCount;
    });
  }

  async syncXlsx(): Promise<void> {
    await withFileLock(this.lockPath, async () => {
      const records = await readJsonRecords(this.storePath);
      await writeControlPanelXlsxFile(this.xlsxPath, records);
    });
  }

  getXlsxPath(): string {
    return this.xlsxPath;
  }
}
