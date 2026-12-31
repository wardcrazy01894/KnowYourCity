# Operations runbook

How the **live** site is hosted, deployed, and operated. (Architecture is in
[`PLAN.md`](PLAN.md); data pipeline in [`DATA-SOURCING.md`](DATA-SOURCING.md).)

## Live site

- **URL:** <https://knowyourcity.gg/>
- **Host:** GitHub Pages, Source = **GitHub Actions** (`build_type: workflow`).
  Pages was auto-enabled by the deploy workflow — no manual Settings toggle.
- **Custom domain:** `knowyourcity.gg`, registered at **Porkbun** (auto-renew
  ON). DNS at Porkbun: **ALIAS** on the apex → `wardcrazy01894.github.io`,
  **CNAME** `www` → same. The domain is set in repo Settings → Pages (with
  **Enforce HTTPS**); GitHub provisions the certificate. `public/CNAME` also
  ships the domain in every build artifact — workflow-sourced Pages keeps the
  domain in Settings (the file is belt-and-braces, and required if deploys
  ever switch back to a branch source).
- **Repo rename note (2026-06-10):** the repo was renamed
  `KnowYourLocals` → `KnowYourCity` at cutover. GitHub redirects the old web
  and git URLs, and the worker's fine-grained PAT follows the repo ID, so
  issue-filing survives the rename.
- **Known cutover consequence:** localStorage (streaks/history, `kyl:*`-era keys)
  does **not** carry across origins, so players who used
  `wardcrazy01894.github.io` start fresh at `knowyourcity.gg`. Accepted
  one-time cost; not a bug.
- Went live **2026-06-07** (github.io); custom domain cutover **2026-06-10**.

## Deploy

- **Automatic:** every push to `main` runs `.github/workflows/deploy.yml`
  (test/lint/format gate → `npm run build` → upload Pages artifact → deploy).
  Takes a couple of minutes;
  the live URL updates when the `deploy` run goes green.
- **Manual re-run:** Actions tab → **deploy** → **Run workflow** (it also has
  `workflow_dispatch`). Useful after changing a repo Variable (below) — Variables
  only take effect on the **next build**.
- **Rollback:** revert the offending commit/PR on `main` (auto-redeploys), or, to
  pull the site entirely, Settings → Pages → disable.
- `deploy.yml` is **not** a required status check, so a failed deploy never blocks
  merges; it just means the last publish didn't happen. Check the Actions tab.
  (Its own test gate also means a manual `workflow_dispatch` re-run of a broken
  tree fails instead of publishing it.)

## Client configuration — repo **Variables**

The site is a static client bundle, so all of its config is **public** (it ships
in the JS). It's injected at build time from repo **Variables** (Settings →
Secrets and variables → Actions → **Variables** tab — _not_ Secrets):

| Variable                    | Current value                                                       | Purpose                                                                                                           |
| --------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `VITE_BUG_ENDPOINT`         | `https://kyc-bug.wardcrazy01894.workers.dev`                        | bug-report worker (one-click GitHub issues)                                                                       |
| `VITE_TURNSTILE_SITEKEY`    | `0x4AAAAAADgHt68jxl4onK-C`                                          | public Turnstile site key for the bug form's bot check                                                            |
| `VITE_MAPBOX_TOKEN`         | _(unset, on purpose)_                                               | optional Mapbox satellite tiles; unset → free keyless **Esri** tiles                                              |
| `VITE_CF_BEACON_TOKEN`      | `38e507931236442a83feeb410f152878`                                  | Cloudflare Web Analytics beacon — cookieless page-view tracking                                                   |
| `VITE_LEADERBOARD_ENDPOINT` | the `kyc-leaderboard` worker URL (`…workers.dev` or a custom route) | daily leaderboard, per-player streak and optional accounts; **unset → the leaderboard and account UI are hidden** |

If `VITE_BUG_ENDPOINT` is unset, the bug form falls back to opening a prefilled
GitHub "new issue" page (no worker needed). If `VITE_LEADERBOARD_ENDPOINT` is
unset, the leaderboard view and server streak are simply not shown (the game
plays fully without them). For local builds these live in `.env.local`
(gitignored) instead.

## Analytics

**Cloudflare Web Analytics** (free, cookieless — no consent banner needed).
The dashboard is at Cloudflare → **Web Analytics**; it shows page views,
visits, referrers, countries, and Core Web Vitals. The beacon script only
loads when `VITE_CF_BEACON_TOKEN` is set (a **public** value), so local dev
and forks are untracked. Changing/rotating the token = update the repo
Variable, then re-run the deploy workflow (Variables bake in at build time).
Note: the beacon _script_ is allowlisted in the CSP `script-src`, but its
data reporting rides on the currently-wide `connect-src *` — if `connect-src`
is ever tightened, add `https://cloudflareinsights.com` or analytics dies
silently.

## SEO

- **OG/Twitter meta tags** are hardcoded in `index.html` (title, description, `og:image`, `og:url`). No runtime generation needed.
- **`public/og-image.png`** — the social share image (1200×630). Regenerate manually and commit if branding changes.
- **`public/robots.txt`** — allows all crawlers; points to the sitemap.
- **`public/sitemap.xml`** — static, lists `https://knowyourcity.gg/`. Update manually if URL structure changes.
- **Search Console / Bing:** submit the sitemap URL (`https://knowyourcity.gg/sitemap.xml`) in Google Search Console and Bing Webmaster Tools. (Owner follow-up — not yet done.)
- These static files are guarded by `src/lib/seo-meta.test.ts`; CI will catch accidental deletions.

## Bug-report worker

A Cloudflare Worker (see [`../worker/`](../worker/)) holds the GitHub token
**server-side** and files issues on the app's behalf. (It was renamed
`kyl-bug` → `kyc-bug` in November 2026, alongside a `GH_TOKEN` renewal. Changing
`name` in `wrangler.toml` deploys a **new** Worker with a new `workers.dev` URL
and no secrets, so a rename means: deploy, re-put both secrets, repoint
`VITE_BUG_ENDPOINT`, redeploy the site, then delete the old Worker.) The
`GH_TOKEN` PAT expires — GitHub emails a week ahead; regenerate it and run
`wrangler secret put GH_TOKEN` from `worker/` (no redeploy needed). It's hardened (defang
@mentions/code-fences, payload caps, off-site URL drop, per-IP rate limit,
Turnstile, server-side Origin allowlist). Worker secrets (`GH_TOKEN`,
`TURNSTILE_SECRET`) live in Wrangler, never in this repo.

- **Origin allowlist:** `ALLOWED_ORIGIN` in `worker/wrangler.toml` includes the
  site origin `https://knowyourcity.gg` (plus localhost for dev). Changing it
  requires a worker redeploy (`wrangler deploy` in `worker/`).
- **Turnstile hostname:** the Turnstile **sitekey must list the site hostname**
  (`knowyourcity.gg`) in the Cloudflare Turnstile dashboard, or the bot
  check fails on the live site and the fail-closed worker rejects reports.
  ✅ Verified working end-to-end on 2026-06-07 (a real report from the live site
  filed a GitHub issue, pre-cutover via `wardcrazy01894.github.io`).

## Leaderboard worker (`kyc-leaderboard`)

A **separate** Cloudflare Worker (`worker/leaderboard.mjs`, config
`worker/wrangler.leaderboard.toml`) backs the daily leaderboard (#92), the
server-side per-player streak (#95) and the optional accounts (username,
display name, password hash, sessions — PLAN §11.7). It is backed by a **Cloudflare D1**
database (`kyc-leaderboard`) and shares the bug worker's CORS/origin helpers, so
keep both worker files together. Submissions are anonymous by default (a
browser-generated `client_id`, no PII) or an account's when signed in, size-capped, origin-allowlisted, per-IP rate-limited
(30/60s), and fail-closed; scores are pruned after **90 days**, lazily from a
submit at most once per day (no cron — the free plan's 5 cron slots are
spoken for; PLAN §11 Retention).

> ⚠️ **Unlike the web app, the workers do NOT auto-deploy.** `deploy.yml` only
> ships the static site. Worker code **and D1 migrations** are applied **by hand**
> with Wrangler — a migration merged to `main` is **not** live until you run the
> commands below. There is no CI signal if you forget.

**Deploy the worker** (from the repo root):

```bash
wrangler deploy -c worker/wrangler.leaderboard.toml
```

**After adding a city, redeploy this worker.** It keeps its own list of cities
(`CITY_TZ` in `worker/leaderboard-lib.mjs`; CI fails if it drifts from
`cities.json`) and answers `400 unknown city` for any other — so until the
deploy, the new city plays normally but has no leaderboard, no server-side
streak and no cross-device sync of its results, and its board reads "No scores
yet today". No migration is needed: `city` is just a key in the existing tables.

**Round scores on the board.** Tapping a leaderboard row to see a player's
per-round scores needs only a worker **deploy** (the command above) — no
migration: it reads the existing `scores.rounds`. Until the deploy the site
works as before; rows just do not open.

**Apply D1 migrations** (`worker/migrations/*.sql`, run in order; idempotent
`CREATE … IF NOT EXISTS`):

```bash
wrangler d1 migrations apply kyc-leaderboard --local    # local dev
wrangler d1 migrations apply kyc-leaderboard --remote   # production
```

**Board snapshot + read indexes (migration `0007_read_budget.sql`).** Same
two commands, **migration first, then deploy**. The migration creates the
empty `board_cache` table, adds `idx_streaks_client` and
`idx_scores_client_date`, and drops `idx_scores_client` (the new index covers
it) — all harmless to the old worker, which keeps working on the migrated
database. A worker deployed **ahead** of the migration breaks more than the
board, so never do it:

- every board read answers 503 (the player sees "No scores yet today");
- `/name` answers 503 (its batch touches `board_cache`);
- a sign-in or register from a device that has played signs the player in
  but does NOT adopt that device's scores and streaks (the fold batch fails
  and is caught) until a later sign-in;
- the daily prune deletes scores, then throws on `board_cache`, so
  `last_prune` is never written and EVERY submit re-runs the full-table
  prune — burning the read budget this change protects;
- submits still record, logging a `snapshot drop failed` warning each time.

For moderation by hand (`UPDATE accounts SET name …`, deleting an account),
also run `DELETE FROM board_cache` so the board shows it at once instead of
within ten minutes. Why it exists: §D1 read
budget below.

**Lifetime account history (migration `0006_day_scores.sql`).** Same two
commands, **migration first, then deploy**. The migration only creates the
empty `day_scores` table (no backfill — the worker copies each account's days
in on its next stats read, and everyone's before the next retention prune).
A worker deployed ahead of the migration answers 503 on `/history` (the stats
page falls back to the device's own numbers) and its retention prune fails
safely without deleting anything until the table exists; score submits are
unaffected.

**Accounts (migration `0005_accounts.sql`, `LOGIN_LIMITER`).** Shipping
accounts is those same two commands, **migration first, then deploy**:

```bash
wrangler d1 migrations apply kyc-leaderboard --remote -c worker/wrangler.leaderboard.toml
wrangler deploy -c worker/wrangler.leaderboard.toml
```

The migration adds the `accounts` and `sessions` tables and `scores.rounds`,
and the new worker code reads them on every submit and board read — deployed
ahead of the migration it answers 503 to everything (scores are not recorded
until the migration lands); the migration alone is harmless to the old worker.
The site can deploy before either: until the worker is updated the account
dialog says "Accounts aren't switched on yet" and everything else works as
before. `LOGIN_LIMITER` (5/min, namespace `2002`) is declared in
`wrangler.leaderboard.toml` and needs no account resource; `/register`,
`/login` and `/password` answer 503 `accounts disabled` without it. To look
at, rename or remove an account (its board rows are keyed `acct:<id>`):

```bash
wrangler d1 execute kyc-leaderboard --remote -c worker/wrangler.leaderboard.toml --command "SELECT id, username, name, created_at FROM accounts ORDER BY id DESC LIMIT 20"
wrangler d1 execute kyc-leaderboard --remote -c worker/wrangler.leaderboard.toml --command "UPDATE accounts SET name = 'Player' WHERE id = 12"
# Remove account 12 entirely:
wrangler d1 execute kyc-leaderboard --remote -c worker/wrangler.leaderboard.toml --command "DELETE FROM sessions WHERE account_id = 12; DELETE FROM scores WHERE client_id = 'acct:12'; DELETE FROM streaks WHERE client_id = 'acct:12'; DELETE FROM accounts WHERE id = 12"
```

**Forgotten password.** There is no self-service reset (accounts have no
email). The owner sets a temporary password from their own machine:

```bash
npm run account:reset-password -- their_username          # production
npm run account:reset-password -- their_username --local  # local dev D1
```

It checks the account exists, sets a random temporary password (printed
once, like `k7mq-x2hd-9pwe`), and signs the account out on every device.
Streaks, scores and display name are untouched. Send the password to the
player privately; they sign in with it and pick their own under 👤 →
**Change password**. It runs `wrangler d1 execute` with your Cloudflare login
(`wrangler login`), so nobody else can run it and nothing in the worker
exposes a reset. Do **not** delete the account to "reset" it: that removes
its streaks and scores.

The first deploy also needs the D1 database created once
(`wrangler d1 create kyc-leaderboard`, then paste the printed `database_id` into
`wrangler.leaderboard.toml`). `TURNSTILE_SECRET` is optional here (see the toml
header) — leave it unset unless you also wire an invisible Turnstile execute on
the client. The bug worker (`kyc-bug`) deploys the same way with
`wrangler deploy` from `worker/` (its config is the default `wrangler.toml`).

### D1 read budget

D1 bills **rows read**, and the Workers Free plan allows **5,000,000 a day
(resets 00:00 UTC) across the whole Cloudflare account** — every game's
database shares it. Past the cap, D1 queries fail until the reset: here the
board, standings, sign-in and cross-device sync stop (the game itself still
plays), and the sibling games' backends fail with it.

On 2026-12-30 a sibling game ported from this worker (CampusPin Showdown,
~800 players that day) read ~6M rows in 24 h, because every board read and
every submit re-read the whole day's scores. This worker had the same shape
at a traffic level where it did not show (a handful of players per city). It
now reads (N = players on one city's board that day):

| What                             | Rows read each time                                         | When                                                              |
| -------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------- |
| board read (`GET`, `/board`)     | 1 (the `board_cache` row; +2 for a session token)           | every board open                                                  |
| …viewer placed below the top 100 | + that viewer's own rows of the day (1–2)                   | same                                                              |
| snapshot rebuild                 | about 4 × N, + ~5 per listed player (at most 100)           | at most every 10 min per city-day read, + each submit on the list |
| submit                           | about 2 × N (one pass over the day)                         | every finished game                                               |
| `/me` (signed-in app load)       | the account's streak rows + its last ~3 days of scores      | every signed-in app load                                          |
| `/history` (stats page)          | the account's own score rows of the last 90 days, + history | each stats open, signed in                                        |
| sign-in / register               | the device's own score + streak rows                        | each sign-in                                                      |
| retention prune                  | the whole `scores` table, twice                             | once per UTC day                                                  |

Before migration `0007` a board read cost about 8 × N (11 × N for a viewer
below the list), a submit about 5 × N, `/me` the whole `streaks` table plus
all the account's rows of the last 90 days, and `/history` the whole `scores`
table. Tests pin the query plans (`worker/leaderboard-db.test.mjs`,
`worker/accounts.test.mjs` — "query plans (rows read)").

The price is freshness: a board is served from its snapshot for up to
`SNAPSHOT_TTL_MS` (10 minutes), so a total, a streak, or a rank below the
top 100 can be that old. What must be immediate drops the snapshot instead: a
submit that belongs on the shown list, a sign-in that moves a device's rows
to an account, and a display-name change.

What still grows: the submit (and the rebuild) walk the day's rows for one
city, so a day costs about N² × 2 rows per city in submits — 1.3M at 800
players in one city. If a city ever gets there, the next step is to answer
the submit's standing from the snapshot too, or the Workers Paid plan
($5/month, 25 billion rows read a month). The once-a-day prune scans all 90
days of `scores`; it is cheap until the table is millions of rows.

To see what is spending the budget (read-only):

```bash
npx wrangler d1 insights kyc-leaderboard --timePeriod 7d --sort-type sum \
  --sort-by reads --limit 15 --json -c worker/wrangler.leaderboard.toml
```

A query whose `avgRowsRead` is far above the rows it returns is scanning.

## New-deploy refresh (stale-tab busting)

Every build stamps a git build hash into the bundle (`VITE_BUILD_HASH`, defined
in `vite.config.ts`) and also emits a static **`/version.json`** carrying the
same hash. An open tab fetches `version.json` **on tab focus and every ~5 min**;
if the hash no longer matches the one it booted with, it picks up the new deploy
**automatically and silently** — no banner, no click. It only reloads when the
reload wouldn't change what the player is looking at: the **city picker**, or
**today's results screen** (a reload there just re-renders the same results — so a
feature like confetti reaches a finished player without a click). It **defers** in
every disruptive case: a game **actively mid-round** (never interrupt a guess),
and **any game for a day other than the real current date** — e.g. sitting on
yesterday's results after the day rolled over, where a reload would drop them into
the new day's game. Leaving the results screen for the next day is the player's
click; whenever they do start a fresh game it loads on the newest bundle anyway.
The decision is `shouldDeferReload(current, todayKey)` — with `todayKey` computed
fresh from the city timezone at check time, so a tab open past midnight is judged
correctly. Logic lives in `src/lib/version.ts` and `src/App.tsx` (#91; silent
auto-reload in #127). Both hashes come from the same build (no intra-deploy
disagreement), and a `reloadScheduled` guard plus the post-reload hash match rule
out a reload loop. (No service worker, so a reload is all it takes to load new
code.)

## Dependency updates

Dependabot (`.github/dependabot.yml`) opens update PRs every **Monday** for two
ecosystems: `npm` (the root `package.json`) and `github-actions` (the workflow
files). Its PRs run the same required CI checks as any other change, so a green
Dependabot PR is safe to squash-merge like a normal one.

**Grouping.** Minor + patch bumps arrive batched as a single PR per ecosystem to
keep routine churn to one review. Major bumps are deliberately left out of that
group so each breaking upgrade lands as its own reviewable PR — ESLint 10
(#167) and React 19 (#168) went that way.

Caveat: for a **`0.x`** package a middle-digit bump is semver-_minor_, so it
rides the grouped PR even when it's semantically breaking — Dependabot put
`eslint-plugin-react-refresh` 0.4 → 0.5 into the grouped PR #171 for exactly
that reason (it actually reached `main` via #167, the dedicated ESLint 10
PR). Grouped PRs are low-noise, not risk-free.

**Ignored majors.** A major may be suppressed with an `ignore` entry when it is
blocked upstream and so could never go green. Each one carries a comment in
`dependabot.yml` saying why and when to remove it, plus a `BACKLOG.md` entry.
Current exceptions:

- **`typescript` majors** — as of 2026-08-24, no `typescript-eslint` release
  through `8.67.1-alpha.29` supports TS 7 (all pin
  `peerDependencies.typescript: ">=4.8.4 <6.1.0"`, and forcing it crashes
  `typescript-estree`), so `npm run lint` — a required check — cannot pass.
  Remove the ignore once upstream support lands.

**Vulnerabilities.** `.github/workflows/ci.yml` runs `npm audit`
(informational, `continue-on-error`, so a new advisory never wedges a PR). It
deliberately audits **dev dependencies too**: it previously passed `--omit=dev`
to mute a since-resolved esbuild/vite advisory, and that blind spot is exactly
why five high-severity dev-only advisories sat unnoticed until a manual sweep
caught them (#165). Build tooling is a real supply-chain surface. Because the
step is non-blocking, **read its output** — a green PR can still carry a new
advisory.

**Fixing them.** Plain `npm audit fix` never edits `package.json`: anything it
cannot resolve within the existing ranges it skips and reports as
`fix available via 'npm audit fix --force'`. So a clean run touches
`package-lock.json` only — confirm with `git diff --stat` anyway.

> ⚠️ **Don't reach for `npm audit fix --force` to close an advisory.** It
> installs versions outside the declared ranges and rewrites those ranges in
> `package.json`. That is not always a major bump — it will happily rewrite
> `"3.3.1"` to `"^3.3.18"` — but it is always a dependency change that belongs
> in its own reviewed PR, not folded into a security fix.

> GitHub's **Dependabot alerts** (the security tab feed) are a separate,
> repo-settings-level toggle from this config file and are currently **disabled**
> for this repo. The weekly version bumps above run regardless; enable alerts in
> Settings → Code security if you also want advisory notifications for deps that
> a version bump alone wouldn't flag.

## Before opening a PR

`main` is protected; CI must pass. Run the full gate locally (the same checks CI
runs — note `format:check`, which `build`/`lint` do **not** cover):

```bash
npm run typecheck && npm run lint && npm run format:check && npm test && npm run build
```
