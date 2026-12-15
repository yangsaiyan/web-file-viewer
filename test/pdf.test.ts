import { beforeEach, expect, it, vi } from 'vitest';

const { destroy, getDocument, GlobalWorkerOptions } = vi.hoisted(() => ({
  destroy: vi.fn(async () => {}),
  getDocument: vi.fn(),
  GlobalWorkerOptions: { workerSrc: '' },
}));
vi.mock('pdfjs-dist', () => ({ getDocument, GlobalWorkerOptions, TextLayer: vi.fn() }));

import pdf, { clampPage } from '../src/renderers/pdf';
import { ParseError } from '../src/errors';

const page = () => ({ getViewport: ({ scale }: { scale: number }) => ({ width: 100 * scale, height: 200 * scale }) });
const doc = { numPages: 3, getPage: vi.fn(async () => page()) };
const ctx = (o = {}, signal = new AbortController().signal) => ({ signal, options: o });
const run = (src: Blob | string, c = ctx()) => pdf(src, document.body.appendChild(document.createElement('div')), c);

beforeEach(() => {
  destroy.mockClear();
  getDocument.mockReset();
  getDocument.mockReturnValue({ promise: Promise.resolve(doc), destroy });
  document.body.replaceChildren();
});

it('clampPage', () => {
  expect(clampPage(0, 5)).toBe(1);
  expect(clampPage(9, 5)).toBe(5);
  expect(clampPage(3, 0)).toBe(1);
});
it('renders placeholders and toolbar, info.pages', async () => {
  const r = await run(new Blob(['x']));
  expect(r.info?.pages).toBe(3);
  expect(document.querySelectorAll('[data-page]').length).toBe(3);
  for (const l of ['Previous page', 'Next page', 'Zoom in', 'Zoom out', 'Page number'])
    expect(document.querySelector(`[aria-label="${l}"]`)).toBeTruthy();
  r.dispose();
});
it.each(['PasswordException', 'InvalidPDFException'])('%s -> ParseError', async (name) => {
  getDocument.mockReturnValue({ promise: Promise.reject({ name }), destroy });
  await expect(run(new Blob(['x']))).rejects.toBeInstanceOf(ParseError);
  expect(destroy).toHaveBeenCalled();
});
it('dispose is idempotent', async () => {
  const r = await run(new Blob(['x']));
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
it('pdfWorkerSrc applied', async () => {
  (await run(new Blob(['x']), ctx({ pdfWorkerSrc: '/w.mjs' }))).dispose();
  expect(GlobalWorkerOptions.workerSrc).toBe('/w.mjs');
});
it('abort before load rejects', async () => {
  const c = new AbortController();
  c.abort();
  await expect(run(new Blob(['x']), ctx({}, c.signal))).rejects.toThrow('aborted');
  expect(getDocument).not.toHaveBeenCalled();
});
