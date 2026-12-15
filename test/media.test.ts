import { describe, it, expect, vi, beforeEach } from 'vitest';
import image from '../src/renderers/image';
import video from '../src/renderers/video';

const ctx = { signal: new AbortController().signal, options: {} };
let revoke: ReturnType<typeof vi.fn>;
beforeEach(() => {
  revoke = vi.fn();
  URL.createObjectURL = vi.fn(() => 'blob:fake');
  URL.revokeObjectURL = revoke as never;
});

describe.each([['img', image], ['video', video]] as const)('%s renderer', (tag, r) => {
  it('blob: creates element with blob url; dispose revokes once and removes', async () => {
    const c = document.createElement('div');
    const h = await r(new Blob(['x']), c, ctx);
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
    const h = await r('https://x.test/a', c, ctx);
    expect(c.querySelector(tag)!.getAttribute('src')).toBe('https://x.test/a');
    h.dispose();
    expect(revoke).not.toHaveBeenCalled();
  });
});

it('video has controls and preload=metadata', async () => {
  const c = document.createElement('div');
  await video('u', c, ctx);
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
  const h = await video('https://x.test/v', c, ctx);
  const v = c.querySelector('video')!;
  const pause = vi.spyOn(v, 'pause');
  h.dispose();
  expect(pause).toHaveBeenCalled();
  expect(v.hasAttribute('src')).toBe(false);
});
