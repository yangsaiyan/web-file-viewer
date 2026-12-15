import { UnsupportedTypeError } from './errors';
import type { FileType } from './types';

const EXT: Record<string, FileType> = {
  png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', avif: 'avif', mp4: 'mp4', webm: 'webm',
  pdf: 'pdf', csv: 'csv', xlsx: 'xlsx', docx: 'docx',
};

export function typeFromName(name: string): FileType | null {
  const m = /\.([^./\\]+)$/.exec(name);
  return (m && EXT[m[1]!.toLowerCase()]) || null;
}

const starts = (h: Uint8Array, ...sig: number[]) => sig.every((v, i) => h[i] === v);
const ascii = (h: Uint8Array, at: number, s: string) => [...s].every((c, i) => h[at + i] === c.charCodeAt(0));

export async function detectType(blob: Blob, nameHint?: string): Promise<FileType> {
  const h = new Uint8Array(await blob.slice(0, 1 << 20).arrayBuffer());
  if (starts(h, 0x89, 0x50, 0x4e, 0x47)) return 'png';
  if (starts(h, 0xff, 0xd8, 0xff)) return 'jpeg';
  if (ascii(h, 0, 'RIFF') && ascii(h, 8, 'WEBP')) return 'webp';
  if (ascii(h, 4, 'ftyp')) return ascii(h, 8, 'avif') || ascii(h, 8, 'avis') ? 'avif' : 'mp4';
  if (starts(h, 0x1a, 0x45, 0xdf, 0xa3)) return 'webm';
  if (ascii(h, 0, '%PDF')) return 'pdf';
  if (starts(h, 0x50, 0x4b, 3, 4)) {
    const s = new TextDecoder('latin1').decode(h);
    if (s.includes('word/')) return 'docx';
    if (s.includes('xl/')) return 'xlsx';
    throw new UnsupportedTypeError('Unsupported ZIP-based file');
  }
  if (h.length && nameHint && typeFromName(nameHint) === 'csv' && !h.includes(0)) return 'csv';
  if (h.length && !nameHint && !h.includes(0)) return 'csv';
  throw new UnsupportedTypeError('Unsupported or unrecognised file type');
}
