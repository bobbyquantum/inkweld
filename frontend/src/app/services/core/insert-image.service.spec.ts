import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { LocalStorageService } from '@services/local/local-storage.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { photoBytes, photoFile } from '../../../testing/photo';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { InsertImageService } from './insert-image.service';
import { LoggerService } from './logger.service';

describe('InsertImageService', () => {
  let service: InsertImageService;
  const saveMedia = vi.fn();
  const open = vi.fn();
  const logError = vi.fn();

  beforeEach(() => {
    vi.resetAllMocks();
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        InsertImageService,
        { provide: LocalStorageService, useValue: { saveMedia } },
        { provide: MatSnackBar, useValue: { open } },
        { provide: LoggerService, useValue: { error: logError } },
      ],
    });
    service = TestBed.inject(InsertImageService);
  });

  it('stores an image under its name', async () => {
    const image = new Blob(['map']);

    await expect(
      service.store('alice/novel', 'img-1', image, 'map.png')
    ).resolves.toBe(true);
    expect(saveMedia).toHaveBeenCalledWith(
      'alice/novel',
      'img-1',
      image,
      'map.png'
    );
    expect(open).not.toHaveBeenCalled();
  });

  it('stores a photo without what the camera wrote in it', async () => {
    const photo = photoFile('IMG_1.JPG', { orientation: 1, after: 'film' });
    await service.store('alice/novel', 'img-1', photo, 'IMG_1.JPG');

    const stored = saveMedia.mock.calls[0][2] as Blob;
    expect([...new Uint8Array(await stored.arrayBuffer())]).toEqual(
      photoBytes()
    );
    expect(stored.type).toBe('image/jpeg');
  });

  it('says that the browser refuses an image', async () => {
    const reason = new DOMException('The disk is full', 'QuotaExceededError');
    saveMedia.mockRejectedValue(reason);

    await expect(
      service.store('alice/novel', 'img-1', new Blob(['map']))
    ).resolves.toBe(false);
    expect(open).toHaveBeenCalledWith(
      "This browser couldn't store the image, so it wasn't added.",
      'Dismiss',
      { duration: 8_000 }
    );
    expect(logError.mock.calls[0]).toContain(reason);
  });

  it('should increment triggerCount when trigger is called', () => {
    expect(service.triggerCount()).toBe(0);

    service.trigger();
    expect(service.triggerCount()).toBe(1);

    service.trigger();
    expect(service.triggerCount()).toBe(2);

    service.trigger();
    expect(service.triggerCount()).toBe(3);
  });
});
