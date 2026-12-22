/* One calendar for both ends of the trip: pick the start, then the end.
   Start / End at the top say which one the next tap changes. */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { fmtDate, isoDate } from '../lib/utils'
import { MAX_DAYS } from '../lib/tripDates'

const at = (iso) => (iso ? new Date(`${iso}T12:00:00`) : null)
const daysApart = (a, b) => Math.round((at(b) - at(a)) / 86400000)

/* Monday-first weekday initials in the current locale (2024-01-01 is a Monday) */
const weekdayInitials = () =>
  Array.from({ length: 7 }, (_, i) => fmtDate(new Date(2024, 0, 1 + i), { weekday: 'narrow' }).toUpperCase())

export default function RangeCalendar({ start, end, onStart, onEnd }) {
  const { t } = useTranslation()
  const [side, setSide] = useState('start')
  const [view, setView] = useState(() => {
    const b = at(start) ?? new Date()
    return new Date(b.getFullYear(), b.getMonth(), 1)
  })
  const show = (which) => {
    setSide(which)
    const d = at(which === 'start' ? start : end ?? start)
    if (d) setView(new Date(d.getFullYear(), d.getMonth(), 1))
  }

  const lead = (view.getDay() + 6) % 7
  const count = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate()
  const cells = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: count }, (_, i) => isoDate(new Date(view.getFullYear(), view.getMonth(), i + 1, 12))),
  ]
  const today = isoDate(new Date())
  const picksEnd = side === 'end' && !!start
  const blocked = (iso) => picksEnd && (iso < start || daysApart(start, iso) >= MAX_DAYS)
  const pick = (iso) => {
    if (picksEnd) { onEnd(iso); return }
    onStart(iso)
    setSide('end')
  }
  const move = (by) => setView(new Date(view.getFullYear(), view.getMonth() + by, 1))

  return (
    <div>
      <div className="mb-3 grid grid-cols-2 gap-1.5" role="group" aria-label={t('datePicker.range')}>
        {[['start', start], ['end', end]].map(([which, iso]) => (
          <button
            key={which}
            type="button"
            onClick={() => show(which)}
            disabled={which === 'end' && !start}
            aria-pressed={side === which}
            className={`min-h-12 rounded-xl px-3 py-1.5 text-left ring-1 transition disabled:opacity-50 ${side === which ? 'bg-brand-50 ring-2 ring-brand-400' : 'bg-white ring-ink-200 hover:bg-ink-50'}`}
          >
            <span className="block text-[10.5px] font-bold uppercase text-ink-400">{t(`datePicker.${which}`)}</span>
            <span className="block text-[13px] font-bold text-ink-800">{iso ? fmtDate(at(iso), { weekday: 'short', day: 'numeric', month: 'short' }) : '—'}</span>
          </button>
        ))}
      </div>

      <div className="mb-2 flex items-center justify-between">
        <button type="button" onClick={() => move(-1)} aria-label={t('datePicker.prevMonth')} className="grid size-9 place-items-center rounded-lg text-ink-500 transition hover:bg-ink-100">
          <ChevronLeft size={17} />
        </button>
        <span className="font-display text-sm font-bold capitalize text-ink-900">{fmtDate(view, { month: 'long', year: 'numeric' })}</span>
        <button type="button" onClick={() => move(1)} aria-label={t('datePicker.nextMonth')} className="grid size-9 place-items-center rounded-lg text-ink-500 transition hover:bg-ink-100">
          <ChevronRight size={17} />
        </button>
      </div>

      <div className="mb-1 grid grid-cols-7 text-center">
        {weekdayInitials().map((w, i) => <span key={i} className="py-1 text-[10.5px] font-bold uppercase text-ink-400">{w}</span>)}
      </div>
      <div className="grid grid-cols-7 gap-y-0.5">
        {cells.map((iso, i) => {
          if (!iso) return <span key={`b${i}`} />
          const edge = iso === start || iso === end
          const inside = start && end && iso > start && iso < end
          return (
            <button
              key={iso}
              type="button"
              onClick={() => pick(iso)}
              disabled={blocked(iso)}
              aria-label={fmtDate(at(iso), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              aria-pressed={edge}
              className={`h-9 text-[13px] font-semibold transition disabled:cursor-not-allowed disabled:text-ink-300 ${
                edge ? 'rounded-xl bg-brand-500 text-white shadow-md shadow-brand-500/30'
                  : inside ? 'bg-brand-100 text-brand-700 hover:bg-brand-200'
                    : 'rounded-xl text-ink-700 enabled:hover:bg-ink-100'
              } ${iso === today && !edge ? 'ring-1 ring-inset ring-brand-400' : ''}`}
            >
              {Number(iso.slice(8))}
            </button>
          )
        })}
      </div>
    </div>
  )
}
