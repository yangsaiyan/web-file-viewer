import { parseCsv } from '../parse/csv';

self.onmessage = (e: MessageEvent<{ buf: ArrayBuffer }>) => {
  try {
    (self as unknown as Worker).postMessage({ rows: parseCsv(e.data.buf) });
  } catch (err) {
    (self as unknown as Worker).postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
