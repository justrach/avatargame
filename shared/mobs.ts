// The Gloam: things that grew in the dark between lanterns.

export const GLOAMLING = 0;
export const SPITTER = 1;
export const HULK = 2;
export const NIGHTMAW = 3;
export const DUMMY = 4;
export const KNOT = 5; // bursts into Knotlings
export const KNOTLING = 6;
export const GLASSHORN = 7; // lines up a charge, then commits to it
export const UNDERLURK = 8; // waits buried until something walks over it
export const MENDMOTH = 9; // heals and shields the others
export const RIMEBACK = 10; // lobs shards at where you are going
export const WICKEATER = 11; // elite that comes for the beacons

export interface MobDef {
  name: string;
  hp: number;
  dmg: number;
  speed: number;
  radius: number;
  height: number;
  xp: number;
  aggro: number;
  heavy: number; // knockback multiplier
  /** Announced to everyone nearby and shown on the boss bar instead of a nameplate. */
  boss?: boolean;
}

export const MOBS: MobDef[] = [
  { name: 'Gloamling', hp: 34, dmg: 9, speed: 6.4, radius: 0.7, height: 1.3, xp: 14, aggro: 17, heavy: 1 },
  { name: 'Mirespit', hp: 28, dmg: 10, speed: 5, radius: 0.7, height: 1.6, xp: 18, aggro: 24, heavy: 1 },
  { name: 'Hulk', hp: 190, dmg: 24, speed: 4.4, radius: 1.5, height: 3.2, xp: 75, aggro: 20, heavy: 0.35 },
  { name: 'Nightmaw', hp: 1100, dmg: 30, speed: 4.8, radius: 2.8, height: 6, xp: 260, aggro: 45, heavy: 0.04, boss: true },
  { name: 'Straw Wick', hp: 200, dmg: 0, speed: 0, radius: 0.6, height: 1.9, xp: 0, aggro: 0, heavy: 0 },
  { name: 'Gloamknot', hp: 60, dmg: 12, speed: 4.6, radius: 0.95, height: 1.7, xp: 16, aggro: 17, heavy: 0.7 },
  { name: 'Knotling', hp: 14, dmg: 5, speed: 7.6, radius: 0.42, height: 0.8, xp: 4, aggro: 20, heavy: 1.3 },
  { name: 'Glasshorn', hp: 78, dmg: 21, speed: 5.2, radius: 0.95, height: 1.5, xp: 30, aggro: 26, heavy: 0.5 },
  // Its aggro is how close you must come before it springs; once up, it chases for twice that.
  { name: 'Underlurk', hp: 58, dmg: 15, speed: 7.2, radius: 0.85, height: 1.1, xp: 26, aggro: 7, heavy: 0.9 },
  { name: 'Mendmoth', hp: 30, dmg: 0, speed: 6.2, radius: 0.6, height: 2.7, xp: 22, aggro: 22, heavy: 1.2 },
  { name: 'Rimeback', hp: 62, dmg: 17, speed: 3.6, radius: 1, height: 1.5, xp: 28, aggro: 28, heavy: 0.55 },
  { name: 'Wickeater', hp: 560, dmg: 22, speed: 5.4, radius: 1.2, height: 3.8, xp: 190, aggro: 34, heavy: 0.12, boss: true },
];

// Creature animation codes carried by the 'a' event
export const ACT_LUNGE = 1;
export const ACT_SPIT = 2;
export const ACT_SLAM = 3;
export const ACT_NOVA = 4;
export const ACT_CHARGE = 5; // lowering the horn
export const ACT_RUSH = 6; // the charge itself
export const ACT_DAZE = 7; // ran into something solid
export const ACT_ERUPT = 8;
export const ACT_BURY = 9;
export const ACT_MEND = 10;
export const ACT_LOB = 11;
export const ACT_SWEEP = 12;
export const ACT_DRAIN = 13;
export const ACT_CALL = 14;

export const SLAM_WINDUP = 0.9;
// How long each dangerous attack shows on the ground before it lands.
export const CHARGE_WINDUP = 0.9;
export const CHARGE_LENGTH = 17;
export const CHARGE_SPEED = 22;
export const ERUPT_WINDUP = 0.55;
export const ERUPT_RADIUS = 3.2;
export const MEND_WINDUP = 0.9;
export const LOB_DELAY = 1.15;
export const SWEEP_WINDUP = 0.85;
export const SWEEP_RANGE = 8.5;
export const SWEEP_ARC = 0.8; // half-angle in radians

export const rankHp = (rank: number) => 1 + rank * 0.28;
export const rankDmg = (rank: number) => 1 + rank * 0.14;
export const rankAt = (x: number, z: number) => Math.min(9, Math.floor(Math.hypot(x, z) / 380));
