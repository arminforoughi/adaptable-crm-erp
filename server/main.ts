import { workosConfig } from './workos.ts';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.ts';
import { needsSetup, token } from './auth.ts';
import { buildApp } from './app.ts';

const env = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(env)) process.loadEnvFile(env);
const port = Number(process.env.PORT || 3000), host = process.env.HOST || '127.0.0.1';
const appUrl = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${port}`).replace(/\/$/, ''), setupToken = token();
// A hosted server's own disk is usually wiped on every deploy, so never fall back to it there.
const workos = workosConfig(process.env);
if (process.env.CLOUD_CONTAINER && (!workos || !appUrl.startsWith('https://') || !process.env.APP_URL))
  throw new Error('Cloud containers require WorkOS and an HTTPS APP_URL');
if ((process.env.RENDER || process.env.CLOUD_CONTAINER) && !process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
const db = await openDb({ url: process.env.DATABASE_URL || undefined, dir: fileURLToPath(new URL('../data/db', import.meta.url)) });
const app = await buildApp({ workos, db, appUrl, setupToken, proxies: Number(process.env.TRUST_PROXY) || 0, log: true, publicDemo: process.env.PUBLIC_DEMO === '1',
  nexus: { key: process.env.FIREWORKS_API_KEY || undefined, url: process.env.NEXUS_URL || undefined, model: process.env.NEXUS_MODEL || undefined } });
await app.listen({ port, host });
console.log(`Running at ${appUrl} (${process.env.DATABASE_URL ? 'PostgreSQL' : 'built-in database in ./data'})`);
if (!workos && await needsSetup(db)) console.log(`\nFirst start. Create the owner account here:\n${appUrl}/#setup=${setupToken}\n`);
for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, async () => { await app.close(); await db.close(); process.exit(0); });
