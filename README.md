# web-file-viewer

Display a `File`, `Blob` or URL in a container element without caring about the format. Framework-agnostic, ESM-only, view-only. Renderers load lazily; the initial import is just type detection and dispatch.

## Install

```sh
npm install web-file-viewer
```

`engines.node` is `>=22.13.0`, the minimum of the `pdfjs-dist` dependency (the library itself runs in the browser; Node is only used by your install and bundler). Developing this repo (tests with jsdom/vitest, build with Vite) needs Node `^22.22.2 || ^24.15.0 || >=26`.

Evergreen browsers only (module workers, AVIF). Your bundler must resolve `new URL('./x', import.meta.url)` worker assets (Vite, webpack 5, Rollup with a URL plugin).

## Quick start

```ts
import { createViewer } from 'web-file-viewer';

const viewer = createViewer(document.getElementById('viewer')!, {
  onLoad: (info) => console.log(info.type, info.size, info.pages, info.sheets),
  onError: (err) => console.error(err.name, err.message),
});

await viewer.open(fileInput.files[0]);           // File | Blob
await viewer.open('https://example.com/a.pdf');  // URL
viewer.destroy();                                // revoke URLs, terminate workers, clear the container
```

Try it locally with `npm run dev` (file input, drag and drop, URL box).

## API

`createViewer(container, options?)` returns `{ open, destroy }`. One viewer per container; the viewer owns the container's children and replaces them on each `open`.

### `ViewerOptions`

| Option | Meaning |
|---|---|
| `maxFileSize` | Bytes, default 50 MB. Applies to **csv, xlsx and docx only**; images, video and PDF are exempt. |
| `pdfWorkerSrc` | URL of the PDF.js worker. Defaults to the worker emitted with the library. See [Self-hosting the PDF.js worker](#self-hosting-the-pdfjs-worker). |
| `pdfCMapUrl` | Folder URL (with trailing slash) of PDF.js character maps. Defaults to the copy shipped in the package; see [PDF.js resources](#pdfjs-resources). |
| `pdfStandardFontDataUrl` | Folder URL (with trailing slash) of PDF.js standard fonts. Defaults to the shipped copy. |
| `pdfWasmUrl` | Folder URL (with trailing slash) of PDF.js wasm image decoders. Defaults to the shipped copy. |
| `docxEmbeddedFonts` | Default `true`: show fonts embedded in a docx. `false` drops them (and `font-src` from the iframe CSP). See [Security model](#security-model). |
| `onError(err)` | Called once per failed `open`. |
| `onLoad(info)` | `{ type, size, pages?, sheets? }`. `size` is 0 for image, video and PDF URLs (they are not downloaded up front). |

An exception thrown by `onLoad` or `onError` does not change the outcome of `open`; it is rethrown separately (in a microtask) so it still shows up in the console.

### `open(source, options?)`

`source` is `File | Blob | string`. Returns a promise that resolves when rendered and rejects with a typed error (and also calls `onError` once). A second `open` aborts the first; an aborted or destroyed open is not reported as an error and renders nothing. Aborting while a PDF is loading destroys the PDF.js loading task (cancelling a URL download); aborting while a docx is being converted lets that background work finish, but its output is discarded.

On failure the container shows an inline error state, a `<div role="alert">` holding the error message (set as text), until the next `open` or `destroy`.

`OpenOptions`: `maxFileSize` (overrides the viewer option for this call), `headers` and `credentials` (used when the URL is fetched; requests are anonymous by default). For PDF URLs they are passed to PDF.js: `headers` as `httpHeaders`, and `credentials: 'include'` as `withCredentials` (any other value means same-origin cookies only, PDF.js's default; `'omit'` cannot be expressed).

### Errors

All extend `ViewerError`: `UnsupportedTypeError` (unknown or unsupported format), `FileTooLargeError` (over `maxFileSize`), `ParseError` (corrupt or unreadable file, image/video that fails to load, password-protected xlsx/docx, failed fetch, worker failure). `err.name` is the class name (`'ParseError'` etc.), also in minified builds.

The `Renderer` and `RenderContext` types are exported for typing only; renderers are not a public plug-in point.

## Supported formats

png, jpeg, webp, avif, mp4, webm, pdf, csv, xlsx, docx.

Not supported: legacy `.doc` / `.xls`, svg (deliberately, see Security), pptx and everything else. These raise `UnsupportedTypeError`. Password-protected xlsx/docx (and legacy files misnamed `.xlsx`/`.docx`) raise `ParseError('file is password protected or in a legacy format')`.

## Behaviour notes

- **Type detection:** magic bytes decide every format except csv; a spoofed extension does not change the detected type. csv has no signature: a file is csv when its first MiB is text (no NUL bytes, or a UTF-16 BOM) **and** it has no name, a `.csv` name, or a name without extension whose MIME type is `text/csv`, `application/csv` or `application/vnd.ms-excel`. For a fetched URL the name is the URL path and the MIME type is the response `Content-Type`. Text with any other extension (`.txt`, …) is unsupported.
- **URLs:** image and video URLs (recognised by extension) are used directly as `src`, so range requests and streaming work and CORS is not needed. PDF URLs go straight to PDF.js (see PDF below). Everything else is fetched with `fetch`, so **CORS applies**. The size limit is checked via `Content-Length` and enforced while streaming. An extensionless URL is fetched and its first bytes sniffed: if it is a PDF the fetch is cancelled and the URL handed to PDF.js (so the URL is requested twice: single-use or one-time-token URLs then fail with a `ParseError`; use a `.pdf` URL or pass a `Blob`); a video continues past the limit. A CORS or network failure surfaces as a `ParseError` carrying the browser's generic network message (e.g. `Failed to fetch`); an HTTP error status as `ParseError('Fetch failed: <status>')`.
- **PDF:** PDF.js with a worker, canvas per visible page, page navigation and zoom. PDFs are exempt from `maxFileSize`. A PDF URL (`.pdf` extension, or sniffed as above) is loaded by PDF.js itself with HTTP range requests: only the parts needed for the visible pages are downloaded, on demand (`disableAutoFetch`, `disableStream`). CORS applies; for range loading the server must also send `Access-Control-Expose-Headers: Accept-Ranges, Content-Range, Content-Length` and allow the `Range` request header (`Access-Control-Allow-Headers: Range`, plus any `headers` you pass). If the server does not support ranges (no `Accept-Ranges: bytes`), the file is small (under 128 KB) or the headers are not exposed, PDF.js falls back to downloading the whole file into memory. A URL with a `.pdf` extension is never treated as another type: if it is not a PDF, `open` fails with `ParseError('failed to open pdf')`, as does an HTTP error, network or CORS failure (the PDF.js error is in `err.cause`). A local `File`/`Blob` is read whole via `arrayBuffer`.
- **CSV:** BOM detection (UTF-8/UTF-16), otherwise UTF-8 falling back to Windows-1252 on invalid bytes. Delimiter auto-detected among `,` `;` tab `|`. Parsed in a worker, shown in a virtualized table.
- **xlsx:** parsed in a worker with exceljs; all visible sheets as tabs, hidden sheets omitted, merged cells shown merged (rowspan/colspan), formulas never evaluated (stored result shown). Each cell's number format is applied with [numfmt](https://github.com/borgar/numfmt) (numbers, dates, times, durations, percent, scientific, fractions, currency/accounting, text sections; colours ignored), honouring the workbook's 1904 date system. Locale-dependent built-ins use their en-US form (id 14 shows `3/15/2023`); a format code given in a locale (`[$€-407]`) uses that locale's separators. Date cells with `General`/no format display as ISO (`2023-03-15`, with time if present). An invalid or unsupported format code, or one longer than 255 characters, shows the raw value. Caps per sheet: 200,000 rows, 1,000 columns, 5,000,000 cells in total; beyond that the file is rejected with `ParseError('sheet too large')`. Merges: at most the first 10,000 per sheet are considered; invalid ones and ones overlapping an earlier merge are ignored, and each is clipped to the sheet's data (rows × widest row), so a declared `A1:XFD1048576` costs nothing. In the virtualized table a merge is clipped to the rendered window and its text stays visible while scrolling through it.
- **docx:** converted with docx-preview, sanitized, shown in a script-less sandboxed iframe. Shown: pages with the document's page size and margins, explicit page and section breaks, multi-column sections, headers and footers, footnotes and endnotes, numbered and bulleted lists, tables with borders and shading, inline images, text colours, highlights and basic run styles, and embedded fonts (unless `docxEmbeddedFonts: false`). Not like Word: pagination only at explicit breaks (no reflow into pages by text length; Word's own last-rendered page breaks are ignored as they are often stale), tab stops shown as a fixed-width space, no comments, tracked changes shown as their result, fields such as page numbers or a TOC not recomputed, floating shapes and text boxes approximate, fonts not embedded or installed fall back to browser defaults. Hyperlinks are not clickable and external images are dropped.

## Security model

- Cell and text content is inserted with `textContent`, never `innerHTML`.
- docx HTML is sanitized with DOMPurify, CSS is filtered (no `@import`, no `url()` except `data:image/` and embedded fonts, below), images are inlined as `data:image/` URIs, and the result is set as `srcdoc` of an `<iframe sandbox="">` (no `allow-scripts`, no `allow-same-origin`) whose own CSP is `default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:` (no `font-src` with `docxEmbeddedFonts: false`).
- Embedded docx fonts: a `url(data:…;base64,…)` is kept only in a declaration directly inside `@font-face`, only with a font-ish MIME type (Word's `application/vnd.openxmlformats-officedocument.obfuscatedFont`, `application/octet-stream`, `font/*`, `application/(x-)font-*`) and only if the decoded bytes start with a TrueType/OpenType/TTC/WOFF/WOFF2 signature. Any other `url()` in `@font-face` drops the declaration; a non-image `data:` URL anywhere else is removed as before. The font itself is parsed by the browser's font engine (in Chromium and Firefox it is first checked by the OpenType Sanitizer); a malicious font file is therefore an attack on that engine. Pass `docxEmbeddedFonts: false` if you do not want document-supplied fonts to reach it.
- Magic-byte detection; no SVG support (no script-bearing image format).
- Object URLs are revoked on `destroy()` and re-open.

Zoomed images and PDF pages can be panned by dragging with the mouse (touch scrolls natively). PDF text stays selectable: drag from a blank part of the page to pan.

## Styling

The viewer ships no stylesheet. Style it with these class names, which are stable:

| Class | Element |
|---|---|
| `wfv-image`, `wfv-pdf`, `wfv-xlsx`, `wfv-video`, `wfv-docx` | outer element per file type (`wfv-video` is the `<video>`, `wfv-docx` the `<iframe>`) |
| `wfv-toolbar`, `wfv-button` | image and PDF toolbar and its buttons |
| `wfv-page-input`, `wfv-page-total` | PDF page number box and total |
| `wfv-scroller`, `wfv-page` | PDF scroll area and each page |
| `wfv-tabs`, `wfv-tab` | sheet tabs (the current one has `aria-selected="true"`) |
| `wfv-table-scroller`, `wfv-table`, `wfv-row`, `wfv-cell` | CSV and Excel table |
| `wfv-loading`, `wfv-empty`, `wfv-error` | messages |

Layout and some looks (cell borders and padding, page background, frame height) are inline styles, so overriding those needs `!important`:

```css
.wfv-button { padding: 4px 10px; border-radius: 6px; }
.wfv-cell { border-color: #444 !important; }
.wfv-docx { height: 100% !important; }
```

Word document contents are inside a sandboxed iframe and cannot be styled from your page.

## Recommended host CSP

```
worker-src 'self' blob:; frame-src about:srcdoc; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self' https://your-file-host.example
```

- `frame-src about:srcdoc` is for the docx iframe.
- **Word previews also need your page to allow `style-src 'unsafe-inline'`, `img-src data:` and `font-src data:`** (the last only with `docxEmbeddedFonts`). A `srcdoc` iframe inherits the embedding page's CSP on top of its own, so without these the document shows unstyled, or without its images or embedded fonts. No error is reported. If your page cannot allow inline styles, do not use this viewer for docx.
- `connect-src` is only needed for fetched URLs (pdf, csv, xlsx, docx) and the PDF.js resource folders (`'self'` when served with your app); replace the host with yours.

Add the origins of image/video URLs you open to `img-src` / `media-src`. If your bundler serves the workers from another origin, allow it in `worker-src`.

## Self-hosting the PDF.js worker

The default worker is emitted as a real file under `dist/assets/` (not a `data:` URL). To serve it yourself, copy `pdf.worker.min.mjs` from `pdfjs-dist` (same version as the one installed) and pass its URL:

```ts
createViewer(el, { pdfWorkerSrc: '/static/pdf.worker.min.mjs' });
```

`GlobalWorkerOptions` of PDF.js is global, so all viewers on a page share one worker URL.

## PDF.js resources

PDF.js loads character maps (CJK text with built-in CMaps), standard fonts (non-embedded base-14 fonts) and wasm image decoders (JPEG 2000 / JBIG2, common in scanned PDFs) on demand. The package ships them as `dist/cmaps/`, `dist/standard_fonts/` and `dist/wasm/` (from the same `pdfjs-dist` version, license files included; the QuickJS scripting engine is left out since PDF scripting is off) and uses them by default. No CDN is contacted.

The default location is resolved from the PDF.js worker's URL: `<worker folder>/../cmaps/` etc. With the package's own layout (`dist/assets/` worker) that is `dist/cmaps/`. Bundlers copy the worker but not whole folders, so:

- **Vite dev:** works without configuration (the worker is served from `node_modules/web-file-viewer/dist/assets/`).
- **Vite build** (worker emitted to `<base>/assets/`): copy the three folders to your `public/` folder so they are served at `<base>/cmaps/` etc., e.g. `cp -R node_modules/web-file-viewer/dist/{cmaps,standard_fonts,wasm} public/` (or a copy step in your build). No options needed.
- **Other bundlers / other layouts:** copy the folders anywhere you serve static files and pass their URLs, each ending in `/`:

```ts
createViewer(el, {
  pdfCMapUrl: '/pdfjs/cmaps/',                     // node_modules/web-file-viewer/dist/cmaps/
  pdfStandardFontDataUrl: '/pdfjs/standard_fonts/', // node_modules/web-file-viewer/dist/standard_fonts/
  pdfWasmUrl: '/pdfjs/wasm/',                      // node_modules/web-file-viewer/dist/wasm/
});
```

If the folders are missing, PDFs still open: only the affected text (e.g. CJK using built-in CMaps) or images are missing. Options always win over the defaults.

The folders are fetched by PDF.js, so their origin must be allowed by `connect-src` (`'self'` in the CSP example above); compiling the wasm decoders may also need `'wasm-unsafe-eval'` in `script-src` on hosts with a strict CSP.

## Using with Vite

Works in both `vite dev` and `vite build` (checked with Vite 8 against the packed tarball): the csv, xlsx and PDF.js workers resolve from the package's `dist/assets/`. For `vite build`, copy the PDF.js resource folders to `public/` as described [above](#pdfjs-resources).

## Using the built files

The csv, xlsx and pdf workers are emitted under `dist/assets/` and referenced with `new URL(..., import.meta.url)` from the renderer chunks. A bundler resolves this automatically. If you serve `dist/` statically, keep `assets/`, `cmaps/`, `standard_fonts/` and `wasm/` next to the chunk files.

## Known limits (v1)

- View-only: no editing, search, printing or saving.
- Parsing is whole-file in a worker, not streamed. Memory is bounded by `maxFileSize` plus the xlsx slot cap, but there is no zip-bomb (decompressed size) guard when loading xlsx.
- Video and PDF are exempt from `maxFileSize`; a local PDF `File`/`Blob`, or a PDF URL from a server without range support, is read fully into memory, uncapped.
- docx fidelity differs from Word (above). xlsx shows values only: no cell styles, fonts, colours, column widths or conditional formatting.
- Tables are virtualized vertically only; very wide sheets or huge single cells are not virtualized or truncated.

## License

[MIT](LICENSE)
