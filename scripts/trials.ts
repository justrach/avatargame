// Offline authoring only. The player downloads the recipes, never Mastra or the test harness.
import { readFile, writeFile } from 'node:fs/promises';
import { createStep, createWorkflow } from '@mastra/core/workflows';
import { z } from 'zod';
import { DUMMY } from '../shared/mobs.ts';
import { castOf, MOVES, REACTIONS, RX_CONDUCT, RX_QUENCH } from '../shared/moves.ts';
import { Client, noMobs, run, world } from '../tests/helpers.ts';

const element = z.int().min(0).max(MOVES.length - 1);
const pair = z.object({ first: element, second: element });
const observation = pair.extend({ rx: z.int().nonnegative() });
const recipes = z.array(z.object({
  rx: z.int().min(RX_CONDUCT).max(RX_QUENCH), first: element, second: element, seconds: z.number().positive(),
}));
const pairs = MOVES.flatMap((_, first) => MOVES.map((_, second) => ({ first, second })));

// Isolate each pair so the previous attempt's status or cooldown can't influence the next.
const castPair = createStep({
  id: 'cast-on-straw-wick',
  inputSchema: pair,
  outputSchema: observation,
  execute: async ({ inputData: { first, second } }) => {
    const sim = world();
    noMobs(sim);
    const wick = await new Client(sim).join('Coach', first);
    wick.p.rec.att |= 1 << second;
    wick.put(0, 4);
    const target = sim.gloam.spawn(DUMMY, 0, 12, 0);
    for (const el of [first, second]) {
      await wick.send({ t: 'el', e: el });
      wick.input({ cast: castOf(0) }, sim.now);
      run(sim, 0.7);
    }
    const hits = wick.events('d').filter(e => e[1] === target.id && e[3] === wick.p.id);
    if (hits.length !== 2 || hits[0][4] !== first || hits[1][4] !== second)
      throw new Error(`Both basic attacks must land in order for ${first} → ${second}.`);
    const reactions = wick.events('r').filter(e => e[1] === target.id);
    if (reactions.length > 1) throw new Error(`Ambiguous reaction for ${first} → ${second}.`);
    return { first, second, rx: reactions[0]?.[2] ?? 0 };
  },
});

export function compileRecipes(results: z.infer<typeof observation>[]) {
  if (results.length !== pairs.length || new Set(results.map(r => r.first * MOVES.length + r.second)).size !== pairs.length)
    throw new Error('Expected one result for every ordered element pair.');
  const seen = new Set<number>();
  const rows = results.filter(r => r.rx !== 0).map(({ rx, first, second }) => {
    if (seen.has(rx)) throw new Error(`Duplicate reaction ${REACTIONS[rx]}.`);
    seen.add(rx);
    const opener = MOVES[first][0];
    const seconds = opener.soak ?? opener.burn;
    if (!seconds) throw new Error(`${opener.name} has no reaction window.`);
    return { rx, first, second, seconds };
  });
  for (let id = RX_CONDUCT; id <= RX_QUENCH; id++)
    if (!seen.has(id)) throw new Error(`Missing reaction ${REACTIONS[id]}.`);
  return recipes.parse(rows).sort((a, b) => a.rx - b.rx);
}

const compile = createStep({
  id: 'validate-reaction-coverage',
  inputSchema: z.array(observation).length(pairs.length),
  outputSchema: recipes,
  execute: async ({ inputData }) => compileRecipes(inputData),
});

const workflow = createWorkflow({
  id: 'wickwild-combo-trials', inputSchema: z.array(pair), outputSchema: recipes,
}).foreach(castPair, { concurrency: 4 }).then(compile).commit();

export async function discoverTrials() {
  const run = await workflow.createRun();
  const outcome = await run.start({ inputData: pairs });
  if (outcome.status === 'failed') throw outcome.error;
  if (outcome.status !== 'success') throw new Error(`Incomplete trial run (${outcome.status}).`);
  return outcome.result;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.length && args[0] !== '--write')
    throw new Error('Use no arguments to verify recipes or --write to regenerate.');
  const file = new URL('../client/src/trial-recipes.json', import.meta.url);
  const rows = await discoverTrials();
  const json = '[\n  ' + rows.map(row => JSON.stringify(row)).join(',\n  ') + '\n]\n';
  if (args.length) await writeFile(file, json);
  else if (await readFile(file, 'utf8') !== json) throw new Error('Stale trial recipes. Run node scripts/trials.ts --write.');
  console.log(`${pairs.length} attack pairs tested. ${rows.map(r => REACTIONS[r.rx]).join(', ')}.`);
}
