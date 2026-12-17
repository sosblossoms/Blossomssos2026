import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { GetAccountCommand, SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { formatIstDateTime, type FutureSelfRecord } from './schema';
import { escapeHtml, formatMessageToSafeHtml } from './escaping';
import { isValidEmail, parseScheduleTimeMs } from './validation';
import { resolveLocalPaths, withFileLock } from './local-adapter';
import type { FutureSelfStore } from './store';

const execFileAsync = promisify(execFile);

export type SesTransport = 'sdk' | 'cli';

export interface SendBatchOptions {
  dryRun?: boolean;
  limit?: number;
  maxRuntimeMs?: number;
  now?: Date;
  testEmail?: string;
  transport?: SesTransport;
  /** Internal / smoke-test hook to simulate sends without calling live AWS. */
  customDispatcher?: (input: DispatchEmailInput) => Promise<string>;
}

export interface DispatchEmailInput {
  fromAddress: string;
  toEmail: string;
  replyTo?: string;
  configurationSet?: string;
  subject: string;
  text: string;
  html: string;
}

export interface SendBatchResult {
  dryRun: boolean;
  transport: SesTransport;
  cutoffReached: boolean;
  quotaStopReached: boolean;
  counts: {
    eligible: number;
    sent: number;
    skipped: number;
    failed: number;
    deferred: number;
  };
  validationIssues: Array<{ id: string; reason: string }>;
  dryRunPreview: Array<{ id: string; scheduleTime: string; hasRecipient: boolean }>;
  testEmailMessageId?: string;
}

interface SesAccountQuota {
  productionAccessEnabled: boolean;
  maxSendRate: number;
  max24HourSend: number;
  sentLast24Hours: number;
}

let inProcessRunActive = false;

const TRANSIENT_ERROR_NAMES = new Set([
  'TooManyRequestsException',
  'Throttling',
  'ThrottlingException',
  'ServiceUnavailableException',
  'InternalFailure',
  'RequestTimeout',
  'RequestTimeoutException',
]);

function getErrorName(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const errObj = error as { name?: unknown; Code?: unknown };
    if (typeof errObj.name === 'string' && errObj.name) return errObj.name;
    if (typeof errObj.Code === 'string' && errObj.Code) return errObj.Code;
  }
  if (error instanceof Error) {
    const msg = error.message;
    for (const known of TRANSIENT_ERROR_NAMES) {
      if (msg.includes(known)) return known;
    }
    if (msg.includes('MessageRejected')) return 'MessageRejected';
    if (msg.includes('AccountSendingPausedException')) return 'AccountSendingPausedException';
    if (msg.includes('MailFromDomainNotVerifiedException')) return 'MailFromDomainNotVerifiedException';
  }
  return 'UnknownError';
}

function getHttpStatusCode(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null && '$metadata' in error) {
    const metadata = (error as { $metadata?: { httpStatusCode?: unknown } }).$metadata;
    if (typeof metadata?.httpStatusCode === 'number') {
      return metadata.httpStatusCode;
    }
  }
  return undefined;
}

function isTransientSesError(error: unknown): boolean {
  const name = getErrorName(error);
  if (TRANSIENT_ERROR_NAMES.has(name)) return true;
  const status = getHttpStatusCode(error);
  return status === 429 || (status !== undefined && status >= 500);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveTransport(explicit?: SesTransport): SesTransport {
  if (explicit === 'cli' || explicit === 'sdk') return explicit;
  const envVal = process.env.SES_TRANSPORT?.trim().toLowerCase();
  if (envVal === 'cli') return 'cli';
  return 'sdk';
}

function getSesSenderConfig(explicitTransport?: SesTransport) {
  const region = process.env.AWS_REGION?.trim() || 'ap-southeast-2';
  const fromEmail = process.env.SES_FROM_EMAIL?.trim() || '';
  const fromName = process.env.SES_FROM_NAME?.trim() || 'Blossoms SOS 2026-27';
  const replyTo = process.env.SES_REPLY_TO?.trim() || '';
  const configurationSet = process.env.SES_CONFIGURATION_SET?.trim() || '';
  const maxRate = Number(process.env.MAX_SEND_RATE_PER_SEC || '5');
  const maxSendRatePerSec = Number.isFinite(maxRate) && maxRate > 0 ? maxRate : 5;
  const transport = resolveTransport(explicitTransport);

  return {
    region,
    fromEmail,
    fromName,
    replyTo,
    configurationSet,
    maxSendRatePerSec,
    transport,
  };
}

function formatFromAddress(fromEmail: string, fromName: string): string {
  if (!fromName) return fromEmail;
  const safeName = fromName.replace(/["\r\n]/g, '').trim();
  return safeName ? `"${safeName}" <${fromEmail}>` : fromEmail;
}

export function buildFutureSelfEmailContent(record: FutureSelfRecord): {
  subject: string;
  text: string;
  html: string;
} {
  const greetingName = record.name.trim() || 'Future Self';
  const subject = 'A Message from Your 2026 Self - Happy New Year 2027';
  const themeLabel = record.theme.trim() || 'Reflections for 2027';

  const text = [
    `Dear ${greetingName},`,
    '',
    `You sealed this Blossoms SOS 2026-27 time-capsule note (${themeLabel}) for New Year 2027:`,
    '',
    '------------------------------------------------------------',
    record.message,
    '------------------------------------------------------------',
    '',
    'Wishing you warmth, courage, and an inspiring 2027.',
    'Blossoms SOS 2026-27 - School of Sciences, CHRIST (Deemed to be University)',
  ].join('\n');

  const safeGreeting = escapeHtml(greetingName);
  const safeWritten = escapeHtml(themeLabel);
  const safeHtmlBody = formatMessageToSafeHtml(record.message);

  const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:24px 12px;background-color:#ffdbc3;color:#3d246c;font-family:system-ui,-apple-system,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;margin:0 auto;background-color:#fffcf5;border:1px solid #9f91cc;border-radius:16px;">
      <tr>
        <td style="padding:28px 28px 18px;border-bottom:2px solid #5c4b99;background-color:#3d246c;color:#fffcf5;border-top-left-radius:15px;border-top-right-radius:15px;">
          <div style="font-size:12px;letter-spacing:0.14em;text-transform:uppercase;color:#ffdbc3;">Blossoms SOS Time Capsule</div>
          <h1 style="margin:8px 0 0;font-family:'Cormorant Garamond',Georgia,serif;font-size:24px;line-height:1.2;font-weight:700;color:#fffcf5;">A Message from Your 2026 Self</h1>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#3d246c;">Dear ${safeGreeting},</p>
          <p style="margin:0 0 20px;font-size:16px;line-height:1.6;color:#4c3c82;">
            On <strong>${safeWritten}</strong>, you entrusted this note for New Year 2027 delivery:
          </p>
          <div style="padding:20px 22px;background-color:#ffdbc3;border:1px solid #9f91cc;border-radius:12px;font-size:16px;line-height:1.7;color:#3d246c;">
            ${safeHtmlBody}
          </div>
          <p style="margin:24px 0 0;font-size:16px;line-height:1.6;color:#4c3c82;">
            Wishing you clarity, resilience, and joy throughout 2027.
          </p>
        </td>
      </tr>
      <tr>
        <td style="padding:18px 28px;border-top:1px solid #9f91cc;background-color:#ffffff;color:#3d246c;font-size:12px;line-height:1.5;border-bottom-left-radius:15px;border-bottom-right-radius:15px;">
          Blossoms SOS 2026-27 &middot; School of Sciences, CHRIST (Deemed to be University)<br />
          Sent only because you submitted and confirmed your email address for New Year 2027 delivery.
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}

/**
 * Dispatches one individualized email via the official Amazon CLI (`aws sesv2 send-email`)
 * using a temporary `--cli-input-json` file so 3,000-char messages avoid shell length limits.
 */
async function sendViaAwsCli(region: string, input: DispatchEmailInput): Promise<string> {
  const payload = {
    FromEmailAddress: input.fromAddress,
    Destination: {
      ToAddresses: [input.toEmail],
    },
    ...(input.replyTo ? { ReplyToAddresses: [input.replyTo] } : {}),
    ...(input.configurationSet ? { ConfigurationSetName: input.configurationSet } : {}),
    Content: {
      Simple: {
        Subject: { Data: input.subject, Charset: 'UTF-8' },
        Body: {
          Text: { Data: input.text, Charset: 'UTF-8' },
          Html: { Data: input.html, Charset: 'UTF-8' },
        },
      },
    },
  };

  const tempJsonPath = path.join(
    os.tmpdir(),
    `sesv2-send-${process.pid}-${crypto.randomUUID()}.json`,
  );

  try {
    await fs.writeFile(tempJsonPath, JSON.stringify(payload), 'utf8');
    const fileUri = `file://${tempJsonPath.replace(/\\/g, '/')}`;
    const { stdout } = await execFileAsync(
      'aws',
      ['sesv2', 'send-email', '--region', region, '--cli-input-json', fileUri, '--output', 'json'],
      { timeout: 30_000, maxBuffer: 1024 * 1024 },
    );
    const parsed = JSON.parse(stdout) as { MessageId?: string };
    if (!parsed.MessageId) {
      throw new Error('AWS CLI returned empty MessageId');
    }
    return parsed.MessageId;
  } finally {
    await fs.unlink(tempJsonPath).catch(() => undefined);
  }
}

async function sendViaSdk(client: SESv2Client, input: DispatchEmailInput): Promise<string> {
  const response = await client.send(
    new SendEmailCommand({
      FromEmailAddress: input.fromAddress,
      Destination: { ToAddresses: [input.toEmail] },
      ReplyToAddresses: input.replyTo ? [input.replyTo] : undefined,
      ConfigurationSetName: input.configurationSet || undefined,
      Content: {
        Simple: {
          Subject: { Data: input.subject, Charset: 'UTF-8' },
          Body: {
            Text: { Data: input.text, Charset: 'UTF-8' },
            Html: { Data: input.html, Charset: 'UTF-8' },
          },
        },
      },
    }),
  );

  if (!response.MessageId) {
    throw new Error('SES SDK returned empty MessageId');
  }
  return response.MessageId;
}

async function inspectSesQuota(
  region: string,
  transport: SesTransport,
  sdkClient?: SESv2Client,
): Promise<SesAccountQuota | null> {
  try {
    if (transport === 'cli') {
      const { stdout } = await execFileAsync(
        'aws',
        ['sesv2', 'get-account', '--region', region, '--output', 'json'],
        { timeout: 15_000, maxBuffer: 512 * 1024 },
      );
      const data = JSON.parse(stdout) as {
        ProductionAccessEnabled?: boolean;
        SendQuota?: {
          MaxSendRate?: number;
          Max24HourSend?: number;
          SentLast24Hours?: number;
        };
      };
      return {
        productionAccessEnabled: Boolean(data.ProductionAccessEnabled),
        maxSendRate: data.SendQuota?.MaxSendRate ?? 1,
        max24HourSend: data.SendQuota?.Max24HourSend ?? 200,
        sentLast24Hours: data.SendQuota?.SentLast24Hours ?? 0,
      };
    }

    if (!sdkClient) return null;
    const data = await sdkClient.send(new GetAccountCommand({}));
    return {
      productionAccessEnabled: Boolean(data.ProductionAccessEnabled),
      maxSendRate: data.SendQuota?.MaxSendRate ?? 1,
      max24HourSend: data.SendQuota?.Max24HourSend ?? 200,
      sentLast24Hours: data.SendQuota?.SentLast24Hours ?? 0,
    };
  } catch {
    return null;
  }
}

async function sendWithExponentialBackoff(
  dispatchFn: () => Promise<string>,
  maxAttempts = 4,
): Promise<string> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await dispatchFn();
    } catch (error) {
      lastError = error;
      if (!isTransientSesError(error) || attempt >= maxAttempts) {
        throw error;
      }
      const baseMs = 500 * Math.pow(2, attempt - 1);
      const jitterMs = Math.floor(baseMs * (0.5 + Math.random()));
      await sleep(jitterMs);
    }
  }
  throw lastError;
}

export async function runNewYearSender(
  store: FutureSelfStore,
  options: SendBatchOptions = {},
): Promise<SendBatchResult> {
  if (inProcessRunActive) {
    throw new Error('A Future Self mailer run is already active in this process.');
  }

  inProcessRunActive = true;
  const { lockPath } = resolveLocalPaths();

  try {
    return await withFileLock(lockPath, async () => {
      const config = getSesSenderConfig(options.transport);
      const envDryRun = process.env.DRY_RUN?.trim().toLowerCase() !== 'false';
      const effectiveDryRun = options.customDispatcher
        ? Boolean(options.dryRun)
        : Boolean(options.dryRun) || envDryRun;

      const sdkClient =
        !effectiveDryRun && !options.customDispatcher && config.transport === 'sdk'
          ? new SESv2Client({ region: config.region })
          : undefined;

      // Single verification test email mode (--test-email)
      if (options.testEmail) {
        const targetEmail = options.testEmail.trim().toLowerCase();
        if (!isValidEmail(targetEmail)) {
          throw new Error(`Invalid --test-email address: ${options.testEmail}`);
        }
        if (options.dryRun) {
          console.log(
            `[dry-run] Would send verification test email via transport=${config.transport} in ${config.region}.`,
          );
          return {
            dryRun: true,
            transport: config.transport,
            cutoffReached: false,
            quotaStopReached: false,
            counts: { eligible: 1, sent: 0, skipped: 0, failed: 0, deferred: 0 },
            validationIssues: [],
            dryRunPreview: [],
          };
        }
        if (!config.fromEmail) {
          throw new Error('SES_FROM_EMAIL is required to send via Amazon SES v2.');
        }

        const sampleRecord: FutureSelfRecord = {
          id: 'test-verification-email',
          name: 'Test Recipient',
          email: targetEmail,
          theme: 'Personal Growth & Mindset',
          message:
            'This is a single verification email from the Blossoms SOS 2026-27 New Year 2027 Future Self SES v2 pipeline.',
          scheduleTime: new Date().toISOString(),
          sendToggle: 'YES',
          mailSent: false,
          sentAt: '',
          messageId: '',
          error: '',
        };
        const content = buildFutureSelfEmailContent(sampleRecord);
        const dispatchInput: DispatchEmailInput = {
          fromAddress: formatFromAddress(config.fromEmail, config.fromName),
          toEmail: targetEmail,
          replyTo: config.replyTo || undefined,
          configurationSet: config.configurationSet || undefined,
          subject: `[Test] ${content.subject}`,
          text: content.text,
          html: content.html,
        };

        const testMsgId = await sendWithExponentialBackoff(() =>
          options.customDispatcher
            ? options.customDispatcher(dispatchInput)
            : config.transport === 'cli'
              ? sendViaAwsCli(config.region, dispatchInput)
              : sendViaSdk(sdkClient!, dispatchInput),
        );

        console.log(
          `Verification test email accepted via transport=${config.transport}. MessageId=${testMsgId}`,
        );
        return {
          dryRun: false,
          transport: config.transport,
          cutoffReached: false,
          quotaStopReached: false,
          counts: { eligible: 1, sent: 1, skipped: 0, failed: 0, deferred: 0 },
          validationIssues: [],
          dryRunPreview: [],
          testEmailMessageId: testMsgId,
        };
      }

      const nowMs = (options.now ?? new Date()).getTime();
      const startMs = Date.now();
      const maxRuntimeMs =
        options.maxRuntimeMs && options.maxRuntimeMs > 0 ? options.maxRuntimeMs : Infinity;
      const limit = options.limit && options.limit > 0 ? options.limit : Infinity;

      const records = await store.listRecords();
      const eligibleRecords: FutureSelfRecord[] = [];
      const validationIssues: Array<{ id: string; reason: string }> = [];
      let skipped = 0;
      let deferred = 0;

      for (const record of records) {
        if (record.mailSent || record.sendToggle !== 'YES' || record.error || record.messageId) {
          skipped += 1;
          continue;
        }

        if (!isValidEmail(record.email)) {
          skipped += 1;
          validationIssues.push({ id: record.id, reason: 'Invalid recipient email address' });
          continue;
        }

        const scheduleMs = parseScheduleTimeMs(record.scheduleTime, nowMs);
        if (scheduleMs === null) {
          skipped += 1;
          validationIssues.push({ id: record.id, reason: 'Invalid Time value' });
          continue;
        }

        if (nowMs < scheduleMs) {
          deferred += 1;
          continue;
        }

        if (!record.message.trim()) {
          skipped += 1;
          validationIssues.push({ id: record.id, reason: 'Empty message body' });
          continue;
        }

        eligibleRecords.push(record);
      }

      const counts = {
        eligible: eligibleRecords.length,
        sent: 0,
        skipped,
        failed: 0,
        deferred,
      };

      if (effectiveDryRun) {
        const capped = eligibleRecords.slice(
          0,
          Number.isFinite(limit) ? limit : eligibleRecords.length,
        );
        counts.deferred += Math.max(0, eligibleRecords.length - capped.length);

        const preview = capped.map((r) => ({
          id: r.id,
          scheduleTime: r.scheduleTime,
          hasRecipient: Boolean(r.email),
        }));

        console.log(
          `[dry-run] transport=${config.transport} eligible=${counts.eligible} wouldSend=${capped.length} skipped=${counts.skipped} failed=${counts.failed} deferred=${counts.deferred} validationIssues=${validationIssues.length}`,
        );

        return {
          dryRun: true,
          transport: config.transport,
          cutoffReached: false,
          quotaStopReached: false,
          counts,
          validationIssues,
          dryRunPreview: preview,
        };
      }

      if (!options.customDispatcher && !config.fromEmail) {
        throw new Error('SES_FROM_EMAIL is required when DRY_RUN=false.');
      }

      // Inspect live SES account send rate & 24h quota so 2,000+ queues throttle automatically
      const liveQuota = options.customDispatcher
        ? null
        : await inspectSesQuota(config.region, config.transport, sdkClient);

      const allowedSendRate = liveQuota
        ? Math.min(config.maxSendRatePerSec, liveQuota.maxSendRate)
        : config.maxSendRatePerSec;
      const minIntervalMs = options.customDispatcher
        ? 0
        : Math.ceil(1000 / Math.max(0.2, allowedSendRate * 0.9));

      const remaining24HourQuota = liveQuota
        ? Math.max(0, Math.floor(liveQuota.max24HourSend - liveQuota.sentLast24Hours))
        : Infinity;

      if (liveQuota) {
        console.log(
          `SES quota: productionAccess=${liveQuota.productionAccessEnabled} max24h=${liveQuota.max24HourSend} sent24h=${liveQuota.sentLast24Hours} remaining=${remaining24HourQuota} effectiveMaxRate=${(allowedSendRate * 0.9).toFixed(2)}/sec`,
        );
      }

      const pendingFlush: Array<{ id: string; patch: Partial<FutureSelfRecord> }> = [];
      let lastSendStartedAt = 0;
      let dispatchedCount = 0;
      let cutoffReached = false;
      let quotaStopReached = false;
      const flushThreshold = 25;

      const flushUpdates = async () => {
        if (pendingFlush.length === 0) return;
        const batch = pendingFlush.splice(0, pendingFlush.length);
        await store.updateRecordsById(batch, { syncXlsx: false });
      };

      // Bounded worker pool lets CLI spawns keep pace cleanly without exceeding rate limits
      const maxInFlight = options.customDispatcher
        ? 10
        : config.transport === 'cli'
          ? Math.max(1, Math.min(4, Math.ceil(allowedSendRate)))
          : 1;
      const inFlight = new Set<Promise<void>>();

      try {
        for (let i = 0; i < eligibleRecords.length; i += 1) {
          if (dispatchedCount >= limit || Date.now() - startMs >= maxRuntimeMs) {
            cutoffReached = Date.now() - startMs >= maxRuntimeMs;
            counts.deferred += eligibleRecords.length - i;
            break;
          }
          if (dispatchedCount >= remaining24HourQuota) {
            quotaStopReached = true;
            counts.deferred += eligibleRecords.length - i;
            console.warn(
              `Reached remaining 24h SES quota (${remaining24HourQuota}); deferring ${eligibleRecords.length - i} remaining queued emails.`,
            );
            break;
          }

          while (inFlight.size >= maxInFlight) {
            await Promise.race(inFlight);
          }

          const elapsedSinceLast = Date.now() - lastSendStartedAt;
          if (elapsedSinceLast < minIntervalMs) {
            await sleep(minIntervalMs - elapsedSinceLast);
          }
          lastSendStartedAt = Date.now();
          dispatchedCount += 1;

          const record = eligibleRecords[i];
          const content = buildFutureSelfEmailContent(record);
          const dispatchInput: DispatchEmailInput = {
            fromAddress: formatFromAddress(config.fromEmail || 'noreply@example.com', config.fromName),
            toEmail: record.email,
            replyTo: config.replyTo || undefined,
            configurationSet: config.configurationSet || undefined,
            subject: content.subject,
            text: content.text,
            html: content.html,
          };

          const task = (async () => {
            try {
              const messageId = await sendWithExponentialBackoff(() =>
                options.customDispatcher
                  ? options.customDispatcher(dispatchInput)
                  : config.transport === 'cli'
                    ? sendViaAwsCli(config.region, dispatchInput)
                    : sendViaSdk(sdkClient!, dispatchInput),
              );

              counts.sent += 1;
              pendingFlush.push({
                id: record.id,
                patch: {
                  mailSent: true,
                  sentAt: formatIstDateTime(new Date()),
                  messageId,
                  error: '',
                },
              });
              console.log(`SENT id=${record.id} MessageId=${messageId}`);
            } catch (error) {
              counts.failed += 1;
              const errName = getErrorName(error);
              pendingFlush.push({
                id: record.id,
                patch: {
                  mailSent: false,
                  error: errName,
                },
              });
              console.error(`FAILED id=${record.id} error=${errName}`);
            }
          })();

          inFlight.add(task);
          void task.finally(() => {
            inFlight.delete(task);
          });

          if (pendingFlush.length >= flushThreshold) {
            await Promise.all(inFlight);
            await flushUpdates();
          }
        }

        await Promise.all(inFlight);
      } finally {
        await flushUpdates();
        if (store.syncXlsx) {
          await store.syncXlsx();
        }
      }

      console.log(
        `Summary: transport=${config.transport} eligible=${counts.eligible} sent=${counts.sent} skipped=${counts.skipped} failed=${counts.failed} deferred=${counts.deferred} cutoffReached=${cutoffReached} quotaStopReached=${quotaStopReached}`,
      );

      return {
        dryRun: false,
        transport: config.transport,
        cutoffReached,
        quotaStopReached,
        counts,
        validationIssues,
        dryRunPreview: [],
      };
    });
  } finally {
    inProcessRunActive = false;
  }
}
