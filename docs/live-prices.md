# Live prices on a public copy

A static site cannot run Chrome, so a hosted build gets live prices from `server/stays-server.mjs`: a small service that runs the stay searches and nothing else. Do not put `server/index.mjs` on the internet; that one also controls the agent and your saved trips.

## Run it on a Mac with Tailscale Funnel (free, no domain changes)

The Mac has to be on and awake. When it is not, visitors see "Live prices are offline right now" and the rest of the app keeps working.

1. Install Google Chrome, Node 20.19 or newer, and [Tailscale](https://tailscale.com/download), then sign in to Tailscale.
2. In this folder: `npm install`, then `npm run stays-server`. Leave it running.
3. In a second terminal: `tailscale funnel --bg 5210`. The first run asks you to approve Funnel in the browser. `tailscale funnel status` prints the public address, like `https://my-mac.my-tailnet.ts.net`.
4. Check it: `https://<that address>/health` answers `{"ok":true}`. A new address can take about 10 minutes to work.
5. Build the site with that address:
   `VITE_DEMO=1 VITE_STAYS_API=https://<that address> npx vite build --base=/mytrip/ --outDir dist-mytrip --emptyOutDir`

To take it offline: `tailscale funnel --https=443 off`.

## Limits

- Only sites in `STAYS_ORIGINS` may call it from a browser (default: tommyroldan.com). This is not a password: a script can fake it, which is why the limits below exist.
- 200 searches a day in total (`STAYS_DAILY`), 20 per visitor every 10 minutes, 4 at once. Repeats within 30 minutes come from memory.
- If the tunnel does not pass on visitor addresses, everybody shares the 20-per-10-minutes limit.
- Searches leave from the network the service runs on.
