import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demo, fakeClaude, NOW } from './helpers.js';
import { aiWrite } from '../src/ai.js';
import { dashboard } from '../src/core.js';

test('reports from Google Ads, Meta ads and Google Analytics', async () => {
  const { d, c, calls } = await demo();
  const r = d.store.reportFor(c.brightside.id, '2026-11');
  assert.equal(r.status, 'ready');
  const fig = Object.fromEntries(r.data.figures.map((f) => [f.key, f]));
  assert.equal(fig.conversions.now, 142);
  assert.equal(fig.conversions.before, 121);
  assert.equal(fig.spend.now, 4830, 'Google\'s cost in micros, plus Meta\'s spend');
  assert.equal(r.data.campaigns.length, 4);
  assert.equal(r.data.channels[0].name, 'Paid Search', 'Google Analytics channels, most visits first');
  assert.match(r.summary, /^Leads rose 17% to 142, mostly from the "Search - Implants" campaign\./);
  const ads = calls.find((x) => x.host === 'googleads.googleapis.com');
  assert.equal(ads.path, '/v26/customers/1234567890/googleAds:searchStream');
  assert.ok(calls.some((x) => x.host === 'graph.facebook.com' && x.path === '/v25.0/act_10010010010/insights'));
  const sales = d.store.reportFor(c.glow.id, '2026-11');
  assert.equal(sales.data.figures[0].key, 'revenue');
  assert.match(sales.summary, /Return on ad spend rose from 3\.5× to 4\.1×/);
  const forge = d.store.reportFor(c.forge.id, '2026-11');
  assert.equal(forge.data.figures[0].label, 'Trials booked', 'the client\'s own word for a lead');
  assert.equal(forge.data.figures[1].label, 'Cost per trial');
});

test('a source that fails is left out, and says why', async () => {
  const { d, c } = await demo();
  const r = d.store.reportFor(c.nook.id, '2026-11');
  assert.equal(r.status, 'ready');
  assert.match(r.error, /Old ad account couldn't be read/);
  assert.match(d.store.data.logs.find((l) => l.level === 'error').text, /ads_read permission/);
  const only = d.addClient({ name: 'Nowhere Co' });
  d.addSource(only.id, { kind: 'googleads', account: '999-999-9999' });
  const bad = await d.makeReport(only.id, '2026-11');
  assert.equal(bad.status, 'error');
  assert.match(bad.error, /can't see this Google Ads account/);
  assert.throws(() => d.approve(bad.id), /no numbers yet/);
  assert.throws(() => d.addSource(only.id, { kind: 'googleads', account: '12345' }), /10 digits/);
  assert.throws(() => d.addSource(only.id, { kind: 'ga4', account: 'G-ABC123' }), /isn't the G- measurement id/);
});

test('without an approved developer token, Google Ads says what to do', async () => {
  const { d } = await demo({ empty: true });
  const f = d.fetch;
  d.fetch = async (url, o) => (String(url).includes('googleads') ? new Response(JSON.stringify([{ error: { code: 403, details: [{ errors: [{ errorCode: { authorizationError: 'DEVELOPER_TOKEN_NOT_APPROVED' } }] }] } }]), { status: 403 }) : f(url, o));
  await d.saveSettings({ google: { clientId: 'x', clientSecret: 'y', developerToken: 'z' } });
  d.store.data.connections.google = { sealed: await d.box.seal({ refreshToken: 'r', accessToken: '', expiresAt: 0 }) };
  const cl = d.addClient({ name: 'Test' });
  d.addSource(cl.id, { kind: 'googleads', account: '123-456-7890' });
  const r = await d.makeReport(cl.id, '2026-11');
  assert.match(r.error, /hasn't approved your developer token/);
});

test('review: edits, the number check, approval and sending', async () => {
  const { d, c, outbox } = await demo();
  const r = d.store.reportFor(c.brightside.id, '2026-11');
  await assert.rejects(d.send(r.id), /Approve the report first/);
  d.editReport(r.id, { summary: 'Leads rose 25% to 142.' });
  assert.equal(d.store.report(r.id).summaryBy, 'you');
  assert.deepEqual(d.store.report(r.id).check.unknown, ['25%']);
  assert.throws(() => d.approve(r.id), /numbers the report doesn't show: 25%/);
  d.approve(r.id, { anyway: true });
  d.editReport(r.id, { note: 'See you on the 9th.' });
  assert.equal(d.store.report(r.id).status, 'ready', 'a change after approval needs approving again');
  d.rewrite(r.id);
  d.approve(r.id);
  await d.send(r.id);
  assert.equal(d.store.report(r.id).status, 'sent');
  assert.equal(outbox.length, 1);
  assert.deepEqual(outbox[0].to, ['office@brightside.example']);
  assert.equal(outbox[0].subject, 'Brightside Dental: your November 2026 marketing report');
  assert.match(outbox[0].text, /https:\/\/reports\.northpeak\.example\/r\/[\w-]{24,}/);
  assert.equal(outbox[0].replyTo, 'hello@northpeak.example');
  const nook = d.store.reportFor(c.nook.id, '2026-11');
  d.approve(nook.id);
  await assert.rejects(d.send(nook.id), /Add an email address for Nook Bakery/);
});

test('the monthly schedule makes reports, and sends only approved ones', async () => {
  const { d, c, outbox, clock } = await demo();
  await d.saveSettings({ schedule: { day: 1, hour: 9, tz: 'America/Toronto', sendDay: 3 } });
  clock.t = Date.parse('2027-01-01T13:00:00Z'); // 8 AM in Toronto
  assert.deepEqual(await d.tick(), { made: 0, sent: 0 });
  clock.t = Date.parse('2027-01-01T14:30:00Z');
  assert.deepEqual(await d.tick(), { made: 5, sent: 0 }, 'December reports for the five clients');
  assert.deepEqual(await d.tick(), { made: 0, sent: 0 }, 'not twice');
  const dec = d.store.reportFor(c.forge.id, '2026-12');
  assert.equal(dec.status, 'ready');
  d.approve(dec.id);
  clock.t = Date.parse('2027-01-03T14:30:00Z');
  assert.deepEqual(await d.tick(), { made: 0, sent: 1 });
  assert.equal(outbox.length, 1);
  assert.equal(d.store.reportFor(c.brightside.id, '2026-12').status, 'ready', 'not approved, so not sent');
});

test('summaries by Claude are checked, and Dossier writes its own when one fails', async () => {
  const { d, c } = await demo();
  const data = d.store.reportFor(c.brightside.id, '2026-11').data;
  const good = fakeClaude(['Leads rose 17% to 142, mostly from Search - Implants, and cost per lead fell from $41.00 to $34.01.']);
  const a = await aiWrite(data, { client: good, model: 'claude-test' });
  assert.equal(a.by, 'ai');
  const req = good.requests[0];
  assert.equal(req.model, 'claude-test');
  assert.deepEqual(req.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(req.fallbacks, 'default');
  assert.deepEqual(req.output_config, { effort: 'low' });
  assert.equal(req.thinking, undefined);
  assert.match(req.messages[0].content, /"thisMonth": "142"/);
  const fixed = fakeClaude(['Leads jumped 20% to 150.', 'Leads rose 17% to 142.']);
  assert.equal((await aiWrite(data, { client: fixed, model: 'claude-test' })).text, 'Leads rose 17% to 142.');
  assert.match(fixed.requests[1].messages[0].content, /aren't in the data \(20%, 150\)/);
  const wrong = await aiWrite(data, { client: fakeClaude(['Leads jumped 20% to 150.']), model: 'claude-test' });
  assert.equal(wrong.by, 'dossier');
  assert.match(wrong.note, /numbers that aren't in the report/);
  assert.equal((await aiWrite(data, { client: fakeClaude(['refusal']), model: 'claude-test' })).by, 'dossier');
  const down = await aiWrite(data, { client: fakeClaude([Object.assign(new Error('Overloaded'), { status: 529 })]), model: 'claude-test' });
  assert.match((await aiWrite(data, { client: good })).note, /Set DOSSIER_AI_MODEL/);
  assert.match(down.note, /529 Overloaded/);
});

test('with AI on, reports use Claude\'s summary', async () => {
  const claude = fakeClaude(['Trial bookings rose 12% to 96, led by Reels - Free week.']);
  const { d, c } = await demo({ empty: true, ai: claude });
  const sim = await import('../src/sim.js');
  const cs = await sim.demoSetup(d);
  await d.saveSettings({ ai: true });
  const r = await d.makeReport(cs.forge.id, '2026-11');
  assert.equal(r.summaryBy, 'ai');
  assert.match(r.summary, /^Trial bookings rose 12%/);
  assert.equal(c, null);
});

test('the dashboard\'s routes', async () => {
  const { d, c } = await demo();
  const st = await dashboard(d, 'GET', '/api/state');
  assert.equal(st.data.clients.length, 5);
  assert.equal(st.data.clients[0].shareKey, undefined, 'no keys in the dashboard');
  assert.equal(st.data.google.developerTokenSet, true);
  assert.equal(JSON.stringify(st.data).includes('demo-developer-token'), false, 'secrets stay sealed');
  const csv = await dashboard(d, 'POST', `/api/clients/${c.forge.id}/csv`, { name: 'TikTok', text: 'Campaign,Cost,Conversions\nSpring,300,12', month: '2026-11' });
  assert.match(csv.data.message, /Read 1 rows for November 2026/);
  const made = await dashboard(d, 'POST', `/api/clients/${c.forge.id}/reports`, { month: '2026-11' });
  assert.equal(made.status, 200);
  const fig = d.store.reportFor(c.forge.id, '2026-11').data.figures[0];
  assert.equal(fig.now, 108, 'the TikTok file is added in');
  assert.equal((await dashboard(d, 'POST', '/api/clients', { name: '' })).status, 400);
  assert.equal((await dashboard(d, 'POST', '/api/settings', { agency: { name: 'X', colour: 'red' } })).data.error, 'Write the colour like #3B2BBF.');
  const page = await dashboard(d, 'GET', `/api/reports/${made.data.report}/page`);
  assert.match(page.data.html, /<h1>Forge Gym<\/h1>/);
  assert.doesNotMatch(page.data.html, /style="/, 'no inline styles, for the page\'s CSP');
  assert.equal(NOW > 0, true);
});
