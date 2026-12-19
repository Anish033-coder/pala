#!/usr/bin/env node
// Checks the WhatsApp side of Pala from your own terminal, with your AWS credentials.
// It reads the secret pala/whatsapp and never prints the token or the app secret.
//
//   node scripts/whatsapp-check.mjs              token type and expiry, the phone number, and whether
//                                                the Pala app is subscribed to the WhatsApp account
//   node scripts/whatsapp-check.mjs --subscribe  subscribe the app to the account if it isn't, which
//                                                message webhooks need

import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';

const GRAPH = 'https://graph.facebook.com/v23.0';
const region = process.env.AWS_REGION ?? 'ap-south-1';
const secretName = process.env.PALA_SECRET ?? 'pala/whatsapp';
const subscribe = process.argv.includes('--subscribe');

const sm = new SecretsManagerClient({ region });
const secret = JSON.parse((await sm.send(new GetSecretValueCommand({ SecretId: secretName }))).SecretString ?? '{}');
console.log(`Secret ${secretName}:`);
for (const key of ['accessToken', 'appSecret', 'verifyToken', 'phoneNumberId']) {
  console.log(`  ${key.padEnd(14)} ${secret[key] ? 'set' : 'MISSING'}`);
}
if (!secret.accessToken || !secret.phoneNumberId) process.exit(1);

async function graph(path, init = {}) {
  const res = await fetch(`${GRAPH}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${secret.accessToken}`, ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = body.error ?? {};
    throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]}: ${e.message ?? res.status} (code ${e.code ?? '?'})`);
  }
  return body;
}

// 1. The token: kind, expiry and scopes. A token from "Try it out" is a USER token that expires within a day.
const token = (await graph(`debug_token?input_token=${encodeURIComponent(secret.accessToken)}`)).data ?? {};
const expires = !token.expires_at ? 'never' : new Date(token.expires_at * 1000).toISOString();
console.log(`\nToken: ${token.type ?? '?'}, valid ${token.is_valid}, expires ${expires}, app ${token.app_id ?? '?'}`);
const scopes = token.scopes ?? [];
for (const need of ['whatsapp_business_messaging', 'whatsapp_business_management']) {
  console.log(`  ${need.padEnd(30)} ${scopes.includes(need) ? 'yes' : 'MISSING'}`);
}
if (token.type !== 'SYSTEM_USER') console.log('  This is not the permanent System User token. Replace it before it expires.');

// 2. The phone number Pala sends from.
const phone = await graph(`${secret.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,code_verification_status`);
console.log(`\nPhone number ${phone.display_phone_number} ("${phone.verified_name}"), quality ${phone.quality_rating ?? '?'}`);

// 3. The WhatsApp accounts this token can reach, and whether the Pala app is subscribed to each.
const wabaIds = [
  ...new Set(
    (token.granular_scopes ?? [])
      .filter((g) => g.scope?.startsWith('whatsapp_business'))
      .flatMap((g) => g.target_ids ?? []),
  ),
];
if (wabaIds.length === 0) console.log('\nNo WhatsApp account found in the token\'s scopes.');
for (const waba of wabaIds) {
  const numbers = (await graph(`${waba}/phone_numbers?fields=id`)).data ?? [];
  const hasPhone = numbers.some((n) => n.id === secret.phoneNumberId);
  const apps = (await graph(`${waba}/subscribed_apps`)).data ?? [];
  const subscribed = apps.some((a) => (a.whatsapp_business_api_data?.id ?? a.id) === token.app_id);
  console.log(`\nWhatsApp account ${waba}: ${hasPhone ? 'has' : 'does not have'} Pala's phone number; app ${subscribed ? 'SUBSCRIBED' : 'NOT subscribed'}`);
  if (hasPhone && !subscribed && subscribe) {
    const r = await graph(`${waba}/subscribed_apps`, { method: 'POST' });
    console.log(`  Subscribed now: ${r.success === true ? 'yes' : JSON.stringify(r)}`);
  } else if (hasPhone && !subscribed) {
    console.log('  Run again with --subscribe to fix this.');
  }
}
