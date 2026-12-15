import { FileTooLargeError } from './errors';
import { detectType, typeFromName } from './detect';
import type { FileType, OpenOptions } from './types';

export const LIMITED: ReadonlySet<FileType> = new Set<FileType>(['csv', 'xlsx', 'docx']);
const tooLarge = (max: number) => new FileTooLargeError(`File exceeds the ${max}-byte limit`);

export async function readWithLimit(res: Response, max: number, signal: AbortSignal): Promise<Blob> {
  const len = Number(res.headers.get('content-length'));
  if (len > max) {
    void res.body?.cancel().catch(() => {});
    throw tooLarge(max);
  }
  if (!res.body) {
    const b = await res.blob();
    if (b.size > max) throw tooLarge(max);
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
      total += value.byteLength;
      if (total > max) throw tooLarge(max);
      parts.push(value);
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
    if (!res.ok) throw new Error(`Fetch failed: ${res.status}`);
    // ponytail: unknown/limited extension -> limit applies while streaming; a large extensionless PDF is rejected.
    const blob = await readWithLimit(res, hint && !LIMITED.has(hint) ? Infinity : max, signal);
    const type = await detectType(blob, src.split(/[?#]/)[0]);
    if (LIMITED.has(type) && blob.size > max) throw tooLarge(max);
    return { blob, type };
  }
  const type = await detectType(src, (src as File).name);
  if (LIMITED.has(type) && src.size > max) throw tooLarge(max);
  return { blob: src, type };
}
