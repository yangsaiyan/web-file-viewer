import { expect, it, vi } from 'vitest';
import { ViewerError, UnsupportedTypeError, FileTooLargeError, ParseError } from '../src/errors';

it.each([
  [ViewerError, 'ViewerError'],
  [UnsupportedTypeError, 'UnsupportedTypeError'],
  [FileTooLargeError, 'FileTooLargeError'],
  [ParseError, 'ParseError'],
] as const)('%o has a literal name (survives minification)', (C, name) => {
  const e = new C('m');
  expect(e.name).toBe(name);
  expect(String(e)).toBe(`${name}: m`);
  expect(e).toBeInstanceOf(ViewerError);
});

it('names do not depend on the class identifier (minifiers rename classes)', () => {
  class r extends ParseError {}
  expect(new r('m').name).toBe('ParseError');
});

it('xlsx worker posts the bare message, not String(err)', async () => {
  const post = vi.fn();
  vi.stubGlobal('postMessage', post);
  await import('../src/workers/xlsx.worker');
  await (self.onmessage as (e: unknown) => Promise<void>)({ data: { buf: new Uint8Array([1, 2, 3]).buffer } });
  expect(post).toHaveBeenCalledTimes(1);
  const { error } = post.mock.calls[0]![0] as { error: string };
  expect(error).toBeTruthy();
  expect(error).not.toMatch(/Error:/);
  vi.unstubAllGlobals();
});
