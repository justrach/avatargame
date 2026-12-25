import * as Sentry from '@sentry/browser';

let active = false;

/** Initialize Sentry when VITE_SENTRY_DSN is set. Safe no-op when unset. */
export function initSentry(surface: 'wickwild' | 'kindling', realm: string) {
  const dsn = String(import.meta.env.VITE_SENTRY_DSN ?? '').trim();
  if (!dsn || active) return;
  active = true;
  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    release: String(import.meta.env.VITE_SENTRY_RELEASE ?? '').trim() || undefined,
    integrations: [Sentry.browserTracingIntegration(), Sentry.replayIntegration()],
    tracesSampleRate: import.meta.env.DEV ? 1.0 : 0.1,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 1.0,
    initialScope: {
      tags: { surface, realm },
    },
  });
}

export function captureError(err: unknown, tags?: Record<string, string>) {
  if (!active) return;
  Sentry.logger.error(err instanceof Error ? err.message : String(err), tags);
  Sentry.captureException(err, tags ? { tags } : undefined);
}
