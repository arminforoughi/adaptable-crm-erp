import readXlsxFile from 'read-excel-file/browser';
import Papa from 'papaparse';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/build/pdf.mjs';

GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs';
const value = v => v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'number' ? v : String(v ?? '').trim();
function sheet(name, rows) {
  rows = rows.filter(r => r.some(v => v !== null && v !== ''));
  // Common exports include empty trailing columns; discard only columns with no data at all.
  while (rows.length && rows[0].length && rows.every(r => r.length <= rows[0].length && !String(r[rows[0].length - 1] ?? '').trim())) {
    const columns = rows[0].length - 1;
    rows.forEach(r => { if (r.length > columns) r.length = columns; });
  }
  const headers = rows.shift()?.map(v => String(v ?? '').trim()) ?? [];
  if (!headers.length || headers.length > 24 || headers.some(h => !h || h.length > 100) || new Set(headers).size !== headers.length) throw Error(`${name}: use 1–24 distinct, non-empty column headers on the first row.`);
  const data = rows.map(r => r.map(value));
  if (data.length > 1000 || data.some(r => r.length > headers.length || r.some(v => typeof v === 'string' && v.length > 1000))) throw Error(`${name}: too many rows, extra columns, or a cell exceeds 1,000 characters.`);
  return { name, headers, rows: data };
}
export async function extractDocument(file) {
  if (file.size > 5 * 1024 * 1024) throw Error('Files must be 5 MB or smaller.');
  const name = file.name;
  if (name.length > 200) throw Error('Filename is too long.');
  if (/\.csv$/i.test(name)) {
    const parsed = Papa.parse(await file.text(), { skipEmptyLines: 'greedy' });
    const errors = parsed.errors.filter(e => e.code !== 'UndetectableDelimiter');
    if (errors.length) throw Error(`${name}: invalid CSV (${errors[0].message}).`);
    return { name, sheets: [sheet('Sheet 1', parsed.data)] };
  }
  if (/\.xlsx$/i.test(name)) {
    const workbook = await readXlsxFile(file, { worker: false });
    if (workbook.length > 12) throw Error('Workbooks may contain at most 12 sheets.');
    const sheets = [];
    for (const { sheet: name, data: rows } of workbook) {
      if (rows.some(r => r.some(v => v !== null && v !== ''))) sheets.push(sheet(name, rows));
    }
    if (!sheets.length) throw Error(`${name}: workbook is empty.`);
    return { name, sheets };
  }
  if (/\.pdf$/i.test(name)) {
    const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, useSystemFonts: true });
    let pdf;
    try {
      pdf = await task.promise;
      if (pdf.numPages > 30) throw Error('PDFs may contain at most 30 pages.');
      let text = '';
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i), content = await page.getTextContent();
        text += `\n[Page ${i}]\n` + content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('');
        if (text.length > 60000) throw Error('PDF text exceeds 60,000 characters.');
      }
      if (!text.replace(/\[Page \d+\]/g, '').trim()) throw Error('This PDF has no selectable text. Scanned PDFs need OCR, which is not supported yet.');
      return { name, text };
    } catch (e) {
      if (e.name === 'PasswordException') throw Error(`${name}: encrypted PDFs are not supported. Upload an unlocked copy.`);
      if (e.name === 'InvalidPDFException') throw Error(`${name}: this is not a readable PDF. Export a new PDF and retry.`);
      throw e;
    } finally { await task.destroy(); }
  }
  throw Error('Supported files: CSV, XLSX and text-based PDF.');
}
