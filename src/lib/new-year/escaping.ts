const FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/;
const LEADING_ESCAPE_APOSTROPHE_RE = /^'(?=[=+\-@\t\r])/;

/**
 * Neutralizes spreadsheet formula-injection payloads before writing untrusted
 * user text into Excel or Google Sheets cells.
 */
export function escapeSpreadsheetCell(value: string): string {
  if (!value) return '';
  if (FORMULA_TRIGGER_RE.test(value)) {
    return `'${value}`;
  }
  return value;
}

/**
 * Strips ONLY the single escaping apostrophe added by `escapeSpreadsheetCell`
 * when reading back cell values for email delivery or UI/JSON comparison.
 */
export function unescapeSpreadsheetCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'string' ? value : String(value);
  if (LEADING_ESCAPE_APOSTROPHE_RE.test(text)) {
    return text.slice(1);
  }
  return text;
}

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPE_MAP[char] ?? char);
}

/**
 * Escapes HTML entities first, then converts newlines into HTML `<br />` tags
 * so user-authored messages render safely in HTML email clients.
 */
export function formatMessageToSafeHtml(message: string): string {
  const escaped = escapeHtml(message.replace(/\r\n/g, '\n'));
  return escaped.replace(/\n/g, '<br />\n');
}
