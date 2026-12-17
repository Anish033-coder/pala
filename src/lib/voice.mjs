// The Hindi voice note: Amazon Polly (Kajal, neural, hi-IN) -> WhatsApp.
// WhatsApp shows audio as a voice note only for mono Ogg Opus sent with
// "voice": true. If Polly refuses ogg_opus, fall back to MP3 sent as an
// ordinary audio message, which still plays.

import { SynthesizeSpeechCommand } from '@aws-sdk/client-polly';

export async function synthesize(polly, text) {
  const base = { Engine: 'neural', VoiceId: 'Kajal', LanguageCode: 'hi-IN', Text: text, TextType: 'text' };
  try {
    const r = await polly.send(new SynthesizeSpeechCommand({ ...base, OutputFormat: 'ogg_opus', SampleRate: '48000' }));
    return { bytes: await r.AudioStream.transformToByteArray(), mimeType: 'audio/ogg', filename: 'pala.ogg', voice: true };
  } catch (err) {
    if (err.name !== 'ValidationException') throw err;
    const r = await polly.send(new SynthesizeSpeechCommand({ ...base, OutputFormat: 'mp3' }));
    return { bytes: await r.AudioStream.transformToByteArray(), mimeType: 'audio/mpeg', filename: 'pala.mp3', voice: false };
  }
}

/** Synthesize, upload to WhatsApp and send. Returns the WhatsApp message id. */
export async function sendVoiceNote({ polly, messenger, to, text }) {
  const audio = await synthesize(polly, text);
  const mediaId = await messenger.uploadMedia(audio.bytes, { mimeType: audio.mimeType, filename: audio.filename });
  const sent = await messenger.sendAudio(to, mediaId, { voice: audio.voice });
  return { ...sent, format: audio.mimeType };
}
