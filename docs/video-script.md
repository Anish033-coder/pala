# Video script, final (2:54; the limit is 3:00)

Judges see this video and the repo. Each beat answers one judging question: who it's for, why it matters, what it does, where AWS fits, and what the evidence really shows. Every number on screen comes from the scoreboard or `data/`.

| Time | On screen | Said (narrated by Anish in his own voice; his wording is close to this, not word for word) |
| --- | --- | --- |
| 0:00–0:10 | The family's mustard field, title | “This is my family's mustard field. A few frost nights each winter can decide how much of it survives.” |
| 0:10–0:31 | Card: 28 Dec 2025 at Fatehpur, forecast 5.7°, leaf estimate −2.3°, official low 2.1°, dew froze (all from `data/replay-b`) | “Weather apps forecast the air two metres up. Frost forms on the leaf. On the twenty-eighth of December, twenty twenty-five, the forecast said five point seven degrees; Pala's leaf estimate was minus two point three. Fatehpur's official low was two point one degrees, above freezing, and still, the dew froze on the fields.” |
| 0:31–0:43 | Card: leaf = 2 m forecast low − gap; the v1 gaps; the risk levels | “Pala estimates the leaf's temperature from tonight's forecast, cloud cover and wind, and warns farmers at five in the evening, while there is still time to irrigate.” |
| 0:43–0:52 | Sign-up on Telegram (the map with the field's location is cut) | “Farmers join on Telegram, and receive Hindi alerts and voice guidance, without installing a separate farming app.” |
| 0:52–1:29 | **REPLAY**, labelled: the Lambda call, the new execution, the phone and the Step Functions graph side by side (blue while waiting, green after the tap), the Hindi voice note with English subtitles | “This is a replay of the night of the fourteenth of December, twenty twenty-six, using archived forecast data. AWS Step Functions pauses for up to three hours, waiting for the farmer's response. One tap resumes the workflow, and Amazon Polly reads the IMD advice aloud, in Hindi.” |
| 1:29–1:45 | The live pilot: the real 23:42 message, the 8 AM question and the answer, beside the scoreboard rows | “The live pilot started late, on Saturday night, with me and one member of my family on Telegram. Pala said low risk. At eight, it asked whether there was frost. Neither of us saw any.” |
| 1:45–2:24 | The scoreboard's phone reports, then a summary card (v1 2 of 2 caught, v0 0 of 2, plain forecast 0 of 2); the replay section, then a summary card (plain forecast 0 of 3; v0 3 of 3, 0 false alarms; v1 3 of 3, 3 false alarms); the note that samples this small cannot establish accuracy | “I called a farmer near Fatehpur and asked about four mornings, without telling him the predictions. He saw frost on all four. Two had predictions written down in advance: Pala's newer rule caught both; the older rule and the plain forecast missed both. In last winter's replay, the plain forecast missed all three frost mornings. Both of Pala's rules caught them, and the newer one also raised three false alarms; the older one, none. These samples are too small to establish accuracy.” |
| 2:24–2:42 | The architecture diagram, highlighting each service, between console clips of Scheduler, Lambda and S3 | “Each AWS service has one job. Scheduler starts the night, Step Functions waits for the farmer, Lambda applies the rule, S3 keeps the raw forecast, DynamoDB keeps every answer, and Polly speaks Hindi.” |
| 2:42–2:54 | Flowering mustard, then the end card with the links and the voice credit | “Pala warns farmers in their own language, asks what actually happened, and holds every prediction accountable.” |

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
