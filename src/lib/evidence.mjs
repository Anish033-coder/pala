// Phone reports for the scoreboard: farmer-reports.csv -> the JSON the scoreboard reads.
// Labels only ("Farmer 1"); anything that looks like a phone number is refused; words travel only with permission.
// "amount" is how much frost the farmer described, as the caller noted it (a little, moderate, a lot). It is a
// fixed label, never a quote, so it needs no permission beyond the answer itself.

import { parseCsv } from './replay.mjs';

const ANSWERS = { yes: 'yes', no: 'no', unsure: 'unsure', 'हाँ': 'yes', 'नहीं': 'no', 'पता नहीं': 'unsure' };
export const AMOUNTS = ['a little', 'moderate', 'a lot'];

export function reportsFromCsv(text) {
  return parseCsv(text).map((r, i) => {
    const where = `farmer-reports.csv row ${i + 2}`;
    if ([r.farmer, r.words].some((v) => /(?:\d[\s-]?){7,}/.test(String(v ?? '')))) throw new Error(`${where}: looks like a phone number; use labels only`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.morning)) throw new Error(`${where}: morning must be YYYY-MM-DD`);
    const answer = ANSWERS[r.answer];
    if (!answer) throw new Error(`${where}: answer must be yes, no or unsure`);
    const amount = String(r.amount ?? '').trim();
    if (amount && !AMOUNTS.includes(amount)) throw new Error(`${where}: amount must be empty or one of: ${AMOUNTS.join(', ')}`);
    if (amount && answer !== 'yes') throw new Error(`${where}: an amount goes only with a "yes" answer`);
    const wordsOk = /^(yes|true|हाँ)$/i.test(r.words_ok ?? '');
    return { farmer: r.farmer, morning: r.morning, answer, amount: amount || null, words: wordsOk && r.words ? r.words : null, wordsOk, askedAt: r.asked_at || null };
  });
}
