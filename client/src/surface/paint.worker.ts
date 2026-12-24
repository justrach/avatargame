import { SURFACES } from './index.ts';
import { pack } from './kit.ts';

// Paints every `step`th surface off the main thread and hands each one back as it
// is done, so the game never stalls while the textures are made.

const send = postMessage as unknown as (message: unknown, transfer: Transferable[]) => void;

onmessage = (e: MessageEvent<{ size: number; first: number; step: number }>) => {
  SURFACES.forEach((s, layer) => {
    if (layer % e.data.step !== e.data.first) return;
    try {
      const p = pack(s, e.data.size);
      send({ layer, a: p.a, b: p.b }, [p.a.buffer, p.b.buffer]);
    } catch (err) {
      console.warn('Surface ' + s.name + ' could not be painted', err);
    }
  });
  send({ done: true }, []);
};
