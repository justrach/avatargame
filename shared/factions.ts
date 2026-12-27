/** Open banners shared by every realm. IDs cannot collide with generated guild IDs. */
export const FACTIONS = [
  {
    id: 'house:ember', name: 'Cinderwatch', tag: 'FIRE', col: 0, emblem: 'flame',
    motto: 'First through the fire.',
    doctrine: 'Hunt the Gloam and carry the spoils home.',
  },
  {
    id: 'house:tide', name: 'Tidekeepers', tag: 'TIDE', col: 4, emblem: 'wave',
    motto: 'Every wave returns.',
    doctrine: 'Hold the beacons and bank their tribute.',
  },
  {
    id: 'house:star', name: 'Starling Court', tag: 'STAR', col: 6, emblem: 'star',
    motto: 'Many sparks, one sky.',
    doctrine: 'Scout rival beacons and raid when their power fades.',
  },
] as const;

export const factionFor = (id: string) => FACTIONS.find((f) => f.id === id);
export const GUILD_CAP = 40;

/** The Lantern Drive is shared by starter factions and player-founded guilds. */
export const DRIVE_GOAL = 60;
export const DRIVE_RENOWN = 20;
export const DRIVE_GLOW = 25;
