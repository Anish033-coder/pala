// DynamoDB single table.
//
//   PK                SK                         what
//   FARMER#<id>       PROFILE                    label, phone, village, lat/lon, consent, status
//   FARMER#<id>       NIGHT#<date>               a live night: forecast, levels, messages, tap, answer, grade
//   FARMER#<id>       RUN#<mode>#<date>#<id>     a test or replay run (kept off the live scoreboard)
//   FARMER#<id>       TOKEN#<TAP|MORNING>        the Step Functions task token waiting for this farmer (TTL)
//   PHONE#<wa_id>     FARMER                     phone -> farmer id
//   MSG#<wamid>       MSG                        webhook de-duplication (TTL)
//
// Phone numbers live only in PROFILE and PHONE items; they are never logged
// and never shown on the public page.

import { randomBytes } from 'node:crypto';
import {
  GetCommand,
  PutCommand,
  UpdateCommand,
  DeleteCommand,
  QueryCommand,
  ScanCommand,
  BatchWriteCommand,
} from '@aws-sdk/lib-dynamodb';

const LABELS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const BATCH_TRIES = 8;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Thrown when a test or replay run would take over the slot of an open live question. */
export function liveQuestionPending(kind) {
  const e = new Error(`a live ${kind} question is open for this farmer`);
  e.name = 'LiveQuestionPending';
  return e;
}
const DAY_S = 24 * 3600;

export class Store {
  constructor({ ddb, table, pause: wait = pause }) {
    this.ddb = ddb;
    this.table = table;
    this.pause = wait;
  }

  // ---------- farmers ----------

  async getFarmer(id) {
    const r = await this.ddb.send(new GetCommand({ TableName: this.table, Key: { PK: `FARMER#${id}`, SK: 'PROFILE' } }));
    return r.Item ?? null;
  }

  async getFarmerByPhone(phone) {
    const r = await this.ddb.send(new GetCommand({ TableName: this.table, Key: { PK: `PHONE#${phone}`, SK: 'FARMER' } }));
    return r.Item ? this.getFarmer(r.Item.farmerId) : null;
  }

  async listFarmers() {
    const items = [];
    let ExclusiveStartKey;
    do {
      const r = await this.ddb.send(
        new ScanCommand({
          TableName: this.table,
          FilterExpression: 'SK = :p',
          ExpressionAttributeValues: { ':p': 'PROFILE' },
          ExclusiveStartKey,
        }),
      );
      items.push(...(r.Items ?? []));
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items.sort((a, b) => (a.label ?? '').localeCompare(b.label ?? ''));
  }

  async listActiveFarmers() {
    return (await this.listFarmers()).filter(
      (f) => f.status === 'active' && Number.isFinite(f.lat) && Number.isFinite(f.lon),
    );
  }

  /** A new number wrote to Pala: create a pending farmer with the next free label. */
  async createFarmer({ phone, nowIso, profileName = null }) {
    const used = new Set((await this.listFarmers()).map((f) => f.label));
    const label = [...LABELS].find((l) => !used.has(l)) ?? `X${randomBytes(2).toString('hex')}`;
    const id = `f${randomBytes(4).toString('hex')}`;
    const farmer = { PK: `FARMER#${id}`, SK: 'PROFILE', id, label, phone, status: 'pending', createdAt: nowIso, lastInboundAt: nowIso };
    if (profileName) farmer.profileName = profileName; // WhatsApp display name: shown nowhere public
    await this.ddb.send(
      new PutCommand({
        TableName: this.table,
        Item: { PK: `PHONE#${phone}`, SK: 'FARMER', farmerId: id },
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );
    await this.ddb.send(new PutCommand({ TableName: this.table, Item: farmer }));
    return farmer;
  }

  async updateFarmer(id, fields) {
    return this.#update({ PK: `FARMER#${id}`, SK: 'PROFILE' }, fields);
  }

  /** "बंद": delete the profile, the phone lookup, tokens and every night of this farmer. */
  async deleteFarmer(farmer) {
    const keys = [];
    let ExclusiveStartKey;
    do {
      const r = await this.ddb.send(
        new QueryCommand({
          TableName: this.table,
          KeyConditionExpression: 'PK = :pk',
          ExpressionAttributeValues: { ':pk': `FARMER#${farmer.id}` },
          ProjectionExpression: 'PK, SK',
          ExclusiveStartKey,
        }),
      );
      keys.push(...(r.Items ?? []));
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    if (farmer.phone) keys.push({ PK: `PHONE#${farmer.phone}`, SK: 'FARMER' });
    for (let i = 0; i < keys.length; i += 25) {
      // DynamoDB may hand back part of a batch as UnprocessedItems (throttling); retry those
      // with backoff, and fail loudly rather than report a deletion that did not happen.
      let pending = keys.slice(i, i + 25).map((Key) => ({ DeleteRequest: { Key } }));
      for (let attempt = 1; pending.length; attempt++) {
        const r = await this.ddb.send(new BatchWriteCommand({ RequestItems: { [this.table]: pending } }));
        pending = r.UnprocessedItems?.[this.table] ?? [];
        if (pending.length && attempt >= BATCH_TRIES) throw new Error(`could not delete ${pending.length} of this farmer's items after ${BATCH_TRIES} tries`);
        if (pending.length) await this.pause(25 * 2 ** attempt);
      }
    }
    return keys.length;
  }

  // ---------- nights ----------

  async putNight(farmerId, nightKey, item) {
    await this.ddb.send(new PutCommand({ TableName: this.table, Item: { PK: `FARMER#${farmerId}`, SK: nightKey, farmerId, ...item } }));
  }

  async getNight(farmerId, nightKey) {
    const r = await this.ddb.send(new GetCommand({ TableName: this.table, Key: { PK: `FARMER#${farmerId}`, SK: nightKey } }));
    return r.Item ?? null;
  }

  async updateNight(farmerId, nightKey, fields) {
    return this.#update({ PK: `FARMER#${farmerId}`, SK: nightKey }, fields);
  }

  /** Append one sent message (Hindi and English) to the night's log. */
  async logMessage(farmerId, nightKey, entry) {
    await this.ddb.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { PK: `FARMER#${farmerId}`, SK: nightKey },
        UpdateExpression: 'SET messages = list_append(if_not_exists(messages, :empty), :m)',
        ExpressionAttributeValues: { ':empty': [], ':m': [entry] },
      }),
    );
  }

  /** Every live night (SK NIGHT#...), for the scoreboard. */
  async listLiveNights() {
    const items = [];
    let ExclusiveStartKey;
    do {
      const r = await this.ddb.send(
        new ScanCommand({
          TableName: this.table,
          FilterExpression: 'begins_with(SK, :n)',
          ExpressionAttributeValues: { ':n': 'NIGHT#' },
          ExclusiveStartKey,
        }),
      );
      items.push(...(r.Items ?? []));
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items.sort((a, b) => (a.date === b.date ? (a.label ?? '').localeCompare(b.label ?? '') : b.date.localeCompare(a.date)));
  }

  // ---------- task tokens ----------

  /**
   * Park the task token a farmer's reply will complete; there is one slot per farmer and kind.
   * A live night always takes the slot. A test or replay run never replaces an open live
   * question: it throws LiveQuestionPending, and the caller sends nothing.
   */
  async putToken(farmerId, kind, { taskToken, nightKey, date, ttlSeconds, nowMs }) {
    const live = String(nightKey).startsWith('NIGHT#');
    try {
      await this.ddb.send(
        new PutCommand({
          TableName: this.table,
          Item: {
            PK: `FARMER#${farmerId}`,
            SK: `TOKEN#${kind}`,
            taskToken,
            nightKey,
            date,
            createdAt: new Date(nowMs).toISOString(),
            expiresAt: Math.floor(nowMs / 1000) + ttlSeconds,
          },
          ...(live
            ? {}
            : {
                ConditionExpression: 'attribute_not_exists(taskToken) OR NOT begins_with(nightKey, :night) OR expiresAt < :now',
                ExpressionAttributeValues: { ':night': 'NIGHT#', ':now': Math.floor(nowMs / 1000) },
              }),
        }),
      );
    } catch (err) {
      if (err.name === 'ConditionalCheckFailedException') throw liveQuestionPending(kind);
      throw err;
    }
  }

  /** Which questions are waiting for this farmer's reply. Expired tokens count as closed. */
  async openQuestions(farmerId, nowMs) {
    const r = await this.ddb.send(
      new QueryCommand({
        TableName: this.table,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :t)',
        ExpressionAttributeValues: { ':pk': `FARMER#${farmerId}`, ':t': 'TOKEN#' },
      }),
    );
    const live = (r.Items ?? []).filter((t) => t.expiresAt * 1000 > nowMs);
    const find = (kind) => live.find((t) => t.SK === `TOKEN#${kind}`) ?? null;
    const tap = find('TAP');
    const morning = find('MORNING');
    return { tapDate: tap?.date ?? null, morningDate: morning?.date ?? null, tap, morning };
  }

  /** Read and delete a waiting token in one step, so a reply completes a task at most once. */
  /**
   * Take the waiting token only if it belongs to the message the farmer answered: the same
   * night date and, for a pressed Telegram button, created no later than that message was
   * sent (plus a minute for clock differences). Returns { token } when taken, { stale: true }
   * when a newer question is waiting (an old button was pressed), and {} when nothing waits.
   */
  async takeTokenFor(farmerId, kind, { date, sentBy } = {}) {
    const Key = { PK: `FARMER#${farmerId}`, SK: `TOKEN#${kind}` };
    const cond = ['attribute_exists(taskToken)'];
    const values = {};
    if (date) {
      cond.push('#d = :d');
      values[':d'] = date;
    }
    if (sentBy) {
      cond.push('createdAt <= :s');
      values[':s'] = sentBy;
    }
    try {
      const r = await this.ddb.send(
        new DeleteCommand({
          TableName: this.table,
          Key,
          ConditionExpression: cond.join(' AND '),
          ...(date ? { ExpressionAttributeNames: { '#d': 'date' } } : {}),
          ...(Object.keys(values).length ? { ExpressionAttributeValues: values } : {}),
          ReturnValues: 'ALL_OLD',
        }),
      );
      return { token: r.Attributes ?? null };
    } catch (err) {
      if (err.name !== 'ConditionalCheckFailedException') throw err;
      const existing = await this.ddb.send(new GetCommand({ TableName: this.table, Key }));
      return existing.Item ? { stale: true } : {};
    }
  }

  async takeToken(farmerId, kind) {
    const r = await this.ddb.send(
      new DeleteCommand({
        TableName: this.table,
        Key: { PK: `FARMER#${farmerId}`, SK: `TOKEN#${kind}` },
        ReturnValues: 'ALL_OLD',
      }),
    );
    return r.Attributes ?? null;
  }

  // ---------- webhook de-duplication ----------

  /** True the first time a WhatsApp message id is seen, false for a redelivery. */
  async claimMessage(messageId, nowMs) {
    try {
      await this.ddb.send(
        new PutCommand({
          TableName: this.table,
          Item: { PK: `MSG#${messageId}`, SK: 'MSG', expiresAt: Math.floor(nowMs / 1000) + 7 * DAY_S },
          ConditionExpression: 'attribute_not_exists(PK)',
        }),
      );
      return true;
    } catch (err) {
      if (err.name === 'ConditionalCheckFailedException') return false;
      throw err;
    }
  }

  async releaseMessage(messageId) {
    await this.ddb.send(new DeleteCommand({ TableName: this.table, Key: { PK: `MSG#${messageId}`, SK: 'MSG' } }));
  }

  async #update(Key, fields) {
    const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
    if (!entries.length) return;
    const names = {};
    const values = {};
    const sets = entries.map(([k, v], i) => {
      names[`#k${i}`] = k;
      values[`:v${i}`] = v;
      return `#k${i} = :v${i}`;
    });
    await this.ddb.send(
      new UpdateCommand({
        TableName: this.table,
        Key,
        UpdateExpression: `SET ${sets.join(', ')}`,
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
      }),
    );
  }
}
