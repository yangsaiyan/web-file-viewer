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
  expect(s.rows[0]![1]).toBe('2023-03-15');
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

import { formatNumber } from '../src/parse/xlsx';
import { xlsxCustom } from './fixtures';

it.each([
  [0.5, '0%', '50%'],
  [0.256, '0.00%', '25.60%'],
  [1234.5, '#,##0.00', '1,234.50'],
  [1234.5, '$#,##0.00', '$1,234.50'],
  [1234.5, '"$"#,##0.00', '$1,234.50'],
  [1234.5, '[$€-407]#,##0.00', '€1,234.50'],
  [3, '0.00', '3.00'],
  [1234567, '#,##0', '1,234,567'],
  [42, 'General', '42'],
  [42, undefined, '42'],
  [0.00123, '0.00E+00', '0.00123'],
  [-1234.5, '#,##0.00', '-1,234.50'],
  [-1234.5, '$#,##0.00', '-$1,234.50'],
])('formatNumber(%s, %s) = %s', (v, f, out) => {
  expect(formatNumber(v, f)).toBe(out);
});
it('applies cell number format end to end', async () => {
  const b = xlsxCustom('<row r="1"><c r="A1" s="2"><v>1234.5</v></c></row>', '$#,##0.00');
  const [s] = await parseXlsx(b.buffer.slice(0) as ArrayBuffer);
  expect(s!.rows[0]![0]).toBe('$1,234.50');
});
it('formats formula cells with date result as ISO date', async () => {
  const b = xlsxCustom('<row r="1"><c r="A1" s="1"><f>B1</f><v>45000</v></c></row>');
  const [s] = await parseXlsx(b.buffer.slice(0) as ArrayBuffer);
  expect(s!.rows[0]![0]).toBe('2023-03-15');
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
