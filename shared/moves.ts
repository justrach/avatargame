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

export type MoveKind = 'shot' | 'cone' | 'zone' | 'wave' | 'wall' | 'shield' | 'dash' | 'chain' | 'blink';
export type Pose = 'jab' | 'push' | 'raise' | 'slam' | 'guard';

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
}

export const MOVES: Move[][] = [
  [
    { name: 'Cinder', desc: 'Quick spark that leaves a small burn.', kind: 'shot', pose: 'jab', cd: 0.38, cost: 0, dmg: 9, speed: 40, radius: 0.55, ttl: 1.4, burn: 2 },
    { name: 'Bellows', desc: 'A wide gout of flame, close range.', kind: 'cone', pose: 'push', cd: 4, cost: 22, dmg: 20, range: 9, arc: 0.6, knock: 5, burn: 3.5 },
    { name: 'Kickflare', desc: 'Blast yourself forward and scorch the launch spot.', kind: 'dash', pose: 'slam', cd: 6, cost: 20, dmg: 14, aoe: 3.6, impulse: [23, 7], burn: 2 },
    { name: 'Kilnfall', desc: 'Lob a coal that bursts and leaves burning ground.', kind: 'shot', pose: 'raise', cd: 9, cost: 35, dmg: 30, speed: 26, gravity: 17, radius: 0.8, ttl: 4, aoe: 5, knock: 8, burn: 3, residue: { radius: 4.4, ttl: 5, dps: 8, burn: 1.5 } },
  ],
  [
    { name: 'Splash Lance', desc: 'A clean jet that soaks whatever it hits.', kind: 'shot', pose: 'jab', cd: 0.42, cost: 0, dmg: 8.5, speed: 38, radius: 0.55, ttl: 1.4, soak: 4 },
    { name: 'Undertow', desc: 'Drag everyone in front of you to your feet.', kind: 'cone', pose: 'push', cd: 6, cost: 22, dmg: 11, range: 14, arc: 0.45, knock: -17, soak: 5, slow: 1.8 },
    { name: 'Stillpool', desc: 'A calm pool that heals you and your guild.', kind: 'zone', pose: 'slam', cd: 13, cost: 30, dmg: 0, at: 'self', radius: 5, ttl: 5, heal: 10 },
    { name: 'Longbreaker', desc: 'Send a rolling wave that carries enemies with it.', kind: 'wave', pose: 'push', cd: 9, cost: 35, dmg: 27, speed: 18, radius: 4.2, ttl: 1.5, knock: 17, soak: 6 },
  ],
  [
    { name: 'Cobble', desc: 'A heavy throw. Hits hard, drops with distance.', kind: 'shot', pose: 'jab', cd: 0.62, cost: 0, dmg: 14.5, speed: 34, gravity: 9, radius: 0.65, ttl: 2, knock: 3 },
    { name: 'Rampart', desc: 'Raise a wall that stops people and projectiles.', kind: 'wall', pose: 'raise', cd: 8, cost: 22, dmg: 0, ttl: 7, range: 4 },
    { name: 'Shellback', desc: 'Armour of slate soaks up damage.', kind: 'shield', pose: 'guard', cd: 12, cost: 25, dmg: 0, shield: 48, ttl: 6 },
    { name: 'Faultline', desc: 'Crack the ground and throw people skyward.', kind: 'wave', pose: 'slam', cd: 8, cost: 35, dmg: 30, speed: 24, radius: 2, ttl: 0.95, launch: 13, knock: 2 },
  ],
  [
    { name: 'Zephyr Cut', desc: 'Thin, fast blades of air.', kind: 'shot', pose: 'jab', cd: 0.26, cost: 0, dmg: 6.2, speed: 56, radius: 0.55, ttl: 1 },
    { name: 'Big Shove', desc: 'Exactly what it sounds like.', kind: 'cone', pose: 'push', cd: 5, cost: 20, dmg: 9, range: 11, arc: 0.65, knock: 27, launch: 5 },
    { name: 'Updraft', desc: 'Leap high. Hold jump to float down.', kind: 'dash', pose: 'raise', cd: 7, cost: 20, dmg: 5, aoe: 4, impulse: [5, 21], launch: 8, haste: 3 },
    { name: 'Whorl', desc: 'A wandering twister that drags people in.', kind: 'zone', pose: 'raise', cd: 11, cost: 35, dmg: 0, at: 'roll', speed: 7, radius: 4.2, ttl: 4.5, dps: 9, knock: -13 },
  ],
  [
    { name: 'Arc', desc: 'Snaps to a target near your aim, then jumps to another.', kind: 'chain', pose: 'jab', cd: 0.45, cost: 0, dmg: 8, range: 18, arc: 0.24, jumps: 1 },
    { name: 'Skyfork', desc: 'Mark the ground. A moment later, lightning.', kind: 'zone', pose: 'raise', cd: 6, cost: 28, dmg: 35, at: 'aim', range: 26, radius: 3.4, delay: 0.75, ttl: 0.05, stun: 0.3 },
    { name: 'Flicker', desc: 'Blink ten metres ahead.', kind: 'blink', pose: 'guard', cd: 7, cost: 22, dmg: 0, range: 10 },
    { name: 'Static Bloom', desc: 'Charge the air around you, then stun it all.', kind: 'zone', pose: 'guard', cd: 12, cost: 35, dmg: 19, at: 'follow', radius: 6.5, delay: 0.9, ttl: 0.05, stun: 1.1 },
  ],
];

export const SLOTS = 4;
export const CAST_ULT = 5;
export const CAST_DODGE = 6;
export const moveIndex = (el: number, slot: number) => el * SLOTS + slot;
export const moveAt = (index: number): Move => MOVES[Math.floor(index / SLOTS)][index % SLOTS];
/** Attack indices above this belong to creatures, not to MOVES. */
export const MOB_SPIT = 100;
export const MOB_SLAM = 101;
export const MOB_NOVA = 102;

export const DODGE = { cd: 1.9, cost: 14, impulse: 21, iframes: 0.28 };
export const OVERGLOW = { ttl: 9, cdMul: 0.38, dmgMul: 1.2 };

export const REACTIONS = ['', 'Conduct', 'Steamburst', 'Wildfire', 'Mired', 'Quench'] as const;
export const RX_CONDUCT = 1; // volt on soaked
export const RX_STEAM = 2; // ember on soaked
export const RX_WILDFIRE = 3; // gale on burning
export const RX_MIRED = 4; // stone on soaked
export const RX_QUENCH = 5; // tide on burning

export const MAX_FOCUS = 100;
export const FOCUS_REGEN = 15;
export const MAX_LEVEL = 25;
export const maxHpAt = (level: number) => 140 + (level - 1) * 3;
export const dmgMulAt = (level: number) => 1 + (level - 1) * 0.01;
export const xpToNext = (level: number) => 50 + level * 35;
/** Level needed to take on your 2nd, 3rd, 4th and 5th element. */
export const ATTUNE_LEVELS = [1, 2, 4, 6, 8];
