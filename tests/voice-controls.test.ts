import { afterEach, expect, test, vi } from 'vitest';
import { voiceControls, voiceElements } from '../client/src/voice-controls.ts';
import { EMBER, GALE, STONE, TIDE, VOLT } from '../shared/moves.ts';
import { Element } from './ui-element.ts';

test('only single elements and ordered pairs are commands', () => {
  expect(voiceElements('Tide, then Volt!')).toEqual([TIDE, VOLT]);
  expect(voiceElements('cast Ember Gale')).toEqual([EMBER, GALE]);
  expect(voiceElements('Stone.')).toEqual([STONE]);
  for (const s of ['send Ember', 'join Fire', 'Volt then Tide then Gale', '', 'invite Tide']) expect(voiceElements(s)).toEqual([]);
});

afterEach(() => vi.unstubAllGlobals());

test('the mic requires a separate gesture, and stopping it cancels any pending cast', async () => {
  const start = vi.fn();
  const abort = vi.fn();
  let latest!: Mic;
  class Mic {
    start = start;
    abort = abort;
    onresult: ((e: unknown) => void) | null = null;
    constructor() { latest = this; }
  }
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { createElement: () => new Element() }));
  vi.stubGlobal('SpeechRecognition', Mic);
  const cast = vi.fn();
  const ui = voiceControls(cast)!;
  const button = (text: string) => (ui.root as unknown as Element).find(text) as unknown as { onclick: () => Promise<void> };
  await button('Voice').onclick();
  expect(start).not.toHaveBeenCalled();
  const first = button('Listen').onclick();
  expect(start).toHaveBeenCalledOnce();
  ui.stop();
  await first;
  expect(abort).toHaveBeenCalledOnce();
  expect(cast).not.toHaveBeenCalled();
  const second = button('Listen').onclick();
  latest.onresult!({ results: [{ isFinal: true, 0: { transcript: 'Tide then Volt' } }] });
  await second;
  expect(cast).toHaveBeenCalledWith([TIDE, VOLT]);
  expect(abort).toHaveBeenCalledTimes(2);
});
