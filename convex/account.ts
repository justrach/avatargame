import { v } from 'convex/values';
import { REALM_RE } from '../shared/account.ts';
import { mutation, query } from './_generated/server';
import { currentUser, googleReady } from './auth.ts';

/** What the title screen needs before anyone signs in. Never reveals the credentials themselves. */
export const config = query({
  args: {},
  handler: async () => ({ google: googleReady() }),
});

/**
 * Called by a signed-in browser when the page loads: makes sure the profile exists and
 * returns this account's character in the given realm, if it has one.
 */
export const enter = mutation({
  args: { realm: v.string() },
  handler: async (ctx, { realm }) => {
    const user = await currentUser(ctx);
    if (!user) return null;
    const now = Date.now();
    const profile = await ctx.db.query('profiles').withIndex('by_user', (q) => q.eq('userId', user.id)).unique();
    if (!profile) await ctx.db.insert('profiles', { userId: user.id, name: user.name, createdAt: now, seenAt: now });
    else await ctx.db.patch(profile._id, { name: user.name, seenAt: now });

    const c = REALM_RE.test(realm)
      ? await ctx.db.query('characters').withIndex('by_user_realm', (q) => q.eq('userId', user.id).eq('realm', realm)).unique()
      : null;
    return {
      name: user.name,
      character: c && { name: c.name, el: c.el, look: c.look, lvl: c.lvl },
    };
  },
});
