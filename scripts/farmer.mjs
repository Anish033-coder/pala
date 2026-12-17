#!/usr/bin/env node
// Admin helper, run from your own terminal with your AWS credentials.
// Farmers join by themselves on WhatsApp; this only lists them and records
// what you learned on the consent call. It never prints phone numbers.
//
//   export PALA_TABLE=$(aws cloudformation describe-stacks --stack-name pala \
//     --query "Stacks[0].Outputs[?OutputKey=='TableName'].OutputValue" --output text)
//   node scripts/farmer.mjs list
//   node scripts/farmer.mjs set A --village फतेहपुर --district Sikar --name Ramesh --consent-media no
//   node scripts/farmer.mjs set B --lat 27.99 --lon 74.95      (if they can't send a location pin)

import { parseArgs } from 'node:util';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { Store } from '../src/lib/store.mjs';

const table = process.env.PALA_TABLE;
if (!table) {
  console.error('Set PALA_TABLE to the stack output TableName (see the top of this file).');
  process.exit(1);
}
const store = new Store({
  ddb: DynamoDBDocumentClient.from(new DynamoDBClient({ region: process.env.AWS_REGION ?? 'ap-south-1' }), {
    marshallOptions: { removeUndefinedValues: true },
  }),
  table,
});

const [cmd, label, ...rest] = process.argv.slice(2);

if (cmd === 'list') {
  const rows = (await store.listFarmers()).map((f) => ({
    label: f.label,
    id: f.id,
    status: f.status,
    village: f.village ?? '',
    district: f.district ?? '',
    field: Number.isFinite(f.lat) ? 'location set' : 'no location',
    messagesConsent: f.consentMessagesAt ?? '',
    mediaConsent: f.consentMedia ? 'yes' : 'no',
  }));
  console.table(rows);
} else if (cmd === 'set' && label) {
  const { values } = parseArgs({
    args: rest,
    options: {
      village: { type: 'string' },
      district: { type: 'string' },
      name: { type: 'string' },
      'consent-media': { type: 'string' },
      lat: { type: 'string' },
      lon: { type: 'string' },
    },
  });
  const farmer = (await store.listFarmers()).find((f) => f.label === label);
  if (!farmer) {
    console.error(`No farmer with label ${label}. Run: node scripts/farmer.mjs list`);
    process.exit(1);
  }
  const fields = {
    village: values.village,
    district: values.district,
    name: values.name,
    consentMedia: values['consent-media'] === undefined ? undefined : values['consent-media'] === 'yes',
    consentMediaAt: values['consent-media'] === 'yes' ? new Date().toISOString() : undefined,
  };
  if (values.lat !== undefined || values.lon !== undefined) {
    const lat = Number(values.lat);
    const lon = Number(values.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      console.error('--lat and --lon must both be numbers');
      process.exit(1);
    }
    Object.assign(fields, { lat, lon });
    if (farmer.consentMessagesAt) fields.status = 'active';
  }
  await store.updateFarmer(farmer.id, fields);
  console.log(`Updated farmer ${label}.`);
} else {
  console.log('Usage: node scripts/farmer.mjs list | set <label> [--village ..] [--district ..] [--name ..] [--consent-media yes|no] [--lat .. --lon ..]');
}
