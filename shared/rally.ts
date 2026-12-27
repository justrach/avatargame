import { FACTIONS } from './factions.ts';

export const PREVIEW_URL = 'https://wickwild-play.rachpradhan.workers.dev/';
export type Banner = (typeof FACTIONS)[number]['tag'];
export interface Rally {
  /** Time to beat, in whole milliseconds. */
  challenge?: number;
  /** UTC course date. Pinned so a shared score survives the midnight rollover. */
  rush?: string;
  score?: number;
  banner?: Banner;
}

const validTime = (ms: number) => Number.isInteger(ms) && ms >= 1000 && ms <= 3600000;
export const rallyTime = (ms: number) => (ms / 1000).toFixed(3).replace(/0$/, '') + 's';
export const rushDay = (date = new Date()) => date.toISOString().slice(0, 10);
const validDay = (day: string) => /^20\d\d-\d\d-\d\d$/.test(day)
  && Number.isFinite(Date.parse(day)) && rushDay(new Date(day)) === day;
const validScore = (score: number) => score > 0 && score < 100000 && score % 100 === 0;

/** Read only the public challenge fields. No account, room, or invite data. */
export function readRally(search: string): Rally {
  const params = new URLSearchParams(search);
  const times = params.getAll('challenge');
  const days = params.getAll('rush');
  const scores = params.getAll('score');
  const banners = params.getAll('banner');
  const value: Rally = {};
  if (times.length === 1 && /^[1-9]\d{3,6}$/.test(times[0]) && validTime(Number(times[0])))
    value.challenge = Number(times[0]);
  if (!times.length && days.length === 1) {
    if (days[0] === 'today') value.rush = rushDay();
    else if (validDay(days[0])) {
      value.rush = days[0];
      if (scores.length === 1 && /^[1-9]\d{2,4}$/.test(scores[0]) && validScore(Number(scores[0])))
        value.score = Number(scores[0]);
    }
  }
  const house = FACTIONS.find(f => f.tag === banners[0]);
  if (banners.length === 1 && house) value.banner = house.tag;
  return value;
}

/** A draft for the host or the browser's share sheet. Never sends anything. */
export function rallyDraft({ challenge, rush, score, banner }: Rally) {
  const url = new URL(PREVIEW_URL);
  const house = FACTIONS.find(f => f.tag === banner);
  if (rush !== undefined) {
    if (!validDay(rush) || challenge !== undefined) throw new Error('Choose one valid Spark Rush date.');
    url.searchParams.set('rush', rush);
  }
  if (score !== undefined) {
    if (!rush || !validScore(score)) throw new Error('Choose a Spark Rush score in hundreds.');
    url.searchParams.set('score', String(score));
  }
  if (challenge !== undefined) {
    if (!validTime(challenge)) throw new Error('Choose a time between 1 and 3600 seconds.');
    url.searchParams.set('challenge', String(challenge));
  }
  if (banner !== undefined) {
    if (!house) throw new Error('Unknown banner.');
    url.searchParams.set('banner', house.tag);
  }
  const title = 'Wickwild · ' + (rush ? 'Spark Rush' : house?.name ?? 'Combo School');
  const text = [
    house && `Fly the ${house.name} banner in Wickwild’s solo practice!`,
    challenge !== undefined && `Five stars in Combo School. Can you beat ${rallyTime(challenge)}?`,
    rush && (score ? `Can you beat ${score} points in Spark Rush? Same combos, same 45 seconds.` : 'Try the 45-second Spark Rush!'),
    !rush && !house && challenge === undefined && 'Try all five reactions in Wickwild’s Combo School!',
  ].filter(Boolean).join(' ');
  return { title, text, url: url.href };
}
