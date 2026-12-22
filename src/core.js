// Dossier: clients, their sources, monthly reports, review, sending and the monthly
// schedule, plus the dashboard's routes (shared by the server and the in-browser demo).
import { newSecret, sealer } from './crypto.js';
import { InputError } from './store.js';
import { pull, build, render, GOALS, SOURCES } from './report.js';
import { write, check } from './writer.js';
import { aiWrite } from './ai.js';
import * as csv from './sources/csv.js';
import { lastMonth, monthLabel, monthRange } from './metrics.js';
import * as google from './google.js';
import { request } from './http.js';
import * as mail from './mail.js';

const GRAPH = 'v25.0';
const CURRENCIES = ['USD', 'CAD', 'GBP', 'EUR', 'AUD', 'NZD', 'INR', 'JPY'];
const clean = (s, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const emailOk = (s) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s);

export class Dossier {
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
export async function dashboard(d, method, path, body = {}) {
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
