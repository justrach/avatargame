import betterAuth from '@convex-dev/better-auth/convex.config';
import { defineApp } from 'convex/server';

// Better Auth keeps its own tables (users, sessions, linked Google accounts) inside this component.
const app = defineApp();
app.use(betterAuth);

export default app;
