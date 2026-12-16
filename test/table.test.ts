import { describe, expect, it, vi } from 'vitest';
import { createVirtualTable } from '../src/renderers/table';

describe('createVirtualTable', () => {
  it('renders only a window of 100k rows', () => {
    const c = document.createElement('div');
    const rows = Array.from({ length: 100000 }, (_, i) => [String(i), 'x']);
    const t = createVirtualTable(c, rows);
    expect(c.querySelectorAll('tr').length).toBeLessThan(200);
    expect(c.querySelectorAll('tr').length).toBeGreaterThan(0);
    t.dispose();
    expect(c.children.length).toBe(0);
  });
  it('handles 0 rows and pads ragged rows', () => {
    const c = document.createElement('div');
    createVirtualTable(c, []).dispose();
    const c2 = document.createElement('div');
    createVirtualTable(c2, [['a', 'b', 'c'], ['1']]);
    expect(c2.querySelectorAll('tr')[1]!.querySelectorAll('td').length).toBe(3);
  });
  it('renders cell html as text', () => {
    const c = document.createElement('div');
    createVirtualTable(c, [['<img src=x onerror=1>']]);
    expect(c.querySelector('img')).toBeNull();
    expect(c.textContent).toContain('<img src=x onerror=1>');
  });
});

describe('createVirtualTable scrolling', () => {
  it('renders the bottom window after scroll and disconnects observer on dispose', async () => {
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect = disconnect; });
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => { f(); return 1; });
    const c = document.createElement('div');
    const rows = Array.from({ length: 100000 }, (_, i) => [`r${i}`]);
    const t = createVirtualTable(c, rows);
    const sc = c.firstElementChild as HTMLElement;
    Object.defineProperty(sc, 'clientHeight', { value: 240 });
    sc.scrollTop = 100000 * 24 - 240;
    sc.dispatchEvent(new Event('scroll'));
    expect(c.textContent).toContain('r99999');
    expect(c.textContent).not.toContain('r0r1');
    expect(c.querySelectorAll('tr').length).toBeLessThan(200);
    t.dispose();
    expect(disconnect).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('createVirtualTable merges', () => {
  const dataRows = (tbody: Element) => [...tbody.querySelectorAll('tr')].filter((tr) => !tr.querySelector('td[style*="border: 0"], td[style*="border:0"]'));
  const scrollTo = (c: HTMLElement, top: number) => {
    const sc = c.firstElementChild as HTMLElement;
    Object.defineProperty(sc, 'clientHeight', { value: 240, configurable: true });
    sc.scrollTop = top;
    sc.dispatchEvent(new Event('scroll'));
  };
  const setup = () => {
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => { f(); return 1; });
  };

  it('renders a merged header with colspan and skips covered cells; text via textContent', () => {
    const c = document.createElement('div');
    createVirtualTable(c, [['<b>T</b>'], ['a', 'b', 'c']], [[0, 0, 0, 2]]);
    const [r0, r1] = dataRows(c.querySelector('tbody')!);
    expect(r0!.querySelectorAll('td').length).toBe(1);
    expect(r0!.querySelector('td')!.colSpan).toBe(3);
    expect(r0!.querySelector('td')!.textContent).toBe('<b>T</b>');
    expect(c.querySelector('b')).toBeNull();
    expect(r1!.querySelectorAll('td').length).toBe(3);
  });
  it('rowspan merge within the window', () => {
    const c = document.createElement('div');
    createVirtualTable(c, [['a', 'x'], ['', 'y'], ['', 'z']], [[0, 0, 2, 0]]);
    const rs = dataRows(c.querySelector('tbody')!);
    expect(rs[0]!.querySelector('td')!.rowSpan).toBe(3);
    expect(rs.map((r) => r.querySelectorAll('td').length)).toEqual([2, 1, 1]);
  });
  it('a merge starting above and ending below the window shows the anchor text, clipped to the window', () => {
    setup();
    const c = document.createElement('div');
    const rows = Array.from({ length: 1000 }, (_, i) => [i === 5 ? 'M' : '', `r${i}`]);
    createVirtualTable(c, rows, [[5, 0, 900, 0]]);
    scrollTo(c, 400 * 24);
    const rs = dataRows(c.querySelector('tbody')!);
    const first = rs[0]!.querySelector('td')!;
    expect(first.textContent).toBe('M');
    expect(first.rowSpan).toBe(rs.length);
    expect(rs.slice(1).every((r) => r.querySelectorAll('td').length === 1)).toBe(true);
    // total height unchanged: spacers + window rows still cover every row
    expect(c.textContent).toContain('r400');
    vi.unstubAllGlobals();
  });
  it('a merge larger than the window, scrolled to the bottom of a large sheet', () => {
    setup();
    const c = document.createElement('div');
    const rows = Array.from({ length: 200_000 }, (_, i) => (i === 0 ? ['M', 'r0'] : ['', `r${i}`]));
    const t = performance.now();
    createVirtualTable(c, rows, [[0, 0, 199_999, 0]]);
    scrollTo(c, 200_000 * 24 - 240);
    expect(performance.now() - t).toBeLessThan(500);
    const rs = dataRows(c.querySelector('tbody')!);
    expect(c.textContent).toContain('r199999');
    expect(rs[0]!.querySelector('td')!.textContent).toBe('M');
    expect(rs[0]!.querySelector('td')!.rowSpan).toBe(rs.length);
    expect(rs.length).toBeLessThan(100);
    vi.unstubAllGlobals();
  });
  it('a merge ending above the window is not rendered', () => {
    setup();
    const c = document.createElement('div');
    const rows = Array.from({ length: 1000 }, (_, i) => [i === 0 ? 'M' : '', `r${i}`]);
    createVirtualTable(c, rows, [[0, 0, 3, 0]]);
    scrollTo(c, 500 * 24);
    expect(c.textContent).not.toContain('M');
    expect(dataRows(c.querySelector('tbody')!).every((r) => r.querySelectorAll('td').length === 2)).toBe(true);
    vi.unstubAllGlobals();
  });
  it('ragged rows and out-of-range merges are clamped to the grid', () => {
    const c = document.createElement('div');
    createVirtualTable(c, [['a'], ['b', 'c', 'd']], [[0, 0, 5, 9], [7, 0, 8, 1]]);
    const rs = dataRows(c.querySelector('tbody')!);
    const td = rs[0]!.querySelector('td')!;
    expect([td.rowSpan, td.colSpan]).toEqual([2, 3]);
    expect(rs[1]!.querySelectorAll('td').length).toBe(0);
  });
});
