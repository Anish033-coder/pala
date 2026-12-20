# Video script, v2 (target 2:50, hard limit 3:00)

Judges see this video and the repo. Each beat answers one judging question: who it's for, why it matters, what it does, where AWS fits, and what the evidence really shows. Every number on screen comes from the scoreboard or `data/`.

| Time | On screen | Said | Answers |
| --- | --- | --- | --- |
| 0:00–0:12 | The family's mustard field at dawn; Anish on camera | “This is my family's mustard field near Fatehpur. A few frost nights each winter decide how much of it survives.” | Who it's for |
| 0:12–0:35 | A phone weather app; then the scoreboard's thermometer strip; then the replay row for 28 Dec 2025 | “Weather apps forecast the air two metres up. Frost forms on the leaf, and on a clear, calm night the leaf gets much colder. On 28 December last winter, Fatehpur's official low was 2.1 degrees, above freezing, and still the dew froze on the fields.” | Why it matters |
| 0:35–1:05 | **REPLAY** of the 15 Dec frost night, labelled on screen: the alert arriving on the phone, the tap, the Step Functions graph moving past “wait for the tap”, the Hindi voice note playing (English subtitles) | “This is a replay of the night of 14 December, when Fatehpur fell below zero: the same code, run on archived forecast data. The workflow waits, for hours if it has to, until the farmer taps. Then a Hindi voice note with IMD's advice.” | What it does |
| 1:05–1:25 | The real 23:42 message from Saturday night; the 8 AM question and your answer; the two live rows on the scoreboard | “Our live pilot started late, on Saturday night, with me and one member of my family on Telegram, because Meta put our new WhatsApp account under review. Pala said low risk. At eight it asked whether there was frost. Neither of us saw any.” | Does it run |
| 1:25–2:05 | The scoreboard's phone-report table (Farmer 1, four mornings); then the replay bars and the v1, v0 and 2 m rows | “We also called a farmer near Fatehpur, without telling him what Pala had said. He saw frost every morning this week, a lot on Friday, when the station read one and a half degrees. Two days ahead, our newer rule had warned for Thursday and Friday; the older rule and the two-metre forecast missed both. Over last winter, the two-metre forecast missed all three frost mornings we could check; both our rules caught them, and the newer one raised three false alarms. That is far too few mornings to call either rule accurate, and the page says so.” | What the evidence shows |
| 2:05–2:30 | Architecture diagram, then console clips: Scheduler, a Step Functions execution paused on the farmer, a night item in DynamoDB, the forecast file in S3, Polly | “Each AWS service has one job. Scheduler starts the night, Step Functions waits for the farmer, Lambda applies the rule, S3 keeps the forecast as proof of no hindsight, DynamoDB keeps every answer, Polly speaks Hindi.” | Where AWS fits |
| 2:30–2:50 | A farmer's own words from the phone calls, only with consent, Hindi with English subtitles; close on the scoreboard URL | “Pala: a frost alert that grades itself every morning.” | Impact |

## Rules

- Every number on screen comes from the scoreboard or `data/`. The live result is shown as it came out, frost or not.
- Real messages only, never mockups. Every replay is labelled REPLAY on screen and in the message itself. Say “a replay on archived forecast data”, never “what Pala would have sent that evening”: the archive is not the forecast that was available at 5 PM.
- English subtitles on every Hindi line.
- No farmer's name, face, voice or number without their separate consent; no phone numbers or chat ids anywhere.
- In the console, show night items and executions only: never farmer items, task tokens or Secrets Manager values. Crop anything that shows a token.
- Say “late pilot” and “me and one member of my family”; never “farmers used it all week”. Say “a farmer we called”, never “farmers confirmed”.
- Quiet room for the voice-over; one beat per take; cut tight.

## Shot list (film by 14:15 on 20 Dec, phone held sideways)

1. **Phone screen, live:** the 23:42 message and the 8 AM question with your answer.
2. **Phone and Mac together, replay:** start the replay of the 14 to 15 Dec night (`{"mode":"replay","replayDate":"2026-12-14","farmerIds":["f25d3a657"]}`); record the alert arriving, your tap, and the voice note. At the same time record the Mac: Step Functions, that execution's graph, moving past the wait.
3. **Mac screen:** the scoreboard from top to bottom, slowly, after today's deploy and evidence upload, so the phone-report table is there; the Scheduler schedule; the forecast file in S3.
4. **Field at dawn,** frost on the leaves if there is any; 10 to 20 seconds.
5. **You on camera,** one sentence, outdoors.
6. **A farmer's words,** only if they agree to be recorded; otherwise their quote as text on screen, only if they agreed to that.
7. **Before recording:** give the bot the Pala icon (`/setuserpic` in @BotFather, `docs/pala-icon-1024.png`).

Ready-made frames in `docs/video/`: `architecture.png` (the AWS beat), `replay-label.png` (a transparent label to lay over the replay clip) and `end-card.png` (the last frame).
