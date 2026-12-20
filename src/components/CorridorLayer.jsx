/* Map pins for the "Along the way" and "Stays" panels: scenic stops found
   along the driven line, and the stay options of the night you're looking at. */

import { useMemo } from 'react'
import { create } from 'zustand'
import { Marker, Popup } from 'react-leaflet'
import L from 'leaflet'
import { Plus, Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useTrip, activeTrip } from '../store'
import { SCENIC } from '../lib/corridor'
import { fmtKm, fmtMoney } from '../lib/utils'
import { addPoiToTrip, poiLinks, inTripChecker, visibleStops } from '../lib/alongActions'

export const useCorridor = create((set) => ({
  tripId: null,
  pois: [],            // scenic stops for tripId (see corridor.searchAlongLine)
  status: 'idle',      // idle | loading | done | error
  progress: null,      // { day, of }
  showOnMap: true,
  alongOpen: false,    // scenic pins show only while "Along the way" is open
  expanded: {},        // dayId -> true when that day's list shows every stop
  stayPins: [],        // [{ id, name, lat, lng, label, url, source }]
  patch: (p) => set(p),
}))

if (import.meta.env.DEV && typeof window !== 'undefined') window.__corridor = useCorridor

const scenicIcon = (kind) =>
  L.divIcon({
    className: '',
    html: `<div class="poi-pin scenic-pin" style="--poi:${SCENIC[kind].color}"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${SCENIC[kind].svg}</svg></div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  })

const stayIcon = (label) =>
  L.divIcon({
    className: '',
    html: `<div class="stay-pin">${label}</div>`,
    iconSize: null,
    iconAnchor: [0, 0],
  })

export function CorridorMarkers() {
  const { t } = useTranslation()
  const trip = useTrip((s) => activeTrip(s))
  const { pois, tripId, showOnMap, alongOpen, expanded, stayPins } = useCorridor()
  const inTrip = useMemo(() => inTripChecker(trip), [trip])

  /* the same stops the list shows: a day's best few, or all of it when expanded */
  const shown = useMemo(
    () => (showOnMap && alongOpen && tripId === trip.id ? visibleStops(pois, expanded) : []),
    [showOnMap, alongOpen, tripId, trip.id, pois, expanded],
  )
  return (
    <>
      {shown.map((p) => {
        const on = inTrip(p)
        return (
          <Marker key={p.id} position={[p.lat, p.lng]} icon={scenicIcon(p.kind)}>
            <Popup>
              <div className="min-w-44 max-w-60">
                <div className="text-[10.5px] font-bold uppercase tracking-normal" style={{ color: SCENIC[p.kind].color }}>
                  {t(`along.kinds.${p.kind}`)}
                </div>
                <div className="font-display text-[13.5px] font-bold text-ink-900">{p.name}</div>
                <div className="mt-0.5 text-[11.5px] text-ink-500">
                  {t('along.offRoute', { d: fmtKm(p.offKm, 1) })} · {t('along.detour', { min: p.detourMin })}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {on ? (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-600/20">
                      <Check size={11} strokeWidth={3} /> {t('along.inTrip')}
                    </span>
                  ) : (
                    <button
                      onClick={() => addPoiToTrip(trip, p)}
                      className="inline-flex items-center gap-1 rounded-lg bg-brand-500 px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-brand-600"
                    >
                      <Plus size={11} strokeWidth={3} /> {t('common.addToTrip')}
                    </button>
                  )}
                  {poiLinks(p).slice(0, 2).map((l) => (
                    <a key={l.url} href={l.url} target="_blank" rel="noreferrer" className="inline-flex items-center rounded-lg bg-ink-100 px-2.5 py-1.5 text-[11px] font-bold !text-ink-700 hover:bg-ink-200">
                      {l.label}
                    </a>
                  ))}
                </div>
              </div>
            </Popup>
          </Marker>
        )
      })}
      {stayPins.map((s) => (
        <Marker key={s.id} position={[s.lat, s.lng]} icon={stayIcon(escapeHtml(s.label))}>
          <Popup>
            <div className="min-w-40 max-w-60">
              <div className="font-display text-[13px] font-bold text-ink-900">{s.name}</div>
              {s.sub && <div className="mt-0.5 text-[11.5px] text-ink-500">{s.sub}</div>}
              {s.url && (
                <a href={s.url} target="_blank" rel="noreferrer" className="mt-2 inline-flex rounded-lg bg-violet-600 px-2.5 py-1.5 text-[11px] font-bold !text-white hover:bg-violet-700">
                  {s.source}
                </a>
              )}
            </div>
          </Popup>
        </Marker>
      ))}
    </>
  )
}

/* divIcon html is a string: names from OSM / Booking are text, not markup */
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}
