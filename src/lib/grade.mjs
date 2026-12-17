// Grading a night against the farmer's morning answer.
// "yes" = frost was seen, "no" = not seen. "unsure" or no answer = unknown:
// a night without a reliable answer is left out, never guessed.

export const OUTCOMES = Object.freeze(['hit', 'miss', 'false_alarm', 'correct_all_clear', 'unknown']);

/** @param {boolean} alerted whether the rule alerted (MEDIUM/HIGH) @param {'yes'|'no'|'unsure'|null} answer */
export function outcome(alerted, answer) {
  if (answer !== 'yes' && answer !== 'no') return 'unknown';
  if (alerted) return answer === 'yes' ? 'hit' : 'false_alarm';
  return answer === 'yes' ? 'miss' : 'correct_all_clear';
}

/** Count outcomes; `alertedOf(night)` says whether a given rule alerted that night. */
export function tally(nights, alertedOf) {
  const counts = Object.fromEntries(OUTCOMES.map((o) => [o, 0]));
  for (const n of nights) counts[outcome(alertedOf(n), n.answer ?? null)] += 1;
  counts.graded = counts.hit + counts.miss + counts.false_alarm + counts.correct_all_clear;
  return counts;
}
