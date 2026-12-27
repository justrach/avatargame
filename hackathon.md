# Hackathon log

- **Project:** Wickwild
- **Event:** Build Break
- **What it does:** Multiplayer 3D elemental brawler and companion territory map game (The Kindling) with optional cross-device accounts.
- **Live app:** https://wickwild-six.vercel.app
- **Repo:** https://github.com/justrach/avatargame
- **Frontend:** Vercel
- **Convex deployment:** https://flexible-kiwi-283.convex.cloud
- **Components:** @convex-dev/better-auth
- **Partner stack:** convex, firecrawl, photon, mastra, assemblyai, revyl, sentry, hedra
- **Convex features:** schema, tables, indexes, queries, mutations, actions, HTTP actions, crons
- **Auth:** Better Auth
- **AI models:** gemini-3.8-flash (faction writing), veo-3 (optional Hedra build step, estimate verified), assemblyai-stt-3-7-realtime-agent (optional local setup, mocked tests)
- **Started:** 2026-12-24T03:45:39Z
- **Last updated:** 2026-12-27T14:31:50Z

## Partner evidence

- **Convex:** optional cross-device accounts with Better Auth, signed join tickets, world save/load and Factions chronicle HTTP routes, realm leaderboards, faction standings/event queries, and ticket cleanup crons (`convex/schema.ts`, `convex/convex.config.ts`, `convex/auth.ts`, `convex/http.ts`, `convex/account.ts`, `convex/tickets.ts`, `convex/world.ts`, `convex/leaderboard.ts`, `convex/crons.ts`)
- **Firecrawl:** a keyless build script imports 99 lunar phase changes from the US Naval Observatory. The solo game uses the local calendar to select a double-score reaction in Spark Rush (`scripts/moons.ts`, `shared/moons.json`, `shared/moons.ts`, `client/src/rush.ts`, `tests/moons.test.ts`)
- **Photon:** optional local tooling uses a Spectrum terminal provider to draft faction links, Combo School times and dated Spark Rush score challenges. The game shares the link format and lets players review drafts before sharing (`tools/rally/rally.ts`, `shared/rally.ts`, `client/src/share.ts`)
- **Mastra:** offline build tooling simulates all 25 basic attack pairs, checks five reactions and writes the recipes used in Combo School and Spark Rush (`scripts/trials.ts`, `client/src/trial-recipes.json`, `client/src/school.ts`, `tests/trial-workflow.test.ts`)
- **AssemblyAI:** optional voice casting in local development. The server requests a temporary streaming token and the client recognises one spoken command. Tested with mocks. The public preview uses browser speech where available (`scripts/voice-plugin.ts`, `vite.config.ts`, `client/src/voice.ts`, `client/src/voice-controls.ts`, `tests/voice.test.ts`)
- **Revyl:** optional test tooling for First Light, the solo Help and Factions panels and a portrait Spark Rush run. Local tests use a simulated Verify session. No cloud session ran (`scripts/verify.ts`, `tests/verify.test.ts`)
- **Sentry:** error, trace, log, and error Session Replay capture in both browser clients (3D world and Kindling), plus error, trace, and log capture in the Cloudflare Worker / Durable Objects, enabled when `VITE_SENTRY_DSN` or `SENTRY_DSN` is set (`client/src/sentry.ts`, `client/src/main.ts`, `client/src/kindling/main.ts`, `server/worker.ts`, `wrangler.jsonc`)
- **Hedra:** build tooling for the optional First Light film, with a live cost estimate and local MP4 playback (`scripts/hedra.ts`, `client/src/first-light.ts`, `tests/hedra.test.ts`)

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

### 2026-12-26 - working tree
Added Lantern Run, an 11-leg time trial around the Hearth with a personal best saved in the browser. A perfectly timed dodge refunds Focus and builds Glow. New cloth, paving, meadow and sand textures share details with the scenery. FireJS runs the build script for a WebAssembly particle simulation with a JavaScript fallback (`client/src/lantern-run.ts`, `server/combat.ts`, `client/src/surface/`, `scripts/build-wasm.cjs`, `client/src/sparks.c`).

Added the First Light short and downloadable postcards to the local title screen. Tested the Hedra estimate endpoint and verified optional video packaging with a silent test clip. The [postcard](docs/first-light.jpg) and [four-second film](docs/first-light.mp4) both come from the in-game camera. No paid render or deployment ran (`scripts/hedra.ts`, `client/src/first-light.ts`).

Added three open factions and the Lantern Drive, a shared deposit goal that rewards factions and player-founded guilds with renown and Glow (`shared/factions.ts`, `server/social.ts`, `client/src/factions.ts`). Generated field orders and rallying cries with Gemini 3.8 Flash, reviewed the lines and saved them for offline play (`scripts/factions.ts`, `client/src/faction-lines.ts`).

Added HD graphics, finer surface detail, stereo effects with a separate volume control, and Full HD film capture with game audio (`client/src/resolution.ts`, `client/src/audio.ts`, `client/src/first-light.ts`). Rendered First Light at 3840 × 2160 offscreen and exported a 1080p, 60 fps copy for the README alongside a [sound preview](docs/wickwild-effects.mp3). Type checks, 217 tests and the production build passed.

Published [First Light](https://wickwild-first-light.rachpradhan.workers.dev/) on a separate Cloudflare Worker. Both 1080p and 4K streams passed full playback and byte-range checks (`trailer/worker.js`, `trailer/wrangler.jsonc`, `trailer/index.html`). The film uses the game renderer.

Added Combo School with timed lessons, shuffled replays and local best times. Mastra tested all 25 ordered pairs against Straw Wicks. Each star requires a reaction from the combat simulation (`scripts/trials.ts`, `client/src/net.ts`, `client/src/school.ts`, `tests/school.test.ts`).

Fixed touch responses, chat cancellation and access to menus. Reconnecting now ignores stale account requests and preserves Kindling seats across page reloads. Added optional Revyl checks for the trailer and practice. All 246 tests, type checks and the production build passed locally (`client/src/ui.ts`, `client/src/join.ts`, `client/src/kindling/main.ts`, `scripts/verify.ts`).

Published a [solo preview](https://wickwild-play.rachpradhan.workers.dev/) of both games on a separate Cloudflare Worker. Players can pick a banner at launch, play with a default name and share timed challenges. All 31 public files matched the preview build. The multiplayer deployment stayed unchanged (`preview/wrangler.jsonc`, `scripts/build-preview.ts`, `client/src/ui.ts`, `client/src/school.ts`).

Added opt-in spoken combos, optional AssemblyAI streaming in local development and a Photon Spectrum terminal for drafting invitations. Verified local Photon output and mocked microphone and token flows. Type checks, both builds and all 262 tests passed (`client/src/voice.ts`, `scripts/voice-plugin.ts`, `tools/rally/rally.ts`, `tests/voice-controls.test.ts`, `tests/rally.test.ts`).

Added [Spark Rush](https://wickwild-play.rachpradhan.workers.dev/?rush=today), a 45-second daily challenge. Five lamps track the chain, and one reaction pays double. Verified all 99 dates from Firecrawl against the public almanac. Extended local Photon drafts and the optional Revyl test plan. No paid sessions ran (`scripts/moons.ts`, `client/src/rush.ts`, `client/src/school.ts`, `shared/rally.ts`, `tools/rally/rally.ts`, `scripts/verify.ts`).

Reframed the practice camera so the hat clears the target. Checked portrait and landscape WebGL renders and captured a [1080p game frame](client/public/spark-rush.jpg). Lantern Run now replays the fastest recorded lap as a firefly and compares times at each ring. Replays and scores stay on the device (`client/src/school-scene.ts`, `client/src/lantern-echo.ts`, `client/src/lantern-run.ts`).

Stabilised an account test fixture. All 279 tests, type checks and both builds passed. Updated the solo Worker and verified that all 33 public files matched the build. Multiplayer stayed unchanged (`tests/account.test.ts`, `tests/school.test.ts`, `tests/school-scene.test.ts`, `preview/wrangler.jsonc`).

Added [Skywatch](https://wickwild-play.rachpradhan.workers.dev/?sky=night) with movable views of daylight, sunset, moonrise and the aurora, plus PNG postcards. The game's sky now has layered clouds, shooting stars and a moon that follows the same calendar as Spark Rush. Rendered a [4K view of the lantern tree](client/public/aurora.jpg) with the game camera (`client/src/skywatch.ts`, `client/src/sky.ts`, `client/src/firmament.ts`, `client/src/water.ts`).

Added screen-space ray-traced contact shadows alongside water reflections. Auto now chooses a texture budget from device limits and adjusts resolution and detail in both directions. Improved cloth, dirt, rock, timber and reeds. Verified the sky with offscreen WebGL in portrait and landscape, checked the fallback for devices without floating-point render targets and ran 309 tests. Both builds and type checks passed. All 34 files on the updated solo Worker matched the local build (`client/src/graphics.ts`, `client/src/post.ts`, `client/src/detail.ts`, `client/src/surface/`, `tests/graphics.test.ts`, `tests/post.test.ts`, `tests/surfaces.test.ts`).

Tuned Mac Safari for Retina displays. Auto starts at Medium or Low and can earn High. The renderer batches texture uploads and reuses nearby terrain. Trackpad zoom now follows scroll distance, and drag aiming works when the pointer cannot be captured. Added [Lite mode](https://wickwild-play.rachpradhan.workers.dev/?lite=1) for a fresh run with smaller textures and no rays. Verified solo play in Mac Safari on the public Worker. The in-game counter reached 60 fps in the Hearth on Auto with rays and in Lite. Help tracked the change to High. All 327 tests, type checks and both builds passed. All 34 public assets matched the local build.

### 2026-12-27 - 37de27b
The Factions panel now checks which features the connected world supports. Existing servers keep their guild and deposit controls. Practice and updated servers offer faction enrollment, the Lantern Drive and perfect dodge rewards. Included the game posters in the Vercel build. A clean install passed all 329 tests, type checks and both builds (`shared/protocol.ts`, `server/sim.ts`, `client/src/ui.ts`, `tests/touch-hud.test.ts`, `.vercelignore`).

### 2026-12-27 - Video guide
Published [a narrated two-minute walkthrough](https://hackathons.rachit.ai/) with English captions. Scripted scenes show all five elements, the Lantern Run, shrines, factions and combos. [The Kindling starts at 1:08](https://hackathons.rachit.ai/?t=68) with a time-lapsed bot match that ends at 55%. The guide uses synthesized narration, an original score and game sound effects. The dedicated Cloudflare Worker also plays First Light. Verified playback in Chrome, byte-range seeking across parts and all four public MP4 files against the local exports (`broadcast/public/`, `broadcast/worker.js`, `broadcast/pack.mjs`, `broadcast/test-stream.mjs`).

### 2026-12-27 - WebGL startup
Fixed a production startup failure reported by Sentry. Wickwild now retries with the browser’s default GPU preference before loading Three.js. Browsers without WebGL 2 can start The Kindling on a Canvas 2D map or watch the guide. Tested the fallback in Safari with WebGL unavailable in a local test build, including a bot match. All 340 tests and the type checks passed (`client/src/boot.ts`, `client/src/webgl.ts`, `client/src/kindling/board.ts`, `tests/webgl-startup.test.ts`, `tests/kindling-board.test.ts`).
