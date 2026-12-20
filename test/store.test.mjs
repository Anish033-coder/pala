// The real Store against a scripted DynamoDB client: the token guard and deletion retries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/lib/store.mjs';

function fakeDdb(reply) {
  const calls = [];
  return {
    calls,
    send: async (cmd) => {
      calls.push({ name: cmd.constructor.name, input: cmd.input });
      return reply(cmd);
    },
  };
}
const NOW = Date.UTC(2026, 11, 20, 11, 30); // 17:00 IST

test('a live token always takes the slot; a test or replay token carries the open-live-question condition', async () => {
  const ddb = fakeDdb(() => ({}));
  const store = new Store({ ddb, table: 'T' });
  await store.putToken('f1', 'TAP', { taskToken: 'LIVE', nightKey: 'NIGHT#2026-12-20', date: '2026-12-20', ttlSeconds: 60, nowMs: NOW });
  assert.equal(ddb.calls[0].input.ConditionExpression, undefined);
  await store.putToken('f1', 'TAP', { taskToken: 'R', nightKey: 'RUN#replay#2026-12-14#123456', date: '2026-12-14', ttlSeconds: 60, nowMs: NOW });
  assert.match(ddb.calls[1].input.ConditionExpression, /NOT begins_with\(nightKey, :night\)/);
  assert.match(ddb.calls[1].input.ConditionExpression, /expiresAt < :now/);
  assert.equal(ddb.calls[1].input.ExpressionAttributeValues[':night'], 'NIGHT#');
});

test('a test or replay token that meets an open live question is refused as LiveQuestionPending', async () => {
  const ddb = fakeDdb(() => {
    const e = new Error('The conditional request failed');
    e.name = 'ConditionalCheckFailedException';
    throw e;
  });
  const store = new Store({ ddb, table: 'T' });
  await assert.rejects(
    store.putToken('f1', 'MORNING', { taskToken: 'T1', nightKey: 'RUN#test#2026-12-20#123456', date: '2026-12-20', ttlSeconds: 60, nowMs: NOW }),
    { name: 'LiveQuestionPending' },
  );
});

test('deleting a farmer retries the items DynamoDB leaves unprocessed', async () => {
  let batches = 0;
  const ddb = fakeDdb((cmd) => {
    if (cmd.constructor.name === 'QueryCommand') return { Items: [{ PK: 'FARMER#f1', SK: 'PROFILE' }, { PK: 'FARMER#f1', SK: 'NIGHT#2026-12-19' }] };
    batches += 1;
    const reqs = cmd.input.RequestItems.T;
    return batches === 1 ? { UnprocessedItems: { T: reqs.slice(1) } } : { UnprocessedItems: {} };
  });
  const store = new Store({ ddb, table: 'T', pause: async () => {} });
  assert.equal(await store.deleteFarmer({ id: 'f1', phone: '919800000001' }), 3);
  assert.equal(batches, 2);
  const retried = ddb.calls.filter((c) => c.name === 'BatchWriteCommand')[1].input.RequestItems.T;
  assert.equal(retried.length, 2); // only the two the first batch could not process
});

test('deleting a farmer fails loudly when DynamoDB keeps leaving items unprocessed', async () => {
  const ddb = fakeDdb((cmd) =>
    cmd.constructor.name === 'QueryCommand' ? { Items: [{ PK: 'FARMER#f1', SK: 'PROFILE' }] } : { UnprocessedItems: { T: cmd.input.RequestItems.T } },
  );
  const store = new Store({ ddb, table: 'T', pause: async () => {} });
  await assert.rejects(store.deleteFarmer({ id: 'f1' }), /could not delete 1 of this farmer's items/);
});
