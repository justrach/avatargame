import { convexClient, crossDomainClient } from '@convex-dev/better-auth/client/plugins';
import { createAuthClient } from 'better-auth/client';
import { ConvexHttpClient } from 'convex/browser';
import { api } from '../../convex/_generated/api';

// The heavy half of accounts: the sign-in client and the database client. account.ts loads
// this file on its own, after the title screen is up, and only when a deployment is set.

/** Convex sign-in tokens last 15 minutes. Fetch a new one this long before the old one runs out. */
const EARLY = 60_000;

const expiry = (jwt: string) => {
  try {
    return JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000;
  } catch {
    return 0;
  }
};

export function openCloud(cloudUrl: string, siteUrl: string) {
  // The game and the sign-in routes are on different domains, so the session is kept in
  // this site's own storage by the cross-domain plugin, not in a cookie.
  const auth = createAuthClient({ baseURL: siteUrl, plugins: [convexClient(), crossDomainClient()] });
  const anon = new ConvexHttpClient(cloudUrl);
  const mine = new ConvexHttpClient(cloudUrl);
  let until = 0;

  /** Make sure calls through `mine` carry a token that is still good. Throws when signed out. */
  async function fresh() {
    if (Date.now() < until) return;
    const { data } = await auth.convex.token({ fetchOptions: { throw: false } });
    if (!data?.token) throw new Error('signed out');
    mine.setAuth(data.token);
    until = expiry(data.token) - EARLY;
  }

  return {
    /** Whether Google sign-in has been switched on for this deployment. */
    config: () => anon.query(api.account.config, {}),

    /**
     * Who is signed in, or null. Coming back from Google, the address carries a one-time
     * code: trade it for the session first, and take it out of the address bar.
     * `failed` is true when Google sent the browser back with an error instead.
     */
    async session(): Promise<{ name: string | null; failed: boolean }> {
      const url = new URL(location.href);
      const code = url.searchParams.get('ott');
      const failed = url.searchParams.has('error');
      if (code || failed) {
        url.searchParams.delete('ott');
        url.searchParams.delete('error');
        history.replaceState({}, '', url);
      }
      if (code) {
        const got = await auth.crossDomain.oneTimeToken.verify({ token: code });
        const token = got.data?.session?.token;
        // Asking once with the new session as a bearer token is what makes the plugin store it.
        if (token) await auth.getSession({ fetchOptions: { headers: { Authorization: `Bearer ${token}` } } });
      }
      const { data } = await auth.getSession();
      return { name: data?.user ? data.user.name : null, failed };
    },

    /** Leaves the page for Google. Comes back to this same address, realm and all. */
    async signIn() {
      const back = new URL(location.href);
      back.hash = '';
      const { error } = await auth.signIn.social({ provider: 'google', callbackURL: back.toString(), errorCallbackURL: back.toString() });
      if (error) throw new Error(error.message ?? 'sign-in failed');
    },

    async signOut() {
      until = 0;
      mine.clearAuth();
      await auth.signOut();
    },

    /** This account's character in a realm, or null. Also creates the profile on first use. */
    async enter(realm: string) {
      await fresh();
      return mine.mutation(api.account.enter, { realm });
    },

    /** A one-minute pass for the world server. */
    async ticket(realm: string) {
      await fresh();
      return mine.mutation(api.tickets.issue, { realm });
    },
  };
}

export type Cloud = ReturnType<typeof openCloud>;
