import { parseXlsx } from '../parse/xlsx';

self.onmessage = async (e: MessageEvent<{ buf: ArrayBuffer }>) => {
  try {
    (self as unknown as Worker).postMessage({ sheets: await parseXlsx(e.data.buf) });
  } catch (err) {
    (self as unknown as Worker).postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
