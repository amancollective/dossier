// Meta ads (Facebook and Instagram), through the Marketing API's Insights. It needs an
// access token that can read the ad accounts (ads_read), and each client's ad account id,
// such as act_1234567890.
import { request, SourceError } from '../http.js';

export const VERSION = 'v25.0';
export const label = 'Meta ads';

/** What counts as a lead, and as revenue, unless a client's settings say otherwise. */
export const LEAD_ACTIONS = ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead'];
export const VALUE_ACTIONS = ['purchase', 'offsite_conversion.fb_pixel_purchase', 'omni_purchase'];

export function cleanAccount(id) {
  const d = String(id ?? '').replace(/^act_/i, '').replace(/[^\d]/g, '');
  if (d.length < 5) throw new Error('A Meta ad account id is a long number, such as act_1234567890. It\'s in Ads Manager, in the account menu.');
  return `act_${d}`;
}
export const showAccount = (a) => a;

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
export async function fetchRows(src, { since, until }, ctx) {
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
