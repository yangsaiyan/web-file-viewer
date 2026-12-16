export type FileType = 'png' | 'jpeg' | 'webp' | 'avif' | 'mp4' | 'webm' | 'pdf' | 'csv' | 'xlsx' | 'docx';

export interface ViewerOptions {
  maxFileSize?: number;
  pdfWorkerSrc?: string;
  /** Folder URL (trailing slash) of pdfjs-dist's `cmaps/`, needed for many CJK PDFs. */
  pdfCMapUrl?: string;
  /** Folder URL (trailing slash) of pdfjs-dist's `standard_fonts/`, for PDFs that use non-embedded standard fonts. */
  pdfStandardFontDataUrl?: string;
  /** Folder URL (trailing slash) of pdfjs-dist's `wasm/` (JPEG 2000 / JBIG2 decoders, common in scanned PDFs). */
  pdfWasmUrl?: string;
  /**
   * Show fonts embedded in a docx (default true). They are kept only as `data:` URLs inside `@font-face`
   * and parsed by the browser's font engine; set false to never hand document fonts to it.
   */
  docxEmbeddedFonts?: boolean;
  onError?(e: ViewerError): void;
  onLoad?(i: LoadInfo): void;
}
export interface OpenOptions {
  maxFileSize?: number;
  headers?: HeadersInit;
  credentials?: RequestCredentials;
}
export interface LoadInfo {
  type: FileType;
  size: number;
  pages?: number;
  sheets?: string[];
}
export interface RenderContext {
  signal: AbortSignal;
  options: ViewerOptions;
  /** From `open()`, for renderers that fetch a URL themselves (pdf). */
  headers?: HeadersInit;
  credentials?: RequestCredentials;
}
export type Renderer = (
  src: Blob | string,
  container: HTMLElement,
  ctx: RenderContext,
) => Promise<{ dispose(): void; info?: Partial<LoadInfo> }>;

import type { ViewerError } from './errors';
