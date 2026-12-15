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
