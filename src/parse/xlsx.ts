// exceljs: read-excel-file returns Date objects/numbers (not display strings) and does not expose hidden-sheet state.
import ExcelJS from 'exceljs';
import { format, getFormatFromId, isDateFormat } from 'numfmt';
import { ParseError } from '../errors';
import type { Merge } from '../renderers/table';

// exceljs drops the numFmtId and reports these built-ins with codes that differ from what Excel shows (ids 14, 22, 37-40, 47).
// ponytail: a custom format spelled exactly like one of these is remapped too; exceljs gives no way to tell them apart.
const BUILTIN: Record<string, number> = { 'mm-dd-yy': 14, 'm/d/yy "h":mm': 22, '#,##0 ;(#,##0)': 37, '#,##0 ;[Red](#,##0)': 38, '#,##0.00 ;(#,##0.00)': 39, '#,##0.00 ;[Red](#,##0.00)': 40, 'mmss.0': 47 };
const MAX_FMT = 255; // Excel's own limit on format code length; longer codes show the raw value
const MAX_CELL = 32_767; // Excel's cell text limit: a formatted value longer than this (and than the raw value) shows raw
const DAY = 86_400_000;
const isoDate = (v: Date) => {
  const d = v.toISOString();
  return d.endsWith('T00:00:00.000Z') ? d.slice(0, 10) : `${d.slice(0, 10)} ${d.slice(11, 19)}`;
};

/** Display string for a cell value under its Excel number format; any format problem shows the raw value. */
export function formatCell(value: number | string | Date, numFmt?: string, date1904 = false): string {
  const raw = value instanceof Date ? isoDate(value) : String(value);
  if (!numFmt || numFmt === 'General' || numFmt.length > MAX_FMT) return raw;
  const fmt = BUILTIN[numFmt] !== undefined ? getFormatFromId(BUILTIN[numFmt]!) : numFmt;
  const limit = Math.max(raw.length, MAX_CELL);
  // each `@` repeats a text value: skip formatting when the output would exceed the limit anyway
  if (typeof value === 'string' && raw.length * (fmt.split('@').length - 1) > limit) return raw;
  try {
    let v = value;
    if (v instanceof Date) v = v.getTime() / DAY + 25569 - (date1904 ? 1462 : 0); // exceljs UTC Date back to the stored serial
    // numfmt only knows the 1900 system: shift 1904 dates, but not elapsed durations ([h], [mm], [ss])
    if (typeof v === 'number' && date1904 && isDateFormat(fmt) && !/\[(h+|m+|s+)\]/i.test(fmt)) v += 1462;
    const out = format(fmt, v);
    return out.length > limit ? raw : out;
  } catch {
    return raw;
  }
}

function show(cell: ExcelJS.Cell, date1904: boolean): string {
  let v = cell.value;
  if (v && typeof v === 'object' && 'formula' in v || (v && typeof v === 'object' && 'sharedFormula' in v)) v = (v as { result?: ExcelJS.CellValue }).result ?? null;
  if (v instanceof Date || typeof v === 'number' || typeof v === 'string') return formatCell(v, cell.numFmt, date1904);
  // .text never evaluates formulas; it yields the stored string/result
  return cell.text;
}

// ponytail: output cap (rows x cols plus total slot cap), a tiny file can declare XFD1048576; upgrade path is streaming/chunked parsing.
const MAX_ROWS = 200_000;
const MAX_COLS = 1_000;
const MAX_SLOTS = 5_000_000; // sum of per-row last columns, checked before allocating
// ponytail: total output chars per workbook (one shared string shown in many cells counts each time); 50M chars is
// ~100 MB of UTF-16 at worst. Upgrade path: virtualised/streamed rows instead of whole-workbook string arrays.
const MAX_CHARS = 50_000_000;

export type Sheet = { name: string; rows: string[][]; merges: Merge[] };

const MAX_MERGES = 10_000; // only the first 10,000 declared merges are considered
const REF = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6}):\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/;
const colNo = (s: string) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

// Hostile-file safe: invalid refs, single cells, merges outside the grid and ones overlapping an earlier merge are
// ignored; the rest are clipped to the grid (rows x widest row), so a merge never covers more than the parsed data.
function toMerges(refs: unknown, nRows: number, nCols: number): Merge[] {
  const out: Merge[] = [];
  for (const ref of Array.isArray(refs) ? refs.slice(0, MAX_MERGES) : []) {
    const m = typeof ref === 'string' ? REF.exec(ref) : null;
    if (!m) continue;
    const [r1, c1, r2, c2] = [+m[2]! - 1, colNo(m[1]!) - 1, +m[4]! - 1, colNo(m[3]!) - 1];
    const t = Math.min(r1, r2), l = Math.min(c1, c2);
    const b = Math.min(Math.max(r1, r2), nRows - 1), r = Math.min(Math.max(c1, c2), nCols - 1);
    if (t > b || l > r || (t === b && l === r)) continue;
    // ponytail: O(n^2) overlap check, bounded by MAX_MERGES (~50M comparisons worst case); use an interval tree if the cap grows.
    if (out.some(([T, L, B, R]) => t <= B && T <= b && l <= R && L <= r)) continue;
    out.push([t, l, b, r]);
  }
  return out;
}

type WsProto = { _parseMergeCells(model: { mergeCells?: unknown }): void };
// exceljs applies merges on load by creating every cell in each range (A1:XFD1048576 runs out of memory) and throws
// on overlapping merges. Keep the raw refs instead; we validate and clip them ourselves.
function keepRawMerges() {
  const proto = Object.getPrototypeOf(new ExcelJS.Workbook().addWorksheet('x')) as WsProto;
  proto._parseMergeCells = function (this: { rawMerges?: unknown }, model) {
    this.rawMerges = model.mergeCells;
  };
}

export async function parseXlsx(buf: ArrayBuffer): Promise<Sheet[]> {
  try {
    keepRawMerges();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const date1904 = !!wb.properties.date1904;
    let chars = 0;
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
            const t = show(cell, date1904);
            if ((chars += t.length) > MAX_CHARS) throw new ParseError('sheet too large');
            cells.push([r, c, t]);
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
        let cols = 0;
        for (const c of last.values()) cols = Math.max(cols, c);
        return { name: ws.name, rows, merges: toMerges((ws as { rawMerges?: unknown }).rawMerges, maxR, cols) };
      });
  } catch (e) {
    throw e instanceof ParseError ? e : new ParseError('failed to parse xlsx', { cause: e });
  }
}
