import { z } from 'zod';
import { Fail } from './auth.ts';
import { documents, type BuildRecord } from './build-data.ts';

/** Lossless, flat spreadsheet fallback when the model cannot produce a valid mapping. */
export function flatFileBuild(docs: z.infer<typeof documents>, importData: boolean) {
  const entities: { key: string; label: string; view: 'table'; fields: { key: string; label: string; type: 'text' | 'number' | 'date' | 'email'; required?: boolean }[] }[] = [];
  const batch: BuildRecord[] = [], warnings = ['Automatic relational mapping was not reliable. This preview uses one collection per sheet to preserve your source data.'];
  docs.forEach((d, di) => d.sheets?.forEach((s, si) => {
    if (entities.length >= 12) throw new Fail(400, 'Use at most 12 sheets when importing without relational mappings.');
    const entity = `file_${di}_${si}`;
    const fields = s.headers.map((header, column) => {
      const values = s.rows.map(r => r[column]).filter(v => v !== undefined && String(v).trim() !== '');
      let type: 'text' | 'number' | 'date' | 'email' = 'text';
      if (column > 0 && values.length) {
        if (!/(id|code|phone|zip|postal|vin)/i.test(header) && values.every(v => (typeof v === 'number' || /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(String(v))) && Number.isFinite(Number(v)) && Math.abs(Number(v)) <= Number.MAX_SAFE_INTEGER)) type = 'number';
        else if (values.every(v => z.iso.date().safeParse(v).success)) type = 'date';
        else if (values.every(v => z.email().safeParse(v).success)) type = 'email';
      }
      return { key: `column_${column}`, label: header.trim().slice(0, 60), type, ...(column === 0 ? { required: true } : {}) };
    });
    entities.push({ key: entity, label: (d.sheets!.length === 1 ? d.name.replace(/\.[^.]+$/, '') : s.name).slice(0, 60) || 'Records', view: 'table', fields });
    if (importData) s.rows.forEach((row, ri) => {
      const cells: Record<string, string | number> = {};
      for (const [ci, f] of fields.entries()) {
        const v = row[ci];
        if (v === undefined || String(v).trim() === '') {
          if (ci === 0) { cells[f.key] = `Row ${ri + 2}`; warnings.push(`${d.name} / ${s.name}, row ${ri + 2}: blank title displayed as "Row ${ri + 2}".`); }
          continue;
        }
        cells[f.key] = f.type === 'number' ? Number(v) : String(v).trim();
      }
      batch.push({ key: `${entity}:${ri}`, entity, cells, source: 'import' });
    });
  }));
  return { spec: { name: (docs[0].name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Imported app'), accent: '#225599', layout: 'side' as const, entities }, batch, warnings, mappingNotes: [] as string[] };
}
