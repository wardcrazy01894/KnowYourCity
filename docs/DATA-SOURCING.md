# Data Sourcing — building the per-city location datasets

How we turn "all the stuff in St. Pete" into a curated list of **notable,
interesting** places (attractions, museums, golf courses, famous plazas,
well-known restaurants) while keeping out the mundane (laundromats, chain
salons, storage units).

The pipeline is **fetch → filter → human-curate**. A script proposes
candidates; a human (or `build-city`) makes the final per-city `public/locations.<id>.json`. We never auto-ship
a raw scrape — curation is what makes the game good.

---

## 0. Why these sources

| Source                           | Cost | Key? | License                                    | Good for                                  |
| -------------------------------- | ---- | ---- | ------------------------------------------ | ----------------------------------------- |
| **OpenStreetMap (Overpass API)** | free | none | ODbL (attribution + share-alike of _data_) | the bulk: POIs with coords + tags         |
| **Wikidata / Wikipedia**         | free | none | CC0 (public domain)                        | notability signal + landmark descriptions |

Both are free, no API key, no credit card. (Google Places was rejected: its ToS
forbids storing place data beyond 30 days, which a committed dataset
inherently does.) See the comparison the project was scoped from.

**Licensing obligation:** the shipped app must display
`Locations © OpenStreetMap contributors` (ODbL). Wikidata-derived facts are CC0
(no attribution required, but we credit anyway). This string lives in
each dataset's top-level `attribution` field.

---

## 1. Fetch — Overpass query

Each city's bounding box comes from `cities.json` (the live St. Pete box is
`[27.62,-82.78,27.87,-82.58]`, used in the example below).

The landmark query lives in `scripts/fetch-pois.mjs` → `buildOverpassQuery()`. It
requests an **allowlist** of high-signal tags only:

```overpassql
[out:json][timeout:60];
(
  nwr["tourism"~"attraction|museum|gallery|viewpoint|theme_park|zoo|aquarium"](27.62,-82.78,27.87,-82.58);
  nwr["leisure"~"golf_course|park|stadium|marina|nature_reserve|garden|dog_park|recreation_ground"](27.62,-82.78,27.87,-82.58);
  nwr["historic"](27.62,-82.78,27.87,-82.58);
  nwr["amenity"~"theatre|arts_centre|restaurant|bar|cafe"]["wikidata"](27.62,-82.78,27.87,-82.58);
  nwr["amenity"~"theatre|arts_centre|restaurant|bar|cafe"]["wikipedia"](27.62,-82.78,27.87,-82.58);
  nwr["building"="stadium"](27.62,-82.78,27.87,-82.58);
);
out center tags;
```

Notes:

- `nwr` = nodes + ways + relations; `out center` gives ways/relations a single
  representative lat/lng (good enough for a guessing game).
- Restaurants/bars/cafés are only pulled **if they carry a `wikidata` or
  `wikipedia` tag** — that's the notability gate that keeps random eateries out
  while letting famous ones (the kind with a Wikipedia page) in.
- Run it: `npm run fetch-pois` (Node 22 in CI, the repo baseline; see
  `package.json` `engines` for the full supported set — 22.22.2+, 24.15+ or
  26+; uses global `fetch`; public Overpass endpoint, well under rate limits
  for a one-off). You can also paste the query into
  <https://overpass-turbo.eu> to eyeball results on a map first.

---

## 2. Filter — notability + exclusion

Implemented in `isNotable(el)` / `NAME_DENYLIST` in `fetch-pois.mjs`:

1. **Must have a `name` tag.** No name → drop.
2. **Keep if notable**, where notable means EITHER:
   - has `wikipedia=*` or `wikidata=*` (someone wrote it up → it's a real place),
     OR
   - its tag is inherently notable: `tourism=museum|attraction|gallery|zoo|
aquarium|theme_park`, `leisure=golf_course|stadium|marina`, `historic=*`,
     `building=stadium`. (Parks are kept but are the most likely to need manual
     pruning — neighborhood pocket parks aren't interesting.)
3. **Denylist** by name regex regardless of tags: laundromat, Great Clips,
   Sport Clips, "… Wash", storage, U-Haul, etc. Extend as you spot junk.

**Wikidata cross-reference (optional enrichment):** for rows with a `wikidata`
tag, you can query the Wikidata SPARQL endpoint to pull a short description to
seed the `clue` field. Example — landmarks near St. Pete with coordinates:

```sparql
SELECT ?item ?itemLabel ?desc ?coord WHERE {
  ?item wdt:P131* wd:Q49255 ;          # located in (admin) St. Petersburg, FL
        wdt:P625 ?coord .              # has coordinates
  OPTIONAL { ?item schema:description ?desc FILTER(LANG(?desc)="en") }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}
```

Run at <https://query.wikidata.org>. This is optional polish — the OSM
`wikipedia`/`wikidata` tag gate already does the heavy lifting.

---

## 3. Normalize — the Location schema

`toLocation(el)` maps each kept element to:

```jsonc
{
  "id": "sunken-gardens",          // slug(name); unique; stable localStorage key
  "name": "Sunken Gardens",        // shown to player
  "lat": 27.7836,
  "lng": -82.6403,                 // el.lat/el.lon, or el.center for ways/rels
  "category": "attraction",        // inferred from tags (see types.ts)
  "difficulty": "easy",            // easy|medium|hard; added by the fame pass (§4b). Optional until enriched
  "inPlay": true,                  // in the daily play set? Added by the play cap (§4c); absent = in play
  "fameScore": 92,                 // 0–100 city-relative fame; added by the fame pass (§4b/§4c)
  "clue": null,                    // HUMAN writes this (or seed from Wikidata)
  "photoUrl": null,                // FUTURE photo rounds; leave null for v1
  "polygon": [[27.78, -82.64], …], // OPTIONAL footprint ring (park/golf only); see §4d
  "source": "overpass",            // or "wikidata" / "manual"
  "attribution": "OpenStreetMap ODbL",
  "lastVerified": "2026-06-16"     // OPTIONAL date open-status last confirmed via Google Places
}
```

`polygon` is an **open** ring of `[lat, lng]` pairs (first point NOT repeated at
the end), 5-decimal precision, ≤ 100 nodes. Present only on large-footprint
rows (`category: "park" | "golf_course"`); see §4d. When set, a guess inside the
ring scores a perfect 100 and the distance is measured from the nearest polygon
edge for guesses outside it (see PLAN.md §scoring).

Output goes to `data/candidates.json`. De-dupe by `id` (same place can appear as
both a node and a way).

---

## 4. Curate — the human step (the important one)

Open `data/candidates.json` and produce a per-city `public/locations.<id>.json` (build-city automates this):

- **Delete junk** the filters missed (boring parks, duplicates, defunct places).
- **Fix display names** ("The Don CeSar", not "Don Cesar Hotel (historic)").
- **Write a one-line `clue`** for each — fun, not a giveaway.
- **Sanity-check coordinates** by spot-checking a few on the satellite map
  (especially `out center` points for big polygons like golf courses — center
  of a golf course is fine; center of a sprawling park may land oddly).
- **Force-include** Alex's must-have landmarks even if OSM tagging missed them
  (add as `"source": "manual"`).
- Aim for **≥ 60 locations** (100+ better) so daily repeats are rare — see
  PLAN.md §5.3.

Then set the file's top-level `attribution` and `version`. The app loads
`public/locations.<id>.json` for the selected city (see `cityDataUrl` in
`src/lib/cities.ts`); there is no sample fallback.

> Re-running the pipeline regenerates `candidates.json`, **not** the curated
> `locations.<id>.json` — your curation is never clobbered. (`build-city`
> regenerates a city's file in full, so keep any manual entries reproducible.)

> ⚠️ **Pin the live day BEFORE any dataset edit.** The PRNG daily selection is
> a function of the in-play pool, so ANY change to a city's dataset (even
> adding one venue) can re-roll the lineup players are already playing. Owner
> rule: **once a day's lineup is set it never changes.** Run
> `npm run pin-day -- <city>` first — it freezes the city-local current day as
> a `DAILY_OVERRIDES` entry (computed with the real selection code; use
> `--ref <sha>` to restore from a pre-edit dataset if a re-roll already
> shipped) — and commit `src/data/dailyOverrides.ts` in the same PR. The
> dataset guard test validates every pinned id, so a removal that breaks a pin
> fails CI. Expired pins are cleaned up in later passes (they never match once
> the date is gone).

**Adding one venue** (e.g. a player request from the in-app bug reporter): use
the `add-location` skill — it verifies open/moved status, geocodes, writes the
`data/<city>-manual.json` + `data/fame-<city>.json` records, recalibrates via
`apply-difficulty.mjs`, and then runs **`scripts/nearby-sweep.mjs <city>
"<lat>,<lng>"`** to list named OSM POIs on the surrounding block that the
dataset is missing (cross-checked by normalized name + 150 m proximity, the
pipeline's dupe rule). Sweep hits must be web-verified before adding — OSM is
stale (most "missing" hits around a downtown block turn out to be
already-known closures recorded in the fame cache).

### Status: 373 locations (after the fame pass cleanup + parks/lakes + play-cap re-run)

`public/locations.stpete.json` holds **373 St. Pete places** (peaked at 401 after
the +19 parks/lakes pass; the play-cap re-run, §4c/PR #59, re-deduped to 389; +7
player-requested/nearby-sweep adds; −1 closed bar removed via issue #81; +3
John's Pass Village adds; −1 closed McAuley's Pub removed; a Google Places
freshness sweep then re-pinned 7 relocated venues, renamed 4 to their current
successor business, removed 5 truly-closed, and added 4 new spots (net −1); then
−22 national chains that had leaked past the original fame pass (Bob Evans,
Chili's, Ruth's Chris, Scooter's Coffee, Quaker Steak & Lube, …); then a
whole-fleet Google Places freshness sweep removed 4 newly-closed (Boardwalk
Tavern, Hops 2.0, Que Pasa, Liquid Therapy Bar) and added 3 successors at those
spots (Perry's Porch, China Crossings, Whiskey on Park) → 373; then the
four-city full-vetting pass (PR #122 + the benched sweep) removed 3 long-closed
resort venues (Bongo's, Level 11, Spinners) → 370; then the local-chain
disambiguation pass (§4e, #142) re-added 3 benched same-name branches → 373,
then +3 player-request adds around the Horse & Jockey block (#146) → 376, then
−1 in-stadium sub-space (Ballpark & Rec, an arcade bar inside Tropicana Field)
dropped as junk via issue #160 → 375, then +1 Central Pizza & Subs (6405 Central
Ave), the St. Pete pizzeria the dataset was missing — the OSM node named "Central
Pizza" is the separate Pinellas Park venue since rebranded to Off The Brick New
York Pizza, renamed in place here → 376, −1 The Neon Lunchbox (closed
2026-08-29) → 375, −2 more closures found by the blurb research (Baba, Thirsty
First) → **373**,
all in play, since the cap is 400). It started at ~516
from the inclusive pull below, then the fame+status pass (§4b) **removed 133** —
104 permanently-closed, 28 zero-web-presence junk entries (generic OSM nodes like
"Cafe"/"Hookah"), 1 renamed-to-also-closed — **renamed 15** still-operating spots
(e.g. The State Theatre → Floridian Social Club) and de-duped 1. The original
inclusive composition was ~30 curated
landmarks plus an **inclusive** pull of non-national-chain restaurants/bars/cafés
in the bounding box (≈326 restaurants, **109 bars**, 50 cafés). Bars
are pulled even without an "established" tag signal (many dives carry no tags);
restaurants/cafés still require one. A few well-known bars not in OSM (Good Night
John Boy, My Rich Uncle, Welcome to the Farm) were added manually via geocoded
addresses. The box is `[27.62, -82.79, 27.87, -82.58]` — a close-in frame over
the city and inner beaches (the north edge reaches Kahuna's, the west edge now
includes John's Pass Village); the stpete `bounds` in cities.json match it, and
the in-bounds guard drops anything past it. The map
locks pan/zoom to this box, so a tighter frame deliberately trades a few far-flung
beach spots for a closer starting view.

**Parks/lakes pass (+19).** Player "please add" reports (GitHub issues) surfaced a
gap: the dataset had only 6 parks and zero lakes, badly under-representing St.
Pete's public green space. A one-off, idempotent curation script added the 6
requested places —
Williams Park, Mirror Lake, Crescent Lake Park, Fossil Park, Bartlett Park, and
Rec Dec (a Gandy sports bar; the report's "rec deck") — plus 13 other notable
parks/lakes (the Straub parks, Demens Landing, Albert Whitted, Lake Maggiore,
Sawgrass Lake, Maximo, Clam Bayou, etc.). Coordinates are from OSM Nominatim;
difficulty is hand-assigned and embedded in `data/stpete-manual.json` too, so a
future `build-city` rebuild preserves it. Lakes use the `park` category (there is
no `lake` bucket). Parks are now 24.

Earlier hand-picked highlights (with clues):

- **Landmarks** (non-food): museums, Tropicana Field & venues, golf courses,
  parks (Fort De Soto, North Shore volleyball/kickball), the Don CeSar, etc.
- **Food & drink**: cafés (Bandit, ParaDeco, Central Coffee Shoppe…),
  restaurants (Brick & Mortar, Il Ritorno, Ted Peters, Chile Verde, Hawkers,
  Floribbean…), bars/breweries (Green Bench, Cycle, Emerald Bar, 3 Daughters,
  Kahuna's…). Local mini-chains are welcome; only national chains are excluded.

> **National-chain detection is list-driven but human-confirmed**
> (`data/national-chains.json`). The list is a **flagging aid, not an
> auto-remover**: `npm run check-chains [city]` (and a CI guard test in
> `apply-difficulty.test.mjs`) surface any in-play venue whose name matches a
> chain token (apostrophe-safe, word-boundary normalized — `matchNationalChain`
> in `apply-difficulty-lib.mjs`). You then **verify each** — most are obvious —
> and either mark the real chains `isNationalChain: true` in
> `data/fame-<city>.json` (which `apply-difficulty` drops) or add a local
> namesake's id to the list's `keepIds`. To start flagging a newly-spotted chain,
> add ONE token — no web search, no per-venue research. **FL-regional brands are
> deliberately off the list** (they stay). Namesakes like Seattle's "Chili's
> South Indian Cuisine" or Chicago's "The Village Inn Bar" live in `keepIds`.

Because St. Pete is enriched with `difficulty`, the daily game uses the
**difficulty plan** (easy → easy → medium → medium → hard, `DIFFICULTY_PLAN` in
`src/lib/daily.ts`), still layering category variety within each slot. Cities not
yet enriched use the legacy **cafe → restaurant → bar → landmark → wildcard**
plan. A vitest guard (`src/lib/locations.test.ts`) fails the build if a location
is out of bounds, an id collides, a difficulty is invalid, or the set can no
longer fill its plan.

## 4b. Difficulty — the fame + status pass

Each location gets a `difficulty` (`easy`/`medium`/`hard`) = the **inverse of its
local fame**. It's produced by a one-time **agentic web-research pass** (a
background workflow that fans out ~25 locations per agent):

1. **Status check** — every location is verified as `open` / `closed` / `renamed`
   / `uncertain` via current Yelp/Google/news. **Permanently-closed are removed**
   (not labeled hard); still-operating renames are updated to the new name;
   obvious junk (generic names, zero web presence) is dropped; duplicates merged.
2. **Fame score 0–100** — from TripAdvisor "things to do"/"best of" presence,
   Google/Yelp review **count relative to the city**, and Wikipedia. The rubric is
   calibrated against a human local's blind ratings: **down-weight tourist/critic
   fame** (Michelin / James Beard / TripAdvisor rank / lore-only Wikipedia) and
   **up-weight raw local ubiquity** — most restaurants/bars land 20–60; 80+ is
   almost exclusively non-food landmarks.
3. **Bucket into easy/medium/hard.** This is the percentile path — **narrow-easy:
   top 20% easy / next 45% medium / bottom 35% hard** — used only for an _uncapped_
   enriched city. **Every enriched city today sets a `playCap`**, so the live
   bucketing is instead **count-based — 40% easy / 40% medium / 20% hard** over the
   in-play set; see §4c. Either split is city-relative so the 2-easy/2-medium/1-hard
   plan always fills, even when a city has few true icons.

> **Maintenance rule — fame stays accurate on every edit.** Whenever a venue is
> added, re-pinned, or renamed to a successor business (see the `add-location`
> skill), give it a **freshly calibrated `fameScore`** — pull its **Google Places
> `userRatingCount`** (`GOOGLE_MAPS_KEY` in `.env.local`) and calibrate against the
> cache's fame↔reviewCount anchors. A **rename-to-successor is a different
> business**, so score the new one rather than inheriting the old venue's number.
> Because the live buckets are count-based, a corrected score reshuffles which
> venues sit in easy/medium/hard near the cuts — always re-run
> `apply-difficulty.mjs` after. (Status verification likewise prefers Google Places
> `business_status` over stale OSM.)

> **Sub-spaces inside a bigger venue are not standalone answers.** Co-located
> entries are fine in general — the gate is per-entry fame, not proximity (a
> counter inside a deli can earn its own pin). But a room _inside_ a larger
> pinned venue that a player can only reach through that venue's gate — a
> stadium concourse bar, a ticket-only club level — is the same pin twice, and
> the map shows it as a second dot on top of the first. Drop it by setting
> `status: "uncertain"` on its `data/fame-<city>.json` row (with a `statusNote`
> saying why) and re-running `apply-difficulty.mjs`; never hand-delete from
> `public/locations.<city>.json`, or the next pipeline run resurrects it.
> Precedent: **Ballpark & Rec** (issue #160) — an arcade bar inside Tropicana
> Field, 128m from the `tropicana-field` pin, with no Google Places listing of
> its own.

> **Pre-score first — `npm run prescore-fame -- <city> <outDir>`** (added with
> Richmond, 2026-12). A historic city's `historic=*` pull is dominated by
> register listings nobody could place from the name — Richmond's raw 1254 rows
> included ~280 houses and address-named entries ("2510 E. Franklin Street",
> "Crump Double House"). `scripts/fame-prescore.mjs` scores those **without an
> agent**, from free measured signals only (OpenStreetMap + Wikimedia, no key,
> no Google): it matches rows to their OSM `wikidata`/`wikipedia` tags, resolves
> the English article, and reads its **average monthly pageviews** over the last
> 12 months. Only the `landmark` category is eligible, and only when the name is
> a street address, or it is a private-building listing ("… House",
> "… Residence", "… Rowhouse") with **no** article, or its article draws under
> 150 views a month (score = a log scale of the views; rules and tests in
> `fame-prescore-lib.mjs`). Everything else — every business, park, venue and
> museum, and any landmark that might be a local icon — still goes to research,
> and a researched row that has an article carries its view count into the
> rubric as a calibration anchor. It writes `prescored-<city>.json` (finished
> fame records, marked "not web-researched") and `tuples-<city>.json` (the
> research work-list for the generator below); merge the two result sets before
> `apply-difficulty.mjs`.
>
> **The rubric makes web search mandatory, and runs 3 agents at a time.** A
> first Midlothian run finished in 28 seconds with zero searches — the agents
> answered from memory and marked real businesses `uncertain`. The generated
> rubric now requires a search for every restaurant, cafe and bar and forbids
> `uncertain` without one; **check the run's tool-use count** (expect at least
> one per food/drink row) before trusting a result. The generator's optional
> 5th argument is the number of agents running at once (default **3**, the
> owner's standing cap).
>
> **Crash-safe harvesting (large cities).** Generate the fame `Workflow` with
> **`scripts/gen-fame-workflow.mjs "<City, ST>" <tuples.json> <out.workflow.js>`** —
> it embeds the tuples as a literal so you launch via `scriptPath` (an `args`
> payload of thousands of tuples is too large to emit by hand) and edit the
> per-city calibration anchors in one place. The Workflow persists each batch
> agent's result to `agent-*.jsonl` in its transcript dir as it finishes, so a
> session/limit death only costs in-flight batches. **`scripts/harvest-fame-transcripts.mjs
<workflowsDir> <out.json> [tuples.json]`** rebuilds `{results}` from those
> transcripts (recursive across runs + merge-mode, so it accumulates), and reports
> which ids are still MISSING (writing their tuples for a follow-up workflow over
> just the remainder — no re-research). Loop generate → launch → harvest → advance
> until MISSING = 0.
>
> ⚠️ **Scope the harvest to one city's run-dirs.** Location slugs collide across
> cities (e.g. `3rd-coast-cafe`), so harvesting the whole project transcript tree
> would apply another city's fame to a colliding id. Discover only this city's
> `wf_*` dirs by the rubric string — `grep -rl "places in <City, ST>" <projDir> |
grep /subagents/workflows/ | sed -E 's#(/wf_[^/]+)/.*#\1#' | sort -u` — and
> harvest each into the accumulator. Source-scoping is the only safe fix;
> post-filtering by id can't undo a collision.
>
> Seattle's uncapped pass (2782 locations, 112 batches) needed three runs across
> two session-limit resets; **Chicago's (5325 → 4150, 267 batches) crossed ~5
> resets** — each time, harvest banked the finished batches and a regenerated
> follow-up workflow covered only the MISSING remainder. Tuples are reproducible
> from `public/locations.<id>.json`, so nothing transient is load-bearing.

The raw scores are cached in `data/fame-<city>.json` (committed, for provenance).
The pass is applied by the generalized, re-runnable **`scripts/apply-difficulty.mjs
<city> [fame-output.json]`** (it removes closed + `uncertain` junk + national
chains + renamed-to-closed, applies renames, de-dupes by id **and** by
same-name-within-~150 m — keeping higher fame — then buckets). The proximity gate
means genuine multi-location businesses (same name, far apart) are kept, while a
true same-spot alternate-slug dupe (e.g. Seattle's `moore-coffee-seattle` →
`moore-coffee`) is collapsed. It generalizes an earlier St. Pete-only one-off pass
(since removed).
Buckets are **city-relative**, so re-run the pass — and re-bucket — when a city's
dataset changes, and score any newly-added locations. The fame research itself is
a background `Workflow` (see `scripts/fame-workflow.template.md` and the
`add-or-update-city` skill). See PLAN.md §5.1b / §5.3b.

> **Parks/green spaces** are pulled inclusively by `fetch-pois` (any named
> `leisure=park|nature_reserve|garden|dog_park|recreation_ground`, no wiki tag
> required) — a city's public parks are exactly what locals know. The fame pass
> then trims the genuinely-obscure tail (intramural fields, pocket pollinator
> gardens). Lakes have no dedicated category and ride along as `park`.

## 4c. Play cap — `City.playCap` (`inPlay` / `fameScore` on each row)

A city's enriched dataset can be far larger than we want in daily rotation, and
because food/drink dominates by fame rank, an uncapped city plays almost all
restaurants/cafés/bars. A city may therefore set a **`playCap`** in `cities.json`:
`apply-difficulty.mjs` ranks the kept rows by fame — ties broken by **review
count** then id (`byFameRank`), since the coarse 0–100 fame leaves many rows level
at the cut — marks the **top `playCap`**
`inPlay: true`, and rebuckets _those_ by **count — 40% easy / 40% medium / 20%
hard** (so 500 → 200/200/100, 200 → 80/80/40). Every kept row gets its
**`fameScore`** written onto it; the in-play rows get a `difficulty`; the
benched rows (`inPlay: false`) keep their fame but carry **no `difficulty`** (no
stale bucket). This keeps the whole scored set in the file — re-capping to a
different size is a pure re-run of `apply-difficulty.mjs` off the committed
`data/fame-<city>.json`, no re-research. Daily selection (`src/lib/daily.ts`)
filters to `inPlay !== false`. Current caps: St. Pete 400 (373 rows, all in
play), Ann Arbor 300, State College 200, Seattle 500, Chicago 700 (of 4195),
Richmond 400 (of 1022), Midlothian 60 (of 67).

> **Removing a row reshuffles the cap.** Because in-play membership and the
> 40/40/20 buckets are recomputed from fame rank on every `apply-difficulty` run,
> dropping an in-play venue (e.g. a permanently-closed one) **promotes the next
> benched row** into the play set and can **nudge a few venues across a bucket
> boundary** (e.g. medium↔hard). That's expected, not churn — a freshness sweep
> that removes N venues will show N promotions plus a handful of difficulty
> flips. Any promoted _business_ gets re-verified + stamped (below); promoted
> parks/landmarks are stamped as stable.

> **`inPlay` is a stored flag encoding a RANK, so it goes stale silently.**
> Nothing re-derives it on read: whatever `apply-difficulty` last wrote is what
> the game plays. Two different changes therefore desynchronize it, and neither
> shows up in any count — the in-play total still equals `playCap`.
>
> 1. **Adding a row.** A row added to a capped city after the last re-cap lands
>    benched however famous it is, and the row it should have displaced keeps
>    playing. Ann Arbor was benching a fame-59 restaurant while five fame-12
>    pocket parks played; State College had two of these. All nine were
>    local-chain branches added by `add-location` without a re-cap.
> 2. **Changing the ranking rule.** The `byFameRank` tie-break (fame → review
>    count → id, see the BACKLOG entry) is applied when `apply-difficulty` runs,
>    not to files already written. Seattle's committed set predated it and still
>    reflected the old id-alphabetical order among the ~90 rows tied at fame 44,
>    leaving **69** benched rows outranking its in-play floor.
>
> `src/lib/locations.test.ts` now asserts the two sets don't interleave (no
> benched row strictly outranks the in-play floor), so CI fails instead of the
> game quietly playing the wrong locations. **After any add or removal in a
> capped city — and after any change to the ranking rule — re-run
> `node scripts/apply-difficulty.mjs <city>` for every capped city.** Note that
> a re-cap also refreshes each row's `fameScore` from the cache, which is how
> four chain flagships across these two cities were still carrying pre-split
> fame: Ann Arbor's `no-thai` held 60, its Kerrytown branch's score, while the
> flagship's own 260 reviews rate 52. (Whether other cities have the same is
> unchecked — this re-cap only touched Ann Arbor and State College.)

> **Freshness (`lastVerified`).** A periodic Google Places pass stamps each
> in-play venue with the `YYYY-MM-DD` it was last confirmed current: businesses
> whose `business_status` is OPERATIONAL, and parks/landmarks (no
> `business_status`) as stable still-present landmarks. The **only** in-play rows
> left unstamped are businesses with an uncertain status (chiefly
> `CLOSED_TEMPORARILY`) — an absent stamp is a deliberate "needs a look" signal.
> The field lives in the public dataset only (not the fame cache) and survives
> re-runs via `FIELD_ORDER`. Permanently-closed venues found in the pass are
> removed the usual way (`status: closed` in the fame cache → dropped).
>
> **Tooling.** The sweep is scripted and resumable:
> `node scripts/places-freshness.mjs --city <id>` queries Places (New) Text
> Search for every row **missing `lastVerified`** (in-play _and_ benched) and
> streams a classification per venue to a gitignored scratch JSONL
> (`data/.places-<id>.jsonl`) — re-run to resume; pass `--limit N` to sample.
> Then `node scripts/places-apply.mjs --city <id>` stamps the confidently-matched
> OPERATIONAL rows, sets `status: closed` for confidently-matched
> `CLOSED_PERMANENTLY` ones, leaves `CLOSED_TEMPORARILY` unstamped (watch-list),
> and writes a `…-report.md` listing closures, the watch-list, **ambiguous /
> not-found rows to review** (streets and large multi-block parks land here when
> Google's centroid is >400 m from our pin — never auto-closed), and **fame-drift
> flags** (review-count swings worth a per-venue recalibration — reported only,
> never auto-applied; `fameScore` is a curated rubric, not a formula). Finish with
> `node scripts/apply-difficulty.mjs <id>` to drop closures and recompute the cap.
> Per Google's ToS the scratch JSONL/report (which hold Google-derived fields) are
> gitignored — only the boolean outcome (stamp/close) and date are committed. The
> matching/classification rules are pure + unit-tested in
> `scripts/places-freshness-lib.mjs`.
>
> **Matcher.** Identity is judged by name + distance, robust to the OSM↔Google
> formatting gap: `nameSimilarity` canonicalizes abbreviations/ordinals/spacing
> ("3rd Ave Cafe" = "Third Avenue Cafe", "AnNamPho" = "An Nam Pho") and a
> **strong-proximity override** treats an operational venue within ~75 m of our
> pin as the same place despite name noise (a low-sim floor still rejects a
> different tenant). Non-business POIs get a wider distance gate (big footprints).
> `classifyFromStored` re-runs an improved matcher over a prior sweep's JSONL with
> **no re-fetch**, so the auto-stamp tier can be grown for free.
>
> **Full vetting (the hard tail).** Items the matcher can't confidently auto-stamp
> (ambiguous, not-found, temporarily-closed, delisted-landmark) are driven to a
> terminal state by a multi-agent verification pass: each agent re-queries Places
>
> - web-searches one batch and returns **keep / remove** with a cited reason (the
>   `verify-hardtail` workflow). `scripts/places-vet-apply.mjs --city <id>
--decisions <file>` then stamps the keeps **at their existing pin** and drops the
>   removes (synthesizing a `status: closed` fame entry when a row had none, so a
>   no-fame row still drops). It **never writes moved coordinates** — a relocation is
>   resolved as a _keep_ (a small pin nudge where the committed pin is still accurate)
>   or a _remove_ (a large move: the committed pin is stale, so the venue is dropped
>   and re-added cleanly via the `add-location` skill, which sources ODbL coords from
>   Nominatim/Census). This keeps committed coordinates ODbL-clean and guarantees no
>   pin drifts away from its polygon. It's how all five cities reached
>   **zero unverified rows** (Chicago completed 2026-06-25: 3,447 swept, 2,953
>   auto-stamped, a 460-item hard tail verified by 58 agents → 286 kept / 174
>   removed, plus 34 food auto-closed).

> **Not just food.** Because fame rank skews to food, daily selection enforces a
> **non-food floor** (`MIN_NON_FOOD_PER_DAY = 1`) so a park/landmark/museum shows
> up every day — see PLAN.md §5. Parks survive the cap well (their famous ones
> rank high): St. Pete keeps all 24, Ann Arbor 69, State College 34, Seattle 33,
> Chicago 35.

### Category buckets

The pipeline tags each row with a `category`. For round selection:
`cafe`, `restaurant`, `bar` are the food/drink buckets; **everything else**
(`attraction`, `museum`, `park`, `landmark`, `venue`, `golf_course`, `plaza`,
`other`) counts as a **landmark**.

### Multiple cities — `npm run build-city -- <id>`

`scripts/build-city.mjs` generates a whole city's `public/locations.<id>.json` in
one shot: it runs the landmark query (`fetch-pois` logic) and the inclusive food
query (`fetch-food` logic) for the city's bbox, then **balances** the mix
(~30% landmarks / 18% cafés / 22% bars / 30% restaurants), ranks food by the
established-business signal, dedupes, filters to in-bounds, and caps to the
city's `target` — or, when `target` is **`null`**, keeps **everything** in-bounds
(uncapped; let the fame pass trim the tail). Cities are defined once in the root
`cities.json` (read by both this script and the app via `src/lib/cities.ts`).
Current cities (rows in dataset → **in daily play** after the play cap, see
§4c, post full-vetting + chain-branch re-adds §4e): St. Pete (373 → **373**),
State College (229 → **200**), Ann Arbor (344 → **300**), Seattle (2452 →
**500**), Chicago (4195 → **700**), and the bonus cities Richmond, VA (1022 → **400**) and Midlothian, VA (67 →
**60**) —
all enriched. Midlothian (added 2026-12-06) was built with **no Google calls**:
89 raw OSM rows → 25 national chains and 9 unfindable rows removed by the
web-research pass → 55, plus **12 manual must-includes** in
`data/midlothian-manual.json` (a suburb's landmarks are its shopping centers,
schools and hospital, which the tourism/historic/leisure landmark query does not
pull; coordinates from Nominatim, fame set by judgement and marked as such in
`data/fame-midlothian.json`). Its rows carry **no `lastVerified` stamp** — that
field records a Google Places check, and none was made; status rests on the
2026-12-06 web-research notes in the fame cache. **Richmond, VA** (bonus, added 2026-12-06; 1022 → **400**) was built
the same way, also with no Google calls: 1254 raw OSM rows, of which 276
historic listings were pre-scored free from Wikipedia pageviews and 978 were
web-researched (two runs — the first stopped at the 200-search session cap, the
second finished after the owner raised it; §4b). The pass removed 33 closed, 35
national chains and 159 unfindable or unplayable rows (three of them found in
review: two duplicates and a statue listed under a bare name), and applied 13
renames. Four more closures surfaced in the blurb research (Brenner Pass, The
Daily Kitchen & Bar, Sports Backers Stadium, Kindred Spirit Brewing) and were
removed the next day, leaving 1022. A status check of benched rows then dropped
Ghostprint Gallery (stale pin) and moved The Queen's Library to its new home at
Stony Point Fashion Park as a manual entry (`data/richmond-manual.json`,
Nominatim coordinates), leaving 1021; CMX CinéBistro Stony Point, found by
the block sweep there, was added the same way (1022). Its rows carry no
`lastVerified` stamp either, except three the owner approved a Google Places
lookup for on 2026-12-07: Level Restaurant & Bar and Kabuto Jr Hibachi House
(both operational, recalibrated into play) and Casa Grande, whose pin turned
out to be Los Panchos (renamed and rescored as the successor business). (Seattle gained back 12 relocated venues re-added at their verified
current in-bounds location — see `data/seattle-manual.json`.)

### Adding food/drink — `npm run fetch-food`

Independent eateries usually lack `wikipedia`/`wikidata`, so the notability-gated
`fetch-pois` misses them. `scripts/fetch-food.mjs` does an **inclusive** pull
instead: every `restaurant|bar|cafe|pub|fast_food|brewery` in the bbox that is
(a) not a genuine **national chain** (McDonald's, Starbucks… — local mini-chains
like Hawkers / 3 Daughters are kept), (b) not known-closed, and (c) has an
"established business" signal (website / hours / cuisine / phone / wikidata).
Output → `data/food-candidates.json`; merge into a per-city `public/locations.<id>.json`.

**On "≥100 Yelp reviews":** Yelp/Google review counts can't be stored in the repo
without breaking their API terms (same reason we skip Google for POIs). OSM is
ODbL (storable), so the established-business signal is the license-clean proxy. A
true review threshold would need a paid Yelp/Google integration — see BACKLOG.

Inclusion rules (current):

- **Include local mini-chains** people know (Hawkers, 3 Daughters, Datz…) —
  only genuine **national chains** are excluded (`NATIONAL_CHAIN` in
  `fetch-food.mjs`).
- **No closed spots** — `CLOSED` denylist (Sea Salt, Red Mesa, Locale…). Note:
  with an inclusive OSM pull, a few stale/closed entries can slip through; add
  any you spot to `CLOSED` and re-merge, or maintain a per-city ban list.
- **Rebranded spots** — `RENAMED_IN_OSM` drops names that OSM still has under an
  old brand (e.g. "La Carreta Bakery" → "Mi Carreta Restaurant and Bakery"); the
  corrected name is carried as a must-include in `data/<city>-manual.json` so a
  rebuild shows the current name once, not a stale duplicate.
- Spots not yet in OpenStreetMap have no trusted coordinates and are left out
  until added to OSM (or supplied manually, like Kahuna's & 3 Daughters here).

To grow further: re-run `npm run fetch-pois`, add more from
`data/candidates.json`. The script sets a descriptive `User-Agent` and falls back
across Overpass mirrors (the public servers 406 without a UA and often return a
busy error under load).

---

## 4d. Polygons — `npm run add-polygons` (large-footprint footprints)

Parks, golf courses, lakes, and other large areas are stored in OSM as a single
**centroid point** by `fetch-pois` (`out center`). Scoring a sprawling park by
its centroid is unfair: a player who correctly pins the _edge_ of a big park can
be hundreds of metres from the centre. `scripts/add-polygons.mjs` backfills the
real **footprint** so a guess anywhere inside the shape scores a perfect 100, and
guesses outside fall off from the nearest edge (see PLAN.md §scoring).

```bash
npm run add-polygons                 # all cities
node scripts/add-polygons.mjs --city chicago         # one city
node scripts/add-polygons.mjs --city chicago --all   # ALSO benched park/golf rows
node scripts/add-polygons.mjs --city stpete --dry-run   # show, don't write
node scripts/add-polygons.mjs --force                # re-fetch existing polygons
```

By default only **in-play** park/golf rows are backfilled (the only ones the
daily game scores). Pass **`--all`** to also map benched (`inPlay:false`) rows —
useful so every footprint is mapped, and what all five cities were run with.

What it does, per eligible `park`/`golf_course` row without a `polygon`:

1. Queries Overpass for **ways + relations matching the row's `name`** within the
   city bbox, recursing into members (`(._;>;);`) and emitting **`out geom;`** —
   _not_ `out geom tags;`. This matters: on the public mirrors (overpass-api.de,
   kumi.systems) `out geom tags;` strips relation `members` to an empty list, so
   multipolygons come back with no geometry; plain `out geom;` returns both tags
   and inline member geometry. The recursion also surfaces member ways as
   standalone elements, so a relation's ring can be reassembled by member ref
   when inline geometry is absent. The query is name-only on purpose — large
   footprints are tagged inconsistently (`leisure=park`, `natural=water` for
   lakes, `landuse=*` for country clubs), so a tag filter would silently drop
   lakes and clubs.
2. **Picks the best match** by centroid proximity: candidates whose computed
   centroid is within `CENTROID_MATCH_RADIUS_M` (500 m) of the stored point; the
   nearest wins. This guards against a same-named feature elsewhere in the city.
3. **Extracts the outer ring.** Only **closed** ways are accepted (a linear way —
   a street sharing the name — is rejected). For multipolygon **relations** (how
   most large parks/lakes are stored), the `outer` member arcs are **stitched
   head-to-tail** into a closed ring (reversing arcs as needed); the largest
   resulting ring is the footprint. Holes and secondary outer rings are ignored
   (a guessing-game footprint doesn't need them). Arc chains that don't close are
   logged and skipped.
4. **Simplifies** with Douglas–Peucker (ε = 0.00005° ≈ 5 m). If the result is
   still over the **100-node** bundle-size cap, the epsilon is escalated (×1.7
   per pass, up to 20 passes) until it fits — so a huge park (e.g. Fort De Soto)
   is _coarsened_ rather than dropped, and a `NOTE:` line records the
   before→after node counts. Coords are rounded to 5 dp and the open ring is
   written back onto the row in-place.

**Flagging the misses.** Every eligible large-footprint row that does **not**
receive a polygon (no OSM match, unusable geometry, or over the node cap) is
written to **`data/polygon-backfill-report.json`** with its id, name, city,
lat/lng, and reason. The rule: _no large park should remain a single point._ Work
the report by web-searching the geometry. Two override maps in the script handle
the misses, in priority order:

1. **`NAME_OVERRIDES`** (`id → OSM name`) — when the OSM `name` tag differs from
   our display name (e.g. "Demens Landing" vs "Demens Landing Park"). Re-queries
   by the corrected name.
2. **`OSM_ELEMENT_OVERRIDES`** (`id → {type, id}`) — when name matching can't
   work at all: a malformed/ambiguous relation, or a footprint stored as an
   _unnamed_ way. Pin the exact element id verified on openstreetmap.org and the
   script fetches it directly (`buildElementQuery`).

If OSM has no usable polygon at all, hand-add the ring to the row. Rows left
without a polygon fall back to centroid scoring with the legacy 300 m freebie
radius (`LARGE_FALLBACK_RADIUS_M`) so they don't regress.

**When NOT to add a polygon.** Polygons exist to give _large_ footprints a fair
"inside = 100" target. Keep these as a **point** instead:

- **Buildings & indoor venues** (conservatories, fieldhouses, halls) — a
  building-footprint polygon adds nothing for scoring. e.g. Garfield Park /
  Oak Park Conservatory.
- **Features smaller than the point freebie radius** (≈100 m) — a polygon has no
  freebie outside its edge, so it would make the location _harder_ to score than
  the point fallback. e.g. a single ball diamond, a cluster of volleyball courts,
  a small formal garden bed.
- **Entities with no meaningful single footprint** — a county-wide body (Forest
  Preserve District of Cook County), a room inside a conservatory (Palm House).

These intentional point-only rows are recorded in
**`data/point-only-by-design.json`** (per city, with a reason), which doubles as
the "city is polygon-complete" signal: its `complete` array lists finished
cities, and a guard test (`src/lib/locations.test.ts`) asserts every in-play
park/golf in a complete city either has a polygon or is ledgered. To mark a city
done: finish its backfill, ledger any genuine point-only rows, add the city id to
`complete`.

**Multi-block linear parks.** A long park split into blocks by cross-streets is
stored in OSM as a multipolygon with many disjoint `outer` rings (e.g. Midway
Plaisance = 19 blocks over ~1.6 km). The single-largest-ring rule (step 3) would
grab only one block, so represent the whole corridor with a **convex hull** over
all member geometry instead.

The script is idempotent and **crash-safe / resumable**: without `--force` it
skips rows that already have a `polygon`, and it **checkpoints to disk every 20
matches** — so a killed or interrupted run keeps its progress and re-running the
same command simply picks up the remaining rows. It's polite to the public
Overpass mirrors (a 2 s delay between queries) and resilient under load: a
**per-request abort timeout** keeps a hung mirror from stalling the whole run,
and each mirror is **retried with backoff** (flagship first) before falling
through to the next — so the flagship's 406/429 rate-limiting is ridden out
rather than wasting time on overloaded mirrors.

> **Big cities & rate limits.** Per-location querying of a very large city (e.g.
> Chicago = 764 park/golf rows) can hit Overpass per-IP rate limits for hours. A
> far faster, rate-limit-proof alternative is a **single bulk query** for all
> named leisure/golf geometry in the city bbox (from any mirror), matched locally
> with the same helpers (`filterByName → pickBestMatch → extractOuterRing →
simplifyToCap → finalizeRing`). Chicago was completed this way. Folding a bulk
> mode into the script is a tracked follow-up.

**Current status: all seven cities are polygon-complete** (`complete` in
`data/point-only-by-design.json`): St. Pete, State College, Ann Arbor, Seattle,
Chicago, Midlothian, Richmond. Richmond (2026-12-07): all 31 in-play park/golf
rows have a ring — 7 from Overpass before its mirrors went down, 22 from
Nominatim's `polygon_geojson` for the same OSM objects, and the Ginter Park and
Bon Air historic districts, which OSM maps only as points, from the National
Park Service's public-domain National Register GIS layer, whose district
polygons are coarse circumscribed boundaries. Every in-play `park`/`golf_course` has a polygon or is ledgered as
point-only by design. Highlights:

- **St. Pete**: five name-mismatch misses resolved via `NAME_OVERRIDES` (Mangrove
  Bay, Twin Brooks, Pasadena Yacht & Country Club, St. Pete Pier, Demens
  Landing); North Shore kickball fields + volleyball courts stay point-only.
- **Seattle**: Washington Park Arboretum pinned via `OSM_ELEMENT_OVERRIDES`
  (relation 241864 — its centroid is >500 m from the stored point).
- **Chicago**: completed via a bulk fetch; the conservatories + the Forest
  Preserve District + Palm House are ledgered point-only; Midway Plaisance uses a
  convex hull over its 19 blocks; Burnham Park assigned its real ring despite a
  centroid ~530 m from the row point (just past the 500 m proximity guard).

**Manually-corrected polygons (owner playtest feedback).** Five St. Pete
footprints the auto-extractor got wrong — the single-largest-ring rule (step 3)
drops secondary outer rings, and a couple of footprints aren't a clean single
OSM polygon. These were rebuilt by hand from their OSM geometry and written
straight onto the rows, so a plain re-run leaves them alone (idempotent skip);
**`--force` would regress them to the wrong auto-extracted shape — don't.**

- **Azalea Park** — multipolygon relation with **two `outer` rings**; the
  extractor kept only the larger and dropped the south/centre block. Fixed with
  the **convex hull of both outer rings** so the whole footprint is covered.
- **Clam Bayou Nature Preserve** — the named `nature_reserve` way is only the
  south chunk; the preserve's wetland actually continues ~680 m north toward
  Gulfport as a chain of unnamed `natural=wetland` parcels (the largest reaching
  N≈27.7464). Fixed with the **convex hull of the preserve + the contiguous
  wetland parcels** so it covers the full natural area, not just the south end.
- **Fort De Soto** — the precise multi-pronged coastline was visually noisy; per
  owner request it's now a **coarse convex hull** of the main-island coastline
  (≈12 nodes) that "encapsulates a lot of it" rather than tracing every inlet.
- **Isla Del Sol** — its named relation is malformed (8 `inner` members, no
  outer), so the footprint is the **convex hull of the entire golf course**
  (all 8 member rings + both `golf_course` ways), spanning the whole island —
  the earlier single-parcel pin was much too small.
- **Sawgrass Lake Park** — no _named_ park boundary exists near the point, but an
  **unnamed `leisure=park` way (215108300)** found via Overpass `is_in` _does_
  enclose it (~1.2 × 2.1 km); that boundary is now the footprint, replacing the
  small "Sawgrass Lake" water body used before.

**Verifying the result:** load the game with **`?polygons`** (see
README / docs/PLAN.md) — it plays one round per polygon location in the city so
each shaded boundary can be eyeballed against the satellite map. Append a
comma-separated id list to re-check just a few: **`?polygons=azalea-park,isla-del-sol`**.
State College is fully backfilled (38/38 in play; 50/50 including benched
rows via `--all`).

---

## 4e. Local-chain disambiguation & branch completeness

A player who sees a pin labelled just **"Top Pot Doughnuts"** can't tell which of
the chain's branches it is, and can't pin it accurately (issues #139/#140/#142).
Three scripts give every branch of a multi-location **local** chain a
`<Brand> - <Neighborhood>` name and make sure every open branch is in the
dataset. National chains (`data/national-chains.json` + `isNationalChain` fame
flags) are excluded — only locals get this treatment.

Detection is **free** (OpenStreetMap); only the neighborhood labels and the
open-status checks use Google Places, and only for the affected venues, so the
spend is small. All three cache their Overpass pulls and Places results under
`data/.*` (git-ignored) so re-runs are cheap.

```bash
node scripts/detect-chains.mjs --all          # 1. report candidate chains (Overpass)
node scripts/normalize-chains.mjs             # 2. rename every multi-branch entry
node scripts/add-chain-branches.mjs --all     # 3. add the missing open branches
node scripts/apply-difficulty.mjs <city>      #    re-bucket a loose-cap city (e.g. stpete)
node scripts/assign-flagship-pins.mjs         # 4. point each in-play slot at its flagship branch
```

The brand-grouping, multi-location test, and Places name-matching are shared in
**`scripts/chain-grouping.mjs`** (unit-tested in `chain-grouping.test.mjs`) so the
steps below can't diverge — an earlier copy in one step was missing the
multi-location guard and prefix-merged two different businesses.

1. **`detect-chains.mjs`** — pulls every named food POI in the city bbox from
   Overpass; a normalized name with **2+ distinct branches** is a chain. Writes a
   review table + cached candidate files. Pure helpers (`brandPrefix`,
   `countOsmBranches`) are unit-tested in `detect-chains.test.mjs`.
2. **`normalize-chains.mjs`** — brand-group aware (two entries are the same brand
   if their suffix-stripped names match or one is a token-prefix of the other). A
   brand is **multi-location** if OSM≥2, or it has two **same-category** branches
   > 300m apart (so a co-located duplicate or a `Lucky Star` vs `Lucky Star Lounge`
   > prefix-collision is _not_ flagged), or a manual `GROUP_OVERRIDE`. Each branch
   > becomes `<canonical base> - <area>`; the neighborhood comes from Google Places
   > (hard-restricted to a box around the pin — free Nominatim mislabels Capitol
   > Hill pins as "Madison Valley"), with a street fallback on same-neighborhood
   > collisions. Only the `name` changes; the `id` is kept, so daily overrides and
   > fame records still line up.
3. **`add-chain-branches.mjs`** — for each multi-location brand, adds the other
   open in-bounds OSM branches the curated build left out, so the dataset holds
   **all** real locations. Each candidate is **Places-verified `OPERATIONAL`** —
   **name-matched**, so a stale OSM pin that's now a different business (an old
   "Mr. Empanada" node that's since become "Red Mesa") is skipped, not added —
   takes **ODbL coordinates from OSM** (not Google),
   and gets a fame score fit to the city's own `reviews → fameScore` curve
   (`a·log10(reviews)+b`). Branches are added **benched** (`inPlay:false`, no
   `difficulty`) and a fame record is appended to `data/fame-<city>.json` — so a
   busy chain outlet never bumps a curated landmark out of the fame-capped in-play
   set (review popularity must not outrank a monument); the already-selected
   flagship stays the one in play. A city whose cap isn't full (e.g. St. Pete,
   total < `playCap`) flips everything in-play on the next `apply-difficulty` run
   anyway — there's room, so still no displacement.
4. **`assign-flagship-pins.mjs`** — makes each chain's in-play entry represent
   its **flagship** (most-reviewed) branch. The original entry carried a
   brand-level fame attached to whatever branch the build kept — often a minor
   one (e.g. Top Pot's Capitol Hill, 474 reviews, while the 2,923-review Downtown
   flagship sat benched). This permutes the LOCATION each entry of a brand points
   to (coords, name, `lastVerified`), pairing the in-play entries with the
   highest Google-review-count locations — name-matched so a co-located sibling
   concept (Ivar's Fish Bar vs Ivar's Salmon House) can't pollute the count.
   Every entry keeps its `id`, `inPlay`, `fameScore` and `difficulty`, so the
   play-cap is untouched and no landmark is displaced — the in-play slot just
   lands on the flagship. Brands already entirely in-play are skipped (the
   flagship is playable already). Run last.

The dataset guard `src/lib/locations.test.ts` asserts **no two in-play locations
share an identical display name**, so a chain can never silently lose its
disambiguation.

---

## 4f. Blurbs — `public/blurbs.<city>.json` (day-recap write-ups)

The end-of-day recap (PLAN §5.13) shows a short write-up per location — why
it's famous, a bit of history, a fun fact. They live in a **sidecar** per city,
NOT on the `Location` rows: the dataset is rewritten by `apply-difficulty`
(canonical `FIELD_ORDER`), the prose is only needed after a day is finished, and
a sidecar lets a city roll out incrementally. Missing file or missing id ⇒ the
recap shows the rollout placeholder for that spot (`BLURB_PLACEHOLDER` in
`src/lib/blurbs.ts`), so nothing here is required for a city to be playable.

```jsonc
{
  "version": 1, // schema version (parseBlurbsFile rejects others)
  "city": "stpete", // must equal the city id in the file name
  "blurbs": {
    "sunken-gardens": {
      // keyed by Location.id
      "text": "A century-old botanical garden that began as a sinkhole: …", // the story ("" allowed)
      "descriptor": "Century-old botanical garden in a former sinkhole", // one factual line: what kind of place
      "sources": ["https://en.wikipedia.org/wiki/Sunken_Gardens_(Florida)"], // optional, https only
      "writtenFor": {
        "name": "Sunken Gardens",
        "lat": 27.78584,
        "lng": -82.63859,
      }, // snapshot (sync)
      "writtenOn": "2026-09-04",
      // "needsReview": "moved 812 m since written"  ← set by sync; CI blocks while present
    },
  },
  "retired": {
    // blurbs of ids that left the dataset — kept, never deleted
    "old-tavern": { "text": "…", "writtenFor": {}, "retiredOn": "2026-09-10" },
  },
}
```

The app reads only `version` / `city` / `blurbs[id].text` / `sources`
(`parseBlurbsFile` ignores the rest), so the bookkeeping fields cost nothing at
runtime.

**Staying in sync with the dataset (`scripts/sync-blurbs-lib.mjs`)**

A blurb is written against a specific venue, but ids get renamed, rows get
dropped, pins get moved. Two layers keep the sidecar honest:

1. **Automatic reconciliation.** `apply-difficulty.mjs` — the one script that
   rewrites a dataset — runs `syncBlurbs` after every write: a renamed row's
   blurb **follows the rename** to the new id (if the new id already has its
   own blurb, the incoming one is retired with `collidedWith` instead — both
   texts survive); a dropped row's blurb is **retired** into `retired` (re-adds
   happen — it's **restored** automatically if the id returns; note the
   name+proximity de-dupe merges a duplicate _away_ rather than renaming it, so
   its blurb retires too); and any entry whose live location no longer matches its
   `writtenFor` snapshot (display name changed, or moved more than
   `STALE_MOVE_METERS` = 150 m) is flagged `needsReview: <why>` with the text
   left untouched. For hand edits that don't go through `apply-difficulty`, run
   the same thing yourself: `npm run sync-blurbs -- <city>`.
2. **CI guard.** `src/lib/blurbs.data.test.ts` recomputes staleness from the
   snapshots (it does not trust that a sync was run) and fails on any stale or
   flagged entry, any orphaned id, or any entry with no snapshot — so the PR
   that changed the location cannot merge until the blurb is dealt with.

Resolving a flag: re-read the text against the changed location (fix it if the
name or address in the prose is now wrong), then
`npm run sync-blurbs -- <city> --accept <id>[,<id>]` re-snapshots those entries
and clears the flag (an id with no live blurb — a typo, or one sitting in
`retired` — is an error, nothing is written). `--accept-all` does every entry
(first-time authoring or a bulk import); `--check` reports without writing
(exit 1 if anything is stale).

**Placeholder rule (owner, 2026-09-04):** the recap's placeholder ("Write-ups
haven't rolled out for this spot yet") means _nobody has tried_. A spot that
was researched must at least carry a `descriptor` — what kind of place it is
(cuisine/style, street, signature item, since-year) — even when there is no
story worth telling (`text: ""`). `resolveBlurb` shows the placeholder only
when an entry is absent or has neither text nor descriptor. **No Google
ratings/review counts**: Places content may not be stored past 30 days or shown
off a Google map (the same rule `places-freshness.mjs` follows), so the
descriptor is sourced from the venue's site, listings, and local press instead.

**Authoring rules**

- 1–3 player-facing sentences, plain text (rendered as text, never HTML).
  Lead with the hook (the fact a local would tell a visitor), not a category
  description. Say "legend says" for folklore; don't state contested claims.
- **Source it** via web/LLM research — Wikipedia, the city's own pages, local
  press (`gen-blurbs-workflow.mjs` keeps a per-city `LOCAL_PRESS` map of real
  mastheads and names them in the prompt — add a row when adding a city), the
  venue's site — and put the best 1–2 URLs in `sources` (they render
  as "read more" links by host). Do **not** spend Google Places quota on this;
  Places is reserved for open/closed + fame verification (§4b).
- After writing or editing an entry, `npm run sync-blurbs -- <city> --accept
<id>` stamps the snapshot; a hand-added entry with no `writtenFor` fails CI.
- A city gets a sidecar only when it has at least one entry; every city's
  `blurbs.<id>.json` already has a `no-cache` rule in `public/_headers`.

**Bulk authoring — the blurb research pass (`gen-blurbs` → Workflow → `apply-blurbs`)**

The same crash-safe shape as the fame pass (§4b), with no Google Places calls:

```bash
npm run gen-blurbs -- stpete scripts/tmp/blurbs-stpete.workflow.js   # in-play rows without a blurb, famous first
npm run gen-blurbs -- stpete <out.js> --all                          # ALSO benched rows (inPlay:false)
npm run gen-blurbs -- stpete <out.js> --lanes 3 --model opus         # agents at once (default 3) · model for every agent (default: session model)
# launch the generated script with the Workflow tool (scriptPath) — batches of 6:
#   Research agent: web search + fetch (Wikipedia, venue site, local press), 1–3
#   sentences, 1–2 https sources, confidence high|medium|low, "" if nothing reliable
#   Fact-check agent: re-reads each cited source, fixes or blanks unsupported claims
npm run apply-blurbs -- stpete <results.json>                         # merge + snapshot
# crashed mid-run? node scripts/harvest-fame-transcripts.mjs <wf-dir> out.json
#   recovers finished batches (generic StructuredOutput harvester), then
#   npm run gen-blurbs -- stpete … --ids <missing> for the rest
```

By default only **in-play** rows are researched — a benched row (below the
city's `playCap`) can never be picked for a daily lineup, so its blurb would
never be seen. `--all` includes them, which is worth doing once a city's
in-play set is complete: it future-proofs a later cap raise, since a promoted
row then arrives with its write-up already done.

Before applying a researched set, scan for **closure and status claims** in the
blurb **text as well as the research note** —
`closed|has closed|shut|permanently closed|no longer open|license .*expired|
verify it is open|renamed to|now known as` — and verify every hit against Places
before acting. Both halves of that matter: a scan of notes alone missed a museum
whose own blurb text said it had closed while the row stayed in play, and a
venue's own closure announcement outranks a Places listing that still reads
OPERATIONAL (Places lagged on Baba, Stella's and WNDR alike).

Before applying a researched set, also scan the prose for **risky content** —
`prison|sentenc|convict|fraud|arrest|lawsuit|guilty|assault|racial|racist|
segregat|discriminat|encampment|shooting|overdose|controvers|allegation|riot|
killed|fatal|hit-and-run|murder|died|death|crash` — and judge each hit. Keep
memorial and naming context (a park named for someone, a business's succession,
a memorial whose subject IS its reason to exist) and major public history; trim
a private individual's legal trouble, a live partisan flashpoint used as an
example, and graphic detail a caption cannot do justice to. The death vocabulary
was added after a review caught a ghost-bike memorial entry recounting a private
citizen's 2023 hit-and-run and quoting his family — the earlier scan had no
death terms at all.

`apply-blurbs` prints a **promotional-language warning** on every run, listing
any accepted entry whose text _or descriptor_ contains an unsourced-superlative
term (`award-winning`, `hidden gem`, `world-class`, …). It is a warning, not a
reject: a **named, independently sourced** award is fine (a James Beard listing,
a city stewardship award), while a vague boast with the venue's own site as its
only source is not. Read the list every run — three such claims shipped in
earlier cities precisely because the check was run by hand and its output
skimmed.

`apply-blurbs` keeps a row's **story** only at confidence high/medium (≤ 600
chars) and its **descriptor** regardless (≤ 100 chars) — a low-confidence story
is dropped, the descriptor survives, so a researched spot never falls back to
the placeholder; rows need at least one https source (max 2). It never
overwrites a hand-written entry without `--force`; every merged entry gets its
`writtenFor` snapshot via `syncBlurbs(accept)`. Rows with nothing usable are
listed so the tail can be re-run or written by hand.

**Surviving a token/session limit mid-run.** The Workflow harness persists
every finished batch to `agent-*.jsonl` as it completes, so a limit reset loses
at most the batches in flight. When the run stops:

```bash
node scripts/harvest-fame-transcripts.mjs <workflow-dir> scripts/tmp/blurbs-stpete.results.json   # merge-mode: accumulates
npm run gen-blurbs -- stpete scripts/tmp/blurbs-stpete.workflow.js --skip scripts/tmp/blurbs-stpete.results.json
# launch the new script (only the unfinished ids); repeat until "nothing to research"
npm run apply-blurbs -- stpete scripts/tmp/blurbs-stpete.results.json
```

Nothing is re-researched; the same results file spans every run. (The
Workflow tool's own `resumeFromRunId` also replays cached agents for free when
the script is unchanged.)

Status: **St. Pete is complete — 373 of 373 in-play locations**, so the recap
never shows a placeholder there. 320 carry a story, 369 carry a descriptor
(the four hand-written originals — Sunken Gardens, The Dalí Museum, Demens
Landing Park, Tampa Bay Watch Discovery Center — have a story but no
descriptor). Four retired entries are kept (`the-neon-lunchbox`, `baba`,
`thirsty-first` after those venues closed, and `whos-on-first` whose successor
Rewind St Pete is a different business with its own write-up).

**Ann Arbor is complete end to end — all 344 dataset rows** (300 in play plus
44 benched, researched with `--all`), 308 with a story.

**State College is complete end to end too — all 229 dataset rows** (200 in
play plus 29 benched), 190 with a story and every row with a descriptor. That story rate is essentially the
same as St. Pete's (320 of 373, 86%), so a college town does not obviously
leave a deeper paper trail than a beach town at this sample size. **Seattle's in-play set is complete — 500 of 500**, and the benched rows were researched with `--all` in five batches, famous first (Opus, 2026-12-07). The sidecar holds 2452 blurbs, 1733 carrying a story: every row in the dataset, all 500 in play plus all 1952 benched. Four rows came back from two research passes with no web trace; an owner-approved Places lookup (2026-12-07) confirmed three of them exist at their pins (`xing-long`, `wild-child-burger`, `gangnam-burger`), which now carry a hand-written descriptor, and found no listing for the fourth, `cafe-three03`, which was then removed as presumed closed at the owner's direction. The story rate falls as fame does: about three in four rows in the first batch (fame 47–36), about half in the third (fame 28–22). The research also surfaced eight closures (Havana, Portage Bay Cafe - Junction, Carrello, The Collins Pub, Club Comedy Seattle, Wheelie Pop Brewing, Luigi's, Great American Diner & Bar), removed the usual way, and one duplicate was collapsed at the owner's direction (Rotunda Espresso into The Rotunda, the same UW Health Sciences cafe; a `renamed` fame record whose `currentName` is the keeper), so the dataset is 2452 rows. **Chicago's in-play set is complete too — 700 of 700**, 667 with a story. Its benched rows were researched with `--all` in ten batches of 150–450, famous first (Opus, 2026-12-08/09): 3477 of the 3495 benched rows have a blurb, 2359 with a story, so the sidecar holds 4177 blurbs and every Chicago row has now been researched. Eighteen researched rows got nothing — fifteen because the research could not match the row to a venue (`hydrate`, `blue-door-kitchen-garden`, `chicago-kernel`, `lasalle-cafe-luna`, `the-century-bar`, `irelands-pub`, `king-pho`, `arturo-express`, `west-55th-street`, `501-belizean-cuisine`, `elysian-field`, `harrys-cafe`, `winnemac`, `riverbank-grove`, `legendary-art-gallery`), three because no source could be read or tied to the row (`poke-poke-streeterville`, `james-e-plew-building`, `park-no-585`); they and the batches' open-or-closed doubts are left for a status check rather than acted on from research notes alone (listed in `BACKLOG.md`). Review of these batches also stripped directory, ordering and map-listing links (MapQuest, DoorDash, MenuPages and the like) from `sources` — they make poor "read more" links, and a story left with no other source dropped to descriptor-only — and found eighteen entries across the first six batches describing a different place than the row's own pin (a monument 6 km from a grave, a sibling branch's street or story, a chain's suburban original, a business's former site, a neighbourhood or corner a kilometre off), the same wrong-place signature as the September sweep. Batches 7 to 9 were checked before applying against a reverse geocode of each row's own pin (Nominatim), which each batch's review then repeated; in batch 7 one former-site story (`binas-place`) was caught that way and dropped to descriptor-only, and in batch 8 three rows whose only coverage was of the chain or another branch were held to a plain descriptor (`happy-monday-coffee-roasters`, `all-too-well-west-loop`, `shibam-coffee`). During batch 9 the Park District site returned empty pages to the fact-check agents, so ten park rows there are descriptor-only for want of a readable source rather than for want of a history (listed in `BACKLOG.md`). Batch 10 (the last 345 rows, 306 of them small parks) hit the same wall — the site answers a burst of requests with empty pages, and the fact-check blanked about sixty park stories — so after the run each cited Park District page was fetched directly, a few seconds apart, and the drafts were checked by hand against the page's own History text: 50 blanked stories were restored and 17 more corrected or rewritten from it, and stories that still rested only on search snippets of a page that would not load were withheld. The same slow fetch should recover the batch 8 and 9 park rows. **All five main cities are now covered in play**, and the bonus city **Richmond's in-play set is complete — 400 of 400**, 345 with a story and every row with a descriptor (researched 2026-12-06/07 on Opus; all 622 benched rows are done too, 318 with a story, so every Richmond row has at least a descriptor), and **Midlothian is complete — 67 of 67 rows** (all 60 in play plus the 7 benched), 49 with a story and every row with a descriptor (researched 2026-12-06 on Opus via `--model opus`). Chicago's story rate trails the others for a mechanical reason rather than a documentary one: `chicago.eater.com` and several venue sites block automated fetches, so a number of entries lost claims — and a few their only source — to an unreadable citation.

---

## 5. Future: photos

When adding photo rounds, fill `photoUrl` from a **freely-licensed** source:

- **Wikimedia Commons** (best for landmarks; CC-BY-SA / public domain) — no key.
- **Mapillary** (street-level; CC-BY-SA) — free key, patchy coverage.
- Google Street View only if you accept a billing account + its ToS.
  Record the image's own attribution alongside it. No schema change needed —
  `photoUrl` already exists on `Location`.
