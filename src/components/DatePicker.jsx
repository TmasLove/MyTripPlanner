import { useEffect, useRef, useState } from 'react'
import { CalendarDays, X, PlaneTakeoff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useTrip, useUI, toast, activeTrip } from '../store'
import { dayDate, fmtDate, isoDate } from '../lib/utils'
import { shrinkPreview } from '../lib/tripDates'
import RangeCalendar from './RangeCalendar'

/* the trip's two dates, reusable: desktop popover and mobile sheet share it */
export function CalendarPanel({ onPicked }) {
  const { t } = useTranslation()
  const startDate = useTrip((s) => activeTrip(s).startDate)
  const days = useTrip((s) => activeTrip(s).days)
  const setStartDate = useTrip((s) => s.setStartDate)
  const setTripLength = useTrip((s) => s.setTripLength)
  const ask = useUI((s) => s.ask)

  const end = startDate ? isoDate(dayDate(startDate, days.length - 1)) : null

  const pickEnd = (iso) => {
    const n = Math.round((new Date(`${iso}T12:00:00`) - new Date(`${startDate}T12:00:00`)) / 86400000) + 1
    const apply = () => {
      setTripLength(n)
      toast(t('datePicker.lengthToast', { count: n, date: fmtDate(new Date(`${iso}T12:00:00`)) }))
    }
    const { gone, plans, drives } = shrinkPreview(days, n)
    if (!gone.some((d) => d.items.length)) { apply(); return }
    ask([
      t('datePicker.shorter', { count: gone.length }),
      plans.length ? t('datePicker.shorterPlans', { count: plans.length }) : '',
      drives ? t('datePicker.shorterDrives') : '',
    ].filter(Boolean).join(' '), apply)
  }

  return (
    <>
      <RangeCalendar start={startDate || null} end={end} onStart={setStartDate} onEnd={pickEnd} />
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-ink-100 pt-3">
        <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-ink-500">
          <CalendarDays size={12} className="shrink-0 text-brand-500" />
          {startDate ? t('datePicker.length', { count: days.length }) : t('datePicker.pickHint')}
        </span>
        <span className="flex items-center gap-1">
          {startDate && (
            <button onClick={() => { setStartDate(''); onPicked?.() }} className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-[11.5px] font-bold text-ink-400 transition hover:bg-rose-50 hover:text-rose-600">
              <X size={11} strokeWidth={3} /> {t('datePicker.remove')}
            </button>
          )}
          <button onClick={() => onPicked?.()} className="min-h-9 rounded-lg bg-ink-900 px-3 text-[12px] font-bold text-white hover:bg-ink-700">{t('datePicker.done')}</button>
        </span>
      </div>
    </>
  )
}

export default function DatePicker() {
  const { t } = useTranslation()
  const startDate = useTrip((s) => activeTrip(s).startDate)
  const nDays = useTrip((s) => activeTrip(s).days.length)
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  const start = dayDate(startDate, 0)
  const end = dayDate(startDate, nDays - 1)
  const short = { day: 'numeric', month: 'short' }
  const label = start && end ? `${fmtDate(start, short)} – ${fmtDate(end, { ...short, year: 'numeric' })}` : t('datePicker.setDates')

  useEffect(() => {
    if (!open) return
    /* a confirm dialog sits outside this popover: answering it must not close it */
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target) && !useUI.getState().confirm) setOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className={`flex items-center gap-2 rounded-xl border p-2 text-sm font-semibold shadow-sm transition @[56rem]:px-3 ${
          open ? 'border-brand-400 ring-2 ring-brand-400/20' : 'border-ink-200 hover:border-ink-300'
        } ${start ? 'text-ink-800' : 'text-ink-400'}`}
        aria-label={t('datePicker.pickAria')}
        aria-expanded={open}
        title={label}
      >
        <PlaneTakeoff size={15} className="shrink-0 text-brand-500" />
        <span className="hidden whitespace-nowrap @[56rem]:inline">{label}</span>
      </button>

      {open && (
        <div className="anim-fade-up absolute right-0 top-[calc(100%+8px)] z-[950] w-[320px] max-w-[calc(100vw-24px)] rounded-2xl border border-ink-200 bg-white p-4 shadow-xl">
          <CalendarPanel onPicked={() => setOpen(false)} />
        </div>
      )}
    </div>
  )
}
