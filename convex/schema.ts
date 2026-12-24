import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

// Who a person is (email, Google link, sessions) lives in the Better Auth component.
// These tables are what the game keeps for them. `userId` is the Better Auth user id.

export const look = v.object({ c: v.number(), h: v.number() });

/** The part of a character the world server sends on every save. Mirrors CloudCharacter in shared/account.ts. */
export const characterFields = {
  pid: v.string(),
  name: v.string(),
  look,
  el: v.number(),
  /** bitmask of learned elements */
  att: v.number(),
  lvl: v.number(),
  xp: v.number(),
  kills: v.number(),
  deaths: v.number(),
  wins: v.number(),
  /** JSON of fields the game added after this table was written, so nothing is lost on the way through */
  extra: v.optional(v.string()),
};

export const guildFields = {
  gid: v.string(),
  name: v.string(),
  tag: v.string(),
  col: v.number(),
  score: v.number(),
  /** pid of the character who leads it */
  leader: v.string(),
};

export default defineSchema({
  profiles: defineTable({
    userId: v.string(),
    name: v.string(),
    createdAt: v.number(),
    seenAt: v.number(),
  }).index('by_user', ['userId']),

  // One per account per realm. Written only by that realm's world server.
  characters: defineTable({
    userId: v.string(),
    realm: v.string(),
    ...characterFields,
    /** Guild membership: the guild this character belongs to in its realm, if any. */
    guildId: v.optional(v.id('guilds')),
    /** Save counter from the world server. A save is applied only when it is newer. */
    rev: v.number(),
    savedAt: v.number(),
  })
    .index('by_user_realm', ['userId', 'realm'])
    // Leaderboard order: most kills first, level breaks ties.
    .index('by_realm_kills', ['realm', 'kills', 'lvl'])
    .index('by_guild', ['guildId']),

  // Guilds that have at least one account member. The world server owns the rules; this is a copy.
  guilds: defineTable({
    realm: v.string(),
    ...guildFields,
    savedAt: v.number(),
  }).index('by_realm_gid', ['realm', 'gid']),

  // A row per unspent join ticket. Using a ticket deletes its row, so each works once.
  tickets: defineTable({
    userId: v.string(),
    realm: v.string(),
    expiresAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_expiry', ['expiresAt']),
});
