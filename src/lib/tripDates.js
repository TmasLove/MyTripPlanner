/* Changing how long a trip is. Nights are added or removed at the last place
   you sleep; the day you go home stays the last one. */

import i18n from '../i18n'
import { DAY_COLORS, uid } from './utils'

export const MAX_DAYS = 90
const PLAN_TYPES = new Set(['activity', 'food'])

const hotelOf = (d) => d?.items.filter((it) => it.type === 'hotel').pop() ?? null
const goesHome = (days) => {
  const last = days[days.length - 1]
  return days.length > 1 && !last.night && !hotelOf(last)
}

/* the days that would go if the trip had n days, and what is planned in them */
export function shrinkPreview(days, n) {
  const tail = goesHome(days) ? 1 : 0
  const gone = n >= days.length ? [] : n <= tail ? days.slice(1) : days.slice(n - tail, days.length - tail)
  const items = gone.flatMap((d) => d.items)
  return {
    gone,
    plans: items.filter((it) => PLAN_TYPES.has(it.type)),
    drives: items.some((it) => it.type === 'drive'),
  }
}

export function resizeDays(days, n) {
  n = Math.max(1, Math.min(MAX_DAYS, Math.round(n)))
  if (n === days.length || !days.length) return days
  const tail = goesHome(days) ? days.slice(-1) : []
  let out
  if (n > days.length) {
    const body = tail.length ? days.slice(0, -1) : days
    const from = body[body.length - 1]
    const night = from.night || ''
    const extra = Array.from({ length: n - days.length }, (_, k) => {
      const hotel = hotelOf(from)
      return {
        id: uid(),
        title: night ? night.split(',')[0] : i18n.t('common.dayN', { n: body.length + k + 1 }),
        night,
        items: hotel ? [{ ...structuredClone(hotel), id: uid(), done: false }] : [],
      }
    })
    out = [...body, ...extra, ...tail]
  } else {
    const { gone, plans } = shrinkPreview(days, n)
    const ids = new Set(gone.map((d) => d.id))
    out = days.filter((d) => !ids.has(d.id))
    if (plans.length) {
      /* nothing you planned is thrown away: it moves to the last full day */
      const at = Math.max(0, out.length - 1 - (out.length > 1 ? tail.length : 0))
      const day = out[at]
      const h = day.items.findIndex((it) => it.type === 'hotel')
      const items = [...day.items]
      items.splice(h >= 0 ? h : items.length, 0, ...plans.map((it) => ({ ...it, time: '' })))
      out[at] = { ...day, items }
    }
  }
  return out.map((d, i) => ({ ...d, color: DAY_COLORS[i % DAY_COLORS.length] }))
}
