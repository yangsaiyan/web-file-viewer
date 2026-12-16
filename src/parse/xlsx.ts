// exceljs: read-excel-file returns Date objects/numbers (not display strings) and does not expose hidden-sheet state.
import ExcelJS from 'exceljs';
import { format, getFormatFromId, isDateFormat } from 'numfmt';
import { ParseError } from '../errors';

// exceljs drops the numFmtId and reports these built-ins with codes that differ from what Excel shows (ids 14, 22, 37-40, 47).
// ponytail: a custom format spelled exactly like one of these is remapped too; exceljs gives no way to tell them apart.
const BUILTIN: Record<string, number> = { 'mm-dd-yy': 14, 'm/d/yy "h":mm': 22, '#,##0 ;(#,##0)': 37, '#,##0 ;[Red](#,##0)': 38, '#,##0.00 ;(#,##0.00)': 39, '#,##0.00 ;[Red](#,##0.00)': 40, 'mmss.0': 47 };
const MAX_FMT = 255; // Excel's own limit on format code length; longer codes show the raw value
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
  try {
    let v = value;
    if (v instanceof Date) v = v.getTime() / DAY + 25569 - (date1904 ? 1462 : 0); // exceljs UTC Date back to the stored serial
    // numfmt only knows the 1900 system: shift 1904 dates, but not elapsed durations ([h], [mm], [ss])
    if (typeof v === 'number' && date1904 && isDateFormat(fmt) && !/\[(h+|m+|s+)\]/i.test(fmt)) v += 1462;
    return format(fmt, v);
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

export async function parseXlsx(buf: ArrayBuffer): Promise<{ name: string; rows: string[][] }[]> {
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const date1904 = !!wb.properties.date1904;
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
            cells.push([r, c, show(cell, date1904)]);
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
