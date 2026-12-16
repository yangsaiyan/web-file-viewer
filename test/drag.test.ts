import { describe, expect, it } from 'vitest';
import { dragPan } from '../src/renderers/drag';

const setup = () => {
  const el = document.createElement('div');
  el.innerHTML = '<img><span>text</span><button>+</button>';
  document.body.append(el);
  dragPan(el);
  el.scrollLeft = 100;
  el.scrollTop = 100;
  return el;
};
const fire = (t: Element, type: string, x: number, y: number, init: PointerEventInit = {}) =>
  t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerType: 'mouse', button: 0, pointerId: 1, ...init }));
const drag = (el: HTMLElement, from: string, init: PointerEventInit = {}) => {
  fire(el.querySelector(from)!, 'pointerdown', 50, 50, init);
  fire(el, 'pointermove', 20, 40, init);
};

describe('dragPan', () => {
  it('scrolls opposite to a mouse drag and stops on release', () => {
    const el = setup();
    drag(el, 'img');
    expect([el.scrollLeft, el.scrollTop]).toEqual([130, 110]);
    fire(el, 'pointerup', 20, 40);
    fire(el, 'pointermove', 0, 0);
    expect([el.scrollLeft, el.scrollTop]).toEqual([130, 110]);
  });
  it.each([
    ['touch (scrolls natively)', 'img', { pointerType: 'touch' }],
    ['right button', 'img', { button: 2 }],
    ['text (stays selectable)', 'span', {}],
    ['buttons', 'button', {}],
  ])('ignores %s', (_, from, init) => {
    const el = setup();
    drag(el, from, init);
    expect([el.scrollLeft, el.scrollTop]).toEqual([100, 100]);
  });
});
