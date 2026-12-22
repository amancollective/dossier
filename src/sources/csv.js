// CSV files: an export from any platform Dossier doesn't connect to yet (LinkedIn, TikTok,
// Microsoft Ads, a CRM). Dossier reads the column names it knows, such as Campaign, Cost,
// Clicks and Leads, and each row's date, or the month you give for the whole file.
import { num } from '../metrics.js';

export const label = 'CSV file';

const COLUMNS = {
  date: ['date', 'day', 'reporting starts', 'start date', 'month'],
  campaign: ['campaign', 'campaign name', 'ad set', 'ad group', 'name', 'source'],
  spend: ['spend', 'cost', 'amount spent', 'amount spent (usd)', 'ad spend', 'total spent'],
  impressions: ['impressions', 'impr.', 'impr', 'views'],
  clicks: ['clicks', 'link clicks', 'clicks (all)'],
  conversions: ['conversions', 'leads', 'results', 'conv.', 'purchases', 'sign-ups', 'signups', 'calls', 'bookings'],
  revenue: ['revenue', 'conversion value', 'conv. value', 'purchase value', 'purchases conversion value', 'sales', 'value'],
  sessions: ['sessions', 'visits'],
  users: ['users', 'total users', 'visitors'],
};

/** Splits CSV text into rows of cells, with quoted cells, commas or semicolons, and a BOM. */
export function parse(text) {
  text = String(text ?? '').replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = (first.match(/;/g) ?? []).length > (first.match(/,/g) ?? []).length ? ';' : first.includes('\t') && !first.includes(',') ? '\t' : ',';
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim() !== '')) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

/** Turns a date cell into YYYY-MM-DD (or YYYY-MM for a month). Accepts 2026-11-03, 11/03/2026, 3 Nov 2026, Nov 2026. */
export function readDate(s) {
  s = String(s ?? '').trim();
  let m;
  if ((m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(s))) return m[3] ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : `${m[1]}-${m[2].padStart(2, '0')}`;
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  const d = new Date(s.length <= 9 && /^[a-z]{3,9}\s+\d{4}$/i.test(s) ? `1 ${s}` : s);
  if (!Number.isNaN(d.getTime())) { const y = d.getFullYear(), mo = String(d.getMonth() + 1).padStart(2, '0'); return /^[a-z]{3,9}\s+\d{4}$/i.test(s) ? `${y}-${mo}` : `${y}-${mo}-${String(d.getDate()).padStart(2, '0')}`; }
  return null;
}

/**
 * Reads a CSV export. Returns { rows, columns, skipped }. Without a date column, every row
 * belongs to `month`.
 */
export function read(text, { month } = {}) {
  const cells = parse(text);
  if (cells.length < 2) throw new Error('The file needs a row of column names and at least one row of numbers.');
  const head = cells[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, ' '));
  const at = {};
  for (const [k, names] of Object.entries(COLUMNS)) { const i = head.findIndex((h) => names.includes(h)); if (i >= 0) at[k] = i; }
  const metrics = Object.keys(at).filter((k) => !['date', 'campaign'].includes(k));
  if (!metrics.length) throw new Error(`Dossier didn't find any numbers it knows in the file. Name the columns like Campaign, Spend, Impressions, Clicks, Leads and Revenue. It found: ${cells[0].slice(0, 8).join(', ')}.`);
  if (at.date === undefined && !month) throw new Error('The file has no date column, so say which month it\'s for.');
  const rows = [];
  let skipped = 0;
  for (const c of cells.slice(1)) {
    if (/^(total|totals|grand total)/i.test(String(c[0] ?? '').trim())) { skipped++; continue; }
    const date = at.date !== undefined ? readDate(c[at.date]) : month;
    if (!date) { skipped++; continue; }
    const r = { source: 'csv', date, campaign: at.campaign !== undefined ? String(c[at.campaign] ?? '').trim() || '(no name)' : '(all)', channel: 'Other' };
    for (const k of metrics) r[k] = num(c[at[k]]);
    rows.push(r);
  }
  return { rows, columns: Object.keys(at), skipped };
}

/** The rows of a stored file that fall in a date range. */
export async function fetchRows(src, { since, until }) {
  const month = since.slice(0, 7);
  return (src.rows ?? []).filter((r) => (r.date.length === 7 ? r.date === month : r.date >= since && r.date <= until)).map((r) => ({ ...r, channel: src.name || 'Other' }));
}
