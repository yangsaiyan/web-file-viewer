import type { Renderer } from '../types';

const MIN = 0.25, MAX = 8, STEP = 2 ** 0.5;

const image: Renderer = async (src, container) => {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  const wrap = document.createElement('div');
  const bar = document.createElement('div');
  const img = document.createElement('img');
  img.src = url;
  img.style.cssText = 'max-width:100%;max-height:100%;object-fit:contain;transform-origin:center;';
  let scale = 1;
  const zoom = (label: string, text: string, f: number) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.setAttribute('aria-label', label);
    b.onclick = () => {
      scale = Math.min(MAX, Math.max(MIN, scale * f));
      img.style.transform = `scale(${scale})`;
    };
    bar.append(b);
  };
  zoom('Zoom out', '−', 1 / STEP);
  zoom('Zoom in', '+', STEP);
  wrap.append(bar, img);
  container.append(wrap);
  let done = false;
  return {
    dispose() {
      if (done) return;
      done = true;
      wrap.remove();
      if (typeof src !== 'string') URL.revokeObjectURL(url);
    },
  };
};
export default image;
