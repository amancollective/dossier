// A client's monthly report: numbers pulled from each source for the month and the month
// before, the figures the client cares about, and the page the client reads.
import { METRICS, BASE, total, value, change, groupBy, format, formatChange, previousMonth, monthRange, monthLabel, monthName } from './metrics.js';
import * as googleads from './sources/googleads.js';
import * as meta from './sources/meta.js';
import * as ga4 from './sources/ga4.js';
import * as csv from './sources/csv.js';

export const SOURCES = { googleads, meta, ga4, csv };

/** The figures to show, by what the client's ads are for. */
export const GOALS = {
  leads: { label: 'Leads (forms, calls, bookings)', metrics: ['conversions', 'cpl', 'spend', 'clicks', 'ctr'], headline: 'conversions' },
  sales: { label: 'Sales (online shop)', metrics: ['revenue', 'roas', 'spend', 'conversions', 'cpc'], headline: 'revenue' },
  traffic: { label: 'Website visits', metrics: ['sessions', 'users', 'spend', 'clicks', 'cpc'], headline: 'sessions' },
};

export function labelFor(key, client) {
  const one = (client.leadWord || 'lead').toLowerCase();
  if (key === 'conversions') return client.leadLabel || (client.goal === 'sales' ? 'Sales' : 'Leads');
  if (key === 'cpl') return client.goal === 'sales' ? 'Cost per sale' : `Cost per ${one}`;
  if (key === 'convRate') return client.goal === 'sales' ? 'Conversion rate' : `${one[0].toUpperCase()}${one.slice(1)} rate`;
  return METRICS[key]?.label ?? key;
}

/** Pulls rows from every source of a client for a month. Never throws: a source that fails says why. */
export async function pull(client, month, ctx) {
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
export function build(client, month, now, before, { currency = 'USD' } = {}) {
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
export function render(r, { agency = {}, summary = '', note = '', logo = null } = {}) {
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
export function brandCss(agency = {}) {
  const c = /^#[0-9a-f]{6}$/i.test(agency.colour ?? '') ? agency.colour : '#3B2BBF';
  return `:root { --brand: ${c}; }\n`;
}
