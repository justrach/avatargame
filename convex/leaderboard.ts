import { v } from 'convex/values';
import { REALM_RE } from '../shared/account.ts';
import { query } from './_generated/server';

/** The top account characters in a realm: most kills first, level breaks ties. Guests are not listed. */
export const top = query({
  args: { realm: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { realm, limit }) => {
    if (!REALM_RE.test(realm)) return [];
    const n = Math.min(50, Math.max(1, Math.floor(limit ?? 12)));
    const rows = await ctx.db.query('characters').withIndex('by_realm_kills', (q) => q.eq('realm', realm)).order('desc').take(n);
    return Promise.all(rows.map(async (c) => {
      const g = c.guildId && (await ctx.db.get(c.guildId));
      return { name: c.name, lvl: c.lvl, kills: c.kills, wins: c.wins, el: c.el, tag: g ? g.tag : '' };
    }));
  },
});
