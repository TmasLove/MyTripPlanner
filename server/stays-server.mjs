/* Search-only server for a PUBLIC copy of the app (npm run stays-server).

   A hosted static build cannot run Chrome, so it asks this small service for
   live prices. It exposes the two stay searches and nothing else: no agent,
   no storage, no sign-in. Never publish index.mjs itself on the internet.

   Settings (environment):
     STAYS_PORT     5210
     STAYS_HOST     127.0.0.1 (a tunnel on the same machine reaches it there)
     STAYS_ORIGINS  comma-separated sites allowed to call it
     STAYS_DAILY    searches per day for everybody together (default 200) */

import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

const MIN = 60_000
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/* only known fields, in a fixed form: this is also the cache key */
export function cleanQuery(params, now = Date.now()) {
  const location = String(params.get('location') ?? '').replace(/\s+/g, ' ').trim()
  if (!location || location.length > 100) throw new Error('location is missing or too long.')
  const checkin = params.get('checkin') ?? ''
  const checkout = params.get('checkout') ?? ''
  const a = Date.parse(checkin)
  const b = Date.parse(checkout)
  if (!DATE_RE.test(checkin) || !DATE_RE.test(checkout) || Number.isNaN(a) || Number.isNaN(b)) throw new Error('checkin and checkout must be YYYY-MM-DD.')
  const nights = (b - a) / (1440 * MIN)
  if (nights < 1 || nights > 30) throw new Error('stays must be 1 to 30 nights.')
  if (a < now - 2 * 1440 * MIN || a > now + 550 * 1440 * MIN) throw new Error('checkin is out of range.')
  const int = (k, d, max) => String(Math.max(1, Math.min(max, Math.trunc(Number(params.get(k))) || d)))
  const q = {
    location, checkin, checkout,
    adults: int('adults', 2, 16),
    rooms: int('rooms', 1, 5),
    bedrooms: int('bedrooms', 1, 10),
    max_results: int('max_results', 10, 10),
    currency: params.get('currency') === 'EUR' ? 'EUR' : 'USD',
  }
  const lat = Number.parseFloat(params.get('lat'))
  const lng = Number.parseFloat(params.get('lng'))
  if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) Object.assign(q, { lat: lat.toFixed(2), lng: lng.toFixed(2) })
  return q
}

/* a search that failed must not be remembered */
const worthKeeping = (d) => !d.hint && !(d.sources ?? []).some((s) => s.status === 'error' || s.status === 'refused')

export function createStaysHandler({ searches, origins, daily = 200, perClient = 20, maxActive = 4, cacheMs = 30 * MIN, now = Date.now }) {
  const cache = new Map() // key → { at, data }
  const running = new Map() // key → promise
  const clients = new Map() // ip → [timestamps]
  let day = ''
  let used = 0

  return async function handle(req, res) {
    const url = new URL(req.url, 'http://stays')
    const origin = req.headers.origin
    const allowed = origins.includes(origin)
    const send = (status, body) => {
      res.writeHead(status, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        vary: 'Origin',
        ...(allowed ? { 'access-control-allow-origin': origin } : {}),
      })
      res.end(JSON.stringify(body))
    }
    if (req.method !== 'GET') return send(405, { error: 'GET only.' })
    if (url.pathname === '/health') return send(200, { ok: true })
    const search = Object.hasOwn(searches, url.pathname) ? searches[url.pathname] : null
    if (!search) return send(404, { error: 'Not found.' })
    if (!allowed) return send(403, { error: 'This site may not use the search.' })

    let q
    try { q = cleanQuery(url.searchParams, now()) } catch (e) { return send(400, { error: e.message }) }
    const key = url.pathname + JSON.stringify(q).toLowerCase()
    const t = now()
    const hit = cache.get(key)
    if (hit && t - hit.at < cacheMs) return send(200, hit.data)

    let job = running.get(key)
    if (!job) {
      /* the last hop is the one the tunnel added; earlier ones can be faked */
      const ip = String(req.headers['x-forwarded-for'] ?? '').split(',').pop().trim() || req.socket?.remoteAddress || '?'
      const recent = (clients.get(ip) ?? []).filter((x) => t - x < 10 * MIN)
      const today = new Date(t).toISOString().slice(0, 10)
      if (today !== day) { day = today; used = 0; clients.clear() }
      if (recent.length >= perClient || used >= daily) return send(429, { error: 'Too many searches. Try again later.' })
      if (running.size >= maxActive) return send(503, { error: 'Busy. Try again in a moment.' })
      used++
      clients.set(ip, [...recent, t])
      job = Promise.resolve().then(() => search(q)).then((data) => {
        if (worthKeeping(data)) {
          cache.set(key, { at: now(), data })
          if (cache.size > 200) cache.delete(cache.keys().next().value)
        }
        return data
      }).finally(() => running.delete(key))
      running.set(key, job)
    }
    try {
      send(200, await job)
    } catch (e) {
      console.error('[stays]', e?.message ?? e)
      send(502, { error: 'The search failed.' })
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [{ searchHotels }, { searchRentals }] = await Promise.all([import('./booking.mjs'), import('./rentals.mjs')])
  const port = Number(process.env.STAYS_PORT || 5210)
  const host = process.env.STAYS_HOST || '127.0.0.1'
  const origins = (process.env.STAYS_ORIGINS || 'https://tommyroldan.com,https://www.tommyroldan.com').split(',').map((s) => s.trim()).filter(Boolean)
  const handle = createStaysHandler({
    searches: { '/api/stays/booking': searchHotels, '/api/stays/rentals': searchRentals },
    origins,
    daily: Number(process.env.STAYS_DAILY || 200),
  })
  createServer(handle).listen(port, host, () => console.log(`[stays] search-only server on ${host}:${port}, for ${origins.join(', ')}`))
}
