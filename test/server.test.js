import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server.mjs';
import * as sim from '../src/sim.js';
import { NOW } from './helpers.js';

async function start(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dossier-'));
  const outbox = [];
  const server = await createServer({ env: { DOSSIER_PASSWORD: 'correct horse', DOSSIER_PUBLIC_URL: 'https://reports.example', ...env }, dataDir: dir, log: () => {}, now: () => NOW, fetch: sim.platforms(), sendMail: async (m) => outbox.push(m) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, p, body, headers = {}) => {
    const res = await fetch(base + p, { method, redirect: 'manual', headers: { 'X-Dossier': '1', ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data = text; try { data = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, data, headers: res.headers };
  };
  return { server, base, call, outbox, stop: async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); }, dir };
}

test('sign-in, and changes only from the dashboard', async () => {
  const s = await start();
  assert.equal((await s.call('GET', '/api/state')).status, 401);
  assert.equal((await s.call('POST', '/api/login', { password: 'nope' })).status, 401);
  assert.equal((await s.call('POST', '/api/login', { password: 'correct horse' })).status, 200);
  const st = await s.call('GET', '/api/state');
  assert.equal(st.status, 200);
  assert.equal(st.data.passwordSet, true);
  assert.equal((await s.call('POST', '/api/clients', { name: 'Brightside' }, { 'X-Dossier': '' })).status, 403);
  assert.equal((await s.call('GET', '/health')).status, 200);
  assert.equal((await s.call('GET', '/app/../server.mjs')).status, 404);
  await s.stop();
});

test('connecting Google, then a report that the client opens by its link', async () => {
  const s = await start();
  await s.call('POST', '/api/login', { password: 'correct horse' });
  await s.call('POST', '/api/settings', { google: { clientId: 'abc.apps.googleusercontent.com', clientSecret: 'shh', developerToken: 'dev-token' } });
  const go = await s.call('GET', '/auth/google');
  assert.equal(go.status, 302);
  const to = new URL(go.headers.get('location'));
  assert.equal(to.host, 'accounts.google.com');
  assert.equal(to.searchParams.get('redirect_uri'), 'https://reports.example/auth/google/callback');
  assert.match(to.searchParams.get('scope'), /adwords/);
  assert.match(to.searchParams.get('scope'), /analytics\.readonly/);
  const bad = await s.call('GET', '/auth/google/callback?code=x&state=wrong');
  assert.match(decodeURIComponent(bad.headers.get('location')), /didn't start here/);
  const back = await s.call('GET', `/auth/google/callback?code=abc&state=${to.searchParams.get('state')}`);
  assert.equal(back.headers.get('location'), '/app/#/connections?google=connected');
  const st = (await s.call('GET', '/api/state')).data;
  assert.equal(st.google.connected.email, 'reports@northpeak.example');
  s.server.store.flush();
  const saved = fs.readFileSync(path.join(s.dir, 'dossier.json'), 'utf8');
  assert.equal(saved.includes('1//demo-refresh') || saved.includes('dev-token') || saved.includes('shh'), false, 'tokens are kept sealed');

  const cl = (await s.call('POST', '/api/clients', { name: 'Brightside Dental', contacts: 'office@brightside.example' })).data.client;
  await s.call('POST', `/api/clients/${cl}/sources`, { kind: 'googleads', account: '123-456-7890' });
  const rep = (await s.call('POST', `/api/clients/${cl}/reports`, { month: '2026-11' })).data;
  const link = rep.reports[0].link;
  assert.match(link, /^https:\/\/reports\.example\/r\/[\w-]{24,}$/);
  const p = new URL(link).pathname;
  assert.equal((await s.call('GET', p)).status, 200, 'you can see a draft');
  const anon = await fetch(s.base + p);
  assert.equal(anon.status, 404, 'the client can\'t, until it\'s approved');
  await s.call('POST', `/api/reports/${rep.report}/approve`, {});
  const page = await fetch(s.base + p);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<h1>Brightside Dental<\/h1>/);
  assert.match(html, /Monthly report · November 2026/);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  const css = await (await fetch(`${s.base}${p}/brand.css`)).text();
  assert.match(css, /--brand: #3B2BBF/);
  assert.equal((await fetch(`${s.base}/r/not-a-real-key-at-all-123`)).status, 404);
  const sent = await s.call('POST', `/api/reports/${rep.report}/send`, {});
  assert.match(sent.data.message, /Sent to office@brightside\.example/);
  assert.equal(s.outbox.length, 1);
  await s.stop();
});
