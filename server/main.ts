import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.ts';
import { needsSetup, token } from './auth.ts';
import { buildApp } from './app.ts';

const env = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(env)) process.loadEnvFile(env);
const port = Number(process.env.PORT || 3000), host = process.env.HOST || '127.0.0.1';
const appUrl = (process.env.APP_URL || `http://localhost:${port}`).replace(/\/$/, ''), setupToken = token();
const db = await openDb({ url: process.env.DATABASE_URL || undefined, dir: fileURLToPath(new URL('../data/db', import.meta.url)) });
const app = await buildApp({ db, appUrl, setupToken, trustProxy: process.env.TRUST_PROXY === '1', log: true });
await app.listen({ port, host });
console.log(`Running at ${appUrl} (${process.env.DATABASE_URL ? 'PostgreSQL' : 'built-in database in ./data'})`);
if (await needsSetup(db)) console.log(`\nFirst start. Create the owner account here:\n${appUrl}/#setup=${setupToken}\n`);
for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, async () => { await app.close(); await db.close(); process.exit(0); });
