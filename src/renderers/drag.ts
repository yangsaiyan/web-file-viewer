// Grab-and-drag panning of a scroll container, mouse only: touch and pen already scroll natively.
export function dragPan(el: HTMLElement): void {
  let last: { x: number; y: number } | undefined;
  const hover = () => {
    el.style.cursor = el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight ? 'grab' : '';
  };
  const stop = () => {
    if (!last) return;
    last = undefined;
    hover();
  };
  el.addEventListener('pointerenter', hover);
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const t = e.target as Element;
    if (t.closest('span, button, input')) return; // PDF text stays selectable, controls stay clickable
    // a press on the element's own scrollbar is not a drag
    if (t === el && el.clientWidth && (e.offsetX >= el.clientWidth || e.offsetY >= el.clientHeight)) return;
    e.preventDefault(); // no native image drag or text selection
    last = { x: e.clientX, y: e.clientY };
    el.setPointerCapture?.(e.pointerId);
    el.style.cursor = 'grabbing';
  });
  el.addEventListener('pointermove', (e) => {
    if (!last) return;
    el.scrollLeft -= e.clientX - last.x;
    el.scrollTop -= e.clientY - last.y;
    last = { x: e.clientX, y: e.clientY };
  });
  el.addEventListener('pointerup', stop);
  el.addEventListener('pointercancel', stop);
  el.addEventListener('lostpointercapture', stop);
}
