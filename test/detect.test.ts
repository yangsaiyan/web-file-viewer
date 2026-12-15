import { describe, expect, it } from 'vitest';
import { detectType, typeFromName } from '../src/detect';
import { UnsupportedTypeError } from '../src/errors';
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

describe('typeFromName', () => {
  it('maps extensions', () => {
    expect(typeFromName('a.JPG')).toBe('jpeg');
    expect(typeFromName('a.csv')).toBe('csv');
    expect(typeFromName('a.txt')).toBeNull();
  });
});
