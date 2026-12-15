const ROW_H = 24;
const BUFFER = 10;
const FALLBACK_VIEWPORT = 600; // used when layout reports 0 height (e.g. happy-dom)

export function createVirtualTable(container: HTMLElement, rows: string[][]): { dispose(): void } {
  const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const scroller = document.createElement('div');
  scroller.style.cssText = 'overflow:auto;height:100%;max-height:80vh;position:relative;';
  const table = document.createElement('table');
  table.style.cssText = 'border-collapse:collapse;table-layout:auto;';
  const tbody = document.createElement('tbody');
  table.append(tbody);
  scroller.append(table);
  container.append(scroller);

  const spacer = (h: number) => {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = Math.max(cols, 1);
    td.style.cssText = `padding:0;border:0;height:${h}px;`;
    tr.append(td);
    return tr;
  };

  const render = () => {
    const vh = scroller.clientHeight || FALLBACK_VIEWPORT;
    const start = Math.max(0, Math.floor(scroller.scrollTop / ROW_H) - BUFFER);
    const end = Math.min(rows.length, Math.ceil((scroller.scrollTop + vh) / ROW_H) + BUFFER);
    const frag = document.createDocumentFragment();
    frag.append(spacer(start * ROW_H));
    for (let i = start; i < end; i++) {
      const tr = document.createElement('tr');
      tr.style.height = `${ROW_H}px`;
      for (let c = 0; c < cols; c++) {
        const td = document.createElement('td');
        td.textContent = rows[i]![c] ?? '';
        td.style.cssText = 'white-space:nowrap;padding:0 8px;border:1px solid #ddd;';
        tr.append(td);
      }
      frag.append(tr);
    }
    frag.append(spacer((rows.length - end) * ROW_H));
    tbody.replaceChildren(frag);
  };

  let raf = 0;
  const onScroll = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      render();
    });
  };
  scroller.addEventListener('scroll', onScroll);
  render();
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(render) : undefined;
  ro?.observe(scroller);

  return {
    dispose() {
      scroller.removeEventListener('scroll', onScroll);
      ro?.disconnect();
      if (raf) cancelAnimationFrame(raf);
      scroller.remove();
    },
  };
}
