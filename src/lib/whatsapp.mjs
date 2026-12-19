// Messenger adapter for Meta's WhatsApp Cloud API, plus webhook helpers.
// The core only calls sendText / sendButtons / sendTemplate / sendAudio, so an
// AWS End User Messaging Social adapter can replace this one without touching it.

import { createHmac, timingSafeEqual } from 'node:crypto';

export const GRAPH = 'https://graph.facebook.com';

export class WhatsAppError extends Error {
  constructor(message, { status, code, subcode, details } = {}) {
    super(message);
    this.name = 'WhatsAppError';
    this.status = status;
    this.code = code;
    this.subcode = subcode;
    this.details = details;
  }
  /** 131047: more than 24 h since the farmer last wrote, so only a template can go out. */
  get windowClosed() {
    return this.code === 131047;
  }
  /** 131030: the number isn't on the test number's allowed list. */
  get notAllowedRecipient() {
    return this.code === 131030;
  }
}

export class MetaWhatsApp {
  constructor({ phoneNumberId, accessToken, apiVersion = 'v23.0', fetchImpl = fetch }) {
    if (!phoneNumberId || !accessToken) throw new Error('MetaWhatsApp needs phoneNumberId and accessToken');
    this.base = `${GRAPH}/${apiVersion}/${phoneNumberId}`;
    this.token = accessToken;
    this.fetch = fetchImpl;
  }

  async #send(payload) {
    const res = await this.fetch(`${this.base}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...payload }),
      signal: AbortSignal.timeout(10000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw toError(res.status, json);
    return { id: json?.messages?.[0]?.id ?? null };
  }

  sendText(to, text) {
    return this.#send({ to, type: 'text', text: { body: text, preview_url: false } });
  }

  /** Up to three reply buttons. Button ids come back in the webhook as `interactive.button_reply.id`. */
  sendButtons(to, { body, buttons, footer }) {
    if (buttons.length < 1 || buttons.length > 3) throw new Error('1 to 3 buttons');
    const interactive = {
      type: 'button',
      body: { text: body },
      action: { buttons: buttons.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title } })) },
    };
    if (footer) interactive.footer = { text: footer };
    return this.#send({ to, type: 'interactive', interactive });
  }

  /** An approved template, for when the 24-hour window is closed. Quick-reply payloads come back as `button.payload`. */
  sendTemplate(to, { name, language = 'hi', bodyParams = [], buttonPayloads = [] }) {
    const components = [];
    if (bodyParams.length) {
      components.push({ type: 'body', parameters: bodyParams.map((text) => ({ type: 'text', text: String(text) })) });
    }
    buttonPayloads.forEach((payload, index) => {
      components.push({ type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload }] });
    });
    return this.#send({ to, type: 'template', template: { name, language: { code: language }, components } });
  }

  /** Upload audio bytes (Ogg Opus from Polly) and return the media id. */
  async uploadMedia(bytes, { mimeType = 'audio/ogg', filename = 'pala.ogg' } = {}) {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mimeType);
    form.append('file', new Blob([bytes], { type: mimeType }), filename);
    const res = await this.fetch(`${this.base}/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}` },
      body: form,
      signal: AbortSignal.timeout(15000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw toError(res.status, json);
    return json.id;
  }

  /** `voice: true` makes WhatsApp show it as a voice note (needs mono Ogg Opus). */
  sendAudio(to, mediaId, { voice = true } = {}) {
    return this.#send({ to, type: 'audio', audio: voice ? { id: mediaId, voice: true } : { id: mediaId } });
  }
}

function toError(status, json) {
  const e = json?.error ?? {};
  return new WhatsAppError(`WhatsApp API ${status}: ${e.message ?? 'unknown error'}`, {
    status,
    code: e.code,
    subcode: e.error_subcode,
    details: e.error_data?.details,
  });
}

/**
 * Check Meta's X-Hub-Signature-256 header: "sha256=" + hex HMAC-SHA256 of the
 * exact request body bytes, keyed with the app secret.
 */
export function verifySignature(rawBody, header, appSecret) {
  if (!header || !appSecret || !header.startsWith('sha256=')) return false;
  const given = Buffer.from(header.slice(7), 'hex');
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Normalise a webhook payload into the messages Pala cares about. Delivery statuses (sent, delivered,
 * read, failed) are counted, and failures keep Meta's error codes so they can be logged. The
 * recipient's phone number is never kept.
 */
export function parseWebhook(payload, { phoneNumberId } = {}) {
  const messages = [];
  const failures = [];
  let statuses = 0;
  for (const entry of payload?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const v = change?.value;
      if (change?.field !== 'messages' || !v) continue;
      if (phoneNumberId && v.metadata?.phone_number_id && v.metadata.phone_number_id !== phoneNumberId) continue;
      statuses += v.statuses?.length ?? 0;
      for (const s of v.statuses ?? []) {
        if (s.status !== 'failed') continue;
        failures.push({
          messageId: s.id,
          errors: (s.errors ?? []).map((e) => ({ code: e.code, title: e.title, details: e.error_data?.details ?? e.message ?? null })),
        });
      }
      const names = Object.fromEntries((v.contacts ?? []).map((c) => [c.wa_id, c.profile?.name]));
      for (const m of v.messages ?? []) {
        const base = { id: m.id, from: m.from, at: Number(m.timestamp) * 1000, type: m.type, profileName: names[m.from] ?? null };
        if (m.type === 'interactive' && m.interactive?.type === 'button_reply') {
          messages.push({ ...base, type: 'button', buttonId: m.interactive.button_reply.id, buttonTitle: m.interactive.button_reply.title });
        } else if (m.type === 'button') {
          messages.push({ ...base, type: 'button', buttonId: m.button?.payload, buttonTitle: m.button?.text });
        } else if (m.type === 'text') {
          messages.push({ ...base, text: m.text?.body ?? '' });
        } else if (m.type === 'location') {
          messages.push({ ...base, lat: m.location?.latitude, lon: m.location?.longitude });
        } else if (m.type === 'audio') {
          messages.push({ ...base, mediaId: m.audio?.id, mimeType: m.audio?.mime_type });
        } else {
          messages.push(base);
        }
      }
    }
  }
  return { messages, statuses, failures };
}
