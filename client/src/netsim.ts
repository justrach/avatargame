// A bad connection on demand, for development: ?lag=120&jitter=30&loss=2
// lag is extra round-trip time in ms (half each way), jitter is up to that many
// extra ms per message each way, loss is the percentage of messages that have
// to be sent again. Nothing here touches the DOM, so the bench uses it too.

export interface NetConditions {
  lag: number;
  jitter: number;
  loss: number;
}

export const CLEAN: NetConditions = { lag: 0, jitter: 0, loss: 0 };
export const isClean = (c: NetConditions) => !c.lag && !c.jitter && !c.loss;

/** Reads the conditions from a query string such as location.search. */
export function conditionsFrom(search: string): NetConditions {
  const q = new URLSearchParams(search);
  const n = (k: string, max: number) => Math.min(max, Math.max(0, Number(q.get(k)) || 0));
  return { lag: n('lag', 2000), jitter: n('jitter', 1000), loss: n('loss', 50) };
}

/** One direction of a connection. Messages keep their order, as they do on a real socket. */
export class Lane {
  private c: NetConditions;
  private rand: () => number;
  private last = 0;
  constructor(c: NetConditions, rand: () => number = Math.random) {
    this.c = c;
    this.rand = rand;
  }
  /** When a message handed over at `now` comes out the far end, on the same clock, in ms. */
  due(now: number): number {
    const c = this.c;
    let t = now + c.lag / 2 + this.rand() * c.jitter;
    // A lost packet is sent again after a pause and everything behind it waits.
    // On a WebSocket that stall is all the game ever sees of loss.
    if (this.rand() * 100 < c.loss) t += Math.max(200, c.lag * 1.5) + this.rand() * 100;
    this.last = t = Math.max(t, this.last);
    return t;
  }
}

/** Runs each call later, in order, as one direction of a shaped connection would deliver it. */
export function delayer(c: NetConditions): (f: () => void) => void {
  const lane = new Lane(c);
  return (f) => setTimeout(f, lane.due(performance.now()) - performance.now());
}
