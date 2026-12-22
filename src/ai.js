// Optional: summaries written by Claude, through Anthropic's official SDK. Turn it on by
// running `npm install` and setting ANTHROPIC_API_KEY and DOSSIER_AI_MODEL. Dossier checks every number in
// Claude's summary against the report, and uses its own summary when one doesn't match.
import { format, formatChange, monthLabel } from './metrics.js';
import { check, write } from './writer.js';

const SYSTEM = `You write the summary at the top of a monthly marketing report that an agency sends to its client.
Write two or three short sentences in plain English that say what changed this month and why it matters.
Rules:
- Use only numbers from the report data, written exactly as they appear there (such as "$4,830", "18%", "4.1×"). Never work out a new number.
- Name a campaign when it explains a change.
- Don't give advice or plans: the agency adds its own line about next steps.
- No greeting, headings, lists or markdown. Just the sentences.`;

/** The report's numbers, as the model sees them: written the way the report writes them. */
export function facts(r) {
  const cur = { currency: r.currency };
  return {
    client: r.clientName, month: monthLabel(r.month), comparedWith: monthLabel(r.previous),
    figures: r.figures.map((f) => ({ name: f.label, thisMonth: format(f.key, f.now, cur), lastMonth: f.before === null ? 'no numbers' : format(f.key, f.before, cur), change: formatChange(f.key, f.change) || 'none' })),
    campaigns: r.campaigns.slice(0, 8).map((c) => ({ name: c.name, spend: format('spend', c.spend ?? 0, cur), results: format('conversions', c.conversions ?? 0, cur), ...(c.revenue ? { revenue: format('revenue', c.revenue, cur) } : {}), lastMonthResults: format('conversions', (r.campaignsBefore ?? []).find((b) => b.name === c.name)?.conversions ?? 0, cur) })),
    websiteChannels: r.channels.slice(0, 5).map((c) => ({ name: c.name, visits: format('sessions', c.sessions ?? 0, cur) })),
  };
}

async function defaultClient() {
  let mod;
  try { mod = await import('@anthropic-ai/sdk'); } catch { throw new Error('The Anthropic SDK isn\'t installed. Run npm install to use AI summaries.'); }
  const Anthropic = mod.default ?? mod.Anthropic;
  return new Anthropic();
}

const textOf = (res) => (res.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();

/**
 * Asks Claude for a summary and checks it. Returns { text, by, note }: by is 'ai' when
 * Claude's summary passed the check, or 'dossier' when Dossier used its own instead.
 */
export async function aiWrite(r, { client, model, log = () => {} } = {}) {
  const fallback = (why) => { log('warn', why); return { text: write(r), by: 'dossier', note: why }; };
  if (!model) return fallback('Set DOSSIER_AI_MODEL to the Claude model to use, so Claude can write summaries. Dossier wrote this one.');
  let c;
  try { c = client ?? await defaultClient(); } catch (e) { return fallback(e.message); }
  const data = `Report data:\n${JSON.stringify(facts(r), null, 1)}`;
  let extra = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    let res;
    try {
      res = await c.beta.messages.create({
        model, max_tokens: 1500, system: SYSTEM, messages: [{ role: 'user', content: data + extra }],
        output_config: { effort: 'low' },
        // If the request is declined, the API tries a fallback model in the same call.
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      });
    } catch (e) {
      return fallback(`Claude couldn't write the summary (${e.status ? `${e.status} ` : ''}${e.message}), so Dossier wrote it.`);
    }
    if (res.stop_reason === 'refusal') return fallback('Claude declined to write this summary, so Dossier wrote it.');
    const text = textOf(res);
    if (!text) return fallback('Claude sent back an empty summary, so Dossier wrote it.');
    const ok = check(text, r);
    if (ok.ok) return { text, by: 'ai', note: null };
    // Ask once more, as a new request, saying which numbers didn't match.
    extra = `\n\nA first try used numbers that aren't in the data (${ok.unknown.join(', ')}). Use only numbers from the data.`;
  }
  return fallback('Claude\'s summary used numbers that aren\'t in the report, so Dossier wrote it.');
}
