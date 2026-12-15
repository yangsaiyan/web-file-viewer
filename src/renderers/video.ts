import type { Renderer } from '../types';

const video: Renderer = async (src, container) => {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  const v = document.createElement('video');
  v.controls = true;
  v.preload = 'metadata';
  v.src = url;
  v.style.cssText = 'max-width:100%;max-height:100%;';
  container.append(v);
  let done = false;
  return {
    dispose() {
      if (done) return;
      done = true;
      v.pause();
      v.removeAttribute('src');
      v.load();
      v.remove();
      if (typeof src !== 'string') URL.revokeObjectURL(url);
    },
  };
};
export default video;
