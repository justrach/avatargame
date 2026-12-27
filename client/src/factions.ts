import { DRIVE_GLOW, DRIVE_GOAL, DRIVE_RENOWN, FACTIONS, factionFor, GUILD_CAP } from '../../shared/factions.ts';
import { GUILD_COLORS, type GuildSummary, type GuildView } from '../../shared/protocol.ts';
import { css, h } from './dom.ts';
import { FACTION_BRIEFS, FACTION_LINES } from './faction-lines.ts';
import './factions.css';

type House = (typeof FACTIONS)[number];

// Two pieces of foil on a stitched shield. Player-founded guilds wear the
// Hearth's lantern in their own colours.
const sigils: Record<House['emblem'] | 'lantern', [string, string]> = {
  flame: [
    'M60 90C27 80 32 56 46 43Q45 56 52 57C46 42 63 37 60 23C73 30 80 50 73 57Q81 53 81 45C91 65 82 82 60 90Z',
    'M60 90Q43 79 51 65L55 71Q62 66 61 52C73 64 76 79 60 90Z',
  ],
  wave: [
    'M31 70C50 71 43 39 68 39Q84 39 87 56Q80 50 77 55Q73 51 69 56Q66 54 64 58C61 69 76 72 87 64Q76 85 59 75Q51 69 45 74Q36 77 31 70ZM45 78Q52 74 60 80Q68 85 78 80Q67 91 56 84Z',
    'M36 72Q46 73 53 56Q61 40 78 46Q65 43 57 60Q51 72 36 72ZM48 28L51 36L58 39L51 42L48 50L45 42L38 39L45 36ZM70 27L73 31L70 35L67 31Z',
  ],
  star: [
    'M60 23L66 48L78 52L66 57L60 82L54 57L42 52L54 48ZM49 47L35 42L27 32L45 39ZM71 47L85 42L93 32L75 39ZM49 61L35 65L28 55L44 57ZM71 61L85 65L92 55L76 57Z',
    'M60 23V52L78 52L66 48ZM60 82V52H42L54 57ZM47 66L52 69L42 78L39 70ZM73 66L68 69L78 78L81 70ZM60 85L63 89L60 94L57 89Z',
  ],
  lantern: [
    'M46 42L52 29H68L74 42L85 50H35ZM43 54H77L74 77H46ZM46 81H74L60 90Z',
    'M52 42L55 34H65L68 42ZM60 56L66 66L60 75L54 66Z',
  ],
};

export function crest(house?: House) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 120 116');
  svg.setAttribute('class', 'faction-crest');
  svg.setAttribute('aria-hidden', 'true');
  const path = (d: string, fill: string) => {
    const p = document.createElementNS(svg.namespaceURI, 'path');
    p.setAttribute('d', d);
    p.setAttribute('fill', fill);
    svg.append(p);
  };
  const [shape, inset] = sigils[house?.emblem ?? 'lantern'];
  path('M12 22L60 6L108 22L100 76L60 112L20 76Z', '#ffd67a');
  path('M16 25L60 10L104 25L96 74L60 107L24 74Z', 'var(--c)');
  path('M60 10L104 25L96 74L60 107Z', '#22142955');
  path('M23 30L60 16L97 30L89 71L60 99L31 71Z', 'var(--cloth)');
  path(shape, '#fff5d7');
  path(inset, house ? '#ffbe49' : 'var(--cloth)');
  path('M60 0L67 10L60 20L53 10ZM60 96L65 103L60 110L55 103ZM11 39L14 47L21 51L14 54L11 63L8 54L1 51L8 47ZM109 39L112 47L119 51L112 54L109 63L106 54L99 51L106 47Z', '#ffd67a');
  return svg;
}

export function banner(col: number, house?: House) {
  return { class: 'faction-banner ' + (house?.emblem ?? 'lantern'), c: css(GUILD_COLORS[col]) };
}

export function recruitment(guilds: GuildSummary[], enlist: (id: string) => void) {
  return h('div', { class: 'faction-deck' }, ...FACTIONS.map((house) => {
    const guild = guilds.find((g) => g.id === house.id);
    const size = guild?.size ?? 0;
    const full = size >= GUILD_CAP;
    return h('button', {
      ...banner(house.col, house), type: 'button', disabled: full,
      'aria-label': (full ? 'Full · ' : 'Join ') + house.name,
      'aria-describedby': house.id, onclick: () => enlist(house.id),
    },
    crest(house),
    h('span', { id: house.id, class: 'faction-info' },
      h('strong', {}, house.name),
      h('span', { class: 'faction-line' }, FACTION_LINES[house.tag] || house.motto),
      h('span', { class: 'faction-doctrine' }, house.doctrine),
      h('span', { class: 'faction-roll' }, size ? `${size}/${GUILD_CAP} Wicks · ${guild?.beacons} lit` : 'Be the first to fly this flag')),
    h('span', { class: 'faction-join' }, full ? 'Full' : 'Join ' + house.tag));
  }));
}

export function factionHeader(g: GuildView) {
  const house = factionFor(g.id);
  return h('header', banner(g.col, house), crest(house),
    h('div', {},
      h('span', { class: 'faction-roll' }, `${g.tag} · ${house ? 'Faction' : g.open ? 'Open guild' : 'Invite only'}`),
      h('h2', {}, g.name),
      house && h('span', { class: 'faction-line' }, FACTION_LINES[house.tag] || house.motto),
      house && h('p', {}, FACTION_BRIEFS[house.tag] || house.doctrine)));
}

function driveMeter(g: GuildView) {
  const progress = (g.drive ?? 0) % DRIVE_GOAL;
  return h('div', { class: 'drive-meter' },
    h('span', {}, `${progress} / ${DRIVE_GOAL}`),
    h('progress', { value: progress, max: DRIVE_GOAL, 'aria-label': 'Lantern Drive spoils' }));
}

export function factionBadge(g: GuildView) {
  const house = factionFor(g.id);
  if (g.drive === undefined) return h('div', banner(g.col, house), crest(house), h('strong', {}, g.tag));
  return h('div', banner(g.col, house), crest(house), h('div', {}, h('strong', {}, g.tag + ' · Drive'), driveMeter(g)));
}

export function lanternDrive(g: GuildView, carried: number, deposit: () => void) {
  const button = h('button', { class: 'btn hot', disabled: carried <= 0, onclick: deposit }, `Deposit spoils (${carried})`);
  if (g.drive === undefined) return button;
  const round = Math.floor(g.drive / DRIVE_GOAL) + 1;
  return h('section', { class: 'faction-drive' },
    h('div', { class: 'drive-heading' }, h('h3', {}, 'Lantern Drive · ' + round), driveMeter(g)),
    h('div', { class: 'drive-body' },
      h('p', {}, 'Bank spoils together at the Hearth or a beacon you hold. Each full bar earns ',
        h('b', {}, '+' + DRIVE_RENOWN + ' renown'), ' and up to ', h('b', {}, '+' + DRIVE_GLOW + ' Glow'), ' for each living teammate online outside a duel.'),
      button));
}
