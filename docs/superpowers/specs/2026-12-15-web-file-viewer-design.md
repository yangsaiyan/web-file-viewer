# web-file-viewer — Design

Date: 2026-12-15 · Repo: https://github.com/yangsaiyan/web-file-viewer

## Intent
A library that lets a web app display files in the browser without the host app caring about format. Pass a `File`, `Blob` or URL and a container element; the library picks the right renderer. For developers embedding file preview in their own apps (uploads, docs, dashboards).

## Goals
- v1 formats: images (png, jpeg, webp, avif), video, PDF, xlsx, csv, docx.
- Framework-agnostic TypeScript API; works in React, Vue, Svelte, plain JS.
- Small initial bundle: renderers load lazily on demand.
- Safe by default with untrusted files.
- Responsive on large files (big CSV/xlsx, long PDFs).

## Non-goals
- Editing or saving files.
- Legacy `.doc`, `.xls`, `.ppt`, pptx, and other formats (later, as plugins).
- Server-side rendering or conversion.
- React/Vue wrappers and a `<file-viewer>` custom element (possible later layers over the core).

## Anti-goals (failure even if it "works")
- A malicious docx/xlsx/csv executes script in the host page.
- Loading the library pulls in every parser up front.
- UI freezes while parsing a large file.

## Approaches considered
- **A. Framework-agnostic core + lazy renderers — chosen.** Smallest coupling, easiest to wrap later, best perf profile. Trade-off: more modules/build config.
- B. Web Component as primary API — style isolation and framework-neutral, but harder to test and drive programmatically. Possible later layer on A.
- C. React-only — fastest to build, excludes non-React users.

## Design

### Public API
```ts
const viewer = createViewer(container, options?);
await viewer.open(source);   // File | Blob | string (URL)
viewer.destroy();            // revokes URLs, terminates workers, clears DOM
```
Options: `maxFileSize` (default 50 MB), `onError(err)`, `onLoad(info)`. Errors are typed (`UnsupportedTypeError`, `FileTooLargeError`, `ParseError`); the viewer also renders an inline error state.

### Type detection
Sniff magic bytes first (PNG, JPEG, WebP/RIFF, AVIF/ftyp, MP4/WebM, `%PDF`, ZIP→inspect `[Content_Types].xml`/`word/` vs `xl/` to tell docx from xlsx), fall back to MIME then extension. CSV has no signature: decided by extension/MIME and a text check. Unknown → `UnsupportedTypeError`.

### Renderers (each a module with `render(blob, container) → dispose`)
| Format | Implementation |
|---|---|
| image | `<img>` from object URL; zoom/fit |
| video | `<video controls>` from object URL |
| pdf | `pdfjs-dist`, canvas per visible page, text layer, worker; page nav + zoom |
| csv | `papaparse` in a worker; virtualized table |
| xlsx | maintained parser (`exceljs` or `read-excel-file`; **not** the npm SheetJS build, which is stale/vulnerable) in a worker; sheet tabs; virtualized table |
| docx | `docx-preview` → output sanitized with DOMPurify → shown in a sandboxed iframe |

Renderers are loaded with dynamic `import()` only when their type is opened.

### Security
- Cell values and text always inserted via `textContent`, never `innerHTML`.
- docx HTML sanitized (DOMPurify) and placed in `<iframe sandbox>` with no `allow-scripts`/`allow-same-origin`.
- Remote URLs fetched with `fetch` (CORS respected), size checked via stream/`Content-Length` and enforced while reading.
- Magic-byte detection prevents trusting a spoofed extension.
- Object URLs revoked on `destroy()`/re-open.
- Ship a documented recommended CSP. Spreadsheet formulas are displayed as values/text, never evaluated.

### Performance
- Parsing in Web Workers (PDF.js worker, CSV/xlsx worker).
- Virtualized rows for tabular data; PDF renders only visible pages.
- Initial import is the core only (detect + dispatch).

### Tooling and structure
- TypeScript (strict), ESM-only, Vite library mode, Vitest (+ jsdom/happy-dom), ESLint, `package.json` `exports` with types, `sideEffects: false`.
- Layout: `src/index.ts`, `src/detect.ts`, `src/viewer.ts`, `src/renderers/{image,video,pdf,csv,xlsx,docx}.ts`, `src/workers/`, `demo/` (Vite page to try files), `test/` with small fixture files.
- Tests: detection (per format + spoofed extension), size limit, sanitization (script/`onerror` in docx stripped), destroy cleanup, renderer smoke tests.

## Calls made by me (not discussed; please check these)
- "Word" = `.docx` only; `.doc` shows an "unsupported" state.
- View-only; basic controls only (zoom, PDF page nav, sheet tabs).
- ESM-only; package name `web-file-viewer`; evergreen browsers only (module workers, AVIF). The PDF.js worker URL is configurable (`pdfWorkerSrc`) so strict-CSP hosts can self-host it.
- **docx: safety beats fidelity.** The iframe never gets `allow-scripts` or `allow-same-origin`. Output is sanitized (keeping `<style>`, with CSS filtered of `@import` and of `url()` except `data:image/` and, inside `@font-face` only, base64 `data:` fonts whose bytes have a font signature), images are inlined as data URIs, and the result goes in via `srcdoc`; the iframe CSP is `default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:`. Embedded fonts reach the browser's font engine; `docxEmbeddedFonts: false` turns them off. Minimum fidelity: text, headings, lists, tables, inline images, basic styles. If this proves unworkable, the fallback is plain-text/basic-HTML output, never a looser sandbox.
- **Large files:** the goal is "UI never freezes, first rows appear promptly after parse". Whole-file parse in a worker plus virtualized rendering; no streaming parser in v1. `maxFileSize` (default 50 MB) applies to csv, xlsx, docx. PDF and video are exempt (a PDF URL is loaded by PDF.js with range requests; a local PDF, or one from a server without range support, is read whole, uncapped). It is enforced mid-stream when `Content-Length` is missing, and can be overridden per `open()` call.
- **Remote URLs:** images and video use the URL directly as `src` (range requests/streaming work, no CORS needed). PDF URLs go to PDF.js directly (range requests; CORS applies). csv/xlsx/docx are fetched (CORS applies); an extensionless URL is sniffed and handed to PDF.js if it is a PDF. Anonymous by default; `open(url, { headers, credentials })` is allowed for fetched types and forwarded to PDF.js.
- **Lifecycle:** `open()` rejects with a typed error and also calls `onError` once. A second `open()` aborts the first (AbortController, workers terminated). One viewer per container. `onLoad(info)` gets `{ type, size, pages?, sheets? }`.
- **CSV:** detect BOM (UTF-8/UTF-16); otherwise UTF-8, falling back to Windows-1252 if decoding hits invalid bytes. Delimiter auto-detected (`,` `;` tab `|`).
- **xlsx:** shows formatted values (dates and numbers as Excel displays them, via the cell's number format; 1904 date system honoured), all visible sheets as tabs, hidden sheets omitted, merged cells shown merged (validated, capped at 10,000 per sheet, clipped to the data and to the rendered window). Parser chosen at implementation between `read-excel-file` (lighter) and `exceljs`; must support the above.
- **PDF URLs:** passed to PDF.js as `{ url }` with `disableAutoFetch`/`disableStream`, so only needed byte ranges are fetched; without server range support PDF.js downloads the whole file. `onLoad` reports `size: 0` for them. A `.pdf` URL that is not a PDF fails with `ParseError`.
- **PDF.js resources:** cmaps, standard fonts and wasm decoders ship in `dist/` and are used by default (resolved next to the bundled worker); options override. No CDN.

## Left to the builder
Exact UI styling, toolbar layout, virtualization implementation (own or small lib), worker bundling details, CI setup, README.
