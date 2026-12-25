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

The map game is at http://localhost:5173/kindling/. See [The Kindling](#the-kindling).

That is enough to play as a guest. For accounts, copy `.env.example` to `.env.local`
in the project root and fill it in. The site, the world server and the Convex
command line all read that one file. See [Accounts](#accounts).

## How it fits together

| Folder | What it does |
| --- | --- |
| `shared/` | Terrain, moves, physics and the wire format, used by both sides |
| `server/` | The authoritative simulation, plus a Cloudflare Worker that hosts it |
| `client/` | Three.js renderer, input, interface and sound |
| `convex/` | Accounts: sign-in, and the copy of each signed-in character that follows them between devices |
| `client/kindling/`, `client/src/kindling/` | The map game: its own page, with its own small renderer |
| `scripts/bots.ts` | Sparring partners, also used as a load test |
| `scripts/kindling-run.ts` | Plays map rounds at full speed with no network, to check the balance |
| `scripts/kindling-load.ts` | Fills a map room over real sockets and measures it |
| `scripts/account-check.ts` | Proves sign-in, tickets and saving against the real Convex deployment |

- One realm is one Durable Object. It holds everyone in that world in memory, runs
  30 steps a second, and saves to its own SQLite database.
- Terrain is computed from the realm's name on every machine, so it is never sent.
- The server decides all hits, damage and movement. The client only predicts.
- "Practise alone" runs the same simulation inside the browser tab.
- Signing in is optional. Guests are kept by the realm alone. A signed-in character
  is also copied to Convex, so it is there on any device.

## The Kindling

The same wild as a map, for up to 24. Everyone starts with a small patch of light and
seven minutes to hold more ground than anyone else. Each round is fought over a new
stretch of the realm's own terrain, with its real shrines, beacons and dens.

Spreading takes no thought: light creeps outward by itself, and one tap pushes your
whole border that way. What takes thought is

- **when to spend.** Glow grows fastest at half full, and not at all when full.
- **where to point.** The side facing your tap moves fastest, and terrain sets the pace.
- **what to hold.** Beacons earn glow, shrines lend their element's gift, dens pay a bounty.
- **what to cut.** Light that cannot be traced back to its Heart, a beacon or a shrine goes
  out. Taking a Heart takes a third of its owner's glow.
- **who to leave alone.** Truces last a minute, and none hold in the last one.

Bots fill the empty seats. Someone who joins mid-round takes over a bot, and a bot minds
the seat of anyone who drops out for 45 seconds. Nothing is saved between rounds.

The rules are in `server/kindling.ts`, the numbers and wire format in `shared/kindling.ts`,
and the bots in `server/kindlers.ts`. One room is one Durable Object, stepping 10 times a
second. A room sends only the cells that changed hands, about 1 KB a second. Full rooms
overflow into the next one. After changing a number, check that thinking still pays:

```bash
node scripts/kindling-run.ts 10
```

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

## Accounts

Sign-in runs on Convex with Better Auth and Google. The world server never takes a
browser's word for who it is:

1. The page signs in and asks Convex for a join ticket. A ticket names one account
   and one realm, is signed, lasts 60 seconds and works once.
2. The page sends the ticket in its first message to the world server.
3. The world server hands the ticket to Convex, along with a secret only the two
   of them hold. Convex answers with the account and its saved character.
4. The world server saves that character back to Convex when the player leaves and
   every few seconds while they play, and keeps trying if Convex does not answer.

A message with no ticket is a guest, whatever else it claims.

### Set it up

Everything below is done once. `.env.local` needs `CONVEX_DEPLOY_KEY` first.

1. Send the functions to Convex.

   ```bash
   npm run deploy:convex
   ```

2. Make two secrets on Convex, and tell it where the game is served.

   ```bash
   openssl rand -base64 32 | npx convex env set BETTER_AUTH_SECRET
   openssl rand -hex 32 | npx convex env set WORLD_SECRET
   npx convex env set SITE_URL https://wickwild-six.vercel.app
   npx convex env set TRUSTED_ORIGINS http://localhost:5173
   ```

   `SITE_URL` is the one address sign-in returns people to in production.
   `TRUSTED_ORIGINS` lists any others, separated by commas. A Vercel preview
   address cannot sign in unless it is listed there.

3. Give the world server the same `WORLD_SECRET`. A deploy stops without it.

   ```bash
   npx convex env get WORLD_SECRET | npx wrangler secret put WORLD_SECRET
   npm run deploy:server
   ```

   For local play, put the same value in `.env.local` as `WORLD_SECRET=`.
   `CONVEX_SITE_URL` in `wrangler.jsonc` must be your deployment's `.convex.site` address.

4. Tell the site where Convex is, then deploy it again.

   ```bash
   npx vercel env add VITE_CONVEX_URL production        # https://flexible-kiwi-283.convex.cloud
   npx vercel env add VITE_CONVEX_SITE_URL production   # https://flexible-kiwi-283.convex.site
   npx vercel --prod
   ```

5. Switch on Google. Until this is done the button on the title screen is greyed
   out and says so, and everyone plays as a guest.

   In the [Google Cloud console](https://console.cloud.google.com/apis/credentials),
   pick or make a project. If it asks, fill in the consent screen first (Google Auth
   Platform, then Branding: app name and your email; Audience: External). Then go to
   APIs & Services, Credentials, Create credentials, OAuth client ID, and choose
   the type **Web application**.

   - Authorised JavaScript origins:
     - `https://wickwild-six.vercel.app`
     - `http://localhost:5173`
   - Authorised redirect URIs, exactly this and nothing else:
     - `https://flexible-kiwi-283.convex.site/api/auth/callback/google`

   Google then shows a client ID and a client secret. Each command asks for its
   value, so the secret stays out of your shell history:

   ```bash
   npx convex env set GOOGLE_CLIENT_ID
   npx convex env set GOOGLE_CLIENT_SECRET
   ```

   Nothing needs deploying again. Reload the game and the button works. While the
   consent screen is in Testing, only the test users listed under Audience can
   sign in. Publish it there to let anyone in.

### Check it

```bash
npm run check:accounts                                # Convex only
SERVER=ws://localhost:8787 npm run check:accounts     # and a running world server
```

It makes test users without Google, tries forged, expired, reused and wrong-realm
tickets, saves and loads a character, moves a guest into an account, then removes
everything it made.

### Where each setting lives

| Setting | Where | Secret |
| --- | --- | --- |
| `VITE_SERVER_URL`, `VITE_CONVEX_URL`, `VITE_CONVEX_SITE_URL` | Vercel, and `.env.local` | No |
| `VITE_SENTRY_DSN` | Vercel, and `.env.local` (optional) | No |
| `ALLOWED_ORIGINS`, `CONVEX_SITE_URL` | `wrangler.jsonc` | No |
| `WORLD_SECRET` | Cloudflare (`wrangler secret put`), Convex, and `.env.local` | Yes |
| `SENTRY_DSN` | `wrangler.jsonc` (`vars`), and `.env.local` (optional) | No |
| `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_SECRET` | Convex | Yes |
| `GOOGLE_CLIENT_ID`, `SITE_URL`, `TRUSTED_ORIGINS` | Convex | No |
| `CONVEX_DEPLOY_KEY` | `.env.local` only | Yes |

## Limits to know about

- 60 players per realm. More people means more realms.
- Guilds, levels and beacons belong to one realm. An account has one character in each realm.
- A guest's key lives in that browser, so clearing site data loses the character.
  Signing in keeps it, and offers to bring along a guest character already in that browser.
- A signed-in character's guild membership is saved, but the guild itself still lives in its realm.
- Chat has rate limits and a personal mute. There is no filter and no reporting.

## Checks

```bash
npm test
npm run typecheck
npm run build
```
