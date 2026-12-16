const ROW_H = 24;
const BUFFER = 10;
const FALLBACK_VIEWPORT = 600; // used when layout reports 0 height (e.g. happy-dom)

/** Zero-based inclusive [top, left, bottom, right]; expected non-overlapping (the xlsx parser guarantees it). */
export type Merge = [number, number, number, number];

export function createVirtualTable(container: HTMLElement, rows: string[][], merges: Merge[] = []): { dispose(): void } {
  const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const scroller = document.createElement('div');
  scroller.style.cssText = 'overflow:auto;height:100%;max-height:80vh;position:relative;';
  const table = document.createElement('table');
  scroller.className = 'wfv-table-scroller';
  table.className = 'wfv-table';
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
    // Merges clipped to the window: the anchor cell goes on the first visible row of the merge (so a merge starting
    // above the window still shows its text); covered cells are skipped. Work is O(merges + visible cells).
    const anchors = new Map<number, [text: string, rowSpan: number, colSpan: number]>(); // key: window cell index
    const covered = new Set<number>();
    for (const m of merges) {
      const t = Math.max(m[0], start), b = Math.min(m[2], end - 1, rows.length - 1);
      const l = m[1], r = Math.min(m[3], cols - 1);
      if (t > b || l > r) continue;
      anchors.set((t - start) * cols + l, [rows[m[0]]?.[l] ?? '', b - t + 1, r - l + 1]);
      for (let i = t; i <= b; i++) for (let c = l; c <= r; c++) covered.add((i - start) * cols + c);
    }
    const frag = document.createDocumentFragment();
    frag.append(spacer(start * ROW_H));
    for (let i = start; i < end; i++) {
      const tr = document.createElement('tr');
      tr.className = 'wfv-row';
      tr.style.height = `${ROW_H}px`;
      for (let c = 0; c < cols; c++) {
        const k = (i - start) * cols + c;
        const a = anchors.get(k);
        if (!a && covered.has(k)) continue;
        const td = document.createElement('td');
        td.className = 'wfv-cell';
        td.style.cssText = 'white-space:nowrap;padding:0 8px;border:1px solid #ddd;';
        if (a) {
          // sticky so a tall merge's text stays in view while scrolling through it
          const div = document.createElement('div');
          div.style.cssText = 'position:sticky;top:0;';
          div.textContent = a[0];
          td.append(div);
          td.rowSpan = a[1];
          td.colSpan = a[2];
          td.style.verticalAlign = 'top';
        } else td.textContent = rows[i]![c] ?? '';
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
