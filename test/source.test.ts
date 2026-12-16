import { describe, it, expect, vi, afterEach } from 'vitest';

afterEach(() => vi.unstubAllGlobals());
import { readWithLimit, loadSource } from '../src/source';
import { FileTooLargeError } from '../src/errors';
import { detectType } from '../src/detect';
import { csvBlob } from './helpers';

const exempt = (head: Blob) => detectType(head).then((t) => !['csv', 'xlsx', 'docx'].includes(t), () => false);
const bodyOf = (prefix: string, n: number, headers: Record<string, string> = {}) => {
  const u = new Uint8Array(n).fill(32);
  u.set(new TextEncoder().encode(prefix));
  return new Response(new ReadableStream<Uint8Array>({
    start(c) { for (let i = 0; i < n; i += 10) c.enqueue(u.slice(i, i + 10)); c.close(); },
  }), { headers });
};
const sig = new AbortController().signal;
const streamOf = (n: number, chunk = 10) =>
  new ReadableStream<Uint8Array>({
    start(c) { for (let i = 0; i < n; i += chunk) c.enqueue(new Uint8Array(chunk)); c.close(); },
  });

describe('readWithLimit', () => {
  it('throws mid-stream with no Content-Length', async () => {
    await expect(readWithLimit(new Response(streamOf(100)), 50, sig)).rejects.toBeInstanceOf(FileTooLargeError);
  });
  it('throws immediately on Content-Length > max', async () => {
    const res = new Response(streamOf(10), { headers: { 'content-length': '999' } });
    await expect(readWithLimit(res, 50, sig)).rejects.toBeInstanceOf(FileTooLargeError);
  });
  it('returns a blob under the limit', async () => {
    expect((await readWithLimit(new Response(streamOf(30)), 50, sig)).size).toBe(30);
  });
});

describe('readWithLimit isExempt', () => {
  it('keeps reading an over-limit %PDF stream', async () => {
    expect((await readWithLimit(bodyOf('%PDF-1.7\n', 100), 50, sig, exempt)).size).toBe(100);
  });
  it('still rejects an over-limit CSV stream', async () => {
    await expect(readWithLimit(bodyOf('a,b\n1,2\n', 100), 50, sig, exempt)).rejects.toBeInstanceOf(FileTooLargeError);
  });
  it('Content-Length > max with a PDF body passes', async () => {
    const r = bodyOf('%PDF-1.7\n', 100, { 'content-length': '100' });
    expect((await readWithLimit(r, 50, sig, exempt)).size).toBe(100);
  });
});

describe('loadSource', () => {
  it('returns url for image/video URLs without fetching', async () => {
    expect(await loadSource('https://x/a.png?v=1', {}, sig)).toEqual({ url: 'https://x/a.png?v=1', type: 'png' });
  });
  it('returns url for .pdf URLs without fetching (pdf.js loads it with range requests)', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await loadSource('https://x/a.PDF#page=2', {}, sig)).toEqual({ url: 'https://x/a.PDF#page=2', type: 'pdf' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('extensionless PDF URL: sniffs the first bytes, cancels the body, hands back the url', async () => {
    const cancel = vi.fn();
    // never closes: reading the whole body would hang
    const body = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(new TextEncoder().encode('%P')); c.enqueue(new TextEncoder().encode('DF-1.7\n')); },
      cancel,
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body)));
    expect(await loadSource('https://x.test/doc?id=1', { maxFileSize: 1 }, sig)).toEqual({ url: 'https://x.test/doc?id=1', type: 'pdf' });
    await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
  });
  it('limits csv blobs only', async () => {
    await expect(loadSource(csvBlob(), { maxFileSize: 3 }, sig)).rejects.toBeInstanceOf(FileTooLargeError);
    expect((await loadSource(csvBlob(), { maxFileSize: 1000 }, sig)).type).toBe('csv');
  });
  it('extensionless URL served as text/csv: content-type reaches detection', async () => {
    const fetchMock = vi.fn(async () => new Response('a;b\n1;2\n', { headers: { 'content-type': 'text/csv' } }));
    vi.stubGlobal('fetch', fetchMock);
    const out = await loadSource('https://x.test/export?id=1', {}, sig);
    expect(out.type).toBe('csv');
    expect(out.blob!.type).toBe('text/csv');
  });
  it('non-ok response cancels the body before throwing', async () => {
    const cancel = vi.fn(async () => {});
    const res = new Response('nope', { status: 404 });
    Object.defineProperty(res, 'body', { value: { cancel } });
    vi.stubGlobal('fetch', vi.fn(async () => res));
    await expect(loadSource('https://x.test/a.csv', {}, sig)).rejects.toThrow('Fetch failed: 404');
    expect(cancel).toHaveBeenCalled();
  });
});
