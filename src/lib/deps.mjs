// Wiring for the Lambda handlers. Each handler's logic takes `deps` as an
// argument so tests can pass fakes; in Lambda, makeDeps() builds the real
// clients once per container and reuses them.

import { Logger } from '@aws-lambda-powertools/logger';
import { getSecret } from '@aws-lambda-powertools/parameters/secrets';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { SFNClient, SendTaskSuccessCommand, StartExecutionCommand } from '@aws-sdk/client-sfn';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { PollyClient } from '@aws-sdk/client-polly';
import { Store } from './store.mjs';
import { MetaWhatsApp } from './whatsapp.mjs';
import { TelegramBot, RoutingMessenger } from './telegram.mjs';

export const logger = new Logger({ serviceName: process.env.POWERTOOLS_SERVICE_NAME ?? 'pala' });

let cached;

/**
 * The messaging secret: {"accessToken","appSecret","verifyToken","phoneNumberId"} for WhatsApp,
 * plus optional "telegramToken" and "telegramWebhookSecret" for Telegram; cached for 5 minutes.
 */
export async function whatsappSecret() {
  const s = await getSecret(process.env.WHATSAPP_SECRET_NAME, { transform: 'json', maxAge: 300 });
  for (const k of ['accessToken', 'appSecret', 'verifyToken', 'phoneNumberId']) {
    if (!s?.[k]) throw new Error(`WhatsApp secret is missing "${k}"`);
  }
  return s;
}

/** @param {{messenger?: boolean}} opts the scoreboard and the 4 PM start need no WhatsApp secret */
export async function makeDeps({ messenger: withMessenger = true } = {}) {
  if (!cached) {
    const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
      marshallOptions: { removeUndefinedValues: true },
    });
    const sfnClient = new SFNClient({});
    const s3 = new S3Client({});
    const bucket = process.env.BUCKET_NAME;
    cached = {
      logger,
      now: () => Date.now(),
      store: new Store({ ddb, table: process.env.TABLE_NAME }),
      polly: new PollyClient({}),
      sfn: {
        sendTaskSuccess: (taskToken, output) =>
          sfnClient.send(new SendTaskSuccessCommand({ taskToken, output: JSON.stringify(output) })),
        startExecution: (name, input) =>
          sfnClient.send(
            new StartExecutionCommand({ stateMachineArn: process.env.STATE_MACHINE_ARN, name, input: JSON.stringify(input) }),
          ),
      },
      blobs: {
        put: (key, body, contentType = 'application/json') =>
          s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType })),
        getText: async (key) => {
          try {
            const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
            return await r.Body.transformToString();
          } catch (err) {
            if (err.name === 'NoSuchKey') return null;
            throw err;
          }
        },
      },
    };
  }
  if (!withMessenger) return cached;
  // The secret is re-read through Powertools' 5-minute cache, so a rotated token takes effect quickly.
  const secret = await whatsappSecret();
  const whatsapp = new MetaWhatsApp({
    phoneNumberId: secret.phoneNumberId,
    accessToken: secret.accessToken,
    apiVersion: process.env.GRAPH_API_VERSION ?? 'v23.0',
  });
  const telegram = secret.telegramToken ? new TelegramBot({ token: secret.telegramToken }) : null;
  return { ...cached, secret, messenger: new RoutingMessenger({ whatsapp, telegram }) };
}
