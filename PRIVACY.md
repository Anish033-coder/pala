# Pala privacy policy

*Last updated: 19 December 2026*

Pala is a free frost alert for mustard farmers, sent on WhatsApp or Telegram. It is a student project run by Anish Kumawat (Jaipur) as a pilot with a few farmers near Fatehpur, Sikar. This page says what Pala keeps about you, why, where, and how to delete it.

## संक्षेप में

- हम आपका WhatsApp नंबर (या Telegram चैट आईडी), आपके खेत की लोकेशन और हमारे सवालों के आपके जवाब रखते हैं, सिर्फ़ पाले की चेतावनी भेजने और यह जाँचने के लिए कि चेतावनी सही थी या नहीं।
- आपका नंबर और खेत की सही लोकेशन किसी सार्वजनिक पेज पर नहीं दिखते। स्कोरबोर्ड पर आप "Farmer A" जैसे नाम से दिखते हैं। आपका असली नाम, आवाज़ या वीडियो सिर्फ़ आपकी अलग अनुमति से।
- "बंद" लिखकर भेजिए: आपका सारा डेटा उसी समय मिट जाता है और हम आगे कुछ नहीं भेजते।
- हम आपका डेटा न बेचते हैं, न विज्ञापन के लिए इस्तेमाल करते हैं।

## What Pala keeps

| What | Why | Kept until |
|---|---|---|
| Your WhatsApp number or Telegram chat ID, and your display name there | To send you messages. The display name is never shown publicly. | You leave |
| Your first name and village, if you tell us | To greet you by name in messages; the village is shown on the scoreboard | You leave |
| The location pin you share for your field | To fetch the forecast for your field | You leave |
| When you agreed to receive messages | To show that you agreed | You leave |
| Each night: the forecast summary, what Pala sent you, the button you tapped, and your morning answer (frost or no frost) | To check whether each alert was right, which is the point of Pala | You leave, or 31 March 2027 at the latest |
| Message IDs | So the same message is never handled twice | 7 days |

When you type a reply instead of tapping a button, Pala keeps only the answer it matched, not your text. Voice notes, photos and stickers you send are not stored.

## Where it is kept and who else sees it

- **Amazon Web Services, Mumbai region:** Pala's data lives in DynamoDB and a private S3 bucket, both encrypted at rest. Server logs name farmers by an internal ID, never by phone number.
- **Meta (WhatsApp):** messages travel through Meta's WhatsApp Business Platform, under WhatsApp's [business terms](https://www.whatsapp.com/legal/business-terms) and [privacy policy](https://www.whatsapp.com/legal/privacy-policy).
- **Telegram:** if you use Pala on Telegram, messages travel through Telegram's Bot API, under [Telegram's privacy policy](https://telegram.org/privacy).
- **Weather services:** to get a forecast, Pala sends only a point rounded to about 1 km to [Open-Meteo](https://open-meteo.com/) and [MET Norway](https://api.met.no/). It never sends your name or number.
- **Amazon Polly** turns Pala's Hindi message into the voice note. The message may include your first name and village, if you gave them.

Pala does not sell data, show ads, or share data with anyone else.

## What is public

The scoreboard page shows each night's forecast, whether Pala sent an alert, and whether it was right, under a label like "Farmer A" and the village name. Your name, voice or video appear only if you separately agree. Your number and your field's exact location never appear.

## Your choices

- Send **बंद** (or "stop") to the Pala number at any time. Pala deletes everything it holds about you at once and sends nothing more.
- Farmers in the pilot can ask Anish directly. Anyone else can open an issue at [github.com/Anish033-coder/pala/issues](https://github.com/Anish033-coder/pala/issues).

Pala is for adult farmers. If what Pala keeps changes, this page and its date change first, and farmers in the pilot are asked again in the app they use.
