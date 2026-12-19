#!/usr/bin/env node
// Connects the Telegram bot to Pala, from your own terminal with your AWS credentials.
// Reads telegramToken and telegramWebhookSecret from the secret pala/whatsapp, never prints
// the token, points the bot's webhook at Pala and shows the bot's link for farmers.
//
//   node scripts/telegram-setup.mjs --url https://<api id>.execute-api.ap-south-1.amazonaws.com/telegram
//
// The URL is the stack's TelegramWebhookUrl output.

import { parseArgs } from 'node:util';
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { TelegramBot } from '../src/lib/telegram.mjs';

const { values: args } = parseArgs({ options: { url: { type: 'string' } } });
if (!args.url || !/^https:\/\/.+\/telegram$/.test(args.url)) {
  console.error('Give the stack\'s TelegramWebhookUrl: --url https://<api id>.execute-api.<region>.amazonaws.com/telegram');
  process.exit(1);
}

const region = process.env.AWS_REGION ?? 'ap-south-1';
const secretName = process.env.PALA_SECRET ?? 'pala/whatsapp';
const sm = new SecretsManagerClient({ region });
const secret = JSON.parse((await sm.send(new GetSecretValueCommand({ SecretId: secretName }))).SecretString ?? '{}');
if (!secret.telegramToken) {
  console.error(`The secret ${secretName} has no "telegramToken". Add the token BotFather gave you, then run this again.`);
  process.exit(1);
}
if (!/^[A-Za-z0-9_-]{1,256}$/.test(secret.telegramWebhookSecret ?? '')) {
  console.error(`"telegramWebhookSecret" in ${secretName} must be 1-256 letters, digits, _ or -.`);
  process.exit(1);
}

const bot = new TelegramBot({ token: secret.telegramToken });
const me = await bot.call('getMe');
console.log(`Bot: ${me.first_name} (@${me.username})`);

// What a farmer sees before pressing Start.
await bot.call('setMyShortDescription', { short_description: 'पाला: सरसों के खेत के लिए पाले की चेतावनी, हर शाम 5 बजे।' });
await bot.call('setMyDescription', {
  description:
    'पाला (Pala) सरसों के खेत के लिए पाले की चेतावनी भेजता है: हर शाम 5 बजे, और सुबह 8 बजे पूछता है कि पाला पड़ा या नहीं। ' +
    'Start दबाइए। बंद करने के लिए कभी भी "बंद" लिखिए।',
});

await bot.call('setWebhook', {
  url: args.url,
  secret_token: secret.telegramWebhookSecret,
  allowed_updates: ['message', 'callback_query'],
  drop_pending_updates: true,
});
const info = await bot.call('getWebhookInfo');
console.log(`Webhook: ${info.url}`);
console.log(`Waiting updates: ${info.pending_update_count}${info.last_error_message ? `; last error: ${info.last_error_message}` : ''}`);
console.log(`\nFarmers join here: https://t.me/${me.username}`);
