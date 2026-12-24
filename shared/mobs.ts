// The Gloam: things that grew in the dark between lanterns.

export const GLOAMLING = 0;
export const SPITTER = 1;
export const HULK = 2;
export const NIGHTMAW = 3;
export const DUMMY = 4;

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
}

export const MOBS: MobDef[] = [
  { name: 'Gloamling', hp: 34, dmg: 9, speed: 6.4, radius: 0.7, height: 1.3, xp: 14, aggro: 17, heavy: 1 },
  { name: 'Mirespit', hp: 28, dmg: 10, speed: 5, radius: 0.7, height: 1.6, xp: 18, aggro: 24, heavy: 1 },
  { name: 'Hulk', hp: 190, dmg: 24, speed: 4.4, radius: 1.5, height: 3.2, xp: 75, aggro: 20, heavy: 0.35 },
  { name: 'Nightmaw', hp: 1100, dmg: 30, speed: 4.8, radius: 2.8, height: 6, xp: 260, aggro: 45, heavy: 0.04 },
  { name: 'Straw Wick', hp: 200, dmg: 0, speed: 0, radius: 0.6, height: 1.9, xp: 0, aggro: 0, heavy: 0 },
];

// Creature animation codes carried by the 'a' event
export const ACT_LUNGE = 1;
export const ACT_SPIT = 2;
export const ACT_SLAM = 3;
export const ACT_NOVA = 4;

export const SLAM_WINDUP = 0.9;
export const rankHp = (rank: number) => 1 + rank * 0.28;
export const rankDmg = (rank: number) => 1 + rank * 0.14;
export const rankAt = (x: number, z: number) => Math.min(9, Math.floor(Math.hypot(x, z) / 380));
