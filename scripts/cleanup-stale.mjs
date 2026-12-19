#!/usr/bin/env node
// Before a live night: show who is in the pilot, then stop only leftover TEST and REPLAY
// runs and delete only their waiting-question tokens. Live runs, live tokens and every
// night record (answers, grades, message logs) are left as they are.
// A dry run by default; nothing changes without --apply. Never prints phone numbers or chat ids.
//
//   export PALA_TABLE=<TableName output>
//   node scripts/cleanup-stale.mjs --state-machine <StateMachineArn output>           # look
//   node scripts/cleanup-stale.mjs --state-machine <StateMachineArn output> --apply   # clean

import { parseArgs } from 'node:util';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand, DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { SFNClient, ListExecutionsCommand, StopExecutionCommand } from '@aws-sdk/client-sfn';
import { Store } from '../src/lib/store.mjs';

const { values: args } = parseArgs({ options: { 'state-machine': { type: 'string' }, apply: { type: 'boolean' } } });
const table = process.env.PALA_TABLE;
const stateMachineArn = args['state-machine'];
if (!table || !stateMachineArn) {
  console.error('Set PALA_TABLE and pass --state-machine <StateMachineArn>.');
  process.exit(1);
}
const region = process.env.AWS_REGION ?? 'ap-south-1';
const apply = Boolean(args.apply);
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), { marshallOptions: { removeUndefinedValues: true } });
const store = new Store({ ddb, table });
const sfn = new SFNClient({ region });
console.log(apply ? 'APPLYING changes.\n' : 'Dry run: nothing will change. Add --apply to clean up.\n');

// 1. Who is in the pilot.
const farmers = await store.listFarmers();
const ready = [];
console.log('Farmers:');
for (const f of farmers.sort((a, b) => String(a.label).localeCompare(String(b.label)))) {
  const channel = String(f.phone ?? '').startsWith('tg:') ? 'Telegram' : 'WhatsApp';
  const consent = f.consentMessagesAt ? 'consented' : 'no consent';
  const field = Number.isFinite(f.lat) && Number.isFinite(f.lon) ? 'location set' : 'no location';
  const live = f.status === 'active' && f.consentMessagesAt && field === 'location set';
  if (live) ready.push(f.id);
  console.log(`  ${f.label}  ${f.id}  ${channel}  ${f.status}, ${consent}, ${field}${live ? '  -> gets the live run' : ''}`);
}

// 2. Running workflows: stop only test and replay runs.
const running = [];
let nextToken;
do {
  const r = await sfn.send(new ListExecutionsCommand({ stateMachineArn, statusFilter: 'RUNNING', nextToken }));
  running.push(...(r.executions ?? []));
  nextToken = r.nextToken;
} while (nextToken);
console.log(`\nRunning workflows: ${running.length}`);
for (const e of running) {
  const stale = /-(test|replay)-/.test(e.name);
  console.log(`  ${e.name}  ${stale ? (apply ? 'stopping' : 'would stop') : 'kept (live)'}`);
  if (stale && apply) await sfn.send(new StopExecutionCommand({ executionArn: e.executionArn, cause: 'Stale test/replay run before the live night' }));
}

// 3. Waiting-question tokens: delete only those of test and replay runs (nightKey RUN#...).
console.log('\nWaiting-question tokens:');
let tokens = 0;
for (const f of farmers) {
  const r = await ddb.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :t)',
      ExpressionAttributeValues: { ':pk': `FARMER#${f.id}`, ':t': 'TOKEN#' },
    }),
  );
  for (const t of r.Items ?? []) {
    tokens += 1;
    const stale = String(t.nightKey ?? '').startsWith('RUN#');
    console.log(`  ${f.label}  ${t.SK}  ${t.nightKey}  created ${t.createdAt}  ${stale ? (apply ? 'deleting' : 'would delete') : 'kept (live)'}`);
    if (stale && apply) {
      await ddb.send(
        new DeleteCommand({
          TableName: table,
          Key: { PK: t.PK, SK: t.SK },
          ConditionExpression: 'nightKey = :k',
          ExpressionAttributeValues: { ':k': t.nightKey },
        }),
      );
    }
  }
}
if (!tokens) console.log('  none');

console.log(`\nTonight's live run would go to: ${ready.length ? ready.join(', ') : 'nobody yet'}`);
if (ready.length) {
  console.log(`Payload for it: '${JSON.stringify({ mode: 'live', farmerIds: ready })}'`);
}
