<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/dossier-logo-on-dark.svg">
    <img src="assets/brand/dossier-logo.svg" alt="Dossier" width="300">
  </picture>
</p>

<p align="center"><b>Client reports that write themselves. You just check them.</b><br>Dossier is monthly marketing reporting for agencies. It pulls each client's Google Ads, Meta ads and Google Analytics numbers, builds a report with your branding, and writes a short summary of what changed. Nothing goes to a client until you approve it. You host it.</p>

<p align="center">
  <a href="https://amancollective.github.io/dossier/app/"><b>Try the demo</b></a> ·
  <a href="#install-it">Install it</a> ·
  <a href="#connect-your-accounts">Connect your accounts</a> ·
  <a href="#settings">Settings</a>
</p>

![Dossier's review screen: Brightside Dental's November report, with the summary "Leads rose 17% to 142, mostly from the Search - Implants campaign", a green note that every number is in the report, and the report itself with five figures and a chart of campaigns.](docs/example.png)

## What it does

Month-end at an agency means exports, screenshots and slides, then the same "CTR improved, CPC held steady" paragraph for twenty clients. Dossier does the first draft of all of it:

1. **Pulls the numbers** for last month and the month before, from Google Ads, Meta ads and Google Analytics, and from CSV exports of anything else, such as LinkedIn or TikTok.
2. **Builds the report**: the figures each client cares about (leads and cost per lead, or revenue and return on ad spend, or website visits), what changed, a chart and a table of campaigns, and visits by channel. With your logo and colour.
3. **Writes the summary**: two or three plain sentences, such as "Leads rose 17% to 142, mostly from the "Search - Implants" campaign. Cost per lead fell from $41.00 to $34.01."
4. **Waits for you.** You read it, change anything, add a line of your own about next month, and approve it. Then Dossier emails the client a link, or you share the link yourself.

**Every number checks out.** Dossier checks every number in a summary against the report, whether Dossier, Claude or you wrote it. If one doesn't match, it shows you which before you approve.

**What it doesn't do.** Dossier reads numbers; it never changes a campaign. The summary says what happened and leaves the plan to you. Reports are pages with a private link, made to print well; there's no PDF file or slide deck. It connects to Google Ads, Meta ads and Google Analytics 4; other platforms come in as CSV files for now.

**Tested how.** The numbers, the summaries, the check, review, sending and the schedule are tested in [test/](test/) against pretend Google Ads, Meta and Google Analytics APIs ([src/sim.js](src/sim.js)) that answer the way their documentation describes. **It hasn't been run against real ad accounts yet.** Try it on one client first, and please [open an issue](https://github.com/amancollective/dossier/issues) with what you find.

[Try the demo](https://amancollective.github.io/dossier/app/). It runs the real code in your browser, with a made-up agency and five clients. Review Brightside Dental's report, change a number in the summary and watch the check catch it, then approve and send.

## Summaries by Claude (optional)

Out of the box, Dossier writes summaries itself, from rules: what rose or fell, by how much, and which campaign did most of it. For summaries that read more like a person wrote them, Dossier can ask Claude, through Anthropic's official SDK:

```bash
npm install                       # adds the SDK; Dossier works without it
export ANTHROPIC_API_KEY=sk-ant-...
export DOSSIER_AI_MODEL=...      # the Claude model to use, from Anthropic's models list
```

Then turn on **Let Claude write the summaries** under **Connections**. Claude gets the report's numbers as they appear in the report and writes two or three sentences. Dossier checks every number Claude used. If one isn't in the report, it asks once more, and if that doesn't match either, it uses its own summary and says why. Pick the model with `DOSSIER_AI_MODEL`, using a model id from [Anthropic's list of models](https://docs.anthropic.com/en/docs/about-claude/models); a summary is a small job, so a fast, low-cost model does it well. Each summary is one short request to Anthropic's API, billed to your API account, and it sends the client's figures and campaign names to Anthropic.

## Install it

You need [Node.js](https://nodejs.org) 22 or newer.

**To try it on your own computer:**

```bash
git clone https://github.com/amancollective/dossier.git
cd dossier
npm start
```

Open [http://localhost:8080](http://localhost:8080). Without a password, the dashboard only answers on that computer.

**On Render:** fork this repository, then in [Render](https://render.com) choose **New**, then **Blueprint**, and pick your fork. Set `DOSSIER_PUBLIC_URL` to the address Render gives you (or your own domain). Your clients and reports are kept on a disk, which needs one of Render's paid plans. Sign in with the `DOSSIER_PASSWORD` that Render made for you, under **Environment**.

**With Docker:**

```bash
docker build -t dossier .
docker run -d -p 8080:8080 -v dossier-data:/data \
  -e DOSSIER_PASSWORD='choose-a-long-password' \
  -e DOSSIER_PUBLIC_URL='https://reports.youragency.com' \
  dossier
```

Put it on `https` behind your usual proxy (set `DOSSIER_TRUST_PROXY=1` if the proxy is on another machine).

## Connect your accounts

You connect each platform once, for the whole agency, then give each client their account ids under **Clients**.

**Google (Google Ads and Google Analytics).** In [Google Cloud](https://console.cloud.google.com), make a project, turn on the **Google Ads API** and the **Google Analytics Data API**, and make an OAuth client of the kind **Web application**, with `https://<your Dossier>/auth/google/callback` as its redirect address. Paste its client id and secret under **Connections**, then press **Connect Google** and sign in with an account that can see your clients' Google Ads accounts and Analytics properties.

Google Ads also needs a **developer token**, from **API Center** in your Google Ads manager account. A new token only works with test accounts until Google approves it for Basic access, which you apply for in API Center; Google reviews how the tool will be used, and it can take a few days. If your clients' accounts sit under your manager account, add its id as the manager account id. Dossier uses Google Ads API version v26.

**Meta ads.** In Meta Business Settings, make a system user, give it your clients' ad accounts, and make a token for it with the `ads_read` permission. Paste the token under **Connections**. Dossier counts leads from Meta's lead actions (`lead`, then on-Facebook leads, then pixel leads, whichever it finds first) and revenue from purchases.

**Each client.** Add a Google Ads customer id (such as 123-456-7890), a Meta ad account id (such as act_1234567890), a Google Analytics property id (such as 345678901; not the G- measurement id), or upload a CSV export. A report reads all of a client's sources and adds them up; one that can't be read is left out, and the report says so.

**CSV files.** Dossier reads columns named like Campaign, Date, Spend (or Cost, Amount spent), Impressions, Clicks, Leads (or Conversions, Results) and Revenue (or Conversion value). Without a date column, pick the month the file is for. A newer file for the same month replaces the older one.

**Email.** To send reports from Dossier, add your mail server under **Connections**. Each client gets a short email with the summary and a link to their report, from your From address, with replies going to your agency.

## Reports and the schedule

On the day of the month you choose (the 1st by default, at 9:00 in your time zone), Dossier makes last month's report for every client and marks it **Ready to review**. Nothing is sent until someone approves it. Approved reports go out when you press **Send**, or on a send day you set, such as the 3rd.

A report's link is private: it works once the report is approved, and it's long and random, so it can't be guessed. You can see a draft at its link while you're signed in. Changing an approved report puts it back to draft, so it's approved again before anyone sees the change.

## Settings

| Setting | What it does |
| --- | --- |
| `DOSSIER_PASSWORD` | Your dashboard password. Needed on any server. Without it, the dashboard only answers on the computer Dossier runs on. |
| `DOSSIER_PUBLIC_URL` | The `https` address of Dossier, for Google's sign-in and the links in emails. |
| `ANTHROPIC_API_KEY` | Optional. Lets Claude write the summaries, after `npm install`. |
| `DOSSIER_AI_MODEL` | With `ANTHROPIC_API_KEY`: the id of the Claude model that writes summaries. |
| `DOSSIER_SECRET` | Optional. Encrypts tokens and passwords, and signs sign-ins. Set a long random value; without it Dossier makes one and keeps it in the data folder. |
| `DOSSIER_DATA_DIR` | Where your clients and reports are kept. Default `./data`. |
| `DOSSIER_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

**What's kept.** In the data folder, `dossier.json` holds your clients, their sources and contacts, every report with its numbers and summary, uploaded CSV rows, and your Google and Meta tokens and mail password, encrypted. Keep the folder private.

## Making changes

```bash
npm test        # reports, summaries, the check and the platforms, against pretend APIs
npm run build   # copy src/ into the demo after you change it
```

See [CONTRIBUTING.md](CONTRIBUTING.md). If you've run Dossier against real ad accounts, an issue saying what worked is very welcome.

## Want help?

Dossier is made by **Aman Dudeja**. If you'd like it set up for your agency, or reports for a platform it doesn't read yet, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Dossier is released under the [GNU Affero General Public Licence, version 3](LICENSE). If you offer a changed version to others as a service, you must share your changes under the same licence.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The demo's agency, clients and numbers are made up. Google Ads, Google Analytics and Meta are trademarks of their owners; Dossier isn't made by them or connected with them. The Dossier name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
