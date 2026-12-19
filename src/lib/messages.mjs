// Every message Pala sends, in Hindi, with a faithful English translation for
// the scoreboard and the video subtitles. Written by hand: never
// machine-translated (Amazon Translate turned "frost" into "फ्रॉस्ट", not "पाला").
//
// Limits (WhatsApp interactive messages): body <= 1024 chars, at most 3 reply
// buttons, button title <= 20 chars, footer <= 60 chars. test/messages.test.mjs checks them.

export const KISAN_CALL_CENTRE = '1800-180-1551';
export const PILOT_DATES_HI = '17–20 दिसंबर';

const FOOTER_HI = 'पाला अलर्ट · बंद करने के लिए ‘बंद’ लिखें';

export const BUTTONS = Object.freeze({
  join: [{ id: 'join:yes', title: 'हाँ, जुड़ना है', en: 'Yes, join' }],
  tap: (date) => [
    { id: `tap:irrigate:${date}`, title: 'सिंचाई करूँगा', en: "I'll irrigate" },
    { id: `tap:cannot:${date}`, title: 'नहीं कर पाऊँगा', en: "I can't" },
  ],
  status: (date) => [{ id: `status:ok:${date}`, title: 'ठीक है', en: 'OK' }],
  morning: (date) => [
    { id: `morning:yes:${date}`, title: 'हाँ, दिखा', en: 'Yes, I saw it' },
    { id: `morning:no:${date}`, title: 'नहीं दिखा', en: "Didn't see it" },
    { id: `morning:unsure:${date}`, title: 'पता नहीं', en: "Don't know" },
  ],
});

const LEVEL_HI = { HIGH: 'ज़्यादा', MEDIUM: 'मध्यम', LOW: 'कम' };
const LEVEL_EN = { HIGH: 'high', MEDIUM: 'moderate', LOW: 'low' };

/** "लगभग 1°C" or "लगभग माइनस 2°C": farmers hear "माइनस" in the news, a bare minus sign is easy to miss. */
export function tempHi(c) {
  const n = Math.round(c);
  return n < 0 ? `माइनस ${-n}°C` : `${n}°C`;
}
function tempEn(c) {
  return `${Math.round(c)}°C`;
}

function greetHi(name) {
  return name ? `${name} जी, ` : '';
}
function greetEn(name) {
  return name ? `${name}, ` : '';
}
function placeHi(village) {
  return village ? village : 'आपके खेत';
}
function placeEn(village) {
  return village ? village : 'your field';
}

/** A visible label on test and replay messages, so nobody mistakes them for a live alert. */
export function modePrefix(mode, nightDate) {
  if (mode === 'replay') return { hi: `🔁 REPLAY (रिप्ले) · ${nightDate} की रात\n\n`, en: `REPLAY · night of ${nightDate}\n\n` };
  if (mode === 'test') return { hi: '🧪 टेस्ट संदेश\n\n', en: 'TEST MESSAGE\n\n' };
  return { hi: '', en: '' };
}

export function alertMessage({ name, village, level, leaf, date, mode = 'live' }) {
  const p = modePrefix(mode, date);
  return {
    kind: 'alert',
    body:
      `${p.hi}${greetHi(name)}आज रात ${placeHi(village)} में पाले का खतरा ${LEVEL_HI[level]} है। ` +
      `पत्तों पर तापमान लगभग ${tempHi(leaf)} तक जा सकता है। ` +
      `मौसम विभाग की सलाह: शाम को हल्की सिंचाई करें।`,
    en:
      `${p.en}${greetEn(name)}frost risk in ${placeEn(village)} tonight is ${LEVEL_EN[level]}. ` +
      `Leaves may drop to about ${tempEn(leaf)}. IMD's advice: give a light irrigation this evening.`,
    buttons: BUTTONS.tap(date),
    footer: FOOTER_HI,
  };
}

export function statusMessage({ name, village, leaf, date, mode = 'live' }) {
  const p = modePrefix(mode, date);
  return {
    kind: 'status',
    body:
      `${p.hi}${greetHi(name)}आज रात ${placeHi(village)} में पाले का खतरा कम है। ` +
      `पत्तों पर लगभग ${tempHi(leaf)} का अनुमान है, कुछ करने की ज़रूरत नहीं। कल सुबह 8 बजे पूछेंगे।`,
    en:
      `${p.en}${greetEn(name)}frost risk in ${placeEn(village)} tonight is low. ` +
      `Leaves about ${tempEn(leaf)}; nothing to do. We'll ask tomorrow at 8 AM.`,
    buttons: BUTTONS.status(date),
    footer: FOOTER_HI,
  };
}

export function morningMessage({ date, mode = 'live' }) {
  const p = modePrefix(mode, date);
  return {
    kind: 'morning',
    body: `${p.hi}आज सुबह खेत में पाला दिखा?`,
    en: `${p.en}Did you see frost in the field this morning?`,
    buttons: BUTTONS.morning(date),
    footer: 'पत्तों पर सफ़ेद बर्फ़ जैसी परत = पाला',
  };
}

export function joinMessage() {
  return {
    kind: 'join',
    body:
      `नमस्ते! यह पाला अलर्ट है: ${PILOT_DATES_HI}, पाले का खतरा होने पर शाम 5 बजे संदेश, ` +
      `और हर सुबह 8 बजे एक सवाल। आपका नंबर किसी को नहीं दिया जाएगा। बंद करने के लिए ‘बंद’ लिखें।`,
    en:
      'Hello! This is Pala, a frost alert: a message at 5 PM when there is frost risk, and one question ' +
      'every morning at 8. Your number is shared with no one. Type ‘बंद’ to stop.',
    buttons: BUTTONS.join,
  };
}

export const TEXTS = Object.freeze({
  askLocation: {
    hi: 'धन्यवाद! अब अपने खेत की लोकेशन भेजें: 📎 → लोकेशन → ‘अपनी मौजूदा लोकेशन भेजें’। खेत पर खड़े होकर भेजेंगे तो सबसे सही रहेगा।',
    en: "Thank you! Now send your field's location: 📎 → Location → Send your current location. Best sent while standing in the field.",
  },
  joined: {
    hi: 'जुड़ गए! पाले का खतरा होने पर शाम 5 बजे संदेश आएगा, और हर सुबह 8 बजे एक सवाल।',
    en: "You're in! A message at 5 PM if there is frost risk, and a question every morning at 8.",
  },
  stopped: {
    hi: 'आपका नंबर और सारी जानकारी हटा दी गई है। फिर से जुड़ना हो तो कोई भी संदेश भेजें।',
    en: 'Your number and all your data have been deleted. Send any message to join again.',
  },
  tapThanks: {
    hi: `धन्यवाद! एक छोटा आवाज़ संदेश भेज रहे हैं। फसल से जुड़े सवालों के लिए किसान कॉल सेंटर: ${KISAN_CALL_CENTRE} (मुफ़्त)।`,
    en: `Thank you! Sending a short voice note. For crop questions, Kisan Call Centre: ${KISAN_CALL_CENTRE} (free).`,
  },
  morningThanks: {
    hi: 'धन्यवाद! आपका जवाब दर्ज हो गया।',
    en: 'Thank you! Your answer is recorded.',
  },
  oldMessage: {
    hi: 'यह पुराने संदेश का बटन है। कृपया पाला के सबसे नए संदेश का जवाब दें।',
    en: "That button is on an older message. Please answer Pala's newest message.",
  },
  unclear: {
    hi: 'माफ़ कीजिए, समझ नहीं पाए। कृपया नीचे दिया बटन दबाएँ।',
    en: "Sorry, we didn't understand. Please tap a button below.",
  },
  needLocation: {
    hi: 'पहले खेत की लोकेशन भेजें: 📎 → लोकेशन।',
    en: "Please send the field's location first: 📎 → Location.",
  },
  hello: {
    hi: 'नमस्ते! पाला अलर्ट चालू है। शाम 5 बजे और सुबह 8 बजे संदेश आएगा। बंद करने के लिए ‘बंद’ लिखें।',
    en: 'Hello! Pala is on. Messages come at 5 PM and 8 AM. Type ‘बंद’ to stop.',
  },
});

/** The script Polly reads after a tap: the alert, IMD's advice and the Kisan Call Centre, about 20 seconds. */
export function voiceScript({ name, village, level, leaf, mode = 'live', date }) {
  const lead = mode === 'replay' ? `यह ${date} की रात का रिप्ले है, असली अलर्ट नहीं। ` : mode === 'test' ? 'यह टेस्ट संदेश है। ' : '';
  const n = Math.round(leaf);
  const t = n < 0 ? `माइनस ${-n} डिग्री` : `${n} डिग्री`;
  return (
    `${lead}${name ? `${name} जी, ` : ''}नमस्ते। यह पाला अलर्ट है। ` +
    `आज रात ${placeHi(village)} में पाले का खतरा ${LEVEL_HI[level] ?? 'कम'} है। ` +
    `पत्तों पर तापमान लगभग ${t} तक जा सकता है। ` +
    'मौसम विभाग की सलाह है कि आज शाम खेत में हल्की सिंचाई करें। ' +
    'फसल से जुड़े सवालों के लिए किसान कॉल सेंटर पर मुफ़्त फ़ोन करें: एक आठ शून्य शून्य, एक आठ शून्य, एक पाँच पाँच एक। ' +
    'कल सुबह आठ बजे हम पूछेंगे कि पाला दिखा या नहीं।'
  );
}
