import { expect, test } from 'vitest';
import { compileRecipes, discoverTrials } from '../scripts/trials.ts';
import { EMBER, GALE, MOVES, RX_CONDUCT, RX_MIRED, RX_QUENCH, RX_STEAM, RX_WILDFIRE, STONE, TIDE, VOLT } from '../shared/moves.ts';
import recipes from '../client/src/trial-recipes.json' with { type: 'json' };

test('the complete Mastra run rediscovers the playable recipes through real casts', async () => {
  const found = await discoverTrials();
  expect(found).toEqual(recipes);
  expect(found.map(r => [r.rx, r.first, r.second])).toEqual([
    [RX_CONDUCT, TIDE, VOLT], [RX_STEAM, TIDE, EMBER], [RX_WILDFIRE, EMBER, GALE],
    [RX_MIRED, TIDE, STONE], [RX_QUENCH, EMBER, TIDE],
  ]);
  for (const r of found)
    expect(r.seconds).toBe(r.first === TIDE ? MOVES[TIDE][0].soak : MOVES[EMBER][0].burn);
});

const matrix = MOVES.flatMap((_, first) => MOVES.map((_, second) => ({
  first, second, rx: recipes.find(r => r.first === first && r.second === second)?.rx ?? 0,
})));

test('validation rejects dropped casts, missing or ambiguous lessons and invalid openers', () => {
  expect(compileRecipes(matrix.toReversed())).toEqual(recipes);
  expect(() => compileRecipes(matrix.slice(1))).toThrow(/every ordered element pair/);
  expect(() => compileRecipes(matrix.map(r => r.rx === RX_CONDUCT ? { ...r, rx: 0 } : r))).toThrow(/Missing reaction/);
  expect(() => compileRecipes(matrix.map(r => r.rx === RX_CONDUCT ? { ...r, rx: RX_MIRED } : r))).toThrow(/Duplicate reaction/);
  const invalid = matrix.map(r => r.second === VOLT ? { ...r, rx: r.first === GALE ? RX_CONDUCT : 0 } : r);
  expect(() => compileRecipes(invalid)).toThrow(/no reaction window/);
});
