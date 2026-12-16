import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url';
import { GlobalWorkerOptions, TextLayer, getDocument } from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { ParseError } from '../errors';
import type { Renderer } from '../types';
import { dragPan } from './drag';

export function clampPage(n: number, total: number): number {
  return Math.min(Math.max(Math.trunc(n) || 1, 1), Math.max(total, 1));
}

// Resource folders default to pdfjs-dist's layout next to the bundled worker (<worker dir>/../cmaps/ etc.):
// pdfjs-dist itself when run from src, the copies in dist/ (see vite.config.ts) when built. Bundlers
// rewrite the worker URL, so this follows wherever the worker is served.
const resource = (dir: string) => new URL(`../${dir}`, new URL(workerUrl, import.meta.url)).href;

const clampZoom = (z: number) => Math.min(Math.max(z, 0.5), 4);

interface Slot { gen: number; task?: RenderTask; text?: TextLayer; page?: PDFPageProxy; canvas?: HTMLCanvasElement }

const pdf: Renderer = async (src, container, ctx) => {
  const aborted = () => ctx.signal.aborted && new ParseError('aborted');
  if (aborted()) throw aborted();
  GlobalWorkerOptions.workerSrc =
    ctx.options.pdfWorkerSrc ?? workerUrl;

  // PDF JavaScript/XFA stay off: no enableScripting-style options, eval disabled
  const o = ctx.options;
  const params = {
    isEvalSupported: false,
    cMapUrl: o.pdfCMapUrl ?? resource('cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: o.pdfStandardFontDataUrl ?? resource('standard_fonts/'),
    wasmUrl: o.pdfWasmUrl ?? resource('wasm/'),
  };
  // URL: pdf.js fetches only the byte ranges it needs (full download if the server lacks Range support)
  const fromUrl = (url: string) => ({
    ...params,
    url,
    disableAutoFetch: true,
    disableStream: true,
    withCredentials: ctx.credentials === 'include',
    ...(ctx.headers && { httpHeaders: Object.fromEntries(new Headers(ctx.headers)) }),
  });
  let task: ReturnType<typeof getDocument> | undefined;
  let doc: PDFDocumentProxy;
  let base: { width: number; height: number };
  let killed = false;
  const kill = () => {
    if (killed || !task) return;
    killed = true;
    task.destroy().catch(() => {});
  };
  // Abort destroys the task right away (cancelling a URL download); pdf.js may then never settle task.promise,
  // so every load step races the abort.
  let onAbort = () => {};
  try {
    const data = typeof src === 'string' ? undefined : new Uint8Array(await src.arrayBuffer());
    if (aborted()) throw aborted();
    task = getDocument(data ? { ...params, data } : fromUrl(src as string));
    const abortP = new Promise<never>((_, reject) => {
      onAbort = () => (kill(), reject(new ParseError('aborted')));
      ctx.signal.addEventListener('abort', onAbort, { once: true });
    });
    abortP.catch(() => {});
    if (aborted()) throw aborted();
    doc = await Promise.race([task.promise, abortP]);
    const p = await Promise.race([doc.getPage(1), abortP]);
    if (aborted()) throw aborted();
    base = p.getViewport({ scale: 1 });
  } catch (e) {
    kill();
    if (e instanceof ParseError) throw e;
    const name = (e as { name?: string } | null)?.name;
    throw new ParseError(name === 'PasswordException' ? 'pdf is password protected' : 'failed to open pdf', { cause: e });
  } finally {
    ctx.signal.removeEventListener('abort', onAbort);
  }

  const total = doc.numPages;
  let zoom = 1;
  let disposed = false;
  const el = (t: string) => document.createElement(t);
  const btn = (label: string, text: string, onClick: () => void) => {
    const b = el('button') as HTMLButtonElement;
    b.type = 'button';
    b.className = 'wfv-button';
    b.setAttribute('aria-label', label);
    b.textContent = text;
    b.onclick = onClick;
    return b;
  };

  const root = el('div');
  const scroller = el('div');
  root.className = 'wfv-pdf';
  scroller.className = 'wfv-scroller';
  scroller.style.cssText = 'overflow:auto;max-height:80vh;text-align:center';
  dragPan(scroller);
  const input = el('input') as HTMLInputElement;
  input.type = 'number';
  input.className = 'wfv-page-input';
  input.min = '1';
  input.max = String(total);
  input.value = '1';
  input.setAttribute('aria-label', 'Page number');
  const totalLabel = el('span');
  totalLabel.className = 'wfv-page-total';
  totalLabel.textContent = ` / ${total}`;

  const slots: Slot[] = [];
  const holders: HTMLElement[] = [];
  const visible = new Set<number>();
  const size = (w: number, h: number, i: number) => {
    holders[i]!.style.width = `${w}px`;
    holders[i]!.style.height = `${h}px`;
  };
  for (let i = 0; i < total; i++) {
    const h = el('div');
    h.className = 'wfv-page';
    h.dataset.page = String(i + 1);
    h.style.cssText = 'position:relative;margin:8px auto;background:#fff';
    holders.push(h);
    slots.push({ gen: 0 });
    size(base.width * zoom, base.height * zoom, i);
    scroller.append(h);
  }

  const clear = (i: number) => {
    const s = slots[i]!;
    s.gen++;
    s.task?.cancel();
    s.text?.cancel();
    if (s.canvas) s.canvas.width = s.canvas.height = 0; // free the bitmap now, not at GC
    s.page?.cleanup();
    s.task = s.text = s.page = s.canvas = undefined;
    holders[i]!.replaceChildren();
  };

  const draw = async (i: number) => {
    const s = slots[i]!;
    if (s.task || holders[i]!.firstChild) return;
    const gen = ++s.gen;
    const stale = () => disposed || s.gen !== gen;
    try {
      const page: PDFPageProxy = await doc.getPage(i + 1);
      if (stale()) return;
      s.page = page;
      const vp = page.getViewport({ scale: zoom });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      size(vp.width, vp.height, i);
      const canvas = el('canvas') as HTMLCanvasElement;
      canvas.width = Math.floor(vp.width * dpr);
      canvas.height = Math.floor(vp.height * dpr);
      s.canvas = canvas;
      canvas.style.cssText = 'width:100%;height:100%;display:block';
      const layer = el('div');
      layer.style.cssText = 'position:absolute;inset:0;overflow:hidden;line-height:1';
      layer.style.setProperty('--total-scale-factor', String(zoom));
      layer.style.setProperty('--scale-round-x', '1px');
      layer.style.setProperty('--scale-round-y', '1px');
      holders[i]!.replaceChildren(canvas, layer);
      s.task = page.render({
        canvas,
        canvasContext: canvas.getContext('2d')!,
        viewport: vp,
        transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0],
      });
      await s.task.promise;
      if (stale()) return;
      s.text = new TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport: vp });
      await s.text.render();
      if (stale()) return;
      // pdf.js styles spans via its stylesheet, which we don't load: make them invisible but selectable
      for (const sp of Array.from(layer.children) as HTMLElement[]) {
        sp.style.cssText += ';position:absolute;white-space:pre;color:transparent;transform-origin:0 0;cursor:text';
      }
    } catch (e) {
      if (stale() || (e as { name?: string } | null)?.name === 'RenderingCancelledException') return;
      holders[i]!.textContent = 'failed to render page';
    }
  };

  const io =
    typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(
          (entries) => {
            for (const e of entries) {
              const i = Number((e.target as HTMLElement).dataset.page) - 1;
              if (e.isIntersecting) { visible.add(i); void draw(i); } else { visible.delete(i); clear(i); }
            }
          },
          { root: scroller, rootMargin: '100% 0px' }, // render one viewport around, free the rest
        )
      : undefined;
  // current page: the one with the largest on-screen share (separate from the wider render window above)
  let current = 1;
  const ratios = new Map<number, number>();
  const setCurrent = (p: number) => { current = p; input.value = String(p); };
  const pageIo =
    typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(
          (entries) => {
            for (const e of entries) ratios.set(Number((e.target as HTMLElement).dataset.page), e.intersectionRatio);
            let best = 0, bestRatio = 0;
            for (const [p, r] of ratios) if (r > bestRatio) { best = p; bestRatio = r; }
            if (best && document.activeElement !== input) setCurrent(best);
          },
          { root: scroller, rootMargin: '0px', threshold: [0, 0.25, 0.5, 0.75, 1] },
        )
      : undefined;
  if (pageIo) holders.forEach((h) => pageIo.observe(h));
  if (io) holders.forEach((h) => io.observe(h));
  else holders.forEach((_, i) => void draw(i)); // ponytail: no IntersectionObserver => render all; fine for old/odd hosts only

  const go = (n: number) => {
    const p = clampPage(n, total);
    setCurrent(p);
    holders[p - 1]!.scrollIntoView?.();
  };
  const setZoom = (z: number) => {
    zoom = clampZoom(z);
    holders.forEach((_, i) => {
      clear(i);
      size(base.width * zoom, base.height * zoom, i);
    });
    // redraw what is on screen; IO only reports changes, so re-observe to get a fresh callback
    if (io) holders.forEach((h) => { io.unobserve(h); io.observe(h); });
    else holders.forEach((_, i) => void draw(i));
  };
  input.onchange = () => go(Number(input.value));

  const bar = el('div');
  bar.className = 'wfv-toolbar';
  bar.append(
    btn('Previous page', '‹', () => go(current - 1)),
    input,
    totalLabel,
    btn('Next page', '›', () => go(current + 1)),
    btn('Zoom out', '−', () => setZoom(zoom - 0.25)),
    btn('Zoom in', '+', () => setZoom(zoom + 0.25)),
  );
  root.append(bar, scroller);
  container.append(root);

  return {
    info: { pages: total },
    dispose() {
      if (disposed) return;
      disposed = true;
      io?.disconnect();
      pageIo?.disconnect();
      holders.forEach((_, i) => clear(i));
      void task!.destroy(); // also terminates the worker
      root.remove();
    },
  };
};
export default pdf;
