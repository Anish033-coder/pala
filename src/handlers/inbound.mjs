// The messaging webhooks: API Gateway (HTTP API) -> this Lambda.
// /webhook is WhatsApp: GET answers Meta's verification challenge; POST checks the
// signature. /telegram is Telegram: POST checks the secret-token header. Both then
// drop redeliveries, work out what each message means and, when it answers a
// waiting question, hand the answer to Step Functions with SendTaskSuccess.

import { makeDeps, logger } from '../lib/deps.mjs';
import { parseWebhook, verifySignature } from '../lib/whatsapp.mjs';
import { parseTelegramUpdate, verifyTelegramSecret } from '../lib/telegram.mjs';
import { intentOf } from '../lib/intent.mjs';
import { joinMessage, morningMessage, alertMessage, TEXTS } from '../lib/messages.mjs';
import { gradeFields } from './night.mjs';

export const handler = async (event, context) => {
  logger.addContext(context);
  return inbound(event, await makeDeps());
};

export async function inbound(event, deps) {
  const method = event.requestContext?.http?.method ?? event.httpMethod;
  const path = event.rawPath ?? event.requestContext?.http?.path ?? event.path ?? '';
  if (path.endsWith('/telegram')) return telegramInbound(event, method, deps);
  if (method === 'GET') return verifyChallenge(event.queryStringParameters ?? {}, deps.secret.verifyToken);

  const raw = Buffer.from(event.body ?? '', event.isBase64Encoded ? 'base64' : 'utf8');
  const signature = header(event.headers, 'x-hub-signature-256');
  if (!verifySignature(raw, signature, deps.secret.appSecret)) {
    deps.logger.warn('rejected webhook: bad signature');
    return { statusCode: 401, body: 'bad signature' };
  }
  let payload;
  try {
    payload = JSON.parse(raw.toString('utf8'));
  } catch {
    return { statusCode: 400, body: 'bad json' };
  }

  const { messages, statuses, failures } = parseWebhook(payload, { phoneNumberId: deps.secret.phoneNumberId });
  // A message Meta accepted but could not deliver: log Meta's reason (never the phone number).
  for (const f of failures) deps.logger.warn('message not delivered', f);
  let failed = 0;
  for (const msg of messages) {
    if (!(await deps.store.claimMessage(msg.id, deps.now()))) {
      deps.logger.info('duplicate delivery dropped', { messageId: msg.id });
      continue;
    }
    try {
      await handleMessage(msg, deps);
    } catch (err) {
      failed += 1;
      deps.logger.error('message failed', { messageId: msg.id, type: msg.type, error: err.message });
      // Let Meta redeliver this one later.
      await deps.store.releaseMessage(msg.id);
    }
  }
  if (statuses) deps.logger.info('delivery statuses', { count: statuses, failed: failures.length });
  return failed ? { statusCode: 500, body: 'retry' } : { statusCode: 200, body: 'ok' };
}

/** One Telegram update per request. Telegram retries until it gets a 2xx, like Meta. */
async function telegramInbound(event, method, deps) {
  if (method !== 'POST') return { statusCode: 405, body: 'method not allowed' };
  const given = header(event.headers, 'x-telegram-bot-api-secret-token');
  if (!verifyTelegramSecret(given, deps.secret.telegramWebhookSecret)) {
    deps.logger.warn('rejected Telegram webhook: bad secret token');
    return { statusCode: 401, body: 'bad secret token' };
  }
  let update;
  try {
    update = JSON.parse(Buffer.from(event.body ?? '', event.isBase64Encoded ? 'base64' : 'utf8').toString('utf8'));
  } catch {
    return { statusCode: 400, body: 'bad json' };
  }
  const msg = parseTelegramUpdate(update);
  if (!msg) return { statusCode: 200, body: 'ignored' };
  if (msg.callbackQueryId) {
    // Stop the spinner on the pressed button; a failure here must not lose the answer.
    await Promise.resolve(deps.messenger.answerCallback?.(msg.callbackQueryId)).catch((err) =>
      deps.logger.warn('answerCallback failed', { error: err.message }),
    );
  }
  if (!(await deps.store.claimMessage(msg.id, deps.now()))) {
    deps.logger.info('duplicate delivery dropped', { messageId: msg.id });
    return { statusCode: 200, body: 'ok' };
  }
  try {
    await handleMessage(msg, deps);
  } catch (err) {
    deps.logger.error('message failed', { messageId: msg.id, type: msg.type, error: err.message });
    await deps.store.releaseMessage(msg.id);
    return { statusCode: 500, body: 'retry' };
  }
  return { statusCode: 200, body: 'ok' };
}

function verifyChallenge(q, verifyToken) {
  if (q['hub.mode'] === 'subscribe' && q['hub.verify_token'] && q['hub.verify_token'] === verifyToken) {
    return { statusCode: 200, headers: { 'Content-Type': 'text/plain' }, body: q['hub.challenge'] ?? '' };
  }
  return { statusCode: 403, body: 'forbidden' };
}

function header(headers, name) {
  if (!headers) return undefined;
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
  return key ? headers[key] : undefined;
}

export async function handleMessage(msg, deps) {
  const now = deps.now();
  const nowIso = new Date(now).toISOString();
  const farmer = await deps.store.getFarmerByPhone(msg.from);

  if (!farmer) {
    // A new number: create a pending farmer and explain Pala before anything else.
    const f = await deps.store.createFarmer({ phone: msg.from, nowIso, profileName: msg.profileName });
    deps.logger.info('new farmer', { farmerId: f.id, label: f.label });
    await deps.messenger.sendButtons(msg.from, joinMessage());
    return;
  }

  await deps.store.updateFarmer(farmer.id, { lastInboundAt: nowIso });
  const waiting = await deps.store.openQuestions(farmer.id, now);
  let intent = intentOf(msg, waiting);

  if (intent.kind === 'unclear' && deps.readReply && (waiting.morningDate || waiting.tapDate)) {
    // Optional: Amazon Nova reads a typed reply that isn't a button tap.
    intent = (await deps.readReply(msg.text, waiting)) ?? intent;
  }

  deps.logger.info('inbound', { farmerId: farmer.id, intent: intent.kind });
  switch (intent.kind) {
    case 'stop': {
      const n = await deps.store.deleteFarmer(farmer);
      deps.logger.info('farmer deleted on request', { farmerId: farmer.id, items: n });
      await deps.messenger.sendText(msg.from, TEXTS.stopped.hi);
      return;
    }
    case 'join': {
      const hasField = Number.isFinite(farmer.lat) && Number.isFinite(farmer.lon);
      await deps.store.updateFarmer(farmer.id, { consentMessagesAt: farmer.consentMessagesAt ?? nowIso, status: hasField ? 'active' : 'pending' });
      await deps.messenger.sendText(msg.from, hasField ? TEXTS.joined.hi : TEXTS.askLocation.hi);
      return;
    }
    case 'location': {
      if (!farmer.consentMessagesAt) {
        await deps.messenger.sendButtons(msg.from, joinMessage());
        return;
      }
      await deps.store.updateFarmer(farmer.id, { lat: intent.lat, lon: intent.lon, status: 'active', locationAt: nowIso });
      await deps.messenger.sendText(msg.from, TEXTS.joined.hi);
      return;
    }
    case 'tap':
      return recordTap(farmer, intent, msg, deps);
    case 'morning':
      return recordMorning(farmer, intent, msg, deps);
    case 'status_ok':
      return;
    default: {
      // Voice notes, stickers, unclear text: ask again with the buttons for whatever is open.
      if (!farmer.consentMessagesAt) return deps.messenger.sendButtons(msg.from, joinMessage());
      if (farmer.status !== 'active') return deps.messenger.sendText(msg.from, TEXTS.needLocation.hi);
      if (waiting.morning) {
        return deps.messenger.sendButtons(msg.from, { ...morningMessage({ date: waiting.morning.date }), body: `${TEXTS.unclear.hi}\n\n${morningMessage({ date: waiting.morning.date }).body}` });
      }
      if (waiting.tap) {
        const night = await deps.store.getNight(farmer.id, waiting.tap.nightKey);
        if (night?.v1) {
          const m = alertMessage({ village: farmer.village, level: night.v1.level, leaf: night.v1.leaf, date: waiting.tap.date, mode: night.mode });
          return deps.messenger.sendButtons(msg.from, { ...m, body: `${TEXTS.unclear.hi}\n\n${m.body}` });
        }
      }
      return deps.messenger.sendText(msg.from, TEXTS.hello.hi);
    }
  }
}

const CLOSED = new Set(['TaskTimedOut', 'TaskDoesNotExist', 'InvalidToken']);

/**
 * Resume the workflow. The answer is already on the night record, and grading prefers the
 * stored answer, so a failed callback loses no data; the SDK has already retried throttling.
 * A closed task is expected (the workflow moved on); anything else is logged as an error.
 */
async function completeTask(deps, token, output) {
  try {
    await deps.sfn.sendTaskSuccess(token.taskToken, output);
    return true;
  } catch (err) {
    if (CLOSED.has(err.name)) deps.logger.warn('task already closed', { error: err.name });
    else deps.logger.error('could not resume the workflow; the answer is stored on the night', { error: err.name });
    return false;
  }
}

/**
 * Which waiting question this answer may close. An answer only closes a question of its own
 * night (same date) and, for a pressed Telegram button, only one asked no later than that
 * message was sent: an old TEST or REPLAY button can never close tonight's live workflow.
 */
function answerGuard(intent, msg) {
  const sentBy = msg.replyToAt ? new Date(msg.replyToAt + 60_000).toISOString() : undefined;
  return { date: intent.date, sentBy };
}

/**
 * With no question waiting, an answer is late: record it only on a live night Pala really ran,
 * keep the first answer, and, for a pressed Telegram button, only if that night sent the
 * message whose button was pressed (an old TEST or REPLAY button belongs to no live night).
 */
async function lateNight(deps, farmer, intent, msg, field) {
  const nightKey = `NIGHT#${intent.date}`;
  const night = await deps.store.getNight(farmer.id, nightKey);
  if (!night || night[field]) return null;
  if (msg.replyToAt) {
    const asked = field === 'tap' ? 'alert' : 'morning';
    const sentHere = (night.messages ?? []).some(
      (m) => m.kind === asked && Math.abs(Date.parse(m.at) - msg.replyToAt) <= 60_000,
    );
    if (!sentHere) return null;
  }
  return { nightKey, night };
}

async function ignoreOld(deps, farmer, msg, kind) {
  deps.logger.info('old or repeated answer ignored', { farmerId: farmer.id, kind });
  await deps.messenger.sendText(msg.from, TEXTS.oldMessage.hi);
}

async function recordTap(farmer, intent, msg, deps) {
  const at = new Date(msg.at || deps.now()).toISOString();
  const taken = await deps.store.takeTokenFor(farmer.id, 'TAP', answerGuard(intent, msg));
  if (taken.stale) return ignoreOld(deps, farmer, msg, 'tap');
  const token = taken.token ?? null;
  const late = token ? null : await lateNight(deps, farmer, intent, msg, 'tap');
  if (!token && !late) return ignoreOld(deps, farmer, msg, 'tap');
  const nightKey = token?.nightKey ?? late.nightKey;
  await deps.store.updateNight(farmer.id, nightKey, { tap: { choice: intent.choice, at, typed: Boolean(intent.typed) } });
  const continued = token ? await completeTask(deps, token, { choice: intent.choice, at }) : false;
  // When the workflow continues, it sends the thanks and the voice note itself.
  if (!continued) await deps.messenger.sendText(msg.from, TEXTS.morningThanks.hi);
}

async function recordMorning(farmer, intent, msg, deps) {
  const at = new Date(msg.at || deps.now()).toISOString();
  const taken = await deps.store.takeTokenFor(farmer.id, 'MORNING', answerGuard(intent, msg));
  if (taken.stale) return ignoreOld(deps, farmer, msg, 'morning');
  const token = taken.token ?? null;
  const late = token ? null : await lateNight(deps, farmer, intent, msg, 'morning');
  if (!token && !late) return ignoreOld(deps, farmer, msg, 'morning');
  const nightKey = token?.nightKey ?? late.nightKey;
  await deps.store.updateNight(farmer.id, nightKey, { morning: { answer: intent.answer, at, typed: Boolean(intent.typed) } });
  const continued = token ? await completeTask(deps, token, { answer: intent.answer, at }) : false;
  if (!continued) {
    // A late answer: grade the night here, since the workflow has already finished.
    const night = late?.night ?? (await deps.store.getNight(farmer.id, nightKey));
    if (night?.v1) await deps.store.updateNight(farmer.id, nightKey, gradeFields(night, intent.answer, new Date(deps.now()).toISOString()));
  }
  await deps.messenger.sendText(msg.from, TEXTS.morningThanks.hi);
}
