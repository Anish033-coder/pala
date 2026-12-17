// What does an incoming WhatsApp message mean? Buttons carry their meaning in
// their id; typed replies are matched against a few Hindi and Hinglish words,
// and only in the context of the question that is waiting for an answer.
// Anything still unclear is handed to the optional Nova reader, then the
// buttons are sent again. Code decides; nothing is guessed.

const STOP = /^\s*(बंद|बन्द|band|stop)\s*[.!।]?\s*$/i;

// Order matters: "पता नहीं" contains "नहीं", and "नहीं दिखा" contains "दिखा".
const UNSURE = /(पता\s*नहीं|पता\s*नही|मालूम\s*नहीं|pata\s*nahi|don'?t\s*know|not\s*sure)/i;
const NO = /(नहीं|नही|nahi|nahin|\bno\b)/i;
// JS \b only knows ASCII word characters, so Devanagari words are matched without it.
const YES = /(हाँ|हां|(^|\s)हा(\s|$)|दिखा|दिखाई|haan|\bha\b|\bhan\b|\byes\b|पाला\s*था|पाला\s*पड़ा)/i;
const IRRIGATE = /(सिंचाई|करूँगा|करूंगा|करेंगे|हाँ|हां|haan|\byes\b)/i;

/**
 * @param {{type:string, buttonId?:string, text?:string, lat?:number, lon?:number, mediaId?:string}} msg
 * @param {{tapDate?:string|null, morningDate?:string|null}} waiting which question is open, if any
 */
export function intentOf(msg, waiting = {}) {
  if (msg.type === 'button' && msg.buttonId) return fromButton(msg.buttonId);
  if (msg.type === 'location' && Number.isFinite(msg.lat) && Number.isFinite(msg.lon)) {
    return { kind: 'location', lat: msg.lat, lon: msg.lon };
  }
  if (msg.type === 'audio') return { kind: 'voice', mediaId: msg.mediaId };
  if (msg.type !== 'text') return { kind: 'other' };

  const text = (msg.text ?? '').trim();
  if (STOP.test(text)) return { kind: 'stop' };

  if (waiting.morningDate) {
    const answer = UNSURE.test(text) ? 'unsure' : NO.test(text) ? 'no' : YES.test(text) ? 'yes' : null;
    if (answer) return { kind: 'morning', answer, date: waiting.morningDate, typed: true };
  }
  if (waiting.tapDate) {
    const choice = NO.test(text) ? 'cannot' : IRRIGATE.test(text) ? 'irrigate' : null;
    if (choice) return { kind: 'tap', choice, date: waiting.tapDate, typed: true };
  }
  return { kind: 'unclear', text };
}

function fromButton(id) {
  const [kind, value, date] = id.split(':');
  if (kind === 'join' && value === 'yes') return { kind: 'join' };
  if (kind === 'tap' && (value === 'irrigate' || value === 'cannot') && date) return { kind: 'tap', choice: value, date };
  if (kind === 'morning' && ['yes', 'no', 'unsure'].includes(value) && date) return { kind: 'morning', answer: value, date };
  if (kind === 'status' && value === 'ok') return { kind: 'status_ok', date };
  return { kind: 'other' };
}
