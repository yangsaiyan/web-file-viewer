import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import image from '../src/renderers/image';
import video from '../src/renderers/video';
import { ParseError } from '../src/errors';
import type { Renderer } from '../src/types';

const ctx = { signal: new AbortController().signal, options: {} };
let revoke: ReturnType<typeof vi.fn>;
let decode: ReturnType<typeof vi.fn>;
const realDecode = HTMLImageElement.prototype.decode;
beforeEach(() => {
  revoke = vi.fn();
  URL.createObjectURL = vi.fn(() => 'blob:fake');
  URL.revokeObjectURL = revoke as never;
  // happy-dom never loads media: make decode()/media events controllable
  decode = vi.fn(() => Promise.resolve());
  HTMLImageElement.prototype.decode = decode as never;
});
afterEach(() => {
  HTMLImageElement.prototype.decode = realDecode;
});

// Render and, for video, fire the event a real browser would fire on success.
const open = async (r: Renderer, src: Blob | string, c: HTMLElement, c2 = ctx) => {
  const p = r(src, c, c2);
  c.querySelector('video')?.dispatchEvent(new Event('loadedmetadata'));
  return p;
};

describe.each([['img', image], ['video', video]] as const)('%s renderer', (tag, r) => {
  it('blob: creates element with blob url; dispose revokes once and removes', async () => {
    const c = document.createElement('div');
    const h = await open(r, new Blob(['x']), c);
    const el = c.querySelectorAll(tag);
    expect(el.length).toBe(1);
    expect(el[0]!.getAttribute('src')!.startsWith('blob:')).toBe(true);
    h.dispose(); h.dispose();
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(c.querySelector(tag)).toBeNull();
    expect(c.children.length).toBe(0);
  });
  it('string url used verbatim, never revoked', async () => {
    const c = document.createElement('div');
    const h = await open(r, 'https://x.test/a', c);
    expect(c.querySelector(tag)!.getAttribute('src')).toBe('https://x.test/a');
    h.dispose();
    expect(revoke).not.toHaveBeenCalled();
  });
  it('abort while loading -> ParseError(aborted), element removed, url revoked', async () => {
    if (tag === 'img') decode.mockReturnValue(new Promise(() => {}));
    const ac = new AbortController();
    const c = document.createElement('div');
    const p = r(new Blob(['x']), c, { signal: ac.signal, options: {} });
    expect(c.querySelector(tag)).not.toBeNull();
    ac.abort();
    await expect(p).rejects.toThrow(new ParseError('aborted'));
    expect(c.children.length).toBe(0);
    expect(revoke).toHaveBeenCalledTimes(1);
  });
  it('already aborted signal -> ParseError(aborted)', async () => {
    const ac = new AbortController();
    ac.abort();
    const c = document.createElement('div');
    await expect(r(new Blob(['x']), c, { signal: ac.signal, options: {} })).rejects.toThrow(new ParseError('aborted'));
    expect(c.children.length).toBe(0);
  });
});

describe('load failures', () => {
  it('image decode() rejection -> ParseError, cleaned up', async () => {
    decode.mockRejectedValue(new DOMException('bad', 'EncodingError'));
    const c = document.createElement('div');
    const p = image(new Blob(['x']), c, ctx);
    await expect(p).rejects.toBeInstanceOf(ParseError);
    await expect(p).rejects.toThrow('failed to load image');
    expect(c.children.length).toBe(0);
    expect(revoke).toHaveBeenCalledTimes(1);
  });
  it('image without decode() falls back to load/error events', async () => {
    HTMLImageElement.prototype.decode = undefined as never;
    const c1 = document.createElement('div');
    const ok = image('u', c1, ctx);
    c1.querySelector('img')!.dispatchEvent(new Event('load'));
    await expect(ok).resolves.toHaveProperty('dispose');
    const c2 = document.createElement('div');
    const bad = image('u', c2, ctx);
    c2.querySelector('img')!.dispatchEvent(new Event('error'));
    await expect(bad).rejects.toThrow('failed to load image');
    expect(c2.children.length).toBe(0);
  });
  it('video error event -> ParseError, cleaned up', async () => {
    const c = document.createElement('div');
    const p = video(new Blob(['x']), c, ctx);
    c.querySelector('video')!.dispatchEvent(new Event('error'));
    await expect(p).rejects.toBeInstanceOf(ParseError);
    await expect(p).rejects.toThrow('failed to load video');
    expect(c.children.length).toBe(0);
    expect(revoke).toHaveBeenCalledTimes(1);
  });
});

describe('video suspend / image decode tolerance', () => {
  const suspend = (v: HTMLVideoElement, state: number) => {
    Object.defineProperty(v, 'networkState', { value: state, configurable: true });
    v.dispatchEvent(new Event('suspend'));
  };
  it('video suspend with NETWORK_IDLE resolves', async () => {
    const c = document.createElement('div');
    const p = video('u', c, ctx);
    suspend(c.querySelector('video')!, 1);
    await expect(p).resolves.toHaveProperty('dispose');
  });
  it('video suspend with NETWORK_LOADING does not resolve; error still rejects', async () => {
    const c = document.createElement('div');
    const p = video('u', c, ctx);
    const v = c.querySelector('video')!;
    let settled = false;
    p.then(() => (settled = true), () => (settled = true));
    suspend(v, 2);
    await Promise.resolve(); await Promise.resolve();
    expect(settled).toBe(false);
    v.dispatchEvent(new Event('error'));
    await expect(p).rejects.toThrow('failed to load video');
  });
  it('image decode rejection but displayable -> resolves', async () => {
    decode.mockRejectedValue(new DOMException('big', 'EncodingError'));
    const spy = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
    const spy2 = vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(100);
    const c = document.createElement('div');
    await expect(image('u', c, ctx)).resolves.toHaveProperty('dispose');
    spy.mockRestore(); spy2.mockRestore();
  });
  it('image decode rejection and not displayable -> ParseError', async () => {
    decode.mockRejectedValue(new DOMException('bad', 'EncodingError'));
    const spy = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
    const spy2 = vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(0);
    const c = document.createElement('div');
    await expect(image('u', c, ctx)).rejects.toThrow('failed to load image');
    spy.mockRestore(); spy2.mockRestore();
  });
});

it('video has controls and preload=metadata', async () => {
  const c = document.createElement('div');
  await open(video, 'u', c);
  const v = c.querySelector('video')!;
  expect(v.controls).toBe(true);
  expect(v.getAttribute('preload')).toBe('metadata');
});

it('image zoom clamps between 0.25 and 8', async () => {
  const c = document.createElement('div');
  await image('u', c, ctx);
  const im = c.querySelector('img')!;
  const inn = c.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!;
  const out = c.querySelector<HTMLButtonElement>('[aria-label="Zoom out"]')!;
  expect(im.alt).toBe('Image preview');
  expect(im.style.maxWidth).toBe('100%');
  inn.click();
  expect(im.parentElement!.style.overflow).toBe('auto');
  expect(im.style.maxWidth).toBe('none');
  expect(parseFloat(im.style.width)).toBeCloseTo(141.42, 1);
  for (let i = 0; i < 30; i++) inn.click();
  expect(im.style.width).toBe('800%');
  for (let i = 0; i < 60; i++) out.click();
  expect(im.style.width).toBe('25%');
});

it('video dispose pauses and drops src', async () => {
  const c = document.createElement('div');
  const h = await open(video, 'https://x.test/v', c);
  const v = c.querySelector('video')!;
  const pause = vi.spyOn(v, 'pause');
  h.dispose();
  expect(pause).toHaveBeenCalled();
  expect(v.hasAttribute('src')).toBe(false);
});
