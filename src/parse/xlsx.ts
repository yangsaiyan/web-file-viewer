// exceljs: read-excel-file returns Date objects/numbers (not display strings) and does not expose hidden-sheet state.
import ExcelJS from 'exceljs';
import { ParseError } from '../errors';

function show(cell: ExcelJS.Cell): string {
  const v = cell.value;
  if (v instanceof Date) {
    const d = v.toISOString();
    return d.endsWith('T00:00:00.000Z') ? d.slice(0, 10) : `${d.slice(0, 10)} ${d.slice(11, 19)}`;
  }
  // .text never evaluates formulas; it yields the stored string/result
  return cell.text;
}

export async function parseXlsx(buf: ArrayBuffer): Promise<{ name: string; rows: string[][] }[]> {
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    return wb.worksheets
      .filter((ws) => ws.state === 'visible')
      .map((ws) => {
        const rows: string[][] = [];
        ws.eachRow({ includeEmpty: true }, (row, r) => {
          const out: string[] = [];
          for (let c = 1; c <= row.cellCount; c++) out.push(show(row.getCell(c)));
          rows[r - 1] = out;
        });
        for (let i = 0; i < rows.length; i++) rows[i] ??= [];
        return { name: ws.name, rows };
      });
  } catch (e) {
    throw new ParseError('failed to parse xlsx', { cause: e });
  }
}
