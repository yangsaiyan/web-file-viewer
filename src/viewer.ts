/// <reference types="vite/client" />
import { ViewerError, ParseError } from './errors';
import { loadSource } from './source';
import type { FileType, OpenOptions, Renderer, ViewerOptions } from './types';

export type Loaders = Record<string, () => Promise<{ default: Renderer }>>;

const KIND: Record<FileType, string> = {
  png: 'image', jpeg: 'image', webp: 'image', avif: 'image', mp4: 'video', webm: 'video',
  pdf: 'pdf', csv: 'csv', xlsx: 'xlsx', docx: 'docx',
};

// import.meta.glob keeps renderers as lazy chunks and tolerates the files not existing yet.
const globbed = import.meta.glob<{ default: Renderer }>('./renderers/*.ts');
const defaultLoaders: Loaders = Object.fromEntries(
  Object.entries(globbed).map(([p, l]) => [/([^/]+)\.ts$/.exec(p)![1]!, l]),
);

const DEFAULT_MAX = 50 * 1024 * 1024;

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
      try {
        const opts = { ...o, maxFileSize: o.maxFileSize ?? options.maxFileSize ?? DEFAULT_MAX };
        const loaded = await loadSource(src, opts, ctrl.signal);
        const load = loaders[KIND[loaded.type]];
        if (!load) throw new ParseError(`No renderer for ${loaded.type}`);
        const render = (await load()).default;
        const out = await render((loaded.blob ?? loaded.url)!, el, { signal: ctrl.signal, options });
        if (ctrl.signal.aborted) { out.dispose(); return; }
        me.dispose = out.dispose;
        options.onLoad?.({ type: loaded.type, size: loaded.blob?.size ?? 0, ...out.info });
      } catch (e) {
        if (ctrl.signal.aborted) return; // superseded or destroyed: not an error
        const err = e instanceof ViewerError ? e : new ParseError(e instanceof Error ? e.message : String(e), { cause: e });
        if (current === me) { me.dispose?.(); el.remove(); current = null; }
        options.onError?.(err);
        throw err;
      }
    },
    destroy: teardown,
  };
}
