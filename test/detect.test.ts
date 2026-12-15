import { describe, expect, it } from 'vitest';
import { detectType, typeFromName } from '../src/detect';
import { ParseError, UnsupportedTypeError } from '../src/errors';
import { parseCsv } from '../src/parse/csv';
import * as f from './fixtures';

const blob = (u: Uint8Array) => new Blob([u as BlobPart]);

describe('detectType', () => {
  it.each(['png', 'jpeg', 'webp', 'avif', 'mp4', 'webm', 'pdf', 'docx', 'xlsx'] as const)('detects %s', async (t) => {
    expect(await detectType(blob(f[t]()))).toBe(t);
  });
  it('bytes beat extension', async () => {
    expect(await detectType(blob(f.png()), 'evil.pdf')).toBe('png');
  });
  it('csv by name', async () => {
    expect(await detectType(new Blob(['a,b\n1,2']), 'x.csv')).toBe('csv');
  });
  it('csv by text content without name', async () => {
    expect(await detectType(new Blob(['a,b\n1,2']))).toBe('csv');
  });
  it('rejects empty blob', async () => {
    await expect(detectType(new Blob([]))).rejects.toBeInstanceOf(UnsupportedTypeError);
  });
  it('rejects zip without office parts even if named .docx', async () => {
    await expect(detectType(blob(f.zipWithReadme()), 'x.docx')).rejects.toBeInstanceOf(UnsupportedTypeError);
  });
  it('rejects zip with only keyword/a.txt named .docx', async () => {
    await expect(detectType(blob(f.zipKeyword()), 'x.docx')).rejects.toBeInstanceOf(UnsupportedTypeError);
  });
  it('rejects zip whose stored content merely mentions office part names', async () => {
    await expect(detectType(blob(f.zipStoredMention()))).rejects.toBeInstanceOf(UnsupportedTypeError);
  });
  it('rejects unknown binary named .csv', async () => {
    await expect(detectType(blob(new Uint8Array([1, 2, 0, 3])), 'x.csv')).rejects.toBeInstanceOf(UnsupportedTypeError);
  });
});

// UTF-16 with BOM: every ASCII char carries a zero byte
const utf16 = (text: string, be = false) => {
  const u = new Uint8Array(2 + text.length * 2);
  u.set(be ? [0xfe, 0xff] : [0xff, 0xfe]);
  for (let i = 0; i < text.length; i++) new DataView(u.buffer).setUint16(2 + i * 2, text.charCodeAt(i), !be);
  return u;
};

describe('UTF-16 csv', () => {
  it.each([['LE', false], ['BE', true]] as const)('%s with BOM named a.csv is csv and parses', async (_n, be) => {
    const u = utf16('name;city\r\nZoë;Köln\r\n', be);
    const file = new File([u as BlobPart], 'a.csv');
    expect(await detectType(file, file.name)).toBe('csv');
    expect(parseCsv(await file.arrayBuffer())).toEqual([['name', 'city'], ['Zoë', 'Köln']]);
  });
  it('with BOM and no name is csv', async () => {
    expect(await detectType(blob(utf16('a,b\n')))).toBe('csv');
  });
  it('with BOM but a non-csv name stays unsupported', async () => {
    await expect(detectType(blob(utf16('a,b\n')), 'a.txt')).rejects.toBeInstanceOf(UnsupportedTypeError);
  });
});

describe('MIME hint', () => {
  it('extensionless name with text/csv is csv', async () => {
    const file = new File(['a,b\n1,2\n'], 'export', { type: 'text/csv' });
    expect(await detectType(file, file.name)).toBe('csv');
  });
  it.each(['application/csv', 'text/csv; charset=utf-8', 'application/vnd.ms-excel'])('extensionless with %s is csv', async (type) => {
    expect(await detectType(new Blob(['a,b\n'], { type }), 'export')).toBe('csv');
  });
  it('vnd.ms-excel with NUL bytes is not csv', async () => {
    await expect(detectType(new Blob([new Uint8Array([0x61, 0, 0x62])], { type: 'application/vnd.ms-excel' }), 'export')).rejects.toBeInstanceOf(UnsupportedTypeError);
  });
  it('x.txt stays unsupported even with text/csv', async () => {
    await expect(detectType(new File(['a,b\n'], 'x.txt'), 'x.txt')).rejects.toBeInstanceOf(UnsupportedTypeError);
    await expect(detectType(new File(['a,b\n'], 'x.txt', { type: 'text/csv' }), 'x.txt')).rejects.toBeInstanceOf(UnsupportedTypeError);
  });
  it('extensionless without csv MIME stays unsupported', async () => {
    await expect(detectType(new File(['a,b\n'], 'export', { type: 'text/plain' }), 'export')).rejects.toBeInstanceOf(UnsupportedTypeError);
  });
});

describe('OLE container (encrypted OOXML / legacy Office)', () => {
  const ole = () => blob(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Uint8Array(504)]));
  it.each(['secret.xlsx', 'Secret.DOCX'])('named %s -> ParseError password/legacy', async (name) => {
    const p = detectType(ole(), name);
    await expect(p).rejects.toBeInstanceOf(ParseError);
    await expect(p).rejects.toThrow('file is password protected or in a legacy format');
  });
  it.each([undefined, 'old.xls', 'x.bin'])('named %s -> UnsupportedTypeError', async (name) => {
    await expect(detectType(ole(), name)).rejects.toBeInstanceOf(UnsupportedTypeError);
  });
});

describe('typeFromName', () => {
  it('maps extensions', () => {
    expect(typeFromName('a.JPG')).toBe('jpeg');
    expect(typeFromName('a.csv')).toBe('csv');
    expect(typeFromName('a.txt')).toBeNull();
  });
});
