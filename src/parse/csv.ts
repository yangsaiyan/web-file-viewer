import Papa from 'papaparse';

function decode(buf: ArrayBuffer): string {
  const u = new Uint8Array(buf);
  if (u[0] === 0xff && u[1] === 0xfe) return new TextDecoder('utf-16le').decode(u.subarray(2));
  if (u[0] === 0xfe && u[1] === 0xff) return new TextDecoder('utf-16be').decode(u.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(u).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(u);
  }
}

export function parseCsv(buf: ArrayBuffer): string[][] {
  // One trailing newline terminates the last row; left in, its empty "row" skews PapaParse's delimiter guess.
  const { data } = Papa.parse<string[]>(decode(buf).replace(/\r?\n$/, ''), {
    delimitersToGuess: [',', ';', '\t', '|'],
    skipEmptyLines: false,
  });
  return data;
}
