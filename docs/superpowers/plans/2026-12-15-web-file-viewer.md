# web-file-viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A framework-agnostic TypeScript library that views png/jpeg/webp/avif, video, pdf, csv, xlsx and docx files in the browser.

**Architecture:** `createViewer(container)` returns `{ open, destroy }`. `open` resolves a source (File/Blob/URL) to a type via magic-byte sniffing, then dynamically imports one renderer module. Heavy parsing (csv, xlsx) runs in module Web Workers wrapping pure parse functions; tables are virtualized; docx output is sanitized and shown in a script-less sandboxed iframe.

**Tech Stack:** TypeScript (strict), Vite library mode, Vitest + happy-dom, `pdfjs-dist`, `papaparse`, `read-excel-file` or `exceljs` (decide in Task 5), `docx-preview`, `dompurify`, `fflate` (dev only, builds test fixtures).

**Spec:** `docs/superpowers/specs/2026-12-15-web-file-viewer-design.md`

## Global Constraints
- ESM-only package named `web-file-viewer`; `exports` with types; `sideEffects: false`; TypeScript `strict`.
- Evergreen browsers only (module workers, AVIF). Do NOT use the npm `xlsx` (SheetJS) package.
- Default `maxFileSize` = 50 MB (`50 * 1024 * 1024`); applies to csv, xlsx, docx only; PDF and video exempt; per-`open()` override.
- Never use `innerHTML` with file-derived data except sanitized docx HTML into an `<iframe srcdoc>`. Cell/text values via `textContent`.
- docx iframe: `sandbox=""` (no `allow-scripts`, no `allow-same-origin`). Fallback if fidelity is poor is simpler output, never a looser sandbox.
- SVG is NOT a supported image type (script risk).
- Renderers load only via dynamic `import()`. Object URLs revoked on dispose/re-open.
- Errors are `UnsupportedTypeError`, `FileTooLargeError`, `ParseError` (all extend `ViewerError`); `open()` rejects and calls `onError` exactly once.
- Commit locally only; do not push to the GitHub remote without asking the user.

## Review Focus
1. Empty (0-byte) file, or a zip that is neither docx nor xlsx (e.g. renamed `.zip`) → `UnsupportedTypeError`, no crash. (Task 1)
2. Two rapid `open()` calls → only the second renders; the first's workers/fetch are aborted. (Task 2)
3. CSV with quoted newlines, ragged rows, BOM, `;` delimiter, 100k rows → correct cells and only a screenful of DOM rows. (Task 4)
4. docx containing `<script>`, `onerror=`, `javascript:` links, external `<img src="http…">`, CSS `url(http…)` → all stripped, nothing fetched. (Task 6)
5. Corrupt/password-protected pdf, xlsx or docx → `ParseError`, and the viewer still works for the next `open()`. (Tasks 5–7)

---

## File Map
`src/index.ts` (public exports) · `src/types.ts` · `src/errors.ts` · `src/detect.ts` · `src/source.ts` (blob/URL loading + size limit) · `src/viewer.ts` · `src/renderers/{image,video,csv,xlsx,docx,pdf}.ts` · `src/renderers/table.ts` (virtual table) · `src/parse/{csv,xlsx}.ts` (pure parsers) · `src/workers/{csv,xlsx}.worker.ts` · `src/sanitize.ts` · `test/*.test.ts` · `test/fixtures.ts` · `demo/` · `README.md`

### Task 1: Scaffold, types, errors, type detection

**Files:** Create `package.json`, `tsconfig.json`, `vite.config.ts`, `.gitignore`, `src/types.ts`, `src/errors.ts`, `src/detect.ts`, `test/fixtures.ts`, `test/detect.test.ts`

**Interfaces — Produces:**
```ts
// types.ts
export type FileType = 'png'|'jpeg'|'webp'|'avif'|'mp4'|'webm'|'pdf'|'csv'|'xlsx'|'docx';
export interface ViewerOptions { maxFileSize?: number; pdfWorkerSrc?: string; onError?(e: ViewerError): void; onLoad?(i: LoadInfo): void }
export interface OpenOptions { maxFileSize?: number; headers?: HeadersInit; credentials?: RequestCredentials }
export interface LoadInfo { type: FileType; size: number; pages?: number; sheets?: string[] }
export interface RenderContext { signal: AbortSignal; options: ViewerOptions }
export type Renderer = (src: Blob | string, container: HTMLElement, ctx: RenderContext) => Promise<{ dispose(): void; info?: Partial<LoadInfo> }>;
// errors.ts: class ViewerError extends Error; UnsupportedTypeError; FileTooLargeError; ParseError (all exported)
// detect.ts
export function detectType(blob: Blob, nameHint?: string): Promise<FileType>; // throws UnsupportedTypeError
export function typeFromName(name: string): FileType | null;
```

- [ ] **Step 1:** `git init`, add remote `https://github.com/yangsaiyan/web-file-viewer.git`, create config files (Vite lib mode with `vite-plugin-dts`, Vitest env `happy-dom`), install deps.
- [ ] **Step 2: Write failing tests** in `test/detect.test.ts` using byte builders from `test/fixtures.ts` (`png()`, `jpeg()`, `webp()`, `avif()`, `mp4()`, `webm()`, `pdf()`, `docx()`, `xlsx()` built with `fflate.zipSync`; docx contains `word/document.xml`, xlsx contains `xl/workbook.xml`). Assert each detects to its type; `detectType(new Blob([png()]), 'evil.pdf')` → `'png'` (bytes beat extension); `detectType(new Blob(['a,b\n1,2']), 'x.csv')` → `'csv'`; empty Blob and a zip with only `readme.txt` named `x.docx` both reject with `UnsupportedTypeError`.
- [ ] **Step 3:** Run `npx vitest run test/detect.test.ts` → FAIL (module missing).
- [ ] **Step 4: Implement** `detectType`: read the first 1 MiB; match magic bytes (PNG `89504E47`, JPEG `FFD8FF`, `RIFF….WEBP`, `ftyp` + brand `avif|avis` → avif, other `ftyp` → mp4, `1A45DFA3` → webm, `%PDF`); for `PK\x03\x04` scan those bytes (latin1) for `word/` → docx, `xl/` → xlsx, else Unsupported; csv only if name ends `.csv` (or no binary/NUL bytes in head) — never otherwise.
- [ ] **Step 5:** Run tests → PASS. Commit `feat: scaffold and type detection`.

### Task 2: Source loading and viewer core

**Files:** Create `src/source.ts`, `src/viewer.ts`, `src/index.ts`, `test/source.test.ts`, `test/viewer.test.ts`

**Interfaces — Consumes:** Task 1 types/errors/`detectType`/`typeFromName`. **Produces:**
```ts
// source.ts
export function readWithLimit(res: Response, max: number, signal: AbortSignal): Promise<Blob>; // FileTooLargeError mid-stream; checks Content-Length first
export function loadSource(src: File | Blob | string, o: OpenOptions, signal: AbortSignal): Promise<{ blob?: Blob; url?: string; type: FileType }>;
// viewer.ts / index.ts
export function createViewer(container: HTMLElement, options?: ViewerOptions): { open(src: File | Blob | string, o?: OpenOptions): Promise<void>; destroy(): void };
```
Rules for `loadSource`: URL whose extension maps (via `typeFromName`) to image/video → return `{ url, type }` (no fetch). Other URLs → `fetch(url, { headers, credentials, signal })` → `readWithLimit` → `detectType`. The size limit is enforced only for csv/xlsx/docx.

- [ ] **Step 1: Write failing tests:** `readWithLimit` throws `FileTooLargeError` for a stream exceeding `max` with no Content-Length; throws immediately when Content-Length > max; `createViewer.open` with a stub renderer registry: (a) a second `open()` aborts the first (first's `signal.aborted === true`, only second's dispose-able output remains in container); (b) failure rejects AND calls `onError` once; (c) `destroy()` calls the active renderer's `dispose` and empties the container; (d) after a `ParseError` a new `open()` succeeds.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement.** `viewer.ts` keeps a `Record<kind, () => Promise<{default: Renderer}>>` map (png/jpeg/webp/avif → `image`, mp4/webm → `video`, etc.) using dynamic imports; export the map as injectable for tests (`createViewer(container, options, loaders?)` third param, internal use). Each `open` creates an `AbortController`, aborts and disposes the previous, clears the container, then calls the renderer; `onLoad` gets `{ type, size, ...info }`.
- [ ] **Step 4:** Run → PASS. Commit `feat: viewer core and source loading`.

### Task 3: Image and video renderers

**Files:** Create `src/renderers/image.ts`, `src/renderers/video.ts`, `test/media.test.ts`

**Interfaces — Consumes:** `Renderer`. **Produces:** default-exported `Renderer` in each file.

- [ ] **Step 1: Write failing tests:** image renderer given a Blob appends one `<img>` whose `src` starts with `blob:`; given a URL string uses it verbatim; `dispose()` calls `URL.revokeObjectURL` once and removes the element; video renderer makes `<video controls preload="metadata">`, same URL/revoke behavior; image toolbar `+`/`−` buttons change a CSS scale between 0.25 and 8.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement both (image has fit-to-container default + zoom buttons; stub `URL.createObjectURL` in tests). **Step 4:** Run → PASS. Commit `feat: image and video renderers`.

### Task 4: CSV renderer and virtual table

**Files:** Create `src/parse/csv.ts`, `src/workers/csv.worker.ts`, `src/renderers/table.ts`, `src/renderers/csv.ts`, `test/csv.test.ts`, `test/table.test.ts`

**Interfaces — Produces:**
```ts
export function parseCsv(buf: ArrayBuffer): string[][];   // BOM/UTF-16 detect, UTF-8 → windows-1252 fallback on invalid bytes, delimiter auto (, ; tab |) via papaparse
export function createVirtualTable(container: HTMLElement, rows: string[][]): { dispose(): void }; // fixed row height, renders only visible rows + buffer, cells via textContent
```
Worker: receives `{ buf }`, posts `{ rows } | { error }`; `csv.ts` renderer spawns it with `new Worker(new URL('../workers/csv.worker.ts', import.meta.url), { type: 'module' })`, terminates on abort/dispose, maps worker errors to `ParseError`.

- [ ] **Step 1: Write failing tests:** `parseCsv` — quoted newline stays in one cell; ragged rows preserved; UTF-8 BOM stripped; `a;b\n1;2` → `[['a','b'],['1','2']]`; Windows-1252 bytes (`0xE9`) → `é`; UTF-16LE with BOM decodes. `createVirtualTable` with 100,000 rows → `container.querySelectorAll('tr').length < 200`; a cell value `<img src=x onerror=1>` appears as text (`querySelector('img') === null`).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement the three files (worker is a thin wrapper; renderer shows a "Loading…" state until rows arrive). **Step 4:** Run → PASS. Commit `feat: csv renderer with virtual table`.

### Task 5: XLSX renderer

**Files:** Create `src/parse/xlsx.ts`, `src/workers/xlsx.worker.ts`, `src/renderers/xlsx.ts`, `test/xlsx.test.ts`

**Interfaces — Consumes:** `createVirtualTable`. **Produces:**
```ts
export function parseXlsx(buf: ArrayBuffer): Promise<{ name: string; rows: string[][]; merges: [number, number, number, number][] }[]>; // visible sheets only; formatted values (dates/numbers as Excel displays); merges zero-based inclusive [top, left, bottom, right]
```
Renderer: sheet tabs (buttons) switch the table; `info.sheets` = tab names; same worker pattern as Task 4; corrupt input → `ParseError`.

- [ ] **Step 1:** Spike-pick the parser: try `read-excel-file`; keep it only if it returns formatted dates and hidden-sheet info, otherwise use `exceljs`. Record the choice in a one-line comment atop `parse/xlsx.ts`.
- [ ] **Step 2: Write failing tests** with an xlsx fixture generated in `test/fixtures.ts` (two sheets, one hidden, one date cell, one string cell `=HYPERLINK("http://x","y")`): visible sheets only; date cell renders as a date string, not a serial number; the formula-looking string is returned as plain text; garbage bytes reject with `ParseError`.
- [ ] **Step 3:** Run → FAIL. **Step 4:** Implement. **Step 5:** Run → PASS. Commit `feat: xlsx renderer`.

### Task 6: DOCX renderer with sanitization

**Files:** Create `src/sanitize.ts`, `src/renderers/docx.ts`, `test/sanitize.test.ts`, `test/docx.test.ts`

**Interfaces — Produces:**
```ts
export function sanitizeDocxHtml(html: string): string; // DOMPurify with <style> allowed; strips scripts, on* attrs, javascript:/non-data: URLs in href/src; removes url(...) with non-data: targets and @import from CSS
```
Renderer: `docx-preview` `renderAsync` into a detached `div` with `{ useBase64URL: true, inWrapper: true }`; take its HTML (including generated `<style>`), sanitize, wrap as a full document with `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">`, set as `srcdoc` of `<iframe sandbox="">`. Corrupt input → `ParseError`.

- [ ] **Step 1: Write failing tests** for `sanitizeDocxHtml`: `<script>`, `<img src=x onerror=…>`, `<a href="javascript:…">`, `<img src="http://evil/x.png">`, `<style>@import url(http://evil)</style>`, `<style>p{background:url(http://evil/x)}</style>` are removed; `<p style="color:red">hi</p>`, a `<table>`, and `<img src="data:image/png;base64,AAAA">` survive. Renderer test with the `docx()` fixture: iframe has `sandbox` attribute equal to `""`, `srcdoc` contains the CSP meta, and no `<script` text.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS. Commit `feat: docx renderer with sanitization`.

### Task 7: PDF renderer

**Files:** Create `src/renderers/pdf.ts`, `test/pdf.test.ts`

**Interfaces — Produces:** default `Renderer`; helper `export function clampPage(n: number, total: number): number`. Uses `pdfjs-dist` with worker from `ctx.options.pdfWorkerSrc` (default: `new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()`); loads from Blob via `getDocument({ data })` or from URL string via `getDocument({ url })` (range requests); renders only pages intersecting the viewport (IntersectionObserver), canvas + text layer; toolbar: prev/next/page input, zoom ±; `info.pages`.

- [ ] **Step 1: Write failing tests** (`vi.mock('pdfjs-dist')`): `clampPage(0,5)=1`, `clampPage(9,5)=5`; `getDocument` resolving `{ numPages: 3 }` yields `info.pages === 3`; `getDocument` rejecting (corrupt or `PasswordException`) rejects with `ParseError`; `dispose()` calls `destroy()` on the loading task.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS. Commit `feat: pdf renderer`.

### Task 8: Demo, docs, build verification

**Files:** Create `demo/index.html`, `demo/main.ts`, `README.md`; modify `package.json` scripts

- [ ] **Step 1:** Demo page: file input + drag-drop calling `createViewer(...).open(file)`; display errors from `onError`.
- [ ] **Step 2:** README: install, API (`createViewer`, options, errors), supported formats, security notes, recommended CSP (`worker-src 'self' blob:`; `frame-src` for srcdoc; self-hosting the PDF.js worker via `pdfWorkerSrc`), CORS note for URL sources.
- [ ] **Step 3:** Run `npm run build && npm test && npx tsc --noEmit` → all pass; check `dist` has `index.js` whose size excludes pdfjs/papaparse/docx-preview (renderers are separate chunks).
- [ ] **Step 4:** Manually open the demo (`npm run dev`) with one real file of each format; confirm each renders and a deliberately corrupt file shows an error and the next file still opens. State in the final report which formats were verified manually.
- [ ] **Step 5:** Commit `docs: demo and readme`.
