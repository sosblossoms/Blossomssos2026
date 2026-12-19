# Send a Message to Your Future Self (New Year 2027) — Setup & Operations Guide

This guide documents the end-to-end architecture, environment setup, Amazon SES v2 verification, Excel control panel workflow, and safe rollout checklist for the Blossoms SOS 2026–27 **New Year 2027 Time Capsule** mailer.

---

## 1. Architecture Overview

- **Frontend section:** `src/components/home/FutureSelfSection.tsx` mounted in `src/app/page.tsx` (`#future-self`). Validates mandatory name, 2027 focus theme, matching email + confirm email, 3,000-char message with live counter, mandatory delivery consent, fixed New Year 2027 default schedule (`DEFAULT_SCHEDULE_ISO`), and a silent bot honeypot (`website`).
- **Submission & Export API:** `src/app/api/new-year-messages/route.ts`
  - `POST /api/new-year-messages` — IP rate limiting, strict server validation, honeypot trap, 15-minute duplicate guard, and atomic record append.
  - `GET /api/new-year-messages` — Protected by `Authorization: Bearer <CRON_SECRET>` (`crypto.timingSafeEqual`) to download the live formatted `.xlsx` workbook.
- **Admin Dashboard (`/admin`):** [src/app/admin/page.tsx](src/app/admin/page.tsx) & [src/components/admin/FutureSelfAdminView.tsx](src/components/admin/FutureSelfAdminView.tsx) provide a `NEW_YEAR_ADMIN_PASSWORD`-protected vault (`POST /api/new-year-messages/admin/login`, `GET`/`PATCH /api/new-year-messages/admin`) to view all submissions from DynamoDB/Sheets, filter/search responses, toggle `SendToggle`, edit `Time`, verify `MailSent`, and download `.xlsx`.
- **Protected Cron Endpoint:** `src/app/api/new-year-messages/cron/route.ts` — Protected by `Authorization: Bearer <CRON_SECRET>`. Triggers `runNewYearSender` using `@aws-sdk/client-sesv2`.
- **Storage Adapters (`src/lib/new-year/`):**
  - **Google Sheets live sync** (`sheets-adapter.ts`) activates automatically when `GOOGLE_SHEETS_SPREADSHEET_ID`, `GOOGLE_SERVICE_ACCOUNT_EMAIL`, and `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` are set (recommended when deployed on Vercel or multi-instance serverless hosts).
  - **Local lock-protected workbook store** (`local-adapter.ts`) runs out of the box when Google credentials are absent, persisting records atomically to `data/new-year-messages.json` and keeping `data/new-year-2027-control-panel.xlsx` synced (`data/` is gitignored).
- **Excel Control Panel & CLI (`scripts/`):**
  - `scripts/new-year-export.ts` — Exports all `A:L` records to `.xlsx` with styled frozen header, wrapped `Message` column, formula-injection escaping (`=`, `+`, `-`, `@`, `\t`, `\r`), and dropdown validations (`SendToggle`, `Status`).
  - `scripts/new-year-import.ts` — Imports manual `.xlsx` edits matched strictly by `ID` (`SendToggle`, `ScheduleTime`, `Message`, `Notes`), with `--dry-run` preview, unescaping formula prefixes, and never touching `SENT` rows.
  - `scripts/new-year-send.ts` — Official Amazon SES v2 (`@aws-sdk/client-sesv2`) sender with rate throttling, jittered exponential backoff, concurrency lock, chunked progress persistence, `--dry-run`, `--test-email`, `--limit`, and `--max-runtime-ms`.
- **Ready-to-enable GitHub Actions Schedule:** `.github/workflows/new-year-mailer.yml`.

---

## 2. Environment Setup

Copy `.env.example` to `.env.local` and configure values (never commit `.env` or `.env.local`):

```bash
cp .env.example .env.local
```

### Key Environment Variables

| Variable | Purpose | Default / Example |
| :--- | :--- | :--- |
| `AWS_REGION` | Amazon SES v2 region (matches your `aws configure` region) | `ap-southeast-2` |
| `AWS_ACCESS_KEY_ID` | Optional IAM user key (leave empty when using an IAM Role or `aws` CLI session) | `` |
| `AWS_SECRET_ACCESS_KEY` | Optional IAM user secret | `` |
| `SES_TRANSPORT` | `cli` (dispatches via `aws sesv2 send-email`) or `sdk` (`@aws-sdk/client-sesv2`) | `cli` |
| `SES_FROM_EMAIL` | Verified SES sender address (must match verified domain identity) | `future-self@blossomssos.in` |
| `SES_FROM_NAME` | Friendly display name | `Blossoms SOS Time Capsule` |
| `SES_REPLY_TO` | Optional reply-to address | `` |
| `SES_CONFIGURATION_SET` | Optional SES configuration set for bounce/complaint tracking | `` |
| `DEFAULT_SCHEDULE_ISO` | Default New Year 2027 time stored in `Time` | `2027-01-01 00:00:00` |
| `DEFAULT_SEND_TOGGLE` | Initial `SendToggle` for new submissions (`YES` or `NO`) | `YES` |
| `MAX_SEND_RATE_PER_SEC` | Strict send rate cap (sender targets ~90% of this ceiling) | `5` |
| `DRY_RUN` | Safety guard (`true` prevents accidental live sends) | `true` |
| `ENABLE_SHEET_WATCHER` | Auto-poll the Google Sheet every `WATCH_INTERVAL_MS` from Next.js server when `true` + `DRY_RUN=false` | `false` |
| `WATCH_INTERVAL_MS` | Polling interval in milliseconds for watcher mode | `30000` |
| `CRON_SECRET` | Random 32+ char bearer secret protecting HTTP cron & `.xlsx` download | Required in production |
| `NEW_YEAR_ADMIN_PASSWORD` | Password required to unlock `/admin` and view responses | Required for `/admin` |
| `GOOGLE_SHEETS_SPREADSHEET_ID` | Google Sheet ID used as live database (defaults to `1IBXN3RxXq-LXgv86iHGtlTevq935g-6Odg-7ZS1wigk`) | `1IBXN3RxXq-LXgv86iHGtlTevq935g-6Odg-7ZS1wigk` |
| `GOOGLE_SHEETS_SHEET_NAME` | Optional tab name (auto-detects `FutureSelf2027` or the first tab if blank) | `` |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Google Cloud service account email (share the Sheet with this email as **Editor**) | `` |
| `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | PEM private key (`\n`-escaped in env var) | `` |

### Connecting the Project Google Sheet (`1IBXN3RxXq-LXgv86iHGtlTevq935g-6Odg-7ZS1wigk`)

1. Enable **Google Sheets API** in your Google Cloud project and create a **Service Account** with a JSON key.
2. Open your spreadsheet (`1IBXN3RxXq-LXgv86iHGtlTevq935g-6Odg-7ZS1wigk`), click **Share**, and invite `GOOGLE_SERVICE_ACCOUNT_EMAIL` as an **Editor**.
3. Set `GOOGLE_SERVICE_ACCOUNT_EMAIL` and `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` in `.env.local` (and in Vercel / GitHub Actions secrets). Leave `GOOGLE_SHEETS_SHEET_NAME` blank to automatically use `FutureSelf2027` or the sheet's first tab.
4. Initialize the `A1:L1` columns, frozen header styling, column widths, text wrapping, and `SendToggle` / `Status` dropdowns immediately by running:
   ```bash
   npm run new-year:init-sheet
   ```

---

## 3. Least-Privilege IAM Policy (Amazon SES v2 Only)

Attach this policy to the dedicated IAM user or OIDC/Lambda execution role. Replace `<ACCOUNT_ID>`, `<REGION>`, and `<VERIFIED_DOMAIN>` with your AWS values:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AllowSendEmailForVerifiedIdentityOnly",
      "Effect": "Allow",
      "Action": [
        "ses:SendEmail"
      ],
      "Resource": [
        "arn:aws:ses:<REGION>:<ACCOUNT_ID>:identity/<VERIFIED_DOMAIN>"
      ]
    }
  ]
}
```

If you specify `SES_CONFIGURATION_SET`, also include its ARN in `Resource`:
`"arn:aws:ses:<REGION>:<ACCOUNT_ID>:configuration-set/<CONFIG_SET_NAME>"`.

---

## 4. Amazon SES Domain Verification & Production Access Checklist

### DNS Authentication (DKIM / SPF / DMARC)

1. In the Amazon SES console, create a **Domain** identity for your sending domain and enable **Easy DKIM (RSA_2048)**.
2. Publish the 3 `CNAME` DKIM records provided by SES at your DNS registrar.
3. Configure a custom `MAIL FROM` subdomain (e.g., `mail.yourdomain.in`) with SES's `MX` and `TXT` (`v=spf1 include:amazonses.com ~all`) records for aligned SPF.
4. Publish a DMARC `TXT` record at `_dmarc.yourdomain.in` (start with `v=DMARC1; p=none; rua=mailto:postmaster@yourdomain.in;` and tighten to `p=quarantine` / `p=reject` after verifying delivery).
5. Create an SES Configuration Set + Amazon SNS notifications for `Bounce` and `Complaint` events so any hard bounce or complaint is immediately surfaced and excluded.

### Requesting Production Access (Leaving SES Sandbox)

While in SES Sandbox, Amazon SES restricts sends to verified recipient addresses (200 emails/24h). Before New Year's Eve, submit **Request Production Access** in SES **Account dashboard**:

- **Mail type:** Transactional
- **Website URL:** Your deployed website URL
- **Suggested Use-Case Description:**

> We operate an educational student festival website ("Blossoms SOS") where visitors voluntarily submit a single personal time-capsule letter ("Send a Message to Your Future Self — New Year 2027") scheduled for delivery at New Year 2027.
>
> Recipient consent and hygiene safeguards:
> 1. Every user must actively type their email address twice (`Email` and `Confirm Email` exact match validation) alongside rate limiting and an anti-bot honeypot field.
> 2. Each submission triggers at most one scheduled email; there are no recurring newsletters, marketing lists, or purchased addresses.
> 3. Before sending, submissions are reviewed in an administrative control workbook where `SendToggle` can pause/skip invalid or abusive entries.
> 4. Expected send volume is 2,000+ individual emails dispatched around 2027-01-01 using Amazon SES v2 throttled safely under 5 emails/second with exponential backoff, strict `Sent` idempotency tracking, Easy DKIM + SPF + DMARC alignment, and SNS bounce/complaint monitoring via our SES Configuration Set.

---

## 5. Optimized Database Schema & Excel Control Panel (`A:K`)

Defined in `src/lib/new-year/schema.ts` and mirrored across Google Sheets (`1IBXN3RxXq-LXgv86iHGtlTevq935g-6Odg-7ZS1wigk`) and `.xlsx` exports:

| Col | Column Name | Type / Values | Default | Role |
| :--- | :--- | :--- | :--- | :--- |
| `A` | `ID` | UUID v4 | Auto-generated | Primary key (immutable, unique) |
| `B` | `Name` | Text | Required | Sender full name |
| `C` | `Email` | Lowercase email | Required | Recipient email |
| `D` | `Theme` | Enum (`Career & Studies`, etc.) | Required | Selected 2027 focus |
| `E` | `Message` | Text (<= 3,000 chars) | Required | Private note body |
| `F` | `Time` | Readable IST / ISO (`2027-01-01 00:00:00`, `17/12/2026 23:05`, `12/17/2026 11:05 PM`, `NOW`) | `2027-01-01 00:00:00` | Target dispatch time; edit to a past time or `NOW` in the sheet and the watcher dispatches automatically |
| `G` | `SendToggle` | `YES` / `NO` | `YES` | Admin approval switch |
| `H` | `MailSent` | `TRUE` / `FALSE` | `FALSE` | **Verified delivery boolean** (`TRUE` only after SES returns `MessageId`) |
| `I` | `SentAt` | ISO-8601 UTC | `` | Timestamp of SES acceptance |
| `J` | `MessageId` | String | `` | Amazon SES v2 receipt ID |
| `K` | `Error` | String | `` | Last SES error code if failed |

### Reviewing & Editing in Excel

1. Export the latest queue:
   ```bash
   npm run new-year:export
   ```
   This writes `data/new-year-2027-control-panel.xlsx` (or pass `-- --out path/to/file.xlsx`). Formula-injection characters (`=`, `+`, `-`, `@`, `\t`, `\r`) are safely prefixed with `'` in spreadsheet cells and unescaped automatically during delivery.
2. Open the `.xlsx` file in Microsoft Excel or LibreOffice Calc:
   - Use the **SendToggle** dropdown (`YES` / `NO`) to approve or pause specific rows.
   - Optionally adjust **Time** (`NOW` or ISO timestamp) or **Message**.
   - Do **not** alter `ID`. Rows already marked `MailSent=TRUE` are strictly protected and will never be overwritten on re-import.
3. Preview changes before applying:
   ```bash
   npm run new-year:import -- --dry-run
   ```
4. Apply the reviewed edits back into the active store:
   ```bash
   npm run new-year:import
   ```

---

## 6. Sending 2,000+ Queued Emails via Amazon CLI & Updating Google Sheets

The sender (`scripts/new-year-send.ts`) supports both `--aws-cli` (`SES_TRANSPORT=cli`, calling `aws sesv2 send-email` using your active Amazon CLI session) and `--via sdk` (`@aws-sdk/client-sesv2`). On every live run it:
- Queries `aws sesv2 get-account` to enforce both `MAX_SEND_RATE_PER_SEC` and your live SES `MaxSendRate` / remaining `Max24HourSend` quota automatically.
- Pauses cleanly if your 24-hour SES quota is exhausted (`quotaStopReached=true`) or `--max-runtime-ms` is reached, leaving remaining rows `PENDING` for resume.
- Flushes `Status = "SENT"`, `SentAt`, `MessageId`, and `Error` back to Google Sheets (`1IBXN3RxXq-LXgv86iHGtlTevq935g-6Odg-7ZS1wigk`) in chunks of 25 rows with `429`/5xx backoff retry.

Run steps in order so no live queued messages are dispatched prematurely:

1. **Dry-Run Queue Verification (`DRY_RUN=true`) via Amazon CLI mode:**
   ```bash
   npm run new-year:send -- --dry-run --aws-cli
   ```
   Confirm `eligible`, `deferred`, `skipped`, and zero `validationIssues`.
2. **Verify your sender identity in AWS SES (`ap-southeast-2`) & test one email:**
   ```bash
   aws sesv2 create-email-identity --email-identity future-self@yourdomain.in --region ap-southeast-2
   DRY_RUN=false npm run new-year:send -- --aws-cli --test-email you@example.com
   ```
3. **20-Email Canary Batch (after Domain Verification / Sandbox Exit):**
   ```bash
   DRY_RUN=false npm run new-year:send -- --aws-cli --limit 20
   ```
   Confirm Google Sheet rows update to `SENT` with `SentAt` and `MessageId`, and re-running `--dry-run` no longer selects them.
4. **Full 2,000+ Queue Drain (Resumable):**
   - Locally or on a worker using your Amazon CLI session:
     ```bash
     DRY_RUN=false npm run new-year:send -- --aws-cli --max-runtime-ms 900000
     ```
   - Or enable `.github/workflows/new-year-mailer.yml` / `/api/new-year-messages/cron` (`Authorization: Bearer <CRON_SECRET>`).
