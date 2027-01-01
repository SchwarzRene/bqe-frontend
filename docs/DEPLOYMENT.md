# Deployment

The site is **one Cloudflare Worker**: it serves the static files, answers
`/api/*`, and runs the scheduled data jobs. Its data lives in a **D1**
database. Push to `main` and it is live, usually inside a minute.

```
push to main ──▶ Cloudflare pulls ──▶ npm ci ──▶ ./build.sh ──▶ wrangler deploy ──▶ D1 migrations ──▶ live
open a PR    ──▶ Cloudflare pulls ──▶ npm ci ──▶ ./build.sh ──▶ preview version URL
```

This replaced `bqe-backend` (a FastAPI container on Azure plus two GitHub
Actions jobs that committed JSON into this repository). There is no server,
no container and no GitHub secret left.

## Cost

Everything fits Cloudflare's free tiers except, possibly, one thing:

| | Free plan | Used here |
|---|---|---|
| Worker requests | 100,000 / day | only `/api/*` and data files count; static files are free |
| D1 storage | 500 MB per database | ~45 MB of prices |
| D1 writes | 100,000 rows / day | ~1,100 on a weekday evening |
| Cron triggers | 5 per account | 2 |
| **CPU per invocation** | **10 ms** | **a Stack run: 2 tickers (~2 ms each), or the constituent list alone** |

The Stack refresh is incremental: most tickers need only a month of days and
five days of hours from Yahoo, merged onto what D1 holds, and just a few a
night download the whole 10 years (see `research/stack/README.md`). Even so a
ticker costs about 2 ms of CPU, because its ~100 KB document is parsed and
written again, and the constituent list from Wikipedia about 7 ms. So the
runs are small and many: the first run of the day only refreshes the list, the
others take `STACK_BATCH` (2) tickers, every minute from 22:00 to 23:59 UTC and
every two minutes through the next six hours, oldest first (about 600 slots for
~500 tickers). A run records its tickers as attempted *before* working on them
and the day's list marker before fetching it, so a run that is cut off by the
CPU limit (`exceededCpu` in the logs) moves the rotation on, and the same
tickers are retried 20 minutes later. With **Workers Paid ($5/month)**, which
allows 30 s of CPU per invocation, `STACK_BATCH` can go to 100.
The other jobs wait on the network, which
costs no CPU time, and fit the free plan comfortably. Market News is built
for the 10 ms: one job per run, a third of its sources per fetch (see
`research/markettape/README.md`); if its runs still end in `exceededCpu`,
drop feeds from `worker/news/sources.json` or move to Workers Paid.

Gemini's free tier covers Market News, which calls it for two things only:
the briefing, about 4 requests a day, and the chat, per question, for
signed-in users an admin has granted AI access only, with a daily limit per user (`NEWS_CHAT_DAILY_LIMIT`).
The calendar makes no model calls.

## The files that make it work

**`wrangler.toml`** declares the Worker (`main = "worker/index.ts"`), the
static assets (`./_site`), the D1 binding, the cron schedule and the plain
settings. `run_worker_first` sends `/api/*` and the two data folders to the
Worker before the asset store, so D1 wins over a committed data file.

Without `wrangler.toml` wrangler improvises — it treats the *whole repository*
as the assets directory, sweeps in `.git`, and fails on a pack file bigger
than the 25 MiB per-asset limit.

**`build.sh`** produces `_site/` from an **allowlist**: `index.html`,
`_headers`, `assets/`, `components/`, `pages/`, `research/` (and one image).
Nothing else is published — not the Worker's source, not the docs, and above
all not a local `.dev.vars` or `.env` when you deploy from your own machine. It
refuses to publish a tree with a hidden file in it or without `index.html`. A
new top-level folder goes live only once it is added to `SITE` in `build.sh`.

**`_headers`** sets the security headers for every page, including the
Content-Security-Policy: scripts only from this site (third-party libraries are
vendored in `assets/vendor/`) and Cloudflare Turnstile. A page that needs a new
outside origin (a font, an API) needs it added there, or the browser blocks it.

**`migrations/`** is the D1 schema. `wrangler d1 migrations apply` records what
it has applied, so the deploy command can run it every time.

## One-time setup

**1. The database.** Either let wrangler create it on the first deploy (leave
`database_id` out of `wrangler.toml`), or create it yourself and pin it:

```bash
npx wrangler login
npx wrangler d1 create bqe          # prints a database_id
# paste it under [[d1_databases]] in wrangler.toml and commit
```

Pinning the id is the more predictable choice: a renamed or recreated Worker
then still finds the same data.

**2. The build.** Dashboard → **Workers & Pages** → your `bqe-frontend`
Worker → **Settings** → **Build**:

| Field | Value |
|---|---|
| Repository | `SchwarzRene/bqe-frontend` |
| Production branch | `main` |
| Build command | `./build.sh` |
| Deploy command | `npx wrangler deploy && npx wrangler d1 migrations apply bqe --remote` |
| Root directory | *(leave empty)* |

Cloudflare installs `package.json`'s dependencies before the build command.
The deploy comes before the migrations so the database exists on the very
first deploy; until the tables exist the Worker serves the committed files.

**3. The secrets.** Stored on the Worker, never in git and never in
`wrangler.toml`. Either in the dashboard — Workers & Pages → `bqe-frontend` →
**Settings** → **Variables and Secrets** → **Add** → type **Secret** — or
from a terminal in this repository:

```bash
npx wrangler secret put GEMINI_API_KEY   # free key: https://aistudio.google.com/apikey
npx wrangler secret put ADMIN_TOKEN      # any long random string: openssl rand -hex 32
npx wrangler secret put IP_HASH_SECRET   # any long random string: openssl rand -hex 32
```

`IP_HASH_SECRET` keys the daily visitor hash used by the rate limits. Without
it the hash is unkeyed, and anyone holding a copy of the database could turn it
back into IP addresses by trying them all (the log warns once per instance).

`GEMINI_API_KEY` is what the Market News briefing and chat and the Meal Diary's
meal ideas use; the Worker
reads it as `env.GEMINI_API_KEY`. `ADMIN_TOKEN` guards
`POST /api/admin/run/{stack,screen,news,calendar,briefing}`, which runs a job on demand. For
`npm run dev` locally, put the same names in a `.dev.vars` file
(git-ignored) instead.

**Then set the `ceo` password.** The account comes from
`migrations/0002_users.sql`, whose hash is public. Migration 0006 disables that
hash if it was never changed, so on a fresh database `ceo` cannot sign in until
you set a password:

```bash
node scripts/set-password.mjs ceo          # asks for the password, prints one wrangler command
```

Run the printed command. It stores only the hash and signs the account out
everywhere. `ceo` is the admin: the account panel links to the admin terminal
(`/pages/admin.html`), where new sign-ups get their AI access — they have none
until you grant it — and where contact messages and the audit log are read.

**Turnstile on sign-up.** The widget's site key is in `wrangler.toml`
(`TURNSTILE_SITE_KEY`, public). Its secret is a Worker secret: dashboard →
`bqe-frontend` → **Settings → Variables and Secrets → Add → Secret**, name
`TURNSTILE_SECRET`, value from Turnstile → your widget → **Settings** (or
`npx wrangler secret put TURNSTILE_SECRET`). Sign-up asks for the check only
once the secret is set; until then it is limited only by the per-visitor (5 a
day) and site-wide (`SIGNUP_HOURLY_LIMIT`, 30 an hour) limits.

The Worker verifies every token with siteverify (`worker/auth.ts`,
`humanEnough`): it must pass, be unused, be solved for the `signup` action,
and on the host the request came to. If the site is served from more than one
hostname and tokens should count across them, set `TURNSTILE_HOSTNAMES`
(comma-separated). The widget's allowed domains in the Turnstile dashboard must
include every hostname the site is served from.

**4. Fill the data.** Market News fills itself: the first 15-minute run
after a deploy fetches headlines and builds the calendar and the first
briefing. Stack prices wait for the evening run, or run them now:

```bash
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://<site>/api/admin/run/news
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://<site>/api/admin/run/calendar
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://<site>/api/admin/run/briefing
# repeat until "remaining" reaches 0:
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://<site>/api/admin/run/stack
```

The chat's S&P 500 screen is built from those prices as they refresh. To
build it right away from the prices already stored, run this until
"behind" reaches 0 (25 companies per call):

```bash
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://<site>/api/admin/run/screen
```

The commodity prices (`GET /api/commodities/prices`, see `worker/prices/index.ts`)
fill themselves, slowly on purpose: the free plan gives a run 10 ms of CPU, so
the prices cron (minutes :05, :20, :35, :50) does one small job per run —
refresh three instruments at :05 and :35, fetch three year-files of history at
:20 and :50, newest year first. The ~250 files (back to each instrument's first
Dukascopy year, 2000 for corn and wheat) take about two days; until an instrument's `historyComplete` is true its
older history is still arriving, but prices and indicators work from the first
refresh. To fetch one batch now:

```bash
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" "https://<site>/api/admin/run/prices?mode=backfill"
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" "https://<site>/api/admin/run/prices?mode=refresh"
```

The source is `PRICES_SOURCE` in `wrangler.toml`: `"dukascopy"` (CFD-style
spot, closer to IC Markets; 13 of the 15 instruments, corn and wheat stay on
Yahoo) or `"yahoo"` (front-month futures). Dukascopy's host sits behind a bot
filter that answers anything not browser-like with an empty `202`; the Worker
therefore sends the headers a browser on dukascopy.com sends
(`worker/prices/dukascopy.ts`; the one-off `PRICES_PROBE` found this). Check
Dukascopy's terms of use before relying on it commercially. A series must not
mix sources, so when `PRICES_SOURCE` changes the next run clears the
instruments that change source (entries, windows, archives, backfill progress)
and they fill again from the new one. The entries' `error` field says what a
failed fetch got.

The whole archive is about 100,000 daily bars, ~5 MB of D1 (5 GB free in total).
What the free plan limits is the daily row reads and writes (5 M and 100 k;
since 1 September 2026 queries fail past them, for the whole site) and the 10 ms
of CPU per run. The job reads by key range, never LIKE, writes about 11 rows
per refresh run, and a request is one small read.

**5. Retire `bqe-backend`.** Once the site serves from D1:

- disable its `market-data` and `market-tape` workflows (Actions → workflow →
  ⋯ → Disable), or they keep committing 46 MB of JSON here every weekday;
- delete the Azure resource group (`az group delete --name bqe-rg`) so nothing
  is billed;
- delete the `FRONTEND_REPO_TOKEN` PAT on GitHub and the Azure OIDC app;
- archive the repository.

## Contact form messages

The contact form is gone (see `archive/university-project`), so nothing new arrives. Older
submissions are in the `contact_messages` table until the daily clean-up deletes them. The admin terminal reads
them: `messages`, `read 42`, and `answered 42` once you have replied, which
starts the 30-day deletion the privacy policy promises (section 5). A
message nobody marks answered is deleted 180 days after it arrived. From a
terminal instead:

```bash
npx wrangler d1 execute bqe --remote --command \
  "SELECT id, created_at, name, email, subject, message FROM contact_messages WHERE answered_at IS NULL"
```

Mark one answered once you have replied — that starts the 30-day deletion the
privacy policy promises (section 5):

```bash
npx wrangler d1 execute bqe --remote --command \
  "UPDATE contact_messages SET answered_at = datetime('now') WHERE id = 42"
```

The D1 console in the dashboard runs the same SQL. No IP address is stored,
only a keyed hash that changes daily (see `IP_HASH_SECRET`), cleared after a day.

## Security settings

| Setting | Where | What |
|---|---|---|
| `AUTH_LIMITER`, `MARKET_LIMITER` | `[[ratelimits]]` in `wrangler.toml` | Cloudflare's per-visitor flood limits on `/api/auth/*` (20/min) and the Yahoo-backed `/api/market/*`, `/api/quotes/*` (120/min) |
| `SIGNUP_HOURLY_LIMIT` | `[vars]` | new accounts per hour, site-wide (30) |
| `PASSWORD_BREACH_CHECK` | `[vars]` | `on`: new passwords are checked against Have I Been Pwned (k-anonymity) |
| `PBKDF2_ITERATIONS` | `[vars]` | unset = 50,000 (free plan's CPU). On Workers Paid set `600000`; old hashes upgrade at the next sign-in |
| `TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET` | `[vars]` + secret | anti-bot check on sign-up |
| `IP_HASH_SECRET` | secret | keys the visitor hash |

Sign-in is limited to 10 failures per visitor per 15 minutes and 10 per
account per hour (`worker/auth.ts`). The per-account limit means someone
guessing at an account can keep its owner out for up to an hour; the admin can
clear it with `DELETE FROM login_attempts WHERE account = 'name'`.

## Backups and restore

D1 keeps a point-in-time history (**Time Travel**: 7 days on the free plan, 30
on Workers Paid). Restore the whole database to a moment before a mistake:

```bash
npx wrangler d1 time-travel info bqe                               # the current bookmark
npx wrangler d1 time-travel restore bqe --timestamp=2026-09-25T10:00:00Z
```

A restore replaces everything, including accounts and sessions created since.
Try it once on a copy before you need it: `npx wrangler d1 export bqe --remote
--output=bqe.sql` makes a full SQL dump (keep it private: it holds emails and
password hashes), and `npx wrangler d1 execute bqe-restore-test --remote
--file=bqe.sql` loads it into a scratch database. A weekly export to storage
you control is the backup that survives losing the Cloudflare account.

**Where the data lives.** A D1 database's location is fixed when it is created.
To keep it in the EU, create it with `npx wrangler d1 create bqe
--jurisdiction=eu` (an existing database cannot be moved; export, create the
new one, import, and point `database_id` at it).

## Monitoring

`[observability]` is on, so the Worker's logs are in the dashboard (Workers →
`bqe-frontend` → **Logs**). Worth a notification (dashboard → **Notifications**):
the Worker's error rate, and D1 storage passing 70% of the plan's limit. The
limits that end the free plan first are 100,000 Worker requests a day and D1's
500 MB; move to Workers Paid before either is close.

## Pull request previews

Cloudflare builds non-production branches and pull requests to preview
versions, each with its own URL, and reports them on the pull request.
Preview versions do not touch the production URL.

## What CI does, and what it does not

`.github/workflows/ci.yml` runs on every push and pull request. It checks that
every internal link and asset reference resolves and that nothing resembling a
credential is committed, and it typechecks, unit-tests and bundles the Worker
(`wrangler deploy --dry-run`).

**It does not gate the deploy.** Cloudflare pulls from GitHub independently, so
a red CI run will not stop a deploy. The check still runs and its result is
visible on the commit.

## Custom domain

Your Worker → **Settings** → **Domains & Routes** → **Add** → **Custom
domain**.

If the domain's DNS is already on Cloudflare this is two clicks and the
certificate is issued automatically.

After the domain is live, update the `Live:` line in the root `README.md`. Nothing
else needs to know the domain: the page and its API share an origin.

## Limits

Workers static assets allows **20,000 files** and **25 MiB per file**.

Currently published: **660 files**, largest **3.8 MiB**
(`research/historymap/data/world_1492.geojson`). Plenty of headroom — but the
stack data is 500 of those files, so keep the file count in mind if you add
another per-ticker dataset.

Check before pushing something large:

```bash
./build.sh
find _site -type f | wc -l                    # must stay under 20000
find _site -type f -size +25M                 # must print nothing
```

## Rolling back

Your Worker → **Deployments** → find the last good version → **Rollback**.
Immediate, and no git operation needed.

Then fix the problem properly on `main`, because the next push deploys again.

## Troubleshooting

**`Asset too large` naming a `.git` pack file.** The build published the
repository root instead of `_site`. Either the build command is not set to
`./build.sh`, or `wrangler.toml` is not at the repository root.

**`Proceed with setup?` in the build log.** wrangler found no configuration and
is improvising. Same cause as above: `wrangler.toml` is missing or not where
wrangler is looking.

**A push did not deploy at all.** Check the Worker's **Builds** tab first — if
no build was queued, the GitHub App has lost access. Re-authorise it under
GitHub → Settings → Applications.

**The build fails with `build.sh: not found` or a permission error.** The
executable bit did not survive. `git update-index --chmod=+x build.sh` and
push.

**The site deploys but pages are unstyled.** Something broke the absolute
paths. Every page references `/assets/...` from the site root; run
`./build.sh` locally and check the file is really at that path inside `_site/`.

**Live quotes stopped working.** `curl https://<site>/api/health`, then
`curl https://<site>/api/quotes/AAPL`. A 502 naming `yahoo 429` or `403` is
Yahoo throttling Cloudflare's addresses; the page silently uses the stored
bars, which is the designed behaviour.

**The data is not updating.** Worker → **Logs** (observability is on) and look
at the cron runs: `stack refresh {...}` reports what each batch did, and
`news: …` what the Market News tick did — `fetch`, `calendar` (per source,
e.g. `bls failed: HTTP 403`) and `briefing` (skipped when `GEMINI_API_KEY`
is missing or nothing new arrived). `SELECT symbol, last_error FROM tickers WHERE last_error
IS NOT NULL` shows which tickers keep failing.
