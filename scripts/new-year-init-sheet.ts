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

import {
  GoogleSheetsStore,
  getGoogleSheetsConfig,
} from '../src/lib/new-year/sheets-adapter';

async function main() {
  const config = getGoogleSheetsConfig();
  if (!config) {
    console.error(
      'Missing Google Sheets credentials. Set GOOGLE_SERVICE_ACCOUNT_EMAIL and GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY in .env.local, and share spreadsheet 1IBXN3RxXq-LXgv86iHGtlTevq935g-6Odg-7ZS1wigk with that service account email as Editor.',
    );
    process.exit(1);
  }

  const store = new GoogleSheetsStore(config);
  const result = await store.initializeSheetSchema();
  console.log(
    `Initialized A1:K1 database columns (ID, Name, Email, Theme, Message, Time, SendToggle, MailSent, SentAt, MessageId, Error), frozen header, wrapping, and dropdowns on Google Sheet "${result.sheetTitle}" (${result.spreadsheetId}).`,
  );
}

main().catch((error) => {
  console.error('Google Sheet initialization failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
