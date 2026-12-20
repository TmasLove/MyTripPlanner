/* Base map tiles. CARTO's basemaps (the original choice) now answer with an
   "API key required" image, so the app uses OpenStreetMap's own raster tiles:
   free, no key, fine for personal use under the OSM tile usage policy
   (https://operations.osmfoundation.org/policies/tiles/) as long as the
   attribution stays visible. */
export const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
export const TILE_MAX_ZOOM = 19
export const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
