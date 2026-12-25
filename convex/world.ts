import { v } from 'convex/values';
import { REALM_RE, SAVE_BATCH, type JoinReply } from '../shared/account.ts';
import type { Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { characterFields, guildFields } from './schema.ts';

// Only the world server reaches these, through the HTTP routes in http.ts that check the
// shared secret. Nothing here is callable from a browser.

/**
 * Spend a ticket and hand back the account's character for that realm.
 * The caller has already checked the ticket's signature and expiry. Null means the
 * ticket was used before, or its row does not say what the ticket says.
 */
export const join = internalMutation({
  args: { ticketId: v.string(), userId: v.string(), realm: v.string() },
  handler: async (ctx, { ticketId, userId, realm }): Promise<JoinReply | null> => {
    const id = ctx.db.normalizeId('tickets', ticketId);
    const ticket = id && (await ctx.db.get(id));
    if (!ticket || ticket.userId !== userId || ticket.realm !== realm || ticket.expiresAt <= Date.now()) return null;
    await ctx.db.delete(ticket._id);

    const c = await ctx.db.query('characters').withIndex('by_user_realm', (q) => q.eq('userId', userId).eq('realm', realm)).unique();
    if (!c) return { userId, character: null };
    const guild = c.guildId && (await ctx.db.get(c.guildId));
    return {
      userId,
      character: {
        pid: c.pid, name: c.name, look: c.look, el: c.el, att: c.att, lvl: c.lvl, xp: c.xp,
        kills: c.kills, deaths: c.deaths, wins: c.wins, extra: c.extra, rev: c.rev, gid: guild ? guild.gid : '',
      },
    };
  },
});

/** A guild with no account members left has nobody to show it to. */
async function dropIfEmpty(ctx: MutationCtx, guildId: Id<'guilds'>) {
  const anyone = await ctx.db.query('characters').withIndex('by_guild', (q) => q.eq('guildId', guildId)).first();
  if (!anyone) await ctx.db.delete(guildId);
}

/**
 * Store what the world server knows. Each item carries a save counter, and anything
 * that is not newer than the stored copy is skipped, so a retried or late request
 * can never roll a character back.
 */
export const save = internalMutation({
  args: {
    realm: v.string(),
    saves: v.array(v.object({
      userId: v.string(),
      rev: v.number(),
      character: v.object(characterFields),
      guild: v.union(v.null(), v.object(guildFields)),
    })),
  },
  handler: async (ctx, { realm, saves }) => {
    if (!REALM_RE.test(realm) || saves.length > SAVE_BATCH) throw new Error('Bad save request.');
    const now = Date.now();
    let written = 0;
    for (const s of saves) {
      const old = await ctx.db.query('characters').withIndex('by_user_realm', (q) => q.eq('userId', s.userId).eq('realm', realm)).unique();
      if (old && old.rev >= s.rev) continue;

      let guildId: Id<'guilds'> | undefined;
      if (s.guild) {
        const g = await ctx.db.query('guilds').withIndex('by_realm_gid', (q) => q.eq('realm', realm).eq('gid', s.guild!.gid)).unique();
        if (g) await ctx.db.patch(g._id, { ...s.guild, savedAt: now });
        guildId = g?._id ?? (await ctx.db.insert('guilds', { realm, ...s.guild, savedAt: now }));
      }

      const doc = { userId: s.userId, realm, ...s.character, guildId, rev: s.rev, savedAt: now };
      if (old) await ctx.db.replace(old._id, doc);
      else await ctx.db.insert('characters', doc);
      if (old?.guildId && old.guildId !== guildId) await dropIfEmpty(ctx, old.guildId);
      written++;
    }
    return { written };
  },
});

/** Remove everything the game keeps for one account. For support requests and for cleaning up after tests. */
export const purge = internalMutation({
  args: { userId: v.string() },
  handler: async (ctx, { userId }) => {
    let removed = 0;
    for (const c of await ctx.db.query('characters').withIndex('by_user_realm', (q) => q.eq('userId', userId)).collect()) {
      await ctx.db.delete(c._id);
      if (c.guildId) await dropIfEmpty(ctx, c.guildId);
      removed++;
    }
    for (const t of await ctx.db.query('tickets').withIndex('by_user', (q) => q.eq('userId', userId)).collect()) {
      await ctx.db.delete(t._id);
      removed++;
    }
    for (const p of await ctx.db.query('profiles').withIndex('by_user', (q) => q.eq('userId', userId)).collect()) {
      await ctx.db.delete(p._id);
      removed++;
    }
    return { removed };
  },
});

/** Record a notable Factions event from the world server and prune old entries beyond 200 per realm. */
export const recordEvent = internalMutation({
  args: {
    realm: v.string(),
    kind: v.string(),
    summary: v.string(),
    guildTag: v.optional(v.string()),
    amount: v.optional(v.number()),
  },
  handler: async (ctx, { realm, kind, summary, guildTag, amount }) => {
    if (!REALM_RE.test(realm)) throw new Error('Bad realm.');
    const safeSummary = summary.trim().slice(0, 200);
    if (!safeSummary) return { ok: false };
    await ctx.db.insert('factionEvents', {
      realm,
      kind: kind.slice(0, 24),
      summary: safeSummary,
      guildTag: guildTag?.slice(0, 4),
      amount,
      at: Date.now(),
    });
    const rows = await ctx.db.query('factionEvents').withIndex('by_realm_at', (q) => q.eq('realm', realm)).order('desc').collect();
    for (const old of rows.slice(200)) await ctx.db.delete(old._id);
    return { ok: true };
  },
});
