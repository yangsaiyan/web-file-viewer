import { ParseError } from '../errors';
import type { Renderer } from '../types';
import { createVirtualTable } from './table';

const csv: Renderer = async (src, container, ctx) => {
  if (typeof src === 'string') throw new ParseError('csv renderer expects a Blob');
  const loading = document.createElement('div');
  loading.className = 'wfv-loading';
  loading.textContent = 'Loading…';
  container.append(loading);
  let worker: Worker | undefined;
  let table: { dispose(): void } | undefined;
  let done = false;
  const dispose = () => {
    if (done) return;
    done = true;
    worker?.terminate();
    table?.dispose();
    loading.remove();
  };
  try {
    const buf = await src.arrayBuffer();
    const rows = await new Promise<string[][]>((resolve, reject) => {
      if (ctx.signal.aborted) return reject(new ParseError('aborted'));
      worker = new Worker(new URL('../workers/csv.worker.ts', import.meta.url), { type: 'module' });
      ctx.signal.addEventListener('abort', () => {
        worker?.terminate();
        reject(new ParseError('aborted'));
      });
      worker.onmessage = (e: MessageEvent<{ rows?: string[][]; error?: string }>) =>
        e.data.error !== undefined ? reject(new ParseError(e.data.error)) : resolve(e.data.rows ?? []);
      worker.onmessageerror = () => reject(new ParseError('could not read worker response'));
      worker.onerror = (e) => reject(new ParseError(e.message || 'csv worker failed'));
      worker.postMessage({ buf }, [buf]);
    });
    worker?.terminate();
    loading.remove();
    table = createVirtualTable(container, rows);
  } catch (e) {
    dispose();
    throw e instanceof ParseError ? e : new ParseError('failed to parse csv', { cause: e });
  }
  return { dispose };
};
export default csv;
