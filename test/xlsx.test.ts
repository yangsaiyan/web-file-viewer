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
