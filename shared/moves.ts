// Every element and move in the game. The server reads the numbers, the client
// reads the names, shapes and colours. Adding a move is mostly adding a row here.

export const EMBER = 0;
export const TIDE = 1;
export const STONE = 2;
export const GALE = 3;
export const VOLT = 4;

export interface ElementDef {
  key: string;
  name: string;
  color: number;
  deep: number; // darker companion colour
  pale: number; // hot core colour
  blurb: string;
}

export const ELEMENTS: ElementDef[] = [
  { key: 'ember', name: 'Ember', color: 0xff6b2c, deep: 0xb3261e, pale: 0xffd98a, blurb: 'Fast, greedy damage. Sets things alight and keeps them that way.' },
  { key: 'tide', name: 'Tide', color: 0x2fb8e6, deep: 0x14549c, pale: 0xc9f6ff, blurb: 'Pulls fights where you want them. The only element that heals others.' },
  { key: 'stone', name: 'Stone', color: 0xd99a3d, deep: 0x7a4a22, pale: 0xffe3ad, blurb: 'Slow and stubborn. Walls, armour and very heavy rocks.' },
  { key: 'gale', name: 'Gale', color: 0x7fe3b4, deep: 0x2c8c78, pale: 0xeafff4, blurb: 'Never where you aimed. Throws people off cliffs, then leaves.' },
  { key: 'volt', name: 'Volt', color: 0xa57bff, deep: 0x4b2bb0, pale: 0xf0e4ff, blurb: 'Bursts and blinks. Punishes anyone standing still, or wet.' },
];

export type MoveKind =
  | 'shot' | 'cone' | 'zone' | 'wave' | 'wall' | 'shield' | 'dash' | 'chain' | 'blink'
  // The fifth and sixth moves of each element. Each of these plays unlike the first four.
  | 'mark' | 'beam' | 'tether' | 'rally' | 'trap' | 'counter' | 'swap' | 'sentry' | 'recall';
export type Pose = 'jab' | 'push' | 'raise' | 'slam' | 'guard' | 'hold' | 'fling' | 'brace';

/** A second strike some moves set off later: a brand bursting, a trap closing, a counter landing. */
export interface Pop {
  dmg: number;
  radius: number;
  /** share of the damage that bystanders inside the radius take */
  splash?: number;
  burn?: number;
  slow?: number;
  root?: number;
  stun?: number;
  launch?: number;
}

export interface Move {
  name: string;
  desc: string;
  kind: MoveKind;
  pose: Pose;
  cd: number;
  cost: number;
  dmg: number;
  speed?: number;
  gravity?: number;
  radius?: number;
  range?: number;
  arc?: number; // half-angle in radians
  ttl?: number;
  delay?: number;
  aoe?: number;
  knock?: number; // negative pulls
  launch?: number;
  burn?: number; // seconds
  soak?: number;
  slow?: number;
  root?: number;
  stun?: number;
  heal?: number; // per second inside a zone
  dps?: number; // per second inside a zone
  shield?: number;
  jumps?: number;
  impulse?: [number, number]; // forward, up
  haste?: number;
  at?: 'self' | 'aim' | 'follow' | 'roll';
  residue?: { radius: number; ttl: number; dps: number; burn?: number };
  /** seconds a shot flies before it turns for home; it cuts through everything both ways */
  turn?: number;
  /** seconds a brand stays on its target */
  mark?: number;
  /** seconds a beam is held */
  channel?: number;
  /** seconds between pulses of a beam or a sentry */
  tick?: number;
  /** how far a tethered target may stray before the line drags it back */
  leash?: number;
  /** washes off burns, slows, roots, soaking and brands */
  cleanse?: boolean;
  /** how many of these one player may have out at once */
  max?: number;
  pop?: Pop;
}

export const MOVES: Move[][] = [
  [
    { name: 'Cinder', desc: 'Quick spark that leaves a small burn.', kind: 'shot', pose: 'jab', cd: 0.38, cost: 0, dmg: 9, speed: 40, radius: 0.55, ttl: 1.4, burn: 2 },
    { name: 'Bellows', desc: 'A wide gout of flame, close range.', kind: 'cone', pose: 'push', cd: 4, cost: 22, dmg: 20, range: 9, arc: 0.6, knock: 5, burn: 3.5 },
    { name: 'Kickflare', desc: 'Blast yourself forward and scorch the launch spot.', kind: 'dash', pose: 'slam', cd: 6, cost: 20, dmg: 14, aoe: 3.6, impulse: [23, 7], burn: 2 },
    { name: 'Kilnfall', desc: 'Lob a coal that bursts and leaves burning ground.', kind: 'shot', pose: 'raise', cd: 9, cost: 35, dmg: 30, speed: 26, gravity: 17, radius: 0.8, ttl: 4, aoe: 5, knock: 8, burn: 3, residue: { radius: 4.4, ttl: 5, dps: 8, burn: 1.5 } },
    { name: 'Brand', desc: 'Sear a mark onto one enemy. Your next Ember hit on them sets it off.', kind: 'mark', pose: 'jab', cd: 8, cost: 20, dmg: 6, speed: 46, radius: 0.6, ttl: 1.1, mark: 6, pop: { dmg: 24, radius: 4, splash: 0.5, burn: 2 } },
    { name: 'Whiteheat', desc: 'Hold a lance of white fire and sweep it. You can barely walk while it burns.', kind: 'beam', pose: 'hold', cd: 11, cost: 35, dmg: 4.5, range: 16, radius: 0.7, channel: 1.8, tick: 0.2, burn: 1.5 },
  ],
  [
    { name: 'Splash Lance', desc: 'A clean jet that soaks whatever it hits.', kind: 'shot', pose: 'jab', cd: 0.42, cost: 0, dmg: 8.5, speed: 38, radius: 0.55, ttl: 1.4, soak: 4 },
    { name: 'Undertow', desc: 'Drag everyone in front of you to your feet.', kind: 'cone', pose: 'push', cd: 6, cost: 22, dmg: 11, range: 14, arc: 0.45, knock: -17, soak: 5, slow: 1.8 },
    { name: 'Stillpool', desc: 'A calm pool that heals you and your guild.', kind: 'zone', pose: 'slam', cd: 13, cost: 30, dmg: 0, at: 'self', radius: 5, ttl: 5, heal: 10 },
    { name: 'Longbreaker', desc: 'Send a rolling wave that carries enemies with it.', kind: 'wave', pose: 'push', cd: 9, cost: 35, dmg: 27, speed: 18, radius: 4.2, ttl: 1.5, knock: 17, soak: 6 },
    { name: 'Moorline', desc: 'Lash a line of water to one enemy. If they run, it drags them back to you.', kind: 'tether', pose: 'fling', cd: 10, cost: 22, dmg: 8, range: 16, arc: 0.3, ttl: 4, leash: 7, dps: 3, soak: 4 },
    { name: 'Slackwater', desc: 'A moment of calm. You and nearby guildmates shed burns, slows and roots, mend a little and run lighter.', kind: 'rally', pose: 'raise', cd: 14, cost: 30, dmg: 0, radius: 9, heal: 16, haste: 4, cleanse: true },
  ],
  [
    { name: 'Cobble', desc: 'A heavy throw. Hits hard, drops with distance.', kind: 'shot', pose: 'jab', cd: 0.62, cost: 0, dmg: 14.5, speed: 34, gravity: 9, radius: 0.65, ttl: 2, knock: 3 },
    { name: 'Rampart', desc: 'Raise a wall that stops people and projectiles.', kind: 'wall', pose: 'raise', cd: 8, cost: 22, dmg: 0, ttl: 7, range: 4 },
    { name: 'Shellback', desc: 'Armour of slate soaks up damage.', kind: 'shield', pose: 'guard', cd: 12, cost: 25, dmg: 0, shield: 48, ttl: 6 },
    { name: 'Faultline', desc: 'Crack the ground and throw people skyward.', kind: 'wave', pose: 'slam', cd: 8, cost: 35, dmg: 30, speed: 24, radius: 2, ttl: 0.95, launch: 13, knock: 2 },
    { name: 'Deadfall', desc: 'Bury a trap where you stand. The first enemy across it is pinned and battered.', kind: 'trap', pose: 'slam', cd: 9, cost: 22, dmg: 0, delay: 0.9, ttl: 25, radius: 1.9, max: 2, pop: { dmg: 24, radius: 3.2, root: 1.5 } },
    { name: 'Grudge', desc: 'Brace for a second. The first hit is swallowed, and a spike comes up under whoever sent it.', kind: 'counter', pose: 'brace', cd: 10, cost: 25, dmg: 0, ttl: 1.1, range: 30, pop: { dmg: 26, radius: 2.2, launch: 9, stun: 0.6 } },
  ],
  [
    { name: 'Zephyr Cut', desc: 'Thin, fast blades of air.', kind: 'shot', pose: 'jab', cd: 0.26, cost: 0, dmg: 6.2, speed: 56, radius: 0.55, ttl: 1 },
    { name: 'Big Shove', desc: 'Exactly what it sounds like.', kind: 'cone', pose: 'push', cd: 5, cost: 20, dmg: 9, range: 11, arc: 0.65, knock: 27, launch: 5 },
    { name: 'Updraft', desc: 'Leap high. Hold jump to float down.', kind: 'dash', pose: 'raise', cd: 7, cost: 20, dmg: 5, aoe: 4, impulse: [5, 21], launch: 8, haste: 3 },
    { name: 'Whorl', desc: 'A wandering twister that drags people in.', kind: 'zone', pose: 'raise', cd: 11, cost: 35, dmg: 0, at: 'roll', speed: 7, radius: 4.2, ttl: 4.5, dps: 9, knock: -13 },
    { name: 'Swallowtail', desc: 'A wide blade that flies out, turns, and cuts again on its way home.', kind: 'shot', pose: 'fling', cd: 5, cost: 18, dmg: 13, speed: 46, radius: 1.1, turn: 0.6, ttl: 1.2, knock: 4 },
    { name: 'Tradewind', desc: 'Trade places with whoever you are looking at. Guildmates count.', kind: 'swap', pose: 'push', cd: 12, cost: 28, dmg: 8, range: 24, arc: 0.22, slow: 1.2 },
  ],
  [
    { name: 'Arc', desc: 'Snaps to a target near your aim, then jumps to another.', kind: 'chain', pose: 'jab', cd: 0.45, cost: 0, dmg: 8, range: 18, arc: 0.24, jumps: 1 },
    { name: 'Skyfork', desc: 'Mark the ground. A moment later, lightning.', kind: 'zone', pose: 'raise', cd: 6, cost: 28, dmg: 35, at: 'aim', range: 26, radius: 3.4, delay: 0.75, ttl: 0.05, stun: 0.3 },
    { name: 'Flicker', desc: 'Blink ten metres ahead.', kind: 'blink', pose: 'guard', cd: 7, cost: 22, dmg: 0, range: 10 },
    { name: 'Static Bloom', desc: 'Charge the air around you, then stun it all.', kind: 'zone', pose: 'guard', cd: 12, cost: 35, dmg: 19, at: 'follow', radius: 6.5, delay: 0.9, ttl: 0.05, stun: 1.1 },
    { name: 'Stormjar', desc: 'Set down a jar of bottled storm. It snaps at the nearest enemy until it runs dry.', kind: 'sentry', pose: 'slam', cd: 14, cost: 30, dmg: 5, range: 2, radius: 11, ttl: 8, tick: 0.9 },
    { name: 'Double Back', desc: 'Leave a spark where you stand. Cast again within six seconds to snap back to it.', kind: 'recall', pose: 'guard', cd: 12, cost: 20, dmg: 0, ttl: 6, pop: { dmg: 14, radius: 3.5, slow: 1 } },
  ],
];

export const SLOTS = 6;
/** Level at which each slot opens. The first four come with the element. */
export const SLOT_LEVELS = [1, 1, 1, 1, 3, 5];
export const CAST_ULT = 5;
export const CAST_DODGE = 6;
/** Casts 1 to 4 are the first four slots; 5 and 6 were already taken, so the newer slots follow them. */
export const castOf = (slot: number) => (slot < 4 ? slot + 1 : slot + 3);
export const slotOf = (cast: number) => (cast >= 1 && cast <= 4 ? cast - 1 : cast === 7 || cast === 8 ? cast - 3 : -1);
export const moveIndex = (el: number, slot: number) => el * SLOTS + slot;
export const moveAt = (index: number): Move => MOVES[Math.floor(index / SLOTS)][index % SLOTS];
/** Moves that leave the hand as a single aimed projectile. */
export const flies = (mv: Move) => mv.kind === 'shot' || mv.kind === 'mark';
/** Attack indices above this belong to creatures, not to MOVES. */
export const MOB_SPIT = 100;
export const MOB_SLAM = 101;
export const MOB_NOVA = 102;
export const MOB_CHARGE = 103;
export const MOB_LOB = 104;
export const MOB_SWEEP = 105;
export const MOB_MEND = 106;
export const MOB_DRAIN = 107;
export const MOB_ERUPT = 108;

export const DODGE = { cd: 1.9, cost: 14, impulse: 21, iframes: 0.28, perfectWindow: 0.14, perfectGlow: 12 };
export const OVERGLOW = { ttl: 9, cdMul: 0.38, dmgMul: 1.2 };
/** Walking speed while holding a beam, and while braced for a counter. */
export const CHANNEL_SPEED = 0.4;
export const BRACE_SPEED = 0.6;
/** A recall cannot be cast again for this long, so one press never does both halves. */
export const RECALL_LOCK = 0.6;

export const REACTIONS = ['', 'Conduct', 'Steamburst', 'Wildfire', 'Mired', 'Quench', 'Flare-up'] as const;
export const RX_CONDUCT = 1; // volt on soaked
export const RX_STEAM = 2; // ember on soaked
export const RX_WILDFIRE = 3; // gale on burning
export const RX_MIRED = 4; // stone on soaked
export const RX_QUENCH = 5; // tide on burning
export const RX_BRAND = 6; // ember on a target its caster branded

export const MAX_FOCUS = 100;
export const FOCUS_REGEN = 15;
export const MAX_LEVEL = 25;
export const maxHpAt = (level: number) => 140 + (level - 1) * 3;
export const dmgMulAt = (level: number) => 1 + (level - 1) * 0.01;
export const xpToNext = (level: number) => 50 + level * 35;
/** Level needed to take on your 2nd, 3rd, 4th and 5th element. */
export const ATTUNE_LEVELS = [1, 2, 4, 6, 8];
