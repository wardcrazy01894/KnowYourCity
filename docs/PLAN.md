# KnowYourCity — Implementation Plan

A daily map-guessing game for **local** points of interest, à la
[maptap.gg](https://maptap.gg) / GeoGuessr Daily, starting with **St.
Petersburg, FL**. Hobby project, shared with friends. Free to run ($0/month, no
credit card).

> How maptap.gg actually works (researched): it shows a **text clue** and you
> tap a **3D globe** — no photos, distance-scored, 5 rounds/day, same set for
> everyone (date-seeded). We mirror that loop but for one city on a flat
> satellite map, which is more fun for local play.

---

## 1. Core concept (v1)

- Each **day** (rolling over at midnight in the city's timezone), everyone gets the **same 5 places** for that city.
- For each place we show its **name** (+ optional one-line clue). No photo yet.
- Player drops **one pin** on a **satellite map** of the chosen city.
- Score = distance-based, GeoGuessr-style decay, retuned for city scale.
- After 5 rounds: results screen + **Wordle-style shareable** text. Streaks
  persist locally.

**Explicitly OUT of v1** (designed-for, not built): photo rounds, accounts. The
data schema and a `photoUrl` field leave a clean seam for photo rounds.
(Multi-city was originally deferred too, but shipped in v1 — see §9. A **daily
leaderboard** also shipped post-v1 — see §11; it adds the project's first
persistent storage, Cloudflare D1. **Optional accounts** followed on top of
it — §11.7.)

---

## 2. Architecture at a glance

```
Browser (static site, no backend)
 ├─ public/locations.<id>.json   ← per-city curated datasets (committed)
 ├─ lib/daily.ts                 ← date → seed → pick the day's 5 (override or PRNG)
 ├─ lib/scoring.ts               ← 0–100 score; point + polygon branches (§5.4)
 ├─ lib/geo.ts                   ← pure geometry: point-in-polygon, edge distance, haversine
 ├─ lib/storage.ts               ← localStorage: streak/history/resume
 ├─ lib/devmode.ts               ← URL modes: ?reset / ?shuffle / ?polygons
 ├─ lib/sound.ts                 ← Web Audio score-feedback cues
 ├─ lib/log.ts                   ← console + buffered logging (kycDumpLogs)
 └─ components/
     ├─ App          → load data, resolve the day, mute toggle, render Game
     ├─ CityPicker   → landing screen: choose a city; bonus cities in a drop-down (see §9)
     ├─ LeaderboardBrowser → today's board for any city, no finished game needed (§11)
     ├─ Stats        → "Your stats": per-city days played, average, best, streaks, 30-day strip (§5.14)
     ├─ Game         → 5-round flow (guess → reveal → next → results)
     ├─ MapGuess     → Leaflet + free satellite tiles, pin + reveal line
     ├─ Results      → totals, streak, share string, "Learn about today's locations"
     ├─ DayRecap     → all 5 guesses on one map + a blurb per place (§5.13)
     ├─ RecapMap     → read-only Leaflet map of every round (numbered markers)
     ├─ DatasetSearch→ "is it in the list?" lookup (lib/search.ts)
     └─ BugReport    → in-app bug form → worker → GitHub issue (lib/report.ts)
```

No server: "same 5 for everyone" is achieved purely by seeding a PRNG with the
date string in the city's timezone (St. Pete → `America/New_York`), so two
browsers compute the identical selection offline.

### Tech stack (locked)

- **React + TypeScript + Vite**, static build.
- **Leaflet** for the map; **free satellite tiles** (Esri World Imagery default,
  optional Mapbox Satellite via free token).
- **GitHub Pages** for hosting (free), served at the custom domain
  **knowyourcity.gg** (`vite.config.ts` sets `base: '/'`).

---

## 3. Repo structure

```
KnowYourCity/
├─ index.html
├─ package.json            scripts: dev, build, test, lint, fetch-pois,
│                          fetch-food, build-city, add-polygons, deploy, …
├─ vite.config.ts          base: '/'
├─ tsconfig.json · eslint.config.js · .prettierrc.json
├─ .env.example            optional client config (Mapbox tiles, bug-report
│                          endpoint, Turnstile, CF Web Analytics)
├─ README.md · CLAUDE.md · BACKLOG.md
├─ public/
│   ├─ locations.<id>.json      per-city datasets (stpete, seattle, …)
│   ├─ blurbs.<id>.json         per-city location write-ups for the day recap (§5.13; optional per city)
│   ├─ favicon.svg/.ico · apple-touch-icon.png · og-image.png   icons + share image
│   ├─ robots.txt · sitemap.xml  crawler directives (guarded by seo-meta.test.ts)
│   └─ (cities.json at repo root is the city registry)
├─ scripts/
│   ├─ fetch-pois.mjs           Overpass landmarks → data/candidates.json
│   ├─ fetch-food.mjs           Overpass food/drink → data/food-candidates.json
│   ├─ build-city.mjs           assemble a city's locations.<id>.json
│   ├─ add-polygons.mjs         backfill park/golf footprint rings from OSM
│   ├─ apply-difficulty.mjs     fame → difficulty enrichment (+ -lib.mjs)
│   ├─ detect-chains.mjs · normalize-chains.mjs · add-chain-branches.mjs   local-chain disambiguation
│   ├─ chain-grouping.mjs       shared chain name-grouping lib (no CLI)
│   ├─ check-chains.mjs         flag national chains that leaked past the fame pass
│   ├─ assign-flagship-pins.mjs flagship-branch pin assignment for chains
│   ├─ places-freshness.mjs · places-apply.mjs · places-vet-apply.mjs   Google Places open/closed sweep
│   ├─ fame-prescore.mjs        score the obscure tail from Wikipedia pageviews (free) before research
│   ├─ gen-fame-workflow.mjs · harvest-fame-transcripts.mjs   crash-safe fame pass
│   ├─ nearby-sweep.mjs         block-radius sweep around a new location
│   └─ protect-main.sh          (re)apply branch protection
├─ data/
│   ├─ fame-<city>.json         committed fame caches (re-cap without re-research)
│   ├─ stpete-manual.json       manually curated St. Pete additions
│   └─ candidates.json …        gitignored pipeline output (for curation)
├─ src/
│   ├─ main.tsx · App.tsx · index.css · vite-env.d.ts
│   ├─ types.ts                 Location, GameState, RoundResult, Guess…
│   ├─ data/
│   │   └─ dailyOverrides.ts    hand-curated daily puzzles keyed "cityId:YYYY-MM-DD"
│   ├─ lib/                     daily · scoring · storage · devmode · sound · log
│   │                           · cities · search · report · analytics · blurbs · tiles
│   │                           (+ co-located *.test.ts; locations.test.ts guards data)
│   └─ components/              Game · MapGuess · Results · DayRecap · RecapMap ·
│                               CityPicker · DatasetSearch · BugReport ·
│                               AccountDialog (+ tests)
├─ worker/                      Cloudflare Workers: bug report → GitHub issue;
│                               leaderboard + accounts → D1 (leaderboard.mjs,
│                               accounts-lib.mjs + migrations/)
├─ .github/                     workflows/ci.yml · workflows/deploy.yml · pull_request_template.md
├─ .claude/                     settings.json · hooks/ · skills/
└─ docs/
    ├─ PLAN.md (this file)
    ├─ DATA-SOURCING.md
    ├─ OPERATIONS.md
    └─ QUESTIONS-FOR-ALEX.md
```

---

## 4. Milestones (status)

| #      | Milestone                                                                            | Status                                                                                                               |
| ------ | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| **M0** | Scaffold: Vite+React+TS, deps, `npm run dev`                                         | ✅ done                                                                                                              |
| **M1** | Domain core: `types.ts`, `daily.ts`, `scoring.ts` (+ tests)                          | ✅ done                                                                                                              |
| **M2** | Data pipeline + curated per-city `locations.<id>.json` (St. Pete 373; 4 more cities) | ✅ done                                                                                                              |
| **M3** | Map: `MapGuess` — satellite tiles, pin, reveal line, bounds                          | ✅ done                                                                                                              |
| **M4** | Game flow: round → reveal → next → finished                                          | ✅ done                                                                                                              |
| **M5** | Persistence: resume + streak/history                                                 | ✅ done                                                                                                              |
| **M6** | Results + Wordle-style share string                                                  | ✅ done                                                                                                              |
| **M7** | Deploy to GitHub Pages                                                               | ✅ done — live at <https://knowyourcity.gg/> (custom domain since 2026-06-10; auto-deploys on every merge to `main`) |

v1 is feature-complete, live, and playable. Remaining work (grow datasets,
photos, …) is tracked in `BACKLOG.md`. CI gates every PR with
typecheck/lint/format/test/secret-scan; `main` is protected (PR-only).

---

## 5. Game mechanics detail

### 5.1 Deterministic daily selection (`src/lib/daily.ts` — implemented)

- `getDateKey()` → `"YYYY-MM-DD"` for the city's timezone (`America/New_York`),
  so the puzzle rolls over at **midnight Eastern**, DST-aware (via `Intl`).
  Each future city carries its own IANA timezone.
- `hashStringToSeed(dateKey)` (cyrb53) → 32-bit seed.
- `mulberry32(seed)` → PRNG; Fisher–Yates shuffle of the **id-sorted** list.
  Same date + same list ⇒ identical picks in identical order, every browser.
  No `Math.random()`.
- **Round structure** — two plans, chosen automatically:
  - **Difficulty plan** (`DIFFICULTY_PLAN`, default): when **every in-play**
    location in the city carries a `difficulty`, the 5 rounds run **easy → easy →
    medium → medium → hard** (gentle warm-up, hardest finisher). Within each slot
    we _layer both_ constraints — prefer a location of that difficulty whose
    **category** hasn't appeared yet today — so a day doesn't turn into five
    restaurants. On top of that a **non-food floor** (`MIN_NON_FOOD_PER_DAY = 1`)
    reserves a pick for a park/landmark/museum so a day is never all
    cafés/restaurants/bars — without breaking the difficulty ramp (only a non-food
    _of the slot's difficulty_ is preferred). If a difficulty bucket runs short,
    the slot falls back to any remaining location (still preferring a fresh
    category).
  - **Play cap** (`City.playCap`): big/uncapped cities would otherwise be
    almost all food by fame rank. A city may cap its daily play set to the
    top-`playCap` rows by fame (`inPlay: true`), rebucketed **40% easy / 40%
    medium / 20% hard** (e.g. 500 → 200/200/100). The rest stay in the dataset as
    `inPlay: false` with their `fameScore` but **no** `difficulty`; selection
    filters them out. Current caps: St. Pete 400, Ann Arbor 300, State College
    200, Seattle 500, Chicago 700, Richmond 400, Midlothian 60. See `docs/DATA-SOURCING.md` §4c.
  - **Category plan** (`CATEGORY_PLAN`, legacy fallback): for cities **not yet
    enriched** with difficulty, the 5 rounds are filled by category in order —
    **cafe → restaurant → bar → landmark → wildcard** (_landmark_ = anything that
    isn't a cafe/restaurant/bar; _wildcard_ = any remaining). Empty buckets fall
    back to any remaining location.
  - **Daily overrides** (`src/data/dailyOverrides.ts`): a hand-curated escape
    hatch — a `Record<"cityId:YYYY-MM-DD", string[]>` map of location IDs. When
    a key matches today's selection seed, `selectDailyLocations` returns those
    IDs in the given order instead of running the PRNG. Used to hand-pick a set
    for special days or to guarantee variety during a launch window, and by
    `npm run pin-day` to freeze a live day before a dataset edit (§5.2). Only
    affects the matching date; all other days use the PRNG as normal.
    Unresolved or `inPlay:false` IDs in an override fall back to the PRNG
    LOUDLY (`console.error` naming the seed and dropped ids — #112), so a
    malformed entry degrades gracefully but never silently.
  - Either way a full set of 5 is always returned. Cities are enriched one at a
    time (St. Petersburg first); see §5.3b and `docs/DATA-SOURCING.md`.

### 5.1b Difficulty (`difficulty: 'easy' | 'medium' | 'hard'`)

Each location's difficulty is the **inverse of its local fame** — how many
residents would instantly recognise it. Fame is scored 0–100 by a one-time
**agentic web-research pass** (TripAdvisor "things to do"/"best of" presence,
Google/Yelp review counts _relative to the city_, Wikipedia). Every enriched
city today sets a **`playCap`** (see §5.1 and `docs/DATA-SOURCING.md` §4c), so
the live bucketing is **count-based over the in-play set — 40% easy / 40% medium
/ 20% hard** (e.g. St. Pete 373 → 149/149/75, Seattle 500 → 200/200/100). An
_uncapped_ enriched city (none currently) would instead bucket by **city-relative
percentile** with a narrow-easy split — top 20% easy / next 45% medium / bottom
35% hard — keeping "easy" close to "everyone knows it" even when a city has few
true icons. Either way fame is calibrated to **down-weight tourist/critic fame**
(Michelin/James Beard/TripAdvisor rank, lore-only Wikipedia) and **up-weight raw
local ubiquity** — see `docs/DATA-SOURCING.md`.

### 5.2 Daily selection integrity — a set day never changes (owner rule)

Selection is a function of `(dateKey, list, overrides)`. For most days the
`overrides` map has no entry and selection is purely deterministic from
`(dateKey, list)` — which means **editing a city's location list re-rolls the
PRNG pick for every non-overridden date**, including the day players are
living through. v1 originally accepted that as a friends-game tradeoff; it
bit for real when a mid-day venue add re-rolled a live lineup (#151), and the
rule is now the opposite: **once a day's lineup is set it never changes.**
`npm run pin-day -- <city>` freezes the city-local current day as a
`DAILY_OVERRIDES` entry (computed with the real selection code; `--ref <sha>`
restores a day an edit already re-rolled) and is a **mandatory step before
any dataset-changing PR** — see `docs/DATA-SOURCING.md` §4 and the
`add-location` / `add-or-update-city` skills. Past days and not-yet-played
future days still shift on edits (nobody is mid-game in them); the live day
is what the pin protects.

**Sweep expired entries when you pin.** A pinned day that has passed can no
longer match a seed, but it still counts for the cross-day uniqueness guard in
`src/lib/locations.test.ts` — and the PRNG that `pin-day` freezes is free to
re-pick a venue an expired day used, which fails CI on a pin that is perfectly
correct. Delete the past-dated entries in the same PR (git history keeps them).

### 5.3 List size vs repetition

5 unique places/day. With **N** curated locations, you can run ~`N/5` days
before a place _must_ repeat, and repeats feel frequent well before that.
**Launch target per city: ~200 locations** (so repeats are rare). Food & drink
(restaurants/bars/cafés) is the bulk of each city's dataset — pulled inclusively
by `fetch-food` — alongside notable landmarks from `fetch-pois`.

### 5.3b Difficulty rollout (per city)

Difficulty is added **one city at a time** (each needs its own fame pass). A city
without it keeps the legacy category plan, so partial rollout is safe.
**Status: all 5 main cities enriched — St. Petersburg, State College, Ann Arbor,
Seattle, and Chicago — plus the bonus cities Richmond (playCap 400) and
Midlothian (playCap 60). The
difficulty rollout is complete for every registered city.**
Re-run a city's pass when its dataset changes materially, and any newly-added
locations must be scored too (the percentile buckets are city-relative, so they
shift when membership changes — same tradeoff as §5.2). The pass is now driven by
the generalized, re-runnable `scripts/apply-difficulty.mjs <city>` (it generalizes
an earlier St. Pete-only one-off pass, since removed).

### 5.4 Scoring (`src/lib/scoring.ts` — implemented)

Per-round score is on a **0–100 scale** (perfect day = **500**), with a linear
falloff between a "perfect radius" and **`ZERO_DISTANCE_M`** (5 km → 0).
`scoreForDistance(distanceMeters, perfectRadiusM)` is the pure core;
`scoreGuess(location, guess)` picks the radius per location and returns
`{ distanceMeters, score }`. There are **four branches**:

1. **Polygon + inside** — a guess inside `location.polygon` scores **100** with
   `distanceMeters: 0` ("0 m" is honest: you were inside the shape).
2. **Polygon + outside** — distance is measured to the **nearest polygon edge**
   (not the centroid), and the falloff starts **at the edge** (perfect radius 0):
   even 1 m outside is < 100. No freebie ring outside a polygon.
3. **Point + large-footprint category, no polygon** (`park`/`golf_course` that
   wasn't matched/kept by the backfill) — centroid distance with the legacy
   **`LARGE_FALLBACK_RADIUS_M`** (300 m) freebie, so a dropped park doesn't
   regress. These should be resolved via the §4d backfill report, not left.
4. **Point + normal category** — centroid distance with the tightened
   **`POINT_PERFECT_RADIUS_M`** (100 m) freebie. Polygons removed the need for
   the old generous 300 m point radius.

Polygon geometry is computed by pure helpers in **`src/lib/geo.ts`**
(`pointInPolygon` ray-cast with inclusive boundary, `distanceToPolygonMeters`
via a local equirectangular projection, `haversineMeters`, `douglasPeucker`).
Footprints are backfilled offline by **`scripts/add-polygons.mjs`** (see
DATA-SOURCING.md §4d) and shaded on the map at reveal (`MapGuess`). All radius
constants are tunable after playtest.

**Polygon coverage: all seven cities are complete.** Every in-play
`park`/`golf_course` either has a polygon or is deliberately point-only —
buildings, sub-features smaller than the freebie radius, and no-single-footprint
entities — recorded with a reason in **`data/point-only-by-design.json`** and
guarded by a completeness test in `src/lib/locations.test.ts`.

### 5.5 Round flow (`Game`)

`guessing` → submit → `revealed` (truth marker + distance line) → next →
… → `finished` → `Results`. Resume mid-day from localStorage if the player
reloads.

### 5.6 Persistence (`storage.ts`)

`localStorage` key namespaced with `STORAGE_VERSION`. Stores in-progress game
(to resume), `history[]`, and `streak`. **Load must tolerate old/corrupt data**
and fall back to defaults — never throw on read, or a schema bump bricks
returning players.

### 5.7 Share string (`src/lib/share.ts` → `buildShareString`, pure)

```
Know Your City — <City>
2026-06-06 · 428/500
🟩🟩🟩🟨⬛
```

Emoji tiers by round score on the 0–100 scale (🟩≥80 🟨≥50 🟧≥20 ⬛<20). A
**perfect 100** swaps its 🟩 for a special emoji from `PERFECT_EMOJIS`
(🎯 💯 🏆 🥇 ⭐ 👑) via `perfectEmoji(dateKey)` in `scoring.ts`:
**one emoji per day**, rotating through the list in order by calendar day, so
every 100 on a given day shows the same emoji and everyone's card agrees.
The results list and day recap rows use the same emoji. It still
counts as a green for the celebration. No coordinates → no spoilers. Copied via `navigator.clipboard`.

### 5.8 Clues

Each location has an optional one-line `clue`. **Hidden by default** in v1
(`SHOW_CLUES = false` in `Game.tsx`) for more challenge; kept in the data so it
can be toggled on or made a per-game setting later.

### 5.9 Local testing & logging

URL params (all client-side, no build flags; see `src/lib/devmode.ts`):

- _(none)_ — normal: today's 5, progress persists.
- `?reset` (alias `?fresh`) — same 5 for the day, wipe progress every refresh.
- `?shuffle` (alias `?random`) — a brand-new random 5 every refresh.
- `?date=YYYY-MM-DD` — play a specific day's puzzle.
- `?polygons` — dev verification round: every polygon location in the city in
  one game (sorted by id), so each shaded boundary can be checked against the
  map. See `selectPolygonLocations` in `daily.ts`.

**Storage isolation.** Only the official daily writes the real per-city save
(`<city>`). Every non-official mode is namespaced so it can't bump the real
streak/history or clobber an in-progress daily: `?shuffle` → `<city>__shuffle`,
`?date=` → `<city>__date`, `?polygons` → `<city>__polygons` (see
`resolveMode` in `src/lib/mode.ts`). A startup reset is likewise scoped to the
active mode's namespace — `?reset`/`?fresh` clear the official daily (replay it
fresh), while `?shuffle` clears only its own scratch.

- `?debug` (or `localStorage kyc:debug='1'`) enables verbose `debug` logs.

Logging (`src/lib/log.ts`): `[KYC]`-prefixed console output + an in-memory ring
buffer + uncaught-error/rejection capture. In the browser console,
`kycDumpLogs()` prints the full session log and copies it to the clipboard — the
intended way to capture a repro and hand it to a developer.

### 5.10b Utilities: dataset search + bug report

- **Dataset search** (`DatasetSearch` + `src/lib/search.ts`): pick a city, type a
  name, and see if it's in that city's list (autocomplete via `searchLocations`,
  exact check via `isIncluded`). Reachable from the picker and the game header.
- **Report a bug** (`BugReport` + `src/lib/report.ts`): an in-app form — type
  what broke, hit send. If `VITE_BUG_ENDPOINT` is set it POSTs to a serverless
  function (`worker/`, a Cloudflare Worker holding the GitHub token) that **files
  a GitHub issue** with city/date/URL/browser + session logs attached. If not
  configured, it falls back to opening a prefilled GitHub issue page. The token
  is never in the client bundle. The worker is hardened for a public endpoint:
  defangs `@mentions`/code-fences/Markdown links + raw HTML (`<`/`>`
  entity-escaped — GitHub keeps allowed tags) + issue-refs (`#123`), and embeds
  only the parsed-and-defanged own-origin URL; Origin allowlist, payload caps,
  optional Cloudflare Turnstile + per-IP rate limit (native Rate Limiting
  binding, with a KV-counter fallback). Go-live checklist in
  `worker/README.md`.

### 5.10 Sound feedback

On each reveal, `playScoreSound(score)` (`src/lib/sound.ts`) plays a synthesized
cue by tier — **perfect** (100): bright arpeggio; **good** (green, ≥80): rising
chime; **mid** (yellow, ≥50): single note; **womp** (<50): descending womp-womp.
Sounds are generated with the Web Audio API (no audio files to bundle/license),
created on the submit click (satisfies browser autoplay rules). A 🔊/🔇 header
toggle mutes them (persisted in `localStorage`). `scoreTier` is pure + tested.

### 5.11 Strong-finish celebration

When the results screen mounts after a strong day it fires a one-shot
celebration: a confetti shower (`fireConfetti`, `src/lib/confetti.ts`, via
`canvas-confetti`) plus a crowd cheer (`playCheer`, `src/lib/sound.ts`). It
triggers when `shouldCelebrate(results, totalScore)` (`src/lib/celebrate.ts`,
pure + tested) is true — i.e. **4+ greens** (rounds ≥80, same tier as the 🟩 bar)
**or a total over 400** (of 500). A `useRef` guard in `Results` makes it fire
exactly once even under React StrictMode's dev double-mount.

Confetti is a big lower-centre pop followed by ~2s of side-cannon shower (the
shower is skipped under `prefers-reduced-motion`, but the pop still shows so the
moment is always acknowledged). It's visual, so it ignores the mute toggle;
`canvas-confetti` renders its own fixed, `pointer-events:none` canvas and removes
it when done, so it never blocks the results card or leaderboard. The cheer is a
short **CC0 / public-domain** applause clip (`src/assets/cheer.mp3`, BigSoundBank)
played via a reused `Audio` element and gated by mute like the round cues — real
recorded applause reads better than synthesis, which is why this one feature is
the exception to the otherwise file-free Web Audio approach in §5.10.

### 5.12 Stale tabs: auto-reload + midnight rollover (day-advance is a click)

Two mechanisms keep a long-lived tab correct without ever yanking the player:

- **New-deploy auto-reload** (#127): the app polls `/version.json` (5-min
  interval + tab focus; `fetchRemoteHash` in `src/lib/version.ts` logs its
  failures) and compares the build hash baked in at compile time. On a
  mismatch it reloads **only when non-disruptive** — `shouldDeferReload` defers
  mid-round and on a past day's results; a later check retries once it's safe.
- **Midnight rollover freeze** (#154): the official selection seed embeds the
  city-local date, so a re-render after midnight would otherwise remount the
  game and drop the player into the new day. `resolveSessionMode`
  (`src/lib/mode.ts`, pure + tested) freezes the mounted session's mode
  whenever adopting the rolled seed would disturb a saved game (same rule as
  `shouldDeferReload`). **Day-advance is the player's click**: once the
  city-local day moves past the results screen's date, `Results` shows a
  "▶ Play today's puzzle" button (official mode only — non-official modes
  aren't tied to today's official puzzle, so the button would lie there:
  `?date=` keeps its fixed override across a reload, `?shuffle` just rolls
  another random set) whose reload re-resolves the day fresh and picks up any
  pending deploy with it.

Append **`?celebrate`** to the URL to force the celebration on the results screen
regardless of score, for previewing/tuning (`isCelebrateTest`, `src/lib/devmode.ts`).

---

### 5.13 Day recap: every guess on one map + a blurb per place

After the share card, a deliberately **large** "📍 Learn about today's
locations" button (full width, above the per-round list — regulars who've seen
the results screen a hundred times should still notice it) opens the
**DayRecap** screen:

- **RecapMap** — a read-only satellite map (same tile layer as play,
  `src/lib/tiles.ts`) showing all five rounds at once: numbered green markers
  for the real spots (play order), amber pins for the player's guesses, a
  dashed line per pair, and the footprint polygon where a location has one.
  Tapping a card frames that round; tapping it again frames the whole day.
- **One card per location** — number, name, category, the round's emoji tier (a
  perfect 100 shows its special emoji, §5.7) / distance / points, and a short **blurb**: why the place matters, a bit of
  history, or a fun fact, with optional "read more" links.

Blurbs live in a **per-city sidecar**, `public/blurbs.<cityId>.json`, keyed by
location id (schema + authoring in DATA-SOURCING §4f) — not on the `Location`
rows, so the pipeline's dataset rewrites can't drop them and the prose is only
fetched when the recap opens. **Rollout is incremental by design:** a city with
no sidecar (HTTP 404), or a location with no entry, shows the placeholder
_"Write-ups haven't rolled out for this spot yet — check back soon."_ — the map
and score facts work for every location from day one. The placeholder means
_never attempted_: a researched spot always carries a one-line **descriptor**
(what kind of place it is) even when it has no story, and the card shows
whichever of descriptor/story exist. `fetchBlurbs` never
throws (404 / offline / malformed file all degrade to placeholders, with a
warning in `kycDumpLogs`). Sourcing is web/LLM research (Wikipedia, local press,
the venue's site), **not** the paid Google Places API. **Sync:** every entry
carries a `writtenFor` snapshot; `apply-difficulty` follows renames, retires
dropped rows' blurbs and flags name/coordinate drift, and the guard test fails
CI on any stale entry (DATA-SOURCING §4f, `scripts/sync-blurbs-lib.mjs`).
Guarded by
`src/lib/blurbs.test.ts` (pure helpers), `blurbs.data.test.ts` (every sidecar
id must exist in its dataset), `RecapMap.render.test.tsx` and
`Results.recap.render.test.tsx`.

---

### 5.14 Your stats (`Stats`, `lib/stats.ts`)

A "📊 Your stats" link on the city picker and in the game header opens a page
of what **this device** has recorded (`Stats.tsx`, a thin shell over the pure
`buildStats` / `buildCityStats`). It needs no account and no worker.

- **Summary across cities:** finished games, distinct days, average, best total
  and perfect (500) days.
- **One card per played city**, most-played first: days played, average, best,
  current streak, best streak, perfect days, and a **30-day strip** ending
  today (`RECENT_DAYS`) — green ≥ 80% of the maximum, yellow ≥ 50%, red below,
  dark = not played. Each city uses its own calendar day.
- A day replayed on a changed lineup (§5.2) counts **once, at its best score**.
- The current streak shows the saved streak only while it is alive (last
  played today or yesterday in that city), else 0; the best streak always
  shows. Signed in, these are the synced streaks, because sync writes the
  merged streak into the same saved state (§11.7).
- **Signed in, it shows the account's whole history.** The page calls
  `POST /history` (`fetchHistory`) and gets one `{ city, date, score }` per
  city-day at the day's best, from **every device**, for as long as the
  account has existed. These come from **`day_scores`** (migration `0006`), a
  slim per-day table for accounts that is **never pruned** — `scores` keeps the
  heavy detail (per-round pins, lineups) for `RETENTION_DAYS` and is still
  pruned as before (§11 Retention). The stats are built over the **union** of
  those days and the device's own `history` (`bestByDay`): a day both know
  counts once at the better score, so nothing is lost and nothing is doubled.
  A city played only on another device gets its card.
- **How `day_scores` is filled** (all three keep the higher score for a day):
  (1) reading the history first copies in whatever `scores` holds for the
  account (`archiveDayScores`) — so today's game, or a day adopted from an
  anonymous device at sign-in, is already there; (2) the retention prune
  archives **every** account's days just before it deletes old `scores` rows,
  so a day is saved even if the account never opened its stats; (3) the stats
  page **uploads what only this device remembers** — `daysToUpload` picks the
  saved days the server lacks or has lower, and sends them oldest-first as
  `[city, date, score]` tuples, 100 a request, at most 5 requests a visit (the
  rest go on a later visit). An upload is unverifiable, like a streak claim and
  like the scores themselves, so the worker only bounds it
  (`validateHistoryDays`: a known city, a real day from `EPOCH_DATE_KEY` to
  that city's today, an integer total in range, one row per city-day).
- **Someone else's days are left out.** Sign-out leaves a city's finished
  days on the device, tagged with the account they were synced to (`owner`).
  Signed in as a different account, the page ignores those cities' device
  history (`ownState`); days never synced to any account still count, since
  signing in adopts them. A `401` from `/history` (session ended elsewhere)
  gets its own message rather than "couldn't reach the server".
- **Best-effort.** Signed out, the server is never asked and the page invites
  a sign-in; if the fetch fails it stays on the device's numbers and says so.
  The server's days are not written into the device's `history`, which is
  still not part of account sync (§11.7) — the account's copy lives on the
  server.
- **Accounts only.** `day_scores` holds no anonymous devices: their history
  stays on the device and is uploaded once they sign in.

## 6. Map integration (`MapGuess`)

- **Tiles (free)** — one shared layer factory, `makeTileLayer` in
  `src/lib/tiles.ts`, used by both `MapGuess` (play) and `RecapMap` (§5.13):
  - **Default — Esri World Imagery**, no API key. Required attribution:
    `Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS
User Community`. Native max zoom ≈ **19** → set `maxNativeZoom={19}`,
    `maxZoom={19}` (optionally let Leaflet overzoom to 20 by upscaling).
    Honesty note: Esri World Imagery is widely used in Leaflet via its public
    ArcGIS REST endpoint and is fine for a hobby project with attribution, but
    it is **not** a contractually "use it however" tile service — the sanctioned
    fallback if that ever becomes a concern is Mapbox.
  - **Optional — Mapbox Satellite** when `VITE_MAPBOX_TOKEN` is set: sharper,
    zoom to 22. Free tier, no credit card; token is public in the bundle, so
    restrict it by URL in the Mapbox dashboard.
- **Bounds:** each city's `bounds` (from `cities.json`) is passed to `MapGuess`
  as `maxBounds`, and `minZoom` is locked to the fit-to-bounds view, so players
  can't pan or zoom out past the city box.
- **Interaction:** click to place/move one pin; "Submit" freezes it. On reveal,
  draw the truth marker + a polyline to the guess, labelled with the distance.

### Anti-cheat (deliberate non-goal)

The answers ship in the per-city `locations.<id>.json` and are readable in devtools. For a friends
game this is **acceptable and intentional** — we will not add obfuscation
theater. If a public competitive version ever needs it, that requires a backend
that withholds coordinates until after submit (future work).

---

## 7. Map key handling

- Esri path needs **no key** → the app always works out of the box.
- Mapbox path: copy `.env.example` → `.env.local` (gitignored), set
  `VITE_MAPBOX_TOKEN`. `MapGuess` reads `import.meta.env.VITE_MAPBOX_TOKEN` and
  picks Mapbox when present, else Esri. Never commit `.env.local`.

---

## 8. Deployment

**Local dev:** `npm install` then `npm run dev` →
http://localhost:5173/ (the site serves from the root — `base: '/'`).

**GitHub Pages:**

1. `vite.config.ts` sets `base: '/'` (custom domain serves from the root).
2. **Auto-deploy** via `.github/workflows/deploy.yml` on every push to `main`.
   It **self-enables Pages** on first run (`configure-pages` `enablement: true`),
   so no manual Settings toggle. Public client config (`VITE_BUG_ENDPOINT`,
   `VITE_TURNSTILE_SITEKEY`, optional `VITE_MAPBOX_TOKEN`, optional
   `VITE_CF_BEACON_TOKEN` for Cloudflare Web Analytics) is read from repo
   **Variables** so it bakes into the build; unset is fine (bug form falls back
   to a prefilled issue; analytics is a no-op).
3. **Manual alternative:** re-run `deploy.yml` from the Actions tab
   (`workflow_dispatch`) to rebuild and republish `main` without a new commit.
4. App lives at `https://knowyourcity.gg/` (custom domain configured in repo
   Settings → Pages; DNS is an ALIAS at Porkbun → `wardcrazy01894.github.io`).
   Repo is **public** with branch protection enforced.

---

## 9. Multi-city (implemented)

The app ships **5 main cities** — St. Pete, State College, Ann Arbor, Seattle,
Chicago — and **2 bonus cities**, Richmond, VA and Midlothian, VA.
A **landing picker** (`CityPicker`) chooses the city; the choice is saved
(localStorage `kyc:city` + `?city=` in the URL). Each city is data:

```
City = { id, name, short, timeZone, bounds, target, playCap?, bonus? }   // cities.json (+ cities.ts)
```

**Bonus cities.** A city with `bonus: true` is left out of the picker's main
buttons and offered in a collapsed **"Bonus cities" drop-down** below them
(`MAIN_CITIES` / `BONUS_CITIES` in `cities.ts`; a native `<details>`, so it works
without script state and is keyboard-accessible). The flag is presentation
only: a bonus city has its own dataset, daily lineup, streak, leaderboard and
account sync exactly like a main one, and `?city=midlothian` opens it directly.
The "is a place in the game?" search and the leaderboards screen list bonus
cities in their own group.

(`target` caps the raw fetch — `null` = uncapped; `playCap` caps the daily play
set after enrichment — see §5.1 and `docs/DATA-SOURCING.md` §4c.)

- Data per city: `public/locations.<id>.json`, generated by
  `npm run build-city -- <id>` (landmarks + inclusive food, balanced + capped to
  `target`). Single source of truth `cities.json` is read by both the app
  (`src/lib/cities.ts`) and the build script.
- The engine is city-agnostic: `getDateKey(now, city.timeZone)`,
  `selectDailyLocations(list, "<id>:<date>")`, and `MapGuess`/`Game` take the
  city's `bounds`. Streaks/history are namespaced per city in localStorage.
- To add a city: append to `cities.json`, run `npm run build-city -- <id>`.

## 10. Decisions & open items

Resolved decisions are recorded in `docs/QUESTIONS-FOR-ALEX.md`. Still open:
must-include / banned lists per city, and growing each city to ~200 places.

## 11. Daily leaderboard + optional accounts (shipped post-v1)

Each finished **official** daily challenge tells the player where they placed:
"🏆 You placed 3rd of 47 today" (+ "top X%" once the field is ≥ 20). Anonymous
by default — **no account needed, no PII** — and **independent per city** (a
500 in State College is never ranked against a 415 in St. Pete). An optional
account (§11.7) adds a display name on the board and keeps streaks and today's
result in step across devices.

### Architecture

This is the project's **first persistent storage**. A second Cloudflare Worker
(`worker/leaderboard.mjs`, deployed from `worker/wrangler.leaderboard.toml`)
fronts a **Cloudflare D1** (serverless SQLite) table:

```
scores(city, date, client_id, lineup, score, rounds NULL, user_id NULL,
       created_at, updated_at,
       PRIMARY KEY(city, date, client_id, lineup))   + INDEX(city, date, score)
```

- `city` is part of the **primary key**, so leaderboards are independent by
  construction (not just a filtered query).
- `lineup` (a short hash of the day's location ids; migration `0003`) is also in
  the key, so one device can hold **more than one** row per `(city, date)`: if the
  official set changes under a player mid-day they may replay the new set, and
  that genuine second completion gets its own stored row. The day's board,
  though, is computed over each device's **best** score (one human = one
  competitor — a replayer's extra rows never inflate the field or occupy a
  second board slot); legacy rows predating lineups use the empty-string `''`
  bucket.
- Rank = count of devices whose best score beats yours + 1; ties share a rank
  (standard competition ranking); `total` = distinct devices on the board.
  UPSERT keeps the **max** score **per lineup**, so a reload of the same
  completion can't lower it or duplicate it (idempotent), while a
  changed-lineup replay still appends its stored row.
- Two routes on the one worker: **POST** submits a score → `{rank, total}`;
  **GET** `?city=&date=` views the board → `{total, scores[], names[],
streaks[], rounds[]}` (top 100, desc, equal scores in a stable order so the
  lists stay paired; **never ids or tokens** (nor a username, unless the player left the display name blank — it then defaults to the username); `names[i]` is a
  signed-in player's display name, `''` for an anonymous device — §11.7;
  `streaks[i]` is that player's current streak when `date` is the latest day
  they played, else 0, and a row shows it as 🔥N from 2 days up;
  `rounds[i]` is the points that player scored on each of the five rounds —
  see "Round scores" below). The account
  routes (`POST /register`, `/login`, `/logout`, `/me`, `/history`, `/name`,
  `/password`)
  are on the same worker — §11.7. The "🏆 View leaderboard" button on the
  results screen opens it, and a "🏆 Leaderboards" link on the city picker and
  in the game header opens the same board for **any city** without a finished
  game (`LeaderboardBrowser`: a city chooser over the read-only `Leaderboard`,
  each city on its own calendar day).
- **Round scores — what everyone got on each round.** A board row whose
  round detail the server holds is a toggle: tapping it opens that player's
  five round scores under the row (one row open at a time; a row with none
  stored stays plain). The board serves **points only**: `roundPoints`
  (`worker/leaderboard-lib.mjs`) reads the stored `scores.rounds` of the
  player's **best** row, re-validates it (five in-range whole numbers adding
  up to the row's score — else `null`) and drops the guess coordinates, which
  never leave the server on a board read. Deliberately **not gated** on having
  played: the board is already readable before playing, and five numbers name
  no place (unlike a pin on a map, which is why other players' guesses are not
  drawn). The rounds are positional, so for a player who finished a different
  lineup that day (a replay after a dataset change) "round 3" was a different
  place than the viewer's. The client re-checks the same shape
  (`parseRoundScores`), and a worker that predates this sends no `rounds`, so
  every row just stays plain. The client assigns display ranks (ties
  share a rank). **The viewer's own row is flagged by the server**: the client
  reads the board with `POST /board { city, date, clientId, token? }` (a POST
  so neither id travels in a URL), the worker resolves the viewer — the account
  if the token is live, else the device — and adds
  `you: { index, rank, score } | null` to the same payload (`viewerStanding`):
  `index` is their row in the shown list, or `null` with their true `rank` and
  best `score` when they placed below it. So the right row is highlighted even
  among tied anonymous scores, and on the standalone screen with no finished
  game. The id is used only server-side and never returned. Against a worker
  that predates `/board` the client falls back to the anonymous GET and to
  matching by score, then name (`buildLeaderboardRows`) — as it also does when
  the server has no score yet for a viewer whose results screen holds one (a
  submit still in flight, or failed). The GET is rate-limited like the POST and
  city/date-validated; the row cap keeps the anonymous list from being scraped
  wholesale.
- **Running counts.** "You placed Nth of Y" never re-reads the day. Two
  small tables, kept exact by triggers on `scores` in the same transaction as
  every change (migration `0008`): `day_best` holds each player's best total
  for a `(city, date)` (a player counts once, at their best, however many
  lineups they replayed), and `day_hist` holds, in ONE row per `(city, date)`,
  how many players have each best total. The field size is the sum of that
  row; the rank of a score is one more than the count of higher totals. A
  submit reads those two keyed rows (`STANDING_SQL`) in the same batch as its
  upsert, and so do both board routes (`dayStanding`) — so `total`, the
  submit's rank and the viewer's `you.rank` are always exact and cost the
  same at 10 players or 10,000. The triggers follow every writer: the
  keep-max upsert, a sign-in folding a device into an account, the retention
  prune, an edit by hand. Before this, each submit walked one row per player
  already on the board, so a day cost about players²/2 rows per city
  (OPERATIONS §D1 read budget).
- **The board's list is served from a snapshot** (`board_cache`, migration
  `0007`; `boardSnapshot`). D1 bills rows read against a daily cap shared by
  every game on the Cloudflare account, and an exact read walks the whole
  day — per request, so the square of the day's players over a day. Both
  board routes read one stored row per `(city, date)` instead: the top list,
  plus (server-side only) the player key behind each listed row, by which
  the viewer's row is flagged. It is rebuilt after `SNAPSHOT_TTL_MS`
  (10 minutes) and dropped at once when a submit belongs on the shown list,
  when a sign-in moves a device's rows to an account, and on a display-name
  change — so a player who makes the list sees themselves at once. Only the
  list can be stale (a streak on it); the numbers come from the running
  counts. The client still never lets the shown total fall below the one its
  own submit returned, or below its rank (`refreshStanding`). Costs per route
  and the runbook: OPERATIONS §D1 read budget.
- **D1 over KV/Durable Objects:** the rank query is a one-line indexed `COUNT`,
  `batch()` is atomic, and the relational shape is the natural home for the
  accounts tables (§11.7). KV can't rank without scanning; a DO-per-day is overkill
  and complicates cross-day/account queries.

### Identity

Identity is an anonymous random UUID minted in `localStorage` (`kyc:clientId`)
— or, for a signed-in player, the account (`client_id = acct:<id>`, §11.7).
Signing in sends the device id so the account adopts what the device already
played. Honest caveat: that adoption is **lossy** — a player who cleared
localStorage has no `client_id` to reattach, so some pre-account history can't
be linked. Accepted tradeoff of anonymous-first. (The `user_id` columns
reserved in migrations 0001/0002 were the original seam; accounts use the
player key instead and they stay NULL.)

### Per-player streak (server-side)

On each official submission the worker advances a **consecutive-day streak** for
`(city, client_id)` in its own `streaks` table (migration `0002`) and returns
`{ current, best }` in the response; the results screen shows the **server**
streak when present, falling back to the existing local streak when the
leaderboard is off. Each submit also carries the device's own streak for that
city (`{ current, best, last }`, bounded by `validateStreakClaims`); the worker
merges it into its row (`absorbStreak`, the account fold's `mergeStreaks`
rule), so a day whose submit never arrived cannot leave the server's count —
the one the board and this screen show — behind the device's. The claim is
unverifiable, like the scores; signed in, a save last synced to a different
account sends none (`submitClaim`). Kept in a separate table (not derived from `scores`) so a
long streak **survives the 90-day retention prune**. Same logic as the client's
nextStreak (same-day replay = no change, previous-day = +1, any gap = reset to 1; a late submit for a day OLDER than the last one counted changes nothing, so it cannot rewind the streak)
— keyed by the player key (the anonymous device id, or `acct:<id>`), per
city. Best-effort: a streak hiccup never fails the score
submission.

### Integrity (only the official challenge counts)

The client (`src/lib/leaderboard.ts`) submits **only** the official daily
challenge — `resolveMode` (`src/lib/mode.ts`) sets `official: true` only for today's date-seeded
set; **shuffle (`?shuffle`) and date overrides (`?date=`) never submit**, so the
board isn't polluted by results from a different set of places. Defence in depth,
the worker independently **rejects unknown cities** and any **date outside a
±1-day window** of the city-local "today" (it recomputes the date itself from an
inlined `CITY_TZ` map — keep it in step with `cities.json`; a test in
`worker/leaderboard.test.mjs` compares the two, and because the worker is
deployed by hand, **a new city has no leaderboard, server streak or synced
result until the worker is redeployed** — OPERATIONS §Leaderboard worker).

**Anti-cheat remains a non-goal** (§6): scores are client-computed, so a
determined actor can POST a fake total or inflate the "of Y" denominator. v1
mitigates with a per-IP rate limit (worker fails closed without one) and accepts
the residual; Turnstile is plumbed through and documented as the next step
(`worker/README.md`) if abuse appears.

### Retention (bounded storage)

Old daily boards have no value once the day passes, so the worker prunes
`scores` rows older than **`RETENTION_DAYS` (90)** (after first archiving
every account's days into the never-pruned `day_scores` — one slim row per
account, city and day, §5.14 —) — **lazily, from a submit,
at most once per UTC day** (`pruneIfDue`, marker in the `meta` table,
migration `0004`). It was a Cloudflare Cron Trigger until 2026-10-29; the
account's Workers Free plan allows 5 cron triggers per account and every slot
was in use, so all of Alex's leaderboard workers moved to the lazy prune (the
`scheduled` handler is kept for the day a cron is wanted again). A day with no
submits prunes nothing, which is harmless — nothing new aged out either. This
keeps the table bounded forever at no extra cost. The prune touches **only**
`scores` — never the per-player streak table — so a long streak survives even
after its early daily rows age out.

### Graceful + optional

Everything is behind `VITE_LEADERBOARD_ENDPOINT`. Unset, offline, a non-official
game, or any error → the standing line is simply omitted; the game never blocks.
The returned `{rank,total}` is cached under `kyc:lb:v1:<city>:<date>` so a reload
doesn't re-POST (and the UPSERT is idempotent if one races through). Local-first
testing flow (local D1, `wrangler dev`) is in `worker/README.md`.

### 11.7 Accounts + cross-device sync (optional)

`worker/accounts-lib.mjs`, `src/lib/account.ts`, `src/lib/sync.ts`,
`AccountDialog` — ported from CampusPinShowdown, reshaped for per-city boards
(YourSchoolAllStars' list shape for `/me`). An account is a **username, a
password and a display name — no email** (so there is no reset link; the
owner resets a forgotten password by hand, below, and the dialog says so).
Anonymous device play is unchanged: an account is never required. It lives in
the leaderboard worker, so it is offered only when
`VITE_LEADERBOARD_ENDPOINT` is set: a "👤 sign in / create account" link in
the header and on the city picker, and a "keep it on all your devices" link
next to the streak on the results screen. The sign-up form states that the
username is **not an email**, and both the form (`usernameProblem`) and the
worker (`validateUsername`) refuse anything with an `@`.

- **What signing in changes.** The device keeps a session token
  (`kyc:account` in `localStorage`); its daily scores are submitted with it
  and become the **account's** — one row per city board across all its
  devices, under the display name (2–20 Latin letters, digits, space,
  `_ . - '`; a short blocklist; changeable any time). Anonymous rows stay
  nameless. A board read returns `names[]` parallel to `scores[]` and
  `streaks[]` (`''` for an anonymous row) and **never** ids, usernames or
  tokens; the viewer's own row is flagged by the server (`POST /board`, §11) —
  by name among tied scores only as the fallback against an older worker
  (`buildLeaderboardRows`).
- **Storage model.** No new score tables: an account's rows are ordinary
  `scores`/`streaks` rows whose `client_id` is `acct:<id>`. A device id cannot
  contain `:`, so the key cannot be forged and every leaderboard query treats
  an account as one competitor unchanged. Migration `0005`: `accounts` holds
  username, name and the password hash; `sessions` holds the SHA-256 of each
  token (newest 10 per account); `scores.rounds` holds each round's
  `[lat, lng, score]` for the stored score — the detail another device needs
  to show the day. The `user_id` columns reserved in 0001/0002 stay unused.
- **Inheriting streaks (the owner's rule), city by city.** People had streaks
  before accounts existed, and the server's own streak table missed part of
  them (every failed submit). So on register/sign-in the server folds in the
  device's anonymous rows **in every city** (`foldIntoAccount`: scores move
  to the account, the better score wins a clash, the anonymous twin
  disappears from the board), and on every sync the device **vouches for its
  local streaks**, one per city (`streakClaims` → `/me`), which the server
  merges into the account's (`mergeStreaks`): the later last-played day
  decides, **the same day → the longer streak**, consecutive days → the run
  continues (earlier count + 1 at least), and a streak that had already
  lapsed does not come back (its `best` does). A computer on 12 and a phone
  on 5 become 12 on both. This is consistent with `advanceStreak`'s guard
  (a day older than the last one counted changes nothing): the side with the
  older last day never moves the date back or lowers the count, and the
  fold's write is refused if a submit advanced the row in between. A claim is
  unverifiable, like the scores — it is only bounded
  (`validateStreakClaims`: a known city, a real day inside that city's
  submission window, not before `EPOCH_DATE_KEY`, not longer than the game
  has existed, one per city).
- **Sync (`syncProgress`, signed in).** On load, on sign-in, on picking a
  city and whenever the tab becomes visible, the app POSTs `/me` (all of the
  device's streak claims) and applies the answer: **every city's streak**
  becomes the merged one, and for the **city in play, on its official daily**,
  `planSync` also handles today's game — a daily **finished on another device
  replaces today's game here** (also one only in progress) and the results
  screen shows it (score, recap map, rows) rebuilt from `rounds`
  (`gameFromDay`; the row must be for this city, this day and this lineup and
  add up, else it is ignored; the distance shown is recomputed the way a
  round is scored, so a polygon location still reads "0 m" inside); a day
  finished **here** that the account lacks is handed over once per page load.
  A day this device finished is never swapped out. Another city's finished
  day is picked up when that city is opened (its lineup is only loaded then).
  App remounts the Game when the game was replaced (`gameEpoch`) and has it
  re-read the streak otherwise (`syncEpoch`), so a pin being placed is never
  disturbed by a streak-only update. `?shuffle` / `?date=` / `?reset`
  sessions do not sync. Not synced: a game in progress, the history, the
  chosen city, the mute setting. (The stats page reads the account's past
  days from the server without storing them — §5.14.)
- **Signing out** first syncs once more, so the account gets whatever only
  this device has; if the server can't be reached the dialog says the
  progress isn't saved and signs out only on a second, explicit "Sign out
  anyway". It then returns the device to a fresh anonymous player **in every
  city** (`resetForSignOut`): the streak and today's game are dropped locally
  (they are the account's and return on the next sign-in), along with that
  day's history row so an anonymous replay is recorded normally; the rest of
  the history stays.
- **Whose save it is.** A synced save is stamped with its account
  (`PersistedState.owner`, per city). A session the **server** ended (`/me` → 401) only clears the token and keeps the saves, so the same player signing
  back in loses nothing — and if a _different_ account signs in on that
  device, `syncProgress` sees the stamp, resets those saves first, and claims
  nothing of the previous player's.
- **The streak shown.** Anonymous play is as before (the server streak when a
  submit returned one, else the local one). Signed in, the results screen
  shows the larger of the local (synced) streak and the submit's
  (`mergeStreak`), so a standing cached from before signing in cannot hide
  the account's longer streak.
- **Passwords** use a split KDF: the browser stretches the password
  (PBKDF2-SHA256, 150k iterations, salted with `kyc:v1:` + the username) and
  sends only that key; the worker stretches it again (1,000 iterations,
  random per-account salt) and stores that. The plaintext never leaves the
  device. Login answers one error for every failure, burns the same hashing
  for an unknown username, and sits with register behind a 5/min limiter
  (`LOGIN_LIMITER`: per IP + username for login and password change, per IP
  for register) that **fails closed** when unbound.
- **Changing and resetting a password.** Signed in, 👤 → **Change password**
  takes the current password and a new one (`POST /password`) and signs every
  other device out. A **forgotten** password has no self-service reset —
  there is no email to prove ownership with — so the owner sets a temporary
  one from their own machine: `npm run account:reset-password -- <username>`
  (`scripts/reset-password.mjs`; `docs/OPERATIONS.md`). It reproduces both
  halves of the split KDF (`clientKey` mirrors the browser's `derivePass`; a
  test pins them together), writes the new hash straight to D1 with the
  owner's Cloudflare login, and deletes the account's sessions. Streaks,
  scores and name are untouched. Nothing in the worker exposes it.
- **Worker and site ship separately.** The site deploys on merge, the worker
  by hand, so each tolerates the other's older version: an old worker answers
  account routes with `unknown city` (the dialog says accounts aren't on yet;
  sync does nothing) and ignores the `rounds`/`token` a new page sends, and a
  page cached from before accounts still reads the board (`scores` and
  `streaks` kept their shape).
- **Trust model:** unchanged — scores and streaks are client-computed, so
  anti-cheat stays a non-goal. The controls stop accidents, drive-by abuse
  and account takeover. Known, accepted: two accounts cannot be merged;
  display names are not unique (usernames are, and the board never shows
  them); sessions do not expire (a session ends by signing out, by changing
  the password elsewhere, by an eleventh sign-in, or by an owner reset).
