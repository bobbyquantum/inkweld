import { describe, expect, it } from 'vitest';

import { anchoredPanelStyle } from './anchored-panel';

const size = { width: 300, maxHeight: 200 };
const { innerWidth, innerHeight } = globalThis;

describe('anchoredPanelStyle', () => {
  it('opens below the anchor when there is room', () => {
    const style = anchoredPanelStyle(new DOMRect(40, 100, 20, 20), size);
    expect(style).toEqual({
      left: '40px',
      width: '300px',
      'max-height': '200px',
      top: '128px',
    });
  });

  it('opens above near the bottom of the window', () => {
    const anchor = new DOMRect(40, innerHeight - 30, 20, 20);
    const style = anchoredPanelStyle(anchor, size);
    expect(style['bottom']).toBe('38px');
    expect(style['top']).toBeUndefined();
  });

  it('stays inside the window at the right edge', () => {
    const anchor = new DOMRect(innerWidth - 10, 10, 20, 20);
    const style = anchoredPanelStyle(anchor, size);
    expect(style['left']).toBe(`${innerWidth - 308}px`);
  });

  it('shrinks to the larger side when neither fits', () => {
    const anchor = new DOMRect(0, 100, 20, 20);
    const style = anchoredPanelStyle(anchor, { width: 300, maxHeight: 9999 });
    expect(style['max-height']).toBe(`${innerHeight - 136}px`);
  });
});
