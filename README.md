# BioSignal

The pulse of biotech research: new papers, clinical trial updates and industry news across 9 topics, collected every morning and shown on one searchable page.

**Topics:** GLP-1 & obesity · Longevity · Reprogramming · Oncology trials · Pharma pipeline · CRISPR & gene editing · Cancer biologics · mRNA cancer vaccines · Biohacking & wearables

**Sources**
- PubMed (NCBI E-utilities): papers added in the last 30 days
- ClinicalTrials.gov API v2: most recently updated studies
- News RSS: BioPharma Dive, STAT, Fierce Biotech, Endpoints News, FDA press releases (stories are matched to topics by keyword)

## How it works

1. Every day GitHub Actions runs `scripts/fetch.mjs` (Node 20, no dependencies).
2. New items merge into `site/data/signals.json`, which keeps the last 45 days. Each item records the day it was first seen, so the page can show what is new this week.
3. The workflow publishes `site/` to GitHub Pages.

A source that fails on a given day is skipped and listed as "unavailable this run" at the bottom of the page. The rest still update.

## Change things

- **Topics or search terms:** edit `TOPICS` at the top of `scripts/fetch.mjs`.
- **News feeds:** edit `NEWS_FEEDS` in the same file.
- **Refresh time:** edit the `cron` line in `.github/workflows/update.yml` (times are UTC).
- **Run now:** Actions tab → "Refresh signals and publish" → Run workflow.

Optional: add a repository secret `NCBI_EMAIL` with your email. NCBI asks automated tools to identify themselves.

## Weekly digest (Telegram + email)

Every Monday morning `.github/workflows/weekly.yml` sends the week's new signals (top items per topic, with links back to the site).

Repository secrets (Settings → Secrets and variables → Actions):
- `TELEGRAM_BOT_TOKEN`: from @BotFather. `TELEGRAM_CHAT_ID` is optional: message your bot once and the first run prints your chat ID.
- `MAIL_USERNAME` and `MAIL_PASSWORD`: your email address and an app password (Yahoo by default). Optional: `MAIL_TO` (defaults to MAIL_USERNAME) and `MAIL_SERVER` (for example `smtp.gmail.com`).

Test it any time: Actions → "Weekly digest (Telegram + email)" → Run workflow.

## Test

```
node scripts/test.mjs
```
Runs the fetcher against fake sources and checks parsing, topic matching, merging and the 45-day window.
