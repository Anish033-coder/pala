// Phone reports for the scoreboard: farmer-reports.csv -> the JSON the scoreboard reads.
// Labels only ("Farmer 1"); anything that looks like a phone number is refused; words travel only with permission.

import { parseCsv } from './replay.mjs';

const ANSWERS = { yes: 'yes', no: 'no', unsure: 'unsure', 'हाँ': 'yes', 'नहीं': 'no', 'पता नहीं': 'unsure' };

export function reportsFromCsv(text) {
  return parseCsv(text).map((r, i) => {
    const where = `farmer-reports.csv row ${i + 2}`;
    if ([r.farmer, r.words].some((v) => /(?:\d[\s-]?){7,}/.test(String(v ?? '')))) throw new Error(`${where}: looks like a phone number; use labels only`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.morning)) throw new Error(`${where}: morning must be YYYY-MM-DD`);
    const answer = ANSWERS[r.answer];
    if (!answer) throw new Error(`${where}: answer must be yes, no or unsure`);
    const wordsOk = /^(yes|true|हाँ)$/i.test(r.words_ok ?? '');
    return { farmer: r.farmer, morning: r.morning, answer, words: wordsOk && r.words ? r.words : null, wordsOk, askedAt: r.asked_at || null };
  });
}
