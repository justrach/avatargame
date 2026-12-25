# Hackathon log

- **Project:** Wickwild
- **Event:** Build Break
- **What it does:** Multiplayer 3D elemental brawler and companion territory map game (The Kindling) with optional cross-device accounts.
- **Live app:** https://wickwild-six.vercel.app
- **Repo:** https://github.com/justrach/avatargame
- **Frontend:** Vercel
- **Convex deployment:** https://flexible-kiwi-283.convex.cloud
- **Components:** @convex-dev/better-auth
- **Partner stack:** convex, sentry
- **Convex features:** schema, tables, indexes, queries, mutations, actions, HTTP actions, crons
- **Auth:** Better Auth
- **AI models:** none
- **Started:** 2026-12-24T03:45:39Z
- **Last updated:** 2026-12-25T10:19:18Z

## Partner evidence

- **Convex:** optional cross-device accounts with Better Auth, signed join tickets, world save/load and Factions chronicle HTTP routes, realm leaderboards, faction standings/event queries, and ticket cleanup crons (`convex/schema.ts`, `convex/convex.config.ts`, `convex/auth.ts`, `convex/http.ts`, `convex/account.ts`, `convex/tickets.ts`, `convex/world.ts`, `convex/leaderboard.ts`, `convex/crons.ts`)
- **Sentry:** error, trace, log, and error Session Replay capture in both browser clients (3D world and Kindling), plus error, trace, and log capture in the Cloudflare Worker / Durable Objects, enabled when `VITE_SENTRY_DSN` or `SENTRY_DSN` is set (`client/src/sentry.ts`, `client/src/main.ts`, `client/src/kindling/main.ts`, `server/worker.ts`, `wrangler.jsonc`)

## Log

### 2026-12-24 - ae882fb
Built Wickwild, a browser-based 3D multiplayer elemental brawler with procedural realms, five elements, combat, guilds, beacons, solo practice mode, sparring bots, and a Cloudflare Durable Object world server paired with a Three.js client (`client/src/main.ts`, `server/sim.ts`, `server/worker.ts`, `shared/world.ts`, `shared/moves.ts`).

### 2026-12-24 - fddd406
Added optional cross-device accounts on Convex with Better Auth (Google OAuth), signed one-time join tickets, world-server `/world/join` and `/world/save` HTTP routes with retryable saves, guest-to-account migration, and realm leaderboards. Expanded gameplay with fifth and sixth moves per element, seven new Gloam creatures, procedural surfaces (cap, crystal, iron, hide, rock), and 30 Hz binary snapshot netcode with client prediction and interpolation (`convex/schema.ts`, `convex/convex.config.ts`, `convex/auth.ts`, `convex/http.ts`, `convex/account.ts`, `convex/tickets.ts`, `convex/world.ts`, `convex/leaderboard.ts`, `convex/crons.ts`, `client/src/account-cloud.ts`, `server/cloud.ts`, `server/netcode.ts`, `server/arts.ts`, `shared/protocol.ts`). Convex features: schema, tables, indexes, queries, mutations, actions, HTTP actions, crons, and registered `@convex-dev/better-auth` component.

### 2026-12-24 - ec79cda
Added The Kindling, a 24-player territory map game running on its own `KindlingRoom` Durable Object over the same procedural realms, shrines, beacons, and dens, with bot fill-in, balance and load scripts, and unit tests (`server/kindling.ts`, `server/kindlers.ts`, `shared/kindling.ts`, `client/kindling/index.html`, `client/src/kindling/main.ts`, `tests/kindling.test.ts`).

### 2026-12-25 - eb15b9d
Added Sentry monitoring across both browser clients (Wickwild 3D, including `webglcontextlost`, and The Kindling) and the Cloudflare Worker plus `Realm` and `KindlingRoom` Durable Objects, with environment-based trace sampling (`1.0` in dev, `0.1` in prod), structured `Sentry.logger.error` logs, Session Replay on browser errors (`replaysOnErrorSampleRate: 1.0`), throttled tick/step loop exception capture, release tracking (`VITE_SENTRY_RELEASE` on the client and `SENTRY_RELEASE` / `CF_VERSION_METADATA` on the Worker), and hidden source maps (`client/src/sentry.ts`, `client/src/main.ts`, `client/src/kindling/main.ts`, `server/worker.ts`, `vite.config.ts`, `wrangler.jsonc`, `.env.example`, `README.md`). Verified local test errors arriving in Sentry (temporary triggers removed), deployed both the Vercel frontend and Cloudflare Worker with production DSNs, and uploaded source maps with debug IDs.

Added four new procedural surfaces (`paper`, `bone`, `frost`, `thatch`) to the `sampler2DArray` texture stack (bringing it to 21 layers) and applied them to Wick lantern heads, hearth lanterns, creature claws/teeth/Wickeater cages, Rimeback ice crowns, thrown shards, Stormjar glass, copperwood gills, reeds, and mushroom stems (`client/src/surface/paper.ts`, `client/src/surface/bone.ts`, `client/src/surface/frost.ts`, `client/src/surface/thatch.ts`, `client/src/surface/index.ts`, `client/src/wick.ts`, `client/src/places.ts`, `client/src/creatures.ts`, `client/src/terrain.ts`, `client/src/fx.ts`). Shipped three feel upgrades: outgoing hit punch with brief local visual hit-stop (`client/src/main.ts`), element-colored filling ground telegraphs for delayed player zones (`client/src/fx.ts`), and a shareable 960x540 Kindling end-card preview with PNG download (`client/src/kindling/board.ts`, `client/src/kindling/hud.ts`, `client/src/kindling/main.ts`, `client/src/kindling/kindling.css`).

### 2026-12-25 - 2cb2a32
Added Minecraft Factions-style guild and PvP stakes: 15 s combat tag with anti-combat-logging (disconnecting mid-battle kills the player, drops spoils, credits the attacker, and skips parking), safezone Hearth barrier while tagged, carried spoils with 100% spoils + 25% level XP dropped as glowing 3D loot bundles for 60 s on death, safe Guild Vault deposits for renown, personal/guild power (`-10..10`, 5 power per beacon) with raidable under-powered guilds (2x capture rate + 15% vault plunder), mutual guild diplomacy (`ally`, `enemy`, `neutral`), and Guild Home (`sethome`, `home`) (`shared/protocol.ts`, `server/store.ts`, `server/cloud.ts`, `server/sim.ts`, `server/combat.ts`, `server/gloam.ts`, `server/social.ts`, `client/src/fx.ts`, `client/src/ui.ts`, `client/src/style.css`, `client/src/main.ts`, `tests/factions.test.ts`). Extended Convex with optional Factions fields on `guilds`, a `factionEvents` chronicle table, `POST /world/event`, and `factions` / `events` queries, synced from the world server; enforced one active player per IP address in memory across both Wickwild realms and The Kindling (`shared/account.ts`, `convex/schema.ts`, `convex/world.ts`, `convex/http.ts`, `convex/leaderboard.ts`, `server/cloud.ts`, `server/kindling.ts`, `server/worker.ts`). Deployed Convex, Cloudflare Worker, and Vercel frontend with matching Sentry source maps.
