import path from 'node:path';
import fs from 'node:fs/promises';
import ExcelJS from 'exceljs';
import {
  BOOLEAN_FLAG_VALUES,
  FutureSelfRecord,
  MAX_MESSAGE_LENGTH,
  SEND_TOGGLE_VALUES,
  SHEET_COLUMNS,
  formatSheetBoolean,
  normalizeSendToggle,
} from './schema';
import { escapeSpreadsheetCell, unescapeSpreadsheetCell } from './escaping';
import { normalizeScheduleIso, sanitizeMessageBody } from './validation';

const COLUMN_WIDTHS: Record<number, number> = {
  1: 36, // A: ID
  2: 22, // B: Name
  3: 28, // C: Email
  4: 26, // D: Theme
  5: 54, // E: Message
  6: 26, // F: Time
  7: 13, // G: SendToggle
  8: 12, // H: MailSent
  9: 24, // I: SentAt
  10: 36, // J: MessageId
  11: 28, // K: Error
};

function extractCellString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') {
      return value.text;
    }
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text ?? '').join('');
    }
    if ('result' in value && value.result !== undefined) {
      return extractCellString(value.result as ExcelJS.CellValue);
    }
  }
  return String(value);
}

/**
 * Generates an optimized 11-column (A:K) Excel workbook matching the live database sheet
 * with frozen styled header, readable widths, wrapped Message column, dropdown validation
 * on SendToggle & MailSent, and formula-injection escaping.
 */
export async function buildControlPanelWorkbook(records: FutureSelfRecord[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Blossoms SOS 2026-27 New Year Mailer';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('FutureSelf2027', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  sheet.columns = SHEET_COLUMNS.map((header, idx) => ({
    header,
    key: header,
    width: COLUMN_WIDTHS[idx + 1] ?? 22,
  }));

  const headerRow = sheet.getRow(1);
  headerRow.height = 28;
  headerRow.eachCell((cell) => {
    cell.font = {
      name: 'Calibri',
      size: 11,
      bold: true,
      color: { argb: 'FFFFFCF5' },
    };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF3D246C' },
    };
    cell.alignment = {
      vertical: 'middle',
      horizontal: 'left',
    };
    cell.border = {
      bottom: { style: 'medium', color: { argb: 'FF5C4B99' } },
    };
  });

  for (const record of records) {
    const row = sheet.addRow([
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
    ]);

    row.alignment = { vertical: 'top', horizontal: 'left' };
    row.getCell(5).alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
    row.getCell(11).alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
  }

  const maxValidationRow = Math.max(records.length + 50, 200);
  const booleanFormula = `"${BOOLEAN_FLAG_VALUES.join(',')}"`;
  const toggleFormula = `"${SEND_TOGGLE_VALUES.join(',')}"`;

  for (let rowIndex = 2; rowIndex <= maxValidationRow; rowIndex += 1) {
    sheet.getCell(rowIndex, 7).dataValidation = {
      type: 'list',
      allowBlank: false,
      formulae: [toggleFormula],
      showErrorMessage: true,
      errorStyle: 'error',
      errorTitle: 'Invalid SendToggle',
      error: 'Choose YES or NO.',
    };
    sheet.getCell(rowIndex, 8).dataValidation = {
      type: 'list',
      allowBlank: false,
      formulae: [booleanFormula],
      showErrorMessage: true,
      errorStyle: 'error',
      errorTitle: 'Invalid MailSent',
      error: 'Choose TRUE or FALSE.',
    };
  }

  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: Math.max(records.length + 1, 2), column: SHEET_COLUMNS.length },
  };

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export async function writeControlPanelXlsxFile(
  filePath: string,
  records: FutureSelfRecord[],
): Promise<string> {
  const resolved = path.resolve(/*turbopackIgnore: true*/ filePath);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  const tempPath = `${resolved}.tmp-${process.pid}-${Date.now()}`;
  const buffer = await buildControlPanelWorkbook(records);
  await fs.writeFile(tempPath, buffer);
  await fs.rename(tempPath, resolved);
  return resolved;
}

export interface ImportedXlsxRow {
  rowNumber: number;
  id: string;
  sendToggle: 'YES' | 'NO';
  scheduleTime: string;
  message: string;
}

export interface ParsedXlsxImport {
  rows: ImportedXlsxRow[];
  validationErrors: Array<{ rowNumber: number; id: string; reason: string }>;
}

/**
 * Reads an edited .xlsx control panel and validates editable fields (`SendToggle`,
 * `Time`, `Message`) matched strictly by `ID`. Unescapes spreadsheet
 * formula-injection prefixes transparently.
 */
export async function readControlPanelXlsxFile(filePath: string): Promise<ParsedXlsxImport> {
  const resolved = path.resolve(/*turbopackIgnore: true*/ filePath);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(resolved);

  const sheet = workbook.getWorksheet('FutureSelf2027') ?? workbook.worksheets[0];
  if (!sheet) {
    throw new Error(`No worksheet found in ${resolved}`);
  }

  const headerRow = sheet.getRow(1);
  const headersByCol = new Map<string, number>();
  headerRow.eachCell((cell, colNumber) => {
    const label = extractCellString(cell.value).trim();
    if (label) {
      headersByCol.set(label, colNumber);
    }
  });

  for (const requiredCol of ['ID', 'Message', 'SendToggle']) {
    if (!headersByCol.has(requiredCol)) {
      throw new Error(`Missing required column "${requiredCol}" in worksheet header row.`);
    }
  }
  const colSchedule = headersByCol.get('Time') ?? headersByCol.get('ScheduleTime');
  if (!colSchedule) {
    throw new Error('Missing required column "Time" in worksheet header row.');
  }

  const colId = headersByCol.get('ID')!;
  const colMessage = headersByCol.get('Message')!;
  const colToggle = headersByCol.get('SendToggle')!;

  const rows: ImportedXlsxRow[] = [];
  const validationErrors: ParsedXlsxImport['validationErrors'] = [];

  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const id = unescapeSpreadsheetCell(extractCellString(row.getCell(colId).value)).trim();
    if (!id) {
      continue;
    }

    const rawToggle = unescapeSpreadsheetCell(extractCellString(row.getCell(colToggle).value)).trim().toUpperCase();
    if (rawToggle !== 'YES' && rawToggle !== 'NO') {
      validationErrors.push({
        rowNumber,
        id,
        reason: `Invalid SendToggle "${rawToggle}" (must be YES or NO).`,
      });
      continue;
    }

    const rawSchedule = unescapeSpreadsheetCell(extractCellString(row.getCell(colSchedule).value)).trim();
    const normalizedSchedule = normalizeScheduleIso(rawSchedule);
    if (!rawSchedule || !normalizedSchedule) {
      validationErrors.push({
        rowNumber,
        id,
        reason: `Invalid Time "${rawSchedule}".`,
      });
      continue;
    }

    const rawMessage = unescapeSpreadsheetCell(extractCellString(row.getCell(colMessage).value));
    const message = sanitizeMessageBody(rawMessage);
    if (!message) {
      validationErrors.push({
        rowNumber,
        id,
        reason: 'Message cannot be empty.',
      });
      continue;
    }
    if (message.length > MAX_MESSAGE_LENGTH) {
      validationErrors.push({
        rowNumber,
        id,
        reason: `Message exceeds ${MAX_MESSAGE_LENGTH} characters.`,
      });
      continue;
    }

    rows.push({
      rowNumber,
      id,
      sendToggle: normalizeSendToggle(rawToggle),
      scheduleTime: normalizedSchedule,
      message,
    });
  }

  return { rows, validationErrors };
}
