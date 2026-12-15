import { renderAsync } from 'docx-preview';
import { ParseError } from '../errors';
import type { Renderer } from '../types';
import { sanitizeDocxHtml } from '../sanitize';

const CSP = `default-src 'none'; img-src data:; style-src 'unsafe-inline'`;

const docx: Renderer = async (src, container, ctx) => {
  if (typeof src === 'string') throw new ParseError('docx renderer expects a Blob');
  const aborted = () => ctx.signal.aborted && new ParseError('aborted');
  let html: string;
  try {
    const buf = await src.arrayBuffer();
    if (aborted()) throw aborted();
    // detached: never attached to the host document, so nothing in it can load or run
    const tmp = document.createElement('div');
    await renderAsync(buf, tmp, tmp, { useBase64URL: true, inWrapper: true, renderAltChunks: false });
    if (aborted()) throw aborted();
    html = sanitizeDocxHtml(tmp.innerHTML);
  } catch (e) {
    throw e instanceof ParseError ? e : new ParseError('failed to parse docx', { cause: e });
  }
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', ''); // no allow-* flags, ever
  frame.title = 'Document preview';
  frame.srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"></head><body>${html}</body></html>`;
  frame.style.width = '100%';
  frame.style.height = '80vh';
  frame.style.border = '0';
  container.append(frame);
  let done = false;
  return {
    dispose() {
      if (done) return;
      done = true;
      frame.remove();
    },
  };
};
export default docx;
