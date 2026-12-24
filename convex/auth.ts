import { createClient, type GenericCtx } from '@convex-dev/better-auth';
import { convex, crossDomain } from '@convex-dev/better-auth/plugins';
import { betterAuth } from 'better-auth/minimal';
import { components } from './_generated/api';
import type { DataModel } from './_generated/dataModel';
import authConfig from './auth.config.ts';

// The game is served from a different domain than this deployment, so sign-in goes through
// the cross-domain plugin: Google sends the browser back here, and this deployment sends it
// on to the site with a one-time code the page trades for its session.

/** Where the game is served from. */
const siteUrl = process.env.SITE_URL ?? 'http://localhost:5173';
/** Other addresses that may sign in, such as a local dev server. Comma-separated. */
const otherOrigins = (process.env.TRUSTED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/** Google sign-in works only once both halves of the OAuth client are set. */
export const googleReady = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

export const authComponent = createClient<DataModel>(components.betterAuth);

export const createAuth = (ctx: GenericCtx<DataModel>) =>
  betterAuth({
    baseURL: process.env.CONVEX_SITE_URL,
    trustedOrigins: [siteUrl, ...otherOrigins],
    database: authComponent.adapter(ctx),
    // Left out entirely until the credentials exist, so a half-configured provider is never offered.
    socialProviders: googleReady()
      ? { google: { clientId: process.env.GOOGLE_CLIENT_ID!, clientSecret: process.env.GOOGLE_CLIENT_SECRET!, prompt: 'select_account' } }
      : {},
    plugins: [crossDomain({ siteUrl }), convex({ authConfig })],
  });

/**
 * The signed-in user, or null. A sign-in token stays valid for a few minutes after
 * signing out, so this also checks that the session behind it still exists.
 */
export async function currentUser(ctx: GenericCtx<DataModel>): Promise<{ id: string; name: string } | null> {
  const user = await authComponent.safeGetAuthUser(ctx);
  return user ? { id: user._id, name: user.name } : null;
}
