/* Where you sleep, night by night, and free ways to find a bed there:
   - live Booking.com prices + review scores through the local server's
     headless-Chrome search (server/booking.mjs, no key, no cost)
   - live vacation rentals the same way (server/rentals.mjs): Vacasa with
     exact prices, Vrbo homes through Holidu with typical prices
   - real lodging names from OpenStreetMap (corridor.js)
   - search links into Airbnb, Vrbo, Booking.com and Google, prefilled with
     the dates, the party and the budget, for everything else.
   Stay sites have no free API: nothing here scrapes Airbnb or Vrbo itself. */

import { haversineKm } from './geo'
import { NO_SERVER } from './hosted'
import { vacasaUrl, holiduUrl } from './staySites'
import { dayDate, isoDate, fmtMoney, fmtKm } from './utils'

/* a hosted build has no local server: VITE_STAYS_API points it at a
   server/stays-server.mjs somewhere, and without one the live search hides */
const STAYS_API = (import.meta.env.VITE_STAYS_API ?? '').replace(/\/+$/, '')
export const LIVE_STAYS = !NO_SERVER || STAYS_API !== ''

const norm = (s) => (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/**
 * Consecutive nights in the same place become one stay.
 * [{ key, name, dayIds, dayIndexes, nights, checkin, checkout, lat, lng, hotel }]
 */
export function stayGroups(trip) {
  const nights = []
  trip.days.forEach((day, i) => {
    const hotels = day.items.filter((it) => it.type === 'hotel')
    const hotel = hotels[hotels.length - 1] ?? null
    if (!hotel && !day.night) return
    const located = day.items.filter((it) => it.lat != null)
    const anchor = hotel?.lat != null ? hotel : located[located.length - 1] ?? null
    nights.push({
      dayId: day.id, index: i,
      name: day.night || hotel?.title || '',
      lat: anchor?.lat ?? null, lng: anchor?.lng ?? null,
      hotel,
    })
  })

  const groups = []
  for (const n of nights) {
    const g = groups[groups.length - 1]
    const sameName = g && norm(g.name) && norm(g.name) === norm(n.name)
    const near = g && g.lat != null && n.lat != null && haversineKm([g.lat, g.lng], [n.lat, n.lng]) < 12
    if (g && g.dayIndexes[g.dayIndexes.length - 1] === n.index - 1 && (sameName || near)) {
      g.dayIds.push(n.dayId)
      g.dayIndexes.push(n.index)
      g.nights++
      if (!g.hotel && n.hotel) g.hotel = n.hotel
      continue
    }
    groups.push({ key: n.dayId, name: n.name, dayIds: [n.dayId], dayIndexes: [n.index], nights: 1, lat: n.lat, lng: n.lng, hotel: n.hotel })
  }
  for (const g of groups) {
    const ci = dayDate(trip.startDate, g.dayIndexes[0])
    const co = dayDate(trip.startDate, g.dayIndexes[0] + g.nights)
    g.checkin = isoDate(ci)
    g.checkout = isoDate(co)
  }
  return groups
}

/* "Beech Mountain, NC" → a search phrase the stay sites understand */
const placeOf = (g) => g.name.replace(/\s*\(.*?\)\s*/g, ' ').trim()

/* a ~13 km box around the night stop, for map-bounded searches */
function box(g, km = 13) {
  const dLat = km / 111.32
  const dLng = km / (111.32 * Math.cos((g.lat * Math.PI) / 180))
  return { ne_lat: g.lat + dLat, ne_lng: g.lng + dLng, sw_lat: g.lat - dLat, sw_lng: g.lng - dLng }
}

export function stayLinks(g, party, currency = 'USD') {
  const place = placeOf(g)
  const dated = !!(g.checkin && g.checkout)
  const links = []

  /* Airbnb: map-bounded search, whole homes with enough bedrooms */
  const air = new URLSearchParams({
    ...(dated ? { checkin: g.checkin, checkout: g.checkout } : {}),
    adults: String(party.guests),
    min_bedrooms: String(party.bedrooms),
    ...(party.maxNight ? { price_max: String(party.maxNight) } : {}),
    ...(g.lat != null ? { ...Object.fromEntries(Object.entries(box(g)).map(([k, v]) => [k, v.toFixed(4)])), search_by_map: 'true' } : {}),
  })
  air.append('room_types[]', 'Entire home/apt')
  links.push({ id: 'airbnb', label: 'Airbnb', url: `https://www.airbnb.com/s/${encodeURIComponent(place)}/homes?${air}` })

  /* Vrbo: destination + dates + party (its filters live in the page) */
  links.push({
    id: 'vrbo', label: 'Vrbo',
    url: 'https://www.vrbo.com/search?' + new URLSearchParams({
      destination: place,
      ...(dated ? { startDate: g.checkin, endDate: g.checkout } : {}),
      adults: String(party.guests),
    }),
  })

  /* Booking.com: whole places with the bedrooms, under the nightly budget */
  const nflt = [`entire_place_bedroom_count=${party.bedrooms}`]
  if (party.maxNight) nflt.push(`price=${currency}-min-${party.maxNight}-1`)
  links.push({
    id: 'booking', label: 'Booking.com',
    url: 'https://www.booking.com/searchresults.html?' + new URLSearchParams({
      ss: place,
      ...(dated ? { checkin: g.checkin, checkout: g.checkout } : {}),
      group_adults: String(party.guests),
      no_rooms: '1',
      group_children: '0',
      selected_currency: currency,
      order: 'review_score_and_price',
      nflt: nflt.join(';'),
    }),
  })

  /* rentals on two more sites that take the whole trip in the address */
  const query = { location: place, checkin: dated ? g.checkin : null, checkout: dated ? g.checkout : null, adults: party.guests, bedrooms: party.bedrooms, currency }
  for (const [id, label, url] of [['vacasa', 'Vacasa', vacasaUrl(query)], ['holidu', 'Holidu', holiduUrl(query)]]) {
    if (url) links.push({ id, label, url })
  }

  /* Google: hotels and rentals with the dates in plain words (Google's own
     date encoding is private, so the phrase carries them) */
  const when = dated ? ` ${fmtShort(g.checkin)} to ${fmtShort(g.checkout)}` : ''
  links.push({
    id: 'google', label: 'Google Hotels',
    url: `https://www.google.com/travel/search?${new URLSearchParams({ q: `places to stay in ${place}${when} for ${party.guests} adults`, hl: 'en', gl: 'us', curr: currency })}`,
  })
  return links
}

function fmtShort(iso) {
  const d = new Date(`${iso}T12:00:00`)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

/* ---------- embedded map (Stay22) ---------- */

/* a free affiliate map with Booking.com, Vrbo and Expedia prices for the
   exact dates, loaded in the visitor's own browser. It needs a (free)
   account id: https://hub.stay22.com. No id, no map. */
const STAY22_AID = import.meta.env.VITE_STAY22_AID ?? ''

export function stayMapUrl(g, party, currency = 'USD', lang = 'en') {
  if (!STAY22_AID || g.lat == null || !g.checkin || !g.checkout) return null
  return 'https://www.stay22.com/embed/gm?' + new URLSearchParams({
    aid: STAY22_AID,
    lat: String(g.lat), lng: String(g.lng),
    checkin: g.checkin, checkout: g.checkout,
    adults: String(party.guests), bedrooms: String(party.bedrooms),
    currency, ljs: lang.slice(0, 2), zoom: '13',
    ...(party.maxNight ? { max: String(party.maxNight), priceper: 'nightly' } : {}),
    /* Stay22 filters on 0-5, the app on 0-10 */
    ...(party.minScore ? { minguestrating: String(party.minScore / 2) } : {}),
  })
}

/* ---------- live Booking.com through the local server ---------- */

export async function searchBookingLive(g, party, currency = 'USD') {
  const qs = new URLSearchParams({
    location: placeOf(g),
    checkin: g.checkin,
    checkout: g.checkout,
    adults: String(party.guests),
    rooms: String(party.bedrooms),
    currency,
    max_results: '10',
  })
  const r = await fetch(`${STAYS_API}/api/stays/booking?${qs}`)
  if (!r.ok) throw new Error(r.status === 404 ? 'NO_SERVER' : `HTTP ${r.status}`)
  const data = await r.json()
  for (const p of data.properties ?? []) {
    p.source = 'Booking.com'
    p.distKm = distFrom(g, p)
  }
  return data
}

const distFrom = (g, p) => (p.lat != null && g.lat != null ? Math.round(haversineKm([g.lat, g.lng], [p.lat, p.lng]) * 10) / 10 : null)

/* ---------- live vacation rentals through the local server ---------- */

export async function searchRentalsLive(g, party, currency = 'USD') {
  const qs = new URLSearchParams({
    location: placeOf(g),
    ...(g.lat != null ? { lat: String(g.lat), lng: String(g.lng) } : {}),
    checkin: g.checkin,
    checkout: g.checkout,
    adults: String(party.guests),
    bedrooms: String(party.bedrooms),
    currency,
  })
  const r = await fetch(`${STAYS_API}/api/stays/rentals?${qs}`)
  if (!r.ok) throw new Error(r.status === 404 ? 'NO_SERVER' : `HTTP ${r.status}`)
  const data = await r.json()
  for (const p of data.properties ?? []) p.distKm = distFrom(g, p)
  return data
}

/* the budget/review verdict for one live result */
export function fits(p, party, currency) {
  if (!p.available) return 'soldOut'
  /* a price in another currency cannot be held against the budget */
  const comparable = !currency || !p.currency || p.currency === currency
  if (party.maxNight && comparable && p.price_per_night > party.maxNight) return 'overBudget'
  if (party.minScore && p.review_score == null) return 'noScore'
  if (party.minScore && (p.review_score ?? 0) < party.minScore) return 'lowScore'
  return 'ok'
}

/* map pins for one night's results (Booking.com prices, or OSM places) */
export function stayPinsFrom(group, list, kind, currency) {
  return list
    .filter((p) => p.lat != null)
    .map((p) => ({
      id: `${group.key}-${kind}-${p.id ?? p.name}`,
      name: p.name,
      lat: p.lat,
      lng: p.lng,
      label: kind === 'booking' && p.price_per_night != null ? fmtMoney(p.price_per_night, p.currency ?? currency) : '•',
      sub: kind === 'booking'
        ? [p.review_score != null ? `${p.review_score.toFixed(1)}/10` : null, p.distKm != null ? fmtKm(p.distKm, 1) : null].filter(Boolean).join(' · ')
        : [p.kind?.replace('_', ' '), p.distKm != null ? fmtKm(p.distKm, 1) : null].filter(Boolean).join(' · '),
      url: p.url ?? p.website ?? null,
      source: kind === 'booking' ? p.source ?? 'Booking.com' : 'Website',
    }))
}
