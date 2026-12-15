// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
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
  expect(f.srcdoc).toContain(
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">`,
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
