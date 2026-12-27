import type { Plugin } from 'vite';

/** The long-lived key is used only by the local development server.
 * Vite doesn't run configureServer during build or preview. */
export function voicePlugin(): Plugin {
  return {
    name: 'wickwild-voice',
    apply: 'serve',
    configureServer(server) {
      const key = process.env.ASSEMBLYAI_API_KEY?.trim();
      if (process.env.VITE_VOICE_PROVIDER !== 'assemblyai' || !key) return;
      let attempts: number[] = [];
      server.middlewares.use(async (req, res, next) => {
        if (req.url !== '/api/voice-token') return next();
        res.setHeader('Cache-Control', 'no-store');
        const end = (status: number) => { res.writeHead(status).end(); };
        if (req.method !== 'POST') return end(405);

        const { remoteAddress, localPort } = req.socket;
        const tls = 'encrypted' in req.socket && req.socket.encrypted;
        const port = localPort === (tls ? 443 : 80) ? '' : ':' + localPort;
        const host = req.headers.host;
        if (!['::1', '127.0.0.1', '::ffff:127.0.0.1'].includes(remoteAddress ?? '') ||
            !['localhost', '127.0.0.1', '[::1]'].some(local => local + port === host) ||
            req.headers.origin !== (tls ? 'https://' : 'http://') + host ||
            req.headers['x-wickwild-voice'] !== '1') return end(403);

        // Bound the number of billable sessions a stuck control can start.
        const now = Date.now();
        attempts = attempts.filter(t => now - t < 60_000);
        if (attempts.length >= 12) return end(429);
        attempts.push(now);
        try {
          const upstream = await fetch('https://token.assemblyai.com/v1/token', {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4000),
            headers: { Authorization: key, 'Content-Type': 'application/json' },
            body: JSON.stringify({ product: 'streaming', expires_in_seconds: 10, max_session_duration_seconds: 60 }),
          });
          if (!upstream.ok) return end(502);
          const { token } = await upstream.json();
          if (typeof token !== 'string' || !token) return end(502);
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ token }));
        } catch {
          // Provider errors and diagnostics never leave the broker.
          end(502);
        }
      });
    },
  };
}
