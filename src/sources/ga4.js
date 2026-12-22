// Google Analytics 4, through the Analytics Data API. It uses the same Google sign-in as
// Google Ads, and each client's property id, such as 345678901.
import { request, SourceError } from '../http.js';

export const label = 'Google Analytics';

export function cleanAccount(id) {
  const d = String(id ?? '').replace(/^properties\//, '').replace(/[^\d]/g, '');
  if (d.length < 6) throw new Error('A Google Analytics property id is a number, such as 345678901. It\'s in Admin, under Property details. (It isn\'t the G- measurement id.)');
  return d;
}
export const showAccount = (d) => d;

const explain = (status, data) => {
  if (status === 403 && /has not been used|disabled/i.test(data?.error?.message ?? '')) return 'The Google Analytics Data API isn\'t turned on in your Google Cloud project. Turn it on in the API Library, then try again.';
  if (status === 403) return 'The Google account you connected can\'t see this Google Analytics property. Add it as a Viewer in the property\'s access settings.';
  return '';
};

/** One row per channel (Organic Search, Paid Social and so on) for a property and date range. */
export async function fetchRows(src, { since, until }, ctx) {
  if (!ctx.google?.token) throw new SourceError('Connect Google under Connections first.', { status: 409, code: 'SETUP' });
  const token = await ctx.google.token();
  const id = cleanAccount(src.account);
  const body = { dateRanges: [{ startDate: since, endDate: until }], dimensions: [{ name: 'sessionDefaultChannelGroup' }], metrics: [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'keyEvents' }, { name: 'totalRevenue' }], limit: 100 };
  const data = await request(ctx.fetch, `https://analyticsdata.googleapis.com/v1beta/properties/${id}:runReport`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), label, explain });
  return (data?.rows ?? []).map((r) => {
    const v = (r.metricValues ?? []).map((x) => Number(x.value) || 0);
    return { source: 'ga4', campaign: r.dimensionValues?.[0]?.value ?? '(other)', channel: r.dimensionValues?.[0]?.value ?? '(other)', sessions: v[0] ?? 0, users: v[1] ?? 0, siteConversions: v[2] ?? 0, siteRevenue: v[3] ?? 0 };
  });
}
