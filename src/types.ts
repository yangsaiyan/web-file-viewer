export type FileType = 'png' | 'jpeg' | 'webp' | 'avif' | 'mp4' | 'webm' | 'pdf' | 'csv' | 'xlsx' | 'docx';

export interface ViewerOptions {
  maxFileSize?: number;
  pdfWorkerSrc?: string;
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
}
export type Renderer = (
  src: Blob | string,
  container: HTMLElement,
  ctx: RenderContext,
) => Promise<{ dispose(): void; info?: Partial<LoadInfo> }>;

import type { ViewerError } from './errors';
