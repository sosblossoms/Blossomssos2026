import crypto from 'node:crypto';
import {
  BOOLEAN_FLAG_VALUES,
  FutureSelfRecord,
  SEND_TOGGLE_VALUES,
  SHEET_COLUMNS,
  formatSheetBoolean,
  normalizeSendToggle,
  normalizeSheetBoolean,
} from './schema';
import { escapeSpreadsheetCell, unescapeSpreadsheetCell } from './escaping';

export const DEFAULT_GOOGLE_SPREADSHEET_ID =
  '1IBXN3RxXq-LXgv86iHGtlTevq935g-6Odg-7ZS1wigk';

export interface GoogleSheetsConfig {
  spreadsheetId: string;
  sheetName?: string;
  serviceAccountEmail: string;
  privateKey: string;
}

export function getGoogleSheetsConfig(): GoogleSheetsConfig | null {
  const spreadsheetId =
    process.env.GOOGLE_SHEETS_SPREADSHEET_ID?.trim() || DEFAULT_GOOGLE_SPREADSHEET_ID;
  const sheetName = process.env.GOOGLE_SHEETS_SHEET_NAME?.trim() || undefined;
  const serviceAccountEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim() || '';
  const rawKey = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.trim() || '';
  const privateKey = rawKey.replace(/\\n/g, '\n');

  if (!spreadsheetId || !serviceAccountEmail || !privateKey) {
    return null;
  }

  return { spreadsheetId, sheetName, serviceAccountEmail, privateKey };
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchGoogleWithRetry(
  url: string,
  init: RequestInit,
  maxAttempts = 4,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await fetch(url, init);
      if (res.status !== 429 && res.status < 500) {
        return res;
      }
      if (attempt >= maxAttempts) {
        return res;
      }
      const retryAfterSec = Number(res.headers.get('retry-after') || '0');
      const backoffMs =
        retryAfterSec > 0
          ? retryAfterSec * 1000
          : Math.floor(600 * Math.pow(2, attempt - 1) * (0.7 + Math.random() * 0.6));
      await sleep(backoffMs);
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts) throw error;
      await sleep(Math.floor(500 * Math.pow(2, attempt - 1)));
    }
  }
  throw lastError;
}

let cachedToken: { accessToken: string; expiresAtMs: number; cacheKey: string } | null = null;

async function getGoogleAccessToken(config: GoogleSheetsConfig): Promise<string> {
  const cacheKey = `${config.serviceAccountEmail}:${config.spreadsheetId}`;
  if (cachedToken && cachedToken.cacheKey === cacheKey && Date.now() < cachedToken.expiresAtMs - 60_000) {
    return cachedToken.accessToken;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: config.serviceAccountEmail,
      scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: 'https://oauth2.googleapis.com/token',
      exp: nowSec + 3600,
      iat: nowSec,
    }),
  );

  const unsignedJwt = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsignedJwt);
  signer.end();
  const signature = base64UrlEncode(signer.sign(config.privateKey));
  const assertion = `${unsignedJwt}.${signature}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text().catch(() => '');
    throw new Error(`Google OAuth token error (${tokenRes.status}): ${errText.slice(0, 200)}`);
  }

  const tokenJson = (await tokenRes.json()) as { access_token: string; expires_in?: number };
  cachedToken = {
    accessToken: tokenJson.access_token,
    expiresAtMs: Date.now() + (tokenJson.expires_in ?? 3600) * 1000,
    cacheKey,
  };

  return tokenJson.access_token;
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

const SHEET_COLUMN_PIXELS = [
  260, // A: ID
  170, // B: Name
  220, // C: Email
  185, // D: Theme
  360, // E: Message
  195, // F: Time
  110, // G: SendToggle
  105, // H: MailSent
  185, // I: SentAt
  250, // J: MessageId
  200, // K: Error
];

export class GoogleSheetsStore {
  private readonly config: GoogleSheetsConfig;
  private resolvedSheet: { title: string; sheetId: number } | null = null;

  constructor(config: GoogleSheetsConfig) {
    this.config = config;
  }

  private get baseUrl(): string {
    return `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(this.config.spreadsheetId)}`;
  }

  private async resolveSheetInfo(token: string): Promise<{ title: string; sheetId: number }> {
    if (this.resolvedSheet) {
      return this.resolvedSheet;
    }

    const res = await fetchGoogleWithRetry(`${this.baseUrl}?fields=sheets.properties(sheetId,title)`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Unable to inspect Google Sheet tabs (${res.status}): ${errText.slice(0, 200)}`);
    }

    const meta = (await res.json()) as {
      sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
    };
    const sheets = (meta.sheets ?? [])
      .map((s) => ({
        sheetId: s.properties?.sheetId ?? 0,
        title: s.properties?.title ?? '',
      }))
      .filter((s) => Boolean(s.title));

    const match = this.config.sheetName
      ? sheets.find((s) => s.title === this.config.sheetName)
      : sheets.find((s) => s.title === 'FutureSelf2027') ?? sheets[0];

    if (match) {
      this.resolvedSheet = match;
      return match;
    }

    this.resolvedSheet = { title: this.config.sheetName || 'Sheet1', sheetId: 0 };
    return this.resolvedSheet;
  }

  private quoteSheet(sheetName: string, range: string): string {
    const safeName = sheetName.replace(/'/g, "''");
    return `'${safeName}'!${range}`;
  }

  private async applySheetFormatting(token: string, sheetId: number): Promise<void> {
    const columnWidthRequests = SHEET_COLUMN_PIXELS.map((pixelSize, index) => ({
      updateDimensionProperties: {
        range: {
          sheetId,
          dimension: 'COLUMNS',
          startIndex: index,
          endIndex: index + 1,
        },
        properties: { pixelSize },
        fields: 'pixelSize',
      },
    }));

    const makeListValidation = (colIndex: number, values: readonly string[]) => ({
      setDataValidation: {
        range: {
          sheetId,
          startRowIndex: 1,
          startColumnIndex: colIndex,
          endColumnIndex: colIndex + 1,
        },
        rule: {
          condition: {
            type: 'ONE_OF_LIST',
            values: values.map((userEnteredValue) => ({ userEnteredValue })),
          },
          showCustomUi: true,
          strict: true,
        },
      },
    });

    const requests = [
      {
        updateSheetProperties: {
          properties: {
            sheetId,
            gridProperties: { frozenRowCount: 1 },
          },
          fields: 'gridProperties.frozenRowCount',
        },
      },
      {
        repeatCell: {
          range: {
            sheetId,
            startRowIndex: 0,
            endRowIndex: 1,
            startColumnIndex: 0,
            endColumnIndex: SHEET_COLUMNS.length,
          },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 0.24, green: 0.14, blue: 0.42 },
              textFormat: {
                foregroundColor: { red: 1, green: 0.99, blue: 0.96 },
                bold: true,
                fontSize: 10,
              },
              verticalAlignment: 'MIDDLE',
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat,verticalAlignment)',
        },
      },
      {
        repeatCell: {
          range: {
            sheetId,
            startRowIndex: 1,
            startColumnIndex: 4, // Column E: Message
            endColumnIndex: 5,
          },
          cell: {
            userEnteredFormat: {
              wrapStrategy: 'WRAP',
              verticalAlignment: 'TOP',
            },
          },
          fields: 'userEnteredFormat(wrapStrategy,verticalAlignment)',
        },
      },
      makeListValidation(6, SEND_TOGGLE_VALUES), // Column G: SendToggle (YES/NO)
      makeListValidation(7, BOOLEAN_FLAG_VALUES), // Column H: MailSent (TRUE/FALSE)
      ...columnWidthRequests,
    ];

    const res = await fetchGoogleWithRetry(`${this.baseUrl}:batchUpdate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requests }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Google Sheets formatting failed (${res.status}): ${errText.slice(0, 200)}`);
    }
  }

  /**
   * Ensures A1:K1 header columns exist and applies frozen header styling, column widths,
   * Message text wrapping, and strict dropdown validations for SendToggle & MailSent.
   */
  async initializeSheetSchema(): Promise<{ spreadsheetId: string; sheetTitle: string }> {
    const token = await getGoogleAccessToken(this.config);
    const { title, sheetId } = await this.resolveSheetInfo(token);
    await this.ensureHeaderRow(token, title, sheetId);
    await this.applySheetFormatting(token, sheetId);
    return { spreadsheetId: this.config.spreadsheetId, sheetTitle: title };
  }

  private async ensureHeaderRow(token: string, sheetName: string, sheetId: number): Promise<void> {
    const range = encodeURIComponent(this.quoteSheet(sheetName, 'A1:K1'));
    const res = await fetchGoogleWithRetry(`${this.baseUrl}/values/${range}?valueInputOption=RAW`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ values: [[...SHEET_COLUMNS]] }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Failed to initialize Google Sheet header (${res.status}): ${errText.slice(0, 200)}`);
    }

    await this.applySheetFormatting(token, sheetId).catch(() => undefined);
  }

  private async fetchRowsWithRowNumbers(): Promise<{
    sheetName: string;
    rows: Array<{ rowNumber: number; record: FutureSelfRecord }>;
  }> {
    const token = await getGoogleAccessToken(this.config);
    const { title: sheetName, sheetId } = await this.resolveSheetInfo(token);
    const range = encodeURIComponent(this.quoteSheet(sheetName, 'A1:K'));
    const res = await fetchGoogleWithRetry(`${this.baseUrl}/values/${range}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Google Sheets read failed (${res.status}): ${errText.slice(0, 200)}`);
    }

    const data = (await res.json()) as { values?: string[][] };
    const values = data.values ?? [];

    if (values.length === 0) {
      await this.ensureHeaderRow(token, sheetName, sheetId);
      return { sheetName, rows: [] };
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

    return { sheetName, rows };
  }

  async listRecords(): Promise<FutureSelfRecord[]> {
    const { rows } = await this.fetchRowsWithRowNumbers();
    return rows.map((item) => item.record);
  }

  async appendRecord(record: FutureSelfRecord): Promise<void> {
    const token = await getGoogleAccessToken(this.config);
    const { title: sheetName, sheetId } = await this.resolveSheetInfo(token);
    const checkRange = encodeURIComponent(this.quoteSheet(sheetName, 'A1:K1'));
    const headerCheck = await fetchGoogleWithRetry(`${this.baseUrl}/values/${checkRange}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (headerCheck.ok) {
      const headerJson = (await headerCheck.json()) as { values?: string[][] };
      if (!headerJson.values || headerJson.values.length === 0) {
        await this.ensureHeaderRow(token, sheetName, sheetId);
      }
    }

    const appendRange = encodeURIComponent(this.quoteSheet(sheetName, 'A:K'));
    const res = await fetchGoogleWithRetry(
      `${this.baseUrl}/values/${appendRange}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values: [recordToEscapedCells(record)] }),
      },
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Google Sheets append failed (${res.status}): ${errText.slice(0, 200)}`);
    }
  }

  async updateRecordsById(
    updates: Array<{ id: string; patch: Partial<FutureSelfRecord> }>,
  ): Promise<number> {
    if (updates.length === 0) return 0;
    const { sheetName, rows } = await this.fetchRowsWithRowNumbers();
    const rowById = new Map(rows.map((item) => [item.record.id, item]));
    const data: Array<{ range: string; values: string[][] }> = [];

    for (const { id, patch } of updates) {
      const existing = rowById.get(id);
      if (!existing) continue;
      const merged: FutureSelfRecord = { ...existing.record, ...patch, id };
      data.push({
        range: this.quoteSheet(sheetName, `A${existing.rowNumber}:K${existing.rowNumber}`),
        values: [recordToEscapedCells(merged)],
      });
    }

    if (data.length === 0) return 0;

    const token = await getGoogleAccessToken(this.config);
    const CHUNK_SIZE = 250;
    for (let i = 0; i < data.length; i += CHUNK_SIZE) {
      const slice = data.slice(i, i + CHUNK_SIZE);
      const res = await fetchGoogleWithRetry(`${this.baseUrl}/values:batchUpdate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          valueInputOption: 'RAW',
          data: slice,
        }),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Google Sheets batchUpdate failed (${res.status}): ${errText.slice(0, 200)}`);
      }
    }

    return data.length;
  }
}
