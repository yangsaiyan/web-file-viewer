import { describe, it, expect, vi } from 'vitest';
import { createViewer, type Loaders } from '../src/viewer';
import { ParseError, FileTooLargeError } from '../src/errors';
import { png } from './fixtures';
import type { Renderer } from '../src/types';

const img = () => new Blob([png()]);
const gate = () => { let go!: () => void; const p = new Promise<void>((r) => (go = r)); return { p, go }; };

function setup(render: Renderer, opts = {}) {
  const container = document.createElement('div');
  const loaders: Loaders = { image: async () => ({ default: render }) };
  const onError = vi.fn(), onLoad = vi.fn();
  return { container, onError, onLoad, v: createViewer(container, { onError, onLoad, ...opts }, loaders) };
}
const text = (t: string, dispose = vi.fn()): Renderer => async (_s, el) => {
  el.textContent = t;
  return { dispose, info: { pages: 2 } };
};

describe('createViewer', () => {
  it('renders and reports onLoad', async () => {
    const { v, container, onLoad } = setup(text('A'));
    await v.open(img());
    expect(container.textContent).toBe('A');
    expect(onLoad).toHaveBeenCalledWith({ type: 'png', size: img().size, pages: 2 });
  });

  it('second open aborts the first', async () => {
    const g = gate();
    let first: AbortSignal | undefined;
    const render: Renderer = async (_s, el, ctx) => {
      if (!first) {
        first = ctx.signal;
        await g.p;
        el.textContent = 'first';
        return { dispose: () => (el.textContent = '') };
      }
      el.textContent = 'second';
      return { dispose() {} };
    };
    const { v, container } = setup(render);
    const p1 = v.open(img());
    await vi.waitFor(() => expect(first).toBeDefined());
    await v.open(img());
    expect(first!.aborted).toBe(true);
    g.go();
    await p1;
    expect(container.textContent).toBe('second');
  });

  it('rejects and calls onError once', async () => {
    const { v, onError } = setup(async () => { throw new ParseError('bad'); });
    await expect(v.open(img())).rejects.toBeInstanceOf(ParseError);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('reports FileTooLargeError once via onError', async () => {
    const { v, onError } = setup(text('x'), { maxFileSize: 2 });
    await expect(v.open(new Blob(['a,b\n']), {})).rejects.toBeInstanceOf(FileTooLargeError);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('destroy disposes and empties', async () => {
    const dispose = vi.fn();
    const { v, container } = setup(text('A', dispose));
    await v.open(img());
    v.destroy();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(container.childNodes.length).toBe(0);
  });

  it('works again after a ParseError', async () => {
    let n = 0;
    const { v, container } = setup(async (s, el, c) => {
      if (n++ === 0) throw new ParseError('bad');
      return text('ok')(s, el, c);
    });
    await expect(v.open(img())).rejects.toBeInstanceOf(ParseError);
    await v.open(img());
    expect(container.textContent).toBe('ok');
  });
});
