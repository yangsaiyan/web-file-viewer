import type { Renderer } from '../types';
import { dragPan } from './drag';
import { on, settle } from './loaded';

const MIN = 0.25, MAX = 8, STEP = 2 ** 0.5;

const image: Renderer = async (src, container, ctx) => {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  const wrap = document.createElement('div');
  const bar = document.createElement('div');
  const img = document.createElement('img');
  img.src = url;
  wrap.className = 'wfv-image';
  bar.className = 'wfv-toolbar';
  img.alt = 'Image preview';
  wrap.style.cssText = 'overflow:auto;max-width:100%;max-height:80vh;';
  bar.style.cssText = 'position:sticky;top:0;left:0;'; // zoom buttons stay put while panning
  img.style.cssText = 'max-width:100%;max-height:100%;object-fit:contain;';
  let scale = 1;
  const zoom = (label: string, text: string, f: number) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'wfv-button';
    b.textContent = text;
    b.setAttribute('aria-label', label);
    b.onclick = () => {
      scale = Math.min(MAX, Math.max(MIN, scale * f));
      const fit = scale === 1;
      img.style.maxWidth = img.style.maxHeight = fit ? '100%' : 'none';
      img.style.width = fit ? '' : `${scale * 100}%`;
    };
    bar.append(b);
  };
  zoom('Zoom out', '−', 1 / STEP);
  zoom('Zoom in', '+', STEP);
  wrap.append(bar, img);
  dragPan(wrap);
  container.append(wrap);
  let done = false;
  const dispose = () => {
    if (done) return;
    done = true;
    wrap.remove();
    if (typeof src !== 'string') URL.revokeObjectURL(url);
  };
  try {
    const loaded =
      typeof img.decode === 'function'
        ? img.decode().catch((e: unknown) => {
            // decode() can reject (EncodingError) for huge images that still display
            if (!(img.complete && img.naturalWidth > 0)) throw e;
          })
        : on(img, 'load');
    await settle(loaded, ctx.signal, 'failed to load image');
  } catch (e) {
    dispose();
    throw e;
  }
  return { dispose };
};
export default image;
