import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TelegramBot,
  TelegramError,
  RoutingMessenger,
  parseTelegramUpdate,
  verifyTelegramSecret,
  isTelegram,
} from '../src/lib/telegram.mjs';
import { inbound } from '../src/handlers/inbound.mjs';
import { sendWithFallback } from '../src/handlers/night.mjs';
import { fakeDeps, FakeMessenger } from './fakes.mjs';
import { joinMessage } from '../src/lib/messages.mjs';

const chat = { id: 555, type: 'private' };
const from = { id: 555, first_name: 'Anish' };

test('parseTelegramUpdate gives the same message shape as WhatsApp, with a tg: address', () => {
  const text = parseTelegramUpdate({ update_id: 1, message: { message_id: 9, date: 1797700000, chat, from, text: 'नमस्ते' } });
  assert.deepEqual(text, { id: 'tg:1', from: 'tg:555', at: 1797700000000, profileName: 'Anish', type: 'text', text: 'नमस्ते' });

  const loc = parseTelegramUpdate({ update_id: 2, message: { date: 1, chat, from, location: { latitude: 28.01, longitude: 74.97 } } });
  assert.equal(loc.type, 'location');
  assert.equal(loc.lat, 28.01);
  assert.equal(loc.lon, 74.97);

  const press = parseTelegramUpdate({
    update_id: 3,
    callback_query: {
      id: 'cbq1',
      from,
      data: 'join:yes',
      message: { chat, reply_markup: { inline_keyboard: [[{ text: 'हाँ, जुड़ना है', callback_data: 'join:yes' }]] } },
    },
  });
  assert.deepEqual(press, {
    id: 'tg:3', from: 'tg:555', at: null, type: 'button', buttonId: 'join:yes', buttonTitle: 'हाँ, जुड़ना है', callbackQueryId: 'cbq1', profileName: 'Anish',
  });

  const voice = parseTelegramUpdate({ update_id: 4, message: { date: 1, chat, from, voice: { file_id: 'F1', mime_type: 'audio/ogg' } } });
  assert.equal(voice.type, 'audio');
  assert.equal(parseTelegramUpdate({ update_id: 5, message: { date: 1, chat, from, sticker: {} } }).type, 'other');
});

test('parseTelegramUpdate ignores groups, edits and malformed updates', () => {
  assert.equal(parseTelegramUpdate({ update_id: 6, message: { date: 1, chat: { id: -9, type: 'group' }, from, text: 'hi' } }), null);
  assert.equal(parseTelegramUpdate({ update_id: 7, edited_message: { chat, text: 'hi' } }), null);
  assert.equal(parseTelegramUpdate({ message: { chat, text: 'hi' } }), null);
  assert.equal(parseTelegramUpdate(null), null);
});

test('verifyTelegramSecret compares the header with the webhook secret', () => {
  assert.equal(verifyTelegramSecret('abc_123', 'abc_123'), true);
  assert.equal(verifyTelegramSecret('abc_124', 'abc_123'), false);
  assert.equal(verifyTelegramSecret('abc', 'abc_123'), false);
  assert.equal(verifyTelegramSecret(undefined, 'abc_123'), false);
  assert.equal(verifyTelegramSecret('abc_123', undefined), false);
});

function fakeTelegramFetch(reply = () => ({ ok: true, result: { message_id: 7, chat: { id: 555 } } }), status = 200) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ method: String(url).split('/').pop(), url: String(url), init });
    const body = reply(calls.at(-1));
    return { ok: status < 400, status, json: async () => body };
  };
  return { calls, fetchImpl };
}

test('TelegramBot sends the WhatsApp buttons as an inline keyboard', async () => {
  const { calls, fetchImpl } = fakeTelegramFetch();
  const bot = new TelegramBot({ token: '123:SECRET', fetchImpl });
  const r = await bot.sendButtons('tg:555', joinMessage());
  assert.equal(r.id, 'tg:555:7');
  assert.equal(calls[0].method, 'sendMessage');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.chat_id, '555');
  const keys = body.reply_markup.inline_keyboard.flat();
  assert.deepEqual(keys.map((k) => k.callback_data), joinMessage().buttons.map((b) => b.id));
  assert.ok(keys.every((k) => k.text.length > 0));
  await assert.rejects(() => bot.sendTemplate('tg:555', {}), /no templates/);
});

test('TelegramBot sends Ogg Opus as a voice note and MP3 as audio', async () => {
  const { calls, fetchImpl } = fakeTelegramFetch();
  const bot = new TelegramBot({ token: '123:SECRET', fetchImpl });
  await bot.sendVoice('tg:555', { bytes: new Uint8Array([1, 2]), mimeType: 'audio/ogg', filename: 'pala.ogg' });
  await bot.sendVoice('tg:555', { bytes: new Uint8Array([1, 2]), mimeType: 'audio/mpeg', filename: 'pala.mp3', voice: false });
  assert.deepEqual(calls.map((c) => c.method), ['sendVoice', 'sendAudio']);
  assert.ok(calls[0].init.body instanceof FormData);
  assert.equal(calls[0].init.body.get('chat_id'), '555');
  assert.ok(calls[0].init.body.get('voice'));
  assert.ok(calls[1].init.body.get('audio'));
});

test('TelegramBot errors say what failed, mark a blocked bot undeliverable and never show the token', async () => {
  const { fetchImpl } = fakeTelegramFetch(() => ({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }), 403);
  const bot = new TelegramBot({ token: '123:SECRET', fetchImpl });
  const err = await bot.sendText('tg:555', 'hi').catch((e) => e);
  assert.ok(err instanceof TelegramError);
  assert.equal(err.undeliverable, true);
  assert.ok(!err.message.includes('SECRET'));
});

test('RoutingMessenger sends tg: addresses to Telegram and phone numbers to WhatsApp', async () => {
  const whatsapp = new FakeMessenger();
  const tgSent = [];
  const telegram = {
    sendText: async (to, text) => (tgSent.push({ to, text }), { id: 't1' }),
    sendButtons: async (to, msg) => (tgSent.push({ to, buttons: msg.buttons.length }), { id: 't2' }),
    sendVoice: async (to, media) => (tgSent.push({ to, voice: media.mimeType }), { id: 't3' }),
    answerCallback: async (id) => tgSent.push({ answered: id }),
  };
  const m = new RoutingMessenger({ whatsapp, telegram });
  await m.sendText('tg:555', 'नमस्ते');
  await m.sendText('919800000001', 'नमस्ते');
  await m.sendButtons('tg:555', joinMessage());
  const media = await m.uploadMedia(new Uint8Array([1]), { mimeType: 'audio/ogg', filename: 'pala.ogg' });
  await m.sendAudio('tg:555', media, { voice: true });
  await m.sendAudio('919800000001', media, { voice: true });
  await m.answerCallback('cbq1');
  assert.deepEqual(tgSent, [
    { to: 'tg:555', text: 'नमस्ते' },
    { to: 'tg:555', buttons: joinMessage().buttons.length },
    { to: 'tg:555', voice: 'audio/ogg' },
    { answered: 'cbq1' },
  ]);
  assert.deepEqual(whatsapp.sent.map((s) => [s.to, s.type]), [['919800000001', 'text'], ['919800000001', 'audio']]);
  assert.equal(isTelegram('tg:1'), true);
  assert.equal(isTelegram('9198'), false);
  await assert.rejects(() => new RoutingMessenger({ whatsapp }).sendText('tg:555', 'x'), /Telegram is not set up/);
});

function tg(deps, update, { secret = 'tg_secret', method = 'POST' } = {}) {
  return inbound(
    { rawPath: '/telegram', requestContext: { http: { method } }, headers: { 'X-Telegram-Bot-Api-Secret-Token': secret }, body: JSON.stringify(update) },
    deps,
  );
}

function telegramDeps() {
  const deps = fakeDeps();
  deps.secret = { ...deps.secret, telegramToken: '123:SECRET', telegramWebhookSecret: 'tg_secret' };
  deps.answered = [];
  deps.messenger.answerCallback = async (id) => deps.answered.push(id);
  return deps;
}

test('Telegram webhook: Start, consent and location make an active farmer, the same as on WhatsApp', async () => {
  const deps = telegramDeps();
  const start = await tg(deps, { update_id: 10, message: { message_id: 1, date: 1797700000, chat, from, text: '/start' } });
  assert.equal(start.statusCode, 200);
  const farmer = await deps.store.getFarmerByPhone('tg:555');
  assert.equal(farmer.status, 'pending');
  assert.equal(deps.messenger.sent.at(-1).to, 'tg:555');
  assert.equal(deps.messenger.sent.at(-1).type, 'buttons');

  await tg(deps, { update_id: 11, callback_query: { id: 'cbq1', from, data: 'join:yes', message: { chat } } });
  assert.deepEqual(deps.answered, ['cbq1']);
  assert.ok((await deps.store.getFarmerByPhone('tg:555')).consentMessagesAt);

  await tg(deps, { update_id: 12, message: { message_id: 2, date: 1797700100, chat, from, location: { latitude: 28.01, longitude: 74.97 } } });
  const active = await deps.store.getFarmerByPhone('tg:555');
  assert.equal(active.status, 'active');
  assert.equal(active.lat, 28.01);

  // Telegram retries until it gets a 2xx: the same update twice is handled once.
  const before = deps.messenger.sent.length;
  await tg(deps, { update_id: 12, message: { message_id: 2, date: 1797700100, chat, from, location: { latitude: 28.01, longitude: 74.97 } } });
  assert.equal(deps.messenger.sent.length, before);
});

test('Telegram webhook refuses a wrong secret token and anything but POST', async () => {
  const deps = telegramDeps();
  const update = { update_id: 20, message: { date: 1, chat, from, text: 'hi' } };
  assert.equal((await tg(deps, update, { secret: 'wrong' })).statusCode, 401);
  assert.equal((await tg(deps, update, { method: 'GET' })).statusCode, 405);
  assert.equal(await deps.store.getFarmerByPhone('tg:555'), null);
  const noSecret = fakeDeps();
  assert.equal((await tg(noSecret, update)).statusCode, 401);
});

test('a blocked Telegram bot is recorded as undelivered, not retried for ever', async () => {
  const blocked = new TelegramError('Telegram sendMessage 403: Forbidden', { status: 403, description: 'Forbidden: bot was blocked by the user' });
  const deps = fakeDeps({ messenger: new FakeMessenger({ failWith: blocked }) });
  const sent = await sendWithFallback(deps, { id: 'f1', phone: 'tg:555' }, joinMessage(), null);
  assert.equal(sent.via, 'undelivered');
  assert.equal(sent.code, 'telegram 403');
});
