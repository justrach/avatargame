import calendar from './moons.json' with { type: 'json' };

const phases = Object.entries(calendar);

/** The whole UTC day of a transition gets the new phase, so every run that day agrees.
 * 0 new moon, 1 first quarter, 2 full moon, 3 last quarter. */
export function moonPhase(day: string): number {
  const first = phases[0];
  const last = phases[phases.length - 1];
  if (day >= first[0] && day <= last[0]) return phases.findLast(([date]) => date <= day)![1];

  // Approximate beyond either edge using the mean synodic month.
  // https://eclipse.gsfc.nasa.gov/SEhelp/moonorbit.html
  const [anchor, phase] = day < first[0] ? first : last;
  const days = (Date.parse(day) - Date.parse(anchor)) / 86_400_000;
  if (!Number.isFinite(days)) return 0;
  const quarters = Math.floor(days * 4 / 29.53059);
  return ((phase + quarters) % 4 + 4) % 4;
}
