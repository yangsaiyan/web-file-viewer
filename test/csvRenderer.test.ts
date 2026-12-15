import { afterEach, expect, it, vi } from 'vitest';
import csv from '../src/renderers/csv';
import { ParseError } from '../src/errors';

afterEach(() => vi.unstubAllGlobals());

function stub(reply: (w: any, m: any) => void) {
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class {
    onmessage: any; onerror: any; terminate = terminate;
    postMessage(m: any) { setTimeout(() => reply(this, m)); }
  });
  return terminate;
}
const ctx = () => ({ signal: new AbortController().signal, options: {} });

it('renders rows from worker and terminates on dispose', async () => {
  const terminate = stub((w) => w.onmessage({ data: { rows: [['a', 'b']] } }));
  const c = document.createElement('div');
  const r = await csv(new Blob(['a,b']), c, ctx());
  expect(c.querySelectorAll('td:not([colspan])').length).toBe(2);
  r.dispose();
  expect(terminate).toHaveBeenCalled();
});
it('maps worker error to ParseError', async () => {
  stub((w) => w.onmessage({ data: { error: 'bad' } }));
  await expect(csv(new Blob(['x']), document.createElement('div'), ctx())).rejects.toBeInstanceOf(ParseError);
});
it('rejects string src', async () => {
  await expect(csv('x', document.createElement('div'), ctx())).rejects.toBeInstanceOf(ParseError);
});
it('maps onmessageerror to ParseError', async () => {
  const terminate = stub((w) => w.onmessageerror());
  await expect(csv(new Blob(['x']), document.createElement('div'), ctx())).rejects.toBeInstanceOf(ParseError);
  expect(terminate).toHaveBeenCalled();
});
