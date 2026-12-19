import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { createAdminSessionToken, verifyAdminPassword, verifyAdminSessionToken } from '../src/lib/new-year/auth';
import { escapeSpreadsheetCell, formatMessageToSafeHtml, unescapeSpreadsheetCell } from '../src/lib/new-year/escaping';
import { LocalWorkbookStore } from '../src/lib/new-year/local-adapter';
import { runNewYearSender, buildFutureSelfEmailContent } from '../src/lib/new-year/sender';
import {
  buildNewRecord,
  exportStoreToXlsx,
  findDuplicateSubmission,
  importXlsxToStore,
} from '../src/lib/new-year/store';
import { normalizeScheduleIso, parseScheduleTimeMs, validateFutureSelfSubmission } from '../src/lib/new-year/validation';

async function main() {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'blossoms-new-year-smoke-'));
  const storePath = path.join(tempDir, 'store.json');
  const xlsxPath = path.join(tempDir, 'control-panel.xlsx');
  const lockPath = path.join(tempDir, 'sender.lock');
  process.env.NEW_YEAR_LOCK_PATH = lockPath;

  try {
    console.log('1. Testing form validation rules...');
    const missingName = validateFutureSelfSubmission({
      name: '',
      email: 'ada@example.com',
      confirmEmail: 'ada@example.com',
      theme: 'Career & Studies',
      message: 'Keep exploring.',
      consent: true,
    });
    assert.equal(missingName.ok, false, 'Missing name must fail');

    const missingTheme = validateFutureSelfSubmission({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      confirmEmail: 'ada@example.com',
      theme: '',
      message: 'Keep exploring.',
      consent: true,
    });
    assert.equal(missingTheme.ok, false, 'Missing 2027 focus theme must fail');

    const missingConsent = validateFutureSelfSubmission({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      confirmEmail: 'ada@example.com',
      theme: 'Career & Studies',
      message: 'Keep exploring.',
      consent: false,
    });
    assert.equal(missingConsent.ok, false, 'Missing delivery consent must fail');

    const mismatch = validateFutureSelfSubmission({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      confirmEmail: 'wrong@example.com',
      theme: 'Career & Studies',
      message: 'Keep exploring.',
      consent: true,
    });
    assert.equal(mismatch.ok, false, 'Mismatched email confirmation must fail');

    const tooLong = validateFutureSelfSubmission({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      confirmEmail: 'ada@example.com',
      theme: 'Career & Studies',
      message: 'a'.repeat(3001),
      consent: true,
    });
    assert.equal(tooLong.ok, false, 'Messages over 3,000 chars must fail');

    // Check readable IST & Google Sheets Time formats
    assert.equal(normalizeScheduleIso(''), '2027-01-01 00:00:00');
    assert.equal(normalizeScheduleIso('17/12/2026 23:05'), '2026-12-17 23:05:00');
    assert.equal(normalizeScheduleIso('12/17/2026 11:05 PM'), '2026-12-17 23:05:00');
    const fixedNow = Date.parse('2026-12-17T17:30:00.000Z');
    assert.equal(parseScheduleTimeMs('NOW', fixedNow), fixedNow);
    assert.ok((parseScheduleTimeMs('2026-12-17 22:55:00', fixedNow) ?? Infinity) < fixedNow, 'Past IST time must be due');

    console.log('2. Testing honeypot handling...');
    const honeypot = validateFutureSelfSubmission({
      email: 'bot@example.com',
      confirmEmail: 'bot@example.com',
      message: 'Buy crypto',
      website: 'https://spam.invalid',
    });
    assert.equal(honeypot.ok, true);
    if (honeypot.ok) {
      assert.equal(honeypot.data.isHoneypotTriggered, true, 'Honeypot submission must be flagged');
    }

    console.log('3. Testing formula-injection escaping & HTML email escaping...');
    const payloads = ['=CMD|calc', '+SUM(A1)', '-1+1', '@SUM(1,1)', '\tEVIL', '\rEVIL', "O'Reilly says hi"];
    for (const raw of payloads) {
      const escaped = escapeSpreadsheetCell(raw);
      if (/^[=+\-@\t\r]/.test(raw)) {
        assert.ok(escaped.startsWith("'"), `Formula payload must be prefixed with apostrophe: ${raw}`);
      } else {
        assert.equal(escaped, raw, 'Normal leading characters must remain unchanged');
      }
      assert.equal(unescapeSpreadsheetCell(escaped), raw, 'Round-trip unescape must restore exact message');
    }
    const safeHtml = formatMessageToSafeHtml('<script>alert(1)</script>\nLine 2');
    assert.ok(!safeHtml.includes('<script>'), 'HTML body must escape raw script tags');
    assert.ok(safeHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;<br />'), 'Newlines convert after HTML escaping');

    console.log('4. Testing storage, duplicate detection, and Excel export -> edit -> import...');
    const store = new LocalWorkbookStore({ storePath, xlsxPath, lockPath });

    const validDue = validateFutureSelfSubmission({
      name: '=TestUser',
      email: 'due@example.com',
      confirmEmail: 'due@example.com',
      theme: 'Personal Growth & Mindset',
      message: '=SUM(1,2)\nHappy 2027!',
      consent: true,
      scheduleTime: '2026-01-01T00:00:00.000Z',
    });
    assert.equal(validDue.ok, true);
    if (!validDue.ok) throw new Error('Expected validDue to pass');

    const dueRecord = buildNewRecord(validDue.data);
    await store.appendRecord(dueRecord);

    const isDup = await findDuplicateSubmission(
      store,
      dueRecord.email,
      dueRecord.message,
      dueRecord.scheduleTime,
    );
    assert.equal(isDup, true, 'Duplicate submission within window must be detected');

    // Add a second record already marked MailSent=true to prove Excel import never overwrites sent rows
    const alreadySentRecord = {
      ...buildNewRecord({
        name: 'Already Delivered',
        email: 'sent@example.com',
        theme: 'Dreams & Bucket List',
        message: 'Original delivered text',
        scheduleTime: '2026-01-01T00:00:00.000Z',
        isHoneypotTriggered: false,
      }),
      mailSent: true,
      sentAt: '2026-12-01T10:00:00.000Z',
      messageId: 'ses-msg-immutable-001',
    };
    await store.appendRecord(alreadySentRecord);

    // Export formatted .xlsx
    const exported = await exportStoreToXlsx(store, xlsxPath);
    assert.equal(exported.count, 2);

    // Simulate admin editing the .xlsx file in Excel:
    // A:ID B:Name C:Email D:Theme E:Message F:Time G:SendToggle H:MailSent I:SentAt J:MessageId K:Error
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(xlsxPath);
    const sheet = wb.getWorksheet('FutureSelf2027');
    assert.ok(sheet, 'Expected worksheet FutureSelf2027');
    assert.equal(sheet.getRow(2).getCell(2).value, "'=TestUser", 'Formula name must be neutralized in .xlsx');
    assert.equal(sheet.getRow(2).getCell(4).value, 'Personal Growth & Mindset');
    assert.equal(sheet.getRow(2).getCell(5).value, "'=SUM(1,2)\nHappy 2027!", 'Formula message must be neutralized in .xlsx');
    assert.equal(sheet.getRow(2).getCell(8).value, 'FALSE', 'Initial MailSent verification flag must be FALSE');
    assert.equal(sheet.getRow(3).getCell(8).value, 'TRUE', 'Delivered MailSent verification flag must be TRUE');

    // Edit row 2 (toggle YES to NO, adjust Time to NOW)
    sheet.getRow(2).getCell(6).value = 'NOW';
    sheet.getRow(2).getCell(7).value = 'NO';
    // Attempt unauthorized edit on row 3 (already MailSent=TRUE)
    sheet.getRow(3).getCell(5).value = 'Tampered after send';
    sheet.getRow(3).getCell(7).value = 'NO';
    sheet.getRow(3).getCell(8).value = 'FALSE';
    await wb.xlsx.writeFile(xlsxPath);

    // Preview import (--dry-run)
    const dryImport = await importXlsxToStore(store, xlsxPath, { dryRun: true });
    assert.equal(dryImport.updated, 1);
    assert.equal(dryImport.skippedAlreadySent, 1);
    const beforeApply = await store.listRecords();
    assert.equal(beforeApply[0].sendToggle, 'YES', 'Import --dry-run must not mutate store');

    // Live import
    const liveImport = await importXlsxToStore(store, xlsxPath, { dryRun: false });
    assert.equal(liveImport.updated, 1);
    assert.equal(liveImport.skippedAlreadySent, 1);

    const afterImport = await store.listRecords();
    const updatedDue = afterImport.find((r) => r.id === dueRecord.id)!;
    const protectedSent = afterImport.find((r) => r.id === alreadySentRecord.id)!;
    assert.equal(updatedDue.sendToggle, 'NO');
    assert.equal(updatedDue.mailSent, false);
    assert.equal(updatedDue.message, '=SUM(1,2)\nHappy 2027!', 'Formula apostrophe must be unescaped on import');
    assert.equal(protectedSent.mailSent, true);
    assert.equal(protectedSent.sentAt, '2026-12-01T10:00:00.000Z');
    assert.equal(protectedSent.messageId, 'ses-msg-immutable-001');
    assert.equal(protectedSent.message, 'Original delivered text', 'Sent row must remain completely untouched');

    // Re-enable dueRecord and verify sender --dry-run (no live SES call)
    await store.updateRecordsById([{ id: dueRecord.id, patch: { sendToggle: 'YES' } }]);
    const renderedEmail = buildFutureSelfEmailContent(dueRecord);
    assert.ok(renderedEmail.text.includes('=SUM(1,2)'), 'Email plain text must restore literal text');

    console.log('5. Testing SES v2 sender in --dry-run mode (sdk & cli transports)...');
    const afterNow = new Date(Date.now() + 60_000);
    const drySend = await runNewYearSender(store, {
      dryRun: true,
      now: afterNow,
    });
    assert.equal(drySend.dryRun, true);
    assert.equal(drySend.counts.eligible, 1);
    assert.equal(drySend.counts.sent, 0);
    assert.equal(drySend.counts.skipped, 1);

    const dryCli = await runNewYearSender(store, {
      dryRun: true,
      transport: 'cli',
      now: afterNow,
    });
    assert.equal(dryCli.transport, 'cli');
    assert.equal(dryCli.counts.eligible, 1);

    console.log('6. Stress-testing 2,000-email resumable queue + sheet/store update...');
    const queueStorePath = path.join(tempDir, 'queue-2000.json');
    const queueXlsxPath = path.join(tempDir, 'queue-2000.xlsx');
    const queueRecords = Array.from({ length: 2000 }, (_, idx) => ({
      ...buildNewRecord({
        name: `Student ${idx + 1}`,
        email: `student${idx + 1}@example.com`,
        theme: 'Dreams & Bucket List',
        message: `Happy 2027 from #${idx + 1}`,
        scheduleTime: '2026-12-01T00:00:00.000Z',
        isHoneypotTriggered: false,
      }),
    }));
    await fs.writeFile(queueStorePath, JSON.stringify(queueRecords), 'utf8');
    const queueStore = new LocalWorkbookStore({
      storePath: queueStorePath,
      xlsxPath: queueXlsxPath,
      lockPath,
    });

    let seq = 0;
    const mockDispatch = async () => {
      seq += 1;
      return `mock-ses-id-${seq}`;
    };

    const pass1 = await runNewYearSender(queueStore, {
      dryRun: false,
      limit: 750,
      now: new Date('2027-01-02T00:00:00.000Z'),
      customDispatcher: mockDispatch,
    });
    assert.equal(pass1.counts.eligible, 2000);
    assert.equal(pass1.counts.sent, 750);
    assert.equal(pass1.counts.deferred, 1250);

    const pass2 = await runNewYearSender(queueStore, {
      dryRun: false,
      now: new Date('2027-01-02T00:00:00.000Z'),
      customDispatcher: mockDispatch,
    });
    assert.equal(pass2.counts.eligible, 1250);
    assert.equal(pass2.counts.sent, 1250);
    assert.equal(pass2.counts.skipped, 750);

    const pass3 = await runNewYearSender(queueStore, {
      dryRun: true,
      now: new Date('2027-01-02T00:00:00.000Z'),
    });
    assert.equal(pass3.counts.eligible, 0, 'All 2,000 queued rows must now be marked SENT with 0 duplicates');
    assert.equal(pass3.counts.skipped, 2000);

    const finalQueue = await queueStore.listRecords();
    assert.equal(
      finalQueue.filter((r) => r.mailSent === true && r.messageId.startsWith('mock-ses-id-')).length,
      2000,
    );

    console.log('7. Testing admin password verification & signed session tokens...');
    const prevAdminPw = process.env.NEW_YEAR_ADMIN_PASSWORD;
    delete process.env.NEW_YEAR_ADMIN_PASSWORD;
    try {
      assert.equal(verifyAdminPassword('blossoms2026'), true, 'Default hashed password must verify when env unset');
      assert.equal(verifyAdminPassword('wrong-password'), false);

      process.env.NEW_YEAR_ADMIN_PASSWORD = 'smoke-test-admin-secret-99';
      assert.equal(verifyAdminPassword('smoke-test-admin-secret-99'), true);
      assert.equal(verifyAdminPassword('blossoms2026'), false, 'Env override must replace default password');
      const token = createAdminSessionToken(1_000_000, 60);
      assert.equal(verifyAdminSessionToken(token, 1_010_000), true, 'Valid token must verify');
      assert.equal(verifyAdminSessionToken(token, 1_070_000), false, 'Expired token must fail');
      assert.equal(verifyAdminSessionToken(`${token}tampered`, 1_010_000), false, 'Tampered token must fail');
    } finally {
      if (prevAdminPw === undefined) {
        delete process.env.NEW_YEAR_ADMIN_PASSWORD;
      } else {
        process.env.NEW_YEAR_ADMIN_PASSWORD = prevAdminPw;
      }
    }

    console.log('ALL NEW YEAR 2027 SMOKE CHECKS PASSED.');
  } finally {
    delete process.env.NEW_YEAR_LOCK_PATH;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('Smoke test failed:', error);
  process.exit(1);
});
