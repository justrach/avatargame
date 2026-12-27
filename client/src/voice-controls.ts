import { ELEMENTS } from '../../shared/moves.ts';
import { h } from './dom.ts';
import { listenOnce, voiceProvider } from './voice.ts';

// Recognise only one or two element names. Chat, joins, and sharing are never voice actions.
export function voiceElements(line: string): number[] {
  const words = line.toLowerCase().replace(/[.,!?]/g, ' ').trim().replace(/^cast\s+/, '').split(/\s+(?:then\s+)?/);
  const ids = words.map(word => ELEMENTS.findIndex(e => e.key === word));
  return words.length <= 2 && ids.every(id => id >= 0) ? ids : [];
}

export function voiceControls(cast: (sequence: number[]) => void) {
  const provider = voiceProvider();
  if (!provider) return null;
  let current: AbortController | undefined;
  const note = h('span', { role: 'status' });
  const listen = h('button', { class: 'btn small', type: 'button' }, 'Listen');
  const box = h('div', { class: 'voice-actions', hidden: true }, note, listen);
  const toggle = h('button', { class: 'btn small', type: 'button', 'aria-expanded': 'false' }, 'Voice');
  const stop = () => {
    current?.abort();
    current = undefined;
    listen.textContent = 'Listen';
    note.textContent = provider === 'Browser'
      ? 'Say one or two elements. Your browser may process audio online.'
      : 'Say one or two elements. AssemblyAI processes audio online.';
  };
  toggle.onclick = () => {
    stop();
    box.hidden = !box.hidden;
    toggle.setAttribute('aria-expanded', String(!box.hidden));
    toggle.textContent = box.hidden ? 'Voice' : 'Hide voice';
  };
  listen.onclick = async () => {
    if (current) return stop();
    const controller = current = new AbortController();
    note.textContent = 'Listening… Try “Tide then Volt”.';
    listen.textContent = 'Stop';
    try {
      const words = await listenOnce(controller.signal);
      if (controller.signal.aborted) return;
      const sequence = voiceElements(words);
      if (sequence.length) {
        note.textContent = sequence.map(id => ELEMENTS[id].name).join(' → ');
        cast(sequence);
      } else note.textContent = 'Try just the element names.';
    } catch (error) {
      if (!controller.signal.aborted) note.textContent = error instanceof Error && error.name !== 'AbortError'
        ? error.message : 'Voice stopped.';
    } finally {
      if (current === controller) {
        current = undefined;
        listen.textContent = 'Listen';
      }
    }
  };
  return { root: h('div', { class: 'voice' }, box, toggle), stop };
}
