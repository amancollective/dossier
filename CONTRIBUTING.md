# Contributing to Dossier

Thanks for helping. Dossier is for marketing agencies that send monthly reports to their clients. Reports from real ad accounts are the most useful thing you can send: which platform, what Dossier asked for, and what came back (with the numbers changed if you like).

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. Dossier uses only what comes with Node. Run `npm install` only if you want AI-written summaries: it adds Anthropic's official SDK, and Dossier works without it.

```bash
npm run dev     # the dashboard at http://localhost:8080
npm test        # reports, summaries and the ad platforms, with pretend APIs
npm run build   # after changing src/, copy it into the demo
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the dashboard, Google sign-in, shared report links and the monthly schedule. |
| `src/metrics.js` | The numbers: adding up rows, cost per lead, return on ad spend, and month-on-month changes. |
| `src/sources/` | Google Ads, Meta ads, Google Analytics and CSV files. |
| `src/writer.js` | The summary Dossier writes from the numbers, and the check that every number in a summary is in the report. |
| `src/ai.js` | Optional summaries written by Claude, checked the same way. |
| `src/report.js` | Building a client's report and turning it into a page. |
| `src/core.js` | Clients, reports, review, sending and the dashboard's routes. |
| `src/sim.js` | Pretend clients and ad accounts, for the demo. |
| `site/app/` | The dashboard. Also the demo. |
| `test/` | Tests using Node's built-in test runner, with pretend ad platforms. |

## Guidelines

- **Every number checks out.** A summary may only use numbers that are in its report.
- **A person reviews it.** Nothing is sent to a client until someone at the agency approves it.
- **Plain English.** Summaries say what changed and why it matters, in words a client reads.
- **Few dependencies.** Dossier runs on Node alone; the AI summaries are optional.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
