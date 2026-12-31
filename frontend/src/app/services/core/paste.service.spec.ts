import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  LocalStorageService,
  type MediaInfo,
} from '@services/local/local-storage.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { InsertImageService } from './insert-image.service';
import { PasteService } from './paste.service';

describe('PasteService', () => {
  let service: PasteService;
  const image = new Blob(['map'], { type: 'image/png' });
  const store = vi.fn<InsertImageService['store']>();
  const getMedia = vi.fn<LocalStorageService['getMedia']>();
  const listMedia = vi.fn<LocalStorageService['listMedia']>();
  const open = vi.fn();

  beforeEach(() => {
    vi.resetAllMocks();
    store.mockResolvedValue(true);
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        { provide: InsertImageService, useValue: { store } },
        { provide: LocalStorageService, useValue: { getMedia, listMedia } },
        { provide: MatSnackBar, useValue: { open } },
      ],
    });
    service = TestBed.inject(PasteService);
  });

  it('stores an image under a new id, with its name', async () => {
    const mediaId = await service.saveImage('alice/novel', image, 'map.png');

    expect(mediaId).toMatch(/^img-/);
    expect(store.mock.calls).toEqual([
      ['alice/novel', mediaId, image, 'map.png'],
    ]);
  });

  it('has no id for an image that the browser refuses', async () => {
    store.mockResolvedValue(false);
    await expect(service.saveImage('alice/novel', image)).resolves.toBeNull();
  });

  it('copies an image of another project, with its name', async () => {
    getMedia.mockResolvedValue(image);
    listMedia.mockResolvedValue([
      { mediaId: 'img-7', filename: 'atlas.png' } as MediaInfo,
      { mediaId: 'img-70', filename: 'other.png' } as MediaInfo,
    ]);

    const mediaId = await service.copyImage(
      'alice/novel',
      'bob/atlas',
      'img-7'
    );

    expect(getMedia).toHaveBeenCalledWith('bob/atlas', 'img-7');
    expect(mediaId).not.toBe('img-7');
    expect(store.mock.calls).toEqual([
      ['alice/novel', mediaId, image, 'atlas.png'],
    ]);
  });

  it('refuses to copy an image that is not on this device', async () => {
    getMedia.mockResolvedValue(null);

    await expect(
      service.copyImage('alice/novel', 'bob/atlas', 'img-7')
    ).rejects.toThrow("img-7 isn't on this device");
    expect(store).not.toHaveBeenCalled();
  });

  it.each([
    [1, "An image in the text couldn't be pasted. Insert it from its file."],
    [
      3,
      "3 images in the text couldn't be pasted. Insert them from their files.",
    ],
  ])('says that images were left out: %i', (count, message) => {
    service.sayImagesLeftOut(count);
    expect(open).toHaveBeenCalledWith(message, 'Dismiss', { duration: 8_000 });
  });

  it('says how much can be pasted at once', () => {
    service.sayTooLarge(700 * 1024, 512 * 1024);
    expect(open).toHaveBeenCalledWith(
      'This text is too large to paste at once (700 KB). ' +
        'Paste it in parts of up to 512 KB.',
      'Dismiss',
      { duration: 8_000 }
    );
  });
});
