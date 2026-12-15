import { ParseError, UnsupportedTypeError } from './errors';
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
    const kind = zipKind(h);
    if (kind) return kind;
    throw new UnsupportedTypeError('Unsupported ZIP-based file');
  }
  // OLE compound file: legacy .xls/.doc, or an encrypted (password-protected) xlsx/docx
  if (starts(h, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) {
    if (nameHint && /\.(xlsx|docx)$/i.test(nameHint)) throw new ParseError('file is password protected or in a legacy format');
    throw new UnsupportedTypeError('Unsupported legacy Office file');
  }
  // csv has no signature: text (no NUL, or a UTF-16 BOM) plus a csv hint.
  // Hint = no name, a .csv name, or an extensionless name with a csv MIME type.
  const noNul = !h.includes(0);
  const text = h.length > 0 && (noNul || starts(h, 0xff, 0xfe) || starts(h, 0xfe, 0xff));
  const mime = blob.type.split(';')[0]!.trim().toLowerCase();
  const csvMime = mime === 'text/csv' || mime === 'application/csv' || (mime === 'application/vnd.ms-excel' && noNul);
  const csvHint = !nameHint || typeFromName(nameHint) === 'csv' || (csvMime && !/\.[^./\\]+$/.test(nameHint));
  if (text && csvHint) return 'csv';
  throw new UnsupportedTypeError('Unsupported or unrecognised file type');
}

// Walk ZIP local headers (PK\x03\x04; name len @26, extra len @28, name @30) for exact Office entry names.
function zipKind(h: Uint8Array): 'docx' | 'xlsx' | null {
  const dv = new DataView(h.buffer, h.byteOffset, h.byteLength);
  const dec = new TextDecoder();
  let found: 'docx' | 'xlsx' | null = null;
  for (let p = 0; p + 30 <= h.length; ) {
    if (!starts(h.subarray(p), 0x50, 0x4b, 3, 4)) { p++; continue; }
    const n = dv.getUint16(p + 26, true);
    const name = dec.decode(h.subarray(p + 30, p + 30 + n));
    if (name === 'word/document.xml') return 'docx';
    if (name === 'xl/workbook.xml') found = 'xlsx';
    const size = dv.getUint32(p + 18, true);
    // sizes unset (data descriptor) -> just resume scanning for the next signature
    p += 30 + n + dv.getUint16(p + 28, true) + (dv.getUint16(p + 6, true) & 8 ? 0 : size);
  }
  return found;
}
