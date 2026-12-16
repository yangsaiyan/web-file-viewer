import type { Renderer } from '../types';
import { settle } from './loaded';

const NETWORK_IDLE = 1; // HTMLMediaElement.NETWORK_IDLE (undefined in happy-dom)

const video: Renderer = async (src, container, ctx) => {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  const v = document.createElement('video');
  v.className = 'wfv-video';
  v.controls = true;
  v.preload = 'metadata';
  // Data Saver / iOS Low Data Mode skip preload: 'suspend' while idle means "ready, waiting for play".
  const meta = new Promise<void>((resolve, reject) => {
    v.addEventListener('loadedmetadata', () => resolve(), { once: true });
    v.addEventListener('suspend', () => v.networkState === NETWORK_IDLE && resolve());
    v.addEventListener('error', reject, { once: true });
  });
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
