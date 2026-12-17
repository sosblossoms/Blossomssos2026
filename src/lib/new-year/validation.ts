import {
  DEFAULT_SCHEDULE_ISO,
  FUTURE_SELF_THEMES,
  FutureSelfTheme,
  MAX_EMAIL_LENGTH,
  MAX_MESSAGE_LENGTH,
  MAX_NAME_LENGTH,
} from './schema';

export interface SubmissionInput {
  name?: unknown;
  email?: unknown;
  confirmEmail?: unknown;
  theme?: unknown;
  message?: unknown;
  consent?: unknown;
  scheduleTime?: unknown;
  website?: unknown;
}

export interface ValidatedSubmission {
  name: string;
  email: string;
  theme: FutureSelfTheme;
  message: string;
  scheduleTime: string;
  isHoneypotTriggered: boolean;
}

export type ValidationField = 'name' | 'email' | 'confirmEmail' | 'theme' | 'message' | 'consent';

export interface ValidationFailure {
  ok: false;
  fieldErrors: Partial<Record<ValidationField, string>>;
  error: string;
}

export interface ValidationSuccess {
  ok: true;
  data: ValidatedSubmission;
}

const STRICT_EMAIL_RE =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function normalizeEmail(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  if (!email || email.length > MAX_EMAIL_LENGTH) return false;
  if (email.includes('..')) return false;
  const atIndex = email.indexOf('@');
  if (atIndex <= 0 || atIndex > 64) return false;
  const domain = email.slice(atIndex + 1);
  if (domain.length > 253) return false;
  const tld = domain.split('.').pop() ?? '';
  if (tld.length < 2) return false;
  return STRICT_EMAIL_RE.test(email);
}

export function isValidTheme(value: unknown): value is FutureSelfTheme {
  return typeof value === 'string' && (FUTURE_SELF_THEMES as readonly string[]).includes(value.trim());
}

const HAS_TZ_OFFSET_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const BARE_YMD_RE =
  /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?)?$/i;
const SLASH_OR_DASH_DMY_RE =
  /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[T ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?)?$/i;

function buildIstEpochMs(
  year: number,
  month: number,
  day: number,
  rawHour = 0,
  minute = 0,
  second = 0,
  ampm?: string,
): number | null {
  let hour = rawHour;
  if (ampm) {
    const upper = ampm.toUpperCase();
    if (upper === 'PM' && hour < 12) hour += 12;
    if (upper === 'AM' && hour === 12) hour = 0;
  }
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }
  // Verify calendar validity (e.g. reject Feb 30)
  const utcEquivalent = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(utcEquivalent);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  // Convert IST (+05:30) wall-clock components to UTC epoch ms
  return utcEquivalent - 330 * 60 * 1000;
}

/**
 * Parses a Sheet/Excel "Time" value into UTC epoch milliseconds.
 * Accepts "NOW"/"IMMEDIATE", ISO-8601 (`2027-01-01T00:00:00+05:30`, `...Z`),
 * human IST (`2027-01-01 00:00:00`, `2026-12-17 11:05 PM`), and Sheets slash formats
 * (`17/12/2026 23:05`, `12/17/2026 11:05 PM`). Assumes IST (+05:30) when offset is omitted.
 */
export function parseScheduleTimeMs(raw: unknown, nowMs = Date.now()): number | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/\s+IST$/i, '');
  if (!cleaned) return null;

  const upper = cleaned.toUpperCase();
  if (upper === 'NOW' || upper === 'IMMEDIATE') return nowMs;

  if (!HAS_TZ_OFFSET_RE.test(cleaned)) {
    const ymdMatch = BARE_YMD_RE.exec(cleaned);
    if (ymdMatch) {
      return buildIstEpochMs(
        Number(ymdMatch[1]),
        Number(ymdMatch[2]),
        Number(ymdMatch[3]),
        Number(ymdMatch[4] ?? 0),
        Number(ymdMatch[5] ?? 0),
        Number(ymdMatch[6] ?? 0),
        ymdMatch[7],
      );
    }

    const dmyMatch = SLASH_OR_DASH_DMY_RE.exec(cleaned);
    if (dmyMatch) {
      const p1 = Number(dmyMatch[1]);
      const p2 = Number(dmyMatch[2]);
      const year = Number(dmyMatch[3]);
      // Support both DD/MM/YYYY (default) and Google Sheets US MM/DD/YYYY when p2 > 12
      const [day, month] = p2 > 12 && p1 <= 12 ? [p2, p1] : [p1, p2];
      return buildIstEpochMs(
        year,
        month,
        day,
        Number(dmyMatch[4] ?? 0),
        Number(dmyMatch[5] ?? 0),
        Number(dmyMatch[6] ?? 0),
        dmyMatch[7],
      );
    }
  }

  const ms = Date.parse(cleaned);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Formats parsed sheet schedule strings back to clean `YYYY-MM-DD HH:MM:SS` (IST) when possible,
 * preserving "2027-01-01 00:00:00" readability across Excel & Google Sheets imports.
 */
export function normalizeScheduleIso(raw: unknown, fallbackIso: string = DEFAULT_SCHEDULE_ISO): string | null {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    const fallbackMs = parseScheduleTimeMs(fallbackIso);
    return fallbackMs === null ? '2027-01-01 00:00:00' : fallbackIso;
  }
  const ms = parseScheduleTimeMs(raw);
  if (ms === null) return null;
  const istDate = new Date(ms + 330 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${istDate.getUTCFullYear()}-${pad(istDate.getUTCMonth() + 1)}-${pad(istDate.getUTCDate())} ${pad(istDate.getUTCHours())}:${pad(istDate.getUTCMinutes())}:${pad(istDate.getUTCSeconds())}`;
}

export function sanitizeSingleLine(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(CONTROL_CHARS_RE, '').replace(/[\r\n]+/g, ' ').trim().slice(0, maxLength);
}

export function sanitizeMessageBody(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(CONTROL_CHARS_RE, '').replace(/\r\n/g, '\n').trim();
}

export function validateFutureSelfSubmission(input: SubmissionInput): ValidationSuccess | ValidationFailure {
  const honeypot = typeof input.website === 'string' ? input.website.trim() : '';
  const defaultSchedule = normalizeScheduleIso(undefined) ?? '2027-01-01 00:00:00';

  if (honeypot.length > 0) {
    return {
      ok: true,
      data: {
        name: '',
        email: '',
        theme: FUTURE_SELF_THEMES[0],
        message: '',
        scheduleTime: defaultSchedule,
        isHoneypotTriggered: true,
      },
    };
  }

  const fieldErrors: ValidationFailure['fieldErrors'] = {};

  const rawName = typeof input.name === 'string' ? input.name.replace(CONTROL_CHARS_RE, '').trim() : '';
  const name = rawName.replace(/[\r\n]+/g, ' ').slice(0, MAX_NAME_LENGTH);
  if (!name) {
    fieldErrors.name = 'Please enter your name.';
  } else if (rawName.length > MAX_NAME_LENGTH) {
    fieldErrors.name = `Name must be ${MAX_NAME_LENGTH} characters or fewer.`;
  }

  const email = normalizeEmail(input.email);
  if (!email) {
    fieldErrors.email = 'Please enter your email address.';
  } else if (!isValidEmail(email)) {
    fieldErrors.email = 'Please enter a valid email address.';
  }

  const confirmEmail = normalizeEmail(input.confirmEmail);
  if (!confirmEmail) {
    fieldErrors.confirmEmail = 'Please confirm your email address.';
  } else if (email && confirmEmail !== email) {
    fieldErrors.confirmEmail = 'Email addresses do not match.';
  }

  const rawTheme = typeof input.theme === 'string' ? input.theme.trim() : '';
  if (!isValidTheme(rawTheme)) {
    fieldErrors.theme = 'Please select a New Year 2027 focus.';
  }

  const message = sanitizeMessageBody(input.message);
  if (!message) {
    fieldErrors.message = 'Please write a message to your future self.';
  } else if (message.length > MAX_MESSAGE_LENGTH) {
    fieldErrors.message = `Message cannot exceed ${MAX_MESSAGE_LENGTH.toLocaleString()} characters.`;
  }

  if (input.consent !== true) {
    fieldErrors.consent = 'Please confirm one-time New Year 2027 delivery.';
  }

  const firstError = Object.values(fieldErrors)[0];
  if (firstError || !isValidTheme(rawTheme)) {
    return {
      ok: false,
      fieldErrors,
      error: firstError ?? 'Please complete all required fields.',
    };
  }

  const resolvedSchedule =
    input.scheduleTime !== undefined && input.scheduleTime !== null && input.scheduleTime !== ''
      ? normalizeScheduleIso(input.scheduleTime) ?? defaultSchedule
      : defaultSchedule;

  return {
    ok: true,
    data: {
      name,
      email,
      theme: rawTheme,
      message,
      scheduleTime: resolvedSchedule,
      isHoneypotTriggered: false,
    },
  };
}
