import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { MetaWhatsApp, WhatsAppError, verifySignature, parseWebhook } from '../src/lib/whatsapp.mjs';
import { intentOf } from '../src/lib/intent.mjs';
import { alertMessage, statusMessage, morningMessage, joinMessage, voiceScript, tempHi } from '../src/lib/messages.mjs';

const SECRET = 'test-app-secret';
const sign = (body) => `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`;

test('verifySignature accepts Meta’s HMAC and rejects anything else', () => {
  const body = Buffer.from(JSON.stringify({ hello: 'पाला' }));
  assert.equal(verifySignature(body, sign(body), SECRET), true);
  assert.equal(verifySignature(body, sign(Buffer.from('tampered')), SECRET), false);
  assert.equal(verifySignature(body, 'sha256=abcd', SECRET), false);
  assert.equal(verifySignature(body, undefined, SECRET), false);
  assert.equal(verifySignature(body, sign(body), ''), false);
});

const webhook = (message, phoneNumberId = 'PN1') => ({
  object: 'whatsapp_business_account',
  entry: [{ changes: [{ field: 'messages', value: {
    metadata: { phone_number_id: phoneNumberId },
    contacts: [{ wa_id: '919800000001', profile: { name: 'Ramesh' } }],
    messages: [{ from: '919800000001', id: 'wamid.1', timestamp: '1797500000', ...message }],
  } }] }],
});

test('parseWebhook normalises button replies, template quick replies, text, location and audio', () => {
  const button = parseWebhook(webhook({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'tap:irrigate:2026-12-17', title: 'सिंचाई करूँगा' } } }));
  assert.equal(button.messages[0].type, 'button');
  assert.equal(button.messages[0].buttonId, 'tap:irrigate:2026-12-17');
  assert.equal(button.messages[0].profileName, 'Ramesh');
  assert.equal(button.messages[0].at, 1797500000000);

  const quick = parseWebhook(webhook({ type: 'button', button: { payload: 'morning:yes:2026-12-17', text: 'हाँ, दिखा' } }));
  assert.equal(quick.messages[0].buttonId, 'morning:yes:2026-12-17');

  const text = parseWebhook(webhook({ type: 'text', text: { body: 'बंद' } }));
  assert.equal(text.messages[0].text, 'बंद');

  const loc = parseWebhook(webhook({ type: 'location', location: { latitude: 28.01, longitude: 74.97 } }));
  assert.deepEqual([loc.messages[0].lat, loc.messages[0].lon], [28.01, 74.97]);

  const audio = parseWebhook(webhook({ type: 'audio', audio: { id: 'MEDIA1', mime_type: 'audio/ogg; codecs=opus' } }));
  assert.equal(audio.messages[0].mediaId, 'MEDIA1');
});

test('parseWebhook ignores messages for another phone number', () => {
  const other = parseWebhook(webhook({ type: 'text', text: { body: 'hi' } }, 'OTHER'), { phoneNumberId: 'PN1' });
  assert.equal(other.messages.length, 0);
});

test('parseWebhook keeps Meta’s reason for an undelivered message, never the phone number', () => {
  const payload = {
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: 'PN1' },
      statuses: [
        { id: 'wamid.OK', status: 'delivered', recipient_id: '919800000001' },
        { id: 'wamid.BAD', status: 'failed', recipient_id: '919800000001',
          errors: [{ code: 131042, title: 'Business eligibility payment issue', error_data: { details: 'payment method' } }] },
      ],
    } }] }],
  };
  const r = parseWebhook(payload, { phoneNumberId: 'PN1' });
  assert.equal(r.statuses, 2);
  assert.deepEqual(r.failures, [
    { messageId: 'wamid.BAD', errors: [{ code: 131042, title: 'Business eligibility payment issue', details: 'payment method' }] },
  ]);
  assert.ok(!JSON.stringify(r.failures).includes('919800000001'));
});

test('intentOf reads buttons by id', () => {
  assert.deepEqual(intentOf({ type: 'button', buttonId: 'join:yes' }), { kind: 'join' });
  assert.deepEqual(intentOf({ type: 'button', buttonId: 'tap:cannot:2026-12-17' }), { kind: 'tap', choice: 'cannot', date: '2026-12-17' });
  assert.deepEqual(intentOf({ type: 'button', buttonId: 'morning:unsure:2026-12-17' }), { kind: 'morning', answer: 'unsure', date: '2026-12-17' });
  assert.equal(intentOf({ type: 'button', buttonId: 'nonsense' }).kind, 'other');
});

test('intentOf matches typed Hindi only against the open question', () => {
  const morning = { morningDate: '2026-12-17' };
  assert.equal(intentOf({ type: 'text', text: 'हाँ पाला था' }, morning).answer, 'yes');
  assert.equal(intentOf({ type: 'text', text: 'नहीं दिखा' }, morning).answer, 'no');
  assert.equal(intentOf({ type: 'text', text: 'पता नहीं' }, morning).answer, 'unsure');
  assert.equal(intentOf({ type: 'text', text: 'हा' }, morning).answer, 'yes');
  assert.equal(intentOf({ type: 'text', text: 'haan' }, morning).answer, 'yes');
  const tap = { tapDate: '2026-12-17' };
  assert.equal(intentOf({ type: 'text', text: 'सिंचाई करूंगा' }, tap).choice, 'irrigate');
  assert.equal(intentOf({ type: 'text', text: 'नहीं कर पाऊंगा' }, tap).choice, 'cannot');
  assert.equal(intentOf({ type: 'text', text: 'हाँ' }).kind, 'unclear');
  assert.equal(intentOf({ type: 'text', text: 'बंद' }, morning).kind, 'stop');
  assert.equal(intentOf({ type: 'text', text: ' STOP ' }).kind, 'stop');
});

test('every message fits WhatsApp’s limits: body ≤ 1024, ≤ 3 buttons, titles ≤ 20, footer ≤ 60', () => {
  const all = [
    alertMessage({ name: 'Ramesh', village: 'फतेहपुर', level: 'HIGH', leaf: -1.2, date: '2026-12-17', mode: 'replay' }),
    alertMessage({ level: 'MEDIUM', leaf: 0.5, date: '2026-12-17' }),
    statusMessage({ name: 'Ramesh', village: 'फतेहपुर', leaf: 4.4, date: '2026-12-17', mode: 'test' }),
    morningMessage({ date: '2026-12-17' }),
    joinMessage(),
  ];
  for (const m of all) {
    assert.ok([...m.body].length <= 1024, m.kind);
    assert.ok(m.buttons.length >= 1 && m.buttons.length <= 3, m.kind);
    for (const b of m.buttons) assert.ok([...b.title].length <= 20, b.title);
    if (m.footer) assert.ok([...m.footer].length <= 60, m.footer);
    assert.ok(m.en.length > 0);
  }
});

test('alerts carry the level, the leaf temperature and IMD’s advice; replays are labelled', () => {
  const a = alertMessage({ name: 'Ramesh', village: 'फतेहपुर', level: 'HIGH', leaf: -1.2, date: '2026-12-17', mode: 'replay' });
  assert.match(a.body, /^🔁 REPLAY/);
  assert.match(a.body, /पाले का खतरा ज़्यादा है/);
  assert.match(a.body, /माइनस 1°C/);
  assert.match(a.body, /हल्की सिंचाई/);
  assert.equal(a.buttons[0].id, 'tap:irrigate:2026-12-17');
  assert.equal(tempHi(0.4), '0°C');
  assert.match(voiceScript({ level: 'MEDIUM', leaf: 0.5, mode: 'live' }), /किसान कॉल सेंटर/);
});

function fakeGraph(status = 200, json = { messages: [{ id: 'wamid.OUT' }] }) {
  const calls = [];
  return {
    calls,
    impl: async (url, init) => {
      calls.push({ url, init });
      return { ok: status === 200, status, json: async () => json };
    },
  };
}

test('MetaWhatsApp sends interactive buttons in the Cloud API shape', async () => {
  const g = fakeGraph();
  const wa = new MetaWhatsApp({ phoneNumberId: 'PN1', accessToken: 'T', fetchImpl: g.impl });
  const m = morningMessage({ date: '2026-12-17' });
  const r = await wa.sendButtons('919800000001', m);
  assert.equal(r.id, 'wamid.OUT');
  assert.equal(g.calls[0].url, 'https://graph.facebook.com/v23.0/PN1/messages');
  assert.equal(g.calls[0].init.headers.Authorization, 'Bearer T');
  const body = JSON.parse(g.calls[0].init.body);
  assert.equal(body.messaging_product, 'whatsapp');
  assert.equal(body.interactive.type, 'button');
  assert.equal(body.interactive.action.buttons.length, 3);
  assert.equal(body.interactive.action.buttons[0].reply.id, 'morning:yes:2026-12-17');
});

test('MetaWhatsApp sends a voice note by media id and a template with quick-reply payloads', async () => {
  const g = fakeGraph();
  const wa = new MetaWhatsApp({ phoneNumberId: 'PN1', accessToken: 'T', fetchImpl: g.impl });
  await wa.sendAudio('919800000001', 'MEDIA9');
  assert.deepEqual(JSON.parse(g.calls[0].init.body).audio, { id: 'MEDIA9', voice: true });
  await wa.sendTemplate('919800000001', { name: 'pala_morning', bodyParams: [], buttonPayloads: ['morning:yes:2026-12-17'] });
  const t = JSON.parse(g.calls[1].init.body).template;
  assert.equal(t.language.code, 'hi');
  assert.equal(t.components[0].parameters[0].payload, 'morning:yes:2026-12-17');
});

test('MetaWhatsApp turns Graph errors into WhatsAppError with the code', async () => {
  const g = fakeGraph(400, { error: { message: 'Re-engagement message', code: 131047 } });
  const wa = new MetaWhatsApp({ phoneNumberId: 'PN1', accessToken: 'T', fetchImpl: g.impl });
  await assert.rejects(wa.sendText('919800000001', 'hi'), (e) => e instanceof WhatsAppError && e.windowClosed && e.code === 131047);
});
