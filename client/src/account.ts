import type { Cloud } from './account-cloud.ts';
import { h } from './dom.ts';
import { realmName, SERVER } from './net.ts';
import type { Saved } from './ui.ts';

// Accounts on the title screen. A guest's character lives behind a key in this browser.
// A signed-in player's lives in the database and follows them to any device. This file
// decides which of the two the title screen shows and how the next join identifies itself.
// Nothing here is needed to play as a guest, and nothing here can stop a guest from playing.

export interface GuestSave extends Saved {
  token: string;
}

/** Extra fields for the hello message when joining as an account. */
export interface Pass {
  ticket: string;
  /** With `claim`: the guest key of the character to move into the account. */
  token?: string;
  claim?: boolean;
}

type State =
  | { k: 'wait' }
  /** Signed out. `on` is whether Google sign-in has been set up. */
  | { k: 'out'; on: boolean; note?: string }
  /** `wick` is this account's character in this realm, once known. */
  | { k: 'in'; name: string; wick: Saved | null };

const CLOUD_URL: string = import.meta.env.VITE_CONVEX_URL ?? '';
const SITE_URL: string = import.meta.env.VITE_CONVEX_SITE_URL ?? '';
/** Accounts need a world server to check them and a database to keep them. */
const configured = SERVER !== null && CLOUD_URL !== '' && SITE_URL !== '';

/** Lives under the title form. Null when there is no world server, so no accounts to speak of. */
export const strip: HTMLElement | null = SERVER === null ? null : h('div', { class: 'acct' });

let state: State = configured ? { k: 'wait' } : { k: 'out', on: false };
let cloud: Cloud | null = null;
let notify = () => {};
let guest: GuestSave | null = null;
/** The player was shown the offer to move their guest in, and has not turned it down. */
let offered = false;
let declined = false;
let lastPass: Pass | null = null;
/** What the title form was last built from. */
let shown = '';
let busy = false;
let googleOn = false;
let settle = () => {};
/** Resolves when the first look at the session is over, however it went. */
const settled = new Promise<void>((r) => (settle = r));

const OFF = 'Sign-in is not switched on yet. You can play as a guest.';

/** Whether the sign-in client has a session stored in this browser. It may have ended since. */
function maybeSignedIn() {
  try {
    const kept: Record<string, { value?: string }> = JSON.parse(localStorage.getItem('better-auth_cookie') ?? '{}');
    return Object.entries(kept).some(([k, v]) => k.includes('session_token') && Boolean(v?.value));
  } catch {
    return false;
  }
}

/** A slow answer counts as no answer, so nobody is left watching a join that never finishes. */
const within = <T>(ms: number, p: Promise<T>) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('timed out')), ms))]);

function set(next: State) {
  state = next;
  busy = false;
  changed();
}

/** The character the title form should offer right now. */
function offer(): Saved | null {
  if (state.k !== 'in') return guest;
  if (state.wick) return { ...state.wick, cloud: true };
  // Marked as the account's already, so the title screen does not also offer to delete them.
  return guest && !declined ? { ...guest, cloud: true } : null;
}

function changed() {
  draw();
  // The form is rebuilt only when it would offer someone else. Otherwise a slow answer
  // from the account service would wipe a name the player is halfway through typing.
  if (JSON.stringify(offer()) !== shown) notify();
}

function draw() {
  if (!strip) return;
  const s = state;
  strip.classList.toggle('in', s.k === 'in');
  if (s.k !== 'in') {
    const ready = s.k === 'out' && s.on && !busy;
    const note = s.k === 'wait' ? '' : s.note ?? (s.on ? 'Keep your Wick on any device.' : OFF);
    strip.replaceChildren(
      h('div', { class: 'line' }, h('button', { class: 'btn small', type: 'button', disabled: !ready, onclick: signIn }, busy ? 'Opening Google' : 'Sign in with Google')),
      h('p', { role: 'status' }, note),
    );
    return;
  }
  const who = h('div', { class: 'line' }, h('span', {}, 'Signed in as ', h('b', {}, s.name)), h('button', { class: 'btn quiet', type: 'button', disabled: busy, onclick: signOut }, 'Sign out'));
  let note: (Node | string)[];
  if (s.wick) note = [`${s.wick.name} is kept on your account.`];
  else if (guest && !declined)
    note = [`${guest.name} is only saved in this browser. Continue, and they move to your account. `, h('button', { class: 'btn quiet', type: 'button', onclick: () => choose(true) }, 'Start a new Wick instead')];
  else if (guest)
    note = [`${guest.name} stays in this browser as a guest. `, h('button', { class: 'btn quiet', type: 'button', onclick: () => choose(false) }, `Bring ${guest.name} along instead`)];
  else note = ['Your next Wick is kept on your account.'];
  strip.replaceChildren(who, h('p', { role: 'status' }, ...note));
}

function choose(no: boolean) {
  declined = no;
  changed();
}

async function signIn() {
  if (!cloud || busy) return;
  busy = true;
  draw();
  try {
    // On success the browser leaves for Google and this page is gone.
    await cloud.signIn();
  } catch {
    set({ k: 'out', on: true, note: 'Google sign-in could not start from this address. Try again in a moment.' });
  }
}

async function signOut() {
  if (!cloud || busy) return;
  busy = true;
  draw();
  await cloud.signOut().catch(() => {});
  declined = false;
  set({ k: 'out', on: googleOn });
}

/** Start finding out who is here. `redraw` is called whenever the title form should offer someone else. */
export function init(redraw: () => void) {
  notify = redraw;
  draw();
  if (!configured) return settle();
  // If the first look takes this long, stop holding up anyone who has pressed play: they go in as the guest the form offered.
  setTimeout(settle, 4000);
  void (async () => {
    try {
      cloud = (await import('./account-cloud.ts')).openCloud(CLOUD_URL, SITE_URL);
      const [conf, who] = await Promise.all([cloud.config(), cloud.session()]);
      googleOn = conf.google;
      if (who.name === null) return set({ k: 'out', on: conf.google, note: who.failed ? 'Google sign-in did not finish. Try again.' : undefined });
      const mine = await cloud.enter(realmName());
      // The session can end between those two calls. Then the database says nobody is here.
      set(mine ? { k: 'in', name: mine.name, wick: mine.character } : { k: 'out', on: conf.google });
    } catch {
      // Offline, blocked, or the deployment is down. Guests are unaffected.
      set({ k: 'out', on: false, note: 'The account service could not be reached. You can play as a guest.' });
    } finally {
      settle();
    }
  })();
}

/** What the title screen should offer, given the guest character saved in this browser (if any). */
export function titleSave(g: GuestSave | null): Saved | null {
  guest = g;
  const o = offer();
  offered = state.k === 'in' && !state.wick && g !== null && !declined;
  shown = JSON.stringify(o);
  draw();
  return o;
}

/**
 * How the next join should identify itself: null as a guest, or a ticket for the account.
 * Called when play is pressed and on every reconnect, since a ticket works once.
 */
export async function pass(g: GuestSave | null): Promise<Pass | null> {
  lastPass = null;
  // Only someone who may be signed in waits for the first look at the session. A guest never does.
  if (state.k === 'wait' && maybeSignedIn()) await settled;
  if (state.k !== 'in' || !cloud) return null;
  // Signed in with a guest here but no account character, and the offer to move them was
  // never on screen (play was pressed too early): go in as that guest, and offer next time.
  if (!state.wick && g && !offered && !declined) return null;
  const ticket = await within(8000, cloud.ticket(realmName()));
  const claim = !state.wick && g !== null && offered;
  lastPass = claim ? { ticket, claim, token: g.token } : { ticket };
  return lastPass;
}

/**
 * The world server let us in. Returns true if that was as an account, in which case the
 * caller must not store a guest key for this character.
 */
export function joined(wick: Saved, guestKey: string): boolean {
  if (!lastPass || state.k !== 'in') return false;
  // A moved guest's key is dead now. Dropping it stops the title screen offering it again.
  if (lastPass.claim) localStorage.removeItem(guestKey);
  state = { ...state, wick: { name: wick.name, el: wick.el, look: wick.look } };
  return true;
}
