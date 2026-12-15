import { describe, it, expect } from 'vitest';
import { readWithLimit, loadSource } from '../src/source';
import { FileTooLargeError } from '../src/errors';
import { csvBlob } from './helpers';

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

describe('loadSource', () => {
  it('returns url for image/video URLs without fetching', async () => {
    expect(await loadSource('https://x/a.png?v=1', {}, sig)).toEqual({ url: 'https://x/a.png?v=1', type: 'png' });
  });
  it('limits csv blobs only', async () => {
    await expect(loadSource(csvBlob(), { maxFileSize: 3 }, sig)).rejects.toBeInstanceOf(FileTooLargeError);
    expect((await loadSource(csvBlob(), { maxFileSize: 1000 }, sig)).type).toBe('csv');
  });
});
