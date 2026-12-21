import { URL } from 'node:url';
import { readdir, readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export type Row = Record<string, any>;
export type Q = (sql: string, params?: unknown[]) => Promise<Row[]>;
export interface Db { q: Q; tx<T>(fn: (q: Q) => Promise<T>): Promise<T>; close(): Promise<void>; }

const DIR = fileURLToPath(new URL('../migrations/', import.meta.url));

/** PostgreSQL when a URL is given; otherwise an embedded PostgreSQL (PGlite) in a folder, or in memory for tests. */
export async function openDb(o: { url?: string; dir?: string }): Promise<Db> {
  const db = o.url ? postgres(o.url) : await embedded(o.dir);
  await migrate(db);
  return db;
}

function postgres(url: string): Db {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  pool.on('error', e => console.error('Idle database connection failed:', e.message));
  return {
    q: async (s, p) => (await pool.query(s, p as any[])).rows,
    async tx(fn) {
      const c = await pool.connect();
      let broken: Error | undefined;
      try {
        await c.query('begin');
        const r = await fn(async (s, p) => (await c.query(s, p as any[])).rows);
        await c.query('commit');
        return r;
      } catch (e) {
        await c.query('rollback').catch(x => { broken = x; });
        throw e;
      } finally { c.release(broken); }
    },
    close: () => pool.end(),
  };
}

async function embedded(dir?: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dir) await mkdir(dir, { recursive: true });
  const p = await PGlite.create(dir ?? 'memory://');
  return {
    q: async (s, v) => (await p.query<Row>(s, v as any[])).rows,
    tx: fn => p.transaction(t => fn(async (s, v) => (await t.query<Row>(s, v as any[])).rows)) as Promise<any>,
    close: () => p.close(),
  };
}

async function migrate(db: Db) {
  const files = (await readdir(DIR)).filter(f => f.endsWith('.sql')).sort();
  await db.tx(async q => {
    await q('select pg_advisory_xact_lock(727411)');
    await q('create table if not exists migrations (name text primary key, at timestamptz not null default now())');
    const done = new Set((await q('select name from migrations')).map(r => r.name));
    for (const f of files) {
      if (done.has(f)) continue;
      // Migrations hold plain statements only, so a semicolon at a line's end always ends one.
      const sql = (await readFile(DIR + f, 'utf8')).replace(/--.*$/gm, '');
      for (const s of sql.split(/;\s*$/m)) if (s.trim()) await q(s);
      await q('insert into migrations (name) values ($1)', [f]);
    }
  });
}
