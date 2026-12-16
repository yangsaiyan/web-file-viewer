// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { cleanCss, sanitizeDocxHtml as s } from '../src/sanitize';

describe('removed', () => {
  const bad: [string, string, RegExp][] = [
    ['script', '<p>a</p><script>alert(1)</script>', /script|alert/i],
    ['onerror', '<img src=x onerror="alert(1)">', /onerror|alert/i],
    ['js href', '<a href="javascript:alert(1)">t</a>', /javascript/i],
    ['entity js href', '<a href="jav&#x61;script:alert(1)">t</a>', /javascript|jav/i],
    ['remote img', '<img src="http://evil/x.png">', /evil/],
    ['protocol-relative img', '<img src="//evil/x.png">', /evil/],
    ['@import', '<style>@import url(http://evil)</style><p>x</p>', /evil|@import/i],
    ['@import string', '<style>@import "http://evil";p{color:red}</style>', /evil|@import/i],
    ['style url', '<style>p{background:url(http://evil/x)}</style>', /evil/],
    ['style attr url', '<p style="background:url(//evil/x)">a</p>', /evil/],
    ['svg script', '<svg><script>alert(1)</script></svg>', /script|alert/i],
    ['svg onload', '<svg onload="alert(1)"><circle/></svg>', /onload|alert/i],
    ['svg image href', '<svg><image href="http://evil/x"/><image xlink:href="http://evil/y"/></svg>', /evil/],
    ['iframe', '<iframe src="http://evil"></iframe>', /iframe|evil/i],
    ['object', '<object data="http://evil"></object>', /object|evil/i],
    ['embed', '<embed src="http://evil">', /embed|evil/i],
    ['form', '<form action="http://evil"><input name=a></form>', /evil|<form/i],
    ['meta refresh', '<meta http-equiv="refresh" content="0;url=http://evil">', /evil|refresh/i],
    ['link', '<link rel="stylesheet" href="http://evil/a.css">', /evil|<link/i],
    ['base', '<base href="http://evil/">', /evil|<base/i],
    ['css escape', '<style>p{background:u\\72l(http://evil)}</style>', /evil/],
    ['css escape attr', '<p style="background:\\75rl(http://evil)">a</p>', /evil/],
    ['css double escape url', '<style>p{background:u\\5c \\5c 72l(http://evil.example/x)}</style>', /evil/],
    ['css double escape @import', '<style>@\\5c \\5c 69mport "http://evil.example/";p{color:red}</style>', /evil/],
    ['css double escape attr', '<p style="background:u\\5c \\5c 72l(http://evil.example/x)">a</p>', /evil/],
    ['css comment', '<style>p{background:url(/**/http://evil)}</style>', /evil/],
    ['css case', '<style>p{background:URL( "http://evil" )}</style>', /evil/],
    ['image-set', '<style>p{background:image-set("http://evil/x" 1x)}</style>', /evil|image-set/i],
    ['expression', '<p style="width:expression(alert(1))">a</p>', /expression/i],
    ['behavior', '<style>p{behavior:url(x.htc)}</style>', /behavior|x\.htc/i],
    ['moz-binding', '<style>p{-moz-binding:url(http://evil#x)}</style>', /binding|evil/i],
    ['srcset', '<img srcset="http://evil/x 2x">', /evil/],
    ['poster/background attr', '<table background="http://evil/x"><tr><td>a</td></tr></table>', /evil/],
  ];
  for (const [name, html, re] of bad) it(name, () => expect(s(html)).not.toMatch(re));
});

describe('kept', () => {
  it('inline style', () => expect(s('<p style="color:red">hi</p>')).toContain('color:red'));
  it('table', () => expect(s('<table><tbody><tr><td>a</td></tr></tbody></table>')).toContain('<table>'));
  it('data img', () => expect(s('<img src="data:image/png;base64,AAAA">')).toContain('data:image/png;base64,AAAA'));
  it('style element, even leading', () => expect(s('<style>p{color:blue}</style><p>x</p>')).toMatch(/<style>p\s*\{\s*color:\s*blue/));
  it('data url in css', () => {
    const out = s('<style>p{background:url(data:image/png;base64,AAAA);color:red}</style>');
    expect(out).toContain('data:image/png;base64,AAAA');
    expect(out).toContain('color');
  });
  it('legit css without backslashes survives next to a dropped escaped statement', () => {
    const out = s('<style>p{color:blue;background:u\\5c \\5c 72l(http://evil.example/x);margin:0 auto}h1{font-weight:bold}</style>');
    expect(out).not.toMatch(/evil/);
    expect(out).toContain('color:blue');
    expect(out).toContain('margin:0 auto');
    expect(out).toContain('font-weight:bold');
  });
  it('drops only the bad declaration', () => expect(s('<style>p{background:url(http://evil);color:blue}</style>')).toContain('blue'));
  it('anchor keeps text, strips href, keeps #', () => {
    expect(s('<a href="http://x.com">txt</a>')).toContain('<a>txt</a>');
    expect(s('<a href="#top">t</a>')).toContain('href="#top"');
  });
});

describe('style breakout via CSS escapes', () => {
  const payloads = [
    '<style>p{content:"\\3c/style\\3e\\3cimg src=x onerror=alert(1)\\3e\\3ca href=https://evil.example\\3e click\\3c/a\\3e"}</style>',
    '<style>p{color:red}\\3c/style\\3e\\3clink rel=dns-prefetch href=//leak.evil.example\\3e</style>',
  ];
  for (const [i, h] of payloads.entries())
    it(`payload ${i}`, () => {
      const out = s(h);
      expect(out).not.toMatch(/<img|<a |<link/i);
      expect(out.match(/<\/style>/gi)?.length).toBe(1);
    });
});
it('only data:image/ survives', () => {
  expect(s('<img src="data:text/html;base64,AAAA">')).not.toContain('data:');
  expect(s('<img src="data:image/png;base64,AAAA">')).toContain('data:image/png');
  expect(s('<style>p{background:url(data:text/html;base64,AAAA)}</style>')).not.toContain('data:');
});

describe('embedded fonts', () => {
  const TTF = 'AAEAAAAMAIAAAwC4'; // base64 of a TrueType header (00 01 00 00 ...)
  const OBF = 'application/vnd.openxmlformats-officedocument.obfuscatedfont';
  const face = (src: string, family = "'My Font'") => `<style>@font-face {\r\n  font-family: ${family};\r\n  src: ${src};\r\n}\r\n</style><p>x</p>`;
  it('keeps a data: font in @font-face (docx-preview output shape)', () => {
    for (const mime of [OBF, 'application/octet-stream', 'font/ttf', 'application/x-font-ttf']) {
      const out = s(face(`url(data:${mime};base64,${TTF})`));
      expect(out).toContain(`src: url(data:${mime};base64,${TTF})`);
      expect(out).toContain("font-family: 'My Font'");
    }
    expect(s(face(`url(data:font/woff2;base64,d09GMgABAAA)`))).toContain('d09GMgABAAA'); // wOF2
    expect(s(face(`url(data:font/otf;base64,T1RUTwAKAIAA)`))).toContain('T1RUTwAKAIAA'); // OTTO
  });
  it('can be turned off', () => expect(s(face(`url(data:${OBF};base64,${TTF})`), { fonts: false })).not.toContain('data:'));
  const bad: [string, string][] = [
    ['http url in @font-face', face('url(http://evil.example/f.ttf)')],
    ['protocol-relative in @font-face', face('url(//evil.example/f.ttf)')],
    ['data:text/html in @font-face', face(`url(data:text/html;base64,${TTF})`)],
    ['font mime, non-font bytes', face('url(data:font/ttf;base64,PGh0bWw+PHNjcmlwdD4)')],
    ['octet-stream, non-font bytes', face('url(data:application/octet-stream;base64,PGh0bWw+PHNjcmlwdD4)')],
    ['font data then remote url', face(`url(data:font/ttf;base64,${TTF}), url(http://evil.example/f)`)],
    ['not base64', face(`url(data:font/ttf,${TTF})`)],
    ['escaped data url', face(`url(data:font/ttf;base64,AAEAAA\\5c 41)`)],
    ['font url outside @font-face', `<style>p{background:url(data:font/ttf;base64,${TTF})}</style>`],
    ['font url in style attr', `<p style="background:url(data:font/ttf;base64,${TTF})">a</p>`],
    ['font url in rule nested in @font-face', `<style>@font-face{p{background:url(data:font/ttf;base64,${TTF})}}</style>`],
    ['font url in @font-face prelude', `<style>@font-face url(data:font/ttf;base64,${TTF}){src:url(data:font/ttf;base64,${TTF})}</style>`],
    ['}-injection via family name', face(`url(data:${OBF};base64,${TTF})`, `X}p{background:url(data:font/ttf;base64,${TTF})}@font-face{src:url(http://evil.example/f)`)],
    ['}-injection, escaped', face(`url(data:${OBF};base64,${TTF})`, `X\\7d p{background:url(data:font/ttf;base64,${TTF})`)],
    ['data:text/html outside after injection', face(`url(data:${OBF};base64,${TTF})`, `X}p{background:url(data:text/html;base64,${TTF})}`)],
  ];
  for (const [name, html] of bad)
    it(name, () => {
      const out = s(html);
      expect(out).not.toMatch(/evil|data:text|PGh0bWw|\\/);
      expect(out).not.toMatch(/(background|p\s*\{)[^}]*data:/);
    });
  it('breakout payloads still neutralised with fonts allowed', () => {
    const out = s(`<style>@font-face{font-family:"\\3c/style\\3e\\3cimg src=x onerror=alert(1)\\3e";src:url(data:font/ttf;base64,${TTF})}</style>`);
    expect(out).not.toMatch(/<img|onerror=alert\(1\)>/);
    expect(out.match(/<\/style>/gi)?.length).toBe(1);
  });
});

describe('css filter edge cases', () => {
  it('unterminated url( flood is linear (2 MB under 2 s)', () => {
    const flood = 'url(data:image/png,' + 'url('.repeat(500_000); // first match passes, no `)` anywhere
    for (const css of [flood, `p{x:${flood}`, `@font-face{font-family:"${flood}"}`]) {
      const t = Date.now();
      expect(cleanCss(css, true)).not.toContain('url(');
      expect(Date.now() - t).toBeLessThan(2000);
    }
  });
  it('unterminated url( is still dropped', () => {
    expect(cleanCss('p{background:url(data:image/png;base64,AA}', true)).not.toContain('url(');
    expect(cleanCss('p{color:red;background:url(http://evil', true)).toBe('p{color:red;');
  });
  it('a CSS string ends at a newline, so a font url cannot hide in one', () => {
    for (const nl of ['\n', '\r', '\f'])
      for (const q of ['"', "'"])
        expect(cleanCss(`@font-face{src:${q}${nl}}div{x:url(data:font/ttf;base64,AAEAAAAA)}`, true)).not.toContain('data:');
  });
  it('escaped quotes inside strings still tokenize', () => {
    expect(cleanCss(`p{content:"a\\"b;c";color:red}`)).toContain('color:red');
    expect(cleanCss(`p{content:"a\\"};background:url(http://evil)}`)).not.toContain('evil');
  });
});
