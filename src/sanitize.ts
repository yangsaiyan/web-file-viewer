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

const badChunk = (chunk: string) => {
  const c = chunk.toLowerCase().replace(/\s+/g, '');
  if (BAD.test(c)) return true;
  for (const m of c.matchAll(/url\(([^)]*)\)?/g)) if (!/^["']?data:image\//.test(m[1]!)) return true;
  return c.includes('url(') && !/url\([^)]*\)/.test(c); // unterminated url(
};

// Tokenize into statements; quotes and (...) are atomic so `;` inside url(data:...;base64,..) is safe.
// A statement that is not clearly safe is dropped whole.
export function cleanCss(css: string): string {
  const out = (normalizeCss(css).match(/(?:"[^"]*"?|'[^']*'?|\([^)]*\)?|[^{};"'(])*[{};]?/g) ?? [])
    .map((chunk) => {
      if (!badChunk(chunk)) return chunk;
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
const get = (): Purifier => {
  if (purify) return purify;
  const p = createDOMPurify(window);
  p.addHook('afterSanitizeAttributes', (node) => {
    if (node.nodeName.toLowerCase() === 'style') node.textContent = cleanCss(node.textContent ?? '');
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

export function sanitizeDocxHtml(html: string): string {
  // Wrapped in a div instead of FORCE_BODY so a leading <style> is not hoisted into <head> and lost.
  return get().sanitize(`<div>${html}</div>`, {
    ADD_TAGS: ['style'],
    FORBID_TAGS: ['form', 'input', 'button', 'select', 'textarea', 'option', 'base', 'link', 'meta', 'iframe', 'frame', 'object', 'embed', 'noscript', 'template'],
    FORBID_ATTR: ['action', 'formaction', 'srcdoc'],
    ALLOW_DATA_ATTR: false,
  }) as string;
}
