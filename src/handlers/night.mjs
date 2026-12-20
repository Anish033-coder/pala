// The steps of one farmer-night in the Step Functions workflow
// (statemachine/night.asl.json). Each exported handler is its own Lambda.
//
// State passed between steps:
//   { farmerId, date, mode: 'live'|'test'|'replay', nightKey, notifyAt, morningAt,
//     forecast: { source, s3Key, fetchedAt, stale, summary },
//     level, leaf,            <- set by Assess (rule v1)
//     tap: { choice, at },    <- set when the farmer taps after the alert
//     morning: { answer, at } <- set when the farmer answers the morning question }

import { makeDeps, logger } from '../lib/deps.mjs';
import { assess, baseline, isAlert, RULE_VERSION } from '../lib/rule.mjs';
import { outcome } from '../lib/grade.mjs';
import { alertMessage, statusMessage, morningMessage, voiceScript, tempHi, TEXTS } from '../lib/messages.mjs';
import { WhatsAppError } from '../lib/whatsapp.mjs';
import { TelegramError } from '../lib/telegram.mjs';
import { sendVoiceNote } from '../lib/voice.mjs';

const TAP_WAIT_S = 3 * 3600; // matches TimeoutSeconds in the state machine
const MORNING_WAIT_S = 4 * 3600;
const TOKEN_GRACE_S = 15 * 60;

const wrap = (fn) => async (event, context) => {
  logger.addContext(context);
  logger.appendKeys({ farmerId: event?.farmerId ?? event?.state?.farmerId, nightKey: event?.nightKey ?? event?.state?.nightKey });
  return fn(event, await makeDeps());
};

/** Only an active farmer gets messages; someone who sent "बंद" mid-night is skipped. */
async function activeFarmer(deps, id) {
  const f = await deps.store.getFarmer(id);
  return f && f.status === 'active' ? f : null;
}

/** Name used inside the farmer's own chat (set by the admin); never shown publicly without consent. */
const nameOf = (farmer) => farmer.name ?? null;

/**
 * Send reply buttons; if the 24-hour window has closed, fall back to an approved
 * template (named in TEMPLATES, comma-separated) or record that it could not be delivered.
 */
export async function sendWithFallback(deps, farmer, msg, template) {
  try {
    const r = await deps.messenger.sendButtons(farmer.phone, msg);
    return { id: r.id, via: 'session' };
  } catch (err) {
    const approved = (process.env.TEMPLATES ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (err instanceof WhatsAppError && err.windowClosed && template && approved.includes(template.name)) {
      const r = await deps.messenger.sendTemplate(farmer.phone, {
        name: template.name,
        bodyParams: template.params,
        buttonPayloads: msg.buttons.map((b) => b.id),
      });
      return { id: r.id, via: 'template' };
    }
    if (err instanceof WhatsAppError && (err.windowClosed || err.notAllowedRecipient)) {
      deps.logger.error('message not delivered', { kind: msg.kind, code: err.code });
      return { id: null, via: 'undelivered', code: err.code };
    }
    if (err instanceof TelegramError && err.undeliverable) {
      // The farmer blocked the bot or deleted the chat.
      deps.logger.error('message not delivered', { kind: msg.kind, code: `telegram ${err.status}` });
      return { id: null, via: 'undelivered', code: `telegram ${err.status}` };
    }
    throw err;
  }
}

async function log(deps, farmerId, nightKey, msg, sent) {
  await deps.store.logMessage(farmerId, nightKey, {
    kind: msg.kind,
    at: new Date(deps.now()).toISOString(),
    hi: msg.body,
    en: msg.en,
    via: sent.via,
    ...(sent.code ? { code: sent.code } : {}),
  });
}

// ---------- Assess: apply the rule and record the night ----------

export async function assessStep(state, deps) {
  const farmer = await activeFarmer(deps, state.farmerId);
  if (!farmer) return { ...state, skip: true };
  const s = state.forecast.summary;
  const v1 = assess(s, 'v1');
  const v0 = assess(s, 'v0');
  const base = baseline(s);
  await deps.store.putNight(farmer.id, state.nightKey, {
    date: state.date,
    mode: state.mode,
    label: farmer.label,
    village: farmer.village ?? null,
    district: farmer.district ?? null,
    forecast: state.forecast,
    v1,
    v0,
    baseline: base,
    ruleVersion: RULE_VERSION,
    gitSha: process.env.GIT_SHA ?? 'local',
    notifyAt: state.notifyAt,
    morningAt: state.morningAt,
    createdAt: new Date(deps.now()).toISOString(),
  });
  deps.logger.info('assessed', { level: v1.level, leaf: v1.leaf, v0: v0.level, low2m: s.low2m, source: state.forecast.source });
  return { ...state, level: v1.level, leaf: v1.leaf };
}

// ---------- 5 PM on a LOW night: the pilot status message ----------

export async function statusStep(state, deps) {
  const farmer = await activeFarmer(deps, state.farmerId);
  if (!farmer) return { ...state, skip: true };
  const msg = statusMessage({ name: nameOf(farmer), village: farmer.village, leaf: state.leaf, date: state.date, mode: state.mode });
  const sent = await sendWithFallback(deps, farmer, msg, {
    name: 'pala_status',
    params: [nameOf(farmer) ?? 'किसान', farmer.village ?? 'आपके खेत', tempHi(state.leaf)],
  });
  await log(deps, farmer.id, state.nightKey, msg, sent);
  return state;
}

/** A test or replay run that meets an open live question sends nothing and ends its wait. */
async function skipForLive(deps, taskToken, state, kind) {
  deps.logger.warn('live question open: test or replay message not sent', { kind, mode: state.mode });
  return deps.sfn.sendTaskSuccess(taskToken, { skipped: true, reason: 'live question open' });
}

// ---------- 5 PM on a MEDIUM/HIGH night: alert, then wait for the tap ----------

export async function alertStep({ state, taskToken }, deps) {
  const farmer = await activeFarmer(deps, state.farmerId);
  if (!farmer) return deps.sfn.sendTaskSuccess(taskToken, { skipped: true });
  // Store the token before sending, so even an instant tap finds it.
  try {
    await deps.store.putToken(farmer.id, 'TAP', {
      taskToken,
      nightKey: state.nightKey,
      date: state.date,
      ttlSeconds: TAP_WAIT_S + TOKEN_GRACE_S,
      nowMs: deps.now(),
    });
  } catch (err) {
    if (err.name !== 'LiveQuestionPending') throw err;
    return skipForLive(deps, taskToken, state, 'TAP');
  }
  const msg = alertMessage({ name: nameOf(farmer), village: farmer.village, level: state.level, leaf: state.leaf, date: state.date, mode: state.mode });
  const sent = await sendWithFallback(deps, farmer, msg, {
    name: 'pala_alert',
    params: [nameOf(farmer) ?? 'किसान', farmer.village ?? 'आपके खेत', state.level === 'HIGH' ? 'ज़्यादा' : 'मध्यम', tempHi(state.leaf)],
  });
  await log(deps, farmer.id, state.nightKey, msg, sent);
  if (sent.via === 'undelivered') {
    await deps.store.takeToken(farmer.id, 'TAP');
    await deps.sfn.sendTaskSuccess(taskToken, { undelivered: true });
  }
}

// ---------- After the tap: thanks, and the Hindi voice note ----------

export async function afterTapStep(state, deps) {
  if (!state.tap || state.tap.skipped || state.tap.undelivered) return state;
  const farmer = await activeFarmer(deps, state.farmerId);
  if (!farmer) return { ...state, skip: true };
  await deps.messenger.sendText(farmer.phone, TEXTS.tapThanks.hi);
  await log(deps, farmer.id, state.nightKey, { kind: 'thanks', body: TEXTS.tapThanks.hi, en: TEXTS.tapThanks.en }, { via: 'session' });
  const script = voiceScript({ name: nameOf(farmer), village: farmer.village, level: state.level, leaf: state.leaf, mode: state.mode, date: state.date });
  try {
    const v = await sendVoiceNote({ polly: deps.polly, messenger: deps.messenger, to: farmer.phone, text: script });
    await log(deps, farmer.id, state.nightKey, { kind: 'voice', body: script, en: 'Voice note: the alert, IMD advice, Kisan Call Centre.' }, { via: v.format });
  } catch (err) {
    // A missing voice note must not stop the night: the text alert already went out.
    deps.logger.error('voice note failed', { error: err.message });
  }
  return state;
}

// ---------- 8 AM: the morning question, then wait for the answer ----------

export async function morningStep({ state, taskToken }, deps) {
  const farmer = await activeFarmer(deps, state.farmerId);
  if (!farmer) return deps.sfn.sendTaskSuccess(taskToken, { skipped: true });
  try {
    await deps.store.putToken(farmer.id, 'MORNING', {
      taskToken,
      nightKey: state.nightKey,
      date: state.date,
      ttlSeconds: MORNING_WAIT_S + TOKEN_GRACE_S,
      nowMs: deps.now(),
    });
  } catch (err) {
    if (err.name !== 'LiveQuestionPending') throw err;
    return skipForLive(deps, taskToken, state, 'MORNING');
  }
  const msg = morningMessage({ date: state.date, mode: state.mode });
  const sent = await sendWithFallback(deps, farmer, msg, { name: 'pala_morning', params: [] });
  await log(deps, farmer.id, state.nightKey, msg, sent);
  if (sent.via === 'undelivered') {
    await deps.store.takeToken(farmer.id, 'MORNING');
    await deps.sfn.sendTaskSuccess(taskToken, { undelivered: true });
  }
}

// ---------- Grade: hit, miss, false alarm, correct all-clear, or unknown ----------

export function gradeFields(night, answer, nowIso) {
  const a = answer ?? null;
  const outcomes = {
    v1: outcome(isAlert(night.v1?.level), a),
    v0: outcome(isAlert(night.v0?.level), a),
    baseline: outcome(Boolean(night.baseline?.flagged), a),
  };
  return { answer: a, outcome: outcomes.v1, outcomes, gradedAt: nowIso };
}

export async function gradeStep(state, deps) {
  const night = await deps.store.getNight(state.farmerId, state.nightKey);
  if (!night) return { ...state, skip: true };
  // The stored answer wins: it is written by the webhook even when the reply comes late.
  const answer = night.morning?.answer ?? state.morning?.answer ?? null;
  const fields = gradeFields(night, answer, new Date(deps.now()).toISOString());
  await deps.store.updateNight(state.farmerId, state.nightKey, fields);
  deps.logger.info('graded', { outcome: fields.outcome, answer });
  return { ...state, outcome: fields.outcome };
}

export const assessHandler = wrap(assessStep);
export const statusHandler = wrap(statusStep);
export const alertHandler = wrap(alertStep);
export const afterTapHandler = wrap(afterTapStep);
export const morningHandler = wrap(morningStep);
export const gradeHandler = wrap(gradeStep);
