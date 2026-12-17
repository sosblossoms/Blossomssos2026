export const SHEET_COLUMNS = [
  'ID',
  'Name',
  'Email',
  'Theme',
  'Message',
  'Time',
  'SendToggle',
  'MailSent',
  'SentAt',
  'MessageId',
  'Error',
] as const;

export type SheetColumn = (typeof SHEET_COLUMNS)[number];

export type SendToggle = 'YES' | 'NO';

export const SEND_TOGGLE_VALUES: readonly SendToggle[] = ['YES', 'NO'];

export const BOOLEAN_FLAG_VALUES = ['TRUE', 'FALSE'] as const;

export const DEFAULT_SCHEDULE_ISO =
  process.env.DEFAULT_SCHEDULE_ISO?.trim() || '2027-01-01 00:00:00';

/**
 * Formats an instant as readable IST (`YYYY-MM-DD HH:MM:SS`) for Google Sheets / Excel.
 */
export function formatIstDateTime(date: Date = new Date()): string {
  const istMs = date.getTime() + 330 * 60 * 1000;
  const d = new Date(istMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

export const DEFAULT_SEND_TOGGLE: SendToggle =
  process.env.DEFAULT_SEND_TOGGLE?.trim().toUpperCase() === 'NO' ? 'NO' : 'YES';

export const MAX_MESSAGE_LENGTH = 3000;
export const MAX_NAME_LENGTH = 120;
export const MAX_EMAIL_LENGTH = 254;

export const FUTURE_SELF_THEMES = [
  'Career & Studies',
  'Personal Growth & Mindset',
  'Gratitude & Relationships',
  'Health & Wellbeing',
  'Dreams & Bucket List',
] as const;

export type FutureSelfTheme = (typeof FUTURE_SELF_THEMES)[number];

export interface FutureSelfRecord {
  id: string;
  name: string;
  email: string;
  theme: string;
  message: string;
  scheduleTime: string;
  sendToggle: SendToggle;
  mailSent: boolean;
  sentAt: string;
  messageId: string;
  error: string;
}

export function normalizeSendToggle(value: unknown, fallback: SendToggle = DEFAULT_SEND_TOGGLE): SendToggle {
  if (typeof value !== 'string') return fallback;
  const upper = value.trim().toUpperCase();
  if (upper === 'YES' || upper === 'NO') return upper;
  return fallback;
}

export function normalizeSheetBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value !== 'string') return fallback;
  const upper = value.trim().toUpperCase();
  if (upper === 'TRUE' || upper === 'YES' || upper === '1') return true;
  if (upper === 'FALSE' || upper === 'NO' || upper === '0') return false;
  return fallback;
}

export function formatSheetBoolean(value: boolean): 'TRUE' | 'FALSE' {
  return value ? 'TRUE' : 'FALSE';
}

export function recordToRowValues(record: FutureSelfRecord): string[] {
  return [
    record.id,
    record.name,
    record.email,
    record.theme,
    record.message,
    record.scheduleTime,
    record.sendToggle,
    formatSheetBoolean(record.mailSent),
    record.sentAt,
    record.messageId,
    record.error,
  ];
}
