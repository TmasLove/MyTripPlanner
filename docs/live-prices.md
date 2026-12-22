# Live prices on a public copy

A static site cannot run Chrome, so a hosted build gets live prices from `server/stays-server.mjs`: a small service that runs the stay searches and nothing else. Do not put `server/index.mjs` on the internet; that one also controls the agent and your saved trips.

## Run it on a Mac with Tailscale Funnel (free, no domain changes)

The Mac has to be on and awake. When it is not, visitors see "Live prices are offline right now" and the rest of the app keeps working.

1. Install Google Chrome, Node 20.19 or newer, and [Tailscale](https://tailscale.com/download), then sign in to Tailscale.
2. In this folder: `npm install`, then `npm run stays-server`. Leave it running.
3. In a second terminal: `tailscale funnel --bg 5210`. The first run asks you to approve Funnel in the browser. `tailscale funnel status` prints the public address, like `https://my-mac.my-tailnet.ts.net`.
4. Check it: `https://<that address>/health` answers `{"ok":true}`. A new address can take about 10 minutes to work.
5. Build the site with that address:
   `VITE_HOSTED=1 VITE_STAYS_API=https://<that address> npx vite build --base=/mytrip/ --outDir dist-mytrip --emptyOutDir`

To take it offline: `tailscale funnel --https=443 off`.

## Limits

- Only sites in `STAYS_ORIGINS` may call it from a browser (default: tommyroldan.com). This is not a password: a script can fake it, which is why the limits below exist.
- 200 searches a day in total (`STAYS_DAILY`), 20 per visitor every 10 minutes, 4 at once. Repeats within 30 minutes come from memory.
- If the tunnel does not pass on visitor addresses, everybody shares the 20-per-10-minutes limit.
- Searches leave from the network the service runs on.

## Prices on the public site without a server

Browsers do not let one site read another site's pages, so the hosted copy
(`VITE_HOSTED=1`) cannot read Booking.com or Vrbo itself. Stay22's free embeddable
map can show both, priced for the trip's dates, in the visitor's own browser.
It needs an affiliate ID from a free account at <https://hub.stay22.com>:

```sh
VITE_HOSTED=1 VITE_STAY22_AID=your-id npx vite build --base=/mytrip/ --outDir dist-mytrip --emptyOutDir
```

The ID ends up in the public page, which is how affiliate IDs work: it is not a
secret. Without it, the "See live prices on a map" button does not appear.
Stay22 does not cover Airbnb.
