import { ConvexError, v } from 'convex/values';
import { MIN_SECRET, REALM_RE, signTicket, TICKET_SECONDS } from '../shared/account.ts';
import { internalMutation, mutation, type MutationCtx } from './_generated/server';
import { currentUser } from './auth.ts';

// A page that keeps losing its connection asks for a new ticket on each try, about eleven in the
// first minute. More unspent tickets than that for one account means something else is looping.
const MAX_LIVE = 12;

async function issueTo(ctx: MutationCtx, userId: string, realm: string) {
  if (!REALM_RE.test(realm)) throw new ConvexError('Bad realm name.');
  const secret = process.env.WORLD_SECRET ?? '';
  if (secret.length < MIN_SECRET) throw new ConvexError('Accounts are not set up yet.');
  const now = Date.now();
  let live = 0;
  for (const t of await ctx.db.query('tickets').withIndex('by_user', (q) => q.eq('userId', userId)).take(MAX_LIVE * 4)) {
    if (t.expiresAt <= now) await ctx.db.delete(t._id);
    else live++;
  }
  if (live >= MAX_LIVE) throw new ConvexError('Too many tries. Wait a minute.');
  const exp = now + TICKET_SECONDS * 1000;
  const id = await ctx.db.insert('tickets', { userId, realm, expiresAt: exp });
  return signTicket({ id, uid: userId, realm, exp }, secret);
}

/** A signed-in browser asks for this just before it connects to a world server. */
export const issue = mutation({
  args: { realm: v.string() },
  handler: async (ctx, { realm }) => {
    const user = await currentUser(ctx);
    if (!user) throw new ConvexError('Sign in first.');
    return issueTo(ctx, user.id, realm);
  },
});

/** For the command line and tests: a ticket for any account, without a browser session. */
export const issueFor = internalMutation({
  args: { userId: v.string(), realm: v.string() },
  handler: (ctx, { userId, realm }) => issueTo(ctx, userId, realm),
});

/** Tickets nobody used. Run on a timer from crons.ts. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const old = await ctx.db.query('tickets').withIndex('by_expiry', (q) => q.lt('expiresAt', Date.now())).take(500);
    for (const t of old) await ctx.db.delete(t._id);
    return old.length;
  },
});
