# Bug-report worker

A tiny [Cloudflare Worker](https://workers.cloudflare.com/) that receives bug
reports from the app and files a **GitHub issue** — so the GitHub token stays
server-side instead of in the client bundle.

The app uses it when `VITE_BUG_ENDPOINT` points at the deployed worker URL. If
that var is unset, the app falls back to opening a prefilled GitHub "new issue"
page, so this is **optional** — set it up when you want one-click reporting.

The worker **fails closed**: it won't create issues unless an anti-abuse control
is configured. A per-IP **rate limit is on by default** (the `[[ratelimits]]`
block in `wrangler.toml` — no account resource needed), so a fresh deploy is not
wide-open. Turnstile is recommended on top for a public repo.

## Deploy (one time, free tier)

1. Install Wrangler (**>= 4.36**, for the rate-limit binding) and log in:
   ```bash
   npm i -g wrangler@latest
   wrangler login
   ```
2. Create a **fine-grained personal access token** on GitHub with
   **Issues: Read and write** scoped to the `KnowYourCity` repo only.
3. From this `worker/` directory:
   ```bash
   wrangler secret put GH_TOKEN      # paste the token when prompted
   wrangler deploy
   ```
   Wrangler prints a URL like `https://kyc-bug.<you>.workers.dev`.
   (`ALLOWED_ORIGIN` and the rate limit are already set in `wrangler.toml`.)
4. Set the app env and rebuild/redeploy the site:
   ```
   VITE_BUG_ENDPOINT=https://kyc-bug.<you>.workers.dev
   ```
   That's the minimum to go live safely (rate-limited + injection-hardened).

## ⚠️ Before you make the site public — abuse hardening

This is a public, unauthenticated endpoint (its URL is in the shipped JS). The
worker is hardened against the main abuse vectors out of the box:

- **Fails closed** — refuses to run without a rate limit or Turnstile configured.
- **Rate limit ON by default** — 5 reports / IP / 60s (`[[ratelimits]]`).
- **Content injection** — defangs `@mentions`, code fences, Markdown
  link/image syntax (inline + reference), **raw HTML** (`<`/`>`
  entity-escaped — GitHub's sanitizer keeps allowed tags like `<a>`/`<img>`,
  only stripping unsafe attributes), and **issue cross-references**
  (`#123`/`GH-123`, no backlink spam): no pinging users, no breaking out of
  the issue body, and no _disguised_ (text-hides-destination) link or
  auto-loading image beacon. A **bare** `https://…` URL is still auto-linkified
  by GitHub and left visible on purpose (so triagers can read it); a private
  triage repo (below) is the defense-in-depth for that residual.
- **Phishing** — drops off-site `url`s; the kept own-origin URL is embedded as
  the **parsed, defanged href** (never the raw string — its path/query/
  fragment are attacker-controlled too); **Origin allowlist**; **payload
  caps** (per-field on message/logs/url, a 20 KB whole-body cap over the rest).

Recommended hardening on top (especially since reports are filed to the **public**
repo):

1. **Turn on Turnstile (strongly recommended).** Create a free
   [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) widget:
   - `wrangler secret put TURNSTILE_SECRET` (the Turnstile _secret_ key)
   - set `VITE_TURNSTILE_SITEKEY` in the app to the Turnstile _site_ key
   - **add your live hostname to the widget's allowed Hostnames** in the
     Turnstile dashboard (e.g. `knowyourcity.gg`). If the hostname
     isn't listed, the check fails on the live site and the fail-closed worker
     rejects every report. (Verified working from the live Pages site 2026-06-07.)
     The form then shows a check and the worker rejects unverified posts. This is
     the real defense against scripted spam (the rate limit is per-IP, so a botnet
     can still trickle in without it).
2. **Or use a private triage repo.** Point `GH_REPO` at a _private_ repo so any
   spam that slips through isn't world-visible; copy genuine reports over.

The rate limit alone makes a fresh deploy non-trivial to abuse, but for a public
issue tracker, add Turnstile before sharing widely.

## Notes

- Token is a Worker **secret**, never committed. Use a **fine-grained PAT,
  Issues: read & write, this repo only** — not a classic `repo`-scoped token.
- The worker caps message (2k) / logs (6k) / body (20k) and labels issues
  `bug`, `from-app`.
- Any host works (Cloudflare/Deno Deploy/Netlify/Vercel functions) — this is just
  the simplest free option. Keep the request/response shape:
  `POST { message, context, logs, turnstileToken? }` → `{ ok, url }`.

---

# Leaderboard worker (`leaderboard.mjs`)

A **second** Cloudflare Worker — separate from the bug worker but in this same
directory because it imports the bug worker's `cors`/origin helpers. It backs the
**anonymous daily leaderboard**: store a keep-max score per
`(city, date, device, lineup)` in
[Cloudflare **D1**](https://developers.cloudflare.com/d1/) (serverless SQLite)
and answer "you placed **Xth of Y** today". (`lineup` — migration `0003` — lets a
device hold a second stored row when it replays a _changed_ official set;
keep-max per lineup. Rank/total/board are computed over each device's **best**
score — one human = one competitor.)

- **Anonymous.** Identity is a random UUID in the browser's `localStorage`
  (`kyc:clientId`) — no accounts, no names, no PII. The `scores.user_id` column
  is reserved (NULL) so a login can be linked later. (That future migration is
  inherently lossy: a player who cleared localStorage has no id to link.)
- **Official games only.** The client submits **only** the real daily challenge.
  Shuffle (`?shuffle`) and date overrides (`?date=`) never submit, and the worker
  independently rejects unknown cities and any date outside a ±1-day window of
  the city-local "today" (it recomputes the date itself — see `CITY_TZ`).
- **Fails closed** the same way: the per-IP rate limit in
  `wrangler.leaderboard.toml` is on by default, so a fresh deploy isn't
  wide-open. **Anti-cheat is a documented non-goal** (`docs/PLAN.md` §6): scores
  are client-computed, so a determined actor can still POST a fake total / inflate
  `Y`. The rate limit bounds it; turn on Turnstile (below) if abuse appears.
- Behind `VITE_LEADERBOARD_ENDPOINT` — unset means the app just omits the
  standing line, so this is **optional**.
- **Bounded storage.** `scores` older than 90 days are pruned **lazily**: on a
  submit, at most once per UTC day (`pruneIfDue`, marker in the `meta` table,
  migration `0004`). There is no Cron Trigger any more — the account's Workers
  Free plan allows 5 per account and they were all in use. The toml keeps
  `[triggers] crons = []` on purpose: an EMPTY list is what makes
  `wrangler deploy` clear the old schedule (deleting the block leaves it
  registered).
  Confirm after deploying: `wrangler triggers deploy -c <toml>` must print no
  schedule, or `GET /accounts/<id>/workers/scripts/<name>/schedules` → `[]`.
  The `scheduled` handler is kept should a cron ever be wanted again.

- **Per-player streak.** Each submit also advances a consecutive-day streak for
  `(city, client_id)` in a separate `streaks` table (migration `0002`) and
  returns it — anonymous and accounts-ready like the scores, and kept in its own
  table so it **survives** the retention prune. The UI shows the server streak
  when present, else the local one.

Request/response shape:

- **Submit:** `POST { city, date, score, clientId, turnstileToken? }` → `{ ok, rank, total, streak? }` (`streak` = `{ current, best }`).
- **View:** `GET ?city=&date=` → `{ ok, total, scores[], streaks[] }` — the day's
  top 100 scores (desc), anonymous (scores and streaks only, no ids/names);
  `streaks[i]` is that player's current streak when `date` is the latest day
  they played, else `0`. Powers the "🏆 View
  leaderboard" button; rate-limited and city/date-validated like the POST.

## Try it locally first (no production resources)

You can exercise the whole flow against a **local** D1 file before deploying:

```bash
# 1. Create the local D1 + apply the schema (writes to ./.wrangler, gitignored):
wrangler d1 migrations apply kyc-leaderboard --local -c worker/wrangler.leaderboard.toml

# 2. Run the worker locally (defaults to http://localhost:8787):
wrangler dev -c worker/wrangler.leaderboard.toml

# 3. In another terminal, point the app at it and run the dev server:
echo 'VITE_LEADERBOARD_ENDPOINT=http://localhost:8787' >> .env.local
npm run dev
```

`ALLOWED_ORIGIN` already includes `http://localhost:5173`, so the dev site is
allowed. Finish a day (the **official** one — not `?shuffle`/`?date=`) and you'll
see "🏆 You placed 1st of 1 today". Open a second browser/profile (it gets a new
`clientId`) and finish again to watch `Y` grow. Inspect the rows directly:

```bash
wrangler d1 execute kyc-leaderboard --local \
  -c worker/wrangler.leaderboard.toml --command "SELECT * FROM scores"
```

## Deploy (one time, free tier)

```bash
# 1. Create the database, then paste the printed database_id into
#    worker/wrangler.leaderboard.toml ([[d1_databases]] database_id):
wrangler d1 create kyc-leaderboard

# 2. Apply the schema to the REMOTE database:
wrangler d1 migrations apply kyc-leaderboard --remote -c worker/wrangler.leaderboard.toml

# 3. Deploy the worker (rate limit + ALLOWED_ORIGIN are already in the toml):
wrangler deploy -c worker/wrangler.leaderboard.toml
```

Then set the app env (repo **Variable** for CI, or `.env.local` locally) to the
printed URL and rebuild/redeploy the site:

```
VITE_LEADERBOARD_ENDPOINT=https://kyc-leaderboard.<you>.workers.dev
```

## Optional: require Turnstile (stronger anti-inflation)

To require a bot check on every submission, `wrangler secret put TURNSTILE_SECRET
-c worker/wrangler.leaderboard.toml`. **Note:** v1 submits automatically at
end-of-day with no widget, so enabling this also needs an **invisible Turnstile
execute** on the client before `submitDailyScore` (not built yet). Until that's
wired, leave `TURNSTILE_SECRET` unset and rely on the rate limit.
