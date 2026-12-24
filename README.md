# Wickwild

A multiplayer elemental brawler in the browser. You are a Wick, a lantern-headed
wanderer in a world that is generated as you walk. Learn five elements, chain
their reactions, found a guild, hold beacons and duel in the Ring.

## Play it locally

Needs Node 24 or newer. Use one terminal for each of these.

```bash
npm install
npm run dev:server     # world server on :8787
npm run dev            # game on http://localhost:5173
npm run bots -- 6      # optional sparring partners
```

Open a second browser profile to play against yourself. `?realm=friends` gives you
a separate private world.

## How it fits together

| Folder | What it does |
| --- | --- |
| `shared/` | Terrain, moves, physics and the wire format, used by both sides |
| `server/` | The authoritative simulation, plus a Cloudflare Worker that hosts it |
| `client/` | Three.js renderer, input, interface and sound |
| `scripts/bots.ts` | Sparring partners, also used as a load test |

- One realm is one Durable Object. It holds everyone in that world in memory, runs
  30 steps a second, and saves to its own SQLite database.
- Terrain is computed from the realm's name on every machine, so it is never sent.
- The server decides all hits, damage and movement. The client only predicts.
- "Practise alone" runs the same simulation inside the browser tab.

## Put it online

The site goes on Vercel and the world server goes on Cloudflare. Vercel Functions
can hold WebSockets, but each connection ends at the function's time limit and
players are not guaranteed to land on the same instance, which a shared world needs.

1. World server. It prints an address ending in `.workers.dev`.

   ```bash
   npx wrangler login
   npm run deploy:server
   ```

2. Site. Use that address with `wss://` in front.

   ```bash
   npx vercel login
   npx vercel link
   npx vercel env add VITE_SERVER_URL production
   npx vercel --prod
   ```

3. Lock the server to your site. Set `ALLOWED_ORIGINS` in `wrangler.jsonc` to the
   site's address, with no slash at the end, then run `npm run deploy:server` again.
   Separate several addresses with commas. Preview deployments have their own
   addresses, so they stay blocked unless you list them.

`VITE_SERVER_URL` is read when the site is built. After changing it, deploy again.

## Limits to know about

- 60 players per realm. More people means more realms.
- Guilds, levels and beacons belong to one realm.
- Players are guests. Their key lives in that browser, so clearing site data loses
  the character.
- Chat has rate limits and a personal mute. There is no filter and no reporting.

## Checks

```bash
npm test
npm run typecheck
npm run build
```
