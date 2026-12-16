import { ParseError } from '../errors';
import type { Renderer } from '../types';
import type { Sheet } from '../parse/xlsx';
import { createVirtualTable } from './table';

const xlsx: Renderer = async (src, container, ctx) => {
  if (typeof src === 'string') throw new ParseError('xlsx renderer expects a Blob');
  const loading = document.createElement('div');
  loading.className = 'wfv-loading';
  loading.textContent = 'Loading…';
  container.append(loading);
  let worker: Worker | undefined;
  let table: { dispose(): void } | undefined;
  let root: HTMLElement | undefined;
  let done = false;
  const dispose = () => {
    if (done) return;
    done = true;
    worker?.terminate();
    table?.dispose();
    root?.remove();
    loading.remove();
  };
  let sheets: Sheet[];
  try {
    const buf = await src.arrayBuffer();
    sheets = await new Promise<Sheet[]>((resolve, reject) => {
      if (ctx.signal.aborted) return reject(new ParseError('aborted'));
      worker = new Worker(new URL('../workers/xlsx.worker.ts', import.meta.url), { type: 'module' });
      ctx.signal.addEventListener('abort', () => {
        worker?.terminate();
        reject(new ParseError('aborted'));
      });
      worker.onmessage = (e: MessageEvent<{ sheets?: Sheet[]; error?: string }>) =>
        e.data.error !== undefined ? reject(new ParseError(e.data.error)) : resolve(e.data.sheets ?? []);
      worker.onmessageerror = () => reject(new ParseError('could not read worker response'));
      worker.onerror = (e) => reject(new ParseError(e.message || 'xlsx worker failed'));
      worker.postMessage({ buf }, [buf]);
    });
    worker?.terminate();
    loading.remove();
  } catch (e) {
    dispose();
    throw e instanceof ParseError ? e : new ParseError('failed to parse xlsx', { cause: e });
  }

  root = document.createElement('div');
  root.className = 'wfv-xlsx';
  container.append(root);
  if (!sheets.length) {
    root.classList.add('wfv-empty');
    root.textContent = 'No visible sheets';
    return { dispose, info: { sheets: [] } };
  }
  const tabs = document.createElement('div');
  tabs.className = 'wfv-tabs';
  tabs.setAttribute('role', 'tablist');
  const body = document.createElement('div');
  root.append(tabs, body);
  const buttons = sheets.map((s, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'wfv-tab';
    b.setAttribute('role', 'tab');
    b.textContent = s.name;
    b.onclick = () => show(i);
    tabs.append(b);
    return b;
  });
  const show = (i: number) => {
    table?.dispose();
    buttons.forEach((b, j) => b.setAttribute('aria-selected', String(i === j)));
    table = createVirtualTable(body, sheets[i]!.rows, sheets[i]!.merges);
  };
  show(0);
  return { dispose, info: { sheets: sheets.map((s) => s.name) } };
};
export default xlsx;
