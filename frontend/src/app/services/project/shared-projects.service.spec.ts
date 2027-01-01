import 'fake-indexeddb/auto';

import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  type CollaboratedProject,
  CollaborationService,
  CollaboratorRole,
} from '@inkweld/index';
import { LoggerService } from '@services/core/logger.service';
import { StorageContextService } from '@services/core/storage-context.service';
import {
  asListed,
  ProjectCopiesService,
} from '@services/local/project-copies.service';
import { StorageService } from '@services/local/storage.service';
import { UserService } from '@services/user/user.service';
import { of, Subject, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SharedProjectsService } from './shared-projects.service';

function shared(slug: string): CollaboratedProject {
  return {
    projectId: `id-${slug}`,
    projectTitle: `The ${slug}`,
    projectSlug: slug,
    ownerUsername: 'owen',
    role: CollaboratorRole.Editor,
    acceptedAt: 1,
  };
}

const ATLAS = shared('atlas');
const DIARY = shared('diary');

describe('SharedProjectsService', () => {
  let service: SharedProjectsService;
  let username: ReturnType<typeof signal<string>>;
  /** By the id of a project: the address of its copy on this device. */
  let copies: ReturnType<typeof signal<Record<string, string>>>;
  let projectCopies: {
    asking: () => { owner: string; askedAt: string };
    follow: ReturnType<typeof vi.fn<ProjectCopiesService['follow']>>;
    addressNow: ProjectCopiesService['addressNow'];
    isMisplaced: ReturnType<typeof vi.fn<ProjectCopiesService['isMisplaced']>>;
  };
  let getCollaboratedProjects: ReturnType<typeof vi.fn>;
  let warn: ReturnType<typeof vi.fn>;
  let storage: StorageService;

  /** The app as it is after the page was loaded again. */
  const nextSession = () =>
    TestBed.runInInjectionContext(() => new SharedProjectsService());

  beforeEach(() => {
    username = signal('ada');
    copies = signal({});
    projectCopies = {
      asking: () => ({ owner: username(), askedAt: 'before' }),
      follow: vi.fn<ProjectCopiesService['follow']>().mockResolvedValue(true),
      addressNow: (_projectKey, projectId = '') => copies()[projectId],
      isMisplaced: vi
        .fn<ProjectCopiesService['isMisplaced']>()
        .mockReturnValue(false),
    };
    getCollaboratedProjects = vi.fn().mockReturnValue(of([ATLAS, DIARY]));
    warn = vi.fn();

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: CollaborationService,
          useValue: { getCollaboratedProjects },
        },
        { provide: LoggerService, useValue: { warn } },
        { provide: ProjectCopiesService, useValue: projectCopies },
        {
          provide: StorageContextService,
          useValue: { prefixDbName: (name: string) => `srv:ink:${name}` },
        },
        {
          provide: UserService,
          useValue: { currentUser: () => ({ username: username() }) },
        },
      ],
    });
    storage = TestBed.inject(StorageService);
    service = TestBed.inject(SharedProjectsService);
  });

  it('has nothing to show until something is known', async () => {
    await service.showKnown();

    expect(service.projects()).toEqual([]);
    expect(getCollaboratedProjects).not.toHaveBeenCalled();
  });

  it('shows what the server lists', async () => {
    await service.refresh();

    expect(service.projects()).toEqual([ATLAS, DIARY]);
  });

  it('knows the last list without the server, in the next session too', async () => {
    await service.refresh();
    getCollaboratedProjects.mockReturnValue(
      throwError(() => new Error('offline'))
    );

    const next = nextSession();
    await next.showKnown();

    expect(next.projects()).toEqual([ATLAS, DIARY]);
    expect(getCollaboratedProjects).toHaveBeenCalledOnce();
  });

  it('forgets what is not shared any more', async () => {
    await service.refresh();
    getCollaboratedProjects.mockReturnValue(of([DIARY]));
    await service.refresh();
    expect(service.projects()).toEqual([DIARY]);

    const next = nextSession();
    await next.showKnown();
    expect(next.projects()).toEqual([DIARY]);
  });

  it('shows them to nobody else who signs in here', async () => {
    await service.refresh();

    username.set('bea');
    expect(service.projects()).toEqual([]);
    await service.showKnown();
    expect(service.projects()).toEqual([]);

    username.set('ada');
    expect(service.projects()).toEqual([ATLAS, DIARY]);
  });

  it('files an answer under whoever asked, not under whoever is here by then', async () => {
    const answer = new Subject<CollaboratedProject[]>();
    getCollaboratedProjects.mockReturnValue(answer);

    const asking = service.refresh();
    username.set('bea');
    answer.next([ATLAS]);
    answer.complete();
    await asking;

    expect(service.projects()).toEqual([]);
    username.set('ada');
    expect(service.projects()).toEqual([ATLAS]);
  });

  it('keeps what is shown when the server gives no list', async () => {
    await service.refresh();
    getCollaboratedProjects.mockReturnValue(
      throwError(() => new Error('offline'))
    );

    await expect(service.refresh()).rejects.toThrow('offline');

    expect(service.projects()).toEqual([ATLAS, DIARY]);
    const next = nextSession();
    await next.showKnown();
    expect(next.projects()).toEqual([ATLAS, DIARY]);
  });

  it('lets the copies here follow before it shows the list', async () => {
    let moved = (): void => {};
    projectCopies.follow.mockReturnValue(
      new Promise(resolve => {
        moved = () => resolve(true);
      })
    );

    const asking = service.refresh();
    await vi.waitFor(() => {
      expect(projectCopies.follow).toHaveBeenCalledExactlyOnceWith({
        projects: [asListed(ATLAS), asListed(DIARY)],
        askedAt: 'before',
      });
    });
    expect(service.projects()).toEqual([]);

    moved();
    await asking;
    expect(service.projects()).toEqual([ATLAS, DIARY]);
  });

  it('does not put the stored list over a faster answer of the server', async () => {
    getCollaboratedProjects.mockReturnValue(of([ATLAS]));
    await service.refresh();
    getCollaboratedProjects.mockReturnValue(of([DIARY]));

    const next = nextSession();
    let giveStored = (): void => {};
    vi.spyOn(storage, 'get').mockReturnValue(
      new Promise(resolve => {
        giveStored = () => resolve({ username: 'ada', projects: [ATLAS] });
      })
    );
    const reading = next.showKnown();
    await next.refresh();
    giveStored();
    await reading;

    expect(next.projects()).toEqual([DIARY]);
  });

  it('reads the stored list only while it has none', async () => {
    await service.refresh();
    const read = vi.spyOn(storage, 'get');

    await service.showKnown();

    expect(read).not.toHaveBeenCalled();
  });

  it('does not let a slow answer undo a newer one', async () => {
    const slow = new Subject<CollaboratedProject[]>();
    getCollaboratedProjects.mockReturnValueOnce(slow);

    const first = service.refresh();
    await service.refresh();
    slow.next([shared('old')]);
    slow.complete();
    await first;

    expect(service.projects()).toEqual([ATLAS, DIARY]);
    const next = nextSession();
    await next.showKnown();
    expect(next.projects()).toEqual([ATLAS, DIARY]);
  });

  it('takes an earlier answer while the newer request has none', async () => {
    const never = new Subject<CollaboratedProject[]>();
    const first = new Subject<CollaboratedProject[]>();
    getCollaboratedProjects.mockReturnValueOnce(first);
    getCollaboratedProjects.mockReturnValueOnce(never);

    const asking = service.refresh();
    void service.refresh();
    first.next([ATLAS]);
    first.complete();
    await asking;

    expect(service.projects()).toEqual([ATLAS]);
  });

  describe('a project whose copy is at another address here', () => {
    beforeEach(async () => {
      await service.refresh();
    });

    it('is shown where its copy is, as soon as that moves', () => {
      copies.set({ [ATLAS.projectId]: 'owen/atlas' });
      expect(service.projects()).toEqual([ATLAS, DIARY]);

      copies.set({ [ATLAS.projectId]: 'olga/great-atlas' });
      expect(service.projects()).toEqual([
        { ...ATLAS, ownerUsername: 'olga', projectSlug: 'great-atlas' },
        DIARY,
      ]);
    });

    it('is shown where the server has it while its copy waits for a decision', () => {
      copies.set({ [ATLAS.projectId]: `owen/~${ATLAS.projectId}` });

      expect(service.projects()).toEqual([ATLAS, DIARY]);
    });

    it('is shown where the server has it while its copy can not follow', () => {
      projectCopies.isMisplaced.mockImplementation(key => key === 'owen/old');
      copies.set({ [ATLAS.projectId]: 'owen/old' });

      expect(service.projects()).toEqual([ATLAS, DIARY]);
    });
  });

  describe('in a browser that stores nothing', () => {
    it('shows the list for as long as the page is open', async () => {
      vi.spyOn(storage, 'put').mockRejectedValue(new Error('full'));

      await service.refresh();

      expect(service.projects()).toEqual([ATLAS, DIARY]);
      expect(warn).toHaveBeenCalledOnce();
    });

    it('does without what can not be read', async () => {
      await service.refresh();
      const next = nextSession();
      vi.spyOn(storage, 'get').mockRejectedValue(new Error('broken'));

      await next.showKnown();

      expect(next.projects()).toEqual([]);
      expect(warn).toHaveBeenCalledOnce();
    });

    it('does not ask for a database where there are none', async () => {
      const open = vi.spyOn(storage, 'initializeDatabase');
      storage.isAvailable.set(false);

      await service.showKnown();
      await service.refresh();

      expect(service.projects()).toEqual([ATLAS, DIARY]);
      expect(open).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    });
  });
});
