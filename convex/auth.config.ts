import { getAuthConfigProvider } from '@convex-dev/better-auth/auth-config';
import type { AuthConfig } from 'convex/server';

// Tells Convex to accept the sign-in tokens that Better Auth issues from this deployment.
export default {
  providers: [getAuthConfigProvider()],
} satisfies AuthConfig;
