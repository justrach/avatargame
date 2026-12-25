import { httpRouter } from 'convex/server';
import { MIN_SECRET, readTicket, REALM_RE, sameSecret } from '../shared/account.ts';
import { internal } from './_generated/api';
import { httpAction } from './_generated/server';
import { authComponent, createAuth } from './auth.ts';

const http = httpRouter();

// Sign-in routes under /api/auth. The browser calls them from the game's own domain, hence CORS.
authComponent.registerRoutes(http, createAuth, { cors: true });

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/**
 * The /world routes are for the world server alone. It proves itself with the shared
 * secret; with no secret set here, nothing gets in.
 */
async function fromWorldServer(req: Request): Promise<Response | string> {
  const secret = process.env.WORLD_SECRET ?? '';
  if (secret.length < MIN_SECRET) return json({ error: 'unconfigured' }, 503);
  const given = req.headers.get('authorization') ?? '';
  if (!given.startsWith('Bearer ') || !(await sameSecret(given.slice(7), secret))) return json({ error: 'forbidden' }, 401);
  return secret;
}

http.route({
  path: '/world/join',
  method: 'POST',
  handler: httpAction(async (ctx, req) => {
    const secret = await fromWorldServer(req);
    if (typeof secret !== 'string') return secret;
    const body = await req.json().catch(() => null);
    const realm = body?.realm;
    if (typeof realm !== 'string' || !REALM_RE.test(realm)) return json({ error: 'bad request' }, 400);
    const check = await readTicket(body.ticket, secret, realm, Date.now());
    if (!check.ok) return json({ error: 'ticket', why: check.why }, 403);
    const reply = await ctx.runMutation(internal.world.join, { ticketId: check.claims.id, userId: check.claims.uid, realm });
    return reply ? json(reply) : json({ error: 'ticket', why: 'used' }, 403);
  }),
});

http.route({
  path: '/world/save',
  method: 'POST',
  handler: httpAction(async (ctx, req) => {
    const secret = await fromWorldServer(req);
    if (typeof secret !== 'string') return secret;
    const body = await req.json().catch(() => null);
    try {
      // The mutation's validators reject anything that is not shaped like a save.
      return json(await ctx.runMutation(internal.world.save, { realm: body?.realm, saves: body?.saves }));
    } catch {
      return json({ error: 'bad request' }, 400);
    }
  }),
});

http.route({
  path: '/world/event',
  method: 'POST',
  handler: httpAction(async (ctx, req) => {
    const secret = await fromWorldServer(req);
    if (typeof secret !== 'string') return secret;
    const body = await req.json().catch(() => null);
    try {
      return json(await ctx.runMutation(internal.world.recordEvent, {
        realm: body?.realm,
        kind: body?.kind,
        summary: body?.summary,
        guildTag: body?.guildTag,
        amount: body?.amount,
      }));
    } catch {
      return json({ error: 'bad request' }, 400);
    }
  }),
});

export default http;
