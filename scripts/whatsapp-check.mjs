#!/usr/bin/env node
// Checks the WhatsApp side of Pala from your own terminal, with your AWS credentials.
// It reads the secret pala/whatsapp and never prints the token or the app secret.
//
//   node scripts/whatsapp-check.mjs                  token kind and expiry, the phone number, and whether
//                                                    the Pala app is subscribed to the WhatsApp account
//   node scripts/whatsapp-check.mjs --subscribe      subscribe the app to the account if it isn't, which
//                                                    message webhooks need
//   ... --waba <id>                                  the WhatsApp Business Account ID (from API Setup), if
//                                                    the token's scopes don't name it

import { parseArgs } from 'node:util';
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';

const GRAPH = 'https://graph.facebook.com/v23.0';
const { values: args } = parseArgs({
  options: { subscribe: { type: 'boolean' }, waba: { type: 'string' }, callback: { type: 'string' } },
});
const region = process.env.AWS_REGION ?? 'ap-south-1';
const secretName = process.env.PALA_SECRET ?? 'pala/whatsapp';

const sm = new SecretsManagerClient({ region });
const secret = JSON.parse((await sm.send(new GetSecretValueCommand({ SecretId: secretName }))).SecretString ?? '{}');
console.log(`Secret ${secretName}:`);
for (const key of ['accessToken', 'appSecret', 'verifyToken', 'phoneNumberId']) {
  console.log(`  ${key.padEnd(14)} ${secret[key] ? 'set' : 'MISSING'}`);
}
if (!secret.accessToken || !secret.phoneNumberId) process.exit(1);

async function graph(path, { noAuth = false, ...init } = {}) {
  const res = await fetch(`${GRAPH}/${path}`, {
    ...init,
    headers: { ...(noAuth ? {} : { Authorization: `Bearer ${secret.accessToken}` }), ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = body.error ?? {};
    throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]}: ${e.message ?? res.status} (code ${e.code ?? '?'})`);
  }
  return body;
}

async function step(title, fn) {
  try {
    return await fn();
  } catch (err) {
    console.log(`\n${title}: FAILED, ${err.message}`);
    return null;
  }
}

// 1. The app this token belongs to.
const app = await step('App', async () => {
  const a = await graph('app?fields=id,name');
  console.log(`\nApp: ${a.name} (${a.id})`);
  return a;
});

// 2. The token: kind, expiry and scopes. A token from "Try it out" is a USER token that expires within a day.
//    debug_token wants the app's own token (app id | app secret).
const token = app
  ? await step('Token', async () => {
      const appToken = encodeURIComponent(`${app.id}|${secret.appSecret}`);
      const t = (await graph(`debug_token?input_token=${encodeURIComponent(secret.accessToken)}&access_token=${appToken}`, { noAuth: true })).data ?? {};
      const expires = !t.expires_at ? 'never' : new Date(t.expires_at * 1000).toISOString();
      console.log(`\nToken: ${t.type ?? '?'}, valid ${t.is_valid}, expires ${expires}`);
      for (const need of ['whatsapp_business_messaging', 'whatsapp_business_management']) {
        console.log(`  ${need.padEnd(30)} ${(t.scopes ?? []).includes(need) ? 'yes' : 'MISSING'}`);
      }
      if (t.type !== 'SYSTEM_USER') console.log('  Not the permanent System User token: replace it before it expires.');
      return t;
    })
  : null;

// 3. The phone number Pala sends from.
await step('Phone number', async () => {
  const p = await graph(`${secret.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`);
  console.log(`\nPhone number: ${p.display_phone_number} ("${p.verified_name}"), quality ${p.quality_rating ?? '?'}`);
});

// 4. Where Meta sends this number's message webhooks. The first one set wins: a phone number
//    override, then a WhatsApp account override, then the app's callback URL. With --callback <url>,
//    point the phone number override at that URL (Meta checks it with the verify token first).
const hooks = await step('Webhook configuration', async () => {
  const c = (await graph(`${secret.phoneNumberId}?fields=webhook_configuration`)).webhook_configuration ?? {};
  console.log('\nWhere Meta sends message webhooks for this number (the first one set wins):');
  console.log(`  phone number override:     ${c.phone_number ?? 'none'}`);
  console.log(`  WhatsApp account override: ${c.whatsapp_business_account ?? 'none'}`);
  console.log(`  app callback URL:          ${c.application ?? 'none'}`);
  return c;
});
if (args.callback && hooks) {
  const effective = hooks.phone_number ?? hooks.whatsapp_business_account ?? hooks.application;
  if (effective === args.callback) {
    console.log(`  Messages already go to ${args.callback}`);
  } else {
    await step('Setting the phone number override', async () => {
      const r = await graph(secret.phoneNumberId, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ webhook_configuration: { override_callback_uri: args.callback, verify_token: secret.verifyToken } }),
      });
      console.log(`  Phone number override set to ${args.callback}: ${r.success === true ? 'yes' : JSON.stringify(r)}`);
    });
  }
}

// 5. Find the WhatsApp Business Accounts this token can reach: the token's scopes, the accounts
//    assigned to this system user, and --waba.
const scopes = token?.granular_scopes ?? [];
console.log(`\nToken scope targets: ${scopes.map((g) => `${g.scope}${g.target_ids ? ` [${g.target_ids.join(', ')}]` : ' [all]'}`).join('; ') || 'none listed'}`);
const found = new Set(scopes.filter((g) => g.scope?.startsWith('whatsapp_business')).flatMap((g) => g.target_ids ?? []));
await step('Assigned WhatsApp accounts', async () => {
  const assigned = (await graph('me/assigned_whatsapp_business_accounts?fields=id,name')).data ?? [];
  console.log(`Assigned to this system user: ${assigned.map((w) => `"${w.name}" (${w.id})`).join(', ') || 'none'}`);
  for (const w of assigned) found.add(w.id);
});
if (args.waba) found.add(args.waba);
const wabaIds = [...found];
if (wabaIds.length === 0) {
  console.log('\nNo WhatsApp Business Account found. In Business settings, open System users → pala-server →');
  console.log('Assign assets → WhatsApp accounts, give the test account Full control, then run this again.');
}
for (const waba of wabaIds) {
  await step(`WhatsApp account ${waba}`, async () => {
    const numbers = (await graph(`${waba}/phone_numbers?fields=id`)).data ?? [];
    const hasPhone = numbers.some((n) => n.id === secret.phoneNumberId);
    const apps = (await graph(`${waba}/subscribed_apps`)).data ?? [];
    const subscribed = apps.some((a) => (a.whatsapp_business_api_data?.id ?? a.id) === app?.id);
    console.log(`\nWhatsApp account ${waba}: ${hasPhone ? 'has' : 'does not have'} Pala's phone number; app ${subscribed ? 'SUBSCRIBED' : 'NOT subscribed'}`);
    if (hasPhone && !subscribed && args.subscribe) {
      const r = await graph(`${waba}/subscribed_apps`, { method: 'POST' });
      console.log(`  Subscribed now: ${r.success === true ? 'yes' : JSON.stringify(r)}`);
    } else if (hasPhone && !subscribed) {
      console.log('  Run again with --subscribe to fix this.');
    }
  });
}
