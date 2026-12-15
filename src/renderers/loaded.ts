import { ParseError } from '../errors';

// Promise for a media element's success event; its 'error' event rejects.
export const on = (el: HTMLElement, ok: string) =>
  new Promise<void>((resolve, reject) => {
    el.addEventListener(ok, () => resolve(), { once: true });
    el.addEventListener('error', reject, { once: true });
  });

// Wait for `p`; failure -> ParseError(msg), abort -> ParseError('aborted').
export const settle = (p: Promise<unknown>, signal: AbortSignal, msg: string) =>
  new Promise<void>((resolve, reject) => {
    const abort = () => reject(new ParseError('aborted'));
    if (signal.aborted) abort();
    signal.addEventListener('abort', abort, { once: true });
    p.then(() => resolve(), (e: unknown) => reject(new ParseError(msg, { cause: e }))).finally(() =>
      signal.removeEventListener('abort', abort),
    );
  });
