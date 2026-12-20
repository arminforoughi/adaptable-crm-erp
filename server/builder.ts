import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Db, Q, Row } from './db.ts';
import { Fail, newId, Limiter } from './auth.ts';
import { run, type Nexus } from './nexus.ts';

const key = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,39}$/)
  .refine((k) => !Object.hasOwn(Object.prototype, k));
const label = z.string().trim().min(1).max(60);
const field = z.strictObject({
  key,
  label,
  type: z.enum(['text', 'number', 'email', 'date', 'select', 'ref']),
  required: z.boolean().optional(),
  unique: z.boolean().optional(),
  min: z.number().optional(),
  target: key.optional(),
  options: z.array(label).min(2).max(30).optional(),
});
const view = z.enum(['table', 'cards']);
const entity = z.strictObject({ key, label, view, fields: z.array(field).min(1).max(24) });
const style = { name: label, accent: z.string().regex(/^#[a-fA-F0-9]{6}$/), layout: z.enum(['side', 'top']) };
const design = z.strictObject({ ...style, entities: z.array(entity).min(1).max(12) });
type Design = z.infer<typeof design>;
const patch = z
  .strictObject(style)
  .partial()
  .extend({
    order:z.array(key).max(12).optional(),
    create: z.array(entity).max(12).optional(),
    pages: z
      .array(
        z.strictObject({
          key,
          label: label.optional(),
          view: view.optional(),
          choices:z.array(z.strictObject({key,options:z.array(label)})).optional(),
          rename: z.array(z.strictObject({ key, label })).optional(),
          add: z.array(field).optional(),
        }),
      )
      .max(12)
      .optional(),
  });
function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Fail(400, message);
}
function validate(s: Design) {
  const resolved = new Set<string>();
  ensure(new Set(s.entities.map((e) => e.key)).size === s.entities.length, 'Duplicate entity key');
  for (const e of s.entities) {
    ensure(
      e.fields[0].type === 'text' && e.fields[0].required,
      'Start each entity with a required text field',
    );
    ensure(new Set(e.fields.map((f) => f.key)).size === e.fields.length, 'Duplicate field key');
    for (const f of e.fields) {
      ensure(
        f.type === 'select' ? f.options && new Set(f.options).size === f.options.length : !f.options,
        'Check select options',
      );
      ensure(
        f.type === 'ref' ? s.entities.some((t) => t.key === f.target) : !f.target,
        'Check relationship target',
      );
      ensure(f.type === 'number' || f.min === undefined, 'Only numbers support minimums');
    }
  }
  for (const _ of s.entities)
    for (const e of s.entities)
      if (e.fields.every((f) => !f.required || !f.target || resolved.has(f.target))) resolved.add(e.key);
  ensure(resolved.size === s.entities.length, 'Required relationships form a cycle');
  return s;
}
function revise(old: Design, { create = [], pages = [], order, ...style }: z.infer<typeof patch>) {
  const s = { ...structuredClone(old), ...style };
  for (const p of pages) {
    const e = s.entities.find((x) => x.key === p.key);
    ensure(e, 'Unknown page');
    if (p.label) e.label = p.label;
    if (p.view) e.view = p.view;
    for (const c of p.choices??[]){
      const f=e.fields.find(x=>x.key===c.key)
      ensure(f?.options,'Choose an existing select field')
      f.options=[...new Set([...f.options,...c.options])]
    }
    for (const r of p.rename ?? []) {
      const f = e.fields.find((x) => x.key === r.key);
      ensure(f, 'Unknown field');
      f.label = r.label;
    }
    for (const f of p.add ?? []) {
      ensure(!f.required, 'Added fields must be optional');
      e.fields.push(f);
    }
  }
  s.entities.push(...create);
  if(order){
    const rank=(k:string)=>order.includes(k)?order.indexOf(k):order.length
    s.entities.sort((a,b)=>rank(a.key)-rank(b.key))
  }
  return validate(design.parse(s));
}

const prompt = z.string().trim().min(3).max(1500);
const revision = z.number().int().positive();
const write = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('save'),
    revision,
    entity: key,
    id: z.uuid().optional(),
    cells: z.record(key, z.union([z.string().max(1000), z.number()])),
  }),
  z.strictObject({ action: z.literal('delete'), revision, id: z.uuid() }),
]);
async function mutate(q: Q, id: string, s: Design, b: z.infer<typeof write>) {
  // The caller holds the app row lock throughout validation and writing.
  const row = b.id
    ? (await q('select entity,id from app_rows where app_id=$1 and id=$2', [id, b.id]))[0]
    : undefined;
  if (b.id && !row) throw new Fail(404, 'Record not found');
  if (b.action === 'delete') {
    for (const e of s.entities)
      for (const f of e.fields)
        if (
          f.target === row!.entity &&
          (
            await q(
              'select 1 from app_rows where app_id=$1 and entity=$2 and cells->>($3::text)=$4 limit 1',
              [id, e.key, f.key, b.id],
            )
          ).length
        )
          throw new Fail(409, 'Remove links from ' + e.label + ' first.');
    await q('delete from app_rows where app_id=$1 and id=$2', [id, b.id]);
    return;
  }
  const e = s.entities.find((x) => x.key === b.entity);
  ensure(e && (!row || row.entity === e.key), 'Unknown collection');
  ensure(
    Object.keys(b.cells).every((k) => e.fields.some((f) => f.key === k)),
    'Unknown field',
  );
  const cells: Record<string, string | number> = {};
  for (const f of e.fields) {
    const raw = b.cells[f.key],
      v = typeof raw === 'string' ? raw.trim() : raw;
    if (v === undefined || v === '') {
      ensure(!f.required, f.label + ' is required');
      continue;
    }
    const error = 'Invalid ' + f.label;
    if (f.type === 'number') ensure(typeof v === 'number' && v >= (f.min ?? -Infinity), error);
    else {
      ensure(typeof v === 'string', error);
      if (f.type === 'date') ensure(z.iso.date().safeParse(v).success, error);
      if (f.type === 'email') ensure(z.email().safeParse(v).success, error);
      if (f.type === 'select') ensure(f.options!.includes(v), error);
      if (f.target)
        ensure(
          z.uuid().safeParse(v).success &&
            (await q('select 1 from app_rows where app_id=$1 and entity=$2 and id=$3', [id, f.target, v]))
              .length,
          error,
        );
    }
    if (f.unique)
      ensure(
        !(
          await q(
            'select 1 from app_rows where app_id=$1 and entity=$2 and id is distinct from $3::uuid and cells->($4::text)=$5::jsonb limit 1',
            [id, e.key, b.id ?? null, f.key, JSON.stringify(v)],
          )
        ).length,
        f.label + ' already exists',
      );
    cells[f.key] = v;
  }
  if (row)
    await q('update app_rows set cells=$3 where app_id=$1 and id=$2', [id, row.id, JSON.stringify(cells)]);
  else
    await q('insert into app_rows(app_id,id,entity,cells) values($1,$2,$3,$4)', [
      id,
      newId(),
      e.key,
      JSON.stringify(cells),
    ]);
}

export function builder(
  app: FastifyInstance,
  db: Db,
  requireBuilder: (req: FastifyRequest) => Promise<Row>,
  nexus: Nexus,
  lim: Limiter,
  assets?:Record<string,string>,
) {
const resource = (path: string) => assets ? assets['ai/'+path] : readFileSync(new URL('../ai/' + path, import.meta.url), 'utf8');
const createGuide = resource('instructions/create.md'),
  editGuide = resource('instructions/edit.md');
const starter = validate(design.parse(JSON.parse(resource('examples/studio.json'))));

  const base = '/api/apps';
  async function load(q: Q, id: string, owner: string, rev?: number) {
    const [a] = await q(
      'select id,spec,revision from built_apps where id=$1 and owner_id=$2' +
        (rev ? ' for update' : ' for share'),
      [id, owner],
    );
    if (!a) throw new Fail(404, 'App not found');
    if (rev && a.revision !== rev) throw new Fail(409, 'App changed. Reload before editing.');
    return a;
  }
  const identify = async (req: FastifyRequest) => ({
    owner: (await requireBuilder(req)).id,
    id: z.uuid().parse((req.params as Row).id),
  });
  async function count(owner: string) {
    lim.check('ai:' + owner, 40);
    lim.fail('ai:' + owner);
    const day = new Date().toISOString().slice(0, 10);
    await db.tx(async q => {
      for (const [user, max] of [['@global', 200], [owner, 40]] as const) {
        const [usage] = await q('insert into ai_usage(user_id,day,n) values($1,$2,1) on conflict(user_id,day) do update set n=ai_usage.n+1 returning n', [user, day]);
        if (usage.n > max) throw new Fail(429, user === owner ? 'Your daily generation limit has been reached. Try again tomorrow.' : 'Tellbase has reached its daily generation limit. Try again tomorrow.');
      }
    });
  }
  app.get(base, async (req) =>
    db.q(
      "select id,spec->>'name' as name,spec->>'accent' as accent from built_apps where owner_id=$1 order by updated_at desc",
      [(await requireBuilder(req)).id],
    ),
  );
  app.post(base, async (req) => {
    const owner = (await requireBuilder(req)).id;
    const b = z
      .union([z.strictObject({ prompt }), z.strictObject({ template: z.literal('studio') })])
      .parse(req.body);
    if ('prompt' in b) await count(owner);
    const result =
      'prompt' in b ? await run(nexus, createGuide, b.prompt, design, validate) : { out: starter, by: null };
    const id = newId(),
      spec = JSON.stringify(result.out);
    await db.tx(async (q) => {
      await q('insert into built_apps(id,owner_id,spec) values($1,$2,$3)', [id, owner, spec]);
      await q('insert into app_versions values($1,1,$2,$3)', [
        id,
        'prompt' in b ? b.prompt : 'Studio Desk template',
        spec,
      ]);
    });
    return { id, by: result.by };
  });
  app.get(base + '/:id', async (req) => {
    const { owner, id } = await identify(req);
    return db.tx(async (q) => ({
      ...(await load(q, id, owner)),
      rows: await q('select id,entity,cells from app_rows where app_id=$1 order by id', [id]),
      history: await q('select version,prompt from app_versions where app_id=$1 order by version', [id]),
    }));
  });
  app.post(base + '/:id/records', async (req) => {
    const { owner, id } = await identify(req),
      b = write.parse(req.body);
    return db.tx(async (q) => {
      const a = await load(q, id, owner, b.revision);
      await mutate(q, id, a.spec, b);
      await q('update built_apps set revision=revision+1,updated_at=now() where id=$1', [id]);
      return { ok: true };
    });
  });
  app.post(base + '/:id/undo', async (req) => {
    const { owner, id } = await identify(req);
    const b = z.strictObject({ revision }).parse(req.body);
    return db.tx(async (q) => {
      await load(q, id, owner, b.revision);
      const [latest, previous] = await q(
        'select version,spec from app_versions where app_id=$1 order by version desc limit 2',
        [id],
      );
      ensure(previous, 'No design changes to undo');
      // Edits are additive. Only newly added entities and fields can lose data.
      const spec: Design = previous.spec;
      const rows = await q('select entity,cells from app_rows where app_id=$1', [id]);
      for (const row of rows) {
        const e = spec.entities.find((x) => x.key === row.entity);
        ensure(
          e && Object.keys(row.cells).every((k) => e.fields.some((f) => f.key === k)),
          'Undo would remove saved data. Clear the new fields or records first.',
        );
      }
      await q('update built_apps set spec=$1,revision=revision+1,updated_at=now() where id=$2', [
        JSON.stringify(spec),
        id,
      ]);
      await q('delete from app_versions where app_id=$1 and version=$2', [id, latest.version]);
      return { ok: true };
    });
  });
  app.post(base + '/:id/edit', async (req) => {
    const { owner, id } = await identify(req),
      b = z.strictObject({ prompt, revision, page:key.optional() }).parse(req.body);
    const old = await load(db.q, id, owner, b.revision);
    await count(owner);
    const { out, by } = await run(
      nexus,
      editGuide,
      JSON.stringify({ design: old.spec, activePage:b.page, request: b.prompt }),
      patch,
      (p) => {
        const next=revise(old.spec,p)
        ensure(!isDeepStrictEqual(old.spec,next),'No changes. Try again with a concrete patch for the request. Use the active page where unspecified.')
        return next
      },
    );

    await db.tx(async (q) => {
      await load(q, id, owner, b.revision);
      await q('update built_apps set spec=$1,revision=revision+1,updated_at=now() where id=$2', [
        JSON.stringify(out),
        id,
      ]);
      await q('insert into app_versions values($1,$2,$3,$4)', [
        id,
        b.revision + 1,
        b.prompt,
        JSON.stringify(out),
      ]);
    });
    const changed=out.entities.find(e=>!isDeepStrictEqual(e,old.spec.entities.find((x:z.infer<typeof entity>)=>x.key===e.key)))
    return { by,page:changed?.key };
  });
}
