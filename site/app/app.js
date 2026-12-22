/* Dossier's dashboard: reports to review, clients and their sources, connections, and the
   agency's settings. On GitHub Pages (or with #demo) it runs a demo: the same code, with a
   made-up agency, five clients and pretend ad platforms. Nothing is sent. */
(function () {
  'use strict';
  var E = window.DossierEngine;
  if (location.hash.indexOf('#demo') === 0) { try { sessionStorage.setItem('dossier-demo', '1'); } catch (e) { /* private mode */ } history.replaceState(null, '', location.pathname + '#/'); }
  var DEMO = location.hostname.endsWith('github.io') || location.protocol === 'file:' || (function () { try { return sessionStorage.getItem('dossier-demo') === '1'; } catch (e) { return false; } })();
  var S = null, D = null;
  var ui = { busy: false, month: null, draft: {} };
  var STATUS = { ready: 'Ready to review', approved: 'Approved', sent: 'Sent', error: 'Couldn\'t read', none: 'Not made yet' };
  var KINDS = { googleads: 'Google Ads', meta: 'Meta ads', ga4: 'Google Analytics', csv: 'CSV file' };
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v; else if (k === 'class') n.className = v; else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v; else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = Boolean(v); else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
    return n;
  }
  function toast(t) { var x = $('toast'); x.textContent = t; x.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { x.hidden = true; }, 6500); }
  function head(title, acts) { return el('div', { class: 'head' }, [el('h1', { text: title }), el('div', { class: 'acts' }, acts || [])]); }
  function field(label, input, hint) { return el('label', {}, [label, hint ? el('span', { class: 'hint', text: hint }) : null, input]); }
  function ago(iso) { if (!iso) return ''; var s = Math.round((Date.now() - Date.parse(iso)) / 1000); if (s < 60) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago'; return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); }
  function clientOf(id) { return S.clients.filter(function (c) { return c.id === id; })[0] || null; }
  function monthText(m) { return E.metrics.monthLabel(m); }
  function status(s) { return el('span', { class: 'status ' + s, text: STATUS[s] || s }); }

  async function call(method, path, body) {
    var r;
    if (DEMO) {
      r = await E.core.dashboard(D, method, path, body || {});
      if (!r) r = { status: 404, data: { error: 'Not found.' } };
      r = JSON.parse(JSON.stringify(r));
    } else {
      var res = await fetch(path, { method: method, credentials: 'same-origin', headers: Object.assign({ 'X-Dossier': '1' }, body !== undefined ? { 'Content-Type': 'application/json' } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
      var data = {};
      try { data = await res.json(); } catch (e) { /* not JSON */ }
      if (res.status === 401) { showLogin(); throw new Error(data.error || 'Please sign in.'); }
      r = { status: res.status, data: data };
    }
    if (r.status >= 400) { var err = new Error(r.data.error || 'Something went wrong. Try again.'); err.status = r.status; throw err; }
    if (r.data.clients) S = r.data;
    return r.data;
  }
  async function act(method, path, body, done) {
    if (ui.busy) return null;
    ui.busy = true;
    try { var r = await call(method, path, body); var msg = typeof done === 'function' ? done(r) : done || r.message; if (msg) toast(msg); return r; } catch (e) { toast(e.message); return null; } finally { ui.busy = false; render(); }
  }

  /* ------------------------------------------------------------ the demo */
  async function demoSetup() {
    var outbox = [];
    var store = new E.store.Store();
    D = await E.core.Dossier.create({ store: store, secret: 'demo-secret', fetch: E.sim.platforms(), sendMail: async function (m) { outbox.push(m); }, publicUrl: 'https://reports.northpeak.example' });
    D.outbox = outbox;
    await E.sim.demoSetup(D);
    S = D.state();
  }

  /* ------------------------------------------------------------ views */
  function render() {
    if (!S) return;
    $('shell').hidden = false;
    $('demo-bar').hidden = !DEMO;
    var v = (location.hash.replace(/^#\/?/, '').split('?')[0] || 'reports').split('/');
    document.querySelectorAll('[data-nav]').forEach(function (a) { var n = a.getAttribute('data-nav'); a.classList.toggle('on', n === v[0] || (n === 'reports' && v[0] === 'report') || (n === 'clients' && v[0] === 'client')); });
    var main = $('main');
    var keep = document.activeElement && main.contains(document.activeElement) ? document.activeElement.id : null;
    main.textContent = '';
    main.appendChild(v[0] === 'report' && v[1] ? reportPage(v[1]) : v[0] === 'clients' ? clientsPage() : v[0] === 'client' && v[1] ? clientPage(v[1]) : v[0] === 'connections' ? connectionsPage() : v[0] === 'settings' ? settingsPage() : v[0] === 'logs' ? logsPage() : reportsPage());
    if (keep && $(keep)) $(keep).focus();
  }

  function months() { var out = [], m = S.lastMonth; for (var i = 0; i < 6; i++) { out.push(m); m = E.metrics.previousMonth(m); } return out; }

  function reportsPage() {
    var month = ui.month || S.lastMonth;
    var pick = el('select', { 'aria-label': 'Month', onchange: function (e) { ui.month = e.target.value; render(); } }, months().map(function (m) { return el('option', { value: m, selected: m === month, text: monthText(m) }); }));
    var rows = S.clients.map(function (c) { return { c: c, r: S.reports.filter(function (r) { return r.client === c.id && r.month === month; })[0] || null }; });
    var waiting = rows.filter(function (x) { return x.r && x.r.status === 'ready'; }).length;
    return el('div', {}, [
      head('Reports', [el('span', { class: 'month' }, ['Month ', pick])]),
      el('p', { class: 'meta', text: waiting ? waiting + ' of ' + rows.length + ' reports are ready for you to review.' : 'Nothing is waiting for you this month.' }),
      el('div', { class: 'card list' }, rows.length ? rows.map(function (x) {
        var s = x.r ? x.r.status : 'none';
        var lead = x.r && x.r.data && x.r.data.figures[0];
        return el('div', { class: 'item' }, [
          el('div', {}, [el('div', { class: 'what' }, [x.c.name + ' ', status(s)]), el('div', { class: 'meta', text: x.c.sources.map(function (src) { return src.name || KINDS[src.kind]; }).join(', ') || 'No sources yet' })]),
          el('div', { class: 'acts' }, [x.r ? el('a', { class: 'btn' + (s === 'ready' ? ' primary' : ''), href: '#/report/' + x.r.id, text: s === 'ready' ? 'Review' : 'Open' }) : el('button', { class: 'btn', type: 'button', disabled: !x.c.sources.length, text: 'Make it now', onclick: function () { act('POST', '/api/clients/' + x.c.id + '/reports', { month: month }, function (r) { location.hash = '#/report/' + r.report; return r.message; }); } })]),
          x.r && x.r.status !== 'error' ? el('div', { class: 'sum', text: (lead ? lead.label + ' ' + E.metrics.format(lead.key, lead.now, { currency: x.c.currency }) + '. ' : '') + x.r.summary }) : x.r ? el('div', { class: 'sum bad-text', text: x.r.error }) : null,
        ]);
      }) : [el('p', { class: 'meta' }, ['No clients yet. ', el('a', { href: '#/clients', text: 'Add your first client' }), '.'])]),
      el('p', { class: 'meta', text: 'Dossier makes each client\'s report on day ' + S.schedule.day + ' of the month at ' + S.schedule.hour + ':00 (' + S.schedule.tz + '). ' + (S.schedule.sendDay ? 'Approved reports are sent on day ' + S.schedule.sendDay + '.' : 'Approved reports are sent when you press Send.') }),
    ]);
  }

  function reportPage(id) {
    var r = S.reports.filter(function (x) { return x.id === id; })[0];
    if (!r) return el('div', {}, [head('Report'), el('p', { class: 'meta', text: 'That report isn\'t here any more.' })]);
    var c = clientOf(r.client);
    var d = ui.draft[id] || (ui.draft[id] = { summary: r.summary, note: r.note });
    var summary = el('textarea', { id: 'summary', class: 'prose', value: d.summary, oninput: function (e) { d.summary = e.target.value; } });
    var note = el('textarea', { id: 'note', class: 'prose', value: d.note, placeholder: 'For example: Next month we\'re moving budget from Display to Search.', oninput: function (e) { d.note = e.target.value; } });
    var by = r.summaryBy === 'ai' ? 'Written by Claude from the numbers, and checked.' : r.summaryBy === 'you' ? 'Edited by you.' : 'Written by Dossier from the numbers.';
    var changed = function () { return d.summary !== r.summary || d.note !== r.note; };
    var save = function (then) { return act('POST', '/api/reports/' + id, { summary: d.summary, note: d.note }, then || 'Saved.'); };
    var preview = el('div', { class: 'preview', id: 'preview' });
    var panel = el('div', { class: 'card side-panel stack' }, [
      el('div', { class: 'row' }, [el('h2', { text: c.name + ', ' + monthText(r.month) }), status(r.status)]),
      r.error ? el('div', { class: r.status === 'error' ? 'error-box' : 'note', text: r.error }) : null,
      r.status !== 'error' ? field('Summary', summary, by) : null,
      r.summaryNote ? el('p', { class: 'meta', text: r.summaryNote }) : null,
      r.status !== 'error' ? (r.check && r.check.ok ? el('div', { class: 'check ok', text: 'Every number in the summary is in the report.' }) : el('div', { class: 'check bad', text: 'These numbers aren\'t in the report: ' + (r.check ? r.check.unknown.join(', ') : '') + '. Check them before you approve.' })) : null,
      r.status !== 'error' ? field('Your line', note, 'Shown under the summary. What you\'re doing next, in your words.') : null,
      el('div', { class: 'acts' }, r.status === 'error' ? [el('button', { class: 'btn primary', type: 'button', text: 'Try again', onclick: function () { act('POST', '/api/clients/' + c.id + '/reports', { month: r.month }); } }), el('a', { class: 'btn', href: '#/client/' + c.id, text: 'Fix the sources' })] : [
        el('button', { class: 'btn', type: 'button', text: 'Save', onclick: function () { save(); } }),
        el('button', { class: 'btn', type: 'button', text: 'Write it again', title: 'Dossier writes the summary again from the numbers', onclick: function () { delete ui.draft[id]; act('POST', '/api/reports/' + id + '/rewrite', {}); } }),
        el('button', { class: 'btn', type: 'button', text: 'Pull the numbers again', onclick: function () { delete ui.draft[id]; act('POST', '/api/clients/' + c.id + '/reports', { month: r.month }); } }),
      ]),
      r.status === 'ready' ? el('div', { class: 'acts' }, [el('button', { class: 'btn primary', type: 'button', text: 'Approve', onclick: async function () {
        if (changed()) { var ok = await save(false); if (!ok) return; }
        var cur = S.reports.filter(function (x) { return x.id === id; })[0];
        if (cur.check && !cur.check.ok && !window.confirm('The summary has numbers the report doesn\'t show: ' + cur.check.unknown.join(', ') + '. Approve it anyway?')) return;
        act('POST', '/api/reports/' + id + '/approve', { anyway: true }, c.contacts.length ? 'Approved. Send it when you\'re ready, or share the link.' : 'Approved. Share the link with ' + c.name + ', or add their email address to send it.');
      } })]) : null,
      r.status === 'approved' ? el('div', { class: 'acts' }, [
        el('button', { class: 'btn primary', type: 'button', disabled: !c.contacts.length, text: c.contacts.length ? 'Send to ' + c.contacts.join(', ') : 'No email address yet', onclick: function () { act('POST', '/api/reports/' + id + '/send', {}, function (x) { return DEMO ? x.message + ' (In the demo, no email is sent.)' : x.message; }); } }),
        el('button', { class: 'btn', type: 'button', text: 'Back to draft', onclick: function () { act('POST', '/api/reports/' + id + '/unapprove', {}); } }),
      ]) : null,
      r.status === 'approved' || r.status === 'sent' ? el('p', { class: 'meta' }, ['The client\'s link: ', el('code', { text: r.link })]) : null,
      r.status === 'sent' ? el('p', { class: 'meta', text: 'Sent ' + ago(r.sentAt) + ' to ' + c.contacts.join(', ') + '.' }) : null,
    ]);
    if (r.status !== 'error') {
      var draft = Object.assign({}, r.data);
      var html = E.report.render(draft, { agency: S.agency, logo: S.agency.logo, summary: d.summary, note: d.note });
      preview.innerHTML = html; // Built by Dossier's own render(), which escapes every value.
      preview.style.setProperty('--brand', S.agency.colour);
      var refresh = function () { var a = E.report.render(draft, { agency: S.agency, logo: S.agency.logo, summary: d.summary, note: d.note }); preview.innerHTML = a; };
      summary.addEventListener('input', refresh); note.addEventListener('input', refresh);
    }
    return el('div', {}, [head('Review', [el('a', { class: 'btn', href: '#/reports', text: 'All reports' })]), el('div', { class: 'review' }, [panel, r.status !== 'error' ? preview : el('div', {})])]);
  }

  function clientsPage() {
    var name = el('input', { id: 'new-client', placeholder: 'Client name', required: true });
    var goal = el('select', {}, Object.keys(E.report.GOALS).map(function (k) { return el('option', { value: k, text: E.report.GOALS[k].label }); }));
    return el('div', {}, [
      head('Clients'),
      el('div', { class: 'card list' }, S.clients.length ? S.clients.map(function (c) {
        return el('div', { class: 'item' }, [el('div', {}, [el('div', { class: 'what', text: c.name }), el('div', { class: 'meta', text: E.report.GOALS[c.goal].label + ' · ' + (c.sources.length ? c.sources.map(function (s) { return s.name || KINDS[s.kind]; }).join(', ') : 'no sources yet') + (c.contacts.length ? ' · sends to ' + c.contacts.join(', ') : '') })]), el('a', { class: 'btn', href: '#/client/' + c.id, text: 'Set up' })]);
      }) : [el('p', { class: 'meta', text: 'No clients yet.' })]),
      el('form', { class: 'card inline', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/clients', { name: name.value, goal: goal.value }, function (r) { location.hash = '#/client/' + r.client; return r.message; }); } }, [name, goal, el('button', { class: 'btn primary', type: 'submit', text: 'Add a client' })]),
    ]);
  }

  function clientPage(id) {
    var c = clientOf(id);
    if (!c) return el('div', {}, [head('Client'), el('p', { class: 'meta', text: 'That client isn\'t here any more.' })]);
    var f = {
      name: el('input', { value: c.name }), goal: el('select', {}, Object.keys(E.report.GOALS).map(function (k) { return el('option', { value: k, selected: c.goal === k, text: E.report.GOALS[k].label }); })),
      currency: el('select', {}, ['USD', 'CAD', 'GBP', 'EUR', 'AUD', 'NZD', 'INR', 'JPY'].map(function (k) { return el('option', { value: k, selected: c.currency === k, text: k }); })),
      contacts: el('input', { value: c.contacts.join(', '), placeholder: 'name@client.example, another@client.example', type: 'text' }),
      leadLabel: el('input', { value: c.leadLabel || '', placeholder: 'Leads' }), leadWord: el('input', { value: c.leadWord || '', placeholder: 'lead' }),
      auto: el('input', { type: 'checkbox', checked: c.auto }),
    };
    var kind = el('select', {}, ['googleads', 'meta', 'ga4'].map(function (k) { return el('option', { value: k, text: KINDS[k] }); }));
    var account = el('input', { placeholder: 'Customer id, ad account id or property id' });
    var hint = el('p', { class: 'meta', text: 'Google Ads: the customer id, such as 123-456-7890. Meta: the ad account id, such as act_1234567890. Google Analytics: the property id, such as 345678901.' });
    var file = el('input', { type: 'file', accept: '.csv,text/csv' });
    var csvName = el('input', { placeholder: 'LinkedIn Ads', value: '' });
    var csvMonth = el('select', {}, [el('option', { value: '', text: 'From the file\'s dates' })].concat(months().map(function (m) { return el('option', { value: m, text: monthText(m) }); })));
    return el('div', {}, [
      head(c.name, [el('a', { class: 'btn', href: '#/clients', text: 'All clients' })]),
      el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/clients/' + c.id, { name: f.name.value, goal: f.goal.value, currency: f.currency.value, contacts: f.contacts.value, leadLabel: f.leadLabel.value, leadWord: f.leadWord.value, auto: f.auto.checked }); } }, [
        el('div', { class: 'two-col' }, [field('Name', f.name), field('What their ads are for', f.goal, 'This picks the figures in the report.')]),
        el('div', { class: 'two-col' }, [field('Their word for a lead (optional)', f.leadLabel, 'Such as Trials booked, Calls or Enquiries.'), field('One of them is a…', f.leadWord, 'Such as trial, for "Cost per trial".')]),
        el('div', { class: 'two-col' }, [field('Currency', f.currency, 'The currency of their ad accounts.'), field('Send reports to', f.contacts, 'Email addresses, with commas.')]),
        el('label', { class: 'check' }, [f.auto, 'Make this client\'s report on the schedule']),
        el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })]),
      ]),
      el('div', { class: 'card' }, [
        el('h2', { text: 'Where the numbers come from' }),
        c.sources.length ? el('div', {}, c.sources.map(function (s) { return el('div', { class: 'src' }, [el('div', {}, [el('b', { text: s.name || KINDS[s.kind] }), ' ', el('span', { class: 'meta', text: s.kind === 'csv' ? s.rows + ' rows, for ' + (s.months || []).map(monthText).join(', ') : KINDS[s.kind] + ' · ' + s.account })]), el('button', { class: 'btn small danger', type: 'button', text: 'Remove', onclick: function () { act('DELETE', '/api/clients/' + c.id + '/sources/' + s.id); } })]); })) : el('p', { class: 'meta', text: 'Nothing yet. Add an ad account or upload a CSV export.' }),
        el('form', { class: 'inline', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/clients/' + c.id + '/sources', { kind: kind.value, account: account.value }, function () { account.value = ''; return 'Added.'; }); } }, [kind, account, el('button', { class: 'btn', type: 'submit', text: 'Add' })]),
        hint,
        el('h3', { text: 'Or upload a CSV export' }),
        el('form', { class: 'inline', onsubmit: function (e) {
          e.preventDefault();
          var fl = file.files && file.files[0];
          if (!fl) { toast('Pick a CSV file first.'); return; }
          if (fl.size > 2e6) { toast('That file is too big. Export a month or two at a time.'); return; }
          fl.text().then(function (text) { act('POST', '/api/clients/' + c.id + '/csv', { name: csvName.value || fl.name.replace(/\.csv$/i, ''), text: text, month: csvMonth.value || undefined }); });
        } }, [file, csvName, csvMonth, el('button', { class: 'btn', type: 'submit', text: 'Upload' })]),
        el('p', { class: 'meta', text: 'For platforms Dossier doesn\'t connect to yet, such as LinkedIn or TikTok. Dossier reads columns like Campaign, Spend (or Cost), Impressions, Clicks, Leads (or Results) and Revenue.' }),
      ]),
      el('div', { class: 'card' }, [el('h2', { text: 'Remove this client' }), el('p', { class: 'meta', text: 'This deletes the client and all their reports from Dossier. Links you sent stop working.' }), el('button', { class: 'btn danger', type: 'button', text: 'Remove ' + c.name, onclick: function () { if (window.confirm('Remove ' + c.name + ' and all their reports?')) act('DELETE', '/api/clients/' + c.id, undefined, function () { location.hash = '#/clients'; return 'Removed.'; }); } })]),
    ]);
  }

  function connectionsPage() {
    var g = S.google, q = new URLSearchParams((location.hash.split('?')[1] || ''));
    var gf = { clientId: el('input', { value: g.clientId, placeholder: '…apps.googleusercontent.com' }), clientSecret: el('input', { type: 'password', autocomplete: 'off', placeholder: g.clientSecretSet ? 'Saved. Paste a new one to change it.' : 'Client secret' }), developerToken: el('input', { type: 'password', autocomplete: 'off', placeholder: g.developerTokenSet ? 'Saved. Paste a new one to change it.' : 'Developer token' }), login: el('input', { value: g.loginCustomerId || '', placeholder: '123-456-7890', class: 'w140' }) };
    var metaToken = el('input', { type: 'password', autocomplete: 'off', placeholder: 'Access token' });
    var m = S.mail;
    var mf = { host: el('input', { value: m.host, placeholder: 'smtp.yourcompany.com' }), port: el('input', { value: String(m.port), class: 'w90', inputmode: 'numeric' }), user: el('input', { value: m.user, autocomplete: 'off' }), pass: el('input', { type: 'password', autocomplete: 'off', placeholder: m.passSet ? 'Saved' : 'Password' }), from: el('input', { value: m.from, placeholder: 'Northpeak Reports <reports@northpeak.example>' }) };
    var ai = el('input', { type: 'checkbox', checked: S.ai });
    return el('div', {}, [
      head('Connections'),
      q.get('error') ? el('div', { class: 'card error-box', text: q.get('error') }) : q.get('google') === 'connected' ? el('div', { class: 'card check ok', text: 'Google is connected.' }) : null,
      el('div', { class: 'card stack' }, [
        el('div', { class: 'row' }, [el('h2', { text: 'Google Ads and Google Analytics' }), g.connected ? el('span', { class: 'status sent', text: 'Connected' + (g.connected.email ? ' as ' + g.connected.email : '') }) : el('span', { class: 'status none', text: 'Not connected' })]),
        el('p', { class: 'meta', text: 'Make an OAuth client in Google Cloud (a web application), with ' + (S.publicUrl || 'your Dossier address') + '/auth/google/callback as its redirect address. Google Ads also needs a developer token from your manager account\'s API Center, which Google has to approve before it works on real accounts.' }),
        el('form', { class: 'stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/settings', { google: { clientId: gf.clientId.value, clientSecret: gf.clientSecret.value || undefined, developerToken: gf.developerToken.value || undefined, loginCustomerId: gf.login.value } }); } }, [
          el('div', { class: 'two-col' }, [field('Client id', gf.clientId), field('Client secret', gf.clientSecret)]),
          el('div', { class: 'two-col' }, [field('Developer token', gf.developerToken), field('Manager account id (optional)', gf.login, 'If you reach clients\' accounts through your manager account.')]),
          el('div', { class: 'acts' }, [el('button', { class: 'btn', type: 'submit', text: 'Save' }), el('button', { class: 'btn primary', type: 'button', text: g.connected ? 'Connect again' : 'Connect Google', onclick: function () { if (DEMO) { toast('In the demo, Google is connected already.'); return; } location.href = '/auth/google'; } }), g.connected ? el('button', { class: 'btn danger', type: 'button', text: 'Disconnect', onclick: function () { act('DELETE', '/api/connections/google'); } }) : null]),
        ]),
      ]),
      el('div', { class: 'card stack' }, [
        el('div', { class: 'row' }, [el('h2', { text: 'Meta ads' }), S.meta.connected ? el('span', { class: 'status sent', text: 'Connected as ' + S.meta.connected.name }) : el('span', { class: 'status none', text: 'Not connected' })]),
        el('p', { class: 'meta', text: 'In Meta Business Settings, make a system user, give it your clients\' ad accounts, and make a token with the ads_read permission. Paste it here.' }),
        el('form', { class: 'inline', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/meta', { token: metaToken.value }, function () { metaToken.value = ''; return 'Meta is connected.'; }); } }, [metaToken, el('button', { class: 'btn primary', type: 'submit', text: 'Connect Meta' }), S.meta.connected ? el('button', { class: 'btn danger', type: 'button', text: 'Disconnect', onclick: function () { act('DELETE', '/api/connections/meta'); } }) : null]),
      ]),
      el('div', { class: 'card stack' }, [
        el('h2', { text: 'Summaries by Claude (optional)' }),
        el('p', { class: 'meta', text: (DEMO ? 'The demo doesn\'t call Claude. ' : (S.aiKeySet ? 'ANTHROPIC_API_KEY and DOSSIER_AI_MODEL are set. ' : 'Set ANTHROPIC_API_KEY and DOSSIER_AI_MODEL on the server, and run npm install, to use this. ')) + 'When it\'s on, Claude writes each summary from the report\'s numbers. Dossier checks every number Claude uses, and writes its own summary when one doesn\'t match. Without it, Dossier writes the summary itself.' }),
        el('label', { class: 'check' }, [ai, 'Let Claude write the summaries']),
        el('div', {}, [el('button', { class: 'btn', type: 'button', text: 'Save', onclick: function () { act('POST', '/api/settings', { ai: ai.checked }); } })]),
      ]),
      el('div', { class: 'card stack' }, [
        el('h2', { text: 'Sending email' }),
        el('p', { class: 'meta', text: DEMO ? 'The demo doesn\'t send email.' : 'Dossier sends each approved report through your own mail server, with a link to the report.' }),
        el('form', { class: 'stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/settings', { mail: { host: mf.host.value, port: mf.port.value, user: mf.user.value, pass: mf.pass.value || undefined, from: mf.from.value } }); } }, [
          el('div', { class: 'inline' }, [field('Mail server', mf.host), field('Port', mf.port)]),
          el('div', { class: 'two-col' }, [field('User name', mf.user), field('Password', mf.pass)]),
          field('From', mf.from),
          el('div', {}, [el('button', { class: 'btn', type: 'submit', text: 'Save' })]),
        ]),
      ]),
    ]);
  }

  function settingsPage() {
    var a = S.agency, s = S.schedule;
    var f = { name: el('input', { value: a.name }), colour: el('input', { type: 'color', value: a.colour, class: 'swatch' }), replyTo: el('input', { value: a.replyTo || '', placeholder: 'hello@youragency.example' }), logo: el('input', { type: 'file', accept: 'image/png,image/jpeg,image/svg+xml,image/webp' }), day: el('input', { value: String(s.day), class: 'w90', inputmode: 'numeric' }), hour: el('input', { value: String(s.hour), class: 'w90', inputmode: 'numeric' }), tz: el('input', { value: s.tz }), sendDay: el('input', { value: s.sendDay ? String(s.sendDay) : '', class: 'w90', inputmode: 'numeric', placeholder: 'none' }) };
    var logoData = a.logo;
    f.logo.addEventListener('change', function () { var fl = f.logo.files[0]; if (!fl) return; if (fl.size > 200000) { toast('Use a logo under 200 KB.'); return; } var rd = new FileReader(); rd.onload = function () { logoData = rd.result; toast('Logo ready. Press Save.'); }; rd.readAsDataURL(fl); });
    return el('div', {}, [
      head('Agency and schedule'),
      el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/settings', { agency: { name: f.name.value, colour: f.colour.value.toUpperCase(), replyTo: f.replyTo.value, logo: logoData } }); } }, [
        el('h2', { text: 'Your branding' }),
        el('div', { class: 'two-col' }, [field('Agency name', f.name, 'On every report, and in the email.'), field('Replies go to', f.replyTo)]),
        el('div', { class: 'inline' }, [field('Colour', f.colour), field('Logo', f.logo, 'PNG, JPEG, WebP or SVG, under 200 KB.')]),
        a.logo ? el('div', { class: 'acts' }, [el('img', { src: a.logo, alt: 'Your logo', class: 'r-logo' }), el('button', { class: 'btn small', type: 'button', text: 'Remove the logo', onclick: function () { act('POST', '/api/settings', { agency: { name: a.name, colour: a.colour, replyTo: a.replyTo, logo: null } }); } })]) : null,
        el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })]),
      ]),
      el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/settings', { schedule: { day: f.day.value, hour: f.hour.value, tz: f.tz.value, sendDay: f.sendDay.value || null } }); } }, [
        el('h2', { text: 'The monthly schedule' }),
        el('div', { class: 'inline' }, [field('Make reports on day', f.day), field('At hour', f.hour, '0 to 23'), field('Time zone', f.tz)]),
        field('Send approved reports on day', f.sendDay, 'Leave it empty to send each one only when you press Send. Reports nobody approved are never sent.'),
        el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })]),
      ]),
    ]);
  }

  function logsPage() {
    return el('div', {}, [head('Logs'), el('div', { class: 'card table-wrap' }, [S.logs.length ? el('table', {}, [el('tbody', {}, S.logs.map(function (l) { var c = l.client ? clientOf(l.client) : null; return el('tr', {}, [el('td', { class: 'meta', text: ago(l.at) }), el('td', {}, [el('span', { class: 'badge ' + (l.level === 'ok' ? 'ok' : l.level === 'error' ? 'bad' : 'wait'), text: l.level })]), el('td', { text: (c ? c.name + ': ' : '') + l.text })]); }))]) : el('p', { class: 'meta', text: 'Nothing yet.' })])]);
  }

  /* ------------------------------------------------------------ start */
  function showLogin() { $('shell').hidden = true; $('login').hidden = false; $('login-password').focus(); }
  $('login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dossier': '1' }, body: JSON.stringify({ password: $('login-password').value }) });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) { $('login-error').textContent = data.error || 'That didn\'t work.'; return; }
    $('login').hidden = true;
    start();
  });
  window.addEventListener('hashchange', function () { render(); $('main').focus(); });
  async function start() {
    try {
      if (DEMO) await demoSetup(); else await call('GET', '/api/state');
      render();
    } catch (e) { if (!$('login').hidden) return; toast(e.message); }
  }
  start();
})();
