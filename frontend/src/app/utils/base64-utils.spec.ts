import { describe, expect, it } from 'vitest';

import { base64ToBlob, blobToDataUrl } from './base64-utils';

describe('base64ToBlob', () => {
  it('should convert raw base64 string to Blob with default PNG mime type', () => {
    const rawBase64 = btoa('hello world');
    const blob = base64ToBlob(rawBase64);
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('image/png');
  });

  it.each(['png', 'jpeg', 'gif', 'webp', 'svg+xml'])(
    'should read the image/%s mime type from a data URL',
    subtype => {
      const blob = base64ToBlob(`data:image/${subtype};base64,${btoa('data')}`);
      expect(blob).toBeInstanceOf(Blob);
      expect(blob.type).toBe(`image/${subtype}`);
    }
  );

  it('should handle data URL with charset parameter', () => {
    const base64 = btoa('text-data');
    const dataUrl = `data:text/plain;charset=utf-8;base64,${base64}`;
    const blob = base64ToBlob(dataUrl);
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('text/plain');
  });

  it('should handle empty-ish base64 string', () => {
    const base64 = btoa('');
    const blob = base64ToBlob(base64);
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.size).toBe(0);
  });

  it('should preserve binary content correctly', () => {
    const original = new Uint8Array([0, 128, 255, 64, 32]);
    let binaryString = '';
    for (let i = 0; i < original.length; i++) {
      binaryString += String.fromCodePoint(original[i]);
    }
    const base64 = btoa(binaryString);
    const blob = base64ToBlob(base64);

    const reader = new FileReader();
    return new Promise<void>(resolve => {
      reader.onloadend = () => {
        const result = new Uint8Array(reader.result as ArrayBuffer);
        expect(result).toEqual(original);
        resolve();
      };
      reader.readAsArrayBuffer(blob);
    });
  });
});

describe('blobToDataUrl', () => {
  it('round-trips through base64ToBlob', async () => {
    const dataUrl = await blobToDataUrl(
      new Blob(['hello'], { type: 'image/png' })
    );
    expect(dataUrl).toBe(`data:image/png;base64,${btoa('hello')}`);
    expect(await base64ToBlob(dataUrl).text()).toBe('hello');
  });
});
