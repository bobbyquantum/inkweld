import 'fake-indexeddb/auto';

import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  type CollaboratedProject,
  CollaborationService,
  type Project,
  ProjectsService,
} from '@inkweld/index';
import { NEVER, of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { elementsPath, projectFolder } from '../cloud-sync/cloud-sync-layout';
import { CloudSyncStateService } from '../cloud-sync/cloud-sync-state.service';
import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { StorageContextService } from '../core/storage-context.service';
import { DocumentSyncStateService } from '../sync/document-sync-state.service';
import { LeftCopiesService } from '../sync/left-copies.service';
import { UserService } from '../user/user.service';
import { addressKey, asideKey } from './copy-plan';
import { DocumentStorageService } from './document-storage.service';
import { LocalProjectService } from './local-project.service';
import { LocalProjectDataService } from './local-project-data.service';
import { ProjectActivationService } from './project-activation.service';
import { projectCacheConfig } from './project-cache';
import {
  CopyGoneError,
  type CopyMoving,
  type NewAddress,
  ProjectCopiesService,
} from './project-copies.service';
import { ProjectSyncService } from './project-sync.service';
import { StorageService } from './storage.service';

describe('ProjectCopiesService', () => {
  const ROAD = 'ada/road';
  const PATH = 'ada/path';

  let mode: 'server' | 'local' | 'cloud';
  let service: ProjectCopiesService;
  let activation: ProjectActivationService;
  let documents: DocumentStorageService;
  let projectSync: ProjectSyncService;
  let storage: StorageService;
  let storageContext: StorageContextService;
  let moves: NewAddress[];

  const listUserProjects = vi.fn<ProjectsService['listUserProjects']>();
  const getProject = vi.fn<ProjectsService['getProject']>();
  const getCollaboratedProjects =
    vi.fn<CollaborationService['getCollaboratedProjects']>();
  const clearForNewProject =
    vi.fn<LocalProjectDataService['clearForNewProject']>();
  const close = vi.fn<LocalProjectDataService['close']>();
  const removeDeleted = vi.fn<LocalProjectDataService['removeDeleted']>();
  const judge = vi.fn<LeftCopiesService['judge']>();
  const isKnownAsSent = vi.fn<LeftCopiesService['isKnownAsSent']>();
  const warn = vi.fn<LoggerService['warn']>();

  /** Everything happens a second after what was before. */
  function later(): string {
    vi.setSystemTime(Date.now() + 1000);
    return new Date().toISOString();
  }

  function project(id: string, projectKey: string): Project {
    const [username, slug] = projectKey.split('/');
    return { id, username, slug, title: `Title of ${id}` } as Project;
  }

  /** All of Ada's projects, as the server lists them. */
  function list(...projects: Project[]) {
    return { projects, owner: 'ada', askedAt: later() };
  }

  function documentName(projectKey: string, id = 'chapter'): string {
    const documentId = `${projectKey.replace('/', ':')}:${id}`;
    return storageContext.prefixDocumentId(documentId);
  }

  function openChapter(projectKey: string): Y.Doc {
    const doc = new Y.Doc();
    documents.open(documentName(projectKey), doc);
    return doc;
  }

  async function write(projectKey: string, text: string): Promise<void> {
    const doc = new Y.Doc();
    await documents.use(documentName(projectKey), doc, async stored => {
      doc.getText('text').insert(0, text);
      await stored.flush();
    });
  }

  async function textOf(projectKey: string): Promise<string | null> {
    if (!(await documents.isStored(documentName(projectKey)))) return null;
    const doc = new Y.Doc();
    return documents.use(documentName(projectKey), doc, () =>
      doc.getText('text').toJSON()
    );
  }

  /** This device has a copy of a project, with a chapter in it. */
  async function putCopy(
    projectKey: string,
    id?: string,
    text = `text of ${id}`
  ): Promise<void> {
    later();
    await activation.activate(projectKey, id);
    await write(projectKey, text);
  }

  /** The addresses of the copies here, with the ids of their projects. */
  function here(): Record<string, string | undefined> {
    return Object.fromEntries(
      activation.copies().map(copy => [copy.projectKey, copy.projectId])
    );
  }

  /** What another window of the app does with the copies. */
  async function inAnotherWindow(
    change: (other: ProjectActivationService) => Promise<void>
  ): Promise<void> {
    const other = TestBed.runInInjectionContext(
      () => new ProjectActivationService()
    );
    await other.initialize();
    await change(other);
  }

  /** Another window moves a copy to another address. */
  function moveElsewhere(
    from: string,
    to: string,
    projectId?: string
  ): Promise<void> {
    return inAnotherWindow(async other => {
      await other.activateMoved(from, to, { projectId });
      await other.noteArrived(to);
      await other.deactivate(from);
    });
  }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 9, 1) });
    vi.resetAllMocks();
    isKnownAsSent.mockResolvedValue(true);
    localStorage.clear();
    sessionStorage.clear();
    mode = 'server';
    removeDeleted.mockResolvedValue(undefined);
    clearForNewProject.mockResolvedValue(undefined);
    close.mockResolvedValue(undefined);

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: SetupService,
          useValue: {
            getMode: () => mode,
            getLocalUserProfile: () => ({ username: 'ada', name: 'Ada' }),
          },
        },
        {
          provide: ProjectsService,
          useValue: { listUserProjects, getProject },
        },
        {
          provide: CollaborationService,
          useValue: { getCollaboratedProjects },
        },
        {
          provide: UserService,
          useValue: { currentUser: () => ({ username: 'ada' }) },
        },
        {
          provide: LocalProjectDataService,
          useValue: { clearForNewProject, close, removeDeleted },
        },
        { provide: LeftCopiesService, useValue: { judge, isKnownAsSent } },
        {
          provide: LoggerService,
          useValue: { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() },
        },
      ],
    });
    storageContext = TestBed.inject(StorageContextService);
    const { id } = storageContext.addServerConfig('https://ink.example');
    storageContext.switchToConfig(id);
    storage = TestBed.inject(StorageService);
    documents = TestBed.inject(DocumentStorageService);
    projectSync = TestBed.inject(ProjectSyncService);
    activation = TestBed.inject(ProjectActivationService);
    await activation.initialize();
    service = TestBed.inject(ProjectCopiesService);
    moves = [];
    service.moves$.subscribe(({ from, to }) => moves.push({ from, to }));
  });

  afterEach(async () => {
    storage.closeAll();
    vi.restoreAllMocks();
    vi.useRealTimers();
    await Promise.all(
      (await indexedDB.databases()).map(
        ({ name }) =>
          new Promise<void>(resolve => {
            const request = indexedDB.deleteDatabase(name!);
            request.onsuccess = () => resolve();
            request.onblocked = () => resolve();
          })
      )
    );
  });

  describe('when the server lists a project at another address', () => {
    it('moves the copy there, with all that is noted about it', async () => {
      const syncState = TestBed.inject(DocumentSyncStateService);
      await putCopy(ROAD, 'p1');
      await write(ROAD, 'A ');
      await syncState.noteEdit('ada:road:chapter', later());
      await projectSync.markPendingMetadata(ROAD, { title: 'New' });

      await expect(service.follow(list(project('p1', PATH)))).resolves.toBe(
        true
      );

      expect(here()).toEqual({ [PATH]: 'p1' });
      expect(await textOf(PATH)).toBe('A text of p1');
      expect(await textOf(ROAD)).toBeNull();
      expect(await syncState.get('ada:path:chapter')).not.toBeNull();
      expect(await syncState.get('ada:road:chapter')).toBeNull();
      await expect(projectSync.readStored(PATH)).resolves.toMatchObject({
        pendingMetadata: { title: 'New' },
        // The server refused what was written since it moved the project
        contentPending: true,
      });
      expect(moves).toEqual([{ from: ROAD, to: PATH }]);
      // Else a page that was left would keep some of it open at the old one
      expect(close).toHaveBeenCalledExactlyOnceWith('ada', 'road');
    });

    it('tells whoever shows the copy before it goes, and when it is there', async () => {
      await putCopy(ROAD, 'p1');
      const seen: [string | null, Promise<string | null>][] = [];
      service.moves$.subscribe(({ to, done }: CopyMoving) => {
        const isHere = activation.isActivated(to) ? to : null;
        seen.push([isHere, done.then(() => textOf(to))]);
      });

      await service.follow(list(project('p1', PATH)));

      expect(seen).toHaveLength(1);
      expect(seen[0][0]).toBe(PATH);
      await expect(seen[0][1]).resolves.toBe('text of p1');
    });

    it('goes on with a chapter that is open', async () => {
      await putCopy(ROAD, 'p1');
      const doc = openChapter(ROAD);

      await service.follow(list(project('p1', PATH)));
      doc.getText('text').insert(0, 'More ');
      await documents.storeAll();

      expect(await textOf(PATH)).toBe('More text of p1');
      expect(await textOf(ROAD)).toBeNull();
    });

    it('keeps it out of a new project at the old address', async () => {
      await putCopy(ROAD, 'p1');

      await service.follow(list(project('p1', PATH), project('p2', ROAD)));

      expect(here()).toEqual({ [PATH]: 'p1' });
      expect(await textOf(ROAD)).toBeNull();
    });

    it('exchanges two copies whose projects have changed places', async () => {
      await putCopy(ROAD, 'p1');
      await putCopy(PATH, 'p2');

      await service.follow(list(project('p1', PATH), project('p2', ROAD)));

      expect(here()).toEqual({ [ROAD]: 'p2', [PATH]: 'p1' });
      expect(await textOf(ROAD)).toBe('text of p2');
      expect(await textOf(PATH)).toBe('text of p1');
      expect(service.asideCopies()).toEqual([]);
      expect(judge).not.toHaveBeenCalled();
    });

    it('says where a copy is that moved, also on its way', async () => {
      await putCopy(ROAD, 'p1');
      expect(service.projectIdAt(ROAD)).toBe('p1');
      expect(service.addressNow(ROAD, 'p1')).toBe(ROAD);
      service.moves$.subscribe(() => {
        expect(activation.isActivated(ROAD)).toBe(true);
        expect(service.addressNow(ROAD, 'p1')).toBe(PATH);
      });

      await service.follow(list(project('p1', PATH)));

      expect(service.addressNow(ROAD, 'p1')).toBe(PATH);
      expect(service.addressNow(ROAD, 'gone')).toBeUndefined();
      // As long as nobody knows what it is a copy of
      expect(service.addressNow(ROAD)).toBe(ROAD);
    });

    it('names the last address at once when a copy only steps aside', async () => {
      await putCopy(ROAD, 'p1');
      await putCopy(PATH, 'p2');
      const texts: Promise<string | null>[] = [];
      const goals: (string | undefined)[] = [];
      service.moves$.subscribe(({ from, goal, done }) => {
        goals.push(goal);
        if (from === PATH) texts.push(done.then(() => textOf(goal!)));
      });

      await service.follow(list(project('p1', PATH), project('p2', ROAD)));

      expect(moves).toEqual([
        { from: PATH, to: asideKey(PATH, 'p2') },
        { from: ROAD, to: PATH },
        { from: asideKey(PATH, 'p2'), to: ROAD },
      ]);
      expect(goals).toEqual([ROAD, undefined, undefined]);
      expect(texts).toHaveLength(1);
      await expect(texts[0]).resolves.toBe('text of p2');
    });

    it('says which copy can not follow, until it does', async () => {
      await putCopy(ROAD, 'p1');
      // A project that only this device has
      await putCopy(PATH);
      await projectSync.markPendingCreation(PATH, {
        title: 'Path',
        slug: 'path',
      });
      const listed = () => list(project('p1', PATH), project('p2', ROAD));

      await expect(service.follow(listed())).resolves.toBe(true);
      expect(here()).toEqual({ [ROAD]: 'p1', [PATH]: undefined });
      expect(service.isMisplaced(ROAD)).toBe(true);
      expect(service.isMisplaced(PATH)).toBe(false);
      expect(service.has(PATH)).toBe(true);
      expect(service.has(PATH, 'p1')).toBe(false);
      // Says nothing about it
      await service.follow({ projects: [], askedAt: later() });
      expect(service.isMisplaced(ROAD)).toBe(true);

      await activation.deactivate(PATH);
      await service.follow(listed());
      expect(service.has(PATH, 'p1')).toBe(true);
      expect(service.isMisplaced(ROAD)).toBe(false);
    });

    it('joins it with a copy that is there already', async () => {
      await putCopy(ROAD, 'p1', 'older ');
      await putCopy(PATH, 'p1', 'newer ');

      await service.follow(list(project('p1', PATH)));

      expect(here()).toEqual({ [PATH]: 'p1' });
      expect((await textOf(PATH))?.length).toBe('older newer '.length);
      expect(clearForNewProject).not.toHaveBeenCalled();
    });

    it('first removes what an earlier project left at the new address', async () => {
      await putCopy(ROAD, 'p1');
      clearForNewProject.mockImplementation(async () => {
        expect(await textOf(ROAD)).toBe('text of p1');
      });

      await service.follow(list(project('p1', PATH)));

      expect(clearForNewProject).toHaveBeenCalledExactlyOnceWith('ada', 'path');
      expect(await textOf(PATH)).toBe('text of p1');
    });

    it('leaves a copy alone that is newer than the list', async () => {
      const older = list(project('p1', PATH));
      await putCopy(ROAD, 'p1');

      await expect(service.follow(older)).resolves.toBe(true);

      expect(here()).toEqual({ [ROAD]: 'p1' });
    });

    it('has nothing to do without a server', async () => {
      await putCopy(ROAD, 'p1');
      mode = 'local';

      await expect(service.follow(list())).resolves.toBe(true);
      await expect(service.check([ROAD])).resolves.toBe(true);
      await expect(service.checkAll()).resolves.toBe(true);
      await expect(service.locate(PATH)).resolves.toBeNull();

      expect(await textOf(ROAD)).toBe('text of p1');
      expect(listUserProjects).not.toHaveBeenCalled();
    });
  });

  describe('when a move does not get to its end', () => {
    it('goes on with the next list', async () => {
      await putCopy(ROAD, 'p1');
      const move = vi
        .spyOn(storageContext, 'moveProjectInContext')
        .mockResolvedValueOnce({ databasesMoved: 0, errors: ['disk is full'] });
      let done: Promise<void> | undefined;
      service.moves$.subscribe(moving => {
        done = moving.done;
      });

      await expect(service.follow(list(project('p1', PATH)))).resolves.toBe(
        false
      );
      // Whoever shows the copy hears that some of it is missing
      await expect(done).rejects.toThrow('disk is full');
      // What is written now goes to the new address already
      expect(here()).toEqual({ [ROAD]: 'p1', [PATH]: 'p1' });
      await write(PATH, 'More ');

      await expect(service.follow(list(project('p1', PATH)))).resolves.toBe(
        true
      );
      expect(move).toHaveBeenCalledTimes(2);
      expect(here()).toEqual({ [PATH]: 'p1' });
      const text = await textOf(PATH);
      expect(text).toContain('More ');
      expect(text).toContain('text of p1');
    });

    it('leaves the copies alone that would come after it', async () => {
      // The second needs the address of the first
      await putCopy(ROAD, 'p1');
      await putCopy('ada/new', 'p2');
      const moved = list(project('p1', PATH), project('p2', ROAD));
      vi.spyOn(storageContext, 'moveProjectInContext').mockRejectedValueOnce(
        new Error('disk is full')
      );

      await expect(service.follow(moved)).resolves.toBe(false);

      expect(here()['ada/new']).toBe('p2');
      expect(await textOf(ROAD)).toBe('text of p1');
    });

    it('moves nothing else before that is done', async () => {
      await putCopy(ROAD, 'p1');
      await putCopy('ada/new', 'p2');
      vi.spyOn(storageContext, 'moveProjectInContext').mockRejectedValue(
        new Error('disk is full')
      );
      await service.follow(list(project('p1', PATH), project('p2', 'ada/new')));

      await expect(
        service.follow(list(project('p1', PATH), project('p2', 'ada/newer')))
      ).resolves.toBe(false);

      expect(here()).toEqual({ [ROAD]: 'p1', [PATH]: 'p1', 'ada/new': 'p2' });
    });

    it('does not write into a profile that has become active meanwhile', async () => {
      await putCopy(ROAD, 'p1');
      const { id } = storageContext.getActiveConfig()!;
      const other = storageContext.addServerConfig('https://other.example');
      judge.mockImplementation(() => {
        storageContext.switchToConfig(other.id);
        return Promise.resolve(new Map());
      });

      await expect(service.follow(list())).resolves.toBe(false);

      storageContext.switchToConfig(id);
      await activation.reload();
      expect(here()).toEqual({ [ROAD]: 'p1' });
      expect(await textOf(ROAD)).toBe('text of p1');
    });

    it('is not begun again by a window that finds it done', async () => {
      await putCopy(ROAD, 'p1');
      await moveElsewhere(ROAD, PATH, 'p1');
      const doc = openChapter(ROAD);
      const move = vi.spyOn(storageContext, 'moveProjectInContext');

      await expect(service.follow(list(project('p1', PATH)))).resolves.toBe(
        true
      );

      expect(move).not.toHaveBeenCalled();
      expect(moves).toEqual([{ from: ROAD, to: PATH }]);
      expect(close).toHaveBeenCalledExactlyOnceWith('ada', 'road');
      // What is open here is stored at the new address from now on
      doc.getText('text').insert(0, 'More ');
      await documents.storeAll();
      expect(await textOf(PATH)).toContain('More ');
    });

    it.each([
      [
        'made room for another project',
        () => Promise.resolve(),
        (other: ProjectActivationService) => other.activate(ROAD, 'p2'),
      ],
      [
        'was joined with one that is there',
        () => putCopy(PATH, 'p1'),
        () => Promise.resolve(),
      ],
    ])('is noticed when the copy %s', async (_, before, after) => {
      await putCopy(ROAD, 'p1');
      await before();
      await moveElsewhere(ROAD, PATH, 'p1');
      later();
      await inAnotherWindow(after);

      await service.follow(list(project('p1', PATH), project('p2', ROAD)));

      expect(moves).toEqual([{ from: ROAD, to: PATH }]);
    });
  });

  describe('for a copy from before its project was noted', () => {
    const follow = () =>
      service.follow(list(project('p1', PATH), project('p2', ROAD)));

    it('goes by the project that its tree was synced with', async () => {
      await putCopy(ROAD);
      await TestBed.inject(DocumentSyncStateService).set({
        documentId: 'ada:road:elements',
        projectId: 'p1',
        serverRevision: 'r1',
        stateDigest: 'digest',
        syncedAt: later(),
      });

      await follow();

      expect(here()).toEqual({ [PATH]: 'p1' });
    });

    it('goes by what it was created as', async () => {
      await putCopy(ROAD);
      await projectSync.markPendingCreation(ROAD, {
        title: 'Road',
        slug: 'road',
      });
      await projectSync.clearPendingCreation(ROAD, 'p1');

      await follow();

      expect(here()).toEqual({ [PATH]: 'p1' });
    });

    it('goes by what the server last said about its address', async () => {
      await putCopy(ROAD);
      const db = await storage.initializeDatabase(
        projectCacheConfig(storageContext)
      );
      await storage.put(db, 'projects', project('p1', ROAD), ROAD);

      await follow();

      expect(here()).toEqual({ [PATH]: 'p1' });
    });

    it('takes the project at its address when nothing else is known', async () => {
      await putCopy(ROAD);

      await follow();

      expect(here()).toEqual({ [ROAD]: 'p2' });
    });

    it('passes over a trace of an earlier project at the address', async () => {
      await TestBed.inject(DocumentSyncStateService).set({
        documentId: 'ada:road:elements',
        projectId: 'p1',
        serverRevision: 'r1',
        stateDigest: 'digest',
        syncedAt: later(),
      });
      await putCopy(ROAD);

      await follow();

      expect(here()).toEqual({ [ROAD]: 'p2' });
    });

    it('takes none for one that the server never got', async () => {
      await putCopy(ROAD);
      await projectSync.markPendingCreation(ROAD, {
        title: 'Road',
        slug: 'road',
      });

      await follow();

      expect(here()).toEqual({ [ROAD]: undefined });
    });

    it('believes a server that says that the project was renamed', async () => {
      await putCopy(ROAD);

      await service.follow(list(project('p1', PATH)), {
        from: ROAD,
        to: PATH,
      });

      expect(here()).toEqual({ [PATH]: 'p1' });
    });

    it('can be told by whoever has opened it', async () => {
      await putCopy(ROAD);
      await expect(service.isOfAnother(ROAD, 'p1')).resolves.toBe(false);
      await expect(service.isOfAnother(ROAD, 'p2')).resolves.toBe(true);
      expect(here()).toEqual({ [ROAD]: 'p1' });

      await expect(service.isOfAnother(PATH, 'p2')).resolves.toBe(false);
      expect(here()).toEqual({ [ROAD]: 'p1' });
    });
  });

  describe('asking the server', () => {
    const shared = (id: string, projectKey: string) => {
      const { username, slug } = project(id, projectKey);
      return {
        projectId: id,
        ownerUsername: username,
        projectSlug: slug,
      } as CollaboratedProject;
    };

    beforeEach(() => {
      listUserProjects.mockReturnValue(
        of([project('p1', PATH)]) as unknown as ReturnType<
          typeof listUserProjects
        >
      );
      getCollaboratedProjects.mockReturnValue(
        of([shared('p7', 'bob/plan')]) as unknown as ReturnType<
          typeof getCollaboratedProjects
        >
      );
    });

    it('only asks about those who own the projects', async () => {
      await putCopy(ROAD, 'p1');
      await putCopy('bob/draft', 'p7');
      later();

      await expect(service.check([ROAD])).resolves.toBe(true);
      expect(here()).toEqual({ [PATH]: 'p1', 'bob/draft': 'p7' });
      expect(getCollaboratedProjects).not.toHaveBeenCalled();

      await expect(service.check(['bob/draft'])).resolves.toBe(true);
      expect(here()).toEqual({ [PATH]: 'p1', 'bob/plan': 'p7' });
      expect(listUserProjects).toHaveBeenCalledTimes(1);
    });

    it('asks about all of them at once', async () => {
      await putCopy(ROAD, 'p1');
      await putCopy('bob/draft', 'p7');
      later();

      await expect(service.checkAll()).resolves.toBe(true);

      expect(here()).toEqual({ [PATH]: 'p1', 'bob/plan': 'p7' });
    });

    it('asks nothing when there is no copy', async () => {
      await expect(service.checkAll()).resolves.toBe(true);

      expect(listUserProjects).not.toHaveBeenCalled();
      expect(getCollaboratedProjects).not.toHaveBeenCalled();
    });

    it('says so when some of them could not follow', async () => {
      await putCopy(ROAD, 'p1');
      await putCopy('bob/draft', 'p7');
      later();
      vi.spyOn(storageContext, 'moveProjectInContext').mockRejectedValueOnce(
        new Error('disk is full')
      );

      await expect(service.checkAll()).resolves.toBe(false);
    });

    it('sets nothing of somebody else aside that is no longer shared', async () => {
      await putCopy('bob/draft', 'p9');
      later();

      await expect(service.checkAll()).resolves.toBe(true);

      expect(here()).toEqual({ 'bob/draft': 'p9' });
    });

    it('takes a project into account that was just looked up', async () => {
      await putCopy('bob/draft', 'p9');
      later();

      await service.check(['bob/draft'], { found: project('p9', 'bob/new') });

      expect(here()).toEqual({ 'bob/new': 'p9' });
    });

    it('says that nothing is known without an answer', async () => {
      await putCopy(ROAD, 'p1');
      later();
      listUserProjects.mockReturnValue(throwError(() => new Error('offline')));

      await expect(service.check([ROAD])).resolves.toBe(false);

      expect(here()).toEqual({ [ROAD]: 'p1' });
      expect(warn).toHaveBeenCalledWith(
        'ProjectCopies',
        expect.stringContaining(ROAD),
        expect.any(Error)
      );
    });
  });

  describe('looking for the copy of a project', () => {
    const answer = (value: Project) =>
      of(value) as unknown as ReturnType<typeof getProject>;
    const refusal = (status: number, error?: object) =>
      throwError(() => new HttpErrorResponse({ status, error }));

    it('finds it at the old address, and brings it to the new one', async () => {
      await putCopy(ROAD, 'p1');
      later();
      getProject.mockReturnValue(answer(project('p1', PATH)));

      await expect(service.locate(PATH)).resolves.toBe(PATH);

      expect(getProject).toHaveBeenCalledExactlyOnceWith('ada', 'path');
      expect(await textOf(PATH)).toBe('text of p1');
    });

    it('goes on to the address that the server names', async () => {
      await putCopy(PATH, 'p1');
      later();
      getProject
        .mockReturnValueOnce(
          refusal(301, { username: 'ada', newSlug: 'path', renamed: true })
        )
        .mockReturnValueOnce(answer(project('p1', PATH)));

      await expect(service.locate(ROAD)).resolves.toBe(PATH);

      expect(getProject).toHaveBeenLastCalledWith('ada', 'path');
    });

    it.each([
      ['the server does not have the project', () => refusal(404)],
      [
        'the server refuses for another reason',
        () => refusal(409, { username: 'ada', newSlug: 'road' }),
      ],
      ['this device has no copy', () => answer(project('p9', PATH))],
    ])('finds nothing when %s', async (_, reply) => {
      await putCopy(ROAD, 'p1');
      later();
      getProject.mockReturnValue(reply());

      await expect(service.locate(PATH)).resolves.toBeNull();

      expect(getProject).toHaveBeenCalledOnce();
      expect(here()).toEqual({ [ROAD]: 'p1' });
    });

    it('does not keep somebody waiting for a server that is silent', async () => {
      vi.useFakeTimers();
      getProject.mockReturnValue(NEVER);
      const located = service.locate(PATH);

      await vi.advanceTimersByTimeAsync(5_000);

      await expect(located).resolves.toBeNull();
    });
  });

  describe('when the server does not have a project any more', () => {
    const ASIDE = asideKey(ROAD, 'p1');
    const aside = {
      projectKey: ROAD,
      title: 'The Road',
      reason: 'deleted' as const,
    };

    it('removes the copy when all of it was sent, and remembers the title', async () => {
      await putCopy(ROAD, 'p1');
      const db = await storage.initializeDatabase(
        projectCacheConfig(storageContext)
      );
      await storage.put(db, 'projects', project('p1', ROAD), ROAD);
      judge.mockResolvedValue(new Map([[ROAD, { aside, mayGo: true }]]));

      await expect(service.follow(list(project('p2', PATH)))).resolves.toBe(
        true
      );

      expect(judge).toHaveBeenCalledExactlyOnceWith(
        [{ projectId: 'p1', from: ROAD, to: ASIDE, reason: 'absent' }],
        'ada'
      );
      expect(removeDeleted).toHaveBeenCalledExactlyOnceWith('ada', 'road');
      await expect(service.cachedProjects(ROAD)).resolves.toEqual([]);
      expect(moves).toEqual([{ from: ROAD, to: ASIDE }]);
      expect(service.asideCopies()).toEqual([]);

      // The page that showed it loads anew, and then the bookshelf says it
      const next = TestBed.runInInjectionContext(
        () => new ProjectCopiesService()
      );
      expect(next.removedTitles()).toEqual(['The Road']);
      next.forgetRemoved();
      expect(next.removedTitles()).toEqual([]);
      expect(sessionStorage.getItem('inkweld-removed-copies')).toBe('[]');
    });

    it('keeps the copy when something is written before it has gone', async () => {
      await putCopy(ROAD, 'p1');
      judge.mockResolvedValue(new Map([[ROAD, { aside, mayGo: true }]]));
      isKnownAsSent.mockImplementation(() => {
        // The page that shows it closes first
        expect(moves).toEqual([{ from: ROAD, to: ASIDE }]);
        return Promise.resolve(false);
      });

      await expect(service.follow(list())).resolves.toBe(true);

      expect(removeDeleted).not.toHaveBeenCalled();
      expect(service.removedTitles()).toEqual([]);
      expect(service.asideCopies()).toEqual([
        expect.objectContaining({ projectKey: ASIDE, aside }),
      ]);
      expect(await textOf(ASIDE)).toBe('text of p1');
    });

    it('removes a copy that was set aside when the writer says so', async () => {
      await putCopy(ROAD, 'p1');
      judge.mockResolvedValue(new Map([[ROAD, { aside, mayGo: false }]]));
      await service.follow(list());
      const [copy] = service.asideCopies();

      await expect(service.removeAside(copy)).resolves.toBe(true);

      expect(removeDeleted).toHaveBeenCalledExactlyOnceWith('ada', '~p1');
    });

    it('does not remove a copy while another window makes a project of it', async () => {
      await putCopy(ROAD, 'p1');
      judge.mockResolvedValue(new Map([[ROAD, { aside, mayGo: false }]]));
      await service.follow(list());
      const [copy] = service.asideCopies();
      await inAnotherWindow(other =>
        other.activateMoved(ASIDE, ROAD, { projectId: 'p5' })
      );

      await expect(service.removeAside(copy)).resolves.toBe(false);

      expect(removeDeleted).not.toHaveBeenCalled();
    });

    it('sets the copy aside otherwise, where nobody gets into it', async () => {
      await putCopy(ROAD, 'p1');
      judge.mockResolvedValue(new Map([[ROAD, { aside, mayGo: false }]]));

      await expect(service.follow(list(project('p2', ROAD)))).resolves.toBe(
        true
      );

      expect(judge.mock.calls[0][0][0].reason).toBe('replaced');
      expect(service.asideCopies()).toEqual([
        expect.objectContaining({ projectKey: ASIDE, aside }),
      ]);
      expect(service.isSetAside(ROAD)).toBe(true);
      expect(service.isSetAside(PATH)).toBe(false);
      expect(activation.isActivated(ROAD)).toBe(false);
      expect(activation.isActivated(ASIDE)).toBe(false);
      expect(await textOf(ASIDE)).toBe('text of p1');
      expect(await textOf(ROAD)).toBeNull();
      // No server has to say whether something was left at that address
      expect(clearForNewProject).not.toHaveBeenCalled();
      expect(removeDeleted).not.toHaveBeenCalled();
      expect(service.removedTitles()).toEqual([]);
    });

    it('waits when it is not known what became of the project', async () => {
      await putCopy(ROAD, 'p1');
      await putCopy(PATH, 'p2');
      judge.mockRejectedValue(new Error('offline'));

      await expect(
        service.follow(list(project('p2', 'ada/new')))
      ).resolves.toBe(false);

      expect(here()).toEqual({ [ROAD]: 'p1', [PATH]: 'p2' });
    });

    it('brings the copy back when the server lists the project again', async () => {
      await putCopy(ROAD, 'p1');
      judge.mockResolvedValue(new Map([[ROAD, { aside, mayGo: false }]]));
      await service.follow(list());
      expect(service.isSetAside(ROAD)).toBe(true);

      await service.follow(list(project('p1', PATH)));

      expect(here()).toEqual({ [PATH]: 'p1' });
      expect(service.asideCopies()).toEqual([]);
      expect(await textOf(PATH)).toBe('text of p1');
    });

    it('brings the copy into a project that was made for it', async () => {
      await putCopy(ROAD, 'p1');
      judge.mockResolvedValue(new Map([[ROAD, { aside, mayGo: false }]]));
      await service.follow(list());
      const [copy] = service.asideCopies();

      await service.bringBack(copy, project('p5', ROAD));

      expect(here()).toEqual({ [ROAD]: 'p5' });
      expect(service.asideCopies()).toEqual([]);
      expect(await textOf(ROAD)).toBe('text of p1');
      await expect(projectSync.readStored(ROAD)).resolves.toMatchObject({
        contentPending: true,
      });
    });

    it('says that a copy has gone that another window removed', async () => {
      await putCopy(ROAD, 'p1');
      judge.mockResolvedValue(new Map([[ROAD, { aside, mayGo: false }]]));
      await service.follow(list());
      const [copy] = service.asideCopies();
      await inAnotherWindow(other => other.deactivate(ASIDE));

      await expect(
        service.bringBack(copy, project('p5', ROAD))
      ).rejects.toBeInstanceOf(CopyGoneError);

      expect(here()).toEqual({});
    });

    it('is content when another window has brought it to the project', async () => {
      await putCopy(ROAD, 'p1');
      judge.mockResolvedValue(new Map([[ROAD, { aside, mayGo: false }]]));
      await service.follow(list());
      const [copy] = service.asideCopies();
      await moveElsewhere(ASIDE, ROAD, 'p5');

      await service.bringBack(copy, project('p5', ROAD));

      expect(here()).toEqual({ [ROAD]: 'p5' });
    });

    it('says when a copy cannot be brought back, and tries it again', async () => {
      await putCopy(ROAD, 'p1');
      judge.mockResolvedValue(new Map([[ROAD, { aside, mayGo: false }]]));
      await service.follow(list());
      const [copy] = service.asideCopies();
      vi.spyOn(storageContext, 'moveProjectInContext').mockRejectedValueOnce(
        new Error('disk is full')
      );

      await expect(
        service.bringBack(copy, project('p5', ROAD))
      ).rejects.toThrow('disk is full');
      expect(await textOf(ASIDE)).toBe('text of p1');

      // The project is where the copy is meant to be, and yet something is left
      await expect(service.follow(list(project('p5', ROAD)))).resolves.toBe(
        true
      );
      expect(here()).toEqual({ [ROAD]: 'p5' });
      expect(await textOf(ROAD)).toBe('text of p1');
      expect(await textOf(ASIDE)).toBeNull();
    });
  });

  describe('in Cloud Sync', () => {
    const ROAD_2 = 'ada/road-2';
    const ASIDE = asideKey(ROAD, 'local-1');
    const aside = {
      projectKey: ROAD,
      title: 'The Road',
      reason: 'replaced' as const,
    };
    let cloudState: CloudSyncStateService;
    let localProjects: LocalProjectService;
    let road: Project;

    /** The addresses in the project list of this device, with their projects */
    const listed = () =>
      Object.fromEntries(
        localProjects.projects().map(p => [addressKey(p), p.id])
      );

    const refuseMoves = () =>
      vi
        .spyOn(storageContext, 'moveProjectInContext')
        .mockRejectedValueOnce(new Error('disk is full'));

    beforeEach(async () => {
      mode = 'cloud';
      const { id } = storageContext.addCloudConfig({
        provider: 'dropbox',
        accountId: 'account-1',
      });
      storageContext.switchToConfig(id);
      await activation.reload();
      cloudState = TestBed.inject(CloudSyncStateService);
      localProjects = TestBed.inject(LocalProjectService);
      road = project('local-1', ROAD);
      localProjects.importProjects([road]);
      await putCopy(ROAD, 'local-1');
      await cloudState.set({
        path: elementsPath('ada', 'road'),
        remoteVersion: '1',
        localDigest: 'digest',
        syncedAt: later(),
      });
    });

    it('moves a copy whose address another project has', async () => {
      await service.moveListed(road, ROAD_2);

      expect(listed()).toEqual({ [ROAD_2]: 'local-1' });
      expect(Object.keys(here())).toEqual([ROAD_2]);
      expect(await textOf(ROAD_2)).toBe('text of local-1');
      expect(await textOf(ROAD)).toBeNull();
      expect(moves).toEqual([{ from: ROAD, to: ROAD_2 }]);
      expect(close).toHaveBeenCalledExactlyOnceWith('ada', 'road');
      // What was noted there is not about the files of the other project
      const folder = projectFolder('ada', 'road');
      await expect(cloudState.listByPrefix(folder)).resolves.toEqual([]);
    });

    it('sets a copy aside, where it is not a project any more', async () => {
      await service.moveListed(road, ASIDE, aside);

      expect(listed()).toEqual({});
      expect(service.asideCopies()).toEqual([
        expect.objectContaining({ projectKey: ASIDE, aside }),
      ]);
      expect(await textOf(ASIDE)).toBe('text of local-1');
      expect(await textOf(ROAD)).toBeNull();
    });

    it('removes a copy, and remembers its title', async () => {
      const mayGo = vi.fn(() => {
        // The page that shows it closes first
        expect(moves).toEqual([{ from: ROAD, to: ASIDE }]);
        return Promise.resolve(true);
      });

      await service.removeListed(road, { aside, mayGo });

      expect(mayGo).toHaveBeenCalledOnce();
      expect(listed()).toEqual({});
      expect(removeDeleted).toHaveBeenCalledExactlyOnceWith('ada', 'road');
      expect(moves).toEqual([{ from: ROAD, to: ASIDE }]);
      expect(service.removedTitles()).toEqual(['The Road']);
      expect(service.asideCopies()).toEqual([]);
    });

    it('sets a copy aside in which something was written at the last moment', async () => {
      await service.removeListed(road, {
        aside,
        mayGo: () => Promise.resolve(false),
      });

      expect(listed()).toEqual({});
      expect(removeDeleted).not.toHaveBeenCalled();
      expect(service.removedTitles()).toEqual([]);
      expect(service.asideCopies()).toEqual([
        expect.objectContaining({ projectKey: ASIDE, aside }),
      ]);
      expect(await textOf(ASIDE)).toBe('text of local-1');
    });

    it('leaves another project alone that was made there meanwhile', async () => {
      localProjects.importProjects([project('local-2', ROAD)]);

      await service.moveListed(road, ROAD_2);
      await service.removeListed(road, {
        aside,
        mayGo: () => Promise.resolve(true),
      });

      expect(listed()).toEqual({ [ROAD]: 'local-2' });
      expect(await textOf(ROAD)).toBe('text of local-1');
      expect(moves).toEqual([]);
      expect(removeDeleted).not.toHaveBeenCalled();
    });

    it('goes on with a move that was cut short', async () => {
      refuseMoves();
      await expect(service.moveListed(road, ROAD_2)).rejects.toThrow(
        'disk is full'
      );
      // Nobody opens it at the old address, nor thinks that it was deleted
      expect(listed()).toEqual({ [ROAD_2]: 'local-1' });
      expect(await textOf(ROAD)).toBe('text of local-1');

      await expect(service.finishMoves()).resolves.toEqual(new Map());

      expect(Object.keys(here())).toEqual([ROAD_2]);
      expect(await textOf(ROAD_2)).toBe('text of local-1');
      expect(await textOf(ROAD)).toBeNull();
    });

    it('says which addresses are not complete as long as it cannot', async () => {
      refuseMoves();
      await expect(service.moveListed(road, ROAD_2)).rejects.toThrow();
      refuseMoves();

      const unfinished = await service.finishMoves();

      expect([...unfinished.keys()]).toEqual([ROAD, ROAD_2]);
      expect(unfinished.get(ROAD)).toEqual(new Error('disk is full'));
      expect(warn).toHaveBeenCalled();
    });

    it.each([
      ['with the next sync', () => service.finishMoves()],
      ['before it moves it', () => service.moveListed(road, ROAD_2)],
    ])('goes on where another window has moved a copy, %s', async (_, next) => {
      localProjects.followCopy('local-1', ROAD, ROAD_2);
      await moveElsewhere(ROAD, ROAD_2);

      await next();

      expect(moves).toEqual([{ from: ROAD, to: ROAD_2 }]);
      expect(close).toHaveBeenCalledExactlyOnceWith('ada', 'road');
    });

    it('does not take a copy that left the address earlier for the one there', async () => {
      await service.moveListed(road, ROAD_2);
      localProjects.importProjects([project('local-2', ROAD)]);
      await putCopy(ROAD, 'local-2');
      moves = [];

      await inAnotherWindow(other => other.deactivate(ROAD));
      await service.finishMoves();

      expect(Object.keys(here())).toEqual([ROAD_2]);
      expect(moves).toEqual([]);
    });

    it('brings a copy into a project that was made for it', async () => {
      await service.moveListed(road, ASIDE, aside);
      const [copy] = service.asideCopies();
      const created = project('local-3', ROAD);

      await expect(service.bringBack(copy, created)).rejects.toThrow(
        'no project at ada/road'
      );
      expect(await textOf(ASIDE)).toBe('text of local-1');

      localProjects.importProjects([created]);
      await service.bringBack(copy, created);

      expect(listed()).toEqual({ [ROAD]: 'local-3' });
      expect(service.asideCopies()).toEqual([]);
      expect(await textOf(ROAD)).toBe('text of local-1');
    });
  });
});
