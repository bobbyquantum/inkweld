import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppComponent } from './app.component';
import { StorageBlockedComponent } from './components/storage-blocked/storage-blocked.component';
import { PROTOCOL_MARKER_KEY } from './services/core/protocol-marker';
import { LAST_SAVES_MS, startApp } from './start-app';

const mocks = {
  bootstrapApplication: vi.fn(),
  createApplication: vi.fn(),
};

describe('startApp', () => {
  const setInput = vi.fn();
  const bootstrap = vi.fn(() => ({ setInput }));
  const app = {
    injector: { get: () => ({ getTranslation: () => ({ title: 'x' }) }) },
    destroy: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.removeItem(PROTOCOL_MARKER_KEY);
    mocks.bootstrapApplication.mockResolvedValue(app);
    mocks.createApplication.mockResolvedValue({ bootstrap });
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.removeItem(PROTOCOL_MARKER_KEY);
    for (const host of document.querySelectorAll(
      'app-outdated-window, app-storage-blocked'
    )) {
      host.remove();
    }
  });

  it('starts nothing but a notice when the browser blocks its storage', async () => {
    const storage = vi
      .spyOn(globalThis, 'localStorage', 'get')
      .mockImplementation(() => {
        throw new DOMException('Access is denied', 'SecurityError');
      });
    await startApp(mocks);
    storage.mockRestore();
    expect(mocks.bootstrapApplication).not.toHaveBeenCalled();
    expect(bootstrap).toHaveBeenCalledWith(
      StorageBlockedComponent,
      document.querySelector('app-storage-blocked')
    );
  });

  it('starts nothing but the notice when a newer build has run', async () => {
    localStorage.setItem(PROTOCOL_MARKER_KEY, '99');
    await startApp(mocks);
    expect(mocks.bootstrapApplication).not.toHaveBeenCalled();
    expect(setInput).toHaveBeenCalledWith('reloaded', true);
  });

  it('replaces the running app once a newer build starts, after its last saves', async () => {
    vi.useFakeTimers();
    await startApp(mocks);
    expect(mocks.bootstrapApplication).toHaveBeenCalledWith(
      AppComponent,
      expect.anything()
    );
    expect(mocks.createApplication).not.toHaveBeenCalled();

    const field = document.createElement('input');
    const saved = vi.fn();
    field.addEventListener('blur', saved);
    document.body.append(field);
    field.focus();
    localStorage.setItem(PROTOCOL_MARKER_KEY, '99');
    globalThis.dispatchEvent(
      new StorageEvent('storage', { key: PROTOCOL_MARKER_KEY })
    );

    await vi.advanceTimersByTimeAsync(LAST_SAVES_MS - 1);
    expect(saved).toHaveBeenCalled();
    expect(setInput).toHaveBeenCalledWith('reloaded', false);
    expect(setInput).toHaveBeenLastCalledWith('saving', true);
    expect(app.destroy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(setInput).toHaveBeenLastCalledWith('saving', false);
    expect(app.destroy).toHaveBeenCalledTimes(1);
    field.remove();
  });

  it('takes the app down even if the notice fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.createApplication.mockRejectedValue(new Error('no'));
    await startApp(mocks);
    localStorage.setItem(PROTOCOL_MARKER_KEY, '99');
    globalThis.dispatchEvent(
      new StorageEvent('storage', { key: PROTOCOL_MARKER_KEY })
    );
    await vi.waitFor(() => expect(app.destroy).toHaveBeenCalled());
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});
