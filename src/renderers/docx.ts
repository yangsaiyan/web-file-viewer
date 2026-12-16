import { renderAsync } from 'docx-preview';
import { ParseError } from '../errors';
import type { Renderer } from '../types';
import { sanitizeDocxHtml } from '../sanitize';

const CSP = `default-src 'none'; img-src data:; style-src 'unsafe-inline'`;
const FONT_CSP = `; font-src data:`;

const docx: Renderer = async (src, container, ctx) => {
  if (typeof src === 'string') throw new ParseError('docx renderer expects a Blob');
  const fonts = ctx.options.docxEmbeddedFonts !== false;
  const aborted = () => ctx.signal.aborted && new ParseError('aborted');
  let html: string;
  try {
    const buf = await src.arrayBuffer();
    if (aborted()) throw aborted();
    // detached: never attached to the host document, so nothing in it can load or run
    const tmp = document.createElement('div');
    // docx-preview defaults already give pages (breakPages), page size/margins, headers, footers and
    // foot/endnotes. Not used: `experimental` tab stops (measures the live DOM after a timeout, so it
    // cannot work on this detached copy), renderComments (needs the live Highlight API),
    // renderChanges (Word's default view shows the result of tracked changes, not the markup).
    await renderAsync(buf, tmp, tmp, { useBase64URL: true, inWrapper: true, renderAltChunks: false, ignoreFonts: !fonts });
    if (aborted()) throw aborted();
    html = sanitizeDocxHtml(tmp.innerHTML, { fonts });
  } catch (e) {
    throw e instanceof ParseError ? e : new ParseError('failed to parse docx', { cause: e });
  }
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', ''); // no allow-* flags, ever
  frame.title = 'Document preview';
  frame.className = 'wfv-docx';
  frame.srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}${fonts ? FONT_CSP : ''}"></head><body>${html}</body></html>`;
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
