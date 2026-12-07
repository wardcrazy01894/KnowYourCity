#!/usr/bin/env node
// Fame PRE-score: score the rows of a freshly built city that need no web
// research, from free measured signals, and emit the research work-list for
// the rest. Runs between `build-city` and the fame workflow (add-or-update-city
// skill, step 3). Uses only OpenStreetMap (Overpass) and Wikimedia — no keys,
// no Google.
//
//   node scripts/fame-prescore.mjs <cityId> <outDir>
//
// Writes <outDir>/prescored-<cityId>.json  (finished fame records) and
//        <outDir>/tuples-<cityId>.json     ([id,name,category] to research —
//                                           feed to gen-fame-workflow.mjs).
// After the workflow returns, concatenate its `results` with the prescored
// records and hand the lot to apply-difficulty.mjs.
//
// The decision rules are pure and tested in ./fame-prescore-lib.mjs.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { fetchOverpass } from './fetch-food.mjs'
import { haversineMeters } from './apply-difficulty-lib.mjs'
import { splitForResearch } from './fame-prescore-lib.mjs'

const [, , CITY, OUT_DIR] = process.argv
if (!CITY || !OUT_DIR)
  throw new Error('Usage: node scripts/fame-prescore.mjs <cityId> <outDir>')

const UA = 'KnowYourCity/0.1 (https://github.com/wardcrazy01894/KnowYourCity)'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const getJson = async (url) => {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } })
    if (res.ok) return res.json()
    if (res.status === 404) return null
    if (attempt >= 4) throw new Error(`${res.status} ${url}`)
    await sleep(1500 * attempt)
  }
}

const cities = JSON.parse(
  await readFile(new URL('../cities.json', import.meta.url), 'utf8'),
)
const city = cities.find((c) => c.id === CITY)
if (!city) throw new Error(`Unknown city "${CITY}"`)
const { locations } = JSON.parse(
  await readFile(
    new URL(`../public/locations.${CITY}.json`, import.meta.url),
    'utf8',
  ),
)

// 1. OSM elements carrying a wiki tag, matched to our rows by exact name and
//    then nearest (a name can repeat across the city).
const [[s, w], [n, e]] = city.bounds
const bbox = `(${s},${w},${n},${e})`
const osm = await fetchOverpass(
  `[out:json][timeout:120];(nwr["name"]["wikidata"]${bbox};nwr["name"]["wikipedia"]${bbox};);out tags center;`,
)
const byName = new Map()
for (const el of osm.elements ?? []) {
  const at = el.center ?? el
  if (!Number.isFinite(at.lat)) continue
  const list = byName.get(el.tags.name) ?? []
  list.push({ lat: at.lat, lng: at.lon, tags: el.tags })
  byName.set(el.tags.name, list)
}
const tagged = new Map() // location id -> { qid?, article? }
for (const loc of locations) {
  const near = (byName.get(loc.name) ?? [])
    .map((c) => ({ c, d: haversineMeters(loc, c) }))
    .sort((a, b) => a.d - b.d)[0]
  if (!near || near.d > 500) continue
  const wp = near.c.tags.wikipedia
  tagged.set(loc.id, {
    qid: near.c.tags.wikidata,
    article: wp?.startsWith('en:') ? wp.slice(3) : undefined,
  })
}

// 2. Wikidata id -> English Wikipedia title, for rows tagged only with a QID.
const qids = [
  ...new Set(
    [...tagged.values()].filter((t) => !t.article && t.qid).map((t) => t.qid),
  ),
]
const titleByQid = new Map()
for (let i = 0; i < qids.length; i += 50) {
  const data = await getJson(
    `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=sitelinks&sitefilter=enwiki&ids=${qids.slice(i, i + 50).join('|')}`,
  )
  for (const [qid, ent] of Object.entries(data?.entities ?? {}))
    if (ent.sitelinks?.enwiki) titleByQid.set(qid, ent.sitelinks.enwiki.title)
  await sleep(200)
}

// 3. Average monthly views over the last 12 complete months.
const ym = (d) =>
  `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}0100`
const now = new Date()
const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
const start = new Date(Date.UTC(end.getUTCFullYear() - 1, end.getUTCMonth(), 1))
const viewsByTitle = new Map()
const wikiById = {}
for (const [id, t] of tagged) {
  const article = t.article ?? titleByQid.get(t.qid)
  if (!article) continue
  if (!viewsByTitle.has(article)) {
    const data = await getJson(
      `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/${encodeURIComponent(article.replace(/ /g, '_'))}/monthly/${ym(start)}/${ym(end)}`,
    )
    const items = data?.items ?? []
    viewsByTitle.set(
      article,
      items.length
        ? items.reduce((sum, it) => sum + it.views, 0) / items.length
        : 0,
    )
    await sleep(60)
  }
  wikiById[id] = { article, views: viewsByTitle.get(article) }
}

const { prescored, tuples } = splitForResearch(locations, wikiById)
await mkdir(OUT_DIR, { recursive: true })
await writeFile(
  `${OUT_DIR}/prescored-${CITY}.json`,
  JSON.stringify(prescored, null, 2) + '\n',
)
await writeFile(`${OUT_DIR}/tuples-${CITY}.json`, JSON.stringify(tuples))
console.log(
  `${CITY}: ${locations.length} rows — ${Object.keys(wikiById).length} with a Wikipedia article; ` +
    `${prescored.length} pre-scored, ${tuples.length} to research`,
)
