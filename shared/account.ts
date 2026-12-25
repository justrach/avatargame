import type { Look } from './protocol.ts';

// What the world server and the account database (Convex) say to each other, and the
// ticket a signed-in player carries from one to the other. Used by both sides.

export const REALM_RE = /^[a-z0-9-]{1,24}$/;
export const TICKET_SECONDS = 60;
/** Characters per save request. The database side enforces it, the world server batches to it. */
export const SAVE_BATCH = 40;

/** A character as the database keeps it. `extra` is JSON for fields added to the game later. */
export interface CloudCharacter {
  pid: string;
  name: string;
  look: Look;
  el: number;
  /** bitmask of the elements this character has learned */
  att: number;
  lvl: number;
  xp: number;
  kills: number;
  deaths: number;
  wins: number;
  extra?: string;
}

export interface CloudGuild {
  gid: string;
  name: string;
  tag: string;
  col: number;
  score: number;
  /** pid of the character who leads it */
  leader: string;
  vault?: number;
  power?: number;
  beacons?: number;
  raidable?: boolean;
  home?: string;
  allies?: string[];
  enemies?: string[];
}

export type FactionEventKind = 'raid' | 'combat_log' | 'ally' | 'enemy' | 'deposit';

export interface FactionEventRequest {
  realm: string;
  kind: FactionEventKind;
  summary: string;
  guildTag?: string;
  amount?: number;
}

export interface JoinReply {
  userId: string;
  /** null when this account has never played in the realm. `rev` counts saves; `gid` is '' outside a guild. */
  character: (CloudCharacter & { rev: number; gid: string }) | null;
}

export interface SaveItem {
  userId: string;
  /** Goes up with every save. The database ignores anything that is not newer than what it has. */
  rev: number;
  character: CloudCharacter;
  guild: CloudGuild | null;
}

export interface SaveRequest {
  realm: string;
  saves: SaveItem[];
}

// ---------------------------------------------------------------------- tickets
//
// A ticket says "this account may enter this realm until this time". Convex signs it for
// a signed-in browser, the browser hands it to the world server, and the world server
// asks Convex whether it is real. The browser can read a ticket but cannot make one.

export interface TicketClaims {
  /** the database row behind this ticket, deleted when it is used */
  id: string;
  uid: string;
  realm: string;
  /** milliseconds since 1970 */
  exp: number;
}

export type TicketCheck = { ok: true; claims: TicketClaims } | { ok: false; why: 'shape' | 'forged' | 'expired' | 'realm' };

const enc = new TextEncoder();
const dec = new TextDecoder();

const toB64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** Shared secrets shorter than this are treated as not set, so an empty one can never sign anything. */
export const MIN_SECRET = 32;

// The prefix keeps ticket signatures apart from any other use of the same secret.
const hmacKey = (secret: string) =>
  crypto.subtle.importKey('raw', enc.encode(`wickwild ticket v1\n${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

export async function signTicket(c: TicketClaims, secret: string): Promise<string> {
  if (secret.length < MIN_SECRET) throw new Error('The ticket secret is not set.');
  const body = toB64u(enc.encode(JSON.stringify([c.id, c.uid, c.realm, c.exp])));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body));
  return `${body}.${toB64u(new Uint8Array(sig))}`;
}

/** Checks the signature first, so nothing inside a ticket is believed until it is known to be ours. */
export async function readTicket(ticket: unknown, secret: string, realm: string, now: number): Promise<TicketCheck> {
  if (secret.length < MIN_SECRET) return { ok: false, why: 'forged' };
  if (typeof ticket !== 'string' || ticket.length > 512) return { ok: false, why: 'shape' };
  const [body, sig, more] = ticket.split('.');
  if (!body || !sig || more !== undefined) return { ok: false, why: 'shape' };
  let good = false;
  try {
    good = await crypto.subtle.verify('HMAC', await hmacKey(secret), fromB64u(sig), enc.encode(body));
  } catch {
    return { ok: false, why: 'shape' };
  }
  if (!good) return { ok: false, why: 'forged' };
  let c: unknown;
  try {
    c = JSON.parse(dec.decode(fromB64u(body)));
  } catch {
    return { ok: false, why: 'shape' };
  }
  if (!Array.isArray(c) || c.length !== 4) return { ok: false, why: 'shape' };
  const [id, uid, r, exp] = c;
  if (typeof id !== 'string' || typeof uid !== 'string' || typeof r !== 'string' || typeof exp !== 'number') return { ok: false, why: 'shape' };
  if (r !== realm) return { ok: false, why: 'realm' };
  if (!(exp > now)) return { ok: false, why: 'expired' };
  return { ok: true, claims: { id, uid, realm: r, exp } };
}

/** Compares two secrets without stopping at the first different character. */
export async function sameSecret(given: string, real: string): Promise<boolean> {
  const [a, b] = await Promise.all([given, real].map(async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))));
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
