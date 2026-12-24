// Proves the account pieces against the real Convex deployment, and against a world
// server if one is running. Everything it makes is removed again at the end.
//
//   npm run check:accounts                      Convex only, plus ws://localhost:8787 if it answers
//   SERVER=ws://localhost:8793 npm run check:accounts
//   SERVER=wss://... ORIGIN=https://your-site npm run check:accounts     a deployed server
//
// Needs .env.local with CONVEX_DEPLOY_KEY, CONVEX_URL, CONVEX_SITE_URL and WORLD_SECRET.
// It stands in for Google with a test user made through `npx convex run testing:signInAs`.
import { execFileSync } from 'node:child_process';
import { signTicket } from '../shared/account.ts';
import { PROTOCOL } from '../shared/protocol.ts';

const need = (k: string) => {
  const v = process.env[k];
  if (!v) {
    console.error(`${k} is not set. Run this through npm run check:accounts so .env.local is read.`);
    process.exit(2);
  }
  return v.replace(/\/$/, '');
};
const SITE = need('CONVEX_SITE_URL');
const CLOUD = need('CONVEX_URL');
const SECRET = need('WORLD_SECRET');
const SERVER = (process.env.SERVER ?? 'ws://localhost:8787').replace(/\/$/, '');
/** Needed when the world server only admits its own site (ALLOWED_ORIGINS). */
const ORIGIN = process.env.ORIGIN;
const REALM = 'acct-check';
const tag = Math.random().toString(36).slice(2, 7);
const EMAIL = `check-${tag}@test.invalid`;

let failed = 0;
function check(what: string, ok: boolean, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}${detail && !ok ? `  (${detail})` : ''}`);
}

/** Runs an internal function with the deploy key, the way the dashboard would. */
function run(fn: string, args: unknown): any {
  const out = execFileSync('npx', ['convex', 'run', fn, JSON.stringify(args)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return JSON.parse(out);
}

async function world(path: string, body: unknown, secret: string | null = SECRET) {
  const r = await fetch(SITE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(secret === null ? {} : { authorization: `Bearer ${secret}` }) },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
}

async function fn(kind: 'query' | 'mutation', path: string, args: unknown, jwt?: string) {
  const r = await fetch(`${CLOUD}/api/${kind}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(jwt ? { authorization: `Bearer ${jwt}` } : {}) },
    body: JSON.stringify({ path, args, format: 'json' }),
  });
  return (await r.json()) as { status: string; value?: any; errorData?: any };
}

interface Joined {
  ws: WebSocket;
  welcome: any;
  prog: any;
  err: any;
  name: string;
}

/** Say hello to the world server and wait for it to let us in or turn us away. */
function hello(extra: Record<string, unknown>, name: string): Promise<Joined> {
  return new Promise((resolve) => {
    // Node's WebSocket takes request headers as a second argument.
    const ws: WebSocket = new (WebSocket as any)(`${SERVER}/ws?realm=${REALM}`, ORIGIN ? { headers: { Origin: ORIGIN } } : undefined);
    const j: Joined = { ws, welcome: null, prog: null, err: null, name: '' };
    const done = () => {
      clearTimeout(timer);
      resolve(j);
    };
    const timer = setTimeout(done, 8000);
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL, name, el: 2, look: { c: 1, h: 1 }, ...extra }));
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string') return; // snapshots; nothing here needs them
      const m = JSON.parse(e.data);
      if (m.t === 'welcome') {
        j.welcome = m;
        j.name = m.roster.find((r: any) => r.id === m.id)?.name ?? '';
      } else if (m.t === 'err') {
        j.err = m;
        done();
      } else if (m.t === 'prog') {
        j.prog = m.p;
        if (j.welcome) done();
      }
    };
    ws.onerror = done;
    ws.onclose = done;
  });
}

const leave = (j: Joined) =>
  new Promise<void>((resolve) => {
    if (j.ws.readyState > 1) return resolve();
    j.ws.addEventListener('close', () => resolve());
    j.ws.close();
  });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The same object always prints the same way, whatever order its fields arrived in. */
const canon = (o: object | null) => JSON.stringify(Object.entries(o ?? {}).sort(([a], [b]) => a.localeCompare(b)));

/** The world server saves a moment after someone leaves. Wait until Convex has what we expect. */
async function saved(userId: string, want: (c: any) => boolean) {
  for (let i = 0; i < 40; i++) {
    const t = run('tickets:issueFor', { userId, realm: REALM });
    const r = await world('/world/join', { ticket: t, realm: REALM });
    if (r.body?.character && want(r.body.character)) return r.body.character;
    await sleep(500);
  }
  return null;
}

const users: string[] = [];
/** Each test user's address and one-time code, so both are gone at the end even if a check throws. */
const made: { email: string; ott: string }[] = [];
/** Make a test user who has finished signing in. */
function signIn(email: string, name: string): { userId: string; sessionToken: string; ott: string } {
  const who = run('testing:signInAs', { email, name });
  users.push(who.userId);
  made.push({ email, ott: who.ott });
  return who;
}

async function main() {
  console.log(`Convex: ${SITE}\n`);

  // ---- sign-in routes
  const ok = await fetch(`${SITE}/api/auth/ok`);
  check('sign-in routes answer on the .convex.site address', ok.status === 200);
  const jwks = (await (await fetch(`${SITE}/api/auth/convex/jwks`)).json()) as any;
  check('the key Convex checks sign-in tokens with is published', jwks?.keys?.[0]?.alg === 'RS256');
  const conf = await fn('query', 'account:config', {});
  check(`the site can ask whether Google sign-in is on (it is ${conf.value?.google ? 'on' : 'off'})`, conf.status === 'success' && typeof conf.value?.google === 'boolean');
  const social = await fetch(`${SITE}/api/auth/sign-in/social`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'google' }) });
  if (!conf.value?.google) check('with no Google credentials, starting a Google sign-in fails cleanly', social.status >= 400 && social.status < 500, `status ${social.status}`);
  else check('with Google credentials, a Google sign-in starts', social.status === 200, `status ${social.status}`);

  // ---- a signed-in session, without Google
  const who = signIn(EMAIL, `Check ${tag}`);
  // What the page does when Google sends the browser back: trade the one-time code for the session.
  const trade = () => fetch(`${SITE}/api/auth/cross-domain/one-time-token/verify`, { method: 'POST', headers: { 'content-type': 'application/json', 'better-auth-cookie': '' }, body: JSON.stringify({ token: who.ott }) });
  const traded = await trade();
  check('the one-time code from a finished sign-in becomes a session the page can keep', traded.status === 200 && (traded.headers.get('set-better-auth-cookie') ?? '').includes('session_token'));
  check('that code works once', (await trade()).status === 400);
  const tok = (await (await fetch(`${SITE}/api/auth/convex/token`, { headers: { authorization: `Bearer ${who.sessionToken}` } })).json()) as any;
  const jwt: string = tok?.token ?? '';
  check('a session can get a token for Convex', jwt.split('.').length === 3);
  const me = await fn('mutation', 'account:enter', { realm: REALM }, jwt);
  check('Convex recognises that token as the signed-in user', me.value?.name === `Check ${tag}` && me.value?.character === null);
  check('without a token there is no account', (await fn('mutation', 'account:enter', { realm: REALM })).value === null);
  check('without a token there is no ticket', (await fn('mutation', 'tickets:issue', { realm: REALM })).status === 'error');
  check('internal functions cannot be called from outside', (await fn('mutation', 'tickets:issueFor', { userId: who.userId, realm: REALM })).status === 'error');
  const issued = await fn('mutation', 'tickets:issue', { realm: REALM }, jwt);
  const ticket: string = issued.value ?? '';
  check('a signed-in user is given a ticket', issued.status === 'success' && ticket.includes('.'));

  // ---- the ticket check
  const body = { realm: REALM, ticket };
  check('no shared secret: refused', (await world('/world/join', body, null)).status === 401);
  check('wrong shared secret: refused', (await world('/world/join', body, 'x'.repeat(64))).status === 401);
  const [head, sig] = ticket.split('.');
  const flipped = `${head}.${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`;
  let r = await world('/world/join', { realm: REALM, ticket: flipped });
  check('ticket with a changed signature: refused as forged', r.status === 403 && r.body.why === 'forged');
  const exp = Date.now() + 60_000;
  r = await world('/world/join', { realm: REALM, ticket: await signTicket({ id: 'x', uid: who.userId, realm: REALM, exp }, 'not-the-real-secret-'.repeat(3)) });
  check('ticket signed with another secret: refused as forged', r.status === 403 && r.body.why === 'forged');
  r = await world('/world/join', { realm: REALM, ticket: await signTicket({ id: 'x', uid: who.userId, realm: REALM, exp: Date.now() - 1000 }, SECRET) });
  check('expired ticket: refused', r.status === 403 && r.body.why === 'expired');
  r = await world('/world/join', { realm: 'elsewhere', ticket });
  check('ticket for another realm: refused', r.status === 403 && r.body.why === 'realm');
  r = await world('/world/join', { realm: REALM, ticket: await signTicket({ id: 'x', uid: who.userId, realm: REALM, exp }, SECRET) });
  check('well-signed ticket that Convex never issued: refused', r.status === 403 && r.body.why === 'used');
  r = await world('/world/join', body);
  check('real ticket: accepted, and names the right user', r.status === 200 && r.body.userId === who.userId && r.body.character === null);
  r = await world('/world/join', body);
  check('the same ticket a second time: refused', r.status === 403 && r.body.why === 'used');

  // ---- save and load
  const character = { pid: `pid-${tag}`, name: `Check ${tag}`, look: { c: 2, h: 3 }, el: 1, att: 0b00011, lvl: 6, xp: 40, kills: 3, deaths: 1, wins: 1, extra: JSON.stringify({ later: [1, 2] }) };
  const guild = { gid: `g-${tag}`, name: `Checkers ${tag}`, tag: 'CHK', col: 2, score: 12, leader: character.pid };
  r = await world('/world/save', { realm: REALM, saves: [{ userId: who.userId, rev: 3, character, guild }] }, null);
  check('saving without the shared secret: refused', r.status === 401);
  r = await world('/world/save', { realm: REALM, saves: [{ userId: who.userId, rev: 3, character, guild }] });
  check('a character is saved', r.status === 200 && r.body.written === 1);
  r = await world('/world/save', { realm: REALM, saves: [{ userId: who.userId, rev: 2, character: { ...character, lvl: 1 }, guild: null }] });
  check('an older save is ignored', r.status === 200 && r.body.written === 0);
  r = await world('/world/save', { realm: REALM, saves: [{ userId: who.userId, rev: 4, character: { ...character, lvl: 'nine' }, guild }] });
  check('a malformed save is refused', r.status === 400);
  r = await world('/world/join', { realm: REALM, ticket: run('tickets:issueFor', { userId: who.userId, realm: REALM }) });
  const back = r.body?.character;
  check('it loads back exactly, with its guild', r.status === 200 && canon(back) === canon({ ...character, rev: 3, gid: guild.gid }), JSON.stringify(back));
  const top = await fn('query', 'leaderboard:top', { realm: REALM });
  check('it shows on the leaderboard with its guild tag', top.value?.some((t: any) => t.name === character.name && t.kills === 3 && t.tag === 'CHK'));
  const title = await fn('mutation', 'account:enter', { realm: REALM }, jwt);
  check('the signed-in title screen sees it', title.value?.character?.name === character.name && title.value.character.lvl === 6);
  r = await world('/world/save', { realm: REALM, saves: [{ userId: who.userId, rev: 5, character, guild: null }] });
  const guildsLeft = execFileSync('npx', ['convex', 'data', 'guilds', '--limit', '100'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  check('a guild with no account members left is removed', r.body?.written === 1 && !guildsLeft.includes(guild.gid));

  // ---- the world server
  let up = false;
  try {
    up = (await fetch(`${SERVER.replace(/^ws/, 'http')}/status?realm=${REALM}`)).ok;
  } catch {
    /* not running */
  }
  if (!up) console.log(`\nskip  no world server at ${SERVER}; start one with npm run dev:server to check the hand-off`);
  else {
    console.log(`\nWorld server: ${SERVER}`);
    run('world:purge', { userId: who.userId });

    const liar = await hello({ ticket: flipped }, `Liar ${tag}`);
    check('world server turns away a forged ticket', !liar.welcome && liar.err?.fatal === true);
    await leave(liar);
    const named = await hello({ userId: who.userId, token: `acct:${who.userId}` }, `Guest ${tag}`);
    check('naming a user id without a ticket only makes a guest', named.name === `Guest ${tag}` && named.welcome?.token?.length === 48);
    await leave(named);

    const first = await hello({ ticket: run('tickets:issueFor', { userId: who.userId, realm: REALM }) }, `Wick ${tag}`);
    check('world server lets a real ticket in and makes the character', first.name === `Wick ${tag}` && first.prog?.lvl === 1);
    await leave(first);
    const stored = await saved(who.userId, (c) => c.name === `Wick ${tag}`);
    check('leaving saves the character to Convex', stored?.lvl === 1 && stored.el === 2);

    // Stand in for progress made on another world server: a newer copy in Convex.
    r = await world('/world/save', { realm: REALM, saves: [{ userId: who.userId, rev: stored.rev + 10, character: { ...stored, rev: undefined, gid: undefined, lvl: 9, xp: 77, att: 0b00111 }, guild: null }] });
    const second = await hello({ ticket: run('tickets:issueFor', { userId: who.userId, realm: REALM }) }, 'Ignored');
    check('joining again loads the newer copy from Convex', second.name === `Wick ${tag}` && second.prog?.lvl === 9 && second.prog?.xp === 77 && second.prog?.att === 0b00111, JSON.stringify(second.prog));
    check('an account is never handed a guest key', second.welcome?.token === undefined);
    await leave(second);

    // Moving a guest into an account.
    const other = signIn(`claim-${tag}@test.invalid`, `Claim ${tag}`);
    const guest = await hello({}, `Stray ${tag}`);
    const key: string = guest.welcome?.token ?? '';
    await leave(guest);
    const moved = await hello({ ticket: run('tickets:issueFor', { userId: other.userId, realm: REALM }), claim: true, token: key }, `Stray ${tag}`);
    check('a guest character moves into an account', moved.name === `Stray ${tag}` && moved.welcome?.pid === guest.welcome?.pid);
    await leave(moved);
    check('and reaches Convex under that account', (await saved(other.userId, (c) => c.name === `Stray ${tag}`)) !== null);
    const stale = await hello({ token: key }, `Fresh ${tag}`);
    check('the old guest key no longer opens it', stale.name === `Fresh ${tag}`);
    await leave(stale);
  }
}

try {
  await main();
} catch (err) {
  failed++;
  console.error('FAIL  the check itself broke:', err);
} finally {
  for (const userId of users) run('world:purge', { userId });
  for (const m of made) run('testing:removeUser', m);
  console.log('\nTest users and their data removed.');
}
console.log(failed ? `\n${failed} check(s) failed.` : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
