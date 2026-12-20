import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { inbound } from '../src/handlers/inbound.mjs';
import { assessStep, statusStep, alertStep, afterTapStep, morningStep, gradeStep } from '../src/handlers/night.mjs';
import { startNight } from '../src/handlers/startNight.mjs';
import { renderHtml, buildScoreboard, buildReports, currentNightDate } from '../src/handlers/scoreboard.mjs';
import { WhatsAppError } from '../src/lib/whatsapp.mjs';
import { fakeDeps, FakeMessenger } from './fakes.mjs';

const PHONE = '919800000001';
const FIELD = { id: 'fA', label: 'A', phone: PHONE, status: 'active', lat: 28.01, lon: 74.97, village: 'फतेहपुर', consentMessagesAt: '2026-12-16T15:00:00Z' };

function post(deps, message, { secret = deps.secret.appSecret } = {}) {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: 'PN1' },
      messages: [{ from: PHONE, id: message.id ?? `wamid.${Math.random()}`, timestamp: '1797500000', ...message }],
    } }] }],
  });
  const sig = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
  return inbound({ requestContext: { http: { method: 'POST' } }, headers: { 'X-Hub-Signature-256': sig }, body }, deps);
}

// ---------- webhook ----------

test('GET answers Meta’s verification challenge only with the right token', async () => {
  const deps = fakeDeps();
  const ok = await inbound({ requestContext: { http: { method: 'GET' } }, queryStringParameters: { 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-me', 'hub.challenge': '42' } }, deps);
  assert.deepEqual([ok.statusCode, ok.body], [200, '42']);
  const bad = await inbound({ requestContext: { http: { method: 'GET' } }, queryStringParameters: { 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '42' } }, deps);
  assert.equal(bad.statusCode, 403);
});

test('POST with a wrong signature is rejected and nothing is stored', async () => {
  const deps = fakeDeps();
  const r = await post(deps, { type: 'text', text: { body: 'नमस्ते' } }, { secret: 'wrong' });
  assert.equal(r.statusCode, 401);
  assert.equal(deps.store.farmers.size, 0);
});

test('a new number gets the join message; the join button asks for the field location; the pin activates it', async () => {
  const deps = fakeDeps();
  await post(deps, { type: 'text', text: { body: 'नमस्ते' } });
  const f = await deps.store.getFarmerByPhone(PHONE);
  assert.equal(f.status, 'pending');
  assert.deepEqual(deps.messenger.sent.at(-1).buttons, ['join:yes']);

  await post(deps, { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'join:yes', title: 'हाँ, जुड़ना है' } } });
  assert.ok(f.consentMessagesAt);
  assert.match(deps.messenger.sent.at(-1).text, /लोकेशन/);

  await post(deps, { type: 'location', location: { latitude: 28.0123, longitude: 74.9678 } });
  assert.equal(f.status, 'active');
  assert.equal(f.lat, 28.0123);
  assert.match(deps.messenger.sent.at(-1).text, /जुड़ गए/);
});

test('a redelivered webhook is handled once', async () => {
  const deps = fakeDeps();
  deps.store.addFarmer(FIELD);
  await post(deps, { id: 'wamid.SAME', type: 'text', text: { body: 'hello' } });
  const before = deps.messenger.sent.length;
  await post(deps, { id: 'wamid.SAME', type: 'text', text: { body: 'hello' } });
  assert.equal(deps.messenger.sent.length, before);
});

test('a morning answer completes the waiting workflow with SendTaskSuccess and is stored on the night', async () => {
  const deps = fakeDeps();
  deps.store.addFarmer(FIELD);
  await deps.store.putToken('fA', 'MORNING', { taskToken: 'TOKEN-M', nightKey: 'NIGHT#2026-12-17', date: '2026-12-17', ttlSeconds: 3600, nowMs: deps.now() });
  await post(deps, { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'morning:yes:2026-12-17', title: 'हाँ, दिखा' } } });
  assert.equal(deps.sfn.successes[0].taskToken, 'TOKEN-M');
  assert.equal(deps.sfn.successes[0].output.answer, 'yes');
  assert.equal((await deps.store.getNight('fA', 'NIGHT#2026-12-17')).morning.answer, 'yes');
  assert.match(deps.messenger.sent.at(-1).text, /धन्यवाद/);
});

test('if resuming the workflow fails, the answer is still stored and graded, and the failure is logged as an error', async () => {
  const errors = [];
  const deps = fakeDeps({ logger: { info() {}, warn() {}, debug() {}, error: (m, x) => errors.push([m, x]) } });
  deps.sfn.sendTaskSuccess = async () => {
    const e = new Error('Rate exceeded');
    e.name = 'ThrottlingException';
    throw e;
  };
  deps.store.addFarmer(FIELD);
  await deps.store.putNight('fA', 'NIGHT#2026-12-17', { date: '2026-12-17', v1: { level: 'MEDIUM' }, v0: { level: 'LOW' }, baseline: { flagged: false } });
  await deps.store.putToken('fA', 'MORNING', { taskToken: 'TOKEN-M', nightKey: 'NIGHT#2026-12-17', date: '2026-12-17', ttlSeconds: 3600, nowMs: deps.now() });
  await post(deps, { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'morning:yes:2026-12-17', title: 'हाँ, दिखा' } } });
  const night = await deps.store.getNight('fA', 'NIGHT#2026-12-17');
  assert.equal(night.morning.answer, 'yes');
  assert.equal(night.outcome, 'hit');
  assert.equal(errors[0][1].error, 'ThrottlingException');
  assert.match(deps.messenger.sent.at(-1).text, /धन्यवाद/);
});

test('a typed “नहीं” answers the open morning question', async () => {
  const deps = fakeDeps();
  deps.store.addFarmer(FIELD);
  await deps.store.putToken('fA', 'MORNING', { taskToken: 'TOKEN-M', nightKey: 'NIGHT#2026-12-17', date: '2026-12-17', ttlSeconds: 3600, nowMs: deps.now() });
  await post(deps, { type: 'text', text: { body: 'नहीं दिखा' } });
  assert.equal(deps.sfn.successes[0].output.answer, 'no');
});

test('a late morning answer, after the workflow timed out, still grades the night', async () => {
  const deps = fakeDeps();
  deps.store.addFarmer(FIELD);
  await deps.store.putNight('fA', 'NIGHT#2026-12-17', { date: '2026-12-17', v1: { level: 'MEDIUM' }, v0: { level: 'LOW' }, baseline: { flagged: false } });
  await post(deps, { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'morning:yes:2026-12-17', title: 'हाँ, दिखा' } } });
  const night = await deps.store.getNight('fA', 'NIGHT#2026-12-17');
  assert.equal(night.outcome, 'hit');
  assert.equal(night.outcomes.v0, 'miss');
  assert.equal(deps.sfn.successes.length, 0);
});

test('“बंद” deletes the farmer and their nights, then confirms', async () => {
  const deps = fakeDeps();
  deps.store.addFarmer(FIELD);
  await deps.store.putNight('fA', 'NIGHT#2026-12-17', { date: '2026-12-17' });
  await post(deps, { type: 'text', text: { body: 'बंद' } });
  assert.equal(await deps.store.getFarmerByPhone(PHONE), null);
  assert.equal(deps.store.nights.size, 0);
  assert.match(deps.messenger.sent.at(-1).text, /हटा दी गई/);
});

// ---------- the night ----------

const STATE = {
  farmerId: 'fA',
  date: '2026-12-17',
  mode: 'live',
  nightKey: 'NIGHT#2026-12-17',
  notifyAt: '2026-12-17T11:30:00.000Z',
  morningAt: '2026-12-18T02:30:00.000Z',
  forecast: { source: 'met-norway', s3Key: 'forecasts/x.json', fetchedAt: '2026-12-17T10:30:00Z', stale: false, summary: { low2m: 8.5, meanCloud: 0, meanWindKmh: 7, hours: 14 } },
};

test('assess applies v1 and v0 and records the night (17 Dec: v1 MEDIUM, v0 LOW)', async () => {
  const deps = fakeDeps();
  deps.store.addFarmer(FIELD);
  const out = await assessStep(STATE, deps);
  assert.equal(out.level, 'MEDIUM');
  assert.equal(out.leaf, 0.5);
  const night = await deps.store.getNight('fA', 'NIGHT#2026-12-17');
  assert.equal(night.v0.level, 'LOW');
  assert.equal(night.label, 'A');
  assert.equal(night.forecast.s3Key, 'forecasts/x.json');
});

test('assess skips a farmer who has left', async () => {
  const deps = fakeDeps();
  assert.equal((await assessStep(STATE, deps)).skip, true);
});

test('the alert parks the task token before it sends the message', async () => {
  const deps = fakeDeps();
  deps.store.addFarmer(FIELD);
  const order = [];
  const store = deps.store;
  const put = store.putToken.bind(store);
  store.putToken = async (...a) => { order.push('token'); return put(...a); };
  const m = deps.messenger;
  const send = m.sendButtons.bind(m);
  m.sendButtons = async (...a) => { order.push('send'); return send(...a); };
  await alertStep({ state: { ...STATE, level: 'MEDIUM', leaf: 0.5 }, taskToken: 'TOKEN-T' }, deps);
  assert.deepEqual(order, ['token', 'send']);
  assert.deepEqual(m.sent[0].buttons, ['tap:irrigate:2026-12-17', 'tap:cannot:2026-12-17']);
  assert.match(m.sent[0].body, /पाले का खतरा मध्यम है/);
  const q = await deps.store.openQuestions('fA', deps.now());
  assert.equal(q.tap.taskToken, 'TOKEN-T');
});

test('a replay started while a live question is open sends nothing and leaves the live token alone', async () => {
  const deps = fakeDeps();
  deps.store.addFarmer(FIELD);
  await alertStep({ state: { ...STATE, level: 'MEDIUM', leaf: 0.5 }, taskToken: 'LIVE-T' }, deps);
  const replay = { ...STATE, mode: 'replay', date: '2026-12-14', nightKey: 'RUN#replay#2026-12-14#123456', level: 'MEDIUM', leaf: 0.2 };
  await alertStep({ state: replay, taskToken: 'REPLAY-T' }, deps);
  assert.equal(deps.messenger.sent.length, 1); // only the live alert went out
  assert.deepEqual(deps.sfn.successes.at(-1), { taskToken: 'REPLAY-T', output: { skipped: true, reason: 'live question open' } });
  assert.equal((await deps.store.openQuestions('fA', deps.now())).tap.taskToken, 'LIVE-T');
  // The other way round, the live night wins: it replaces a waiting replay's token.
  const deps2 = fakeDeps();
  deps2.store.addFarmer(FIELD);
  await alertStep({ state: replay, taskToken: 'REPLAY-T' }, deps2);
  await alertStep({ state: { ...STATE, level: 'MEDIUM', leaf: 0.5 }, taskToken: 'LIVE-T' }, deps2);
  assert.equal((await deps2.store.openQuestions('fA', deps2.now())).tap.taskToken, 'LIVE-T');
});

test('a test run never takes over an open live morning question', async () => {
  const deps = fakeDeps();
  deps.store.addFarmer(FIELD);
  await morningStep({ state: STATE, taskToken: 'LIVE-M' }, deps);
  await morningStep({ state: { ...STATE, mode: 'test', nightKey: 'RUN#test#2026-12-17#123456' }, taskToken: 'TEST-M' }, deps);
  assert.equal(deps.messenger.sent.length, 1);
  assert.equal((await deps.store.openQuestions('fA', deps.now())).morning.taskToken, 'LIVE-M');
});

test('if WhatsApp refuses (window closed, no template), the alert is logged undelivered and the workflow moves on', async () => {
  const deps = fakeDeps({ messenger: new FakeMessenger({ failWith: new WhatsAppError('closed', { code: 131047 }) }) });
  deps.store.addFarmer(FIELD);
  await alertStep({ state: { ...STATE, level: 'HIGH', leaf: -0.3 }, taskToken: 'TOKEN-T' }, deps);
  assert.deepEqual(deps.sfn.successes[0].output, { undelivered: true });
  const night = await deps.store.getNight('fA', 'NIGHT#2026-12-17');
  assert.equal(night.messages[0].via, 'undelivered');
});

test('after the tap: thanks text, then the voice note as an Ogg voice message', async () => {
  const deps = fakeDeps();
  deps.store.addFarmer(FIELD);
  await afterTapStep({ ...STATE, level: 'MEDIUM', leaf: 0.5, tap: { choice: 'irrigate', at: 'x' } }, deps);
  assert.match(deps.messenger.sent[0].text, /1800-180-1551/);
  assert.deepEqual([deps.messenger.sent[1].type, deps.messenger.sent[1].voice], ['audio', true]);
});

test('status on a LOW night and the morning question both go out with their buttons', async () => {
  const deps = fakeDeps();
  deps.store.addFarmer(FIELD);
  await statusStep({ ...STATE, level: 'LOW', leaf: 4.4 }, deps);
  assert.deepEqual(deps.messenger.sent[0].buttons, ['status:ok:2026-12-17']);
  await morningStep({ state: STATE, taskToken: 'TOKEN-M' }, deps);
  assert.deepEqual(deps.messenger.sent[1].buttons, ['morning:yes:2026-12-17', 'morning:no:2026-12-17', 'morning:unsure:2026-12-17']);
});

test('grade scores v1, v0 and the 2 m reading against the stored answer', async () => {
  const deps = fakeDeps();
  deps.store.addFarmer(FIELD);
  await assessStep(STATE, deps);
  await deps.store.updateNight('fA', 'NIGHT#2026-12-17', { morning: { answer: 'no' } });
  const out = await gradeStep(STATE, deps);
  assert.equal(out.outcome, 'false_alarm');
  const night = await deps.store.getNight('fA', 'NIGHT#2026-12-17');
  assert.deepEqual(night.outcomes, { v1: 'false_alarm', v0: 'correct_all_clear', baseline: 'correct_all_clear' });
});

// ---------- 4 PM start ----------

function openMeteoFor(date) {
  // 48 on-the-hour points from 00:00 GMT on `date`, clear and calm, coldest at 01:00 GMT next day.
  const start = Date.parse(`${date}T00:00:00Z`);
  const time = [], t2 = [], cc = [], ws = [];
  for (let i = 0; i < 48; i++) {
    time.push(new Date(start + i * 3600e3).toISOString().slice(0, 16));
    t2.push(i === 25 ? 1.5 : 9);
    cc.push(0);
    ws.push(5);
  }
  return { hourly: { time, temperature_2m: t2, cloud_cover: cc, wind_speed_10m: ws } };
}

test('4 PM: one fetch per grid cell, raw forecast stored before any workflow starts, one execution per farmer', async () => {
  const deps = fakeDeps({ now: () => Date.UTC(2026, 11, 17, 10, 30) });
  deps.store.addFarmer(FIELD);
  deps.store.addFarmer({ ...FIELD, id: 'fB', label: 'B', phone: '919800000002', lat: 28.012, lon: 74.968 });
  let fetches = 0;
  const fetchImpl = async () => {
    fetches += 1;
    return { ok: true, status: 200, text: async () => JSON.stringify(openMeteoFor('2026-12-17')) };
  };
  const r = await startNight({ mode: 'live' }, deps, { fetchImpl });
  assert.equal(fetches, 1);
  assert.deepEqual(r.started.sort(), ['fA-2026-12-17', 'fB-2026-12-17']);
  const input = deps.sfn.started[0].input;
  assert.equal(input.forecast.summary.low2m, 1.5);
  assert.equal(input.notifyAt, '2026-12-17T11:30:00.000Z');
  assert.ok(deps.blobs.order[0].startsWith('forecasts/2026-12-17/28.01,74.97/open-meteo-'));

  // A retried trigger cannot start the same nights again.
  const again = await startNight({ mode: 'live' }, deps, { fetchImpl });
  assert.equal(again.started.length, 0);
  assert.equal(again.skipped.length, 2);
});

test('4 PM: the weather services get the rounded cell point, never the exact field pin', async () => {
  const deps = fakeDeps({ now: () => Date.UTC(2026, 11, 17, 10, 30) });
  deps.store.addFarmer({ ...FIELD, lat: 28.012345, lon: 74.967891 });
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(String(url));
    return { ok: true, status: 200, text: async () => JSON.stringify(openMeteoFor('2026-12-17')) };
  };
  await startNight({ mode: 'live' }, deps, { fetchImpl });
  assert.equal(urls.length, 1);
  assert.match(urls[0], /latitude=28\.01&/);
  assert.match(urls[0], /longitude=74\.97&/);
  assert.ok(!urls[0].includes('28.0123'));
});

test('4 PM: when both forecast APIs fail, the 3 PM cached forecast is used and marked stale', async () => {
  const deps = fakeDeps({ now: () => Date.UTC(2026, 11, 17, 10, 30) });
  deps.store.addFarmer(FIELD);
  const ok = async () => ({ ok: true, status: 200, text: async () => JSON.stringify(openMeteoFor('2026-12-17')) });
  await startNight({ mode: 'prefetch' }, deps, { fetchImpl: ok });
  const down = async () => { throw new Error('network down'); };
  const r = await startNight({ mode: 'live' }, deps, { fetchImpl: down });
  assert.equal(r.started.length, 1);
  assert.equal(deps.sfn.started[0].input.forecast.stale, true);
});

test('test mode: alert now, morning question a few minutes later, kept off the live scoreboard', async () => {
  const now = Date.UTC(2026, 11, 17, 10, 30);
  const deps = fakeDeps({ now: () => now });
  deps.store.addFarmer(FIELD);
  const fetchImpl = async () => ({ ok: true, status: 200, text: async () => JSON.stringify(openMeteoFor('2026-12-17')) });
  await startNight({ mode: 'test', minutesToMorning: 3 }, deps, { fetchImpl });
  const { name, input } = deps.sfn.started[0];
  assert.match(name, /^fA-2026-12-17-test-\d{6}$/);
  assert.match(input.nightKey, /^RUN#test#2026-12-17#/);
  assert.equal(Date.parse(input.morningAt) - Date.parse(input.notifyAt), 3 * 60e3);
});

// ---------- scoreboard ----------

test('the scoreboard shows labels, not names or phone numbers, unless the farmer agreed', async () => {
  const deps = fakeDeps();
  deps.store.addFarmer({ ...FIELD, name: 'Ramesh', consentMedia: false });
  await assessStep(STATE, deps);
  await deps.store.updateNight('fA', 'NIGHT#2026-12-17', { morning: { answer: 'yes' }, answer: 'yes', outcome: 'hit' });
  const data = await buildScoreboard(deps);
  const html = renderHtml(data);
  assert.match(html, /Participant A/);
  assert.doesNotMatch(html, /Ramesh/);
  assert.doesNotMatch(html, new RegExp(PHONE));
  assert.equal(data.live.scores.v1.hit, 1);
  assert.equal(data.live.scores.v0.miss, 1);
  assert.equal(data.live.distinctMornings, 1);
});

test('the scoreboard escapes HTML in stored text', () => {
  const html = renderHtml(sampleBoard({ live: { ...sampleBoard().live, nights: [{ date: '2026-12-17', who: '<script>x</script>', messages: [{ kind: 'alert', at: '2026-12-17T11:30:00Z', hi: '<img src=x onerror=alert(1)>', en: 'x', via: 'session' }] }] } }));
  assert.doesNotMatch(html, /<script>x/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;script&gt;/);
});

test('the current night: before 4 PM IST it is last night, from 4 PM it is tonight', () => {
  assert.equal(currentNightDate(Date.UTC(2026, 11, 19, 19, 0)), '2026-12-19'); // 00:30 IST on the 20th
  assert.equal(currentNightDate(Date.UTC(2026, 11, 20, 9, 0)), '2026-12-19'); // 14:30 IST
  assert.equal(currentNightDate(Date.UTC(2026, 11, 20, 11, 0)), '2026-12-20'); // 16:30 IST
});

test('phone reports are graded only against a prediction written before that morning; words only with permission', () => {
  const predictions = [{ morning: '2026-12-17', v1: 'MEDIUM', v0: 'LOW', baseline2m: false }];
  const r = buildReports(
    [
      { farmer: 'Farmer 1', morning: '2026-12-17', answer: 'नहीं', words: 'कोहरा था', wordsOk: true },
      { farmer: 'Farmer 2', morning: '2026-12-17', answer: 'yes', words: 'secret', wordsOk: false },
      { farmer: 'Farmer 1', morning: '2026-12-19', answer: 'yes' },
    ],
    predictions,
  );
  assert.equal(r.gradedReports, 2);
  assert.equal(r.gradedMornings, 1);
  assert.equal(r.mornings, 2);
  assert.equal(r.scores.v1.false_alarm, 1);
  assert.equal(r.scores.v1.hit, 1);
  assert.equal(r.scores.v0.miss, 1);
  assert.equal(r.scores.v1.unknown, 1); // 19 Dec had no prediction
  assert.equal(r.reports[0].words, 'कोहरा था');
  assert.equal(r.reports[1].words, null);
});

test('a judge can find every section from the guide at the top', () => {
  const html = renderHtml(sampleBoard());
  assert.match(html, /Pala in 30 seconds/);
  for (const id of ['tonight', 'pilot', 'phone', 'replay', 'how']) {
    assert.match(html, new RegExp(`href="#${id}"`));
    assert.match(html, new RegExp(`<section[^>]* id="${id}"`));
  }
});

test('phone reports show the amount of frost and count one farmer as one farmer', () => {
  const predictions = [{ morning: '2026-12-18', madeAt: '16 Dec, 16:50 IST', low2m: 8.3, sky: 'clear, calm', v1: 'MEDIUM', v0: 'LOW', baseline2m: false, station: '1.5 °C (PTI, 18 Dec)' }];
  const reports = buildReports(
    [
      { farmer: 'Farmer 1', morning: '2026-12-18', answer: 'yes', amount: 'a lot', wordsOk: false },
      { farmer: 'Farmer 1', morning: '2026-12-19', answer: 'yes', amount: 'moderate', wordsOk: false },
      { farmer: 'Farmer 1', morning: '2026-12-16', answer: 'no', amount: 'a lot', wordsOk: false },
    ],
    predictions,
  );
  assert.equal(reports.reports[0].amount, 'a lot');
  assert.equal(reports.reports[2].amount, null); // an amount never travels with a "no"
  assert.equal(reports.scores.v1.hit, 1);
  assert.equal(reports.scores.v0.miss, 1);
  const html = renderHtml(sampleBoard({ reports, predictions }));
  assert.match(html, /3 reports from 1 farmer about 3 mornings; 1 could be graded, covering 1 distinct morning\./);
  assert.match(html, /Frost seen \(पाला दिखा\), a lot \(बहुत\)/);
  assert.match(html, /no prediction for this morning/);
});

test('the replay section shows where alerts went and says plainly that alert counts are not accuracy', () => {
  const replay = JSON.parse(readFileSync(new URL('../data/replay-b/results.json', import.meta.url), 'utf8'));
  const html = renderHtml(sampleBoard({ replay }));
  assert.match(html, /says nothing about accuracy/);
  assert.match(html, /weaker evidence/);
  assert.match(html, /seg-frost/);
  assert.match(html, /What this replay cannot tell you/);
});

test('a name in a message body is replaced by the label unless the participant agreed to be named', async () => {
  const deps = fakeDeps();
  deps.store.addFarmer({ ...FIELD, name: 'Ramesh', consentMedia: false });
  await assessStep(STATE, deps);
  await deps.store.logMessage('fA', 'NIGHT#2026-12-17', { kind: 'status', at: '2026-12-17T11:30:00Z', hi: 'Ramesh जी, आज रात पाला नहीं', en: 'Ramesh, no frost tonight', via: 'session' });
  const html = renderHtml(await buildScoreboard(deps));
  assert.doesNotMatch(html, /Ramesh/);
  assert.match(html, /Participant A जी/);
});

function sampleBoard(over = {}) {
  return {
    generatedAt: '2026-12-19T19:00:00Z', today: '2026-12-20', nightDate: '2026-12-19',
    rule: { version: 'v1', gaps: { v1: { clearCalm: 8 } }, gitSha: 'abcdef0' },
    pilot: { participants: 2 },
    tonight: [],
    live: { nights: [], scores: { v1: zero(), v0: zero(), baseline2m: zero() }, participantMornings: 0, answered: 0, distinctMornings: 0 },
    reports: null,
    predictions: [],
    replay: null,
    ...over,
  };
}

function zero() {
  return { hit: 0, miss: 0, false_alarm: 0, correct_all_clear: 0, unknown: 0, graded: 0 };
}
