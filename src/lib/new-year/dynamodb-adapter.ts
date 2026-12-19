import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  PutCommand,
  ScanCommand,
  UpdateCommand,
  type ScanCommandOutput,
} from '@aws-sdk/lib-dynamodb';
import {
  normalizeSendToggle,
  type FutureSelfRecord,
} from './schema';
import type { FutureSelfStore } from './store';

/**
 * DynamoDB-backed store for Future Self 2027 notes.
 *
 * Table: partition key `id` (String), on-demand billing, point-in-time recovery on.
 *
 * Credentials: Vercel reserves the standard `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` /
 * `AWS_REGION` names, so this adapter reads `NEW_YEAR_AWS_*` first and otherwise falls back
 * to the SDK's default credential chain (env vars, `aws login` profile, IAM role).
 */
export interface DynamoDbConfig {
  tableName: string;
  region: string;
  accessKeyId?: string;
  secretAccessKey?: string;
}

export function getDynamoDbConfig(): DynamoDbConfig | null {
  const tableName = process.env.NEW_YEAR_DYNAMODB_TABLE?.trim() || '';
  if (!tableName) return null;

  const region =
    process.env.NEW_YEAR_AWS_REGION?.trim() ||
    process.env.AWS_REGION?.trim() ||
    'ap-southeast-2';
  const accessKeyId = process.env.NEW_YEAR_AWS_ACCESS_KEY_ID?.trim() || undefined;
  const secretAccessKey = process.env.NEW_YEAR_AWS_SECRET_ACCESS_KEY?.trim() || undefined;

  return { tableName, region, accessKeyId, secretAccessKey };
}

let cachedClient: { key: string; client: DynamoDBDocumentClient } | null = null;

function getDocumentClient(config: DynamoDbConfig): DynamoDBDocumentClient {
  const key = `${config.region}|${config.accessKeyId ?? 'default-chain'}`;
  if (cachedClient?.key === key) return cachedClient.client;

  const base = new DynamoDBClient({
    region: config.region,
    ...(config.accessKeyId && config.secretAccessKey
      ? {
          credentials: {
            accessKeyId: config.accessKeyId,
            secretAccessKey: config.secretAccessKey,
          },
        }
      : {}),
  });
  const client = DynamoDBDocumentClient.from(base, {
    marshallOptions: { removeUndefinedValues: true },
  });
  cachedClient = { key, client };
  return client;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

function itemToRecord(item: Record<string, unknown>): FutureSelfRecord {
  return {
    id: str(item.id),
    name: str(item.name),
    email: str(item.email),
    theme: str(item.theme),
    message: str(item.message),
    scheduleTime: str(item.scheduleTime),
    sendToggle: normalizeSendToggle(item.sendToggle),
    mailSent: item.mailSent === true,
    sentAt: str(item.sentAt),
    messageId: str(item.messageId),
    error: str(item.error),
  };
}

const UPDATABLE_FIELDS: ReadonlyArray<keyof FutureSelfRecord> = [
  'name',
  'email',
  'theme',
  'message',
  'scheduleTime',
  'sendToggle',
  'mailSent',
  'sentAt',
  'messageId',
  'error',
];

export class DynamoDbStore implements FutureSelfStore {
  private readonly client: DynamoDBDocumentClient;

  constructor(private readonly config: DynamoDbConfig) {
    this.client = getDocumentClient(config);
  }

  async listRecords(): Promise<FutureSelfRecord[]> {
    const rows: Array<{ createdAt: string; record: FutureSelfRecord }> = [];
    let startKey: ScanCommandOutput['LastEvaluatedKey'];

    do {
      const page = await this.client.send(
        new ScanCommand({
          TableName: this.config.tableName,
          ExclusiveStartKey: startKey,
          ConsistentRead: true,
        }),
      );
      for (const item of page.Items ?? []) {
        rows.push({ createdAt: str(item.createdAt), record: itemToRecord(item) });
      }
      startKey = page.LastEvaluatedKey;
    } while (startKey);

    // Oldest first, matching the append order of the spreadsheet backends.
    rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return rows.map((row) => row.record);
  }

  async appendRecord(record: FutureSelfRecord): Promise<void> {
    await this.client.send(
      new PutCommand({
        TableName: this.config.tableName,
        Item: { ...record, createdAt: new Date().toISOString() },
        // Never overwrite an existing note with a colliding id.
        ConditionExpression: 'attribute_not_exists(id)',
      }),
    );
  }

  async updateRecordsById(
    updates: Array<{ id: string; patch: Partial<FutureSelfRecord> }>,
  ): Promise<number> {
    let updated = 0;

    for (const { id, patch } of updates) {
      const fields = UPDATABLE_FIELDS.filter((field) => patch[field] !== undefined);
      if (fields.length === 0) continue;

      const names: Record<string, string> = {};
      const values: Record<string, unknown> = {};
      const sets = fields.map((field, i) => {
        names[`#f${i}`] = field;
        values[`:v${i}`] = patch[field];
        return `#f${i} = :v${i}`;
      });

      try {
        await this.client.send(
          new UpdateCommand({
            TableName: this.config.tableName,
            Key: { id },
            UpdateExpression: `SET ${sets.join(', ')}, updatedAt = :updatedAt`,
            ExpressionAttributeNames: names,
            ExpressionAttributeValues: { ...values, ':updatedAt': new Date().toISOString() },
            // Only update notes that exist; never create partial rows.
            ConditionExpression: 'attribute_exists(id)',
          }),
        );
        updated += 1;
      } catch (error) {
        if (error instanceof Error && error.name === 'ConditionalCheckFailedException') {
          continue;
        }
        throw error;
      }
    }

    return updated;
  }
}
