import { describe, expect, it, vi } from 'vitest';

// Guards the `_requestFocusFixup` wrapper in setup-vitest.ts. The two tests
// belong together: the first does what used to stop jsdom's frame loop, the
// second is the later test that would then wait for a frame forever.
describe('animation frames after a test with fake timers', () => {
  it('removes a focused element while timers are faked', () => {
    vi.useFakeTimers();
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    button.remove();
    expect(document.activeElement).toBe(document.body);
  });

  it('still runs animation frame callbacks', async () => {
    const onFrame = vi.fn();
    requestAnimationFrame(onFrame);
    await vi.waitFor(() => expect(onFrame).toHaveBeenCalled());
  });
});
