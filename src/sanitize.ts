import createDOMPurify from 'dompurify';
import { ParseError } from './errors';

// Decode CSS escapes and strip comments so obfuscated forms (u\72l(, url(/**/x)) become visible.
const normalizeCss = (css: string) =>
  css
    .replace(/\0/g, '')
    .replace(/\\([0-9a-f]{1,6})\s?/gi, (_, h: string) => {
      const c = parseInt(h, 16);
      return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : '';
    })
    .replace(/\\(.)/gs, '$1')
    .replace(/\/\*.*?(\*\/|$)/gs, '');

// A `\` left after one decoding pass means a double escape (u\5c 72l( -> u\72l( = url( to a browser): drop it.
const BAD = /<|\\|@import|expression\(|behavior|binding|image-set\(|image\(|cross-fade\(|element\(|src\(|javascript:|vbscript:/;

// Embedded docx fonts: docx-preview emits `url(data:<[Content_Types].xml type>;base64,…)`, Word's type
// being the obfuscatedFont one (octet-stream when the part has no type). The type is file-controlled,
// so the decoded bytes must also start with a font signature (TrueType, OpenType, TTC, WOFF, WOFF2).
const FONT_MIME = /^(application\/(vnd\.openxmlformats-officedocument\.obfuscatedfont|octet-stream|(x-)?font-[a-z0-9.+-]+)|font\/[a-z0-9.+-]+)$/i;
const isFontData = (u: string) => {
  const m = /^(["']?)data:([^;,]+);base64,([a-z0-9+/]+=*)\1$/i.exec(u);
  if (!m || !FONT_MIME.test(m[2]!)) return false;
  try {
    return /^(\0\x01\0\0|OTTO|true|typ1|ttcf|wOFF|wOF2)/.test(atob(m[3]!.slice(0, 8)));
  } catch {
    return false;
  }
};

const badChunk = (chunk: string, inFontFace: boolean) => {
  const raw = chunk.replace(/\s+/g, '');
  const c = raw.toLowerCase();
  if (BAD.test(c)) return true;
  for (const m of raw.matchAll(/url\(([^)]*)\)?/gi)) {
    if (!m[0].endsWith(')')) return true; // unterminated url(
    if (!/^["']?data:image\//i.test(m[1]!) && !(inFontFace && !c.endsWith('{') && isFontData(m[1]!))) return true;
  }
  return false;
};

// Tokenize into statements; quotes (ending at a newline, as in CSS) and (...) are atomic so `;` inside url(data:...;base64,..) is safe.
// A statement that is not clearly safe is dropped whole. `fonts` allows font data: URLs, but only in
// declarations directly inside an `@font-face` block.
export function cleanCss(css: string, fonts = false): string {
  const blocks: boolean[] = []; // per open block: is it @font-face?
  const out = (normalizeCss(css).match(/(?:"[^"\n\r\f]*"?|'[^'\n\r\f]*'?|\([^)]*\)?|[^{};"'(])*[{};]?/g) ?? [])
    .map((chunk) => {
      const bad = badChunk(chunk, fonts && blocks.at(-1) === true);
      if (chunk.endsWith('{')) blocks.push(!bad && /^@font-face\{$/i.test(chunk.replace(/\s+/g, '')));
      else if (chunk.endsWith('}')) blocks.pop();
      if (!bad) return chunk;
      return chunk.endsWith('{') ? '.x-removed{' : chunk.endsWith('}') ? '}' : '';
    })
    .join('');
  // defence in depth: never emit a literal `<` (so no `</style` breakout is possible)
  return out.replace(/</g, '\\3c ');
}

const ctl = (v: string) => v.replace(/[\u0000- \u007f-\u009f]/g, '').toLowerCase();
const URL_ATTRS = new Set([
  'src', 'srcset', 'poster', 'background', 'action', 'formaction', 'data', 'ping', 'longdesc',
  'cite', 'manifest', 'usemap', 'codebase', 'profile', 'icon', 'lowsrc', 'dynsrc', 'xlink:href',
]);

type Purifier = ReturnType<typeof createDOMPurify>;
let purify: Purifier | undefined;
let allowFonts = false;
const get = (): Purifier => {
  if (purify) return purify;
  const p = createDOMPurify(window);
  p.addHook('afterSanitizeAttributes', (node) => {
    if (node.nodeName.toLowerCase() === 'style') node.textContent = cleanCss(node.textContent ?? '', allowFonts);
    for (const { name, value } of Array.from(node.attributes)) {
      const n = name.toLowerCase();
      if (n === 'style') node.setAttribute(name, cleanCss(value));
      else if (n === 'href') {
        if (!ctl(value).startsWith('#')) node.removeAttribute(name);
      } else if (URL_ATTRS.has(n) && !ctl(value).startsWith('data:image/')) node.removeAttribute(name);
      else if (n === 'target' || n === 'rel') node.removeAttribute(name);
    }
  });
  // Fail closed: some DOM shims (e.g. happy-dom) break DOMPurify and silently pass input through.
  const probe = p.sanitize('<div><p onclick="1">a</p><script>1</script></div>');
  if (probe !== '<div><p>a</p></div>') throw new ParseError('DOMPurify does not work in this environment; refusing to render');
  return (purify = p);
};

/** `fonts`: keep embedded fonts (`@font-face` with a font `data:` URL); see cleanCss. */
export function sanitizeDocxHtml(html: string, { fonts = true } = {}): string {
  const p = get();
  allowFonts = fonts;
  try {
    // Wrapped in a div instead of FORCE_BODY so a leading <style> is not hoisted into <head> and lost.
    return p.sanitize(`<div>${html}</div>`, {
      ADD_TAGS: ['style'],
      FORBID_TAGS: ['form', 'input', 'button', 'select', 'textarea', 'option', 'base', 'link', 'meta', 'iframe', 'frame', 'object', 'embed', 'noscript', 'template'],
      FORBID_ATTR: ['action', 'formaction', 'srcdoc'],
      ALLOW_DATA_ATTR: false,
    }) as string;
  } finally {
    allowFonts = false;
  }
}
