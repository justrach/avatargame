import { generateRandomString } from 'better-auth/crypto';
import { v } from 'convex/values';
import { internalAction } from './_generated/server';
import { createAuth } from './auth.ts';

// Stand-ins for the Google step, so everything after it can be tested without Google.
// Internal: they run only from the dashboard or `npx convex run`, never from a browser.

/**
 * Make a user and a session the way a finished sign-in would. Returns the session token,
 * and the one-time code the browser would be sent back from Google with: opening the
 * game with `?ott=<code>` signs that browser in.
 */
export const signInAs = internalAction({
  args: { email: v.string(), name: v.string() },
  handler: async (ctx, { email, name }) => {
    if (!email.endsWith('@test.invalid')) throw new Error('Test users must use an @test.invalid address.');
    const { internalAdapter } = await createAuth(ctx).$context;
    const user = (await internalAdapter.findUserByEmail(email))?.user ?? (await internalAdapter.createUser({ email, name, emailVerified: true }, { method: 'admin' }));
    const session = await internalAdapter.createSession(user.id);
    // The same record the cross-domain plugin writes after Google's callback.
    const ott = generateRandomString(32);
    await internalAdapter.createVerificationValue({ value: session.token, identifier: `cross-domain-ott:${ott}`, expiresAt: new Date(Date.now() + 3 * 60 * 1000) });
    return { userId: user.id, sessionToken: session.token, ott };
  },
});

/**
 * Remove a test user and their sessions from the sign-in tables. Game data goes with world:purge.
 * Pass the one-time code from signInAs as well, so one that was never used is not left behind.
 */
export const removeUser = internalAction({
  args: { email: v.string(), ott: v.optional(v.string()) },
  handler: async (ctx, { email, ott }) => {
    if (!email.endsWith('@test.invalid')) throw new Error('Only @test.invalid users can be removed this way.');
    const { internalAdapter } = await createAuth(ctx).$context;
    if (ott) await internalAdapter.deleteVerificationByIdentifier(`cross-domain-ott:${ott}`);
    const found = await internalAdapter.findUserByEmail(email);
    if (!found) return { removed: false };
    await internalAdapter.deleteUserSessions(found.user.id);
    await internalAdapter.deleteUser(found.user.id);
    return { removed: true, userId: found.user.id };
  },
});
