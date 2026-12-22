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
export function platforms({ calls = [] } = {}) {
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

export const DEMO_META_TOKEN = 'EAAdemo-agency-token-1234567890';

const LINKEDIN = `Campaign Name,Start Date,Total Spent,Impressions,Clicks,Leads
Founders - Business disputes,2026-10-01,980.00,21400,190,6
Founders - Business disputes,2026-11-01,1040.00,22900,214,9
`;

/** Sets up the demo: a made-up agency with five clients, connected to the pretend platforms. */
export async function demoSetup(d) {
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
