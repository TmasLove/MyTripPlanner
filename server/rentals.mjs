/* Live vacation-rental search on the local server, next to booking.mjs.

   Only sites whose robots.txt allows their search pages and that load in an
   ordinary headless Chrome are here:
   - Vacasa: real TOTAL prices for the exact dates.
   - Holidu: a comparison site that lists Vrbo homes. It only gives a typical
     "from" price per night, so those results carry price_is_typical: true
     and no total: the traveller has to check the dates on the listing.
   Airbnb, Vrbo, Expedia/Hotels.com and Google Hotels disallow automated
   searches; the app gives prefilled links to them instead. Nothing here
   disguises the browser: a site that refuses is reported as unavailable. */

import puppeteer from 'puppeteer-core'
import { findChrome } from './chrome.mjs'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MAX_KM = 60

const STATES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
  DE: 'Delaware', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan',
  MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire',
  NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio',
  OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota',
  TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia',
  WI: 'Wisconsin', WY: 'Wyoming',
}

/* "Beech Mountain, NC" → { town, state }; state is null outside the US */
export function parsePlace(location) {
  const parts = String(location).split(',').map((s) => s.trim()).filter(Boolean)
  const town = parts[0] ?? ''
  for (const p of parts.slice(1)) {
    const code = p.replace(/\s+\d{5}(-\d{4})?$/, '')
    const state = STATES[code.toUpperCase()] ?? Object.values(STATES).find((s) => s.toLowerCase() === code.toLowerCase())
    if (state) return { town, state, rest: parts.slice(1) }
  }
  return { town, state: null, rest: parts.slice(1) }
}

const slug = (s) => encodeURIComponent(s.trim().replace(/[\s/]+/g, '-'))

function kmBetween(a, b) {
  const rad = Math.PI / 180
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(h))
}

/* reads the balanced {...} that starts at `from` in a script's text */
export function sliceObject(text, from) {
  let depth = 0
  for (let i = from; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++
    } else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return text.slice(from, i + 1)
  }
  return null
}

const SITES = {
  vacasa: {
    label: 'Vacasa',
    url: (q) => q.state && `https://www.vacasa.com/search?place=/usa/${slug(q.state)}/${slug(q.town)}/&arrival=${q.checkin}&departure=${q.checkout}&adults=${q.adults}`,
    async read(page, q) {
      await page.waitForFunction(
        () => document.querySelector('.unit-listing a[href*="/unit/"]') || /no homes match|page not found/i.test(document.body.innerText),
        { timeout: 15_000 },
      )
      const cards = await page.evaluate(() => [...document.querySelectorAll('.unit-listing')].map((c) => ({
        text: c.innerText,
        name: c.querySelector('img[alt]')?.alt ?? '',
        href: c.querySelector('a[href*="/unit/"]')?.href ?? null,
      })))
      const html = await page.content()
      /* each unit's data has its photos (…/<unit id>/…) shortly before its position */
      const coords = {}
      for (const m of html.matchAll(/"max_occupancy_pets": ?[^,]*, ?"lat": ?(-?[\d.]+), ?"lng": ?(-?[\d.]+)/g)) {
        const photo = html.lastIndexOf('/unit-images/', m.index)
        const id = photo < 0 ? null : html.slice(photo, photo + 120).match(/^\/unit-images\/[^/]+\/(\d+)\//)?.[1]
        if (id) coords[id] = { lat: Number(m[1]), lng: Number(m[2]) }
      }
      return cards.map((c) => {
        const total = c.text.match(/\$([\d,]+)\s+for\s+(\d+)\s+night/i)
        if (!c.href || !total || Number(total[2]) !== q.nights) return null
        const amount = Number(total[1].replace(/,/g, ''))
        const review = c.text.match(/(\d\.\d+)\s*\((\d[\d,]*)\)/)
        return {
          name: c.name,
          source: 'Vacasa',
          total_price: amount,
          price_per_night: Math.round(amount / q.nights),
          price_is_typical: false,
          currency: 'USD',
          /* Vacasa scores out of 5, the app out of 10 */
          review_score: review ? Math.round(Number(review[1]) * 20) / 10 : null,
          review_count: review ? Number(review[2].replace(/,/g, '')) : null,
          bedrooms: Number(c.text.match(/(\d+)\s+Bedroom/i)?.[1] ?? 0) || null,
          sleeps: Number(c.text.match(/Sleeps\s+(\d+)/i)?.[1] ?? 0) || null,
          ...coords[c.href.match(/\/unit\/(\d+)/)?.[1]],
          url: c.href,
        }
      }).filter(Boolean)
    },
  },
  holidu: {
    label: 'Vrbo (Holidu)',
    url: (q) => `https://www.holidu.com/s/${[q.town, ...(q.state ? [q.state, 'United States'] : q.rest)].map(slug).join('--')}?checkin=${q.checkin}&checkout=${q.checkout}&adults=${q.adults}&bedrooms=${q.bedrooms}&currency=${q.currency}`,
    async read(page, q) {
      await page.waitForFunction(() => [...document.scripts].some((s) => s.textContent.includes('"offersV2"')), { timeout: 15_000 })
      const text = await page.evaluate(() => [...document.scripts].find((s) => s.textContent.includes('"offersV2"')).textContent)
      const at = text.indexOf('"offers":{', text.indexOf('"offersV2"'))
      const raw = at < 0 ? null : sliceObject(text, at + '"offers":'.length)
      if (!raw) throw new Error('layout changed')
      return Object.values(JSON.parse(raw)).map((o) => ({
        name: o.details?.name,
        source: o.provider?.shortName ?? 'Holidu',
        total_price: o.price?.isExact ? o.price.total : null,
        price_per_night: o.price?.daily ?? null,
        price_is_typical: !o.price?.isExact,
        currency: o.price?.currency ?? 'USD',
        review_score: o.rating?.count > 0 ? o.rating.value / 10 : null,
        review_count: o.rating?.count ?? null,
        bedrooms: o.details?.bedroomsCount ?? null,
        sleeps: o.details?.guestsCount ?? null,
        lat: o.location?.lat,
        lng: o.location?.lng,
        /* the listing page opens with the dates and guests filled in */
        url: `https://www.holidu.com/d/${encodeURIComponent(o.id)}?${new URLSearchParams({ checkin: q.checkin, checkout: q.checkout, adults: String(q.adults), currency: q.currency })}`,
        /* Booking.com has its own exact-price search in this app */
      })).filter((p) => p.name && p.price_per_night != null && !/booking\.com/i.test(p.source))
    },
  },
}

async function runSite(browser, id, q) {
  const site = SITES[id]
  const url = site.url(q)
  const base = { id, label: site.label, search_url: url || null }
  if (!url) return { ...base, status: 'unsupported', properties: [] }
  let page = null
  try {
    page = await browser.newPage()
    await page.setViewport({ width: 1300, height: 1600 })
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25_000 })
    if (res && !res.ok()) return { ...base, status: 'refused', properties: [] }
    const found = (await site.read(page, q)).filter((p) =>
      (p.bedrooms == null || p.bedrooms >= q.bedrooms)
      && (p.sleeps == null || p.sleeps >= q.adults)
      && (q.lat == null || p.lat == null || kmBetween(q, p) <= MAX_KM))
    return { ...base, status: 'ok', properties: found }
  } catch (e) {
    return { ...base, status: 'error', error: String(e?.message ?? e).slice(0, 120), properties: [] }
  } finally {
    try { await page?.close() } catch { /* browser may be gone */ }
  }
}

export async function searchRentals(args) {
  const { town, state, rest } = parsePlace(args.location ?? '')
  const checkin = String(args.checkin ?? '')
  const checkout = String(args.checkout ?? '')
  if (!town) throw new Error('location is required.')
  if (!DATE_RE.test(checkin) || !DATE_RE.test(checkout)) throw new Error('checkin and checkout must be YYYY-MM-DD.')
  const nights = Math.round((new Date(checkout) - new Date(checkin)) / 86_400_000)
  if (!(nights >= 1)) throw new Error('checkout must be after checkin.')
  const lat = Number.parseFloat(args.lat)
  const lng = Number.parseFloat(args.lng)
  const located = Number.isFinite(lat) && Number.isFinite(lng)
  const q = {
    town, state, rest, checkin, checkout, nights,
    adults: Math.max(1, Math.min(16, Number(args.adults) || 2)),
    bedrooms: Math.max(1, Math.min(10, Number(args.bedrooms) || 1)),
    currency: args.currency === 'EUR' ? 'EUR' : 'USD',
    lat: located ? lat : null,
    lng: located ? lng : null,
  }

  const executablePath = findChrome()
  if (!executablePath) throw new Error('CHROME_NOT_FOUND')
  const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-first-run', '--lang=en-US'] })
  try {
    const results = await Promise.all(Object.keys(SITES).map((id) => runSite(browser, id, q)))
    return {
      location: args.location, checkin, checkout, nights,
      sources: results.map(({ properties, ...s }) => ({ ...s, count: properties.length })),
      properties: results.flatMap((r) => r.properties.slice(0, 12)).map((p) => ({ ...p, available: true })),
    }
  } finally {
    try { await browser.close() } catch { /* already gone */ }
  }
}
