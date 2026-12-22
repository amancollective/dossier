import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/metrics.js';
import * as csv from '../src/sources/csv.js';
import { write, check } from '../src/writer.js';
import { build } from '../src/report.js';

test('figures, changes and how they are written', () => {
  const t = M.total([{ spend: '4,830', conversions: 142, clicks: 3970, impressions: 200000 }, { spend: 0 }]);
  assert.equal(M.format('cpl', M.value('cpl', t)), '$34.01');
  assert.equal(M.format('spend', t.spend, { currency: 'GBP' }), '£4,830');
  assert.equal(M.format('spend', 99.5, { currency: 'CHF' }), '99.50 CHF');
  assert.equal(M.format('ctr', M.value('ctr', t)), '2.0%');
  assert.equal(M.value('cpl', M.total([{ spend: 10 }])), null, 'no leads, no cost per lead');
  const ch = M.change('cpl', 34, 41);
  assert.equal(ch.good, true, 'a lower cost per lead is good');
  assert.equal(M.formatChange('cpl', ch), '-17%');
  assert.equal(M.formatChange('roas', M.change('roas', 4.1, 3.5)), '+0.6');
  assert.equal(M.change('spend', 10, 5).good, null, 'spend going up is neither good nor bad');
  assert.deepEqual(M.monthRange('2028-02'), { since: '2028-02-01', until: '2028-02-29' });
  assert.equal(M.previousMonth('2027-01'), '2026-12');
  assert.equal(M.lastMonth(Date.parse('2027-01-01T03:00:00Z'), 'America/Toronto'), '2026-11', 'still December 31 in Toronto');
  assert.equal(M.lastMonth(Date.parse('2027-01-01T03:00:00Z'), 'UTC'), '2026-12');
});

test('CSV exports from other platforms', () => {
  const r = csv.read('\uFEFFDate,Campaign,Amount spent (USD),Results,Impressions\n2026-11-02,"Spring, promo",120.50,4,1000\n11/15/2026,Brand,"1,200",10,5000\nTotal,,1320.5,14,6000\n');
  assert.equal(r.rows.length, 2);
  assert.equal(r.skipped, 1, 'the totals row is skipped');
  assert.deepEqual(r.rows[1], { source: 'csv', date: '2026-11-15', campaign: 'Brand', channel: 'Other', spend: 1200, conversions: 10, impressions: 5000 });
  assert.equal(csv.read('Campaign;Cost;Leads\nA;10;1', { month: '2026-11' }).rows[0].date, '2026-11', 'semicolons, and a month for the whole file');
  assert.throws(() => csv.read('Campaign,Cost\nA,1'), /which month/);
  assert.throws(() => csv.read('Foo,Bar\n1,2', { month: '2026-11' }), /didn't find any numbers/);
});

const client = { id: 'cl_x', name: 'Brightside Dental', goal: 'leads' };
const src = (rows) => [{ kind: 'csv', label: 'CSV', ok: true, rows }];
const report = build(client, '2026-11',
  src([{ source: 'csv', campaign: 'Search - Implants', spend: 1980, conversions: 58, clicks: 1310, impressions: 26500 }, { source: 'csv', campaign: 'Display', spend: 2850, conversions: 84, clicks: 2660, impressions: 173500 }]),
  src([{ source: 'csv', campaign: 'Search - Implants', spend: 1450, conversions: 31, clicks: 980, impressions: 21000 }, { source: 'csv', campaign: 'Display', spend: 3511, conversions: 90, clicks: 2850, impressions: 210000 }]));

test('Dossier\'s own summary says what changed, from the report\'s numbers', () => {
  const s = write(report);
  assert.equal(s, 'Leads rose 17% to 142, mostly from the "Search - Implants" campaign. Cost per lead fell from $41.00 to $34.01.');
  assert.deepEqual(check(s, report), { ok: true, unknown: [] });
  const first = build(client, '2026-11', report.campaigns && src([{ source: 'csv', campaign: 'A', spend: 100, conversions: 4 }]), []);
  assert.equal(write(first), 'Leads came to 4 in November. Cost per lead was $25.00.');
});

test('the check finds numbers that aren\'t in the report, and leaves dates alone', () => {
  assert.deepEqual(check('Leads rose 18% to 142, and cost per lead fell to $34.', report).unknown, ['18%']);
  assert.deepEqual(check('Leads rose 17% to 150.', report).unknown, ['150']);
  assert.equal(check('Spend was $4,830, down on October. We meet on December 3rd and the 15th.', report).ok, true);
  assert.equal(check('Search - Implants brought 58 leads.', report).ok, true, 'a campaign\'s own numbers are in the report');
  assert.deepEqual(check('About 4.8k spent, 27 new ads.', report).unknown, ['27'], 'thousands written as k are fine; a made-up count isn\'t');
});
