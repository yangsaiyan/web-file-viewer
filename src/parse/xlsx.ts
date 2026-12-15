// exceljs: read-excel-file returns Date objects/numbers (not display strings) and does not expose hidden-sheet state.
import ExcelJS from 'exceljs';
import { ParseError } from '../errors';

const SYM = '[$€£¥]';
// ponytail: only General/0/0.00/#,##0/#,##0.00/percent (+ currency prefix); anything else shows the raw value. Upgrade path: a full Excel number-format engine.
export function formatNumber(value: number, numFmt?: string): string {
  const raw = String(value);
  if (!numFmt || numFmt === 'General') return raw;
  const m = new RegExp(`^(?:"(${SYM})"|\\[\\$(${SYM}?)-?[0-9A-Fa-f]*\\]|(${SYM}))?(#,##0|0)(?:\\.(0+))?(%)?$`).exec(numFmt);
  if (!m) return raw;
  const cur = m[1] ?? m[2] ?? m[3] ?? '';
  const dec = m[5]?.length ?? 0;
  const v = m[6] ? value * 100 : value;
  const fixed = Math.abs(v).toFixed(dec);
  const [int = '0', frac] = fixed.split('.');
  const body = (m[4] === '0' ? int : int.replace(/\B(?=(\d{3})+$)/g, ',')) + (frac ? '.' + frac : '') + (m[6] ?? '');
  return (v < 0 && Number(fixed) !== 0 ? '-' : '') + cur + body;
}

const isoDate = (v: Date) => {
  const d = v.toISOString();
  return d.endsWith('T00:00:00.000Z') ? d.slice(0, 10) : `${d.slice(0, 10)} ${d.slice(11, 19)}`;
};
function show(cell: ExcelJS.Cell): string {
  let v = cell.value;
  if (v && typeof v === 'object' && 'formula' in v || (v && typeof v === 'object' && 'sharedFormula' in v)) v = (v as { result?: ExcelJS.CellValue }).result ?? null;
  if (v instanceof Date) return isoDate(v);
  if (typeof v === 'number') return formatNumber(v, cell.numFmt);
  // .text never evaluates formulas; it yields the stored string/result
  return cell.text;
}

// ponytail: output cap (rows x cols plus total slot cap), a tiny file can declare XFD1048576; upgrade path is streaming/chunked parsing.
const MAX_ROWS = 200_000;
const MAX_COLS = 1_000;
const MAX_SLOTS = 5_000_000; // sum of per-row last columns, checked before allocating

export async function parseXlsx(buf: ArrayBuffer): Promise<{ name: string; rows: string[][] }[]> {
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    return wb.worksheets
      .filter((ws) => ws.state === 'visible')
      .map((ws) => {
        const cells: [number, number, string][] = [];
        const last = new Map<number, number>(); // row -> last populated column
        let maxR = 0;
        let slots = 0;
        ws.eachRow((row, r) => {
          row.eachCell((cell, c) => {
            if (r > MAX_ROWS || c > MAX_COLS) throw new ParseError('sheet too large');
            cells.push([r, c, show(cell)]);
            const prev = last.get(r) ?? 0;
            if (c > prev) {
              slots += c - prev;
              last.set(r, c);
              if (slots > MAX_SLOTS) throw new ParseError('sheet too large');
            }
            maxR = Math.max(maxR, r);
          });
        });
        // ragged rows: each padded only to its own last column; gap rows are []
        const rows: string[][] = Array.from({ length: maxR }, (_, i) => Array<string>(last.get(i + 1) ?? 0).fill(''));
        for (const [r, c, t] of cells) rows[r - 1]![c - 1] = t;
        return { name: ws.name, rows };
      });
  } catch (e) {
    throw e instanceof ParseError ? e : new ParseError('failed to parse xlsx', { cause: e });
  }
}
