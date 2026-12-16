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

  it('url pdf: renderer gets the url plus headers/credentials; size is 0', async () => {
    let got: unknown;
    const container = document.createElement('div');
    const onLoad = vi.fn();
    const render: Renderer = async (s, _el, ctx) => { got = { s, h: ctx.headers, c: ctx.credentials }; return { dispose() {}, info: { pages: 3 } }; };
    const v = createViewer(container, { onLoad }, { pdf: async () => ({ default: render }) });
    await v.open('https://x/a.pdf', { headers: { A: '1' }, credentials: 'include' });
    expect(got).toEqual({ s: 'https://x/a.pdf', h: { A: '1' }, c: 'include' });
    expect(onLoad).toHaveBeenCalledWith({ type: 'pdf', size: 0, pages: 3 });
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

  it('failure renders an inline role=alert with the message (as text); next open replaces it', async () => {
    let n = 0;
    const { v, container } = setup(async (s, el, c) => {
      if (n++ === 0) throw new ParseError('bad <img src=x onerror=alert(1)>');
      return text('ok')(s, el, c);
    });
    await expect(v.open(img())).rejects.toBeInstanceOf(ParseError);
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe('bad <img src=x onerror=alert(1)>');
    expect(container.querySelector('img')).toBeNull();
    await v.open(img());
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toBe('ok');
  });

  it('destroy after a failure empties the container', async () => {
    const { v, container } = setup(async () => { throw new ParseError('bad'); });
    await expect(v.open(img())).rejects.toThrow('bad');
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    v.destroy();
    expect(container.childNodes.length).toBe(0);
  });

  it('a superseded open that fails renders no alert', async () => {
    const g = gate();
    let calls = 0;
    const render: Renderer = async (_s, el) => {
      if (calls++ === 0) { await g.p; throw new ParseError('late failure'); }
      el.textContent = 'second';
      return { dispose() {} };
    };
    const { v, container, onError } = setup(render);
    const p1 = v.open(img());
    await vi.waitFor(() => expect(calls).toBe(1));
    await v.open(img());
    g.go();
    await p1;
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toBe('second');
    expect(onError).not.toHaveBeenCalled();
  });

  it('a throwing onLoad does not tear down the render or call onError; error resurfaces async', async () => {
    const thrown: (() => void)[] = [];
    vi.stubGlobal('queueMicrotask', (f: () => void) => thrown.push(f));
    try {
      const boom = new Error('consumer bug');
      const { v, container, onError } = setup(text('A'), { onLoad: () => { throw boom; } });
      await v.open(img());
      expect(container.textContent).toBe('A');
      expect(onError).not.toHaveBeenCalled();
      expect(thrown).toHaveLength(1);
      expect(thrown[0]!).toThrow(boom);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a throwing onError does not replace the original rejection', async () => {
    const thrown: (() => void)[] = [];
    vi.stubGlobal('queueMicrotask', (f: () => void) => thrown.push(f));
    try {
      const { v } = setup(async () => { throw new ParseError('original'); }, { onError: () => { throw new Error('consumer bug'); } });
      await expect(v.open(img())).rejects.toThrow(new ParseError('original'));
      expect(thrown).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
