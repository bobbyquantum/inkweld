import { TestBed } from '@angular/core/testing';
import type { TimelineEra } from '@models/timeline.model';
import { LoggerService } from '@services/core/logger.service';
import { SetupService } from '@services/core/setup.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { MediaSyncService } from '@services/local/media-sync.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EraImagesService } from './era-images.service';

const era = (id: string, imageUrl?: string): TimelineEra => ({
  id,
  name: id,
  start: { systemId: 's', units: ['1'] },
  end: { systemId: 's', units: ['2'] },
  color: '#000000',
  imageUrl,
});

describe('EraImagesService', () => {
  const storage = { getMediaUrl: vi.fn() };
  const sync = { downloadAllFromServer: vi.fn() };
  const logger = { warn: vi.fn() };
  let mode: string;
  let service: EraImagesService;

  beforeEach(() => {
    vi.resetAllMocks();
    mode = 'server';
    TestBed.configureTestingModule({
      providers: [
        EraImagesService,
        { provide: LocalStorageService, useValue: storage },
        { provide: MediaSyncService, useValue: sync },
        { provide: LoggerService, useValue: logger },
        { provide: SetupService, useValue: { getMode: () => mode } },
      ],
    });
    service = TestBed.inject(EraImagesService);
  });

  it('resolves stored images and skips eras without one', async () => {
    storage.getMediaUrl.mockResolvedValue('blob:a');
    await service.resolve('ann/book', [era('a', 'media:a'), era('b')]);
    expect([...service.urls()]).toEqual([['a', 'blob:a']]);
    await service.resolve('ann/book', [era('a')]);
    expect(service.urls().size).toBe(0);
  });

  it('pulls missing images from the server, once', async () => {
    storage.getMediaUrl.mockResolvedValueOnce(null).mockResolvedValue('blob:a');
    await service.resolve('ann/book', [era('a', 'media:a')]);
    expect(sync.downloadAllFromServer).toHaveBeenCalledWith('ann/book');
    expect(service.urls().get('a')).toBe('blob:a');
    storage.getMediaUrl.mockResolvedValue(null);
    await service.resolve('ann/book', [era('a', 'media:a')]);
    expect(sync.downloadAllFromServer).toHaveBeenCalledTimes(1);
  });

  it('has no server to ask in local mode', async () => {
    mode = 'local';
    storage.getMediaUrl.mockRejectedValue(new Error('gone'));
    await service.resolve('ann/book', [era('a', 'media:a')]);
    expect(sync.downloadAllFromServer).not.toHaveBeenCalled();
    expect(service.urls().size).toBe(0);
  });

  it('shows eras without images when the server fails', async () => {
    storage.getMediaUrl.mockResolvedValue(null);
    sync.downloadAllFromServer.mockRejectedValue(new Error('offline'));
    await service.resolve('ann/book', [era('a', 'media:a')]);
    expect(logger.warn).toHaveBeenCalled();
    expect(service.urls().size).toBe(0);
  });

  it('lets the newest request win', async () => {
    let finish: (url: string) => void = () => undefined;
    storage.getMediaUrl.mockReturnValueOnce(
      new Promise<string>(resolve => (finish = resolve))
    );
    const slow = service.resolve('ann/book', [era('a', 'media:a')]);
    await service.resolve('ann/book', []);
    finish('blob:late');
    await slow;
    expect(service.urls().size).toBe(0);
  });
});
