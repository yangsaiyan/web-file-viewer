// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import docxRenderer from '../src/renderers/docx';
import { ParseError } from '../src/errors';
import { docx } from './fixtures';

const blob = () => new Blob([docx().buffer.slice(0) as ArrayBuffer]);
const ctx = (signal = new AbortController().signal) => ({ signal, options: {} });
let host: HTMLElement;
afterEach(() => host?.remove());
const mk = () => (host = document.body.appendChild(document.createElement('div')));

it('renders into a fully sandboxed iframe', async () => {
  const r = await docxRenderer(blob(), mk(), ctx());
  const f = host.querySelector('iframe')!;
  expect(f).toBeTruthy();
  expect(f.getAttribute('sandbox')).toBe('');
  expect(f.getAttribute('title')).toBe('Document preview');
  expect(f.srcdoc).toContain(
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">`,
  );
  expect(f.srcdoc).toContain('Hello');
  expect(f.srcdoc.toLowerCase()).not.toContain('<script');
  r.dispose();
});
it('dispose twice removes iframe', async () => {
  const r = await docxRenderer(blob(), mk(), ctx());
  r.dispose();
  expect(host.querySelector('iframe')).toBeNull();
  expect(() => r.dispose()).not.toThrow();
});
it('garbage -> ParseError, nothing left behind', async () => {
  await expect(docxRenderer(new Blob([new Uint8Array(50).fill(7)]), mk(), ctx())).rejects.toBeInstanceOf(ParseError);
  expect(host.querySelector('iframe')).toBeNull();
});
it('string src -> ParseError', async () => {
  await expect(docxRenderer('http://x/a.docx', mk(), ctx())).rejects.toBeInstanceOf(ParseError);
});
it('abort before -> ParseError', async () => {
  const ac = new AbortController();
  ac.abort();
  await expect(docxRenderer(blob(), mk(), ctx(ac.signal))).rejects.toBeInstanceOf(ParseError);
  expect(host.querySelector('iframe')).toBeNull();
});
it('abort during render -> ParseError', async () => {
  const ac = new AbortController();
  const p = docxRenderer(blob(), mk(), ctx(ac.signal));
  ac.abort();
  await expect(p).rejects.toBeInstanceOf(ParseError);
  expect(host.querySelector('iframe')).toBeNull();
});

import { zipSync, strToU8 } from 'fflate';
it('hostile docx end to end', async () => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
  const H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const rel = (t: string, id: string, target: string, ext = false) =>
    `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${t}" Target="${target}"${ext ? ' TargetMode="External"' : ''}/>`;
  const rels = (x: string) => `${H}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${x}</Relationships>`;
  const evil = '\\3c/style\\3e\\3clink rel=dns-prefetch href=//leak.evil.example\\3e';
  const bytes = zipSync(
    Object.fromEntries(
      Object.entries({
        '[Content_Types].xml': `${H}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
        '_rels/.rels': rels(rel('officeDocument', 'rId1', 'word/document.xml')),
        'word/_rels/document.xml.rels': rels(
          rel('styles', 'rId1', 'styles.xml') +
            rel('hyperlink', 'rId2', 'http://evil.example/', true) +
            rel('image', 'rId3', 'http://evil.example/x.png', true) +
            rel('aFChunk', 'rId4', 'http://evil.example/c.html', true),
        ),
        'word/styles.xml': `${H}<w:styles ${W}><w:style w:type="paragraph" w:styleId="Evil"><w:name w:val="${evil}"/><w:rPr><w:rFonts w:ascii="${evil}"/></w:rPr></w:style></w:styles>`,
        'word/document.xml': `${H}<w:document ${W}><w:body><w:p><w:pPr><w:pStyle w:val="Evil"/></w:pPr><w:r><w:t>Hello</w:t></w:r><w:hyperlink r:id="rId2"><w:r><w:t>link</w:t></w:r></w:hyperlink><w:r><w:drawing><wp:inline><wp:extent cx="100" cy="100"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:link="rId3"/></pic:blipFill><pic:spPr><a:xfrm><a:ext cx="100" cy="100"/></a:xfrm></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p><w:altChunk r:id="rId4"/></w:body></w:document>`,
      }).map(([k, v]) => [k, strToU8(v)]),
    ),
  );
  const r = await docxRenderer(new Blob([bytes.buffer.slice(0) as ArrayBuffer]), mk(), ctx());
  const f = host.querySelector('iframe')!;
  const d = f.srcdoc;
  expect(f.getAttribute('sandbox')).toBe('');
  expect(d).toContain('Hello');
  expect(d).not.toMatch(/https?:|evil\.example/i);
  expect(d).not.toMatch(/<a href=(?!"#)/i);
  expect(d).not.toMatch(/<link|<iframe|<script/i);
  expect(d.match(/<\/style>/gi)?.length).toBe(d.match(/<style/gi)?.length);
  r.dispose();
});

describe('embedded fonts', () => {
  const H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  const rels = (x: string) => `${H}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${x}</Relationships>`;
  const KEY = '{00000000-0000-0000-0000-000000000000}'; // all-zero key: obfuscation is a no-op
  // fonts: [family name, content type, bytes]
  const build = (fonts: [string, string, Uint8Array][]) => {
    const files: Record<string, Uint8Array> = {
      '[Content_Types].xml': strToU8(`${H}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${fonts.map(([, ct], i) => `<Override PartName="/word/fonts/f${i}.odttf" ContentType="${ct}"/>`).join('')}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/></Types>`),
      '_rels/.rels': strToU8(rels(`<Relationship Id="rId1" Type="${R}officeDocument" Target="word/document.xml"/>`)),
      'word/_rels/document.xml.rels': strToU8(rels(`<Relationship Id="rId1" Type="${R}fontTable" Target="fontTable.xml"/>`)),
      'word/_rels/fontTable.xml.rels': strToU8(rels(fonts.map((_, i) => `<Relationship Id="rF${i}" Type="${R}font" Target="fonts/f${i}.odttf"/>`).join(''))),
      'word/fontTable.xml': strToU8(`${H}<w:fonts ${W}>${fonts.map(([n], i) => `<w:font w:name="${n}"><w:embedRegular r:id="rF${i}" w:fontKey="${KEY}"/></w:font>`).join('')}</w:fonts>`),
      'word/document.xml': strToU8(`${H}<w:document ${W}><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>`),
    };
    fonts.forEach(([, , b], i) => (files[`word/fonts/f${i}.odttf`] = b));
    return new Blob([zipSync(files).buffer.slice(0) as ArrayBuffer]);
  };
  const ttf = Uint8Array.from([0, 1, 0, 0, 0, 12, 0, 128, 0, 3, 0, 32, ...new Array(40).fill(65)]);
  const OBF = 'application/vnd.openxmlformats-officedocument.obfuscatedFont';
  const srcdoc = async (blob: Blob, options = {}) => {
    const r = await docxRenderer(blob, mk(), { signal: new AbortController().signal, options });
    const d = host.querySelector('iframe')!.srcdoc;
    r.dispose();
    return d;
  };
  it('keeps an embedded font as a data: URL in @font-face', async () => {
    const d = await srcdoc(build([['My Font', OBF, ttf]]));
    expect(d).toMatch(/@font-face\s*\{\s*font-family: 'My Font';\s*src: url\(data:[a-z./-]+;base64,AAEAAAAMAIAAAwAg/);
  });
  it('docxEmbeddedFonts: false drops fonts and font-src', async () => {
    const d = await srcdoc(build([['My Font', OBF, ttf]]), { docxEmbeddedFonts: false });
    expect(d).not.toMatch(/@font-face|data:application|font-src/);
    expect(d).toContain("content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'\"");
  });
  it('hostile fonts', async () => {
    const html = strToU8('<html><script>alert(1)</script>');
    const d = await srcdoc(
      build([
        ['Html', 'text/html', html],
        ['Fake', 'font/ttf', html],
        ['X}p{background:url(data:font/ttf;base64,AAEAAAAMAIAAAwAg)}@font-face{src:url(http://evil.example/f)', OBF, ttf],
      ]),
    );
    expect(d).not.toMatch(/data:text|PGh0bWw|evil\.example|<script/i);
    expect(d).not.toMatch(/background[^;}]*data:/);
    expect(d).toContain('Hello');
  });
});
