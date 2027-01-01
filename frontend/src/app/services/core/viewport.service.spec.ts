import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { ViewportService } from './viewport.service';

/** The browser's own object, as far as the service reads it. */
class FakeVisualViewport extends EventTarget {
  height = 800;
  width = 390;
  offsetTop = 0;
  scale = 1;

  change(values: Partial<FakeVisualViewport>, event = 'resize'): void {
    Object.assign(this, values);
    this.dispatchEvent(new Event(event));
  }
}

const variable = (name: string) =>
  document.documentElement.style.getPropertyValue(name);

describe('ViewportService', () => {
  let service: ViewportService;
  let viewport: FakeVisualViewport;

  function start(platform = 'browser'): ViewportService {
    TestBed.configureTestingModule({
      providers: [{ provide: PLATFORM_ID, useValue: platform }],
    });
    return TestBed.inject(ViewportService);
  }

  beforeEach(() => {
    viewport = new FakeVisualViewport();
    vi.stubGlobal('visualViewport', viewport);
    vi.stubGlobal('innerHeight', 900);
    vi.stubGlobal('innerWidth', 400);
    service = start();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the whole page as visible while no keyboard is open', () => {
    expect(service.visibleArea()).toEqual({ top: 0, height: 800, width: 390 });
    expect(service.isKeyboardOpen()).toBe(false);
    expect(service.keyboardHeight()).toBe(0);
    expect(variable('--visual-viewport-height')).toBe('800px');
    expect(variable('--visual-viewport-height-48')).toBe('752px');
    expect(variable('--visual-viewport-height-50')).toBe('750px');
    expect(variable('--keyboard-open')).toBe('0');
    expect(variable('--keyboard-height')).toBe('0px');
  });

  it('follows the keyboard', () => {
    viewport.change({ height: 500 });

    expect(service.availableHeight()).toBe(500);
    expect(service.isKeyboardOpen()).toBe(true);
    expect(service.keyboardHeight()).toBe(400);
    expect(variable('--visual-viewport-height')).toBe('500px');
    expect(variable('--visual-viewport-height-48')).toBe('452px');
    expect(variable('--keyboard-open')).toBe('1');
    expect(variable('--keyboard-height')).toBe('400px');
  });

  it('knows how far an iPhone has moved the page up for the keyboard', () => {
    viewport.change({ height: 500, offsetTop: 120 }, 'scroll');

    expect(service.visibleArea()).toEqual({
      top: 120,
      height: 500,
      width: 390,
    });
  });

  it.each([{ offsetTop: 50 }, { height: 700 }, { width: 380 }])(
    'notices %o when nothing else changes',
    change => {
      const before = service.visibleArea();
      viewport.change(change);
      expect(service.visibleArea()).not.toEqual(before);
    }
  );

  it('keeps quiet about an event that changes nothing', () => {
    const before = service.visibleArea();
    viewport.change({}, 'scroll');
    expect(service.visibleArea()).toBe(before);
  });

  it.each([
    [1.5, 533.3333740234375, 260],
    [2, 400, 195],
    [3.37, 237.38872, 115.727],
  ])(
    'does not take a page that is enlarged %s times for one with a keyboard',
    (scale, height, width) => {
      viewport.change({ scale, height, width, offsetTop: 260 });

      expect(service.visibleArea()).toEqual({
        top: 0,
        height: 800,
        width: 390,
      });
      expect(service.isKeyboardOpen()).toBe(false);
      expect(variable('--visual-viewport-height')).toBe('800px');
    }
  );

  it('sees the keyboard of an enlarged page', () => {
    viewport.change({ scale: 2, height: 250, width: 195 });

    expect(service.availableHeight()).toBe(500);
    expect(service.isKeyboardOpen()).toBe(true);
  });

  it('follows the window', () => {
    vi.stubGlobal('innerHeight', 600);
    viewport.height = 600;
    globalThis.dispatchEvent(new Event('resize'));

    expect(service.availableHeight()).toBe(600);
    expect(service.isKeyboardOpen()).toBe(false);
  });

  it('stops listening when it is destroyed', () => {
    service.ngOnDestroy();
    viewport.change({ height: 500 });
    viewport.change({ height: 400 }, 'scroll');
    globalThis.dispatchEvent(new Event('resize'));

    expect(service.availableHeight()).toBe(800);
  });

  it('goes by the window in a browser without the visual viewport', () => {
    TestBed.resetTestingModule();
    vi.stubGlobal('visualViewport', undefined);
    service = start();
    expect(service.visibleArea()).toEqual({ top: 0, height: 900, width: 400 });

    vi.stubGlobal('innerHeight', 700);
    globalThis.dispatchEvent(new Event('resize'));
    expect(service.availableHeight()).toBe(700);
  });

  it('does nothing on a server', () => {
    TestBed.resetTestingModule();
    expect(start('server').availableHeight()).toBe(0);
  });
});
