import { ViewerError, ParseError } from './errors';
import { loadSource } from './source';
import type { FileType, LoadInfo, OpenOptions, Renderer, ViewerOptions } from './types';

export type Loaders = Record<string, () => Promise<{ default: Renderer }>>;

const KIND: Record<FileType, string> = {
  png: 'image', jpeg: 'image', webp: 'image', avif: 'image', mp4: 'video', webm: 'video',
  pdf: 'pdf', csv: 'csv', xlsx: 'xlsx', docx: 'docx',
};

const defaultLoaders: Loaders = {
  image: () => import('./renderers/image'),
  video: () => import('./renderers/video'),
  pdf: () => import('./renderers/pdf'),
  csv: () => import('./renderers/csv'),
  xlsx: () => import('./renderers/xlsx'),
  docx: () => import('./renderers/docx'),
};

const DEFAULT_MAX = 50 * 1024 * 1024;

// A throwing consumer callback must not change the outcome of open(); rethrow it on its own.
const call = (f: () => void) => {
  try { f(); } catch (e) { queueMicrotask(() => { throw e; }); }
};

export function createViewer(container: HTMLElement, options: ViewerOptions = {}, loaders: Loaders = defaultLoaders) {
  let current: { ctrl: AbortController; el: HTMLElement; dispose?: () => void } | null = null;

  const teardown = () => {
    if (!current) return;
    current.ctrl.abort();
    try { current.dispose?.(); } catch { /* ignore */ }
    current.el.remove();
    current = null;
    container.replaceChildren();
  };

  return {
    async open(src: File | Blob | string, o: OpenOptions = {}): Promise<void> {
      teardown();
      const ctrl = new AbortController();
      const el = document.createElement('div');
      container.append(el);
      const me: NonNullable<typeof current> = (current = { ctrl, el });
      let info: LoadInfo;
      try {
        const opts = { ...o, maxFileSize: o.maxFileSize ?? options.maxFileSize ?? DEFAULT_MAX };
        const loaded = await loadSource(src, opts, ctrl.signal);
        const load = loaders[KIND[loaded.type]];
        if (!load) throw new ParseError(`No renderer for ${loaded.type}`);
        const render = (await load()).default;
        const out = await render((loaded.blob ?? loaded.url)!, el, { signal: ctrl.signal, options, headers: o.headers, credentials: o.credentials });
        if (ctrl.signal.aborted) { out.dispose(); return; }
        me.dispose = out.dispose;
        info = { type: loaded.type, size: loaded.blob?.size ?? 0, ...out.info };
      } catch (e) {
        if (ctrl.signal.aborted) return; // superseded or destroyed: not an error
        const err = e instanceof ViewerError ? e : new ParseError(e instanceof Error ? e.message : String(e), { cause: e });
        if (current === me) {
          try { me.dispose?.(); } catch { /* ignore */ }
          me.dispose = undefined;
          // inline error state; the next open()/destroy() removes it
          const alert = document.createElement('div');
          alert.className = 'wfv-error';
          alert.setAttribute('role', 'alert');
          alert.textContent = err.message;
          el.replaceChildren(alert);
        }
        call(() => options.onError?.(err));
        throw err;
      }
      call(() => options.onLoad?.(info));
    },
    destroy: teardown,
  };
}
