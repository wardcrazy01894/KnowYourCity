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

# Leaderboard + accounts worker (`leaderboard.mjs`)

A **second** Cloudflare Worker — separate from the bug worker but in this same
directory because it imports the bug worker's `cors`/origin helpers. It backs the
**daily leaderboard** and the optional **accounts**: store a keep-max score per
`(city, date, player, lineup)` in
[Cloudflare **D1**](https://developers.cloudflare.com/d1/) (serverless SQLite)
and answer "you placed **Xth of Y** today". (`lineup` — migration `0003` — lets a
device hold a second stored row when it replays a _changed_ official set;
keep-max per lineup. Rank/total/board are computed over each player's **best**
score — one human = one competitor.)

- **Anonymous by default.** Identity is a random UUID in the browser's
  `localStorage` (`kyc:clientId`) — no account needed, no PII.
- **Optional accounts** (`accounts-lib.mjs`, migration `0005`): username +
  password + display name, **no email**. A signed-in player's rows are keyed
  `acct:<id>` in the same `scores`/`streaks` tables (a device id can never
  contain `:`), so one account on several devices is one competitor, in every
  city, and its display name shows on the boards. Signing in folds the
  device's anonymous scores and streaks — all cities — into the account.
  Passwords arrive already stretched by the browser and are stretched again
  with a per-account salt; session tokens are stored as SHA-256 only. Design:
  `docs/PLAN.md` §11.7. (`user_id`, reserved in 0001/0002, stays unused.)
- **Official games only.** The client submits **only** the real daily challenge.
  Shuffle (`?shuffle`) and date overrides (`?date=`) never submit, and the worker
  independently rejects unknown cities and any date outside a ±1-day window of
  the city-local "today" (it recomputes the date itself — see `CITY_TZ`, which
  must list every city in `cities.json`; a test enforces it, and the worker must
  be **redeployed** after a city is added).
- **Fails closed** the same way: the per-IP rate limit in
  `wrangler.leaderboard.toml` is on by default, so a fresh deploy isn't
  wide-open. **Anti-cheat is a documented non-goal** (`docs/PLAN.md` §6): scores
  are client-computed, so a determined actor can still POST a fake total / inflate
  `Y`. The rate limit bounds it; turn on Turnstile (below) if abuse appears.
- Behind `VITE_LEADERBOARD_ENDPOINT` — unset means the app just omits the
  standing line, so this is **optional**.
- **Rank and field size come from running counts.** Two small tables kept
  exact by triggers on `scores` (migration `0008_running_counts.sql`):
  `day_best` — each player's best total per `(city, date)` — and `day_hist` —
  one row per `(city, date)` whose `counts` JSON maps a total (`s450`) to how
  many players have exactly that best. A submit reads those two keyed rows
  (`STANDING_SQL`) in the same batch as its upsert; both board routes read
  them too (`dayStanding`). So `total`, the submit's `rank` and the viewer's
  `you.rank` are always exact and never re-read the day's scores. The
  triggers follow every write to `scores` (the upsert, the sign-in fold, the
  prune, a hand edit); the prune deletes old counts AFTER the scores.
- **The board's list comes from a snapshot.** D1 bills rows read against a
  daily cap the whole Cloudflare account shares, and an exact board read walks
  every score of the day — so both board routes serve one stored row per
  `(city, date)` instead (`board_cache`, migration `0007`;
  `boardSnapshot` in `leaderboard-lib.mjs`). It is rebuilt when older than
  `SNAPSHOT_TTL_MS` (10 minutes), and dropped at once by a submit that belongs
  on the shown list (`dropSnapshotIfListed`), by a sign-in that moves a
  device's rows to an account, and by a display-name change — so a streak on
  the list can be up to ten minutes old, while a player who makes the list
  sees themselves immediately. The payload holds the list and, server-side
  only, the player key behind each listed row (how the viewer's row is
  flagged). `topScores` is the exact read both are tested against. Budget and
  per-route costs: `docs/OPERATIONS.md` §D1 read budget.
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
  returns it — keyed by the same player key as the scores, and kept in its own
  table so it **survives** the retention prune. The UI shows the server streak
  when present, else the local one (signed in: the larger of the two). A day
  older than the last one counted changes nothing (`advanceStreak`), and the
  account fold's streak merge (`mergeStreaks`) follows the same rule.

Request/response shape:

- **Submit:** `POST { city, date, score, clientId, lineup?, rounds?, streak?, token?, turnstileToken? }`
  → `{ ok, rank, total, streak? }` (`streak` = `{ current, best }`). `rounds`
  is the per-round detail `[[lat, lng, score] × 5]` (must add up to `score`);
  with a valid session `token` the score is the account's. `streak` is the
  device's own local streak for that city `{ current, best, last }`; a
  plausible one is merged into the server's row, so a day whose submit never
  arrived cannot leave the server's streak behind the player's. A token that no
  longer resolves is not an error — the day counts for the anonymous device.
- **View as yourself:** `POST /board { city, date, clientId?, token? }` → the
  GET's payload below plus `you: { index, rank, score } | null` — where the
  asker stands (the account if `token` is a live session, else the device
  `clientId`): `index` into `scores[]`, or `null` with the true `rank` when
  they placed below the top 100; `you: null` when they have no score that day
  or sent no identity. A dead token is not an error for this read. The id is
  matched server-side only and never returned. This is what the app calls; the
  GET stays for older clients.
- **View:** `GET ?city=&date=` → `{ ok, total, scores[], names[], streaks[], rounds[] }` —
  the day's top 100 scores (desc; equal scores in a stable order). `names[i]`
  is a signed-in player's display name, `''` for an anonymous one;
  `streaks[i]` is that player's current streak when `date` is the latest day
  they played, else `0`; `rounds[i]` is the points that player scored on
  each round of their best row (`[pts × 5]`, adding up to `scores[i]`), or
  `null` when none is stored — **points only, never the guess coordinates**
  held in `scores.rounds`. **Never ids or tokens** (nor a username, unless the player left the display name blank — it then defaults to it). Powers the "🏆 View
  leaderboard" button; rate-limited and city/date-validated like the POST.
- **Accounts** (all `POST`, JSON; the last path segment is the route; a token
  never travels in a URL):
  - `/register { username, pass, name?, clientId? }` → `{ ok, token, username, name }`
  - `/login { username, pass, clientId? }` → `{ ok, token, username, name }`
    (one `401 wrong username or password` for every failure)
  - `/logout { token }` → `{ ok }`
  - `/me { token, streaks? }` → `{ ok, username, name, streaks[], days[] }` —
    `streaks` in is the device's local streaks, one per city
    (`[{ city, current, best, last }]`), merged into the account's; the answer
    is the account's streak in every city and its results inside the
    submission window (`[{ city, date, lineup, score, rounds }]`)
  - `/history { token, days? }` → `{ ok, username, name, days[] }` — the
    account's lifetime history, one `{ city, date, score }` per city-day at the
    day's best, from every device; totals only, for the stats page (PLAN
    §5.14). Read from **`day_scores`** (migration `0006`: `client_id` =
    `acct:<id>`, `city`, `date`, `score`; never pruned), which is topped up
    from `scores` on every read and for every account just before the retention
    prune. `days` in is the device's own saved days as `[city, date, score]`
    tuples (max 100 a request; bounded by `validateHistoryDays`), merged in
    keeping the higher score
  - `/name { token, name }` → `{ ok, username, name }`
  - `/password { token, pass, newPass }` → `{ ok, username, name }` — `pass`
    is the current password's key (`401 wrong password` otherwise); every
    other session of the account is ended. A _forgotten_ password is reset by
    the owner with `npm run account:reset-password` (`docs/OPERATIONS.md`),
    never through the worker.

  `pass` is the 64-hex key the browser derives (PBKDF2), never the password.
  `clientId` hands the device's anonymous scores and streaks to the account.
  `/register`, `/login` and `/password` sit behind `LOGIN_LIMITER` (5/min) and
  answer `503 accounts disabled` without that binding.

> ⚠️ **Migration `0008_running_counts.sql`: migrate FIRST, run the check, then
> deploy.** The worker reads `day_hist` / `day_best` on every submit and every
> board read, so deployed ahead of the migration submits answer 503 **and the
> score is not recorded**. The migration creates triggers, which D1's remote
> apply has mishandled before: `docs/OPERATIONS.md` has the one-line check
> (must print `3, 0, 0, 0, 0`), the fallback and the rollback. The migration
> alone is harmless to the old worker.

> ⚠️ **Migration `0007_read_budget.sql`: migrate FIRST, then deploy.** The
> worker reads `board_cache` on every board read, so deployed ahead of the
> migration both board routes answer 503, `/name` fails, sign-in stops adopting
> a device's scores, and the daily prune re-runs on every submit (details in
> `docs/OPERATIONS.md`). The migration alone is harmless to the old worker.

> ⚠️ **Shipping accounts: migrate FIRST, then deploy.** The worker code reads
> `scores.rounds` and joins `accounts` on every submit and every board read,
> so deployed ahead of migration `0005_accounts.sql` it answers 503 to
> everything (the game hides the leaderboard and carries on, but no score is
> recorded until the migration lands). The migration alone is harmless to the
> old worker. Commands: `docs/OPERATIONS.md` §Leaderboard worker.

Tests: `leaderboard.test.mjs` (pure validation), `leaderboard-db.test.mjs`
(board/standing SQL, the board snapshot, the running counts checked against the rows through every kind of write, and the pinned query plans), `accounts.test.mjs` (validation, the streak merge, the
account SQL) and `accounts.handler.test.mjs` (the account routes end to end) —
the last three run against real SQLite with the real migrations
(`d1-test-helper.mjs`); `leaderboard.handler.test.mjs` covers the abuse
controls with a mocked D1.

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
