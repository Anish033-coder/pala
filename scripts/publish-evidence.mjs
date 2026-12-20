#!/usr/bin/env node
// Upload the evidence the scoreboard reads from S3 (run with your AWS credentials):
//   node scripts/publish-evidence.mjs --bucket <BucketName>            # upload
//   node scripts/publish-evidence.mjs --bucket <BucketName> --dry-run  # only show what would go up
//
//   replays/replay-b.json         <- data/replay-b/results.json      (node scripts/replay.mjs writes it)
//   evidence/predictions.json     <- data/evidence/predictions.json  (predictions written before each morning)
//   evidence/farmer-reports.json  <- data/evidence/farmer-reports.csv (phone answers; words only where words_ok is yes)
//
// The reports file holds labels ("Farmer 1"), never names or phone numbers; the script refuses anything that
// looks like a phone number.

import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { reportsFromCsv } from '../src/lib/evidence.mjs';

const { values: args } = parseArgs({ options: { bucket: { type: 'string' }, 'dry-run': { type: 'boolean' } } });
if (!args.bucket) {
  console.error('Pass --bucket <BucketName> (the stack output).');
  process.exit(1);
}
const file = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const uploads = [
  ['replays/replay-b.json', file('data/replay-b/results.json')],
  ['evidence/predictions.json', JSON.stringify(JSON.parse(file('data/evidence/predictions.json')))],
];
const reports = reportsFromCsv(file('data/evidence/farmer-reports.csv'));
if (reports.length) uploads.push(['evidence/farmer-reports.json', JSON.stringify(reports)]);
else console.log('No phone reports yet: data/evidence/farmer-reports.csv has only its header. Skipping that file.');

const s3 = new S3Client({ region: process.env.AWS_REGION ?? 'ap-south-1' });
for (const [Key, Body] of uploads) {
  console.log(`${args['dry-run'] ? 'would upload' : 'uploading'} s3://${args.bucket}/${Key} (${Buffer.byteLength(Body)} bytes)`);
  if (!args['dry-run']) await s3.send(new PutObjectCommand({ Bucket: args.bucket, Key, Body, ContentType: 'application/json; charset=utf-8' }));
}
console.log(args['dry-run'] ? 'Dry run: nothing uploaded.' : 'Done. The scoreboard picks this up within a minute.');
