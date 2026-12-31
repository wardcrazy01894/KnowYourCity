/**
 * Cloudflare Worker: daily leaderboard + optional accounts for KnowYourCity.
 *
 * Stores one keep-max score per (city, date, player, lineup) in D1 and answers
 * "you placed Xth of Y today". A player is an anonymous device UUID or, when
 * signed in, an account (username + password + display name — no email, no
 * other PII; accounts ported from CampusPinShowdown).
 *
 * Pure helpers + constants live in leaderboard-lib.mjs and accounts-lib.mjs —
 * NOT here — because the Workers runtime rejects non-function named exports on
 * the *entry* module. This file therefore exports only `default`.
 *
 * Routes (the LAST path segment decides, so a route prefix is fine):
 *   GET  ?city=&date=              → { total, scores[], names[], streaks[] }
 *   POST (any other path) { city, date, score, clientId, lineup, rounds?,
 *                           token? }          → { rank, total, streak? }
 *   POST /register { username, pass, name?, clientId? } → { token, username, name }
 *   POST /login    { username, pass, clientId? }        → { token, username, name }
 *   POST /logout   { token }                            → {}
 *   POST /me       { token, streaks? } → { username, name, streaks[], days[] }
 *   POST /board    { city, date, clientId?, token? }
 *                  → the GET's board + you: { index, rank, score } | null
 *   POST /history  { token, days?: [city, date, score][] }
 *                  → { username, name, days[{ city, date, score }] }
 *   POST /name     { token, name }                      → { username, name }
 *   POST /password { token, pass, newPass }             → { username, name }
 * A token never travels in a URL.
 *
 * SECURITY: like the bug-report worker, this is a public, unauthenticated
 * endpoint and shares its hardening helpers (cors / Origin allowlist). The abuse
 * surface here is *leaderboard inflation* — stuffing junk rows to distort the "of
 * Y" denominator. Mitigations:
 *   - fail CLOSED unless a rate limiter OR Turnstile is configured;
 *   - per-IP rate limit (native binding, KV fallback) caps a single source's
 *     write rate;
 *   - the server RE-derives the city-local date and rejects anything outside a
 *     ±1-day window, and rejects unknown city slugs — so you can't seed
 *     arbitrary past/future days or junk cities;
 *   - score must be an integer in [0, MAX_TOTAL].
 * Turnstile is plumbed through (verified when TURNSTILE_SECRET is set) but is
 * OPTIONAL in v1: the client submits automatically at end-of-day with no widget,
 * so requiring a token would need an invisible-widget execute. Consistent with
 * the project's documented anti-cheat NON-GOAL (docs/PLAN.md §6), v1 relies on
 * the rate limit and accepts that a determined actor could still inflate Y; the
 * Turnstile path is the documented next step if abuse appears.
 *
 * Bindings / vars (worker/wrangler.leaderboard.toml):
 *   DB               (D1 database) the scores table
 *   ALLOWED_ORIGIN   comma-separated origin allowlist (shared semantics with the
 *                    bug worker); "*" disables the check (dev only)
 *   RATE_LIMITER     (native rate-limit binding) preferred per-IP limiter
 *   LOGIN_LIMITER    (native rate-limit binding) the tight limiter on
 *                    /register (per IP), /login and /password (per IP +
 *                    username); those routes fail closed without it
 *   RL               (optional KV namespace) per-IP limiter fallback
 *   TURNSTILE_SECRET (optional secret) when set, a valid token is required
 */

import { cors, originAllowed } from './bug-report.mjs'
import {
  validateSubmission,
  upsertAndRank,
  validateView,
  boardSnapshot,
  boardView,
  viewerStanding,
  dayStanding,
  dropSnapshotIfListed,
  isValidClientId,
  cutoffDateKey,
  pruneOldScores,
  pruneIfDue,
  updateStreak,
} from './leaderboard-lib.mjs'
import {
  accountKey,
  accountForToken,
  isValidPass,
  validateName,
  validateUsername,
  validateStreakClaims,
  createAccount,
  verifyLogin,
  openSession,
  closeSession,
  renameAccount,
  changeAccountPassword,
  foldIntoAccount,
  absorbStreak,
  readProgress,
  readHistory,
  saveHistoryDays,
  validateHistoryDays,
} from './accounts-lib.mjs'

const MAX_BODY_BYTES = 4_000
// KV-fallback rate limit, kept in step with the native [[ratelimits]] binding.
const RL_MAX = 30
const RL_WINDOW_SECONDS = 60

function json(obj, status, headers) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  })
}

const ACCOUNT_ROUTES = new Set([
  'register',
  'login',
  'logout',
  'me',
  'history',
  'name',
  'password',
])

/**
 * The account routes. Returns `[body, status]`. Throws on a D1 error (the
 * caller answers 503).
 */
async function accountRoute(route, body, env, ip, now) {
  const db = env.DB
  const signedIn = (account, token) => ({
    ok: true,
    ...(token ? { token } : {}),
    username: account.username,
    name: account.name,
  })

  if (route === 'register' || route === 'login') {
    const u = validateUsername(body.username)
    const passOk = isValidPass(body.pass)
    if (route === 'login' && (!u.ok || !passOk))
      return [{ error: 'wrong username or password' }, 401]
    if (!u.ok) return [{ error: u.error }, u.status]
    if (!passOk) return [{ error: 'invalid password' }, 400]
    let name = ''
    if (route === 'register' && body.name != null && body.name !== '') {
      const n = validateName(body.name)
      if (!n.ok) return [{ error: n.error }, n.status]
      name = n.value
    }
    // Password guessing is the one attack here with a real payoff, and every
    // registration is a row someone has to look at: both sit behind a much
    // tighter limiter than the rest, and fail closed without it.
    if (!env.LOGIN_LIMITER) return [{ error: 'accounts disabled' }, 503]
    const gate = await env.LOGIN_LIMITER.limit({
      key: route === 'login' ? `${ip}|${u.value}` : `${ip}|register`,
    })
    if (!gate.success)
      return [{ error: 'too many attempts, try again in a minute' }, 429]

    const r =
      route === 'register'
        ? await createAccount(
            db,
            { username: u.value, name, pass: body.pass },
            now.getTime(),
          )
        : await verifyLogin(db, u.value, body.pass)
    if (!r.ok) return [{ error: r.error }, r.status]
    // What this device did before signing in — in every city — becomes the
    // account's. Best
    // effort: a failure here must not leave a freshly created account
    // without a session (a retry would then say "username taken"), and the
    // fold is idempotent — the next sign-in from this device redoes it.
    try {
      await foldIntoAccount(
        db,
        r.value.id,
        { clientId: body.clientId },
        now.getTime(),
      )
    } catch (e) {
      console.warn('leaderboard account fold failed', {
        route,
        error: String(e),
      })
    }
    const token = await openSession(db, r.value.id, now.getTime())
    return [signedIn(r.value, token), 200]
  }

  if (route === 'logout') {
    await closeSession(db, body.token)
    return [{ ok: true }, 200]
  }

  const account = await accountForToken(db, body.token)
  // 401 = "this device is no longer signed in" (signed out, or its session
  // pushed out by the account's ten newest); the client drops the token and
  // carries on anonymously. Sessions do not otherwise expire: with no
  // password reset, an expiry would lock out anyone who forgot theirs.
  if (!account) return [{ error: 'signed out' }, 401]

  if (route === 'name') {
    const n = validateName(body.name)
    if (!n.ok) return [{ error: n.error }, n.status]
    await renameAccount(db, account.id, n.value)
    return [signedIn({ ...account, name: n.value }), 200]
  }

  if (route === 'password') {
    // Change the password from a signed-in device. The CURRENT password is
    // still required (a borrowed, unlocked phone must not be enough to take
    // the account), behind the same tight limiter as login.
    if (!isValidPass(body.newPass)) return [{ error: 'invalid password' }, 400]
    if (!env.LOGIN_LIMITER) return [{ error: 'accounts disabled' }, 503]
    const gate = await env.LOGIN_LIMITER.limit({
      key: `${ip}|${account.username}`,
    })
    if (!gate.success)
      return [{ error: 'too many attempts, try again in a minute' }, 429]
    const current = isValidPass(body.pass)
      ? await verifyLogin(db, account.username, body.pass)
      : { ok: false }
    if (!current.ok) return [{ error: 'wrong password' }, 401]
    // Whoever else was signed in with the old password is signed out.
    await changeAccountPassword(db, account.id, body.newPass, body.token)
    return [signedIn(account), 200]
  }

  if (route === 'history') {
    // The device may send its own saved days along (bounded, keep-max) so the
    // account's lifetime history includes what only this device remembers.
    await saveHistoryDays(db, account.id, validateHistoryDays(body.days, now))
    return [
      { ...signedIn(account), ...(await readHistory(db, account.id)) },
      200,
    ]
  }

  // route === 'me': fold the device's local streaks (one per city) in, then
  // say what the account has (src/lib/sync.ts applies it).
  const claims = validateStreakClaims(body.streaks, now)
  if (claims.length)
    await foldIntoAccount(db, account.id, { claims }, now.getTime())
  const progress = await readProgress(db, account.id, now)
  return [{ ...signedIn(account), ...progress }, 200]
}

async function verifyTurnstile(token, secret, ip) {
  if (!token) return false
  const form = new URLSearchParams({ secret, response: token })
  if (ip) form.set('remoteip', ip)
  try {
    const r = await fetch(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      { method: 'POST', body: form },
    )
    const data = await r.json()
    return Boolean(data.success)
  } catch (e) {
    // A siteverify NETWORK failure looks identical to a bot rejection (both
    // return false → 403). Log it distinctly so "every legit user is blocked"
    // is diagnosable from an unreachable-siteverify outage.
    console.warn('leaderboard turnstile siteverify network error', {
      error: String(e),
    })
    return false
  }
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin')
    const headers = cors(env, origin)
    // POST submits a score; GET views the board. (The shared cors() helper
    // defaults to "POST, OPTIONS" — add GET for this worker's read endpoint.)
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
    if (request.method === 'OPTIONS') return new Response(null, { headers })
    if (request.method !== 'POST' && request.method !== 'GET')
      return json({ error: 'method not allowed' }, 405, headers)

    // Fail CLOSED: refuse to operate without at least one anti-abuse control.
    if (!env.RATE_LIMITER && !env.RL && !env.TURNSTILE_SECRET)
      return json(
        { error: 'leaderboard disabled: configure a rate limit or Turnstile' },
        503,
        headers,
      )

    // Server-side Origin allowlist (CORS headers alone don't stop curl).
    if (origin && !originAllowed(env, origin))
      return json({ error: 'forbidden origin' }, 403, headers)

    if (!env.DB) return json({ error: 'leaderboard unavailable' }, 503, headers)

    const len = parseInt(request.headers.get('Content-Length') || '0', 10)
    if (len > MAX_BODY_BYTES)
      return json({ error: 'payload too large' }, 413, headers)

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown'

    // Per-IP rate limit (native binding preferred, KV counter fallback).
    if (env.RATE_LIMITER) {
      const { success } = await env.RATE_LIMITER.limit({ key: ip })
      if (!success)
        return json({ error: 'rate limited, try later' }, 429, headers)
    } else if (env.RL) {
      const key = `rl:${ip}`
      const n = parseInt((await env.RL.get(key)) || '0', 10)
      if (n >= RL_MAX)
        return json({ error: 'rate limited, try later' }, 429, headers)
      await env.RL.put(key, String(n + 1), { expirationTtl: RL_WINDOW_SECONDS })
    }

    // GET — view the day's leaderboard (read-only: scores, display names of
    // signed-in players and streaks — never ids, usernames or tokens).
    if (request.method === 'GET') {
      const q = new URL(request.url).searchParams
      const vv = validateView({ city: q.get('city'), date: q.get('date') })
      if (!vv.ok) return json({ error: vv.error }, vv.status, headers)
      try {
        // The list from the stored snapshot (one row), not an exact read of
        // the day; the field size from the day's live counts (one row).
        const snap = await boardSnapshot(
          env.DB,
          vv.value.city,
          vv.value.date,
          Date.now(),
        )
        const { counts } = await dayStanding(
          env.DB,
          vv.value.city,
          vv.value.date,
        )
        return json({ ok: true, ...boardView(snap, counts) }, 200, headers)
      } catch (e) {
        console.error('leaderboard read failed', {
          city: vv.value.city,
          date: vv.value.date,
          error: String(e),
        })
        return json({ error: 'leaderboard unavailable' }, 503, headers)
      }
    }

    let body
    try {
      const raw = await request.text()
      if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES)
        return json({ error: 'payload too large' }, 413, headers)
      body = JSON.parse(raw)
    } catch {
      return json({ error: 'invalid json' }, 400, headers)
    }

    // Bot check (only when Turnstile is configured for this worker).
    if (env.TURNSTILE_SECRET) {
      const ok = await verifyTurnstile(
        body?.turnstileToken,
        env.TURNSTILE_SECRET,
        ip,
      )
      if (!ok) return json({ error: 'verification failed' }, 403, headers)
    }

    const route = new URL(request.url).pathname
      .replace(/\/+$/, '')
      .split('/')
      .pop()
    // The day's board with the VIEWER's own row flagged. A POST so the token
    // and device id stay out of the URL. Identity is optional and best-effort:
    // the account if the token is live, else the device id, else nobody — a
    // read never fails over who is asking.
    if (route === 'board') {
      const vv = validateView({ city: body?.city, date: body?.date })
      if (!vv.ok) return json({ error: vv.error }, vv.status, headers)
      try {
        const account = body.token
          ? await accountForToken(env.DB, body.token)
          : null
        const viewerKey = account
          ? accountKey(account.id)
          : isValidClientId(body.clientId)
            ? body.clientId
            : null
        // The same snapshot as the GET for the list. The field size, and
        // the viewer's own score and rank, are live: the day's counts and
        // their best, two keyed rows — exact however old the list is.
        const snap = await boardSnapshot(
          env.DB,
          vv.value.city,
          vv.value.date,
          Date.now(),
        )
        const standing = await dayStanding(
          env.DB,
          vv.value.city,
          vv.value.date,
          viewerKey,
        )
        const you = viewerKey ? viewerStanding(snap, viewerKey, standing) : null
        return json(
          { ok: true, ...boardView(snap, standing.counts), you },
          200,
          headers,
        )
      } catch (e) {
        console.error('leaderboard read failed', {
          city: vv.value.city,
          date: vv.value.date,
          error: String(e),
        })
        return json({ error: 'leaderboard unavailable' }, 503, headers)
      }
    }

    if (ACCOUNT_ROUTES.has(route)) {
      if (!body || typeof body !== 'object')
        return json({ error: 'invalid json' }, 400, headers)
      try {
        const [out, status] = await accountRoute(
          route,
          body,
          env,
          ip,
          new Date(),
        )
        return json(out, status, headers)
      } catch (e) {
        console.error('leaderboard account request failed', {
          route,
          error: String(e),
        })
        return json({ error: 'accounts unavailable' }, 503, headers)
      }
    }

    const v = validateSubmission(body, new Date())
    if (!v.ok) return json({ error: v.error }, v.status, headers)

    try {
      const now = Date.now()
      // Signed in → the score is the ACCOUNT's (one row across its devices).
      // A token that no longer resolves is not an error: the day still counts
      // for the anonymous device, and the next sign-in folds it in.
      const account = body?.token
        ? await accountForToken(env.DB, body.token)
        : null
      if (account) v.value.clientId = accountKey(account.id)
      const standing = await upsertAndRank(env.DB, v.value, now)
      // Advance the per-player streak. Best-effort: a streak failure must not
      // fail the score submission, so it's caught independently.
      let streak
      try {
        streak = await updateStreak(env.DB, v.value, now)
        // The device's own local streak for this city rides along: where the
        // server missed days (a submit that never arrived), the longer real
        // one wins — so the server's count, which the board and the results
        // screen show, is never behind the player's. Its own try: a failure
        // here must not drop the streak just advanced.
        const [claim] = validateStreakClaims(
          body?.streak && typeof body.streak === 'object'
            ? [{ ...body.streak, city: v.value.city }]
            : null,
          new Date(now),
        )
        if (claim) {
          try {
            streak = await absorbStreak(
              env.DB,
              v.value.city,
              v.value.clientId,
              claim,
              now,
            )
          } catch (e) {
            console.warn('leaderboard streak claim failed', {
              city: v.value.city,
              error: String(e),
            })
          }
        }
      } catch (e) {
        // Best-effort, but a PERSISTENT streak failure (e.g. a missing
        // migration) would silently strip everyone's streak — make it visible.
        console.warn('leaderboard streak update failed', {
          city: v.value.city,
          error: String(e),
        })
        streak = undefined
      }
      // A score that belongs on the top list drops the board snapshot so the
      // player sees themselves at once. Best-effort. AFTER the streak is written:
      // a rebuild in between would cache this player's row with no streak.
      try {
        await dropSnapshotIfListed(
          env.DB,
          v.value.city,
          v.value.date,
          v.value.score,
        )
      } catch (e) {
        console.warn('leaderboard snapshot drop failed', {
          city: v.value.city,
          error: String(e),
        })
      }
      // Lazy retention prune (at most once per UTC day; see pruneIfDue). Runs
      // after the response is built and never affects it.
      ctx?.waitUntil?.(
        pruneIfDue(env.DB, new Date()).catch((e) =>
          console.error('leaderboard lazy prune failed', { error: String(e) }),
        ),
      )
      return json({ ok: true, ...standing, streak }, 200, headers)
    } catch (e) {
      // D1 outage / quota exhaustion — degrade gracefully; the client just
      // omits the leaderboard line. Never 500 on the player. Log it: this 503
      // was the missing signal when a failing submit had no server-side trace.
      console.error('leaderboard submit failed', {
        city: v.value.city,
        error: String(e),
      })
      return json({ error: 'leaderboard unavailable' }, 503, headers)
    }
  },

  /**
   * Cron Trigger handler, kept for the day a cron is wanted again — the
   * account's Workers Free plan allows 5 per account and they were all taken,
   * so [triggers] is NOT in the toml today. Retention is covered by the lazy
   * prune in `fetch` (pruneIfDue). Best effort either way.
   */
  async scheduled(_event, env, ctx) {
    if (!env.DB) return
    ctx.waitUntil(
      pruneOldScores(env.DB, cutoffDateKey(new Date())).catch((e) =>
        // A failure just retries next run, but a PERMANENT one (table grows
        // unbounded) must not be invisible.
        console.error('leaderboard prune failed', { error: String(e) }),
      ),
    )
  },
}
