import { packCmd, PROTOCOL, type ServerMsg } from '../shared/protocol.ts';
import { STEP, type Cmd } from '../shared/physics.ts';
import { realmSeed, WorldGen } from '../shared/world.ts';
import { Sim, type Player, type Session } from '../server/sim.ts';
import { MemoryStore, type Store } from '../server/store.ts';

export class Client {
  sim: Sim;
  msgs: any[] = [];
  closed = false;
  session: Session;
  seq = 0;
  constructor(sim: Sim) {
    this.sim = sim;
    this.session = sim.connect({ send: (d) => void this.msgs.push(JSON.parse(d)), close: () => void (this.closed = true) });
  }
  send(m: unknown) {
    return this.sim.message(this.session, JSON.stringify(m));
  }
  async join(name: string, el = 0, token?: string) {
    await this.send({ t: 'hello', v: PROTOCOL, name, el, look: { c: 0, h: 0 }, token });
    return this;
  }
  get p(): Player {
    return this.session.player!;
  }
  of<T extends ServerMsg['t']>(t: T): any[] {
    return this.msgs.filter((m) => m.t === t);
  }
  last(t: ServerMsg['t']): any {
    return this.of(t).at(-1);
  }
  events(name: string): any[][] {
    return this.of('e').flatMap((m) => m.e).filter((e) => e[0] === name);
  }
  cmd(c: Partial<Cmd> = {}): Cmd {
    const full: Cmd = { seq: ++this.seq, mx: 0, mz: 0, yaw: 0, btn: 0, cast: 0, ay: 0, ap: 0, ad: 20, ...c };
    void this.send({ t: 'i', c: [packCmd(full)] });
    return full;
  }
  put(x: number, z: number) {
    this.sim.teleport(this.p, x, z);
    this.p.st.iframe = 0;
  }
}

export function world(store: Store = new MemoryStore(), realm = 'test') {
  return new Sim(new WorldGen(realmSeed(realm)), store, realm);
}

export function run(sim: Sim, secs: number, each?: () => void) {
  for (let t = 0; t < secs; t += STEP) {
    each?.();
    sim.tick(STEP);
  }
}

/** Keep creatures out of tests that are not about them. */
export function noMobs(sim: Sim) {
  sim.gloam.tick = () => {};
  sim.mobs.clear();
}

/** Let creatures think and fight, but stop new ones turning up on their own. */
export function tame(sim: Sim) {
  const g = sim.gloam as any;
  g.populate = g.tickBoss = g.tickElite = () => {};
  sim.mobs.clear();
}

/** A flat, dry, prop-free patch outside the sanctuary: the Ring. */
export const FIELD = { x: 0, z: -94 };
