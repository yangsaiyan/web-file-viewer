import { FileTooLargeError } from './errors';
import { detectType, typeFromName } from './detect';
import type { FileType, OpenOptions } from './types';

export const LIMITED: ReadonlySet<FileType> = new Set<FileType>(['csv', 'xlsx', 'docx']);
const tooLarge = (max: number) => new FileTooLargeError(`File exceeds the ${max}-byte limit`);

const HEAD = 1 << 20;

export async function readWithLimit(
  res: Response,
  max: number,
  signal: AbortSignal,
  isExempt?: (head: Blob) => Promise<boolean>,
): Promise<Blob> {
  const len = Number(res.headers.get('content-length'));
  if (len > max && !isExempt) {
    void res.body?.cancel().catch(() => {});
    throw tooLarge(max);
  }
  // Called when the limit is first crossed; with a Content-Length that says "too large" the same check happens once enough bytes arrive.
  const exempt = async (head: Blob) => !!isExempt && (await isExempt(head.slice(0, HEAD)));
  if (!res.body) {
    const b = await res.blob();
    if (b.size > max && !(await exempt(b))) throw tooLarge(max);
    return b;
  }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      total += value.byteLength;
      if (total > max) {
        if (!(await exempt(new Blob(parts as BlobPart[])))) throw tooLarge(max);
        max = Infinity;
      }
    }
  } catch (e) {
    void reader.cancel().catch(() => {});
    throw e;
  }
  return new Blob(parts as BlobPart[], { type: res.headers.get('content-type') ?? '' });
}

export async function loadSource(
  src: File | Blob | string,
  o: OpenOptions,
  signal: AbortSignal,
): Promise<{ blob?: Blob; url?: string; type: FileType }> {
  const max = o.maxFileSize ?? Infinity;
  if (typeof src === 'string') {
    const hint = typeFromName(src.split(/[?#]/)[0]!);
    const kind = hint && ['png', 'jpeg', 'webp', 'avif', 'mp4', 'webm'].includes(hint) ? hint : null;
    if (kind) return { url: src, type: kind };
    const res = await fetch(src, { headers: o.headers, credentials: o.credentials, signal });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`Fetch failed: ${res.status}`);
    }
    const isExempt = (head: Blob) => detectType(head).then((t) => !LIMITED.has(t), () => false);
    const blob = await readWithLimit(res, max, signal, isExempt);
    const type = await detectType(blob, src.split(/[?#]/)[0]);
    if (LIMITED.has(type) && blob.size > max) throw tooLarge(max);
    return { blob, type };
  }
  const type = await detectType(src, (src as File).name);
  if (LIMITED.has(type) && src.size > max) throw tooLarge(max);
  return { blob: src, type };
}
