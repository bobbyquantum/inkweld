import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Project } from '@inkweld/index';
import { SetupService } from '@services/core/setup.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { MediaSyncService } from '@services/local/media-sync.service';
import { CoverSourceService } from '@services/project/cover-source.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createCoverSourceMock } from '../../../testing/cover-source.mock';
import { photoBytes, photoFile } from '../../../testing/photo';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { BookCoverService } from './book-cover.service';

const OLDER =
  "The live cover couldn't be drawn on this device, so a stored picture was used, which may be out of date";
const MISSING = "The cover image isn't on this device, so it was left out";

describe('BookCoverService', () => {
  let service: BookCoverService;
  let coverSource: ReturnType<typeof createCoverSourceMock>;
  let mode: string;
  let onDevice: Record<string, Blob>;
  let onServer: Record<string, Blob>;
  let warnings: string[];

  const project = signal<Partial<Project> | undefined>(undefined);
  const coverMediaId = signal<string | undefined>(undefined);
  const image = (name: string) => new Blob([name], { type: 'image/jpeg' });

  beforeEach(() => {
    coverSource = createCoverSourceMock();
    mode = 'server';
    onDevice = {};
    onServer = {};
    warnings = [];
    project.set({ username: 'alice', slug: 'novel' });
    coverMediaId.set(undefined);

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        {
          provide: ProjectStateService,
          useValue: { project, coverMediaId },
        },
        { provide: CoverSourceService, useValue: coverSource },
        { provide: SetupService, useValue: { getMode: () => mode } },
        {
          provide: LocalStorageService,
          useValue: {
            getMedia: (key: string, id: string) =>
              Promise.resolve(onDevice[`${key}/${id}`] ?? null),
          },
        },
        {
          provide: MediaSyncService,
          useValue: {
            fetchMissingMediaById: vi.fn((key: string, id: string) => {
              const path = `${key}/${id}`;
              if (!(path in onServer)) return Promise.resolve(false);
              onDevice[path] = onServer[path];
              return Promise.resolve(true);
            }),
          },
        },
      ],
    });
    service = TestBed.inject(BookCoverService);
  });

  const cover = (chosen?: string) => service.load(warnings, chosen);

  it('finds nothing without a project', async () => {
    project.set(undefined);
    expect(await cover('art.png')).toBeNull();
    expect(warnings).toEqual([]);
  });

  it('finds nothing, and says nothing, for a project without a cover', async () => {
    expect(await cover()).toBeNull();
    expect(warnings).toEqual([]);
  });

  it('draws a live cover afresh before it takes any other', async () => {
    const live = image('live');
    coverSource.freshCoverBlob.mockResolvedValue(live);
    coverMediaId.set('cover-1');
    onDevice['alice/novel/art'] = image('chosen');
    onDevice['alice/novel/cover-1'] = image('stored');

    expect(await cover('art.png')).toBe(live);
    expect(warnings).toEqual([]);
  });

  it('takes the image chosen in the plan before the stored cover', async () => {
    coverMediaId.set('cover-1');
    onDevice['alice/novel/cover-1'] = image('stored');
    const chosen = (onServer['alice/novel/art'] = image('chosen'));

    expect(await cover('art.png')).toBe(chosen);
    expect(await cover('gone.png')).toBe(onDevice['alice/novel/cover-1']);
    expect(warnings).toEqual([]);
  });

  it('says that the chosen image is missing if there is no other', async () => {
    expect(await cover('gone.png')).toBeNull();
    expect(warnings).toEqual([MISSING]);
  });

  it('takes the stored cover that the contents of the project name', async () => {
    coverMediaId.set('cover-2');
    project.update(p => ({ ...p, coverImage: 'cover-1.jpg' }));
    onDevice['alice/novel/cover-1'] = image('older');
    const stored = (onDevice['alice/novel/cover-2'] = image('stored'));

    expect(await cover()).toBe(stored);
    expect(warnings).toEqual([]);
  });

  it('leaves out what a camera wrote in a stored cover', async () => {
    coverMediaId.set('cover-1');
    onDevice['alice/novel/cover-1'] = photoFile('IMG_1.JPG', {
      orientation: 1,
      after: 'film',
    });

    const stored = await cover();
    expect([...new Uint8Array(await stored!.arrayBuffer())]).toEqual(
      photoBytes()
    );
  });

  it("takes the one of the project's record otherwise", async () => {
    project.update(p => ({ ...p, coverImage: 'cover-1.jpg' }));
    const stored = (onDevice['alice/novel/cover-1'] = image('stored'));

    expect(await cover()).toBe(stored);
  });

  it('leaves out a removed cover that the record still names', async () => {
    coverMediaId.set('');
    project.update(p => ({ ...p, coverImage: 'cover-1.jpg' }));
    onDevice['alice/novel/cover-1'] = image('removed');

    expect(await cover()).toBeNull();
    expect(warnings).toEqual([]);
  });

  it('fetches a stored cover that this device does not have yet', async () => {
    coverMediaId.set('cover-2');
    project.update(p => ({ ...p, coverImage: 'cover-1.jpg' }));
    onDevice['alice/novel/cover-1'] = image('older');
    const stored = (onServer['alice/novel/cover-2'] = image('stored'));

    expect(await cover()).toBe(stored);
    expect(warnings).toEqual([]);
  });

  it.each(['local', 'cloud'])('asks no server in %s mode', async other => {
    mode = other;
    coverMediaId.set('cover-1');
    onServer['alice/novel/cover-1'] = image('stored');

    expect(await cover()).toBeNull();
    expect(warnings).toEqual([MISSING]);
  });

  describe('when the live cover could not be drawn', () => {
    beforeEach(() => {
      coverSource.source.set({
        type: 'canvas',
        elementId: 'canvas-1',
        frameId: 'F1',
      });
      coverSource.lastError.set('image-missing');
    });

    it('says that the stored one may be out of date', async () => {
      coverMediaId.set('cover-1');
      const stored = (onServer['alice/novel/cover-1'] = image('stored'));

      expect(await cover()).toBe(stored);
      expect(warnings).toEqual([OLDER]);
    });

    it('takes its stored picture before the image chosen in the plan', async () => {
      coverMediaId.set('cover-1');
      onDevice['alice/novel/art'] = image('chosen');
      const stored = (onDevice['alice/novel/cover-1'] = image('stored'));

      expect(await cover('art.png')).toBe(stored);
      coverMediaId.set(undefined);
      expect(await cover('art.png')).toBe(onDevice['alice/novel/art']);
    });

    it('says that the cover was left out if none was stored', async () => {
      expect(await cover()).toBeNull();
      expect(warnings).toEqual([MISSING]);
    });

    it('says nothing once the cover is not live any more', async () => {
      coverSource.source.set(undefined);
      coverMediaId.set('cover-1');
      onDevice['alice/novel/cover-1'] = image('stored');

      await cover();
      expect(warnings).toEqual([]);
    });
  });
});
