import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Project } from '@inkweld/index';
import { CloudSyncAttemptsService } from '@services/cloud-sync/cloud-sync-attempts.service';
import { CloudSyncEngineService } from '@services/cloud-sync/cloud-sync-engine.service';
import {
  type CloudFileRecord,
  CloudSyncStateService,
} from '@services/cloud-sync/cloud-sync-state.service';
import { syncFailure } from '@services/cloud-sync/testing/sync-failure';
import { type ProfileInfo } from '@services/core/profile-manager.service';
import { SetupService } from '@services/core/setup.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { type ProjectCopy } from '@services/local/copy-plan';
import { ProjectActivationService } from '@services/local/project-activation.service';
import { ProjectCopiesService } from '@services/local/project-copies.service';
import { ProjectSyncService } from '@services/local/project-sync.service';
import { UnifiedProjectService } from '@services/local/unified-project.service';
import { PublishedFilesService } from '@services/publish/published-files.service';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { mock, type MockProxy } from 'vitest-mock-extended';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { LocalCopyCheckService } from './local-copy-check.service';
import {
  type ProjectUploadResult,
  ProjectUploadService,
} from './project-upload.service';

describe('LocalCopyCheckService', () => {
  const project = { username: 'vera', slug: 'train', title: 'Train' };
  const profile = {
    config: { id: 'srv1' },
    name: 'Vera on Ink',
    isActive: true,
  } as ProfileInfo;

  let service: LocalCopyCheckService;
  let mode: 'local' | 'cloud' | 'server';
  let upload: MockProxy<ProjectUploadService>;
  let cloud: MockProxy<CloudSyncEngineService>;
  let cloudAttempts: MockProxy<CloudSyncAttemptsService>;
  let cloudState: MockProxy<CloudSyncStateService>;
  let projectSync: MockProxy<ProjectSyncService>;
  let copies: ProjectCopy[];
  let databases: string[];
  let publishedHere: number;
  let onProgress: Mock<(step: string) => void>;
  const checkCopies = vi.fn<ProjectCopiesService['checkAll']>();

  const copyOf = (projectKey: string): ProjectCopy => ({
    projectKey,
    activatedAt: '2026-01-01T00:00:00.000Z',
  });

  /** What the server is found to lack. Projects not named are all there. */
  function serverLacks(
    lacking: Partial<Record<string, ProjectUploadResult>>
  ): void {
    upload.sendAll.mockImplementation(projects =>
      Promise.resolve(
        projects.map(p => ({
          ...p,
          ...(lacking[p.projectKey] ?? { reached: true, missing: [] }),
        }))
      )
    );
  }

  beforeEach(() => {
    mode = 'server';
    copies = [];
    databases = [];
    publishedHere = 0;
    onProgress = vi.fn<(step: string) => void>();
    upload = mock<ProjectUploadService>();
    upload.describe.mockImplementation(
      (title, missing) => `${title}: ${missing.join(' and ') || 'not checked'}`
    );
    serverLacks({});
    cloud = mock<CloudSyncEngineService>();
    cloud.flushDirty.mockResolvedValue(undefined);
    cloud.syncProject.mockResolvedValue({ isDone: true, failures: [] });
    cloudAttempts = mock<CloudSyncAttemptsService>();
    cloudState = mock<CloudSyncStateService>();
    cloudState.get.mockResolvedValue(null);
    projectSync = mock<ProjectSyncService>();
    projectSync.getProjectsWithPendingCreations.mockResolvedValue([]);
    projectSync.getProjectsWithPendingChanges.mockResolvedValue([]);
    checkCopies.mockReset().mockResolvedValue(true);

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        { provide: SetupService, useValue: { getMode: () => mode } },
        { provide: ProjectUploadService, useValue: upload },
        { provide: CloudSyncEngineService, useValue: cloud },
        { provide: CloudSyncAttemptsService, useValue: cloudAttempts },
        { provide: CloudSyncStateService, useValue: cloudState },
        { provide: ProjectSyncService, useValue: projectSync },
        {
          provide: PublishedFilesService,
          useValue: { countDeviceOnly: () => publishedHere },
        },
        {
          provide: ProjectActivationService,
          useValue: {
            initialize: () => Promise.resolve(),
            copies: () => copies,
          },
        },
        {
          provide: ProjectCopiesService,
          useValue: {
            checkAll: checkCopies,
            asideCopies: () => copies.filter(copy => copy.aside),
          },
        },
        {
          provide: UnifiedProjectService,
          useValue: { projects: () => [project as Project] },
        },
        {
          provide: StorageContextService,
          useValue: {
            getPrefixForConfig: (id: string) => `srv:${id}:`,
            listDatabasesForContext: (id: string) =>
              Promise.resolve(id === 'srv1' ? databases : []),
          },
        },
      ],
    });
    service = TestBed.inject(LocalCopyCheckService);
  });

  describe('for a project', () => {
    it('leaves the question alone once the server has everything', async () => {
      await expect(service.checkProject(project, onProgress)).resolves.toEqual(
        {}
      );

      expect(upload.sendAll).toHaveBeenCalledWith(
        [{ projectKey: 'vera/train', title: 'Train' }],
        onProgress,
        undefined
      );
    });

    it('names what the server did not take and wants a typed answer', async () => {
      serverLacks({
        'vera/train': { reached: true, missing: ['Five', 'Ada'] },
      });

      const question = await service.checkProject(project, onProgress);

      expect(question.message).toContain('exists only on this device');
      expect(question.details).toEqual(['Train: Five and Ada']);
      expect(question.requireConfirmationText).toBe('DELETE');
    });

    it('names published files that the server never got', async () => {
      publishedHere = 2;

      const question = await service.checkProject(project, onProgress);

      expect(question.details).toEqual([
        'Train: published files that are not on the server (2)',
      ]);
      expect(question.requireConfirmationText).toBe('DELETE');
      // A reset leaves them here.
      await expect(
        service.checkProject(project, onProgress, 'documents')
      ).resolves.toEqual({});
    });

    it('does not call anything safe that it could not ask about', async () => {
      serverLacks({ 'vera/train': { reached: false, missing: [] } });

      const question = await service.checkProject(project, onProgress);

      expect(question.message).toContain('can’t ask the server');
      expect(question.details).toEqual(['Train: not checked']);
      expect(question.requireConfirmationText).toBe('DELETE');
    });

    it('knows that a Browser profile holds the only copy', async () => {
      mode = 'local';

      const question = await service.checkProject(project, onProgress);

      expect(question.message).toContain('exists only on this device');
      expect(question.details).toEqual(['Train: the whole project']);
      expect(question.requireConfirmationText).toBe('DELETE');
      expect(upload.sendAll).not.toHaveBeenCalled();
    });
  });

  describe('with Cloud Sync', () => {
    beforeEach(() => (mode = 'cloud'));

    it('saves the latest edits first', async () => {
      await expect(service.checkProject(project, onProgress)).resolves.toEqual(
        {}
      );

      expect(cloud.syncProject).toHaveBeenCalledWith('vera/train');
      // Or their timer would download the project again after its deletion
      expect(cloud.flushDirty.mock.invocationCallOrder[0]).toBeLessThan(
        cloud.syncProject.mock.invocationCallOrder[0]
      );
      expect(onProgress).toHaveBeenCalledWith(
        'Train: Saving to your cloud storage…'
      );
      expect(upload.sendAll).not.toHaveBeenCalled();
    });

    it('wants a typed answer when they could not be saved', async () => {
      cloud.syncProject.mockResolvedValue({ isDone: false, failures: [] });
      cloudState.get.mockImplementation(path =>
        Promise.resolve(
          path === '/projects/vera/train/project.json'
            ? ({ path } as CloudFileRecord)
            : null
        )
      );

      const question = await service.checkProject(project, onProgress);

      expect(question.message).toContain('cloud storage');
      expect(question.details).toEqual(['Train: the latest changes']);
      expect(question.requireConfirmationText).toBe('DELETE');
    });

    it('names the files that the storage did not take', async () => {
      cloud.syncProject.mockResolvedValue({
        isDone: true,
        failures: [
          syncFailure('text', { name: 'Five' }),
          syncFailure('file', { name: 'map.png' }),
          // It is in the storage, and only this device doesn't have it
          syncFailure('file', { name: 'ada.png', isDownload: true }),
        ],
      });

      const question = await service.checkProject(project, onProgress);

      expect(question.message).toContain('exists only on this device');
      expect(question.details).toEqual(['Train: Five and map.png']);
      expect(question.requireConfirmationText).toBe('DELETE');
    });

    it('leaves the question alone when only a download failed', async () => {
      cloud.syncProject.mockResolvedValue({
        isDone: true,
        failures: [syncFailure('allFiles', { isDownload: true })],
      });

      await expect(service.checkProject(project, onProgress)).resolves.toEqual(
        {}
      );
    });

    it('sends a file again that failed a short while ago', async () => {
      await service.checkProject(project, onProgress);

      expect(cloudAttempts.retryAll.mock.invocationCallOrder[0]).toBeLessThan(
        cloud.syncProject.mock.invocationCallOrder[0]
      );
    });

    it('does not play down a project that was never saved there', async () => {
      cloud.syncProject.mockResolvedValue({ isDone: false, failures: [] });

      const question = await service.checkProject(project, onProgress);

      expect(question.details).toEqual(['Train: the whole project']);
    });
  });

  describe('for a profile', () => {
    it('sends every project it holds, each once', async () => {
      copies = [copyOf('vera/train')];
      projectSync.getProjectsWithPendingCreations.mockResolvedValue([
        {
          projectKey: 'vera/new',
          creation: {
            projectData: { title: 'New', slug: 'new' },
            queuedAt: '2026-01-01T00:00:00.000Z',
          },
        },
      ]);
      databases = [
        'srv:srv1:vera:train:elements',
        'srv:srv1:vera:train:chapter',
        'srv:srv1:vera:old:elements',
        'srv:srv1:worldbuilding:vera:elements:ada',
        'srv:srv1:inkweld-media',
      ];
      serverLacks({
        'vera/new': { reached: true, missing: ['the whole project'] },
        'vera/old': { reached: true, missing: ['Five'] },
      });

      const question = await service.checkProfile(profile, onProgress);

      expect(upload.sendAll.mock.calls[0][0]).toEqual([
        { projectKey: 'vera/train', title: 'Train' },
        { projectKey: 'vera/new', title: 'vera/new' },
        { projectKey: 'vera/old', title: 'vera/old' },
      ]);
      expect(question.details).toEqual([
        'vera/new: the whole project',
        'vera/old: Five',
      ]);
      expect(question.requireConfirmationText).toBe('DELETE');
    });

    it('looks for copies at the addresses that their projects have by now', async () => {
      copies = [copyOf('vera/old')];
      databases = ['srv:srv1:vera:old:elements'];
      checkCopies.mockImplementation(() => {
        copies = [copyOf('vera/train')];
        databases = ['srv:srv1:vera:train:elements'];
        return Promise.resolve(true);
      });

      await service.checkProfile(profile, onProgress);

      expect(checkCopies).toHaveBeenCalledTimes(1);
      expect(upload.sendAll.mock.calls[0][0]).toEqual([
        { projectKey: 'vera/train', title: 'Train' },
      ]);
    });

    it('names a copy that was set aside, without asking the server for it', async () => {
      const aside = {
        projectKey: 'vera/train',
        title: 'Older Train',
        reason: 'replaced' as const,
      };
      copies = [copyOf('vera/train'), { ...copyOf('vera/~old-id'), aside }];
      databases = [
        'srv:srv1:vera:train:elements',
        'srv:srv1:vera:~old-id:elements',
      ];

      const question = await service.checkProfile(profile, onProgress);

      expect(upload.sendAll.mock.calls[0][0]).toEqual([
        { projectKey: 'vera/train', title: 'Train' },
      ]);
      expect(question.message).toContain('exists only on this device');
      expect(question.details).toEqual(['Older Train: the whole project']);
      expect(question.requireConfirmationText).toBe('DELETE');
    });

    it('names such a copy also with Cloud Sync, which syncs the others', async () => {
      mode = 'cloud';
      const aside = {
        projectKey: 'vera/train',
        title: 'Older Train',
        reason: 'deleted' as const,
      };
      copies = [copyOf('vera/train'), { ...copyOf('vera/~old-id'), aside }];
      databases = [
        'srv:srv1:vera:train:elements',
        'srv:srv1:vera:~old-id:elements',
      ];

      const question = await service.checkProfile(profile, onProgress);

      expect(cloud.syncProject).toHaveBeenCalledExactlyOnceWith('vera/train');
      expect(question.details).toEqual(['Older Train: the whole project']);
      expect(question.requireConfirmationText).toBe('DELETE');
    });

    it('leaves the question alone once everything is there', async () => {
      copies = [copyOf('vera/train')];

      await expect(service.checkProfile(profile, onProgress)).resolves.toEqual(
        {}
      );
    });

    it('does not guess about a profile that is not in use', async () => {
      const question = await service.checkProfile(
        { ...profile, isActive: false },
        onProgress
      );

      expect(question.message).toContain('switch to it');
      expect(question.requireConfirmationText).toBe('DELETE');
      // What the question already said about it stays
      expect(question).not.toHaveProperty('details');
      expect(upload.sendAll).not.toHaveBeenCalled();
    });

    it('wants a typed answer when the browser cannot list what is stored', async () => {
      vi.spyOn(
        TestBed.inject(StorageContextService),
        'listDatabasesForContext'
      ).mockRejectedValue(new Error('no list'));

      const question = await service.checkProfile(profile, onProgress);

      expect(question.requireConfirmationText).toBe('DELETE');
    });

    it('can still be answered when the projects cannot be listed', async () => {
      projectSync.getProjectsWithPendingCreations.mockRejectedValue(
        new Error('storage gone')
      );

      const question = await service.checkProfile(profile, onProgress);

      expect(question.details).toEqual(['Vera on Ink: not checked']);
      expect(question.requireConfirmationText).toBe('DELETE');
    });
  });
});
