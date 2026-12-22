// Google Ads, through the Google Ads API (REST). It needs three things: a Google sign-in
// with access to the ad accounts, a developer token from a Google Ads manager account
// (which Google has to approve before it works on real accounts), and each client's
// customer id, such as 123-456-7890.
import { request, SourceError } from '../http.js';

export const VERSION = 'v26';
export const label = 'Google Ads';

export function cleanAccount(id) {
  const d = String(id ?? '').replace(/[^\d]/g, '');
  if (d.length !== 10) throw new Error('A Google Ads customer id has 10 digits, such as 123-456-7890. It\'s at the top of Google Ads, next to the account name.');
  return d;
}
export const showAccount = (d) => `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;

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
export async function fetchRows(src, { since, until }, ctx) {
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
