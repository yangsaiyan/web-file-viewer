import { afterEach, expect, it, vi } from 'vitest';
import { parseXlsx } from '../src/parse/xlsx';
import xlsxRenderer from '../src/renderers/xlsx';
import { ParseError } from '../src/errors';
import { xlsxMulti } from './fixtures';

const buf = () => xlsxMulti().buffer.slice(0) as ArrayBuffer;

it('returns visible sheets only', async () => {
  const sheets = await parseXlsx(buf());
  expect(sheets.map((s) => s.name)).toEqual(['Data']);
});
it('renders date cells as dates, not serials', async () => {
  const s = (await parseXlsx(buf()))[0]!;
  expect(s.rows[0]![1]).toBe('3/15/2023');
});
it('keeps formula-looking strings as plain text', async () => {
  const s = (await parseXlsx(buf()))[0]!;
  expect(s.rows[0]![0]).toBe('Hi');
  expect(s.rows[0]![2]).toBe('=HYPERLINK("http://x","y")');
});
it('rejects garbage with ParseError', async () => {
  await expect(parseXlsx(new Uint8Array([1, 2, 3, 4]).buffer)).rejects.toBeInstanceOf(ParseError);
});

afterEach(() => vi.unstubAllGlobals());
function stub(reply: (w: any, m: any) => void) {
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class {
    onmessage: any; onerror: any; onmessageerror: any; terminate = terminate;
    postMessage(m: any) { setTimeout(() => reply(this, m)); }
  });
  return terminate;
}
const ctx = () => ({ signal: new AbortController().signal, options: {} });
const two = { sheets: [{ name: 'A', rows: [['a1']] }, { name: 'B<i>', rows: [['b1'], ['b2']] }] };

it('renders tabs, switches tables, terminates on dispose', async () => {
  const terminate = stub((w) => w.onmessage({ data: two }));
  const c = document.createElement('div');
  const r = await xlsxRenderer(new Blob(['x']), c, ctx());
  const tabs = c.querySelectorAll('[role=tab]');
  expect([...tabs].map((t) => t.textContent)).toEqual(['A', 'B<i>']);
  expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
  expect(c.querySelectorAll('td:not([colspan])').length).toBe(1);
  (tabs[1]! as HTMLElement).click();
  expect(tabs[1]!.getAttribute('aria-selected')).toBe('true');
  expect(c.querySelectorAll('td:not([colspan])').length).toBe(2);
  expect(c.querySelectorAll('table').length).toBe(1);
  expect(r.info?.sheets).toEqual(['A', 'B<i>']);
  r.dispose();
  expect(terminate).toHaveBeenCalled();
});
it('shows empty state with zero visible sheets', async () => {
  stub((w) => w.onmessage({ data: { sheets: [] } }));
  const c = document.createElement('div');
  await xlsxRenderer(new Blob(['x']), c, ctx());
  expect(c.textContent).toContain('No visible sheets');
});
it('maps worker error / onerror / onmessageerror / string src to ParseError', async () => {
  stub((w) => w.onmessage({ data: { error: 'bad' } }));
  await expect(xlsxRenderer(new Blob(['x']), document.createElement('div'), ctx())).rejects.toBeInstanceOf(ParseError);
  stub((w) => w.onerror({ message: 'boom' }));
  await expect(xlsxRenderer(new Blob(['x']), document.createElement('div'), ctx())).rejects.toBeInstanceOf(ParseError);
  const terminate = stub((w) => w.onmessageerror());
  await expect(xlsxRenderer(new Blob(['x']), document.createElement('div'), ctx())).rejects.toBeInstanceOf(ParseError);
  expect(terminate).toHaveBeenCalled();
  await expect(xlsxRenderer('x', document.createElement('div'), ctx())).rejects.toBeInstanceOf(ParseError);
});

import { formatCell } from '../src/parse/xlsx';
import { xlsxCustom } from './fixtures';

const utc = (s: string) => new Date(s + 'Z');
it.each<[number | string | Date, string | undefined, string]>([
  [0.5, '0%', '50%'],
  [0.256, '0.00%', '25.60%'],
  [1234.5, '#,##0.00', '1,234.50'],
  [1234.5, '$#,##0.00', '$1,234.50'],
  [1234.5, '"$"#,##0.00', '$1,234.50'],
  [3, '0.00', '3.00'],
  [1234567, '#,##0', '1,234,567'],
  [42, 'General', '42'],
  [42, undefined, '42'],
  [0.00123, '0.00E+00', '1.23E-03'],
  [-1234.5, '#,##0.00', '-1,234.50'],
  [-1234.5, '$#,##0.00', '-$1,234.50'],
  [1.5, '# ?/?', '1 1/2'],
  [-1234.5, '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)', ' $(1,234.50)'],
  [-3, '[Red]0.00;[Blue](0.00)', '(3.00)'],
  ['abc', '0;-0;0;"t:"@', 't:abc'],
  ['abc', '0.00', 'abc'],
  [1.5, '[h]:mm:ss', '36:00:00'],
  [45000.75, 'yyyy-mm-dd hh:mm', '2023-03-15 18:00'],
  [utc('2023-03-15T18:00:00'), 'd-mmm-yy h:mm AM/PM', '15-Mar-23 6:00 PM'],
  [utc('2023-03-15T00:00:00'), 'General', '2023-03-15'],
  [utc('2023-03-15T18:00:00'), undefined, '2023-03-15 18:00:00'],
  [utc('1899-12-31T12:00:00'), 'h:mm', '12:00'],
  // exceljs reports built-in ids with its own (wrong) codes; mapped to what Excel shows
  [45000, 'mm-dd-yy', '3/15/2023'],
  [45000.5, 'm/d/yy "h":mm', '3/15/2023 12:00'],
  [-1234, '#,##0 ;(#,##0)', '(1,234)'],
  // invalid / unsupported / hostile formats fall back to the raw value
  [5, '0"', '5'],
  [5, '0'.repeat(300), '5'],
  ['abc', '@"', 'abc'],
  [utc('2023-03-15T00:00:00'), 'yyyy"', '2023-03-15'],
])('formatCell(%s, %s) = %s', (v, f, out) => {
  expect(formatCell(v, f)).toBe(out);
});
it('does not depend on the local time zone', () => {
  const tz = process.env.TZ;
  try {
    for (const z of ['Pacific/Auckland', 'America/Los_Angeles', 'UTC']) {
      process.env.TZ = z;
      expect(formatCell(utc('2023-03-15T23:30:00'), 'yyyy-mm-dd hh:mm')).toBe('2023-03-15 23:30');
    }
  } finally {
    process.env.TZ = tz;
  }
});
it('1904 date system: dates shift, elapsed durations do not', () => {
  // exceljs gives the true date; 45000 stored in a 1904 workbook is 2027-03-16
  expect(formatCell(utc('2027-03-16T00:00:00'), 'yyyy-mm-dd', true)).toBe('2027-03-16');
  expect(formatCell(45000, 'yyyy-mm-dd', true)).toBe('2027-03-16');
  expect(formatCell(utc('1904-01-02T12:00:00'), '[h]:mm', true)).toBe('36:00');
  expect(formatCell(1.5, '[h]:mm', true)).toBe('36:00');
});
it('caps a huge format string without hanging', () => {
  const t = Date.now();
  expect(formatCell(5, '#,##0.00;'.repeat(200_000))).toBe('5');
  expect(Date.now() - t).toBeLessThan(200);
});
it('applies cell number format end to end', async () => {
  const b = xlsxCustom('<row r="1"><c r="A1" s="2"><v>1234.5</v></c></row>', '$#,##0.00');
  const [s] = await parseXlsx(b.buffer.slice(0) as ArrayBuffer);
  expect(s!.rows[0]![0]).toBe('$1,234.50');
});
it('formats dates with their format, built-in id 14 as Excel shows it', async () => {
  const b = xlsxCustom('<row r="1"><c r="A1" s="1"><f>B1</f><v>45000</v></c><c r="B1" s="2"><v>45000.25</v></c></row>', 'dddd, mmmm d, yyyy h:mm');
  const [s] = await parseXlsx(b.buffer.slice(0) as ArrayBuffer);
  expect(s!.rows[0]).toEqual(['3/15/2023', 'Wednesday, March 15, 2023 6:00']);
});
it('honours the 1904 date system end to end', async () => {
  const b = xlsxCustom('<row r="1"><c r="A1" s="1"><v>45000</v></c><c r="B1" s="2"><v>1.5</v></c></row>', '[h]:mm', { date1904: true });
  const [s] = await parseXlsx(b.buffer.slice(0) as ArrayBuffer);
  expect(s!.rows[0]).toEqual(['3/16/2027', '36:00']);
});
it('rejects oversized used range quickly', async () => {
  for (const ref of ['XFD1048576', 'ALM1']) {
    const row = ref === 'ALM1' ? 1 : 1048576;
    const b = xlsxCustom(`<row r="${row}"><c r="${ref}" t="inlineStr"><is><t>x</t></is></c></row>`);
    const t = Date.now();
    await expect(parseXlsx(b.buffer.slice(0) as ArrayBuffer)).rejects.toBeInstanceOf(ParseError);
    expect(Date.now() - t).toBeLessThan(2000);
  }
});

it('ragged rows: far row + wide row do not allocate a dense grid', async () => {
  const b = xlsxCustom(
    '<row r="1"><c r="ALL1" t="inlineStr"><is><t>w</t></is></c></row><row r="200000"><c r="A200000" t="inlineStr"><is><t>z</t></is></c></row>',
  );
  const t = Date.now();
  const [s] = await parseXlsx(b.buffer.slice(0) as ArrayBuffer);
  expect(Date.now() - t).toBeLessThan(2000);
  expect(s!.rows.length).toBe(200000);
  expect(s!.rows[0]!.length).toBe(1000);
  expect(s!.rows[0]![999]).toBe('w');
  expect(s!.rows[1]).toEqual([]);
  expect(s!.rows[199999]).toEqual(['z']);
  expect(s!.rows.reduce((n, r) => n + r.length, 0)).toBe(1001);
});
it('rejects when summed per-row widths exceed the slot cap', async () => {
  const rows = Array.from({ length: 5001 }, (_, i) => `<row r="${i + 1}"><c r="ALL${i + 1}" t="inlineStr"><is><t>x</t></is></c></row>`).join('');
  await expect(parseXlsx(xlsxCustom(rows).buffer.slice(0) as ArrayBuffer)).rejects.toThrow('sheet too large');
});

const mc = (...refs: string[]) => ({ after: `<mergeCells count="${refs.length}">${refs.map((r) => `<mergeCell ref="${r}"/>`).join('')}</mergeCells>` });
const parseMerged = async (rows: string, ...refs: string[]) =>
  (await parseXlsx(xlsxCustom(rows, 'General', mc(...refs)).buffer.slice(0) as ArrayBuffer))[0]!;
const grid = (r: number, c: number) =>
  Array.from({ length: r }, (_, i) => `<row r="${i + 1}">${Array.from({ length: c }, (_, j) => `<c r="${String.fromCharCode(65 + j)}${i + 1}"><v>${i}</v></c>`).join('')}</row>`).join('');

it('parses merges as zero-based inclusive [top, left, bottom, right]', async () => {
  const s = await parseMerged(grid(5, 3), 'A1:C1', 'B3:B5');
  expect(s.merges).toEqual([[0, 0, 0, 2], [2, 1, 4, 1]]);
  expect((await parseMerged(grid(1, 1))).merges).toEqual([]);
});
it('ignores invalid, single-cell, overlapping and out-of-grid merges; clips the rest to the grid', async () => {
  const s = await parseMerged(grid(5, 3), 'foo', 'A1', 'A0:B2', 'AAAA1:B2', 'B2:A1', 'A2:B3', 'C1:C1', 'A10:B12', 'D1:E2', 'C4:Z99');
  // B2:A1 normalised to A1:B2; A2:B3 overlaps it; C4:Z99 clipped to C4:C5
  expect(s.merges).toEqual([[0, 0, 1, 1], [3, 2, 4, 2]]);
});
it('a huge merge does not make exceljs materialize every cell', async () => {
  for (const ref of ['A1:ALL200000', 'A1:XFD1048576']) {
    const t = Date.now();
    const s = await parseMerged('<row r="1"><c r="A1"><v>1</v></c></row><row r="3"><c r="B3"><v>2</v></c></row>', ref);
    expect(Date.now() - t).toBeLessThan(2000);
    expect(s.merges).toEqual([[0, 0, 2, 1]]);
    expect(s.rows).toEqual([['1'], [], ['', '2']]);
  }
});
it('caps the number of merges and stays fast with overlapping hostile merges', async () => {
  const refs = Array.from({ length: 30_000 }, (_, i) => `A${2 * i + 1}:B${2 * i + 1}`);
  const t = Date.now();
  const s = await parseMerged(`<row r="60000"><c r="B60000"><v>1</v></c></row>`, ...refs);
  expect(s.merges.length).toBe(10_000);
  const o = await parseMerged(grid(3, 3), ...Array.from({ length: 30_000 }, () => 'A1:C3'));
  expect(o.merges).toEqual([[0, 0, 2, 2]]);
  expect(Date.now() - t).toBeLessThan(3000);
});
it('renderer passes merges to the table', async () => {
  stub((w) => w.onmessage({ data: { sheets: [{ name: 'A', rows: [['T'], ['a', 'b']], merges: [[0, 0, 0, 1]] }] } }));
  const c = document.createElement('div');
  await xlsxRenderer(new Blob(['x']), c, ctx());
  expect([...c.querySelectorAll('td')].find((td) => td.textContent === 'T')!.colSpan).toBe(2);
});

it('text format with many @ does not blow up a long string', () => {
  const big = 'x'.repeat(1_000_000);
  const t = Date.now();
  expect(formatCell(big, '@'.repeat(255)) === big).toBe(true);
  expect(formatCell('ab', '@@@')).toBe('ababab');
  expect(formatCell('x'.repeat(20_000), '@@').length).toBe(20_000); // 40,000 > 32,767
  expect(Date.now() - t).toBeLessThan(500);
});
it('a shared string referenced by many cells hits the workbook output budget', async () => {
  const cells = Array.from({ length: 51 }, (_, i) => `<c r="A${i + 1}" t="s"><v>0</v></c>`);
  const rows = cells.map((c, i) => `<row r="${i + 1}">${c}</row>`).join('');
  const b = xlsxCustom(rows, 'General', { shared: ['x'.repeat(1_000_000)] });
  await expect(parseXlsx(b.buffer.slice(0) as ArrayBuffer)).rejects.toThrow('sheet too large');
});
it('shared strings in the fixture parse', async () => {
  const [s] = await parseXlsx(xlsxCustom('<row r="1"><c r="A1" t="s"><v>0</v></c></row>', 'General', { shared: ['hey'] }).buffer.slice(0) as ArrayBuffer);
  expect(s!.rows).toEqual([['hey']]);
});
