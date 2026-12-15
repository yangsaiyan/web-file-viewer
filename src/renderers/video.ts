import type { Renderer } from '../types';
import { on, settle } from './loaded';

const video: Renderer = async (src, container, ctx) => {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  const v = document.createElement('video');
  v.controls = true;
  v.preload = 'metadata';
  const meta = on(v, 'loadedmetadata');
  v.src = url;
  v.style.cssText = 'max-width:100%;max-height:100%;';
  container.append(v);
  let done = false;
  const dispose = () => {
    if (done) return;
    done = true;
    v.pause();
    v.removeAttribute('src');
    v.load();
    v.remove();
    if (typeof src !== 'string') URL.revokeObjectURL(url);
  };
  try {
    await settle(meta, ctx.signal, 'failed to load video');
  } catch (e) {
    dispose();
    throw e;
  }
  return { dispose };
};
export default video;
