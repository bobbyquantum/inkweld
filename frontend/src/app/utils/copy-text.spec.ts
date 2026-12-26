import { type Clipboard as LegacyClipboard } from '@angular/cdk/clipboard';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { copyText } from './copy-text';

describe('copyText', () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const copy = vi.fn();
  const legacy = { copy } as unknown as LegacyClipboard;

  function setClipboard(value: unknown): void {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value,
    });
  }

  beforeEach(() => {
    copy.mockReset().mockReturnValue(true);
  });

  afterEach(() => {
    if (original) Object.defineProperty(navigator, 'clipboard', original);
    else Reflect.deleteProperty(navigator, 'clipboard');
  });

  it("uses the browser's clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    await copyText('a link', legacy);
    expect(writeText).toHaveBeenCalledWith('a link');
    expect(copy).not.toHaveBeenCalled();
  });

  it('copies on a page that has none, opened over plain http', async () => {
    setClipboard(undefined);
    await copyText('a link', legacy);
    expect(copy).toHaveBeenCalledWith('a link');
  });

  it('fails when the browser refuses', async () => {
    setClipboard(undefined);
    copy.mockReturnValue(false);
    await expect(copyText('a link', legacy)).rejects.toThrow('did not copy');
  });
});
