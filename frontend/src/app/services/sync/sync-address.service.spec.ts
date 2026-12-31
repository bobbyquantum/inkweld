import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PublicProjectContextService } from '@services/core/public-project-context.service';
import { ProjectActivationService } from '@services/local/project-activation.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SyncAddressService } from './sync-address.service';

describe('SyncAddressService', () => {
  const projectIdOf = vi.fn<ProjectActivationService['projectIdOf']>();
  const isPublic = signal(false);
  let service: SyncAddressService;

  beforeEach(() => {
    vi.resetAllMocks();
    isPublic.set(false);
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: ProjectActivationService, useValue: { projectIdOf } },
        {
          provide: PublicProjectContextService,
          useValue: { active: isPublic },
        },
      ],
    });
    service = TestBed.inject(SyncAddressService);
    projectIdOf.mockImplementation(key =>
      key === 'alice/novel' ? 'project-1' : undefined
    );
  });

  it.each([
    'alice:novel:elements',
    'alice:novel:chapter-1/',
    'alice:novel:a:b',
  ])('names the project that the copy of %s is of', documentId => {
    expect(service.socketUrl('ws://host', documentId)).toBe(
      `ws://host/api/v1/ws/yjs?projectId=project-1&documentId=${documentId}`
    );
  });

  it('names none while it is not known', () => {
    expect(service.socketUrl('ws://host', 'alice:other:elements')).toBe(
      'ws://host/api/v1/ws/yjs?documentId=alice:other:elements'
    );
  });

  it('names none for a visitor, who reads without a copy', () => {
    isPublic.set(true);
    expect(service.socketUrl('ws://host', 'alice:novel:elements')).toBe(
      'ws://host/api/v1/ws/yjs?documentId=alice:novel:elements'
    );
  });
});
