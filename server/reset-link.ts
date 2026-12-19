// npm run reset-link -- person@example.com     With the built-in database, stop the server first.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.ts';
import { newLink } from './auth.ts';

const env = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(env)) process.loadEnvFile(env);
const email = (process.argv[2] || '').trim().toLowerCase();
const db = await openDb({ url: process.env.DATABASE_URL || undefined, dir: fileURLToPath(new URL('../data/db', import.meta.url)) });
const [u] = await db.q('select email from users where email = $1', [email]);
if (u) console.log(`Works once, for one day:\n${(process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:3000').replace(/\/$/, '')}/#link=${await newLink(db.q, { kind: 'reset', email })}`);
else { console.error('No account uses that email.'); process.exitCode = 1; }
await db.close();
