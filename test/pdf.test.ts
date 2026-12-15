import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { destroy, getDocument, GlobalWorkerOptions } = vi.hoisted(() => ({
  destroy: vi.fn(async () => {}),
  getDocument: vi.fn(),
  GlobalWorkerOptions: { workerSrc: '' },
}));
vi.mock('pdfjs-dist', () => ({
  getDocument,
  GlobalWorkerOptions,
  TextLayer: class {
    render = async () => {};
    cancel = () => {};
  },
}));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?worker&url', () => ({ default: '/default-worker.js' }));

import pdf, { clampPage } from '../src/renderers/pdf';
import { ParseError } from '../src/errors';

// controllable IntersectionObserver
interface FakeIO { cb: (e: unknown[]) => void; margin: string; targets: Element[] }
let ios: FakeIO[] = [];
class FakeIntersectionObserver {
  io: FakeIO;
  constructor(cb: FakeIO['cb'], o?: IntersectionObserverInit) {
    this.io = { cb, margin: o?.rootMargin ?? '', targets: [] };
    ios.push(this.io);
  }
  observe = (t: Element) => void this.io.targets.push(t);
  unobserve = (t: Element) => void (this.io.targets = this.io.targets.filter((x) => x !== t));
  disconnect = () => void (this.io.targets = []);
}
const renderIo = () => ios.find((i) => i.margin === '100% 0px')!;
const pageIo = () => ios.find((i) => i.margin === '0px')!;
const fire = (io: FakeIO, page: number, isIntersecting: boolean, intersectionRatio = isIntersecting ? 1 : 0) =>
  io.cb([{ target: document.querySelector(`[data-page="${page}"]`), isIntersecting, intersectionRatio }]);

interface Render { promise: Promise<void>; cancel: ReturnType<typeof vi.fn>; resolve(): void; reject(e: unknown): void }
let renders: Render[] = [];
const pages: { cleanup: ReturnType<typeof vi.fn> }[] = [];
const mkPage = () => {
  const p = {
    cleanup: vi.fn(),
    getViewport: ({ scale }: { scale: number }) => ({ width: 100 * scale, height: 200 * scale }),
    streamTextContent: () => ({}),
    render: vi.fn(() => {
      let resolve!: () => void, reject!: (e: unknown) => void;
      const promise = new Promise<void>((a, b) => ((resolve = a), (reject = b)));
      const r: Render = { promise, cancel: vi.fn(), resolve, reject };
      renders.push(r);
      return r;
    }),
  };
  pages.push(p);
  return p;
};
const doc = { numPages: 5, getPage: vi.fn(async () => mkPage()) };
const ctx = (o = {}, signal = new AbortController().signal) => ({ signal, options: o });
const run = (src: Blob | string, c = ctx()) => pdf(src, document.body.appendChild(document.createElement('div')), c);
const blob = () => new Blob(['x']);
const click = (label: string) => (document.querySelector(`[aria-label="${label}"]`) as HTMLElement).click();
const pageInput = () => document.querySelector('[aria-label="Page number"]') as HTMLInputElement;
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  ios = [];
  renders = [];
  pages.length = 0;
  destroy.mockClear();
  doc.getPage.mockClear();
  getDocument.mockReset();
  getDocument.mockReturnValue({ promise: Promise.resolve(doc), destroy });
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
  Element.prototype.scrollIntoView = vi.fn();
  document.body.replaceChildren();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('clampPage', () => {
  expect(clampPage(0, 5)).toBe(1);
  expect(clampPage(9, 5)).toBe(5);
  expect(clampPage(3, 0)).toBe(1);
});
it('renders placeholders and toolbar, info.pages', async () => {
  const r = await run(blob());
  expect(r.info?.pages).toBe(5);
  expect(document.querySelectorAll('[data-page]').length).toBe(5);
  for (const l of ['Previous page', 'Next page', 'Zoom in', 'Zoom out', 'Page number'])
    expect(document.querySelector(`[aria-label="${l}"]`)).toBeTruthy();
  r.dispose();
});
it('invalid pdf -> ParseError and loading task destroyed', async () => {
  getDocument.mockReturnValue({ promise: Promise.reject({ name: 'InvalidPDFException' }), destroy });
  await expect(run(blob())).rejects.toMatchObject({ message: 'failed to open pdf' });
  expect(destroy).toHaveBeenCalledTimes(1);
});
it('password -> ParseError with message', async () => {
  getDocument.mockReturnValue({ promise: Promise.reject({ name: 'PasswordException' }), destroy });
  const e = await run(blob()).catch((x) => x);
  expect(e).toBeInstanceOf(ParseError);
  expect(e.message).toBe('pdf is password protected');
  expect(e.cause).toMatchObject({ name: 'PasswordException' });
});
it('dispose is idempotent', async () => {
  const r = await run(blob());
  r.dispose();
  r.dispose();
  expect(destroy).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[data-page]')).toBeNull();
});
it('url -> {url}, blob -> {data}, eval off', async () => {
  (await run('https://x/y.pdf')).dispose();
  expect(getDocument.mock.calls[0]![0]).toMatchObject({ url: 'https://x/y.pdf', isEvalSupported: false });
  expect(getDocument.mock.calls[0]![0].enableXfa).toBeFalsy();
  (await run(new Blob(['abc']))).dispose();
  const a = getDocument.mock.calls[1]![0];
  expect(a.data).toBeInstanceOf(Uint8Array);
  expect(a.isEvalSupported).toBe(false);
});
it('resource folder options are passed to getDocument only when provided', async () => {
  (await run(blob())).dispose();
  const a = getDocument.mock.calls[0]![0];
  for (const k of ['cMapUrl', 'cMapPacked', 'standardFontDataUrl', 'wasmUrl']) expect(k in a).toBe(false);
  (await run(blob(), ctx({ pdfCMapUrl: '/pdf/cmaps/', pdfStandardFontDataUrl: '/pdf/fonts/', pdfWasmUrl: '/pdf/wasm/' }))).dispose();
  expect(getDocument.mock.calls[1]![0]).toMatchObject({
    cMapUrl: '/pdf/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdf/fonts/', wasmUrl: '/pdf/wasm/', isEvalSupported: false,
  });
  (await run(blob(), ctx({ pdfWasmUrl: '/w/' }))).dispose();
  const c = getDocument.mock.calls[2]![0];
  expect(c.wasmUrl).toBe('/w/');
  expect('cMapUrl' in c || 'standardFontDataUrl' in c).toBe(false);
});
it('worker src: option wins, default is the bundled worker', async () => {
  (await run(blob(), ctx({ pdfWorkerSrc: '/w.mjs' }))).dispose();
  expect(GlobalWorkerOptions.workerSrc).toBe('/w.mjs');
  (await run(blob())).dispose();
  expect(GlobalWorkerOptions.workerSrc).toBe('/default-worker.js');
});
it('abort before load rejects', async () => {
  const c = new AbortController();
  c.abort();
  await expect(run(blob(), ctx({}, c.signal))).rejects.toThrow('aborted');
  expect(getDocument).not.toHaveBeenCalled();
});
it('abort during load (after getPage) rejects, destroys once, leaves no DOM', async () => {
  const c = new AbortController();
  doc.getPage.mockImplementationOnce(async () => {
    c.abort();
    return mkPage();
  });
  const host = document.body.appendChild(document.createElement('div'));
  const e = await pdf(blob(), host, ctx({}, c.signal)).catch((x) => x);
  expect(e).toBeInstanceOf(ParseError);
  expect(e.message).toBe('aborted');
  expect(destroy).toHaveBeenCalledTimes(1);
  expect(host.children.length).toBe(0);
});
it('current page is independent of the render window', async () => {
  const r = await run(blob());
  fire(pageIo(), 1, true, 1);
  expect(pageInput().value).toBe('1');
  click('Next page');
  expect(pageInput().value).toBe('2');
  // render window reports pages 3 and 4 (pre-render margin): must not touch current page
  fire(renderIo(), 3, true);
  fire(renderIo(), 4, true);
  expect(pageInput().value).toBe('2');
  click('Next page');
  expect(pageInput().value).toBe('3');
  expect(document.querySelector('[data-page="3"]')!.scrollIntoView).toHaveBeenCalled();
  // real scroll position moves current page
  fire(pageIo(), 1, false);
  fire(pageIo(), 3, false);
  fire(pageIo(), 4, true, 0.9);
  expect(pageInput().value).toBe('4');
  r.dispose();
});
it('clearing a scrolled-away page cancels, zeroes the canvas and cleans up', async () => {
  const r = await run(blob());
  fire(renderIo(), 1, true);
  await vi.waitFor(() => expect(renders.length).toBe(1));
  const canvas = document.querySelector('[data-page="1"] canvas') as HTMLCanvasElement;
  expect(canvas.width).toBeGreaterThan(0);
  fire(renderIo(), 1, false);
  expect(renders[0]!.cancel).toHaveBeenCalledTimes(1);
  expect(canvas.width).toBe(0);
  expect(canvas.height).toBe(0);
  expect(pages.at(-1)!.cleanup).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[data-page="1"]')!.childNodes.length).toBe(0);
  renders[0]!.reject({ name: 'RenderingCancelledException' });
  await flush();
  r.dispose();
});
it('late render completion/rejection after dispose causes no unhandled rejection', async () => {
  const seen: unknown[] = [];
  const on = (e: unknown) => seen.push(e);
  process.on('unhandledRejection', on);
  try {
    const r = await run(blob());
    fire(renderIo(), 1, true);
    fire(renderIo(), 2, true);
    await vi.waitFor(() => expect(renders.length).toBe(2));
    r.dispose();
    expect(renders[0]!.cancel).toHaveBeenCalled();
    renders[0]!.reject({ name: 'RenderingCancelledException' });
    renders[1]!.resolve();
    await flush();
    await flush();
    expect(seen).toEqual([]);
    expect(document.querySelector('[data-page]')).toBeNull();
  } finally {
    process.off('unhandledRejection', on);
  }
});
