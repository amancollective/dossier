// The numbers in a report: rows from the ad platforms added up, the figures worked out
// from them (cost per lead, return on ad spend and so on), month-on-month changes, and
// how each one is written.

/** What every row can carry. Rows from all sources share these names. */
export const BASE = ['spend', 'impressions', 'clicks', 'conversions', 'revenue', 'sessions', 'users'];

/**
 * Every figure a report can show. kind says how to write it; better says which way is good;
 * from says how to work it out from the base numbers.
 */
export const METRICS = {
  conversions: { label: 'Leads', kind: 'count', better: 'up' },
  spend: { label: 'Spend', kind: 'money', better: 'none' },
  cpl: { label: 'Cost per lead', kind: 'money', better: 'down', from: (t) => (t.conversions > 0 ? t.spend / t.conversions : null) },
  revenue: { label: 'Revenue', kind: 'money', better: 'up' },
  roas: { label: 'Return on ad spend', kind: 'times', better: 'up', from: (t) => (t.spend > 0 && t.revenue > 0 ? t.revenue / t.spend : null) },
  clicks: { label: 'Clicks', kind: 'count', better: 'up' },
  impressions: { label: 'Impressions', kind: 'count', better: 'up' },
  ctr: { label: 'Click-through rate', kind: 'percent', better: 'up', from: (t) => (t.impressions > 0 ? t.clicks / t.impressions : null) },
  cpc: { label: 'Cost per click', kind: 'money', better: 'down', from: (t) => (t.clicks > 0 ? t.spend / t.clicks : null) },
  convRate: { label: 'Conversion rate', kind: 'percent', better: 'up', from: (t) => (t.clicks > 0 ? t.conversions / t.clicks : null) },
  sessions: { label: 'Website visits', kind: 'count', better: 'up' },
  users: { label: 'Visitors', kind: 'count', better: 'up' },
};

export const num = (v) => { const n = typeof v === 'string' ? Number(v.replace(/[,$£€\s%]/g, '')) : Number(v); return Number.isFinite(n) ? n : 0; };

/** Adds up rows. Returns the base numbers. */
export function total(rows) {
  const t = Object.fromEntries(BASE.map((k) => [k, 0]));
  for (const r of rows) for (const k of BASE) t[k] += num(r[k]);
  return t;
}

/** The value of one figure, from base totals. null when it can't be worked out. */
export function value(key, t) {
  const m = METRICS[key];
  if (!m) return null;
  const v = m.from ? m.from(t) : t[key];
  return v === null || v === undefined || !Number.isFinite(v) ? null : v;
}

/** Adds rows up by a field (campaign, source, channel), biggest spend first, then most leads. */
export function groupBy(rows, field) {
  const map = new Map();
  for (const r of rows) {
    const k = String(r[field] ?? '').trim() || '(none)';
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return [...map].map(([name, rs]) => ({ name, ...total(rs), source: rs[0].source })).sort((a, b) => b.spend - a.spend || b.conversions - a.conversions || b.sessions - a.sessions);
}

/** The change from before to now: { abs, pct, good }. good is true, false or null (no view). */
export function change(key, now, before) {
  if (now === null || before === null || before === undefined) return { abs: null, pct: null, good: null };
  const abs = now - before;
  const pct = before !== 0 ? abs / Math.abs(before) : null;
  const better = METRICS[key]?.better ?? 'none';
  const good = abs === 0 || better === 'none' ? null : better === 'up' ? abs > 0 : abs < 0;
  return { abs, pct, good };
}

const CUR = { USD: '$', CAD: '$', AUD: '$', NZD: '$', GBP: '£', EUR: '€', INR: '₹', JPY: '¥' };

/** How a figure is written in a report and in summaries: $4,830, 142, 4.1×, 2.3%. */
export function format(key, v, { currency = 'USD' } = {}) {
  if (v === null || v === undefined) return '–';
  const kind = METRICS[key]?.kind ?? 'count';
  if (kind === 'money') {
    const sym = CUR[currency] ?? '';
    const abs = Math.abs(v);
    const s = abs >= 100 ? Math.round(abs).toLocaleString('en-US') : abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${v < 0 ? '-' : ''}${sym}${s}${sym ? '' : ` ${currency}`}`;
  }
  if (kind === 'percent') return `${(v * 100).toFixed(v * 100 >= 10 ? 0 : 1)}%`;
  if (kind === 'times') return `${v.toFixed(1)}×`;
  return Math.round(v).toLocaleString('en-US');
}

/** A change written as +18% or -17%, or in points for rates (+0.6 for times, +1.2 pts for percents). */
export function formatChange(key, ch) {
  const kind = METRICS[key]?.kind ?? 'count';
  if (ch.abs === null) return '';
  if (kind === 'times') return `${ch.abs >= 0 ? '+' : '-'}${Math.abs(ch.abs).toFixed(1)}`;
  if (kind === 'percent') return `${ch.abs >= 0 ? '+' : '-'}${Math.abs(ch.abs * 100).toFixed(1)} pts`;
  if (ch.pct === null) return '';
  const p = Math.round(Math.abs(ch.pct) * 100);
  return `${ch.abs >= 0 ? '+' : '-'}${p}%`;
}

/** The month before, as YYYY-MM. */
export function previousMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** The first and last day of a month, as YYYY-MM-DD. */
export function monthRange(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Write the month as YYYY-MM, such as 2026-11.');
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { since: `${month}-01`, until: `${month}-${String(last).padStart(2, '0')}` };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (month) => MONTHS[Number(month.slice(5, 7)) - 1];
export const monthLabel = (month) => `${monthName(month)} ${month.slice(0, 4)}`;

/** The month that has just ended, in a time zone. */
export function lastMonth(now = Date.now(), tz = 'UTC') {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit' }).formatToParts(new Date(now)).map((p) => [p.type, p.value]));
  return previousMonth(`${parts.year}-${parts.month}`);
}
