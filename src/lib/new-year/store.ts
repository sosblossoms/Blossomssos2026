import crypto from 'node:crypto';
import {
  DEFAULT_SEND_TOGGLE,
  FutureSelfRecord,
  SendToggle,
} from './schema';
import { DynamoDbStore, getDynamoDbConfig } from './dynamodb-adapter';
import { GsheetsCliStore, isGsheetsCliAvailable } from './gsheets-cli-adapter';
import { LocalWorkbookStore, resolveLocalPaths } from './local-adapter';
import { GoogleSheetsStore, getGoogleSheetsConfig } from './sheets-adapter';
import {
  readControlPanelXlsxFile,
  writeControlPanelXlsxFile,
} from './xlsx';
import type { ValidatedSubmission } from './validation';

export interface FutureSelfStore {
  listRecords(): Promise<FutureSelfRecord[]>;
  appendRecord(record: FutureSelfRecord): Promise<void>;
  updateRecordsById(
    updates: Array<{ id: string; patch: Partial<FutureSelfRecord> }>,
    options?: { syncXlsx?: boolean },
  ): Promise<number>;
  syncXlsx?: () => Promise<void>;
}

export class StoreNotConfiguredError extends Error {
  constructor() {
    super(
      'No durable store is configured. Set NEW_YEAR_DYNAMODB_TABLE (plus NEW_YEAR_AWS_* credentials) ' +
        'or the Google service-account variables. Refusing to write to ephemeral serverless storage.',
    );
    this.name = 'StoreNotConfiguredError';
  }
}

export async function createFutureSelfStore(): Promise<{
  backend: 'dynamodb' | 'google-sheets' | 'google-sheets-cli' | 'local';
  store: FutureSelfStore;
}> {
  const dynamoConfig = getDynamoDbConfig();
  if (dynamoConfig) {
    return {
      backend: 'dynamodb',
      store: new DynamoDbStore(dynamoConfig),
    };
  }
  const sheetsConfig = getGoogleSheetsConfig();
  if (sheetsConfig) {
    return {
      backend: 'google-sheets',
      store: new GoogleSheetsStore(sheetsConfig),
    };
  }
  if (await isGsheetsCliAvailable()) {
    return {
      backend: 'google-sheets-cli',
      store: new GsheetsCliStore(),
    };
  }
  // A serverless /tmp file vanishes with the instance: fail loudly instead of losing notes.
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  if (isServerless && process.env.NEW_YEAR_ALLOW_EPHEMERAL_STORE?.trim() !== 'true') {
    throw new StoreNotConfiguredError();
  }
  return {
    backend: 'local',
    store: new LocalWorkbookStore(),
  };
}

export function buildNewRecord(validated: ValidatedSubmission): FutureSelfRecord {
  const toggle: SendToggle = DEFAULT_SEND_TOGGLE;
  return {
    id: crypto.randomUUID(),
    name: validated.name,
    email: validated.email,
    theme: validated.theme,
    message: validated.message,
    scheduleTime: validated.scheduleTime,
    sendToggle: toggle,
    mailSent: false,
    sentAt: '',
    messageId: '',
    error: '',
  };
}

export async function findDuplicateSubmission(
  store: FutureSelfStore,
  email: string,
  message: string,
  scheduleTime: string,
): Promise<boolean> {
  const records = await store.listRecords();
  const normalizedTargetMessage = message.trim();

  return records.some(
    (record) =>
      !record.mailSent &&
      record.email.trim().toLowerCase() === email &&
      record.message.trim() === normalizedTargetMessage &&
      record.scheduleTime === scheduleTime,
  );
}

export async function exportStoreToXlsx(
  store: FutureSelfStore,
  outputPath = resolveLocalPaths().xlsxPath,
): Promise<{ outputPath: string; count: number }> {
  const records = await store.listRecords();
  const writtenPath = await writeControlPanelXlsxFile(outputPath, records);
  return { outputPath: writtenPath, count: records.length };
}

export interface SyncXlsxSummary {
  dryRun: boolean;
  totalSheetRows: number;
  matched: number;
  updated: number;
  unchanged: number;
  skippedAlreadySent: number;
  unknownIds: string[];
  validationErrors: Array<{ rowNumber: number; id: string; reason: string }>;
}

/**
 * Syncs edits from an .xlsx workbook back into the active store by matching rows strictly
 * on `ID`. Updates `SendToggle`, `Time`, and `Message`, while strictly refusing to
 * overwrite any row already marked `MailSent=TRUE`.
 */
export async function importXlsxToStore(
  store: FutureSelfStore,
  inputPath = resolveLocalPaths().xlsxPath,
  options: { dryRun?: boolean } = {},
): Promise<SyncXlsxSummary> {
  const dryRun = options.dryRun ?? false;
  const { rows, validationErrors } = await readControlPanelXlsxFile(inputPath);
  const existingRecords = await store.listRecords();
  const existingById = new Map(existingRecords.map((r) => [r.id, r]));

  const patches: Array<{ id: string; patch: Partial<FutureSelfRecord> }> = [];
  const unknownIds: string[] = [];
  let matched = 0;
  let unchanged = 0;
  let skippedAlreadySent = 0;

  for (const row of rows) {
    const current = existingById.get(row.id);
    if (!current) {
      unknownIds.push(row.id);
      continue;
    }

    matched += 1;

    // Never overwrite rows already sent (preserving MailSent, SentAt, and MessageId)
    if (current.mailSent) {
      skippedAlreadySent += 1;
      continue;
    }

    const changed =
      current.sendToggle !== row.sendToggle ||
      current.scheduleTime !== row.scheduleTime ||
      current.message !== row.message;

    if (!changed) {
      unchanged += 1;
      continue;
    }

    patches.push({
      id: row.id,
      patch: {
        sendToggle: row.sendToggle,
        scheduleTime: row.scheduleTime,
        message: row.message,
      },
    });
  }

  let updated = patches.length;
  if (!dryRun && patches.length > 0) {
    updated = await store.updateRecordsById(patches);
  }

  return {
    dryRun,
    totalSheetRows: rows.length,
    matched,
    updated,
    unchanged,
    skippedAlreadySent,
    unknownIds,
    validationErrors,
  };
}
