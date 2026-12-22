// Made from src/ by scripts/build.mjs. Don't edit this copy; run "npm run build".
(function () {
'use strict';
var mods = {};
mods["crypto"] = (function () {
// Random ids, hashes, and sealing the Meta access tokens, with WebCrypto, so the same
// code runs in Node and in the browser demo.
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

const ABC = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** A random id such as acc_k3j9x2m1q8w4. */
function newId(prefix, n = 12) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return prefix + Array.from(a, (b) => ABC[b % 36]).join('');
}
/** A long random secret, as URL-safe base64. */
function newSecret(n = 32) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  let s = '';
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(text) { return hex(await subtle().digest('SHA-256', enc.encode(String(text)))); }

async function hmacHex(secret, text) {
  const key = await subtle().importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await subtle().sign('HMAC', key, enc.encode(String(text))));
}

const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Seals and opens account secrets (Google, Meta and mail passwords) with AES-256-GCM. */
async function sealer(secret) {
  const raw = await subtle().digest('SHA-256', enc.encode(`dossier-tokens:${secret}`));
  const key = await subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    async seal(obj) {
      const iv = new Uint8Array(12);
      globalThis.crypto.getRandomValues(iv);
      const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
      return `v1.${b64(iv)}.${b64(new Uint8Array(ct))}`;
    },
    async open(sealed) {
      const [v, iv, ct] = String(sealed ?? '').split('.');
      if (v !== 'v1') throw new Error('This token is in a format Dossier doesn\'t know.');
      try {
        const pt = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct));
        return JSON.parse(new TextDecoder().decode(pt));
      } catch { throw new Error('Dossier couldn\'t open a saved token. Was DOSSIER_SECRET changed?'); }
    },
  };
}

return { newId, newSecret, sha256Hex, hmacHex, sealer };
})();
mods["http"] = (function () {
// JSON over HTTP for the ad and analytics platforms: waits and tries again when a platform
// says to slow down, and turns errors into plain words.

class SourceError extends Error {
  constructor(message, { status = 502, code = 'SOURCE', retryable = false } = {}) { super(message); this.status = status; this.code = code; this.retryable = retryable; }
}

async function request(f, url, { method = 'GET', headers = {}, body, label = 'The platform', tries = 3, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), explain = () => '' } = {}) {
  for (let i = 0; ; i++) {
    let res;
    try { res = await f(url, { method, headers, body }); } catch (e) {
      if (i < tries - 1) { await sleep(1000 * (i + 1)); continue; }
      throw new SourceError(`Couldn't reach ${label}: ${e.message}`, { code: 'NETWORK', retryable: true });
    }
    if ((res.status === 429 || res.status === 503) && i < tries - 1) {
      await sleep(Math.min(Number(res.headers.get('retry-after')) || 2 ** i * 2, 60) * 1000);
      continue;
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (res.ok) return data;
    const err = Array.isArray(data) ? data[0]?.error : data?.error;
    const msg = (typeof err === 'string' ? err : err?.message) ?? data?.error_description ?? '';
    const own = explain(res.status, data, msg);
    if (own) throw new SourceError(own, { status: res.status === 401 ? 401 : 502, code: res.status === 401 ? 'AUTH' : 'SOURCE' });
    if (res.status === 401) throw new SourceError(`${label} didn't accept the sign-in. Connect it again under Connections.`, { status: 401, code: 'AUTH' });
    throw new SourceError(`${label} said: ${res.status}${msg ? ` ${msg}` : ''}`, { retryable: res.status >= 500 });
  }
}

return { SourceError, request };
})();
mods["metrics"] = (function () {
// The numbers in a report: rows from the ad platforms added up, the figures worked out
// from them (cost per lead, return on ad spend and so on), month-on-month changes, and
// how each one is written.

/** What every row can carry. Rows from all sources share these names. */
const BASE = ['spend', 'impressions', 'clicks', 'conversions', 'revenue', 'sessions', 'users'];

/**
 * Every figure a report can show. kind says how to write it; better says which way is good;
 * from says how to work it out from the base numbers.
 */
const METRICS = {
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

const num = (v) => { const n = typeof v === 'string' ? Number(v.replace(/[,$£€\s%]/g, '')) : Number(v); return Number.isFinite(n) ? n : 0; };

/** Adds up rows. Returns the base numbers. */
function total(rows) {
  const t = Object.fromEntries(BASE.map((k) => [k, 0]));
  for (const r of rows) for (const k of BASE) t[k] += num(r[k]);
  return t;
}

/** The value of one figure, from base totals. null when it can't be worked out. */
function value(key, t) {
  const m = METRICS[key];
  if (!m) return null;
  const v = m.from ? m.from(t) : t[key];
  return v === null || v === undefined || !Number.isFinite(v) ? null : v;
}

/** Adds rows up by a field (campaign, source, channel), biggest spend first, then most leads. */
function groupBy(rows, field) {
  const map = new Map();
  for (const r of rows) {
    const k = String(r[field] ?? '').trim() || '(none)';
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return [...map].map(([name, rs]) => ({ name, ...total(rs), source: rs[0].source })).sort((a, b) => b.spend - a.spend || b.conversions - a.conversions || b.sessions - a.sessions);
}

/** The change from before to now: { abs, pct, good }. good is true, false or null (no view). */
function change(key, now, before) {
  if (now === null || before === null || before === undefined) return { abs: null, pct: null, good: null };
  const abs = now - before;
  const pct = before !== 0 ? abs / Math.abs(before) : null;
  const better = METRICS[key]?.better ?? 'none';
  const good = abs === 0 || better === 'none' ? null : better === 'up' ? abs > 0 : abs < 0;
  return { abs, pct, good };
}

const CUR = { USD: '$', CAD: '$', AUD: '$', NZD: '$', GBP: '£', EUR: '€', INR: '₹', JPY: '¥' };

/** How a figure is written in a report and in summaries: $4,830, 142, 4.1×, 2.3%. */
function format(key, v, { currency = 'USD' } = {}) {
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
function formatChange(key, ch) {
  const kind = METRICS[key]?.kind ?? 'count';
  if (ch.abs === null) return '';
  if (kind === 'times') return `${ch.abs >= 0 ? '+' : '-'}${Math.abs(ch.abs).toFixed(1)}`;
  if (kind === 'percent') return `${ch.abs >= 0 ? '+' : '-'}${Math.abs(ch.abs * 100).toFixed(1)} pts`;
  if (ch.pct === null) return '';
  const p = Math.round(Math.abs(ch.pct) * 100);
  return `${ch.abs >= 0 ? '+' : '-'}${p}%`;
}

/** The month before, as YYYY-MM. */
function previousMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** The first and last day of a month, as YYYY-MM-DD. */
function monthRange(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Write the month as YYYY-MM, such as 2026-11.');
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { since: `${month}-01`, until: `${month}-${String(last).padStart(2, '0')}` };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (month) => MONTHS[Number(month.slice(5, 7)) - 1];
const monthLabel = (month) => `${monthName(month)} ${month.slice(0, 4)}`;

/** The month that has just ended, in a time zone. */
function lastMonth(now = Date.now(), tz = 'UTC') {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit' }).formatToParts(new Date(now)).map((p) => [p.type, p.value]));
  return previousMonth(`${parts.year}-${parts.month}`);
}

return { BASE, METRICS, num, total, value, groupBy, change, format, formatChange, previousMonth, monthRange, monthName, monthLabel, lastMonth };
})();
mods["store"] = (function () {
// Clients, reports, connections and logs, kept in one JSON file (or in memory, for the demo).
const { newId } = mods["crypto"];

class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const MAX = { logs: 500, reports: 2000 };

const DEFAULT_SETTINGS = {
  agency: { name: 'Your agency', colour: '#3B2BBF', logo: null, replyTo: '' },
  schedule: { day: 1, hour: 9, tz: 'UTC', sendDay: null },
  ai: false,
  google: { clientId: '', clientSecret: null, developerToken: null, loginCustomerId: '' },
  mail: { host: '', port: 587, user: '', pass: null, from: '' },
};

class Store {
  constructor({ now = () => Date.now(), persist = null } = {}) {
    this.now = now;
    this.persist = persist;
    const saved = persist?.load() ?? null;
    this.data = { version: 1, settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), connections: {}, clients: [], reports: [], logs: [], ...(saved ?? {}) };
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) this.data.settings[k] = typeof v === 'object' && v && !Array.isArray(v) ? { ...v, ...(this.data.settings[k] ?? {}) } : this.data.settings[k] ?? v;
  }
  save() { this.persist?.save(this.data); }
  iso() { return new Date(this.now()).toISOString(); }
  get settings() { return this.data.settings; }

  get clients() { return this.data.clients; }
  client(id) { const c = this.data.clients.find((x) => x.id === id); if (!c) throw new InputError('That client isn\'t here any more.', 404); return c; }
  addClient(c) { const client = { id: newId('cl_'), createdAt: this.iso(), sources: [], contacts: [], goal: 'leads', currency: 'USD', auto: true, ...c }; this.data.clients.push(client); this.save(); return client; }
  updateClient(id, patch) { Object.assign(this.client(id), patch); this.save(); return this.client(id); }
  removeClient(id) { this.client(id); this.data.clients = this.data.clients.filter((x) => x.id !== id); this.data.reports = this.data.reports.filter((r) => r.client !== id); this.save(); }

  get reports() { return this.data.reports; }
  report(id) { const r = this.data.reports.find((x) => x.id === id); if (!r) throw new InputError('That report isn\'t here any more.', 404); return r; }
  reportFor(client, month) { return this.data.reports.find((r) => r.client === client && r.month === month) ?? null; }
  putReport(r) {
    const old = this.reportFor(r.client, r.month);
    if (old) { Object.assign(old, r, { id: old.id, shareKey: old.shareKey, createdAt: old.createdAt, updatedAt: this.iso() }); this.save(); return old; }
    const rep = { id: newId('rp_'), createdAt: this.iso(), updatedAt: this.iso(), ...r };
    this.data.reports.unshift(rep);
    if (this.data.reports.length > MAX.reports) this.data.reports.length = MAX.reports;
    this.save();
    return rep;
  }
  updateReport(id, patch) { Object.assign(this.report(id), patch, { updatedAt: this.iso() }); this.save(); return this.report(id); }
  reportByKey(key) { return this.data.reports.find((r) => r.shareKey === key) ?? null; }

  log(level, client, text) {
    this.data.logs.unshift({ at: this.iso(), level, client, text: String(text).slice(0, 500) });
    if (this.data.logs.length > MAX.logs) this.data.logs.length = MAX.logs;
    this.save();
  }
}

/** Keeps the store in dossier.json in a folder. Writes are gathered for a second. */
async function fileStore(dir, opts = {}) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'dossier.json');
  let timer = null, latest = null;
  const flush = () => { if (!latest) return; const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(latest), { mode: 0o600 }); fs.renameSync(tmp, file); latest = null; clearTimeout(timer); timer = null; };
  const store = new Store({ ...opts, persist: {
    load: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    save: (d) => { latest = d; if (!timer) { timer = setTimeout(flush, 1000); timer.unref?.(); } },
  } });
  store.flush = flush;
  return store;
}

return { InputError, DEFAULT_SETTINGS, Store, fileStore };
})();
mods["sources/csv"] = (function () {
// CSV files: an export from any platform Dossier doesn't connect to yet (LinkedIn, TikTok,
// Microsoft Ads, a CRM). Dossier reads the column names it knows, such as Campaign, Cost,
// Clicks and Leads, and each row's date, or the month you give for the whole file.
const { num } = mods["metrics"];

const label = 'CSV file';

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
function parse(text) {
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
function readDate(s) {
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
function read(text, { month } = {}) {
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
async function fetchRows(src, { since, until }) {
  const month = since.slice(0, 7);
  return (src.rows ?? []).filter((r) => (r.date.length === 7 ? r.date === month : r.date >= since && r.date <= until)).map((r) => ({ ...r, channel: src.name || 'Other' }));
}

return { label, parse, readDate, read, fetchRows };
})();
mods["sources/googleads"] = (function () {
// Google Ads, through the Google Ads API (REST). It needs three things: a Google sign-in
// with access to the ad accounts, a developer token from a Google Ads manager account
// (which Google has to approve before it works on real accounts), and each client's
// customer id, such as 123-456-7890.
const { request, SourceError } = mods["http"];

const VERSION = 'v26';
const label = 'Google Ads';

function cleanAccount(id) {
  const d = String(id ?? '').replace(/[^\d]/g, '');
  if (d.length !== 10) throw new Error('A Google Ads customer id has 10 digits, such as 123-456-7890. It\'s at the top of Google Ads, next to the account name.');
  return d;
}
const showAccount = (d) => `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;

const explain = (status, data) => {
  const errs = (Array.isArray(data) ? data[0] : data)?.error?.details?.flatMap((d) => d.errors ?? []) ?? [];
  const codes = errs.map((e) => Object.values(e.errorCode ?? {})[0]).filter(Boolean);
  if (codes.includes('DEVELOPER_TOKEN_NOT_APPROVED')) return 'Google hasn\'t approved your developer token for real accounts yet. Until it does, it only works with Google Ads test accounts. Apply for Basic access in your manager account, under API Center.';
  if (codes.includes('DEVELOPER_TOKEN_PROHIBITED') || codes.includes('DEVELOPER_TOKEN_INVALID')) return 'Google Ads didn\'t accept the developer token. Copy it again from API Center in your manager account.';
  if (codes.includes('USER_PERMISSION_DENIED')) return 'The Google account you connected can\'t see this Google Ads account. Add it as a user, or set the manager account id (login customer id) under Connections.';
  if (codes.includes('CUSTOMER_NOT_FOUND') || codes.includes('CUSTOMER_NOT_ENABLED')) return 'Google Ads has no open account with this customer id.';
  if (status === 403) return `Google Ads turned the request down: ${errs[0]?.message ?? 'no reason given'}.`;
  return '';
};

/** Campaign rows for one account and date range. */
async function fetchRows(src, { since, until }, ctx) {
  const g = ctx.google;
  if (!g?.developerToken) throw new SourceError('Add your Google Ads developer token under Connections first.', { status: 409, code: 'SETUP' });
  const token = await g.token();
  const id = cleanAccount(src.account);
  const query = `SELECT campaign.name, campaign.advertising_channel_type, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value FROM campaign WHERE segments.date BETWEEN '${since}' AND '${until}' AND metrics.impressions > 0`;
  const headers = { Authorization: `Bearer ${token}`, 'developer-token': g.developerToken, 'Content-Type': 'application/json' };
  const login = g.loginCustomerId ? String(g.loginCustomerId).replace(/[^\d]/g, '') : '';
  if (login) headers['login-customer-id'] = login;
  const data = await request(ctx.fetch, `https://googleads.googleapis.com/${g.version || VERSION}/customers/${id}/googleAds:searchStream`, { method: 'POST', headers, body: JSON.stringify({ query }), label, explain });
  const rows = [];
  for (const batch of data ?? []) for (const r of batch.results ?? []) {
    rows.push({
      source: 'googleads', campaign: r.campaign?.name ?? '(no name)', channel: channelName(r.campaign?.advertisingChannelType),
      spend: Number(r.metrics?.costMicros ?? 0) / 1e6, impressions: Number(r.metrics?.impressions ?? 0), clicks: Number(r.metrics?.clicks ?? 0),
      conversions: Number(r.metrics?.conversions ?? 0), revenue: Number(r.metrics?.conversionsValue ?? 0),
    });
  }
  return rows;
}

const CHANNELS = { SEARCH: 'Search', DISPLAY: 'Display', VIDEO: 'YouTube', SHOPPING: 'Shopping', PERFORMANCE_MAX: 'Performance Max', DEMAND_GEN: 'Demand Gen', DISCOVERY: 'Demand Gen', LOCAL: 'Local', SMART: 'Smart', MULTI_CHANNEL: 'App' };
const channelName = (t) => CHANNELS[t] ?? 'Google Ads';

return { VERSION, label, cleanAccount, showAccount, fetchRows };
})();
mods["sources/meta"] = (function () {
// Meta ads (Facebook and Instagram), through the Marketing API's Insights. It needs an
// access token that can read the ad accounts (ads_read), and each client's ad account id,
// such as act_1234567890.
const { request, SourceError } = mods["http"];

const VERSION = 'v25.0';
const label = 'Meta ads';

/** What counts as a lead, and as revenue, unless a client's settings say otherwise. */
const LEAD_ACTIONS = ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead'];
const VALUE_ACTIONS = ['purchase', 'offsite_conversion.fb_pixel_purchase', 'omni_purchase'];

function cleanAccount(id) {
  const d = String(id ?? '').replace(/^act_/i, '').replace(/[^\d]/g, '');
  if (d.length < 5) throw new Error('A Meta ad account id is a long number, such as act_1234567890. It\'s in Ads Manager, in the account menu.');
  return `act_${d}`;
}
const showAccount = (a) => a;

const explain = (status, data) => {
  const e = data?.error;
  if (!e) return '';
  if (e.code === 190) return 'Meta didn\'t accept the access token. It may have run out; connect Meta again under Connections.';
  if (e.code === 200 || e.code === 10 || e.code === 294) return 'The Meta token can\'t read this ad account. Give the system user (or your Meta user) access to it, with the ads_read permission.';
  if (e.code === 100 && /ad account/i.test(e.message ?? '')) return 'Meta has no ad account with this id, or the token can\'t see it.';
  if (e.code === 17 || e.code === 80004) return 'Meta says the account has asked for too much data in a short time. Dossier will try again later.';
  return '';
};

/** Picks the first action type that's present, so one lead isn't counted twice under two names. */
function pick(list, wanted) {
  for (const w of wanted) { const a = (list ?? []).find((x) => x.action_type === w); if (a) return Number(a.value) || 0; }
  return 0;
}

/** Campaign rows for one ad account and date range. */
async function fetchRows(src, { since, until }, ctx) {
  const m = ctx.meta;
  if (!m?.token) throw new SourceError('Connect Meta under Connections first.', { status: 409, code: 'SETUP' });
  const acct = cleanAccount(src.account);
  const q = new URLSearchParams({ level: 'campaign', fields: 'campaign_name,objective,spend,impressions,clicks,actions,action_values', time_range: JSON.stringify({ since, until }), limit: '200', access_token: m.token });
  let url = `https://graph.facebook.com/${m.version || VERSION}/${acct}/insights?${q}`;
  const leads = src.leadAction ? [src.leadAction] : LEAD_ACTIONS;
  const values = src.valueAction ? [src.valueAction] : VALUE_ACTIONS;
  const rows = [];
  for (let page = 0; url && page < 50; page++) {
    const data = await request(ctx.fetch, url, { label, explain });
    for (const r of data?.data ?? []) {
      rows.push({ source: 'meta', campaign: r.campaign_name ?? '(no name)', channel: 'Meta ads', spend: Number(r.spend ?? 0), impressions: Number(r.impressions ?? 0), clicks: Number(r.clicks ?? 0), conversions: pick(r.actions, leads), revenue: pick(r.action_values, values) });
    }
    url = data?.paging?.next ?? null;
  }
  return rows;
}

return { VERSION, label, LEAD_ACTIONS, VALUE_ACTIONS, cleanAccount, showAccount, fetchRows };
})();
mods["sources/ga4"] = (function () {
// Google Analytics 4, through the Analytics Data API. It uses the same Google sign-in as
// Google Ads, and each client's property id, such as 345678901.
const { request, SourceError } = mods["http"];

const label = 'Google Analytics';

function cleanAccount(id) {
  const d = String(id ?? '').replace(/^properties\//, '').replace(/[^\d]/g, '');
  if (d.length < 6) throw new Error('A Google Analytics property id is a number, such as 345678901. It\'s in Admin, under Property details. (It isn\'t the G- measurement id.)');
  return d;
}
const showAccount = (d) => d;

const explain = (status, data) => {
  if (status === 403 && /has not been used|disabled/i.test(data?.error?.message ?? '')) return 'The Google Analytics Data API isn\'t turned on in your Google Cloud project. Turn it on in the API Library, then try again.';
  if (status === 403) return 'The Google account you connected can\'t see this Google Analytics property. Add it as a Viewer in the property\'s access settings.';
  return '';
};

/** One row per channel (Organic Search, Paid Social and so on) for a property and date range. */
async function fetchRows(src, { since, until }, ctx) {
  if (!ctx.google?.token) throw new SourceError('Connect Google under Connections first.', { status: 409, code: 'SETUP' });
  const token = await ctx.google.token();
  const id = cleanAccount(src.account);
  const body = { dateRanges: [{ startDate: since, endDate: until }], dimensions: [{ name: 'sessionDefaultChannelGroup' }], metrics: [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'keyEvents' }, { name: 'totalRevenue' }], limit: 100 };
  const data = await request(ctx.fetch, `https://analyticsdata.googleapis.com/v1beta/properties/${id}:runReport`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), label, explain });
  return (data?.rows ?? []).map((r) => {
    const v = (r.metricValues ?? []).map((x) => Number(x.value) || 0);
    return { source: 'ga4', campaign: r.dimensionValues?.[0]?.value ?? '(other)', channel: r.dimensionValues?.[0]?.value ?? '(other)', sessions: v[0] ?? 0, users: v[1] ?? 0, siteConversions: v[2] ?? 0, siteRevenue: v[3] ?? 0 };
  });
}

return { label, cleanAccount, showAccount, fetchRows };
})();
mods["writer"] = (function () {
// The summary at the top of a report, written from the report's own numbers, and the check
// that every number in a summary (Dossier's, Claude's or yours) is one the report shows.
const { METRICS, format, formatChange, monthName } = mods["metrics"];

const pctWord = (ch) => `${Math.round(Math.abs(ch.pct) * 100)}%`;

/** The campaign that made most of the change in the headline figure, if one did. */
function driver(report) {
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
function write(report) {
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
function allowedNumbers(report) {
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
function check(text, report) {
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

return { driver, write, allowedNumbers, check };
})();
mods["report"] = (function () {
// A client's monthly report: numbers pulled from each source for the month and the month
// before, the figures the client cares about, and the page the client reads.
const { METRICS, BASE, total, value, change, groupBy, format, formatChange, previousMonth, monthRange, monthLabel, monthName } = mods["metrics"];
const googleads = mods["sources/googleads"];
const meta = mods["sources/meta"];
const ga4 = mods["sources/ga4"];
const csv = mods["sources/csv"];

const SOURCES = { googleads, meta, ga4, csv };

/** The figures to show, by what the client's ads are for. */
const GOALS = {
  leads: { label: 'Leads (forms, calls, bookings)', metrics: ['conversions', 'cpl', 'spend', 'clicks', 'ctr'], headline: 'conversions' },
  sales: { label: 'Sales (online shop)', metrics: ['revenue', 'roas', 'spend', 'conversions', 'cpc'], headline: 'revenue' },
  traffic: { label: 'Website visits', metrics: ['sessions', 'users', 'spend', 'clicks', 'cpc'], headline: 'sessions' },
};

function labelFor(key, client) {
  const one = (client.leadWord || 'lead').toLowerCase();
  if (key === 'conversions') return client.leadLabel || (client.goal === 'sales' ? 'Sales' : 'Leads');
  if (key === 'cpl') return client.goal === 'sales' ? 'Cost per sale' : `Cost per ${one}`;
  if (key === 'convRate') return client.goal === 'sales' ? 'Conversion rate' : `${one[0].toUpperCase()}${one.slice(1)} rate`;
  return METRICS[key]?.label ?? key;
}

/** Pulls rows from every source of a client for a month. Never throws: a source that fails says why. */
async function pull(client, month, ctx) {
  const range = monthRange(month);
  const results = await Promise.all((client.sources ?? []).map(async (src) => {
    const mod = SOURCES[src.kind];
    try {
      const rows = await mod.fetchRows(src, range, ctx);
      return { id: src.id, kind: src.kind, label: src.name || mod.label, ok: true, count: rows.length, rows };
    } catch (e) {
      return { id: src.id, kind: src.kind, label: src.name || mod?.label || src.kind, ok: false, error: e.message, code: e.code, rows: [] };
    }
  }));
  return results;
}

const isAd = (r) => r.source !== 'ga4';
const slim = (c) => { const o = { name: c.name, source: c.source }; for (const k of BASE) if (c[k]) o[k] = Math.round(c[k] * 100) / 100; return o; };

/** Builds the numbers of a report from this month's and last month's rows. */
function build(client, month, now, before, { currency = 'USD' } = {}) {
  const rowsNow = now.flatMap((s) => s.rows), rowsBefore = before.flatMap((s) => s.rows);
  const tNow = total(rowsNow), tBefore = total(rowsBefore);
  const hadBefore = before.some((s) => s.ok && s.rows.length);
  const goal = GOALS[client.goal] ?? GOALS.leads;
  const keys = client.metrics?.length ? client.metrics : goal.metrics;
  const figures = keys.filter((k) => METRICS[k]).map((key) => {
    const n = value(key, tNow), b = hadBefore ? value(key, tBefore) : null;
    return { key, label: labelFor(key, client), kind: METRICS[key].kind, now: n, before: b, change: change(key, n, b) };
  });
  return {
    client: client.id, clientName: client.name, month, previous: previousMonth(month), currency: client.currency || currency,
    headline: keys.includes(goal.headline) ? goal.headline : keys[0],
    figures,
    campaigns: groupBy(rowsNow.filter(isAd), 'campaign').slice(0, 12).map(slim),
    campaignsBefore: groupBy(rowsBefore.filter(isAd), 'campaign').slice(0, 30).map(slim),
    channels: groupBy(rowsNow.filter((r) => r.source === 'ga4'), 'channel').sort((a, b) => b.sessions - a.sessions).slice(0, 8).map(slim),
    sources: now.map((s) => ({ kind: s.kind, label: s.label, ok: s.ok, count: s.count ?? 0, error: s.error ?? null, code: s.code ?? null })),
  };
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const para = (s) => esc(s).split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');

/**
 * The report page, as HTML with classes and no inline styles. The agency's colour comes from
 * the --brand variable, which the page sets in its own stylesheet.
 */
function render(r, { agency = {}, summary = '', note = '', logo = null } = {}) {
  const cur = { currency: r.currency };
  const tiles = r.figures.map((f) => {
    const ch = formatChange(f.key, f.change);
    const tone = f.change.good === null ? 'flat' : f.change.good ? 'good' : 'bad';
    return `<div class="tile"><div class="t-label">${esc(f.label)}</div><div class="t-value">${esc(format(f.key, f.now, cur))}</div>${ch ? `<div class="t-change ${tone}">${esc(ch)} <span>vs ${esc(monthName(r.previous))}</span></div>` : `<div class="t-change flat"><span>No ${esc(monthName(r.previous))} numbers</span></div>`}</div>`;
  }).join('');
  const key = METRICS[r.headline]?.from ? 'spend' : r.headline;
  const top = r.campaigns.filter((c) => (c[key] ?? 0) > 0).slice(0, 6);
  const max = Math.max(1, ...top.map((c) => c[key] ?? 0));
  const W = 560, rowH = 34;
  const chart = top.length ? `<svg class="chart" viewBox="0 0 ${W} ${top.length * rowH}" role="img" aria-label="${esc(labelFor(key, { goal: '' }))} by campaign">${top.map((c, i) => {
    const w = Math.max(2, Math.round(((c[key] ?? 0) / max) * (W - 250)));
    return `<text class="c-name" x="0" y="${i * rowH + 21}">${esc(c.name.length > 26 ? `${c.name.slice(0, 25)}…` : c.name)}</text><rect class="bar" x="190" y="${i * rowH + 8}" width="${w}" height="18" rx="4"></rect><text class="c-val" x="${196 + w}" y="${i * rowH + 21}">${esc(format(key, c[key], cur))}</text>`;
  }).join('')}</svg>` : '';
  const cols = r.headline === 'revenue' ? ['spend', 'clicks', 'conversions', 'revenue', 'roas'] : ['spend', 'clicks', 'conversions', 'cpl'];
  const table = r.campaigns.length ? `<table class="camps"><thead><tr><th>Campaign</th>${cols.map((k) => `<th>${esc(k === 'conversions' || k === 'cpl' ? r.figures.find((f) => f.key === k)?.label ?? labelFor(k, {}) : METRICS[k].label)}</th>`).join('')}</tr></thead><tbody>${r.campaigns.map((c) => `<tr><td>${esc(c.name)}</td>${cols.map((k) => `<td>${esc(format(k, value(k, { ...Object.fromEntries(BASE.map((b) => [b, 0])), ...c }), cur))}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '';
  const web = r.channels.length ? `<section class="sec"><h2>Website visits by channel</h2><table class="camps"><thead><tr><th>Channel</th><th>Visits</th><th>Visitors</th></tr></thead><tbody>${r.channels.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(format('sessions', c.sessions, cur))}</td><td>${esc(format('users', c.users, cur))}</td></tr>`).join('')}</tbody></table></section>` : '';
  const failed = r.sources.filter((s) => !s.ok);
  const agencyName = agency.name || 'Your agency';
  return `<article class="report">
<header class="r-head"><div>${logo ? `<img class="r-logo" src="${esc(logo)}" alt="${esc(agencyName)}">` : `<div class="r-agency">${esc(agencyName)}</div>`}</div><div class="r-title"><h1>${esc(r.clientName)}</h1><div class="r-sub">Monthly report · ${esc(monthLabel(r.month))}</div></div></header>
<section class="summary"><h2>Summary</h2>${para(summary)}${note ? `<div class="note">${para(note)}</div>` : ''}</section>
<section class="tiles">${tiles}</section>
${top.length ? `<section class="sec"><h2>${esc(key === 'spend' ? 'Spend' : r.figures.find((f) => f.key === key)?.label ?? '')} by campaign</h2>${chart}</section>` : ''}
${table ? `<section class="sec"><h2>Campaigns</h2>${table}</section>` : ''}
${web}
<footer class="r-foot">Prepared by ${esc(agencyName)}. Numbers from ${esc(r.sources.filter((s) => s.ok).map((s) => s.label).join(', ') || 'no sources')}, for ${esc(monthLabel(r.month))}, compared with ${esc(monthLabel(r.previous))}.${failed.length ? ` ${esc(failed.map((s) => s.label).join(', '))} couldn't be read this month.` : ''}</footer>
</article>`;
}

/** The stylesheet for a report page, with the agency's colour. */
function brandCss(agency = {}) {
  const c = /^#[0-9a-f]{6}$/i.test(agency.colour ?? '') ? agency.colour : '#3B2BBF';
  return `:root { --brand: ${c}; }\n`;
}

return { SOURCES, GOALS, labelFor, pull, build, render, brandCss };
})();
mods["ai"] = (function () {
// Optional: summaries written by Claude, through Anthropic's official SDK. Turn it on by
// running `npm install` and setting ANTHROPIC_API_KEY and DOSSIER_AI_MODEL. Dossier checks every number in
// Claude's summary against the report, and uses its own summary when one doesn't match.
const { format, formatChange, monthLabel } = mods["metrics"];
const { check, write } = mods["writer"];

const SYSTEM = `You write the summary at the top of a monthly marketing report that an agency sends to its client.
Write two or three short sentences in plain English that say what changed this month and why it matters.
Rules:
- Use only numbers from the report data, written exactly as they appear there (such as "$4,830", "18%", "4.1×"). Never work out a new number.
- Name a campaign when it explains a change.
- Don't give advice or plans: the agency adds its own line about next steps.
- No greeting, headings, lists or markdown. Just the sentences.`;

/** The report's numbers, as the model sees them: written the way the report writes them. */
function facts(r) {
  const cur = { currency: r.currency };
  return {
    client: r.clientName, month: monthLabel(r.month), comparedWith: monthLabel(r.previous),
    figures: r.figures.map((f) => ({ name: f.label, thisMonth: format(f.key, f.now, cur), lastMonth: f.before === null ? 'no numbers' : format(f.key, f.before, cur), change: formatChange(f.key, f.change) || 'none' })),
    campaigns: r.campaigns.slice(0, 8).map((c) => ({ name: c.name, spend: format('spend', c.spend ?? 0, cur), results: format('conversions', c.conversions ?? 0, cur), ...(c.revenue ? { revenue: format('revenue', c.revenue, cur) } : {}), lastMonthResults: format('conversions', (r.campaignsBefore ?? []).find((b) => b.name === c.name)?.conversions ?? 0, cur) })),
    websiteChannels: r.channels.slice(0, 5).map((c) => ({ name: c.name, visits: format('sessions', c.sessions ?? 0, cur) })),
  };
}

async function defaultClient() {
  let mod;
  try { mod = await import('@anthropic-ai/sdk'); } catch { throw new Error('The Anthropic SDK isn\'t installed. Run npm install to use AI summaries.'); }
  const Anthropic = mod.default ?? mod.Anthropic;
  return new Anthropic();
}

const textOf = (res) => (res.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();

/**
 * Asks Claude for a summary and checks it. Returns { text, by, note }: by is 'ai' when
 * Claude's summary passed the check, or 'dossier' when Dossier used its own instead.
 */
async function aiWrite(r, { client, model, log = () => {} } = {}) {
  const fallback = (why) => { log('warn', why); return { text: write(r), by: 'dossier', note: why }; };
  if (!model) return fallback('Set DOSSIER_AI_MODEL to the Claude model to use, so Claude can write summaries. Dossier wrote this one.');
  let c;
  try { c = client ?? await defaultClient(); } catch (e) { return fallback(e.message); }
  const data = `Report data:\n${JSON.stringify(facts(r), null, 1)}`;
  let extra = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    let res;
    try {
      res = await c.beta.messages.create({
        model, max_tokens: 1500, system: SYSTEM, messages: [{ role: 'user', content: data + extra }],
        output_config: { effort: 'low' },
        // If the request is declined, the API tries a fallback model in the same call.
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      });
    } catch (e) {
      return fallback(`Claude couldn't write the summary (${e.status ? `${e.status} ` : ''}${e.message}), so Dossier wrote it.`);
    }
    if (res.stop_reason === 'refusal') return fallback('Claude declined to write this summary, so Dossier wrote it.');
    const text = textOf(res);
    if (!text) return fallback('Claude sent back an empty summary, so Dossier wrote it.');
    const ok = check(text, r);
    if (ok.ok) return { text, by: 'ai', note: null };
    // Ask once more, as a new request, saying which numbers didn't match.
    extra = `\n\nA first try used numbers that aren't in the data (${ok.unknown.join(', ')}). Use only numbers from the data.`;
  }
  return fallback('Claude\'s summary used numbers that aren\'t in the report, so Dossier wrote it.');
}

return { facts, aiWrite };
})();
mods["google"] = (function () {
// Signing in with Google (OAuth 2.0), for Google Ads and Google Analytics, and keeping the
// access token fresh. You make your own OAuth client in Google Cloud; see the README.
const { request, SourceError } = mods["http"];

const SCOPES = ['https://www.googleapis.com/auth/adwords', 'https://www.googleapis.com/auth/analytics.readonly', 'openid', 'email'];
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';

function authorizeUrl(cfg, { state, redirectUri }) {
  if (!cfg?.clientId) throw new SourceError('Add your Google OAuth client id and secret under Connections first. The README says how to make them.', { status: 409, code: 'SETUP' });
  const q = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: redirectUri, response_type: 'code', scope: SCOPES.join(' '), state, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' });
  return `${AUTH}?${q}`;
}

async function tokenCall(cfg, params, f) {
  const body = new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret ?? '', ...params }).toString();
  try {
    const t = await request(f, TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, label: 'Google', tries: 2 });
    if (!t?.access_token) throw new SourceError('Google didn\'t send an access token.');
    return t;
  } catch (e) {
    if (e.status === 401 || /400|invalid_grant|invalid_client/.test(e.message)) throw new SourceError(`Google turned down the sign-in. ${/invalid_grant/.test(e.message) ? 'Access was removed or has run out, so connect Google again.' : 'Check the client id and secret.'}`, { status: 401, code: 'AUTH' });
    throw e;
  }
}

/** Swaps the code from Google's redirect for tokens, and reads which account signed in. */
async function exchange(cfg, { code, redirectUri }, f = globalThis.fetch, now = Date.now()) {
  const t = await tokenCall(cfg, { grant_type: 'authorization_code', code, redirect_uri: redirectUri }, f);
  if (!t.refresh_token) throw new SourceError('Google didn\'t send a refresh token, so Dossier couldn\'t stay connected. Remove Dossier from your Google account\'s third-party access and connect again.', { status: 401, code: 'AUTH' });
  let email = '';
  try { email = JSON.parse(Buffer.from(String(t.id_token ?? '').split('.')[1] ?? '', 'base64url').toString()).email ?? ''; } catch { email = ''; }
  return { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: now + (Number(t.expires_in) || 3600) * 1000, email };
}

/** A token getter that refreshes a minute before the token runs out. */
function tokens(cfg, secrets, { f = globalThis.fetch, now = () => Date.now(), save } = {}) {
  let inflight = null;
  return async () => {
    if (secrets.accessToken && secrets.expiresAt > now() + 60e3) return secrets.accessToken;
    inflight ??= (async () => {
      const t = await tokenCall(cfg, { grant_type: 'refresh_token', refresh_token: secrets.refreshToken }, f);
      secrets.accessToken = t.access_token;
      secrets.expiresAt = now() + (Number(t.expires_in) || 3600) * 1000;
      await save?.(secrets);
      return secrets.accessToken;
    })().finally(() => { inflight = null; });
    return inflight;
  };
}

return { SCOPES, authorizeUrl, exchange, tokens };
})();
mods["smtp"] = (function () {
// A small SMTP client (RFC 5321): sign in, send one message, and say plainly what went wrong.
// It runs on the server only.
//   await sendMail({ host: 'smtp.example.com', port: 465, secure: true, user, pass }, { from, recipients, raw });
// Port 465 uses TLS from the start; port 587 (and 25) upgrade with STARTTLS, which is required
// unless you set allowPlain for a relay on your own network.

class SmtpError extends Error {
  constructor(message, { code, reply, permanent = false, rejected } = {}) { super(message); this.name = 'SmtpError'; this.code = code; this.reply = reply; this.permanent = permanent; this.rejected = rejected; }
}

class Reader {
  constructor(sock, host, timeoutMs) {
    this.buf = '';
    this.waiting = null;
    this.lines = [];
    this.host = host;
    this.bind(sock);
    this.timeoutMs = timeoutMs;
  }
  bind(sock) {
    this.sock = sock;
    sock.on('data', (d) => { this.buf += d.toString('utf8'); this.pump(); });
    sock.on('error', (e) => this.fail(new SmtpError(`The connection to ${this.host} failed: ${e.message}`, { code: 'NETWORK' })));
    sock.on('close', () => this.fail(new SmtpError(`${this.host} closed the connection.`, { code: 'CLOSED' })));
    sock.setTimeout?.(this.timeoutMs ?? 60000, () => { this.fail(new SmtpError(`${this.host} stopped answering.`, { code: 'TIMEOUT' })); sock.destroy(); });
  }
  fail(e) { if (this.waiting) { const w = this.waiting; this.waiting = null; w.reject(e); } else this.error = e; }
  pump() {
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).replace(/\r$/, '');
      this.buf = this.buf.slice(i + 1);
      this.lines.push(line);
      if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) {
        const reply = { code: Number(line.slice(0, 3)), lines: this.lines.map((l) => l.slice(4)), text: this.lines.map((l) => l.slice(4)).join(' ') };
        this.lines = [];
        if (this.waiting) { const w = this.waiting; this.waiting = null; w.resolve(reply); } else (this.queue ??= []).push(reply);
      }
    }
  }
  next() {
    if (this.queue?.length) return Promise.resolve(this.queue.shift());
    if (this.error) return Promise.reject(this.error);
    return new Promise((resolve, reject) => { this.waiting = { resolve, reject }; });
  }
}

/** Dot-stuffs a message and makes sure every line ends in CRLF. */
function dotStuff(raw) {
  return String(raw).replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..').replace(/(\r\n)?$/, '\r\n');
}

async function open({ host, port, secure, connect, servername }) {
  if (connect) return connect();
  if (secure) { const tls = await import('node:tls'); return new Promise((res, rej) => { const s = tls.connect({ host, port, servername: servername ?? host }, () => res(s)); s.once('error', rej); }); }
  const net = await import('node:net');
  return new Promise((res, rej) => { const s = net.connect({ host, port }, () => res(s)); s.once('error', rej); });
}

/**
 * Sends one message. server: { host, port, secure, user, pass | accessToken, name, allowPlain, connect }
 * Returns { accepted, rejected, reply }.
 */
async function sendMail(server, { from, recipients, raw }) {
  const { host, port = 587, user, pass, accessToken } = server;
  const secure = server.secure ?? port === 465;
  let sock = await open({ host, port, secure, connect: server.connect, servername: server.servername });
  const r = new Reader(sock, host, server.timeoutMs);
  const send = async (line, want) => {
    if (line !== null) sock.write(line + '\r\n');
    const reply = await r.next();
    const ok = Array.isArray(want) ? want.includes(reply.code) : reply.code === want;
    if (!ok) throw new SmtpError(`${host} said: ${reply.code} ${reply.text}`, { code: reply.code, reply, permanent: reply.code >= 500 });
    return reply;
  };
  try {
    await send(null, 220);
    const name = server.name || 'dossier.localhost';
    let ehlo = await send(`EHLO ${name}`, 250);
    let caps = ehlo.lines.slice(1).map((l) => l.toUpperCase());
    if (!secure) {
      if (caps.some((c) => c === 'STARTTLS')) {
        await send('STARTTLS', 220);
        const tls = await import('node:tls');
        sock.removeAllListeners('data');
        sock = await new Promise((res, rej) => { const s = tls.connect({ socket: sock, servername: server.servername ?? host }, () => res(s)); s.once('error', rej); });
        r.bind(sock);
        ehlo = await send(`EHLO ${name}`, 250);
        caps = ehlo.lines.slice(1).map((l) => l.toUpperCase());
      } else if (!server.allowPlain && (user || accessToken)) {
        throw new SmtpError(`${host} doesn't offer STARTTLS, so the password would be sent unencrypted. Use port 465, or set allowPlain for a relay on your own network.`, { code: 'NO_TLS' });
      }
    }
    if (accessToken) {
      const sasl = Buffer.from(`user=${user}\x01auth=Bearer ${accessToken}\x01\x01`).toString('base64');
      const rep = await send(`AUTH XOAUTH2 ${sasl}`, [235, 334]).catch((e) => { throw new SmtpError(`${host} didn't accept the sign-in for ${user}. The account may need to be connected again.`, { code: 'AUTH', reply: e.reply }); });
      if (rep.code === 334) { await send('', 235).catch(() => { throw new SmtpError(`${host} didn't accept the sign-in for ${user}.`, { code: 'AUTH' }); }); }
    } else if (user) {
      const auth = caps.find((c) => c.startsWith('AUTH')) ?? '';
      const plain = Buffer.from(`\x00${user}\x00${pass}`).toString('base64');
      try {
        if (auth.includes('PLAIN') || !auth.includes('LOGIN')) await send(`AUTH PLAIN ${plain}`, 235);
        else { await send('AUTH LOGIN', 334); await send(Buffer.from(user).toString('base64'), 334); await send(Buffer.from(pass).toString('base64'), 235); }
      } catch (e) { throw new SmtpError(`${host} didn't accept the user name or password for ${user}. ${e.reply ? `It said: ${e.reply.code} ${e.reply.text}` : ''}`.trim(), { code: 'AUTH', reply: e.reply }); }
    }
    const size = caps.some((c) => c.startsWith('SIZE')) ? ` SIZE=${Buffer.byteLength(raw)}` : '';
    await send(`MAIL FROM:<${from}>${size}`, 250);
    const accepted = [], rejected = [];
    for (const rcpt of recipients) {
      try { await send(`RCPT TO:<${rcpt}>`, [250, 251]); accepted.push(rcpt); } catch (e) { if (e.code === 'CLOSED' || e.code === 'NETWORK') throw e; rejected.push({ address: rcpt, code: e.reply?.code, reason: e.reply?.text }); }
    }
    if (!accepted.length) throw new SmtpError(`${host} turned down every recipient: ${rejected.map((x) => `${x.address} (${x.code} ${x.reason})`).join(', ')}`, { code: 'RECIPIENTS', permanent: true, rejected });
    await send('DATA', 354);
    sock.write(dotStuff(raw));
    const reply = await send('.', 250);
    sock.write('QUIT\r\n');
    sock.end();
    return { accepted, rejected, reply: `${reply.code} ${reply.text}` };
  } catch (e) {
    sock.destroy();
    throw e;
  }
}

return { SmtpError, dotStuff, sendMail };
})();
mods["mail"] = (function () {
// The email that tells a client their report is ready: a short note, the summary, and the
// link. Sent through your own mail server (SMTP).
const { sendMail } = mods["smtp"];

const enc = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const b64 = (s) => Buffer.from(s).toString('base64').replace(/.{76}/g, '$&\r\n');

function compose({ from, to, replyTo, subject, text, html, date = new Date(), id }) {
  const boundary = `dossier-${id}`;
  return [
    `From: ${from}`, `To: ${to.join(', ')}`, replyTo ? `Reply-To: ${replyTo}` : null, `Subject: ${enc(subject)}`, `Date: ${date.toUTCString()}`,
    `Message-ID: <${id}@dossier.localhost>`, 'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${boundary}"`, '',
    `--${boundary}`, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(text),
    `--${boundary}`, 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(html),
    `--${boundary}--`, '',
  ].filter((l) => l !== null).join('\r\n');
}

/** The words of the email, from the report. */
function words({ agency, clientName, monthText, summary, note, link }) {
  const subject = `${clientName}: your ${monthText} marketing report`;
  const text = `Hi,\n\nYour ${monthText} report is ready:\n${link}\n\n${summary}${note ? `\n\n${note}` : ''}\n\n${agency}`;
  const html = `<p>Hi,</p><p>Your ${esc(monthText)} report is ready: <a href="${esc(link)}">open the report</a>.</p><p>${esc(summary)}</p>${note ? `<p>${esc(note)}</p>` : ''}<p>${esc(agency)}</p>`;
  return { subject, text, html };
}

async function send(server, msg) {
  const addr = (s) => (/<([^>]+)>/.exec(s)?.[1] ?? s).trim();
  return sendMail(server, { from: addr(msg.from), recipients: msg.to.map(addr), raw: compose(msg) });
}

return { compose, words, send };
})();
mods["core"] = (function () {
// Dossier: clients, their sources, monthly reports, review, sending and the monthly
// schedule, plus the dashboard's routes (shared by the server and the in-browser demo).
const { newSecret, sealer } = mods["crypto"];
const { InputError } = mods["store"];
const { pull, build, render, GOALS, SOURCES } = mods["report"];
const { write, check } = mods["writer"];
const { aiWrite } = mods["ai"];
const csv = mods["sources/csv"];
const { lastMonth, monthLabel, monthRange } = mods["metrics"];
const google = mods["google"];
const { request } = mods["http"];
const mail = mods["mail"];

const GRAPH = 'v25.0';
const CURRENCIES = ['USD', 'CAD', 'GBP', 'EUR', 'AUD', 'NZD', 'INR', 'JPY'];
const clean = (s, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const emailOk = (s) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s);

class Dossier {
  constructor({ store, fetch: f = globalThis.fetch, now = () => Date.now(), log = () => {}, ai = null, sendMail = null, publicUrl = '', model }) {
    Object.assign(this, { store, fetch: f, now, logger: log, aiClient: ai, sendFn: sendMail, publicUrl: publicUrl.replace(/\/$/, ''), model });
  }
  static async create(opts) { const d = new Dossier(opts); d.box = await sealer(opts.secret); return d; }
  get settings() { return this.store.settings; }
  log(level, client, text) { this.store.log(level, client, text); this.logger(level, text); }

  /* ------------------------------------------------------------ settings */
  async saveSettings(b) {
    const s = this.settings;
    if (b.agency) {
      const name = clean(b.agency.name, 80);
      if (!name) throw new InputError('Write your agency\'s name.');
      const colour = String(b.agency.colour ?? s.agency.colour);
      if (!/^#[0-9a-f]{6}$/i.test(colour)) throw new InputError('Write the colour like #3B2BBF.');
      const replyTo = clean(b.agency.replyTo, 200);
      if (replyTo && !emailOk(replyTo)) throw new InputError('The reply-to address doesn\'t look like an email address.');
      let logo = b.agency.logo === undefined ? s.agency.logo : b.agency.logo;
      if (logo && (!/^data:image\/(png|jpeg|svg\+xml|webp);base64,[a-z0-9+/=]+$/i.test(logo) || logo.length > 300000)) throw new InputError('Use a PNG, JPEG, WebP or SVG logo under 200 KB.');
      s.agency = { name, colour, replyTo, logo: logo || null };
    }
    if (b.schedule) {
      const day = Number(b.schedule.day), hour = Number(b.schedule.hour), sendDay = b.schedule.sendDay === null || b.schedule.sendDay === '' ? null : Number(b.schedule.sendDay);
      if (!(day >= 1 && day <= 28)) throw new InputError('Pick a day from 1 to 28.');
      if (!(hour >= 0 && hour <= 23)) throw new InputError('Pick an hour from 0 to 23.');
      if (sendDay !== null && !(sendDay >= day && sendDay <= 28)) throw new InputError('Send approved reports on a day from the report day to the 28th, or leave it empty to send only when you press Send.');
      const tz = clean(b.schedule.tz, 60) || 'UTC';
      try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { throw new InputError(`"${tz}" isn't a time zone. Use one like America/Toronto.`); }
      s.schedule = { day, hour, tz, sendDay };
    }
    if (b.ai !== undefined) s.ai = Boolean(b.ai);
    if (b.google) {
      const g = b.google;
      s.google = { ...s.google, clientId: clean(g.clientId ?? s.google.clientId, 200), loginCustomerId: String(g.loginCustomerId ?? s.google.loginCustomerId ?? '').replace(/[^\d]/g, '').slice(0, 10) };
      if (g.clientSecret) s.google.clientSecret = await this.box.seal({ v: String(g.clientSecret).trim() });
      if (g.developerToken) s.google.developerToken = await this.box.seal({ v: String(g.developerToken).trim() });
    }
    if (b.mail) {
      const m = b.mail;
      const from = clean(m.from ?? s.mail.from, 200);
      if (from && !emailOk(/<([^>]+)>/.exec(from)?.[1] ?? from)) throw new InputError('The From address doesn\'t look like an email address.');
      s.mail = { ...s.mail, host: clean(m.host ?? s.mail.host, 200), port: Number(m.port ?? s.mail.port) || 587, user: clean(m.user ?? s.mail.user, 200), from };
      if (m.pass) s.mail.pass = await this.box.seal({ v: String(m.pass) });
    }
    this.store.save();
  }

  async secret(sealed) { return sealed ? (await this.box.open(sealed)).v : null; }

  /* ------------------------------------------------------------ connections */
  async googleConfig() { const g = this.settings.google; return { clientId: g.clientId, clientSecret: await this.secret(g.clientSecret) }; }
  async googleStart(redirectUri) {
    const state = newSecret(18);
    this.store.data.connections.googleState = { state, at: this.now() };
    this.store.save();
    return google.authorizeUrl(await this.googleConfig(), { state, redirectUri });
  }
  async googleFinish({ code, state, redirectUri }) {
    const st = this.store.data.connections.googleState;
    if (!st || st.state !== state || this.now() - st.at > 15 * 60e3) throw new InputError('That Google sign-in had run out or didn\'t start here. Try again.');
    delete this.store.data.connections.googleState;
    const t = await google.exchange(await this.googleConfig(), { code, redirectUri }, this.fetch, this.now());
    this.store.data.connections.google = { email: t.email, sealed: await this.box.seal(t), connectedAt: this.store.iso() };
    this.store.save();
    this.log('ok', null, `connected Google${t.email ? ` as ${t.email}` : ''}`);
  }
  async connectMeta(token) {
    token = String(token ?? '').trim();
    if (token.length < 20) throw new InputError('Paste a Meta access token. A system user\'s token from Business Settings lasts longest.');
    const me = await request(this.fetch, `https://graph.facebook.com/${GRAPH}/me?${new URLSearchParams({ fields: 'id,name', access_token: token })}`, { label: 'Meta', tries: 2 }).catch((e) => { throw new InputError(`Meta didn't accept that token: ${e.message.replace(/^.*?said: /, '')}`); });
    this.store.data.connections.meta = { name: me?.name ?? 'Meta', sealed: await this.box.seal({ token }), connectedAt: this.store.iso() };
    this.store.save();
    this.log('ok', null, `connected Meta as ${me?.name ?? 'a Meta user'}`);
  }
  disconnect(which) { if (!['google', 'meta'].includes(which)) throw new InputError('Disconnect what?'); delete this.store.data.connections[which]; this.store.save(); }

  /** What the sources need to call the platforms. */
  async context() {
    const c = this.store.data.connections, s = this.settings;
    const ctx = { fetch: this.fetch };
    if (c.google) {
      const secrets = await this.box.open(c.google.sealed);
      const cfg = await this.googleConfig();
      ctx.google = { token: google.tokens(cfg, secrets, { f: this.fetch, now: this.now, save: async (x) => { c.google.sealed = await this.box.seal(x); this.store.save(); } }), developerToken: await this.secret(s.google.developerToken), loginCustomerId: s.google.loginCustomerId };
    } else if (s.google.developerToken) ctx.google = { developerToken: await this.secret(s.google.developerToken), token: async () => { throw new InputError('Connect Google under Connections first.', 409); } };
    if (c.meta) ctx.meta = { token: (await this.box.open(c.meta.sealed)).token };
    return ctx;
  }

  /* ------------------------------------------------------------ clients and sources */
  checkClient(b, old = {}) {
    const name = clean(b.name ?? old.name, 80);
    if (!name) throw new InputError('Write the client\'s name.');
    const goal = b.goal ?? old.goal ?? 'leads';
    if (!GOALS[goal]) throw new InputError('Pick what the client\'s ads are for.');
    const currency = String(b.currency ?? old.currency ?? 'USD').toUpperCase();
    if (!CURRENCIES.includes(currency)) throw new InputError(`Pick a currency: ${CURRENCIES.join(', ')}.`);
    const contacts = (Array.isArray(b.contacts) ? b.contacts : String(b.contacts ?? (old.contacts ?? []).join(', ')).split(/[\s,;]+/)).map((x) => x.trim()).filter(Boolean);
    const bad = contacts.find((x) => !emailOk(x));
    if (bad) throw new InputError(`"${bad}" doesn't look like an email address.`);
    if (contacts.length > 10) throw new InputError('Send each report to 10 people at most.');
    return { name, goal, currency, contacts, leadLabel: clean(b.leadLabel ?? old.leadLabel ?? '', 40), leadWord: clean(b.leadWord ?? old.leadWord ?? '', 20), auto: b.auto === undefined ? old.auto ?? true : Boolean(b.auto) };
  }
  addClient(b) { const c = this.store.addClient({ ...this.checkClient(b), shareKey: newSecret(24) }); this.log('ok', c.id, `added ${c.name}`); return c; }
  updateClient(id, b) { return this.store.updateClient(id, this.checkClient(b, this.store.client(id))); }
  removeClient(id) { const c = this.store.client(id); this.store.removeClient(id); this.log('ok', null, `removed ${c.name} and its reports`); }

  addSource(clientId, b) {
    const c = this.store.client(clientId);
    const kind = String(b.kind ?? '');
    if (!SOURCES[kind] || kind === 'csv') throw new InputError('Pick Google Ads, Meta ads or Google Analytics. For a CSV file, upload it.');
    let account;
    try { account = SOURCES[kind].cleanAccount(b.account); } catch (e) { throw new InputError(e.message); }
    if (c.sources.some((s) => s.kind === kind && s.account === account)) throw new InputError('That account is already on this client.');
    const src = { id: newSecret(6), kind, account, name: clean(b.name, 40) || null };
    if (kind === 'meta' && b.leadAction) src.leadAction = clean(b.leadAction, 80);
    c.sources.push(src);
    this.store.save();
    return src;
  }
  removeSource(clientId, sourceId) { const c = this.store.client(clientId); c.sources = c.sources.filter((s) => s.id !== sourceId); this.store.save(); }

  /** Adds a CSV export to a client. Rows for the same months replace the old ones in that file. */
  addCsv(clientId, { name, text, month }) {
    const c = this.store.client(clientId);
    if (String(text ?? '').length > 2e6) throw new InputError('That file is too big. Export a month or two at a time.');
    if (month) { try { monthRange(month); } catch (e) { throw new InputError(e.message); } }
    let got;
    try { got = csv.read(text, { month }); } catch (e) { throw new InputError(e.message); }
    const label = clean(name, 40) || 'CSV file';
    let src = c.sources.find((s) => s.kind === 'csv' && s.name === label);
    if (!src) { src = { id: newSecret(6), kind: 'csv', account: '', name: label, rows: [] }; c.sources.push(src); }
    const months = new Set(got.rows.map((r) => r.date.slice(0, 7)));
    src.rows = src.rows.filter((r) => !months.has(r.date.slice(0, 7))).concat(got.rows).slice(-20000);
    this.store.save();
    return { rows: got.rows.length, skipped: got.skipped, months: [...months].sort(), columns: got.columns };
  }

  /* ------------------------------------------------------------ reports */
  async makeReport(clientId, month, { by = 'you' } = {}) {
    const c = this.store.client(clientId);
    try { monthRange(month); } catch (e) { throw new InputError(e.message); }
    const old = this.store.reportFor(clientId, month);
    if (old?.status === 'sent' && by !== 'you') return old;
    if (!c.sources.length) throw new InputError(`Add a source to ${c.name} first: Google Ads, Meta ads, Google Analytics or a CSV file.`);
    const ctx = await this.context();
    const [now, before] = await Promise.all([pull(c, month, ctx), pull(c, prevOf(month), ctx)]);
    const data = build(c, month, now, before);
    const failed = data.sources.filter((s) => !s.ok);
    for (const s of failed) this.log('error', c.id, `${s.label} for ${monthLabel(month)}: ${s.error}`);
    if (failed.length === data.sources.length) {
      const r = this.store.putReport({ client: c.id, month, status: 'error', data, error: failed.map((s) => `${s.label}: ${s.error}`).join(' '), summary: '', note: old?.note ?? '', shareKey: old?.shareKey ?? newSecret(24) });
      return r;
    }
    let summary = write(data), summaryBy = 'dossier', summaryNote = null;
    if (this.settings.ai) ({ text: summary, by: summaryBy, note: summaryNote } = await aiWrite(data, { client: this.aiClient ?? undefined, model: this.model, log: (l, t) => this.log(l, c.id, t) }));
    const r = this.store.putReport({ client: c.id, month, status: 'ready', data, summary, summaryBy, summaryNote, note: old?.note ?? '', check: check(summary, data), error: failed.length ? `${failed.map((s) => s.label).join(' and ')} couldn't be read, so the report leaves ${failed.length > 1 ? 'them' : 'it'} out.` : null, shareKey: old?.shareKey ?? newSecret(24), approvedAt: null, sentAt: old?.sentAt ?? null });
    this.log('ok', c.id, `made the ${monthLabel(month)} report${by === 'schedule' ? ' on schedule' : ''}`);
    return r;
  }

  editReport(id, b) {
    const r = this.store.report(id);
    const patch = {};
    if (b.summary !== undefined) {
      const s = String(b.summary).trim().slice(0, 3000);
      if (!s) throw new InputError('The summary can\'t be empty.');
      if (s !== r.summary) { patch.summary = s; patch.summaryBy = 'you'; patch.check = check(s, r.data); }
    }
    if (b.note !== undefined) patch.note = String(b.note).trim().slice(0, 1500);
    if (r.status === 'approved' && Object.keys(patch).length) patch.status = 'ready';
    return this.store.updateReport(id, patch);
  }
  rewrite(id) { const r = this.store.report(id); const s = write(r.data); return this.store.updateReport(id, { summary: s, summaryBy: 'dossier', check: check(s, r.data), status: r.status === 'approved' ? 'ready' : r.status }); }
  approve(id, { anyway = false } = {}) {
    const r = this.store.report(id);
    if (r.status === 'error') throw new InputError('This report has no numbers yet. Fix the sources, then make it again.');
    if (r.status === 'sent') throw new InputError('This report was sent already.');
    if (!r.check?.ok && !anyway) throw new InputError(`The summary has numbers the report doesn't show: ${r.check.unknown.join(', ')}. Change them, or approve it anyway.`, 409);
    return this.store.updateReport(id, { status: 'approved', approvedAt: this.store.iso() });
  }
  unapprove(id) { const r = this.store.report(id); if (r.status === 'approved') this.store.updateReport(id, { status: 'ready', approvedAt: null }); return r; }
  link(r) { return `${this.publicUrl || ''}/r/${r.shareKey}`; }

  async send(id) {
    const r = this.store.report(id);
    const c = this.store.client(r.client);
    if (r.status !== 'approved') throw new InputError('Approve the report first. Dossier only sends reports someone has approved.', 409);
    if (!c.contacts.length) throw new InputError(`Add an email address for ${c.name} first, or share the link yourself.`);
    const m = this.settings.mail;
    if (!this.sendFn && !m.host) throw new InputError('Set up sending under Settings first, or share the link yourself.', 409);
    if (!this.publicUrl && !this.sendFn) throw new InputError('Set DOSSIER_PUBLIC_URL first, so the link in the email works.', 409);
    const a = this.settings.agency;
    const w = mail.words({ agency: a.name, clientName: c.name, monthText: monthLabel(r.month), summary: r.summary, note: r.note, link: this.link(r) });
    const msg = { from: m.from || a.replyTo, to: c.contacts, replyTo: a.replyTo || null, ...w, id: `${r.id}.${this.now()}` };
    try {
      if (this.sendFn) await this.sendFn(msg);
      else await mail.send({ host: m.host, port: m.port, user: m.user, pass: await this.secret(m.pass) }, msg);
    } catch (e) {
      this.log('error', c.id, `couldn't send the ${monthLabel(r.month)} report: ${e.message}`);
      throw new InputError(`It didn't send: ${e.message}`, 502);
    }
    this.log('ok', c.id, `sent the ${monthLabel(r.month)} report to ${c.contacts.join(', ')}`);
    return this.store.updateReport(id, { status: 'sent', sentAt: this.store.iso() });
  }

  /** The page a client sees. */
  page(r) { return render(r.data, { agency: this.settings.agency, logo: this.settings.agency.logo, summary: r.summary, note: r.note }); }

  /**
   * Runs the monthly schedule. Call it every few minutes: on the report day, from the hour
   * set, it makes last month's report for each client that doesn't have one; on the send
   * day, it sends the ones someone approved.
   */
  async tick() {
    const s = this.settings.schedule;
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: s.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(this.now())).map((x) => [x.type, x.value]));
    const day = Number(p.day), hour = Number(p.hour);
    const month = lastMonth(this.now(), s.tz);
    const done = { made: 0, sent: 0 };
    if (day > s.day || (day === s.day && hour >= s.hour)) {
      for (const c of this.store.clients.filter((x) => x.auto && x.sources.length)) {
        if (this.store.reportFor(c.id, month)) continue;
        try { await this.makeReport(c.id, month, { by: 'schedule' }); done.made++; } catch (e) { this.log('error', c.id, `couldn't make the ${monthLabel(month)} report: ${e.message}`); }
      }
    }
    if (s.sendDay && (day > s.sendDay || (day === s.sendDay && hour >= s.hour))) {
      for (const r of this.store.reports.filter((x) => x.month === month && x.status === 'approved')) {
        try { await this.send(r.id); done.sent++; } catch { /* logged in send() */ }
      }
    }
    return done;
  }

  /* ------------------------------------------------------------ the dashboard */
  state() {
    const s = this.settings, c = this.store.data.connections;
    return {
      agency: s.agency, schedule: s.schedule, ai: s.ai, publicUrl: this.publicUrl || null,
      google: { clientId: s.google.clientId, clientSecretSet: Boolean(s.google.clientSecret), developerTokenSet: Boolean(s.google.developerToken), loginCustomerId: s.google.loginCustomerId, connected: c.google ? { email: c.google.email, at: c.google.connectedAt } : null },
      meta: { connected: c.meta ? { name: c.meta.name, at: c.meta.connectedAt } : null },
      mail: { host: s.mail.host, port: s.mail.port, user: s.mail.user, from: s.mail.from, passSet: Boolean(s.mail.pass), ready: Boolean(this.sendFn || s.mail.host) },
      lastMonth: lastMonth(this.now(), s.schedule.tz),
      clients: this.store.clients.map((x) => ({ ...x, shareKey: undefined, sources: x.sources.map((src) => ({ id: src.id, kind: src.kind, account: src.account, name: src.name, months: src.rows ? [...new Set(src.rows.map((r) => r.date.slice(0, 7)))].sort() : undefined, rows: src.rows ? src.rows.length : undefined })) })),
      reports: this.store.reports.map((r) => ({ id: r.id, client: r.client, month: r.month, status: r.status, summary: r.summary, summaryBy: r.summaryBy, summaryNote: r.summaryNote ?? null, note: r.note, check: r.check, error: r.error, data: r.data, link: this.link(r), createdAt: r.createdAt, updatedAt: r.updatedAt, approvedAt: r.approvedAt, sentAt: r.sentAt })),
      logs: this.store.data.logs.slice(0, 200),
    };
  }
}

const prevOf = (month) => { const [y, m] = month.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };

/** The dashboard's routes. Returns { status, data } or null. */
async function dashboard(d, method, path, body = {}) {
  let m;
  const ok = (data, status = 200) => ({ status, data });
  const st = (extra = {}) => ok({ ...d.state(), ...extra });
  try {
    if (path === '/api/state' && method === 'GET') return st();
    if (path === '/api/settings' && method === 'POST') { await d.saveSettings(body); return st({ message: 'Saved.' }); }
    if (path === '/api/meta' && method === 'POST') { await d.connectMeta(body.token); return st({ message: 'Meta is connected.' }); }
    if ((m = path.match(/^\/api\/connections\/(google|meta)$/)) && method === 'DELETE') { d.disconnect(m[1]); return st({ message: 'Disconnected.' }); }
    if (path === '/api/clients' && method === 'POST') { const c = d.addClient(body); return st({ client: c.id, message: `Added ${c.name}. Now add where its numbers come from.` }); }
    if ((m = path.match(/^\/api\/clients\/(cl_[a-z0-9]+)$/))) {
      if (method === 'POST') { d.updateClient(m[1], body); return st({ message: 'Saved.' }); }
      if (method === 'DELETE') { d.removeClient(m[1]); return st({ message: 'Removed.' }); }
    }
    if ((m = path.match(/^\/api\/clients\/(cl_[a-z0-9]+)\/sources$/)) && method === 'POST') { d.addSource(m[1], body); return st({ message: 'Added.' }); }
    if ((m = path.match(/^\/api\/clients\/(cl_[a-z0-9]+)\/sources\/([\w-]+)$/)) && method === 'DELETE') { d.removeSource(m[1], m[2]); return st({ message: 'Removed.' }); }
    if ((m = path.match(/^\/api\/clients\/(cl_[a-z0-9]+)\/csv$/)) && method === 'POST') { const r = d.addCsv(m[1], body); return st({ message: `Read ${r.rows} rows for ${r.months.map(monthLabel).join(', ')}${r.skipped ? `, and skipped ${r.skipped} without a date or with totals` : ''}.` }); }
    if ((m = path.match(/^\/api\/clients\/(cl_[a-z0-9]+)\/reports$/)) && method === 'POST') { const r = await d.makeReport(m[1], String(body.month ?? d.state().lastMonth)); return st({ report: r.id, message: r.status === 'error' ? 'Dossier couldn\'t read any numbers for this report.' : 'The report is ready for you to review.' }); }
    if ((m = path.match(/^\/api\/reports\/(rp_[a-z0-9]+)(?:\/(approve|unapprove|send|rewrite))?$/))) {
      if (!m[2] && method === 'POST') { d.editReport(m[1], body); return st({ message: 'Saved.' }); }
      if (m[2] === 'approve' && method === 'POST') { d.approve(m[1], { anyway: Boolean(body.anyway) }); return st({ message: 'Approved.' }); }
      if (m[2] === 'unapprove' && method === 'POST') { d.unapprove(m[1]); return st({ message: 'Back to draft.' }); }
      if (m[2] === 'rewrite' && method === 'POST') { d.rewrite(m[1]); return st({ message: 'Dossier wrote the summary again from the numbers.' }); }
      if (m[2] === 'send' && method === 'POST') { const r = await d.send(m[1]); return st({ message: `Sent to ${d.store.client(r.client).contacts.join(', ')}.` }); }
    }
    if ((m = path.match(/^\/api\/reports\/(rp_[a-z0-9]+)\/page$/)) && method === 'GET') { const r = d.store.report(m[1]); return ok({ html: d.page(r), link: d.link(r) }); }
    if (path === '/api/tick' && method === 'POST') { const r = await d.tick(); return st({ message: `Made ${r.made} reports and sent ${r.sent}.` }); }
    return null;
  } catch (e) {
    if (e instanceof InputError || e.code === 'SETUP' || e.code === 'AUTH') return { status: e.status ?? 400, data: { error: e.message } };
    throw e;
  }
}

return { Dossier, dashboard };
})();
mods["sim"] = (function () {
// Pretend ad platforms, for the demo and the tests. They answer the same requests as
// Google Ads, Meta's Marketing API and Google Analytics, with made-up numbers.

// Campaigns per account. For each month: [spend, impressions, clicks, conversions, revenue].
// Months not listed are made from November with a small, steady change.
const ADS = {
  googleads: {
    1234567890: {
      'Search - Implants': { type: 'SEARCH', '2026-10': [1450, 21000, 980, 31, 0], '2026-11': [1980, 26500, 1310, 58, 0] },
      'Search - Emergency dentist': { type: 'SEARCH', '2026-10': [890, 14200, 720, 15, 0], '2026-11': [950, 15100, 760, 29, 0] },
      'Display - Remarketing': { type: 'DISPLAY', '2026-10': [1421, 182000, 1150, 29, 0], '2026-11': [560, 74000, 410, 9, 0] },
    },
    2345678901: {
      'Shopping - Gift cards': { type: 'SHOPPING', '2026-10': [780, 41000, 1620, 61, 3420], '2026-11': [1210, 58000, 2390, 118, 6930] },
      'Performance Max - Skincare': { type: 'PERFORMANCE_MAX', '2026-10': [1340, 96000, 2210, 74, 4980], '2026-11': [1450, 101000, 2380, 81, 5410] },
      'Search - Brand': { type: 'SEARCH', '2026-10': [310, 6200, 870, 42, 2160], '2026-11': [330, 6500, 910, 44, 2240] },
    },
    3456789012: {
      'Search - Personal injury': { type: 'SEARCH', '2026-10': [2100, 9800, 410, 12, 0], '2026-11': [2240, 10400, 455, 15, 0] },
      'Search - Family law': { type: 'SEARCH', '2026-10': [1180, 7600, 300, 9, 0], '2026-11': [1150, 7300, 296, 8, 0] },
    },
  },
  meta: {
    act_10010010010: { 'Smile makeover - Lead form': { '2026-10': [1200, 88000, 1410, 46, 0], '2026-11': [1340, 92000, 1490, 46, 0] } },
    act_20020020020: {
      'Reels - Free week': { '2026-10': [1020, 118000, 2100, 41, 0], '2026-11': [1240, 131000, 2560, 58, 0] },
      'Stories - Class pass': { '2026-10': [920, 96000, 1540, 45, 0], '2026-11': [872, 90200, 1410, 38, 0] },
    },
    act_30030030030: { 'Holiday gift cards - Advantage+': { '2026-10': [1830, 210000, 3900, 70, 4140], '2026-11': [1450, 172000, 3300, 64, 3620] } },
    act_50050050050: {
      'Local - Weekend pastries': { '2026-10': [240, 31000, 610, 18, 0], '2026-11': [260, 33500, 700, 23, 0] },
      'Local - Custom cakes': { '2026-10': [180, 18000, 290, 6, 0], '2026-11': [200, 19800, 335, 9, 0] },
    },
  },
};
const GA = {
  345678901: { 'Paid Search': [3120, 2410], 'Organic Search': [2860, 2290], Direct: [1340, 1120], 'Paid Social': [980, 860], Referral: [210, 180] },
  456789012: { 'Paid Shopping': [4210, 3380], 'Organic Search': [3010, 2470], 'Paid Social': [2620, 2310], Email: [1180, 820], Direct: [1550, 1290] },
};

const PEOPLE = { 'EAAdemo-agency-token-1234567890': { id: '100200300', name: 'Northpeak Marketing (system user)' } };

/** The numbers for a campaign in a month. */
function monthOf(c, month) {
  if (c[month]) return c[month];
  const [y, m] = month.split('-').map(Number);
  const steps = (y - 2026) * 12 + (m - 11);
  const base = c['2026-11'];
  if (month > '2026-12' || month < '2026-01') return null;
  const f = 1 + steps * 0.04 + (((m * 7) % 5) - 2) * 0.015;
  const part = month === '2026-12' ? 0.7 : 1;
  return base.map((v, i) => (i === 3 ? Math.round(v * f * part) : Math.round(v * f * part * 100) / 100));
}

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** A fetch that answers like the three platforms. calls records every request. */
function platforms({ calls = [] } = {}) {
  return async function fakeFetch(url, opts = {}) {
    const u = new URL(url);
    calls.push({ host: u.host, path: u.pathname, method: opts.method ?? 'GET' });
    if (u.host === 'oauth2.googleapis.com') {
      const p = new URLSearchParams(opts.body);
      if (p.get('grant_type') === 'authorization_code') return json({ access_token: 'ya29.demo', refresh_token: '1//demo-refresh', expires_in: 3599, id_token: `x.${btoa(JSON.stringify({ email: 'reports@northpeak.example' })).replace(/=+$/, '')}.y` });
      return json({ access_token: 'ya29.demo', expires_in: 3599 });
    }
    if (u.host === 'googleads.googleapis.com') {
      const id = u.pathname.split('/')[3];
      const acct = ADS.googleads[id];
      if (!opts.headers?.['developer-token']) return json([{ error: { code: 401, message: 'no developer token', details: [{ errors: [{ errorCode: { authenticationError: 'DEVELOPER_TOKEN_PARAMETER_MISSING' } }] }] } }], 401);
      if (!acct) return json([{ error: { code: 403, message: 'The caller does not have permission', details: [{ errors: [{ errorCode: { authorizationError: 'USER_PERMISSION_DENIED' }, message: 'User doesn\'t have permission to access customer.' }] }] } }], 403);
      const q = JSON.parse(opts.body).query;
      const month = /BETWEEN '(\d{4}-\d{2})/.exec(q)[1];
      const results = Object.entries(acct).map(([name, c]) => { const v = monthOf(c, month); return v && { campaign: { name, advertisingChannelType: c.type }, metrics: { costMicros: String(Math.round(v[0] * 1e6)), impressions: String(v[1]), clicks: String(v[2]), conversions: v[3], conversionsValue: v[4] } }; }).filter(Boolean);
      return json([{ results, fieldMask: 'campaign.name,metrics.costMicros' }]);
    }
    if (u.host === 'graph.facebook.com') {
      const token = u.searchParams.get('access_token');
      if (!PEOPLE[token]) return json({ error: { message: 'Invalid OAuth access token - Cannot parse access token', type: 'OAuthException', code: 190 } }, 400);
      if (u.pathname.endsWith('/me')) return json(PEOPLE[token]);
      const acct = ADS.meta[u.pathname.split('/')[2]];
      if (!acct) return json({ error: { message: '(#200) Ad account owner has NOT grant ads_management or ads_read permission', type: 'OAuthException', code: 200 } }, 400);
      const month = JSON.parse(u.searchParams.get('time_range')).since.slice(0, 7);
      const data = Object.entries(acct).map(([name, c]) => { const v = monthOf(c, month); return v && { campaign_name: name, spend: String(v[0]), impressions: String(v[1]), clicks: String(v[2]), actions: v[3] ? [{ action_type: 'link_click', value: String(v[2]) }, { action_type: v[4] ? 'purchase' : 'lead', value: String(v[3]) }] : [], action_values: v[4] ? [{ action_type: 'purchase', value: String(v[4]) }] : undefined }; }).filter(Boolean);
      return json({ data, paging: {} });
    }
    if (u.host === 'analyticsdata.googleapis.com') {
      const id = /properties\/(\d+)/.exec(u.pathname)[1];
      const p = GA[id];
      if (!p) return json({ error: { code: 403, message: 'User does not have sufficient permissions for this property.', status: 'PERMISSION_DENIED' } }, 403);
      const month = JSON.parse(opts.body).dateRanges[0].startDate.slice(0, 7);
      const f = month === '2026-11' ? 1 : month === '2026-10' ? 0.88 : 0.8;
      return json({ rows: Object.entries(p).map(([ch, [s, us]]) => ({ dimensionValues: [{ value: ch }], metricValues: [{ value: String(Math.round(s * f)) }, { value: String(Math.round(us * f)) }, { value: '0' }, { value: '0' }] })) });
    }
    return json({ error: 'not here' }, 404);
  };
}

const DEMO_META_TOKEN = 'EAAdemo-agency-token-1234567890';

const LINKEDIN = `Campaign Name,Start Date,Total Spent,Impressions,Clicks,Leads
Founders - Business disputes,2026-10-01,980.00,21400,190,6
Founders - Business disputes,2026-11-01,1040.00,22900,214,9
`;

/** Sets up the demo: a made-up agency with five clients, connected to the pretend platforms. */
async function demoSetup(d) {
  await d.saveSettings({ agency: { name: 'Northpeak Marketing', colour: '#0F766E', replyTo: 'hello@northpeak.example' }, schedule: { day: 1, hour: 9, tz: 'America/Toronto', sendDay: null }, google: { clientId: 'demo.apps.googleusercontent.com', clientSecret: 'demo-secret', developerToken: 'demo-developer-token', loginCustomerId: '9876543210' } });
  d.store.data.connections.google = { email: 'reports@northpeak.example', sealed: await d.box.seal({ accessToken: '', refreshToken: '1//demo-refresh', expiresAt: 0 }), connectedAt: d.store.iso() };
  await d.connectMeta(DEMO_META_TOKEN);
  const add = (b, sources) => { const c = d.addClient(b); for (const s of sources) d.addSource(c.id, s); return c; };
  const brightside = add({ name: 'Brightside Dental', goal: 'leads', contacts: 'office@brightside.example' }, [{ kind: 'googleads', account: '123-456-7890' }, { kind: 'meta', account: 'act_10010010010' }, { kind: 'ga4', account: '345678901' }]);
  const forge = add({ name: 'Forge Gym', goal: 'leads', leadLabel: 'Trials booked', leadWord: 'trial', contacts: 'sam@forgegym.example' }, [{ kind: 'meta', account: 'act_20020020020' }]);
  const glow = add({ name: 'Glow Studio', goal: 'sales', contacts: 'ana@glowstudio.example' }, [{ kind: 'googleads', account: '234-567-8901' }, { kind: 'meta', account: 'act_30030030030' }, { kind: 'ga4', account: '456789012' }]);
  const harbor = add({ name: 'Harbor Law', goal: 'leads', leadWord: 'enquiry', leadLabel: 'Enquiries', contacts: 'partners@harborlaw.example' }, [{ kind: 'googleads', account: '345-678-9012' }]);
  d.addCsv(harbor.id, { name: 'LinkedIn Ads', text: LINKEDIN });
  const nook = add({ name: 'Nook Bakery', goal: 'leads', leadLabel: 'Orders', leadWord: 'order', contacts: '' }, [{ kind: 'meta', account: 'act_50050050050' }, { kind: 'meta', account: 'act_99999999999', name: 'Old ad account' }]);
  const month = '2026-11';
  for (const c of [brightside, forge, glow, harbor, nook]) await d.makeReport(c.id, month, { by: 'schedule' });
  const rep = (c) => d.store.reportFor(c.id, month);
  d.editReport(rep(brightside).id, { note: 'Next month we\'re moving budget from Display to Search.' });
  d.editReport(rep(forge).id, { note: 'We\'re testing a second offer in December.' });
  d.editReport(rep(glow).id, { note: 'We\'ll raise the gift-card budget through December.' });
  d.approve(rep(glow).id);
  d.store.updateReport(rep(glow).id, { status: 'sent', sentAt: d.store.iso() });
  d.log('ok', glow.id, 'sent the November 2026 report to ana@glowstudio.example');
  return { brightside, forge, glow, harbor, nook };
}

return { platforms, DEMO_META_TOKEN, demoSetup };
})();
window.DossierEngine = mods;
})();
