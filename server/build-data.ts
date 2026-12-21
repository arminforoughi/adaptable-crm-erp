import { z } from 'zod';
import { Fail, newId } from './auth.ts';

const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/).refine(k => !Object.hasOwn(Object.prototype, k));
const cell = z.union([z.string().max(1000), z.number().finite()]);
export const records = z.array(z.strictObject({
  key: z.string().min(1).max(100), entity: key,
  cells: z.record(key, cell), source: z.enum(['sample', 'import']),
})).max(1000);
export const documents = z.array(z.strictObject({
  name: z.string().min(1).max(200),
  text: z.string().trim().min(1).max(60000).optional(),
  sheets: z.array(z.strictObject({
    name: z.string().max(100), headers: z.array(z.string().max(100)).min(1).max(24),
    rows: z.array(z.array(cell).max(24)).max(1000),
  }).refine(s => new Set(s.headers).size === s.headers.length && s.headers.every(h => h.trim()), 'Use distinct non-empty column headers')
    .refine(s => s.rows.every(r => r.length <= s.headers.length), 'Row has more cells than column headers')
  ).max(12).optional(),
}).refine(d => !!d.text || !!d.sheets?.length, 'File has no readable text or sheets')).max(3).refine(d => JSON.stringify(d).length <= 250000, 'Files contain too much data (250 KB extracted limit)')
  .refine(d => d.reduce((n, x) => n + (x.sheets ?? []).reduce((m, s) => m + s.rows.length, 0), 0) <= 1000, 'Import at most 1,000 spreadsheet rows');
export const mappings = z.array(z.strictObject({
  document: z.number().int().min(0).max(2), sheet: z.number().int().min(0).max(11), entity: key,
  fields: z.array(z.strictObject({ field: key, column: z.number().int().min(0).max(23), targetField: key.optional() })).max(24),
})).max(36);
type Field = { key: string; label: string; type: string; required?: boolean; unique?: boolean; min?: number; options?: string[]; target?: string };
type Design = { entities: { key: string; label: string; fields: Field[] }[] };
export type BuildRecord = z.infer<typeof records>[number];

/** Validate the entire batch before opening a write transaction. Keys are local, not database IDs. */
export function validateRecords(spec: Design, input: BuildRecord[]) {
  const ids = new Map(input.map(r => [r.key, newId()]));
  if (ids.size !== input.length) throw new Fail(400, 'Duplicate record key');
  const unique = new Set<string>();
  return input.map(r => {
    const entity = spec.entities.find(e => e.key === r.entity);
    if (!entity) throw new Fail(400, 'Unknown collection: ' + r.entity);
    const cells: Record<string, string | number> = {};
    if (Object.keys(r.cells).some(k => !entity.fields.some(f => f.key === k))) throw new Fail(400, 'Unknown record field');
    for (const f of entity.fields) {
      const raw = r.cells[f.key], v = typeof raw === 'string' ? raw.trim() : raw;
      const fail = () => { throw new Fail(400, `${entity.label} / ${r.key}: invalid ${f.label}`); };
      if (v === undefined || v === '') { if (f.required) fail(); continue; }
      if (f.type === 'number') { if (typeof v !== 'number' || !Number.isFinite(v) || v < (f.min ?? -Infinity)) fail(); }
      else {
        if (typeof v !== 'string') fail();
        if (f.type === 'date' && !z.iso.date().safeParse(v).success) fail();
        if (f.type === 'email' && !z.email().safeParse(v).success) fail();
        if (f.type === 'select' && !f.options?.includes(v as string)) fail();
        if (f.target && !input.some(x => x.key === v && x.entity === f.target)) fail();
      }
      if (f.unique) {
        const k = JSON.stringify([r.entity, f.key, v]);
        if (unique.has(k)) throw new Fail(400, `${entity.label}: duplicate ${f.label}`);
        unique.add(k);
      }
      cells[f.key] = f.target ? ids.get(v as string)! : v!;
    }
    return { id: ids.get(r.key)!, entity: r.entity, cells, source: r.source };
  });
}

/** One sheet can supply several normalized entities. Merge repeated entries without importing twice. */
export function normalizeMappings(spec: Design, docs: z.infer<typeof documents>, maps: z.infer<typeof mappings>) {
  const merged = new Map<string, z.infer<typeof mappings>[number]>();
  for (const m of maps) {
    const d = docs[m.document], sheet = d?.sheets?.[m.sheet], entity = spec.entities.find(e => e.key === m.entity);
    if (!sheet) throw new Fail(400, `Unknown source: document ${m.document}, sheet ${m.sheet}. Use the provided zero-based indexes; a CSV has sheet 0.`);
    if (!entity) throw new Fail(400, `${d.name} / ${sheet.name}: unknown entity ${m.entity}. Use an entity key from the design.`);
    const id = `${m.document}:${m.sheet}:${m.entity}`;
    const entry = merged.get(id) ?? { ...m, fields: [] };
    for (const mapping of m.fields) {
      const f = entity.fields.find(f => f.key === mapping.field);
      if (!f || mapping.column >= sheet.headers.length) throw new Fail(400, `${d.name} / ${sheet.name}: unknown field ${mapping.field} or column ${mapping.column}. Use the supplied field keys and zero-based column indexes.`);
      const previous = entry.fields.find(f => f.field === mapping.field);
      if (previous && (previous.column !== mapping.column || previous.targetField !== mapping.targetField)) throw new Fail(400, `${d.name} / ${sheet.name}: conflicting columns for ${entity.label}.${f.label}. Return one unambiguous mapping for this field.`);
      if (!previous) entry.fields.push(mapping);
    }
    merged.set(id, entry);
  }
  return [...merged.values()];
}

/** Copy spreadsheet values directly; AI only chooses columns and relationship lookup fields. */
export function mapSheets(spec: Design, docs: z.infer<typeof documents>, maps: z.infer<typeof mappings>) {
  const out: BuildRecord[] = [], lookups: { record: BuildRecord; field: Field; value: string; targetField: string }[] = [];
  for (const m of normalizeMappings(spec, docs, maps)) {
    const sheet = docs[m.document].sheets![m.sheet], entity = spec.entities.find(e => e.key === m.entity)!;
    sheet.rows.forEach((row, index) => {
      const record: BuildRecord = { key: `sheet:${m.document}:${m.sheet}:${m.entity}:${index}`, entity: m.entity, cells: {}, source: 'import' };
      for (const mapping of m.fields) {
        const f = entity.fields.find(f => f.key === mapping.field);
        if (!f || mapping.column >= sheet.headers.length) throw new Fail(400, 'Unknown mapped field or column');
        let v = row[mapping.column];
        if (v === undefined || v === '') continue;
        if (f.target) {
          if (!mapping.targetField || !spec.entities.find(e => e.key === f.target)?.fields.some(x => x.key === mapping.targetField && !x.target)) throw new Fail(400, 'Invalid relationship lookup field');
          lookups.push({ record, field: f, value: String(v).trim(), targetField: mapping.targetField });
        } else {
          if (f.type === 'number' && typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) v = Number(v);
          else if (f.type !== 'number') v = String(v).trim();
          if (f.type === 'select') v = f.options?.find(o => o.toLowerCase() === String(v).toLowerCase()) ?? v;
          record.cells[f.key] = v;
        }
      }
      out.push(record);
    });
  }
  // Flat CSVs repeat parent data (e.g. the same customer on several orders).
  // Only collapse identical parent values; never merge conflicting business data.
  const signature = (r: BuildRecord) => JSON.stringify([
    Object.entries(r.cells).sort(([a], [b]) => a.localeCompare(b)),
    lookups.filter(l => l.record === r).map(l => [l.field.key, l.targetField, l.value]).sort(),
  ]);
  const removed = new Set<BuildRecord>(), aliases = new Map<string, string>();
  for (const l of lookups) {
    const matches = out.filter(r => !removed.has(r) && r.entity === l.field.target && String(r.cells[l.targetField] ?? '').trim() === l.value);
    if (!matches.length || matches.some(r => signature(r) !== signature(matches[0]))) throw new Fail(400, `Cannot uniquely link ${l.field.label}: ${l.value}. Correct conflicting source values or the relationship mapping.`);
    for (const duplicate of matches.slice(1)) { removed.add(duplicate); aliases.set(duplicate.key, matches[0].key); }
  }
  const canonical = (key: string): string => aliases.has(key) ? canonical(aliases.get(key)!) : key;
  for (const l of lookups.filter(l => !removed.has(l.record))) {
    const match = out.find(r => !removed.has(r) && r.entity === l.field.target && String(r.cells[l.targetField] ?? '').trim() === l.value)!;
    l.record.cells[l.field.key] = canonical(match.key);
  }
  return out.filter(r => !removed.has(r));
}
