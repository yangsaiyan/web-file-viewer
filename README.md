# web-file-viewer

Display a `File`, `Blob` or URL in a container element without caring about the format. Framework-agnostic, ESM-only, view-only. Renderers load lazily; the initial import is just type detection and dispatch.

## Install

```sh
npm install web-file-viewer
```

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
| `pdfCMapUrl` | Folder URL (with trailing slash) of PDF.js character maps, e.g. a copy of `node_modules/pdfjs-dist/cmaps/`. Optional; see [PDF.js resources](#pdfjs-resources). |
| `pdfStandardFontDataUrl` | Folder URL (with trailing slash) of a copy of `node_modules/pdfjs-dist/standard_fonts/`. Optional. |
| `pdfWasmUrl` | Folder URL (with trailing slash) of a copy of `node_modules/pdfjs-dist/wasm/`. Optional. |
| `onError(err)` | Called once per failed `open`. |
| `onLoad(info)` | `{ type, size, pages?, sheets? }`. `size` is 0 for image/video URLs (they are not fetched). |

An exception thrown by `onLoad` or `onError` does not change the outcome of `open`; it is rethrown separately (in a microtask) so it still shows up in the console.

### `open(source, options?)`

`source` is `File | Blob | string`. Returns a promise that resolves when rendered and rejects with a typed error (and also calls `onError` once). A second `open` aborts the first; an aborted or destroyed open is not reported as an error and renders nothing. Aborting while a PDF is loading or a docx is being converted lets that background work finish, but its output is discarded.

On failure the container shows an inline error state, a `<div role="alert">` holding the error message (set as text), until the next `open` or `destroy`.

`OpenOptions`: `maxFileSize` (overrides the viewer option for this call), `headers` and `credentials` (used when the URL is fetched; requests are anonymous by default).

### Errors

All extend `ViewerError`: `UnsupportedTypeError` (unknown or unsupported format), `FileTooLargeError` (over `maxFileSize`), `ParseError` (corrupt or unreadable file, image/video that fails to load, password-protected xlsx/docx, failed fetch, worker failure). `err.name` is the class name (`'ParseError'` etc.), also in minified builds.

The `Renderer` and `RenderContext` types are exported for typing only; renderers are not a public plug-in point.

## Supported formats

png, jpeg, webp, avif, mp4, webm, pdf, csv, xlsx, docx.

Not supported: legacy `.doc` / `.xls`, svg (deliberately, see Security), pptx and everything else. These raise `UnsupportedTypeError`. Password-protected xlsx/docx (and legacy files misnamed `.xlsx`/`.docx`) raise `ParseError('file is password protected or in a legacy format')`.

## Behaviour notes

- **Type detection:** magic bytes decide every format except csv; a spoofed extension does not change the detected type. csv has no signature: a file is csv when its first MiB is text (no NUL bytes, or a UTF-16 BOM) **and** it has no name, a `.csv` name, or a name without extension whose MIME type is `text/csv`, `application/csv` or `application/vnd.ms-excel`. For a fetched URL the name is the URL path and the MIME type is the response `Content-Type`. Text with any other extension (`.txt`, …) is unsupported.
- **URLs:** image and video URLs (recognised by extension) are used directly as `src`, so range requests and streaming work and CORS is not needed. Everything else is fetched with `fetch`, so **CORS applies**. The size limit is checked via `Content-Length` and enforced while streaming; an extensionless URL that turns out to be pdf/video continues past the limit. A CORS or network failure surfaces as a `ParseError` carrying the browser's generic network message (e.g. `Failed to fetch`); an HTTP error status as `ParseError('Fetch failed: <status>')`.
- **PDF:** PDF.js with a worker, canvas per visible page, page navigation and zoom. Without the [resource folders](#pdfjs-resources), some CJK PDFs show missing or wrong glyphs, PDFs relying on non-embedded standard fonts fall back to browser fonts, and JPEG 2000 / JBIG2 images (common in scanned PDFs) may not render. PDFs are exempt from `maxFileSize`. A PDF URL is fetched whole into memory (CORS applies) and a local `File`/`Blob` is read via `arrayBuffer`, so `maxFileSize` does not protect against huge PDFs.
- **CSV:** BOM detection (UTF-8/UTF-16), otherwise UTF-8 falling back to Windows-1252 on invalid bytes. Delimiter auto-detected among `,` `;` tab `|`. Parsed in a worker, shown in a virtualized table.
- **xlsx:** parsed in a worker with exceljs; all visible sheets as tabs, hidden sheets omitted, merged cells shown unmerged, formulas never evaluated (stored result shown). Dates display as ISO (`2023-03-15`, with time if present). Numbers use a small format engine: `General`, `0`, `0.00…`, `#,##0`, `#,##0.00…`, `0%`, `0.00%`, optionally with a literal `$ € £ ¥` prefix. **Any other number format shows the raw value.** Caps per sheet: 200,000 rows, 1,000 columns, 5,000,000 cells in total; beyond that the file is rejected with `ParseError('sheet too large')`.
- **docx:** converted with docx-preview, sanitized, shown in a script-less sandboxed iframe. Fidelity is limited (text, headings, lists, tables, inline images, basic styles). Embedded fonts are not shown: the CSS filter removes their `@font-face` sources (only `data:image/` URLs survive), and the iframe CSP would block them anyway. Hyperlinks are not clickable and external images are dropped.

## Security model

- Cell and text content is inserted with `textContent`, never `innerHTML`.
- docx HTML is sanitized with DOMPurify, CSS is filtered (no `url()`/`@import`), images are inlined as `data:image/` URIs, and the result is set as `srcdoc` of an `<iframe sandbox="">` (no `allow-scripts`, no `allow-same-origin`) whose own CSP is `default-src 'none'; img-src data:; style-src 'unsafe-inline'`.
- Magic-byte detection; no SVG support (no script-bearing image format).
- Object URLs are revoked on `destroy()` and re-open.

## Recommended host CSP

```
worker-src 'self' blob:; frame-src about:srcdoc; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self' https://your-file-host.example
```

- `frame-src about:srcdoc` is for the docx iframe.
- `connect-src` is only needed for fetched URLs (pdf, csv, xlsx, docx); replace the host with yours.

Add the origins of image/video URLs you open to `img-src` / `media-src`. If your bundler serves the workers from another origin, allow it in `worker-src`.

## Self-hosting the PDF.js worker

The default worker is emitted as a real file under `dist/assets/` (not a `data:` URL). To serve it yourself, copy `pdf.worker.min.mjs` from `pdfjs-dist` (same version as the one installed) and pass its URL:

```ts
createViewer(el, { pdfWorkerSrc: '/static/pdf.worker.min.mjs' });
```

`GlobalWorkerOptions` of PDF.js is global, so all viewers on a page share one worker URL.

## PDF.js resources

PDF.js loads character maps, standard fonts and wasm image decoders on demand from folders. These are not bundled yet. To enable them, copy these folders from the installed `pdfjs-dist` (same version) to your static files and pass their URLs, each ending in `/`:

```ts
createViewer(el, {
  pdfCMapUrl: '/pdfjs/cmaps/',                     // node_modules/pdfjs-dist/cmaps/
  pdfStandardFontDataUrl: '/pdfjs/standard_fonts/', // node_modules/pdfjs-dist/standard_fonts/
  pdfWasmUrl: '/pdfjs/wasm/',                      // node_modules/pdfjs-dist/wasm/
});
```

The folders are fetched by the PDF.js worker, so their origin must be allowed by `connect-src` (`'self'` in the CSP example above); compiling the wasm decoders may also need `'wasm-unsafe-eval'` in `script-src` on hosts with a strict CSP.

## Using with Vite

Works in both `vite dev` and `vite build` without extra configuration (checked with Vite 8 against the packed tarball): the csv, xlsx and PDF.js workers resolve from the package's `dist/assets/`.

## Using the built files

The csv, xlsx and pdf workers are emitted under `dist/assets/` and referenced with `new URL(..., import.meta.url)` from the renderer chunks. A bundler resolves this automatically. If you serve `dist/` statically, keep `assets/` next to the chunk files.

## Known limits (v1)

- View-only: no editing, search, printing or saving.
- Parsing is whole-file in a worker, not streamed. Memory is bounded by `maxFileSize` plus the xlsx slot cap, but there is no zip-bomb (decompressed size) guard when loading xlsx.
- Video and PDF are exempt from `maxFileSize`; PDF URLs are read fully into memory, uncapped.
- Limited xlsx number formats and docx fidelity (above).
- Tables are virtualized vertically only; very wide sheets or huge single cells are not virtualized or truncated.

## Planned / not in v1

- Direct URL loading of PDFs with HTTP range requests (and thus no full download).
- Ship the PDF.js cmaps, standard fonts and wasm decoders by default.
