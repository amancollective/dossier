// The summary at the top of a report, written from the report's own numbers, and the check
// that every number in a summary (Dossier's, Claude's or yours) is one the report shows.
import { METRICS, format, formatChange, monthName } from './metrics.js';

const pctWord = (ch) => `${Math.round(Math.abs(ch.pct) * 100)}%`;

/** The campaign that made most of the change in the headline figure, if one did. */
export function driver(report) {
  const key = report.headline;
  const fig = report.figures.find((f) => f.key === key);
  if (!fig || fig.change.abs === null || fig.change.abs === 0 || !METRICS[key] || METRICS[key].from) return null;
  const before = new Map((report.campaignsBefore ?? []).map((c) => [c.name, c[key] ?? 0]));
  let best = null;
  for (const c of report.campaigns ?? []) {
    const d = (c[key] ?? 0) - (before.get(c.name) ?? 0);
    if (Math.sign(d) === Math.sign(fig.change.abs) && (!best || Math.abs(d) > Math.abs(best.d))) best = { name: c.name, d, isNew: !before.has(c.name) };
  }
  if (!best) return null;
  const share = best.d / fig.change.abs;
  return share >= 0.3 ? { ...best, share } : null;
}

const campaignWords = (name) => (/campaign$/i.test(name) ? `"${name}"` : `the "${name}" campaign`);

/** Dossier's own summary: two or three sentences, using only the report's numbers. */
export function write(report) {
  const cur = { currency: report.currency };
  const fig = (k) => report.figures.find((f) => f.key === k && f.now !== null);
  const head = fig(report.headline) ?? report.figures.find((f) => f.now !== null);
  if (!head) return `There were no results to report for ${monthName(report.month)}.`;
  const label = head.label;
  const now = format(head.key, head.now, cur);
  const out = [];
  if (head.before === null || head.before === undefined) {
    out.push(`${label} came to ${now} in ${monthName(report.month)}.`);
  } else if (head.change.pct !== null && Math.abs(head.change.pct) < 0.02) {
    out.push(`${label} held steady at ${now}.`);
  } else {
    const dir = head.change.abs > 0 ? 'rose' : 'fell';
    const by = head.change.pct !== null ? ` ${pctWord(head.change)}` : '';
    let s = `${label} ${dir}${by} to ${now}`;
    const d = driver(report);
    if (d) s += d.share >= 0.5 ? `, mostly from ${campaignWords(d.name)}` : `, led by ${campaignWords(d.name)}`;
    out.push(`${s}.`);
  }
  const second = ['cpl', 'roas', 'cpc', 'ctr'].map(fig).find((f) => f && f.key !== head.key);
  if (second && second.before !== null && second.before !== undefined && second.change.abs !== null) {
    const a = format(second.key, second.before, cur), b = format(second.key, second.now, cur);
    if (a === b) out.push(`${second.label} held at ${b}.`);
    else out.push(`${second.label} ${second.now > second.before ? 'rose' : 'fell'} from ${a} to ${b}.`);
  } else if (second) {
    out.push(`${second.label} was ${format(second.key, second.now, cur)}.`);
  }
  const spend = fig('spend');
  if (spend && spend.key !== head.key && spend.change.pct !== null && Math.abs(spend.change.pct) >= 0.1) {
    out.push(`Spend was ${format('spend', spend.now, cur)}, ${spend.change.abs > 0 ? 'up' : 'down'} ${pctWord(spend.change)} on ${monthName(report.previous)}.`);
  }
  return out.join(' ');
}

const norm = (s) => s.replace(/[,$£€₹¥×x%]/g, '').replace(/^[+-]/, '').replace(/\s*pts$/, '');

/** Every number the report shows, written the ways a summary may write it. */
export function allowedNumbers(report) {
  const cur = { currency: report.currency };
  const set = new Set();
  const add = (s) => { if (s && s !== '–') { set.add(norm(s)); const n = Number(norm(s)); if (Number.isFinite(n)) { set.add(String(n)); if (Math.abs(n) >= 10) set.add(String(Math.round(n))); } } };
  for (const f of report.figures) {
    add(format(f.key, f.now, cur)); add(format(f.key, f.before, cur)); add(formatChange(f.key, f.change));
    if (f.change.pct !== null) add(`${Math.round(Math.abs(f.change.pct) * 100)}`);
    if (f.change.abs !== null && METRICS[f.key]?.kind !== 'percent') add(format(f.key, Math.abs(f.change.abs), cur));
  }
  for (const list of [report.campaigns ?? [], report.campaignsBefore ?? [], report.channels ?? []]) {
    for (const c of list) {
      for (const k of Object.keys(METRICS)) { const m = METRICS[k]; const v = m.from ? m.from(c) : c[k]; if (v !== null && v !== undefined && Number.isFinite(v) && v !== 0) add(format(k, v, cur)); }
      for (const n of c.name.match(/\d+(?:\.\d+)?/g) ?? []) set.add(n);
    }
  }
  set.add(report.month.slice(0, 4)); set.add(report.previous.slice(0, 4));
  return set;
}

const NUMBER = /[$£€₹¥]?\d[\d,]*(?:\.\d+)?\s?(?:%|×|x\b|k\b)?/g;
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DATES = [new RegExp(`\\b${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, 'gi'), new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b`, 'gi'), /\b\d{1,2}(?:st|nd|rd|th)\b/gi];

/** Checks a summary. Returns { ok, unknown }: the numbers in it that the report doesn't show. Dates are left alone. */
export function check(text, report) {
  const allowed = allowedNumbers(report);
  const names = [...(report.campaigns ?? []), ...(report.campaignsBefore ?? []), ...(report.channels ?? [])].map((c) => c.name).filter((n) => /\d/.test(n));
  let t = String(text ?? '');
  for (const n of names.sort((a, b) => b.length - a.length)) t = t.split(n).join(' ');
  for (const re of DATES) t = t.replace(re, ' ');
  const unknown = [];
  for (const m of t.match(NUMBER) ?? []) {
    const tok = m.trim();
    const thousands = /k$/i.test(tok);
    const v = norm(tok.replace(/k$/i, ''));
    const n = Number(v);
    const ok = allowed.has(v) || (thousands && [...allowed].some((a) => Math.abs(Number(a) / 1000 - n) < 0.05 + 1e-9));
    if (!ok) unknown.push(tok);
  }
  return { ok: unknown.length === 0, unknown: [...new Set(unknown)] };
}
