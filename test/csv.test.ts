import { describe, expect, it } from 'vitest';
import { parseCsv } from '../src/parse/csv';

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const bytes = (a: number[]) => new Uint8Array(a).buffer as ArrayBuffer;

describe('parseCsv', () => {
  it('keeps quoted newline in one cell', () => {
    expect(parseCsv(enc('a,b\n"x\ny",2\n'))).toEqual([['a', 'b'], ['x\ny', '2']]);
  });
  it('preserves ragged rows', () => {
    expect(parseCsv(enc('a,b,c\n1\n1,2,3,4'))).toEqual([['a', 'b', 'c'], ['1'], ['1', '2', '3', '4']]);
  });
  it('strips UTF-8 BOM', () => {
    expect(parseCsv(bytes([0xef, 0xbb, 0xbf, 0x61, 0x2c, 0x62]))).toEqual([['a', 'b']]);
  });
  it('detects semicolon delimiter', () => {
    expect(parseCsv(enc('a;b\n1;2'))).toEqual([['a', 'b'], ['1', '2']]);
  });
  it('falls back to windows-1252', () => {
    expect(parseCsv(bytes([0x63, 0x61, 0x66, 0xe9]))).toEqual([['café']]);
  });
  it('decodes UTF-16LE with BOM', () => {
    const b = new Uint8Array([0xff, 0xfe, 0x61, 0, 0x2c, 0, 0x62, 0]);
    expect(parseCsv(b.buffer as ArrayBuffer)).toEqual([['a', 'b']]);
  });
  it('drops a single trailing empty row', () => {
    expect(parseCsv(enc('a,b\n1,2\n'))).toEqual([['a', 'b'], ['1', '2']]);
  });
});
