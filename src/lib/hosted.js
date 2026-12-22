/* VITE_HOSTED=1: the public copy (static files, no local server). Everything
   in it is real and saved in the visitor's browser; what needs the local
   server (Ulisse, disk storage) is left out rather than imitated.
   VITE_DEMO=1 is upstream's separate scripted demo of Ulisse. */
export const DEMO = import.meta.env.VITE_DEMO === '1'
export const HOSTED = import.meta.env.VITE_HOSTED === '1'
export const NO_SERVER = DEMO || HOSTED
