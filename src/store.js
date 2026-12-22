// Clients, reports, connections and logs, kept in one JSON file (or in memory, for the demo).
import { newId } from './crypto.js';

export class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const MAX = { logs: 500, reports: 2000 };

export const DEFAULT_SETTINGS = {
  agency: { name: 'Your agency', colour: '#3B2BBF', logo: null, replyTo: '' },
  schedule: { day: 1, hour: 9, tz: 'UTC', sendDay: null },
  ai: false,
  google: { clientId: '', clientSecret: null, developerToken: null, loginCustomerId: '' },
  mail: { host: '', port: 587, user: '', pass: null, from: '' },
};

export class Store {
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
export async function fileStore(dir, opts = {}) {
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
