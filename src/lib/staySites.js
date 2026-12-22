/* Search addresses shared by the app (links the visitor opens) and the local
   server (server/rentals.mjs, which reads the same pages). No imports: this
   file runs in the browser and in Node. */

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

/* null outside the US: Vacasa's addresses need the full state name */
export function vacasaUrl({ location, checkin, checkout, adults }) {
  const { town, state } = parsePlace(location)
  if (!town || !state) return null
  const dates = checkin && checkout ? `&arrival=${checkin}&departure=${checkout}` : ''
  return `https://www.vacasa.com/search?place=/usa/${slug(state)}/${slug(town)}/${dates}&adults=${adults}`
}

export function holiduUrl({ location, checkin, checkout, adults, bedrooms, currency }) {
  const { town, state, rest } = parsePlace(location)
  if (!town) return null
  const dates = checkin && checkout ? `checkin=${checkin}&checkout=${checkout}&` : ''
  return `https://www.holidu.com/s/${[town, ...(state ? [state, 'United States'] : rest)].map(slug).join('--')}?${dates}adults=${adults}&bedrooms=${bedrooms}&currency=${currency}`
}

const SITE_NAMES = [
  [/(^|\.)booking\.com$/, 'Booking.com'], [/(^|\.)airbnb\./, 'Airbnb'], [/(^|\.)vrbo\.(com|io)$/, 'Vrbo'],
  [/(^|\.)vacasa\.com$/, 'Vacasa'], [/(^|\.)holidu\./, 'Holidu'], [/(^|\.)hotels\.com$/, 'Hotels.com'],
  [/(^|\.)expedia\./, 'Expedia'], [/(^|\.)google\./, 'Google'],
]

/* a pasted or shared link ("Look at this place! https://…") → { url, source, name }
   name is only a guess, when the address spells it out */
export function readStayLink(text) {
  const raw = String(text ?? '').match(/https?:\/\/[^\s<>"']+/i)?.[0]
    ?? (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+\//i.test(String(text ?? '').trim()) ? `https://${String(text).trim().split(/\s/)[0]}` : null)
  if (!raw) return null
  let u
  try { u = new URL(raw) } catch { return null }
  const host = u.hostname.toLowerCase()
  const source = SITE_NAMES.find(([re]) => re.test(host))?.[1] ?? host.replace(/^www\./, '')
  const words = source === 'Booking.com' ? u.pathname.match(/\/hotel\/[a-z]{2}\/([^./]+)/)?.[1] : null
  const name = words ? words.split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') : ''
  return { url: u.href, source, name }
}
