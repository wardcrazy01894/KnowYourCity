# Backlog

Ordered by priority. Each item ships as its own PR through the protected `main`
flow (CI green → squash-merge → branch auto-deleted). See `CLAUDE.md`.

## In progress / next

- [x] **Seattle benched blurbs — done 2026-12-07.** Researched with `--all` in
      batches of 500, famous first. Batch 1 (2026-12-07): 497 rows written, 3
      closures removed (Havana, Portage Bay Cafe - Junction, Carrello). Batch 2
      (2026-12-07, stopped early): 405 rows written, 2 closures removed (The
      Collins Pub, Club Comedy Seattle). Batch 3 (2026-12-07): 445 rows written,
      3 closures removed (Wheelie Pop Brewing, Luigi's, Great American Diner &
      Bar, which left its Junction address with a relocation announced). Batch 4
      (2026-12-07): 443 rows written, no closures confirmed. Batch 5
      (2026-12-07): the last 110 rows written. All 2452 rows now have a blurb (three
      hand-written after a Places lookup; Rotunda Espresso collapsed into The
      Rotunda as a duplicate; Café Three03 removed as presumed closed).
- [ ] **Seattle: recheck `wild-child-burger` and `gangnam-burger`.** A Places
      lookup on 2026-12-07 found both at their pins but marked temporarily
      closed. Recheck on the next status pass and mark closed in the fame
      cache if they have not reopened (pin the day first).
- [ ] **Seattle: status-check 78 benched rows the blurb research flagged.** A
      listing or the chain's own location list suggests each may be closed,
      renamed or moved; none was verified, so all stay in the dataset (benched,
      so never in a daily lineup). `el-farol-mexican`, `just-burgers-fremont`,
      `basilic`, `pudge-bros-pizza`, `stevies-famous`, `orrapin`,
      `bai-tong-thai-street-cafe`, `blue-water-taco-grill-sodo`,
      `pagliacci-pizza-uptown`, `dog-in-the-park`, `kitanda-downtown`,
      `stampede-cocktail-club`, `djans`, `just-poke-university-district`,
      `poggie-tavern` (temporary closure reported Nov 2025) and `nells`
      (possible rename to Fotini). From batch 2: `salt-sugar`,
      `serendipity-cafe`, `aoki-sushi-grill`, `sabbverr`, `draft-punk`, `fern`,
      `secret-savory`, `magnolia-village-pub`, `isarn-thai-soul-kitchen`,
      `el-grito-taqueria`, `the-nook`, `kimchi-house`, `the-golden-olive`,
      `cherry-street-thai`, `lassi-and-spice` and `baja-bistro` (closed its
      original spot in 2020; a planned reopening nearby is unconfirmed). From
      batch 3: `cafe-ibex`, `cafe-urban-bakery`, `home-espresso-repair-and-cafe`, `la-cocina-y-cantina`, `migoto`, `pinto-bistro-thai-sushi-bar`, `tenoch-mexican-grill`, `the-toledo`, `tuk-tuk-thai`, `underbelly`, `batch-baking-company`, `gyro-house`, `ikiiki`, `kanpai-sushi-wine-bar`, `m-cozy-fusion-cafe`, `thai-fusion`, `viviennes-bistro`, `soulful-dishes`, `evoke-cafe-bar`, `sunrise-restaurant`, `venture-coffee`, `basil-viet-kitchen`, `cafe-goldinblack`, `caffe-vita-pioneer-square-prefontaine-place-south`, `pizza-twist`. From batch 4: `sangamam`, `seattle-grind`, `spice-king`, `the-515`, `botecco-brasil`, `bowriders-grill`, `new-china-express`, `oh-yeah-banh-mi`, `yummy-teriyaki`, `always`, `bar-house`, `blazing-grill`, `jumpin-jimmys-java`, `meat-moot`, `retro-restaurant-lounge`, `roam`, `freedom-bar-lounge`, `bentoful`, `dds-house`, `espresso-caffe-dior`, `gearhouse-coffee-shop`. Verify, then mark closed in the fame cache
      and re-run `apply-difficulty` (pin the day first).

- [ ] **Chicago: status-check the benched rows the blurb research flagged.** A
      listing or a news report suggests each may be closed, renamed or
      mis-identified; none was verified, so all stay in the dataset (benched,
      so never in a daily lineup). From batch 1: `montrose-saloon` (Sun-Times,
      2026-11-20: closing after New Year's Eve 2026), `hydrate` (may now be a
      different bar), `blue-door-kitchen-garden` and `blue-door-farm-stand`
      (row names do not match their ids or pins), `flacos-tacos-edgewater`,
      `tatas-tacos`, `teamo-boba-bar-river-north`,
      `breakfast-house-old-irving-park`, `corridor-brewery-and-provisions`,
      `savanna-restaurant-lake-view-east`. From batch 2:
      `depaul-art-museum` (research says DePaul closed it on 2026-06-30),
      `youngs-chinese-restaurant`, `chicken-hut`,
      `tamales-lo-mejor-de-guerrero`, `centennial-crafted-beer-eatery`,
      `dough-bros-pizzeria-sub-shop`, `diva`, `burrito-house`,
      `brightwok-kitchen-river-north`, `loba-pastry-coffee` (closed in 2021 to
      move nearby; reopening unconfirmed), `poke-poke-streeterville` (no
      readable source at all). From batch 3: `noodlebird`, `joey-gs-mac-n-cheese`, `nobodys-darling` (one listing says closed), `randolph-tavern`, `rocks`, `takie-outit`, `del-toro`, `baobing`, `the-dugout-bar` (current name unverified), `halsted-street-deli`, `thai-pastry-restaurant` (likely a stale pin at the old Broadway site; `thai-pastry-cafe-and-restaurant` is the Argyle St row). From batch 4: `dao` (closure announced 2026-08-24), `augies` (closed 2021; reopening unconfirmed), `edgebrook-coffee-shop` (to close if no buyer found), `some-like-it-black` (reported renamed Thee Beauty Bar), `fry-like-an-eagle`, `nickys-gyros`, `osaka-sushi-fresh-fruit-smoothies`, `turtles-bar-and-grill`. From batch 5: `tasa-coffee-roasters` (reported closed 2026-11-24), `fancy-plants-cafe` (owner announced its closure), `el-jardin` and `allende` (a listing says closed), `chicago-lights-urban-farm` (told to leave its site by the end of 2024), `garcias` (possibly rebranded Cinco Mexican Kitchen), `good-times-brewery`, `casa-tulum`, `friistyle`, `birrieria-estilo-jalisco`, `boars-head`, `china-doll`, `el-patron`, `filoneks`, `little-branch-cafe`, `zayna-mediterranean-grill`, `onions-cilantro`, `carolyns-zodiac-lounge`, `chicago-taco-authority`, `umi-sushi`, `emerald-city-coffee`, `tutto-fresco`, and three rows the research could not match to any venue (`chicago-kernel`, `lasalle-cafe-luna`, `the-century-bar`); also `coffee-lab-roasters` (its only press is about the Evanston branch closing), `bacinos-italian-grill` (possible stale duplicate of `bacinos-pizza`; no Bacino's found at its pin), `william-rainey-harper` (pin is in Oak Woods Cemetery, but Harper is interred at Rockefeller Chapel — what stands at the pin is unconfirmed), `blue-light` (name unverified), and two likely duplicate pairs to collapse (`stellas-sports-bar` / `stellas-tap`; `chicago-paramedic-memorial` / `chicago-firefighter-paramedic-memorial`). From batch 6: `momentum-coffee` (planned a 2026 move to 1900 S. State), `woven-bound-restaurant`, `memories`, `regalia-bar-restaurant`, `curry-on-fire`, `lawlors-bar`, `spicy-taco`, `peking-chinese-restaurant`, `thai-spoon-and-sushi` and `two-shades-cafe` (a listing says closed), `el-pulpo-loco-restaurant`, `etoo-modern-asian-cuisine`, `mariscos-el-barbas`, `palilgu`, `tapias-pizza`, `thai-bowl`, `raizes-mexican-cocktail-bar`, `red-eyes-coffee`, `rice-thai-cafe`, `china-cafe`, `pilates-coffee`, `mogadishu-restaurant`, `shakers-on-clark`, and two rows the research could not match to any venue (`irelands-pub`, `king-pho`); also `hemmingways-bistro` (a roundup says it closed for good), `danke` (whether it survived the food hall's change to the Sterling is unverified), `rosca` (what stands at the pin is unconfirmed), and the row name "Hery Gerber House" is a typo for Henry. From batch 7: `la-lena-restaurant` (Time Out puts Morena's Kitchen at its address), `the-mukase` (a 2025 city inspection reportedly marked the address out of business), `city-skyline-chicago`, `googoos-table`, `la-piri-resturant-taqueria` and `pizza-nova-express` (a listing says closed), `may-flower`, `ml-kitchen`, `paku-paku-sushi`, `stix-n-brix-wood-fired-pizza`, `top-view-restaurant`, `black-sheep`, `dirty-tiffs-cafe`, `kims-korean-cuisine`, `move-along-coffee`, `the-nest-bar-eatery`, `sumi-japanese-restaurant`, `noodleverse` and `szechuan-bistro` (both pinned at the Richland Center food court; each later opened a standalone restaurant elsewhere and the stall may be gone), `lizzano-focacceria` (the chain's own coverage lists no Bucktown branch), `milano-cafe-bar` (a listing calls it Milan's Restaurant & Bar), `millennium-dogs` (listed as Millennium Tacos & Dogs), `the-park-bar-and-grill` (name and status have changed since the 2021 coverage), `dads-place` (its only coverage predates opening), `fargo-beach-park` (the Park District lists the beach as closed), `binas-place` (its press describes a Lunt Ave site; the pin is on Touhy), `jefferson-park-grill`, `kimura-japanese-cuisine`, `cubano-bros`, `broadway-cafe`, `sugary-chicago` (open status unconfirmed), `prarie-district-dog-park` (the row name misspells Prairie; only the 2015 plan was found), and three rows the research could not match to any venue (`arturo-express`, `west-55th-street`, `501-belizean-cuisine`). From batch 8: `the-twisted-shamrock` (one listing says closed), `cm-chicken` (reported closed or for sale), `bloop-bloop`, `rustle-roux`, `base-community-cafe`, `great-chicago-food-beverage-company`, `michuu-ethiopian-restaurant` (may be closed), `happy-monday-coffee-roasters` and `all-too-well-west-loop` (the coverage found lists no branch at the pin), `shibam-coffee` (only chain-level coverage found), `pilsen-art-house` (the gallery's address, 1637 W 18th St, is about 300 m from the pin), `city-farm-park` (the farm moves by design; whether it is still at this corner is unconfirmed), `chinese-kitchen`, `confessions`, `pegasus-protein`, `ann-sather-garden` and `le-petit-cafe` (no source found), `cicero-park` (identification unconfirmed), `mahalia-jackson-park` (the Park District page returns 404), and three rows the research could not match to any venue (`elysian-field`, `harrys-cafe`, `winnemac`). From batch 9: `petes-place`, `tapicozza` and `cityfront-cafe` (a listing says or suggests closed), `halsted-street-deli-chicago-loop` (no source for this branch; the one found is a different, closed branch), `outdoor-cafe` (only a 2014 source, and `java-mug-cafe` is pinned next door with the same menu), `taco-nazo-express` (may really be El Taconazo Express), `vitology` (the bar spells it Vitalogy), `erhler-park` (the Park District spells it Ehrler), the row name "Marraige Equality & Friar Mychal Judge" (typo for Marriage), `manor-park` (the pin is in Cicero and nothing confirms the park), `michaels-sport-lounge`, `mark-twain-park`, `mather-park`, `urban-tables`, `riverbank-neighbors-park` and `roman-pucinski-preserve` (no source found), `shotzees-bar-grill` (its listing gives 6055 W Howard; the pin is at 6605), `curie-park` (the only page found was Archer Park's), `dangelo-park` (a likely duplicate of `dangelo-dog-park`), and two rows the research could not match to any venue (`riverbank-grove`, `legendary-art-gallery`). Also from batch 9, park rows left descriptor-only because the Park District page would not load for the fact-check, worth a second research pass: `emmerson-park`, `erhler-park`, `hayes-park`, `lowe-park`, `beehive-park`, `orr-park`, `tarkington-park`, `california-park-natural-area`, `diversey-natural-area`, `jane-addams-memorial-natural-area`, `bickerdike-square-park` and `mahalia-jackson-park` (the last two from batch 8); fetching the cited pages a few seconds apart got past the empty-page problem in batch 10 and should work for these. From batch 10: `sterling-cafe` (whether it survived the food hall's rebrand is unverified), `courtyard-cafe` (identity unconfirmed), `ptci`, `stelios-bottles-bites`, `market-creations-west-loop-west-adams-street` and `dollop-chicago-loop-south-wacker-drive` (only a listing found), `college-of-medicine-courtyard` (only a planned memorial courtyard found), `midway-plaisance-park-south-winter-garden` (only the 2007 plan found), `paradise-garden`, `icky-park`, `david-m-mckay-memorial-garden`, `garfield-square`, `springfield-park`, `ubam-park` and `armitagelarrabee-plaza` (no source found), `park-no-382` (its page contradicts itself), `oscar-o-dangelo-park` (a third row for the D'Angelo park, alongside `dangelo-park` and `dangelo-dog-park`), `park-no-514` (now officially Fillenwarth (Patty) Park) and `park-no-556` (the Logan Square Dog Park), the row-name typos "Maragaret Davis Park" (Margaret), "Helen Zatterburg Park" (the Park District spells it Zatterberg), "Mary Berkmeier Quinn Park of Trees" (Berkemeier) and "Central Stickey Park District" (Stickney), and two rows that got nothing (`james-e-plew-building`: no source ties the building at the pin to the name; `park-no-585`: its only page is gone). Batch 10 park rows still descriptor-only because no Park District page with a history loaded: `donovan-park`, `kinzie-parkway-park`, `wolcott-park`, `jacolik-park`, `homan-park`, `aspen-park`, `western-park`, `vogle-park`, `campbell-park`, `la-guayabita-autonoma`. Confirmed closures get marked
      closed in the fame cache and re-run `apply-difficulty` (pin the day
      first).

- [x] **Richmond launch follow-ups — closed 2026-12-07.** 1022 rows, 400 in
      play, a blurb on every row, flagged closures and moves resolved, Stony
      Point swept, park/golf polygons 31 of 31. One
      thing to recheck on the next status pass: CMX CinéBistro Stony Point,
      whose parent filed for bankruptcy in 2026.
- [x] **Midlothian follow-up — closed 2026-12-07.** Blurbs 67 of 67, polygons
      8 of 8; the owner accepted the 12 manual landmarks' judgement-set fame.
- [x] **Ann Arbor + State College play-set drift — SHIPPED (PR #204).** Ann
      Arbor had 7 benched rows outranking its in-play floor and State College 2,
      all local-chain branches added without a re-cap. The PR also added the CI
      guard (`src/lib/locations.test.ts`) that fails whenever a benched row
      strictly outranks the in-play floor, which stops this recurring in any
      capped city.
- [x] **Espresso Vivace "contradiction" — checked, NOT a bug (2026-09-10).**
      Flagged in review because `espresso-vivace-alley-24` says the Capitol Hill
      sidewalk bar closed in 2023 while `espresso-vivace` describes a live
      Capitol Hill cafe. They are different rooms: `espresso-vivace` geocodes to
      **532 Broadway East**, the Brix cafe, and the closed sidewalk bar was a
      third location. "Two locations left" and "Capitol Hill cafe" are both
      true. No change made; recorded so nobody re-opens it.
- [x] **Wrong-branch blurb sweep — DONE across all five cities (PR #205).** A
      multi-branch venue's write-up sometimes told the _original's_ story with
      nothing placing the row the player is looking at, or named the wrong
      neighborhood outright. Eleven were fixed in #203/#204 (Seattle, State
      College) and the last four in #205. The full sweep — every multi-branch
      family in all five cities, `text` and `descriptor` checked **separately**,
      every flagged row then reverse-geocoded — flagged 34 and resolved to
      **six real errors**. Two were wrong descriptors: `als-beef` (Chicago) put
      a River North shop on Taylor Street in Little Italy, and
      `stax-cafe-little-italy` named both of the chain's rooms instead of the
      one the player is looking at. The other four were rows whose **`name`**
      was wrong rather than the blurb (see the id/name item below). Every other
      flag was legitimate origin framing ("the first X opened on Capitol Hill in
      2011"), confirmed by the geocode pass: each row's name matched its real
      address. **To re-run it:** group rows by the name before `" - "`, flag any
      row whose blurb matches a sibling's suffix but not its own, run it over
      `text` and `descriptor` separately, and reverse-geocode before rewriting
      anything. Two further signatures are needed for full coverage, each of
      which caught a row the others missed — a **bare street name** in the prose
      vs the geocoded road, and a **full numbered address** ("1600 7th Ave"
      turned out to be a sibling's). A **fifth** signature is needed and is the
      one that generalizes the rest: check each row's own descriptor against its
      own geocode, **independent of any sibling**. Every sibling-based check
      misses a family where the blurb names a neighborhood matching neither its
      own name nor any sibling's — which is how
      `cookies-country-chicken-west-woodland` (named West Woodland, actually
      Ballard, sibling named Pioneer Square) survived the sweep and was caught
      in review. **And check the venue's own site**: that row was dismissed
      because West Woodland is a real adjacent micro-neighborhood and the
      geocoder was ambiguous, but the business lists exactly two locations,
      "Ballard" and "Pioneer Square". Expect heavy false positives regardless: a
      street-claim sweep of 303 in-play Ann Arbor / State College rows flagged
      59 and every one checked was correct, because parks are centroids whose
      address is an entrance on a bounding street, and corner buildings and
      dense markets return a neighbouring tenant. Normalize ordinals too
      ("First Avenue" vs "1st Avenue").
- [ ] **Reconcile blurb-key ids with the row's real name and coordinates.**
      Across several families the id suffix is offset from the display name —
      Ann Arbor's `cottage-inn-pizza-lakewood` is the _Packard Street_ shop,
      Seattle's `portage-bay-cafe-university-district` is the _Roosevelt_ one,
      `top-pot-doughnuts-downtown` is in Bryant. **Root cause (found
      2026-09-10):** `add-chain-branches.mjs` mints a new branch's id by
      slugging the name it has at creation (`resolveBranchName`), while existing
      rows "keep their ORIGINAL id (not a slug of their disambiguated name)" —
      its own comment. `normalize-chains.mjs` then relabels the _whole brand
      group_ whenever neighborhoods are recomputed, so names move and frozen ids
      do not. Each script is self-consistent; they drift apart over time.
      `NOHOOD_LABEL` in `normalize-chains.mjs` carries the same skew — its
      `yallah-taco` and `brothers-pizza` entries name the sibling's
      neighborhood, not that id's. An id is an opaque key, so an offset id is
      invisible to the player by itself, but it is what makes the wrong-branch
      bug easy to introduce and hard to catch by eyeballing a diff. The four
      player-visible `name` errors this produced were fixed in #205
      (`marination-ma-kai` Industrial District → West Seattle,
      `tacos-chukis-greater-duwamish` → Beacon Hill,
      `tavolata-downtown-2nd-avenue` Downtown → Capitol Hill,
      `cookies-country-chicken-west-woodland` → Ballard), each verified by
      reverse-geocoding and re-accepted through `sync-blurbs --accept`. What
      remains is the id migration itself, which means moving blurb keys and any
      `dailyOverrides` entries, so it is a deliberate pass rather than a
      drive-by. Re-deriving ids from final names at the end of
      `normalize-chains.mjs` would stop new ones appearing.
- [x] **Difficulty rollout — all cities done.** St. Pete (PR #40), **State
      College**, **Ann Arbor**, **Seattle**, and **Chicago** SHIPPED: every
      location has an `easy`/`medium`/`hard` `difficulty` (inverse of local fame,
      from a fame+status web-research pass), and the daily game runs **2 easy → 2
      medium → 1 hard** (layering category variety). Use the
      **`add-or-update-city` skill** for any future city — it runs the whole flow.
      See `docs/PLAN.md` §5.1b/§5.3b, `docs/DATA-SOURCING.md` §4b, and memory
      `difficulty-rating-research`. (Chicago's uncapped pass — 5325 fetched →
      4150 enriched, top 700 in play — ran crash-safe across ~5 session-limit
      resets via `scripts/gen-fame-workflow.mjs` + `harvest-fame-transcripts.mjs`.)
- [x] **Generalize difficulty enrichment.** `scripts/apply-difficulty.mjs <city>`
      is the generalized, re-runnable successor to the St. Pete one-off — status
      cleanup (closed/junk/national-chains/renames) + de-dupe + city-relative
      percentile bucketing (narrow-easy 20/45/35). Driven by the
      `add-or-update-city` skill + `scripts/fame-workflow.template.md`. (Still
      optional: fold it directly into `build-city` so a rebuild auto-enriches in one
      step.) **Note:** the +19 St. Pete parks/lakes (a one-off import, now living
      in `data/stpete-manual.json`) carry hand-assigned difficulty — fold them
      into St. Pete's next fame re-bucketing pass.
- [x] **St. Pete dataset** — inclusive food/drink via `fetch-food` + curated
      landmarks. Peaked at ~516; the fame+status pass (PR #40) then **trimmed it
      to 382** (removed 104 permanently-closed + 28 zero-presence junk + 1
      renamed-to-closed; updated 15 renames; merged 1 dupe). The +19 parks/lakes
      pass (PR #49) brought it to 401; the play-cap re-run (PR #59) re-deduped to
      389; issue-requested adds + nearby sweep (#50/#51) brought it to **396**;
      removing the closed DeSanto Bar (issue #81) brought it to **395**;
      +3 John's Pass Village adds (issue #85, Sculley's + nearby sweep) brought it
      to **398**; removing the closed McAuley's Pub (now The Local Draught House)
      brought it to **397**; a Google Places freshness sweep then re-pinned 7
      relocated venues, renamed 4 to their current successor, removed 5
      truly-closed, and added 4 new spots → 396; then removing 22 national chains
      that leaked past the original fame pass → 374; then a whole-fleet Places
      freshness sweep (−4 newly-closed, +3 successors, `lastVerified` stamps) →
      373; then the four-city full-vetting pass removed 3 long-closed resort
      venues → 370, then +3 re-added local-chain branches (#142) → 373, then +3
      player-request adds around the Horse & Jockey block (#146) → 376, −1
      in-stadium sub-space (Ballpark & Rec inside Tropicana Field) dropped as
      junk via issue #160 → 375, then +1 Central Pizza & Subs (6405 Central Ave)
      — the OSM "Central Pizza" node is the separate Pinellas Park venue, renamed
      in place to Off The Brick New York Pizza → 376, −1 The Neon Lunchbox
      (1756 Central Ave, closed 2026-08-29 per Patch; marked closed in the fame
      cache) → 375, −2 more closures the blurb research surfaced (Baba, final
      service 2026-07-03; Thirsty First, 2026-07-26) → **373**
      (all in play — cap is 400).
- [ ] **Build new cities from OSM + Google Maps, not OSM alone** (owner directive,
      2026-06-16 — "OSM has outdated data"). `build-city.mjs` pulls only live
      Overpass today, so a new city can launch with stale closed/renamed pins (the
      St. Pete Places sweep, PR #102, found ~18). Cross-check candidates against the
      **Google Places API** (`business_status` to drop closed, current name for
      renames, `userRatingCount` as a fame/inclusion signal) during the
      `add-or-update-city` flow. Keep **committed coords from Nominatim/Census**
      (ODbL-clean) — Google verifies, doesn't get stored beyond `place_id`. Key is
      `GOOGLE_MAPS_KEY` in `.env.local`. (`build-city` already honors a
      `data/<city>-manual.json` **override layer** — a manual id that matches an OSM
      candidate replaces it — added in PR #103 so re-pins survive a rebuild.)
- [ ] **Precise popularity filter** — current inclusion uses an OSM
      "established business" proxy. A true "≥100 Yelp reviews" cut needs a paid
      Yelp/Google integration (ToS forbids storing their data long-term); the
      license-clean alternative is the Foursquare OS Places open dataset.
- [ ] **Closed-spot cleanup** — inclusive OSM pulls can include a few stale
      entries; maintain a per-city ban list / extend `CLOSED`. (St. Pete swept by
      the fame+status pass in PR #40 — 133 closed/junk removed; the other cities
      get the same sweep as part of their difficulty rollout above.)
- [ ] **Re-add relocated Chicago venues (post full-vetting, PR #145).** The
      2026-06-25 freshness+vetting pass removed 56 venues that had relocated >150 m
      (never-commit-moved-coords policy) — all are operational but at a stale pin.
      Re-add the in-bounds, currently-open ones cleanly via the `add-location`
      skill (Nominatim/Census coords, Google-calibrated fame). Prominent ones to
      prioritize: **Wild Hare** (moved to Fulton Market, 952 W Fulton St — note
      there are two dead slugs `wild-hare` + `the-wild-hare`; pick one, retire the
      other), **Iroquois Theatre Fire Memorial** (Nederlander/Oriental Theatre,
      in-bounds), **Steak 'n Egger**, **Shang Noodle** (Streeterville), **Serai**,
      **Ralph H. Metcalfe** (federal building). Skip out-of-bbox relocations
      (e.g. `afro-joes` → 1818 W 99th St, south of bounds) per the no-bounds-
      expansion rule. Full list of 56 in the PR #145 vetting decisions.
- [ ] **Bulk-fetch mode for `add-polygons`.** Per-location querying hits Overpass
      per-IP rate limits on large cities (Chicago = 764 rows, hours). A single
      bulk query for all named leisure/golf geometry in the city bbox, matched
      locally with the existing helpers, is dramatically faster and rate-limit-
      proof — Chicago was completed this way as a one-off. Fold it into the script
      (with tests). See `docs/DATA-SOURCING.md` §4d.
- [ ] **Strip OSM code-prefixed display names in the pipeline.** Some OSM nodes
      carry a survey-code prefix glued to the name (Chicago had `KE34-Cubs`,
      `KE14-The Cubby Bear`, `KE37-Harry Caray's`, `IC6-Gerald J Roper Gateway` —
      `park`-category points sitting kilometres from the famous venue whose name
      they borrow, so the fame agent name-matched them to spurious 60–97 scores).
      Chicago's were marked `uncertain` in `data/fame-chicago.json` and dropped on
      re-run, but the systemic fix is a `cleanDisplayName` step in
      `composeLocations`/`build-city` (regex `^[A-Z]{2,3}\d+-`, TDD) so future
      cities/regens don't reintroduce them. Watch for other mislabeled-but-clean
      names that name-match a famous venue at the wrong coordinates.
- [ ] **Widen the bbox?** — decide whether to expand the box to recapture the Old
      Sunshine Skyway fishing pier (south) and north-county golf (e.g. Bardmoor),
      which fell just outside. Bounds also gate the play-area map.
- [x] **Collapse same-business alternate-slug dupes in the pipeline.** Inclusive
      OSM pulls double-list a few businesses under near-identical names but
      different slugs. `dedupeByNameProximity` (in `apply-difficulty-lib.mjs`, TDD)
      now collapses rows that share a normalized name (with `&`→"and" and a
      trailing city token like "Seattle" stripped) **AND** sit within ~150 m,
      keeping the higher fame (id tie-break for determinism); same-name rows that
      are far apart are LEFT ALONE as genuine multi-location businesses. Verified
      across all five cities, exactly **one** true same-spot dupe collapsed:
      `moore-coffee-seattle` → `moore-coffee` (99 m). The other Seattle look-alikes
      are correctly kept as distinct: `spud-fish-and-chips`/`-chips` (12.5 km
      apart — a real two-location fish-and-chips), `westmans-bagel-and-coffee`/
      `…-coffee` (1.9 km), `wing-dome`/`wingdome`/`the-wing-dome`,
      `anchorhead-coffee`/`…-co`, `lula-coffee`/`…-co`, `an-nam-pho`/`annampho`
      (all > 150 m). Seattle 2390 → **2389**.
- [x] **Better tie-break at the play-cap boundary.** Fame scores are coarse
      (0–100 integers), so many rows tie right at the cap cut (Seattle: ~90 rows at
      **fame = 44** straddling the 500th in-play slot) and id-lexicographic order
      used to decide who plays — effectively alphabetical. Fixed: `byFameRank` (in
      `apply-difficulty-lib.mjs`) now ranks by fame, then **review count** (well
      populated in the fame cache — Seattle 2499/2782 non-zero), then id. It drives
      difficulty bucketing, the play cap, and the de-dupe survivor pick, so the more
      established of two equally-famous spots is preferred over the alphabetically
      earlier one. (A richer popularity signal — see _Precise popularity filter_ —
      could refine it further.)
- [ ] **Manual force-include famous OSM-untagged landmarks.** Seattle's fetch
      missed the **Fremont Troll** and **The Spheres** (tagged `tourism=artwork`/
      other, outside the `fetch-pois` allowlist). Add them (and any per-city
      equivalents) via `data/<id>-manual.json` with coords + hand-assigned
      difficulty, then re-run `apply-difficulty.mjs`. See DATA-SOURCING §4.
- [x] **Play cap per city (`City.playCap`) + non-food floor.** Every enriched
      row stays in the dataset with its `fameScore`; only the top-`playCap` by
      fame are `inPlay` and carry a difficulty (count-bucketed 40% easy / 40%
      medium / 20% hard). Caps: St. Pete 400 (373 rows, all in play), Ann Arbor
      300, State College 200, Seattle 500, Chicago 700. Daily selection filters
      to `inPlay`
      and enforces a **non-food floor** (`MIN_NON_FOOD_PER_DAY = 1`) so
      parks/landmarks aren't crowded out by food. Re-capping = re-run
      `apply-difficulty.mjs` off the committed fame cache (no re-research). See
      `docs/DATA-SOURCING.md` §4c, PLAN §5.

## Multi-city (shipped — extend as desired)

- [x] **City picker + 5 cities** — St. Pete, State College, Ann Arbor, Seattle,
      Chicago, via `cities.json` + `build-city`. Picker landing screen; per-city
      bounds/timezone/streaks.
- [ ] **More cities / region search** — add to `cities.json` + `build-city`. A
      type-to-search picker would scale better than buttons past ~10 cities.
- [ ] **Tune city bounds** — State College, Ann Arbor & Seattle tightened to the
      core. Chicago's box is still fairly broad; refine to taste and re-run
      `build-city`.

## Soon

- [ ] **`syncBlurbs` can't tell a rebrand from a succession.** On a `renamed`
      fame record it always carries the blurb to the new id, which is right for
      a rebrand (Shrimpy's Blues Bistro → Shrimpys Waterfront: same business)
      but wrong for a successor (Who's On First → Rewind St Pete: a different
      business, which the fame rules already say to score fresh). The successor
      case currently needs a hand-retire of the old text, which is easy to
      forget — a PR review caught exactly that. Consider a `successor: true`
      flag on the fame record that makes the sync retire-and-start-fresh
      instead of following.
- [ ] **Blurb `writtenOn` / `retiredOn` stamps use UTC, not the city's date.**
      `apply-blurbs`/`sync-blurbs` both call `new Date().toISOString().slice(0,10)`,
      so a run made on a US evening stamps tomorrow's date (the State College
      set is stamped 2026-09-07 for a 2026-09-06 run). Harmless today — nothing
      compares these to the clock, staleness is name/coords only — but it makes
      the provenance mildly wrong. Use the city's `timeZone` from cities.json
      via `getDateKey`, the way `pin-day` already does.
- [ ] **Add Barra Barra and Kaixo (2701 Central Ave).** Baba and its sister spot
      Barbouni closed after service on 2026-07-03 and the space reopened as
      these two concepts (St. Pete Rising). Neither is listed on Google Places
      yet, so there is nothing to geocode or calibrate fame against — re-checked
      2026-09-09 via Places and still unlisted (only Baba's stale row shows at
      2701 Central Ave). Re-check again later and add via the `add-location` skill.

- [ ] **Write location blurbs for every city** — the day recap (PLAN §5.13)
      ships with 4 demo St. Pete entries in `public/blurbs.stpete.json`; every
      other spot shows the rollout placeholder. Author the rest via web/LLM
      research (NOT Google Places — quota is for verification), in-play rows
      first, famous-first within a city; schema + rules in DATA-SOURCING §4f.
      Consider a `scripts/gen-blurbs-workflow.mjs` in the style of the fame
      pass for the big cities.

- [ ] **Photo rounds** — show a photo (e.g. the Don CeSar) instead of/alongside
      the name. `photoUrl` is already in the schema; source from Wikimedia
      Commons (free). v1 stays text-only by decision.
- [ ] **Clear the staged `react-hooks` v7 warnings** — `react-hooks/refs` and
      `react-hooks/set-state-in-effect` are set to `warn` in `eslint.config.js`
      (staged during the ESLint 10 upgrade, PR #167); 7 violations across
      `App.tsx`, `MapGuess.tsx`, `DatasetSearch.tsx`. **They are benign only
      because this app uses no concurrent features** — no `Suspense`,
      `React.lazy`, `startTransition`, `useTransition`, `useDeferredValue`, or
      `useSyncExternalStore` anywhere in `src/`, so no render is discarded in
      production. (`main.tsx` does wrap the app in `StrictMode`, which
      double-renders in dev, but these writes converge.) **Fix these BEFORE
      adopting any of those** — the two ref sites fail differently:
      `App.tsx:130/135` (`sessionModeRef`) is the midnight-rollover bug — a
      discarded render advances the ref past the freeze, the next committed
      render sees matching selection seeds, and the player is silently
      yanked into the new day, defeating what `resolveSessionMode` exists
      for. `App.tsx:137` (`gameCtxRef`) is narrower: its payload is
      invariant across a day roll (`storageCityId` is `city.id` in official
      mode, `timeZone` comes from the city), so its hazard is a discarded
      render from a city switch or a `__shuffle`/`__date`/`__polygons`
      namespace change leaving the ref on a never-committed namespace,
      feeding `shouldDeferReload` the wrong saved state. Test-first per
      CLAUDE.md.
- [ ] **TypeScript 7 — blocked upstream, recheck periodically.** `typescript`
      majors are `ignore`d in `.github/dependabot.yml` because no
      `typescript-eslint` release supports TS 7: every version through
      `8.67.1-alpha.29` pins `peerDependencies.typescript: ">=4.8.4 <6.1.0"`,
      and forcing it crashes `typescript-estree`
      (`TypeError: ... reading 'Cjs'`), killing `npm run lint` — a required CI
      check. **TS 7 itself is fine in this repo**: it needs exactly one line,
      `"types": ["node"]` in `tsconfig.json` `compilerOptions`, because TS 7 no
      longer auto-includes `@types/node` (without it, `scripts/pin-day.ts` and
      `src/lib/seo-meta.test.ts` throw `TS2591`). Narrowing `types` is safe
      here — it only gates **ambient** auto-inclusion, and every other
      `@types` package in this repo (`react`, `react-dom`, `leaflet`,
      `canvas-confetti`) is module-typed and reached via `import`; vitest
      globals aren't enabled (tests import `describe`/`it`/`expect`
      explicitly), and `vite/client` comes from the triple-slash reference in
      `src/vite-env.d.ts`. `tsconfig.worker.json` already sets
      `types: ["node"]` itself. With that line, both typecheck passes, all
      tests and the build were verified clean (2026-08-24).
      **Now on TypeScript 6.0.3 (2026-12-22), the newest major the peer
      range admits, and the `types` line is already in. When
      `typescript-eslint` ships TS 7 support
      (`npm view typescript-eslint peerDependencies.typescript`): remove the
      ignore entry, done.**
- [ ] **Persistence / stats UI** — surface a stats panel + an "already played
      today" view (resume mid-day + streaks already work under the hood).
- [x] **Deploy to GitHub Pages** — DONE 2026-06-07 via
      `.github/workflows/deploy.yml`; now served at `knowyourcity.gg`.

## Later / nice-to-have

- [x] **Custom domain** — DONE 2026-06-10: `knowyourcity.gg` (Porkbun), Vite
      `base: '/'`, Pages custom domain + HTTPS. See `docs/OPERATIONS.md`.
- [ ] **Difficulty tiers (named, not "easy/medium/hard")** — the base
      easy/medium/hard difficulty SHIPPED (PR #40) and drives the daily ramp; this
      item is now the _optional_ polish of renaming/expanding those into a
      player-pickable ladder. Let the player pick how deep-cut the day's places
      are, from instantly-recognizable to only-a-regular-would-know. Proposed
      ladder (creative names, tune later):
      **Postcard** (marquee landmarks everyone knows — Don CeSar, Tropicana
      Field, Sunken Gardens) → **Local** (well-known spots + notable
      restaurants/bars) → **Insider** (neighborhood favorites) → **Deep Cut /
      Legend** (obscure small restaurants, dive bars, the long tail). Implement
      by scoring each location's "obscurity" (e.g. presence of a
      `wikipedia`/`wikidata` tag, `category`, and a future popularity signal —
      see _Precise popularity filter_ above) into a tier, then filter the daily
      pool by the chosen tier. Selection stays deterministic per day; tier just
      narrows the candidate set (and could feed the share string so friends
      compare tiers). Bigger datasets per city make the hard tiers viable.
- [ ] Scoring/difficulty tuning pass after real playtests (constants in
      `scoring.ts`).
- [ ] About/attribution panel (OSM ODbL + imagery credit) visible in the UI.
- [ ] **Prod-harden the bug worker's origin allowlist** — drop the `localhost`
      entries from `ALLOWED_ORIGIN` in `worker/wrangler.toml` once dev no longer
      needs them, so only the live Pages origin can use the public endpoint.
      (Deferred 2026-06-07; low priority — the per-IP rate limit + Turnstile
      already gate abuse.)
- [ ] **Share results: show numbers, not just colors** — the Wordle-style share
      is currently an emoji/color grid. Consider including the actual per-round
      scores (and the day's total, e.g. `420/500`) alongside or instead of the
      color squares, for people who want the real number. Keep it compact and
      spoiler-free (no place names). `buildShareString` in
      `src/components/Results.tsx`.
- [x] **Share results: link to the site** — the share text now ends with the
      game URL (`shareSiteUrl()` = origin + Vite `base`, so it's correct on Pages
      and a future custom domain). See `buildShareString` in
      `src/components/Results.tsx`.
- [x] **Optional backend for shared online leaderboards** — shipped (#92): the
      anonymous daily leaderboard (Cloudflare D1 worker `kyc-leaderboard`,
      `src/components/Leaderboard.tsx`, `src/lib/leaderboard.ts`), with a 90-day
      retention cron (#93). A **server-side per-player streak** (#95, migration
      `0002_create_streaks.sql`, `streaks` table) was added alongside it, keyed by
      anonymous client id and built to be accounts-ready. See PLAN §11 and
      `worker/README.md`. _Still open:_ named/account-based leaderboards.

## Done

- [x] **State College enriched + uncapped + parks fix** — removed the size cap
      (`target: null` → `composeLocations` keeps everything in-bounds), re-fetched
      (80 → 282), ran the fame pass, enriched to 234 rows (the 20/45/35
      percentile split at the time gave 47 easy / 105 medium / 82 hard; PR #59's
      play-cap re-run later set the in-play split to 200 rows at 80/80/40). A
      Google Places freshness sweep (Jun 2026) then removed 4 closed and renamed 4
      to current successors → 230 rows; a later whole-fleet freshness sweep removed
      1 more (Dulce Luca) → **229** rows (200 in play). Also
      fixed park under-fetching in `fetch-pois` (named green spaces no longer need a
      wiki tag) → **2 → 46 parks**. Tooling: `apply-difficulty.mjs`,
      `add-or-update-city` skill, `build-city.test.mjs`, `fetch-pois.test.mjs`.
- [x] **Difficulty system (St. Pete)** — per-location easy/medium/hard from a
      fame+status web-research pass, calibrated to a human local's blind ratings;
      daily plan switched to 2 easy → 2 medium → 1 hard; St. Pete cleaned 516→382
      (401 after the +19 parks/lakes pass, PR #49; **389** after the play-cap
      re-run, PR #59; **396** after the +7 player-requested/nearby-sweep adds,
      PR #74; **395** after removing the closed DeSanto Bar, issue #81; **398**
      after +3 John's Pass adds, issue #85; **397** after removing the closed
      McAuley's Pub; **396** after a Google Places freshness sweep — re-pin 7,
      rename 4 to successors, −5 closed, +4 new; **374** after removing 22
      national chains; **373** after a whole-fleet freshness sweep — −4 closed,
      +3 successors, `lastVerified` stamps; **370** after the four-city
      full-vetting pass removed 3 long-closed resort venues). PR #40. (Rollout to
      other cities tracked under _In progress / next_.)
- [x] Project scaffold + plan/docs (PLAN, DATA-SOURCING, QUESTIONS-FOR-ALEX).
- [x] Deterministic daily selection (midnight-Eastern, DST-aware) + 0–100 linear
      scoring, with unit tests.
- [x] CI (typecheck/lint/format/build/test/secret-scan).
- [x] Repo public + branch protection enforced (PR-only, required checks,
      delete-on-merge) — `scripts/protect-main.sh`.
- [x] Playable game (M3+M4+M6): Leaflet satellite map, pin-drop guessing,
      scoring + reveal, 5-round flow, results + Wordle share, localStorage
      resume + streaks.
- [x] Data pipeline (M2): Overpass scripts (fetch-pois / fetch-food /
      build-city) → per-city `public/locations.<id>.json` (St. Pete 373 +
      4 cities); the app loads the selected city's file; validated by a test.
- [x] Applied Alex's decisions: 0–100 linear scoring, midnight-ET rollover,
      clues hidden by default, whole-city start zoom.
