// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { sanitizeDocxHtml as s } from '../src/sanitize';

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
