import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { BackgroundSceneService } from '@services/core/background-scene.service';
import { LoggerService } from '@services/core/logger.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AnimatedBackdropComponent } from './animated-backdrop.component';

const SCENE = 'assets/backgrounds/foundry.svg';
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g id="cog"/></svg>';

describe('AnimatedBackdropComponent', () => {
  let fixture: ComponentFixture<AnimatedBackdropComponent>;
  let scenes: BackgroundSceneService;
  let reduced: boolean;
  let motionListeners: Set<() => void>;
  const debug = vi.fn();
  const fetchMock = vi.fn<typeof fetch>();
  const originalMatchMedia = window.matchMedia;

  const shown = () =>
    (fixture.nativeElement as HTMLElement).shadowRoot?.querySelector('svg') ??
    null;

  beforeEach(() => {
    reduced = false;
    motionListeners = new Set();
    debug.mockReset();
    fetchMock.mockReset();
    fetchMock.mockImplementation(() => Promise.resolve(new Response(SVG)));
    vi.stubGlobal('fetch', fetchMock);
    window.matchMedia = vi.fn().mockImplementation(() => ({
      get matches() {
        return reduced;
      },
      addEventListener: (_: string, listener: () => void) =>
        motionListeners.add(listener),
      removeEventListener: (_: string, listener: () => void) =>
        motionListeners.delete(listener),
    }));

    TestBed.configureTestingModule({
      imports: [AnimatedBackdropComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: LoggerService, useValue: { debug } },
      ],
    });
    scenes = TestBed.inject(BackgroundSceneService);
    fixture = TestBed.createComponent(AnimatedBackdropComponent);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.matchMedia = originalMatchMedia;
  });

  it('loads nothing for a still background', async () => {
    await fixture.whenStable();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(shown()).toBeNull();
  });

  it('plays the scene of the current background, filling the page', async () => {
    scenes.url.set(SCENE);
    await fixture.whenStable();

    await vi.waitFor(() => expect(shown()).not.toBeNull());
    expect(fetchMock.mock.calls[0][0]).toBe(SCENE);
    expect(shown()?.getAttribute('width')).toBe('100%');
    expect(shown()?.getAttribute('height')).toBe('100%');
  });

  it('removes the scene when the background becomes a still one', async () => {
    scenes.url.set(SCENE);
    await fixture.whenStable();
    await vi.waitFor(() => expect(shown()).not.toBeNull());

    scenes.url.set(null);
    await fixture.whenStable();

    expect(shown()).toBeNull();
    expect(motionListeners.size).toBe(0);
  });

  it("uses the page's own scene instead of the app's", async () => {
    scenes.url.set(SCENE);
    fixture.componentRef.setInput('scene', null);
    await fixture.whenStable();
    expect(fetchMock).not.toHaveBeenCalled();

    fixture.componentRef.setInput('scene', 'assets/backgrounds/ink.svg');
    await fixture.whenStable();
    expect(fetchMock.mock.calls.map(call => call[0])).toEqual([
      'assets/backgrounds/ink.svg',
    ]);
  });

  it('follows the reduced motion setting, also when it changes', async () => {
    reduced = true;
    scenes.url.set(SCENE);
    await fixture.whenStable();
    expect(fetchMock).not.toHaveBeenCalled();

    reduced = false;
    motionListeners.forEach(listener => listener());
    await vi.waitFor(() => expect(shown()).not.toBeNull());

    reduced = true;
    motionListeners.forEach(listener => listener());
    expect(shown()).toBeNull();
  });

  it.each([
    ['a failed request', () => Promise.reject(new Error('offline'))],
    [
      'a missing file',
      () => Promise.resolve(new Response('', { status: 404 })),
    ],
    [
      'a page in place of the file',
      () =>
        Promise.resolve(
          new Response('<html xmlns="http://www.w3.org/1999/xhtml"></html>')
        ),
    ],
  ])('keeps the still frame after %s', async (_, answer) => {
    fetchMock.mockImplementation(answer);
    scenes.url.set(SCENE);
    await fixture.whenStable();

    await vi.waitFor(() => expect(debug).toHaveBeenCalledOnce());
    expect(shown()).toBeNull();
  });

  it('ignores a scene that arrives after another was chosen', async () => {
    let answerFirst: (response: Response) => void = () => {};
    fetchMock.mockImplementationOnce(
      () => new Promise(resolve => (answerFirst = resolve))
    );
    scenes.url.set(SCENE);
    await fixture.whenStable();
    scenes.url.set(null);
    await fixture.whenStable();

    answerFirst(new Response(SVG));
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(shown()).toBeNull();
    expect(debug).not.toHaveBeenCalled();
  });
});
