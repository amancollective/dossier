import { Store } from '../src/store.js';
import { Dossier } from '../src/core.js';
import * as sim from '../src/sim.js';

export const NOW = Date.parse('2026-12-02T15:00:00Z');

/** A Dossier on the pretend platforms, with the demo's clients. outbox collects sent emails. */
export async function demo(opts = {}) {
  const outbox = [];
  const calls = [];
  const clock = { t: opts.now ?? NOW };
  const d = await Dossier.create({ store: new Store({ now: () => clock.t }), secret: 'test-secret', fetch: sim.platforms({ calls }), now: () => clock.t, sendMail: async (m) => { if (opts.failSend) throw new Error('550 mailbox unavailable'); outbox.push(m); }, publicUrl: 'https://reports.northpeak.example', ai: opts.ai ?? null, model: opts.ai ? 'claude-test' : undefined });
  const c = opts.empty ? null : await sim.demoSetup(d);
  return { d, c, outbox, calls, clock };
}

/** A pretend Anthropic client: answers with each text in turn, and keeps the requests. */
export function fakeClaude(answers) {
  const requests = [];
  let i = 0;
  return {
    requests,
    beta: { messages: { create: async (req) => {
      requests.push(req);
      const a = answers[Math.min(i++, answers.length - 1)];
      if (a instanceof Error) throw a;
      if (a === 'refusal') return { stop_reason: 'refusal', content: [] };
      return { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: a }] };
    } } },
  };
}
