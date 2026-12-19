// Telegram channel for Pala: the same flow as WhatsApp (reply buttons, the Hindi
// voice note, sharing a location) on the same AWS backend. A farmer reached on
// Telegram has the address "tg:<chat id>" where a WhatsApp farmer has a phone
// number, so the handlers stay channel-agnostic: RoutingMessenger sends each
// message through the right channel.
//
// Telegram has no 24-hour window and no templates: a bot can write to anyone who
// has pressed Start, at any time, until they block it.

import { timingSafeEqual } from 'node:crypto';

export const TELEGRAM = 'https://api.telegram.org';
export const TG = 'tg:';

export const isTelegram = (address) => typeof address === 'string' && address.startsWith(TG);
const chatOf = (address) => address.slice(TG.length);

export class TelegramError extends Error {
  constructor(message, { status, code, description } = {}) {
    super(message);
    this.name = 'TelegramError';
    this.status = status;
    this.code = code;
    this.description = description;
  }
  /** The farmer blocked the bot, or the chat is gone: nothing more can reach them. */
  get undeliverable() {
    return this.status === 403 || (this.status === 400 && /chat not found/i.test(this.description ?? ''));
  }
}

export class TelegramBot {
  constructor({ token, fetchImpl = fetch }) {
    if (!token) throw new Error('TelegramBot needs a token');
    this.base = `${TELEGRAM}/bot${token}`;
    this.fetch = fetchImpl;
  }

  /** One Bot API call. The token is in the URL, so errors never include the URL. */
  async call(method, body) {
    const form = body instanceof FormData;
    const res = await this.fetch(`${this.base}/${method}`, {
      method: 'POST',
      headers: form ? undefined : { 'Content-Type': 'application/json' },
      body: form ? body : JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(15000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.ok === false) {
      throw new TelegramError(`Telegram ${method} ${res.status}: ${json.description ?? 'unknown error'}`, {
        status: res.status,
        code: json.error_code,
        description: json.description,
      });
    }
    return json.result;
  }

  async sendText(to, text) {
    const r = await this.call('sendMessage', { chat_id: chatOf(to), text });
    return { id: messageId(r) };
  }

  /** The same buttons as on WhatsApp, as an inline keyboard: one button per row, the id as callback data. */
  async sendButtons(to, { body, buttons, footer }) {
    if (buttons.length < 1 || buttons.length > 3) throw new Error('1 to 3 buttons');
    const r = await this.call('sendMessage', {
      chat_id: chatOf(to),
      text: footer ? `${body}\n\n${footer}` : body,
      reply_markup: { inline_keyboard: buttons.map((b) => [{ text: b.title, callback_data: b.id }]) },
    });
    return { id: messageId(r) };
  }

  async sendTemplate() {
    throw new Error('Telegram has no templates: a bot can message anyone who pressed Start, at any time');
  }

  /** Ogg Opus goes as a voice note; anything else (the MP3 fallback) as an audio file. */
  async sendVoice(to, { bytes, mimeType = 'audio/ogg', filename = 'pala.ogg', voice = true }) {
    const asVoice = voice !== false && mimeType === 'audio/ogg';
    const form = new FormData();
    form.append('chat_id', chatOf(to));
    form.append(asVoice ? 'voice' : 'audio', new Blob([bytes], { type: mimeType }), filename);
    const r = await this.call(asVoice ? 'sendVoice' : 'sendAudio', form);
    return { id: messageId(r) };
  }

  /** Stops the button's spinner in the farmer's app. */
  answerCallback(callbackQueryId) {
    return this.call('answerCallbackQuery', { callback_query_id: callbackQueryId });
  }
}

const messageId = (r) => (r?.message_id != null ? `tg:${r.chat?.id ?? ''}:${r.message_id}` : null);

/**
 * Sends each message through the farmer's own channel: Telegram for "tg:" addresses,
 * WhatsApp for phone numbers. Audio is uploaded when it is sent, because the two
 * channels take it differently, so uploadMedia only keeps the bytes.
 */
export class RoutingMessenger {
  constructor({ whatsapp, telegram = null }) {
    this.whatsapp = whatsapp;
    this.telegram = telegram;
  }

  #to(address) {
    if (!isTelegram(address)) return this.whatsapp;
    if (!this.telegram) throw new Error('Telegram is not set up: add telegramToken to the secret');
    return this.telegram;
  }

  async sendText(to, text) {
    return this.#to(to).sendText(to, text);
  }

  async sendButtons(to, msg) {
    return this.#to(to).sendButtons(to, msg);
  }

  async sendTemplate(to, t) {
    return this.#to(to).sendTemplate(to, t);
  }

  async uploadMedia(bytes, { mimeType = 'audio/ogg', filename = 'pala.ogg' } = {}) {
    return { bytes, mimeType, filename };
  }

  async sendAudio(to, media, opts = {}) {
    if (isTelegram(to)) return this.#to(to).sendVoice(to, { ...media, voice: opts.voice });
    const id = typeof media === 'string' ? media : await this.whatsapp.uploadMedia(media.bytes, media);
    return this.whatsapp.sendAudio(to, id, opts);
  }

  async answerCallback(callbackQueryId) {
    if (this.telegram && callbackQueryId) await this.telegram.answerCallback(callbackQueryId);
  }
}

/** Compare the X-Telegram-Bot-Api-Secret-Token header with the secret set in setWebhook. */
export function verifyTelegramSecret(header, secret) {
  if (!header || !secret) return false;
  const a = Buffer.from(String(header));
  const b = Buffer.from(String(secret));
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Normalise a Telegram update into the same message shape that parseWebhook gives for
 * WhatsApp. Only private chats count; edits, group messages and membership changes are
 * ignored (null). A button press has no time of its own, so `at` is left to the handler.
 */
export function parseTelegramUpdate(update) {
  if (!update || update.update_id == null) return null;
  const id = `${TG}${update.update_id}`;

  const q = update.callback_query;
  if (q) {
    const chat = q.message?.chat;
    if (chat && chat.type !== 'private') return null;
    const chatId = chat?.id ?? q.from?.id;
    if (chatId == null) return null;
    const title = (q.message?.reply_markup?.inline_keyboard ?? []).flat().find((b) => b.callback_data === q.data)?.text ?? null;
    return {
      id,
      from: `${TG}${chatId}`,
      at: null,
      type: 'button',
      buttonId: q.data,
      buttonTitle: title,
      callbackQueryId: q.id,
      // When the message whose button was pressed was sent: lets Pala tell an old button from the newest one.
      replyToAt: q.message?.date ? q.message.date * 1000 : null,
      profileName: q.from?.first_name ?? null,
    };
  }

  const m = update.message;
  if (!m?.chat || m.chat.type !== 'private') return null;
  const base = { id, from: `${TG}${m.chat.id}`, at: m.date ? m.date * 1000 : null, profileName: m.from?.first_name ?? null };
  if (m.location) return { ...base, type: 'location', lat: m.location.latitude, lon: m.location.longitude };
  if (typeof m.text === 'string') return { ...base, type: 'text', text: m.text };
  if (m.voice || m.audio) {
    const a = m.voice ?? m.audio;
    return { ...base, type: 'audio', mediaId: a.file_id, mimeType: a.mime_type ?? null };
  }
  return { ...base, type: 'other' };
}
