import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { escapeSpreadsheetCell, unescapeSpreadsheetCell } from './escaping';
import { resolveLocalPaths, withFileLock } from './local-adapter';
import {
  FutureSelfRecord,
  SHEET_COLUMNS,
  formatSheetBoolean,
  normalizeSendToggle,
  normalizeSheetBoolean,
} from './schema';
import { DEFAULT_GOOGLE_SPREADSHEET_ID } from './sheets-adapter';

const execFileAsync = promisify(execFile);

function runGsheetsCli(
  args: string[],
  options: { timeout: number; maxBuffer: number },
): Promise<{ stdout: string; stderr: string }> {
  if (process.platform === 'win32') {
    return execFileAsync('cmd.exe', ['/d', '/c', 'gsheets', ...args], options);
  }
  return execFileAsync('gsheets', args, options);
}

let cachedCliAvailable: boolean | null = null;
let cachedSheetTitle: string | null = null;

function resolveSpreadsheetId(): string {
  return process.env.GOOGLE_SHEETS_SPREADSHEET_ID?.trim() || DEFAULT_GOOGLE_SPREADSHEET_ID;
}

export async function isGsheetsCliAvailable(): Promise<boolean> {
  if (
    process.env.NEW_YEAR_LOCAL_ONLY?.trim() === 'true' ||
    Boolean(process.env.NEW_YEAR_STORE_PATH?.trim()) ||
    Boolean(process.env.VERCEL) ||
    Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME) ||
    process.env.CI === 'true'
  ) {
    return false;
  }

  if (cachedCliAvailable !== null) {
    return cachedCliAvailable;
  }

  try {
    const { stdout } = await runGsheetsCli(
      ['readonly', 'list-sheets', resolveSpreadsheetId(), '--json'],
      {
        timeout: 8_000,
        maxBuffer: 1024 * 1024,
      },
    );
    const parsed = JSON.parse(stdout || '[]') as Array<{ Title?: string; title?: string }>;
    const titles = parsed.map((item) => item.Title ?? item.title ?? '').filter((t) => Boolean(t));
    cachedSheetTitle = titles.find((t) => t === 'FutureSelf2027') ?? titles[0] ?? 'Sheet1';
    cachedCliAvailable = true;
  } catch {
    cachedCliAvailable = false;
  }

  return cachedCliAvailable;
}

function recordToEscapedCells(record: FutureSelfRecord): string[] {
  return [
    escapeSpreadsheetCell(record.id),
    escapeSpreadsheetCell(record.name),
    escapeSpreadsheetCell(record.email),
    escapeSpreadsheetCell(record.theme),
    escapeSpreadsheetCell(record.message),
    escapeSpreadsheetCell(record.scheduleTime),
    record.sendToggle,
    formatSheetBoolean(record.mailSent),
    escapeSpreadsheetCell(record.sentAt),
    escapeSpreadsheetCell(record.messageId),
    escapeSpreadsheetCell(record.error),
  ];
}

export class GsheetsCliStore {
  private readonly spreadsheetId: string;
  private readonly preferredSheetName?: string;

  constructor(
    spreadsheetId = resolveSpreadsheetId(),
    preferredSheetName = process.env.GOOGLE_SHEETS_SHEET_NAME?.trim() || undefined,
  ) {
    this.spreadsheetId = spreadsheetId;
    this.preferredSheetName = preferredSheetName;
  }

  private async resolveSheetTitle(): Promise<string> {
    if (this.preferredSheetName) return this.preferredSheetName;
    if (cachedSheetTitle) return cachedSheetTitle;

    try {
      const { stdout } = await runGsheetsCli(
        ['readonly', 'list-sheets', this.spreadsheetId, '--json'],
        { timeout: 10_000, maxBuffer: 1024 * 1024 },
      );
      const parsed = JSON.parse(stdout) as Array<{ Title?: string; title?: string }>;
      const titles = parsed
        .map((item) => item.Title ?? item.title ?? '')
        .filter((t) => Boolean(t));
      cachedSheetTitle = titles.find((t) => t === 'FutureSelf2027') ?? titles[0] ?? 'Sheet1';
    } catch {
      cachedSheetTitle = 'Sheet1';
    }

    return cachedSheetTitle;
  }

  private async runBatch(ops: Array<{ op: 'write' | 'append'; range: string; data: string[][] }>) {
    const tempFile = path.join(os.tmpdir(), `gsheets-batch-${process.pid}-${crypto.randomUUID()}.json`);
    try {
      await fs.writeFile(tempFile, JSON.stringify(ops), 'utf8');
      await runGsheetsCli(['mutate', 'batch', this.spreadsheetId, '-f', tempFile], {
        timeout: 30_000,
        maxBuffer: 4 * 1024 * 1024,
      });
    } finally {
      await fs.unlink(tempFile).catch(() => undefined);
    }
  }

  private async fetchRowsWithRowNumbers(): Promise<{
    sheetTitle: string;
    rows: Array<{ rowNumber: number; record: FutureSelfRecord }>;
  }> {
    const sheetTitle = await this.resolveSheetTitle();
    const range = `'${sheetTitle.replace(/'/g, "''")}'!A1:K`;
    const { stdout } = await runGsheetsCli(['readonly', 'read', this.spreadsheetId, range, '--json'], {
      timeout: 25_000,
      maxBuffer: 16 * 1024 * 1024,
    });

    const parsed = JSON.parse(stdout || '[]') as unknown;
    const values = Array.isArray(parsed) ? (parsed as string[][]) : [];

    if (values.length === 0) {
      await this.runBatch([
        {
          op: 'write',
          range: `'${sheetTitle.replace(/'/g, "''")}'!A1`,
          data: [[...SHEET_COLUMNS]],
        },
      ]);
      return { sheetTitle, rows: [] };
    }

    const rows: Array<{ rowNumber: number; record: FutureSelfRecord }> = [];
    const seenIds = new Set<string>();

    for (let i = 1; i < values.length; i += 1) {
      const row = values[i] ?? [];
      const id = unescapeSpreadsheetCell(row[0]).trim();
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);

      const messageId = unescapeSpreadsheetCell(row[9]);
      const mailSent = normalizeSheetBoolean(unescapeSpreadsheetCell(row[7]), Boolean(messageId));

      rows.push({
        rowNumber: i + 1,
        record: {
          id,
          name: unescapeSpreadsheetCell(row[1]),
          email: unescapeSpreadsheetCell(row[2]).trim().toLowerCase(),
          theme: unescapeSpreadsheetCell(row[3]),
          message: unescapeSpreadsheetCell(row[4]),
          scheduleTime: unescapeSpreadsheetCell(row[5]),
          sendToggle: normalizeSendToggle(unescapeSpreadsheetCell(row[6])),
          mailSent,
          sentAt: unescapeSpreadsheetCell(row[8]),
          messageId,
          error: unescapeSpreadsheetCell(row[10]),
        },
      });
    }

    return { sheetTitle, rows };
  }

  async listRecords(): Promise<FutureSelfRecord[]> {
    const { rows } = await this.fetchRowsWithRowNumbers();
    return rows.map((item) => item.record);
  }

  async appendRecord(record: FutureSelfRecord): Promise<void> {
    const { lockPath } = resolveLocalPaths();
    await withFileLock(`${lockPath}.gsheets`, async () => {
      const sheetTitle = await this.resolveSheetTitle();
      await this.runBatch([
        {
          op: 'append',
          range: `'${sheetTitle.replace(/'/g, "''")}'!A1`,
          data: [recordToEscapedCells(record)],
        },
      ]);
    });
  }

  async updateRecordsById(
    updates: Array<{ id: string; patch: Partial<FutureSelfRecord> }>,
  ): Promise<number> {
    if (updates.length === 0) return 0;
    const { lockPath } = resolveLocalPaths();

    return withFileLock(`${lockPath}.gsheets`, async () => {
      const { sheetTitle, rows } = await this.fetchRowsWithRowNumbers();
      const rowById = new Map(rows.map((item) => [item.record.id, item]));
      const ops: Array<{ op: 'write'; range: string; data: string[][] }> = [];

      for (const { id, patch } of updates) {
        const existing = rowById.get(id);
        if (!existing) continue;
        const merged: FutureSelfRecord = { ...existing.record, ...patch, id };
        ops.push({
          op: 'write',
          range: `'${sheetTitle.replace(/'/g, "''")}'!A${existing.rowNumber}`,
          data: [recordToEscapedCells(merged)],
        });
      }

      if (ops.length === 0) return 0;

      const CHUNK_SIZE = 250;
      for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
        await this.runBatch(ops.slice(i, i + CHUNK_SIZE));
      }

      return ops.length;
    });
  }
}
