import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  provideZonelessChangeDetection,
  signal,
  type WritableSignal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import type { MatSlideToggleChange } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import { RelationshipsTabComponent } from '@components/relationships-tab/relationships-tab.component';
import { TagsTabComponent } from '@components/tags-tab/tags-tab.component';
import { TemplatesTabComponent } from '@components/templates-tab/templates-tab.component';
import { CollaborationService as CollaborationApiService } from '@inkweld/api/collaboration.service';
import { ProjectsService } from '@inkweld/api/projects.service';
import {
  type Collaborator,
  CollaboratorCollaboratorType,
  CollaboratorRole,
  InvitationStatus,
} from '@inkweld/index';
import { DocumentSyncState } from '@models/document-sync-state';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { SetupService } from '@services/core/setup.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { SystemConfigService } from '@services/core/system-config.service';
import { LocalProjectDataService } from '@services/local/local-project-data.service';
import { MediaSyncService } from '@services/local/media-sync.service';
import { ProjectActivationService } from '@services/local/project-activation.service';
import { ProjectRenameMigrationService } from '@services/local/project-rename-migration.service';
import { UnifiedProjectService } from '@services/local/unified-project.service';
import { AutoSnapshotService } from '@services/project/auto-snapshot.service';
import {
  type ProjectExportResult,
  ProjectExportService,
} from '@services/project/project-export.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { LocalCopyCheckService } from '@services/sync/local-copy-check.service';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mock, type MockProxy } from 'vitest-mock-extended';

import { overrideComponentOnce } from '../../../../../testing/override-component-once';
import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import { SettingsTabComponent } from './settings-tab.component';

// Mock child components to avoid their complex dependencies
@Component({
  selector: 'app-templates-tab',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '',
})
class MockTemplatesTabComponent {}

@Component({
  selector: 'app-relationships-tab',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '',
})
class MockRelationshipsTabComponent {}

@Component({
  selector: 'app-tags-tab',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '',
})
class MockTagsTabComponent {}

const COMPLETE_EXPORT: ProjectExportResult = {
  missing: [],
  mayBeOutdated: false,
  mediaIncomplete: false,
};

describe('SettingsTabComponent', () => {
  overrideComponentOnce(SettingsTabComponent, {
    remove: {
      imports: [
        TemplatesTabComponent,
        RelationshipsTabComponent,
        TagsTabComponent,
      ],
    },
    add: {
      imports: [
        MockTemplatesTabComponent,
        MockRelationshipsTabComponent,
        MockTagsTabComponent,
      ],
    },
  });

  let component: SettingsTabComponent;
  let fixture: ComponentFixture<SettingsTabComponent>;
  let projectStateService: Partial<ProjectStateService>;
  let collaborationService: Partial<CollaborationApiService>;
  let snackBar: Partial<MatSnackBar>;
  let setupService: Partial<SetupService>;
  let systemConfigService: Partial<SystemConfigService>;
  let mediaSyncService: Partial<MediaSyncService>;
  let dialogGateway: Partial<DialogGatewayService>;
  const localCopyCheck = { checkProject: vi.fn() };
  let projectService: Partial<UnifiedProjectService>;
  let exportService: Partial<ProjectExportService>;
  let mediaSyncStateSignal: ReturnType<typeof signal<any>>;
  let dialog: Partial<MatDialog>;
  let projectsService: Partial<ProjectsService>;
  let router: Partial<Router>;
  let storageContext: StorageContextService;
  let projectActivation: Partial<ProjectActivationService>;
  let renameMigration: Partial<ProjectRenameMigrationService>;
  let localProjectData: MockProxy<LocalProjectDataService>;
  let autoSnapshots: MockProxy<AutoSnapshotService>;
  const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    'clipboard'
  );

  const mockProject = {
    username: 'testuser',
    slug: 'test-project',
    title: 'Test Project',
    id: '123',
    createdDate: new Date().toISOString(),
    updatedDate: new Date().toISOString(),
    description: 'Test description',
  };

  const mockCollaborators: Collaborator[] = [
    {
      projectId: '123',
      userId: 'user-1',
      username: 'collaborator1',
      name: 'Collaborator One',
      role: CollaboratorRole.Editor,
      status: InvitationStatus.Accepted,
      invitedBy: 'testuser-id',
      invitedByUsername: 'testuser',
      invitedAt: Date.now() - 86400000,
      acceptedAt: Date.now() - 43200000,
      clientName: null,
    },
    {
      projectId: '123',
      userId: 'user-2',
      username: 'collaborator2',
      name: 'Collaborator Two',
      role: CollaboratorRole.Viewer,
      status: InvitationStatus.Pending,
      invitedBy: 'testuser-id',
      invitedByUsername: 'testuser',
      invitedAt: Date.now() - 3600000,
      acceptedAt: null,
      clientName: null,
    },
  ];

  beforeEach(async () => {
    projectStateService = {
      project: signal(mockProject),
      canWrite: signal(true),
      isOwner: signal(true),
      accessLoaded: signal(true),
      selectedTabIndex: signal(0),
      openTabs: signal([]),
      getPublishPlans: vi.fn().mockReturnValue([]),
      createPublishPlan: vi.fn(),
      openPublishPlan: vi.fn(),
      openSystemTab: vi.fn().mockReturnValue({ index: 1 }),
      selectTab: vi.fn(),
      elements: signal([]),
      disconnectSync: vi.fn(),
      getSyncState: signal(DocumentSyncState.Synced),
    };

    projectActivation = {
      activate: vi.fn().mockResolvedValue(undefined),
    };
    localProjectData = mock<LocalProjectDataService>();
    localProjectData.clearForNewProject.mockResolvedValue(undefined);
    localProjectData.removeDeleted.mockResolvedValue(undefined);
    autoSnapshots = mock<AutoSnapshotService>();
    renameMigration = {
      migrateProject: vi.fn().mockResolvedValue({
        documentsMigrated: 0,
        documentsFailed: 0,
        errors: [],
        success: true,
      }),
    };

    collaborationService = {
      listCollaborators: vi.fn().mockReturnValue(of(mockCollaborators)),
      inviteCollaborator: vi.fn().mockReturnValue(
        of({
          projectId: '123',
          userId: 'new-user',
          username: 'newuser',
          name: 'New User',
          email: 'newuser@example.com',
          role: CollaboratorRole.Editor,
          status: InvitationStatus.Pending,
          invitedBy: 'testuser-id',
          invitedByUsername: 'testuser',
          invitedAt: Date.now(),
          acceptedAt: null,
        })
      ),
      updateCollaborator: vi.fn().mockReturnValue(
        of({
          ...mockCollaborators[0],
          role: CollaboratorRole.Admin,
        })
      ),
      removeCollaborator: vi.fn().mockReturnValue(of({ message: 'Removed' })),
    };

    snackBar = {
      open: vi.fn().mockReturnValue({
        onAction: vi.fn().mockReturnValue(of(undefined)),
      }),
    };

    setupService = {
      getMode: vi.fn().mockReturnValue('server'),
      getServerUrl: vi.fn().mockReturnValue('https://inkweld.test'),
    };

    systemConfigService = {
      isAiKillSwitchEnabled: signal(false), // AI enabled (kill switch OFF)
      isAiOffForUser: signal(false), // and the user chose Allow AI
      isMcpEnabled: signal(true), // MCP access enabled
    };

    mediaSyncStateSignal = signal({
      items: [],
      needsDownload: 0,
      needsUpload: 0,
      isSyncing: false,
      downloadProgress: 0,
      lastChecked: new Date(),
      error: null,
    });

    mediaSyncService = {
      checkSyncStatus: vi.fn().mockResolvedValue({
        items: [],
        needsDownload: 0,
        needsUpload: 0,
        isSyncing: false,
        downloadProgress: 0,
        lastChecked: new Date(),
        error: null,
      }),
      getSyncState: vi.fn().mockReturnValue(mediaSyncStateSignal),
      downloadAllFromServer: vi.fn().mockResolvedValue(undefined),
      uploadAllToServer: vi.fn().mockResolvedValue(undefined),
    };

    dialogGateway = {
      openUserSettingsDialog: vi.fn().mockResolvedValue(undefined),
      openConfirmationDialog: vi.fn().mockResolvedValue(false),
      openImportProjectDialog: vi.fn().mockResolvedValue(undefined),
    };

    projectService = {
      deleteProject: vi.fn().mockResolvedValue(undefined),
    };

    exportService = {
      exportProject: vi.fn().mockResolvedValue(COMPLETE_EXPORT),
      isExporting: signal(false),
    };

    dialog = {
      open: vi.fn().mockReturnValue({
        afterClosed: () => of(null),
      }),
    };

    projectsService = {
      updateProject: vi.fn().mockReturnValue(of({ slug: 'new-slug' })),
      getProjectStorageSize: vi.fn().mockReturnValue(
        of({
          dataBytes: 100,
          mediaBytes: 200,
          totalBytes: 300,
        })
      ),
    };

    router = {
      navigate: vi.fn().mockResolvedValue(true),
    };

    await TestBed.configureTestingModule({
      imports: [
        translocoTestProvider(),
        MatButtonModule,
        MatCardModule,
        MatFormFieldModule,
        MatIconModule,
        MatInputModule,
        MatProgressBarModule,
        MatProgressSpinnerModule,
        MatSelectModule,
        MatTooltipModule,
        SettingsTabComponent,
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ProjectStateService, useValue: projectStateService },
        { provide: CollaborationApiService, useValue: collaborationService },
        { provide: MatSnackBar, useValue: snackBar },
        { provide: DialogGatewayService, useValue: dialogGateway },
        { provide: LocalCopyCheckService, useValue: localCopyCheck },
        { provide: SetupService, useValue: setupService },
        { provide: SystemConfigService, useValue: systemConfigService },
        { provide: MediaSyncService, useValue: mediaSyncService },
        { provide: UnifiedProjectService, useValue: projectService },
        { provide: ProjectExportService, useValue: exportService },
        { provide: MatDialog, useValue: dialog },
        { provide: ProjectsService, useValue: projectsService },
        { provide: Router, useValue: router },
        { provide: ProjectActivationService, useValue: projectActivation },
        { provide: LocalProjectDataService, useValue: localProjectData },
        { provide: AutoSnapshotService, useValue: autoSnapshots },
        {
          provide: ProjectRenameMigrationService,
          useValue: renameMigration,
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              queryParamMap: { get: (_: string): string | null => null },
              paramMap: { get: (_: string): string | null => null },
            },
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(SettingsTabComponent);
    component = fixture.componentInstance;
    storageContext = TestBed.inject(StorageContextService);
    vi.spyOn(storageContext, 'renameProjectInContext').mockResolvedValue({
      databasesMoved: 0,
      errors: [],
    });
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (originalClipboardDescriptor) {
      Object.defineProperty(
        navigator,
        'clipboard',
        originalClipboardDescriptor
      );
    }
  });

  describe('Public project link', () => {
    const publicProject = { ...mockProject, isPublic: true };
    let projectSignal: ReturnType<typeof signal<any>>;
    let updateProjectState: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      projectSignal = projectStateService.project as unknown as ReturnType<
        typeof signal<any>
      >;
      updateProjectState = vi.fn();
      Object.assign(projectStateService, {
        updateProject: updateProjectState,
      });
    });

    function stubClipboard(writeText: ReturnType<typeof vi.fn>): void {
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText },
        configurable: true,
        writable: true,
      });
    }

    it('has no link while the project is private', () => {
      expect(component['publicShareUrl']()).toBeNull();
    });

    it('builds an encoded /public link naming the owner’s server', () => {
      projectSignal.set({ ...publicProject, username: 'a b', slug: 'c/d' });
      expect(component['publicShareUrl']()).toMatch(
        /\/public\/a%20b\/c%2Fd\?server=https%3A%2F%2Finkweld\.test$/
      );
    });

    it('leaves the server out when the page can work it out', () => {
      vi.mocked(setupService.getServerUrl!).mockReturnValue(
        'http://localhost:8333'
      );
      projectSignal.set(publicProject);
      expect(component['publicShareUrl']()).toMatch(
        /\/public\/testuser\/test-project$/
      );
    });

    it('lets the owner make the project public', async () => {
      const updated = { ...publicProject };
      Object.assign(projectService, {
        updateProject: vi.fn().mockResolvedValue(updated),
      });

      await component.togglePublicSharing();

      expect(projectService.updateProject).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        { isPublic: true },
        { queueIfOffline: false }
      );
      expect(updateProjectState).toHaveBeenCalledWith(updated);
      expect(component['isUpdatingPublicSharing']()).toBe(false);
    });

    it('turns public access off again', async () => {
      projectSignal.set(publicProject);
      Object.assign(projectService, {
        updateProject: vi.fn().mockResolvedValue(mockProject),
      });

      await component.togglePublicSharing();

      expect(projectService.updateProject).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        { isPublic: false },
        { queueIfOffline: false }
      );
    });

    it('does nothing for a collaborator who is not the owner', async () => {
      (projectStateService.isOwner as ReturnType<typeof signal<boolean>>).set(
        false
      );
      Object.assign(projectService, { updateProject: vi.fn() });

      await component.togglePublicSharing();

      expect(projectService.updateProject).not.toHaveBeenCalled();
    });

    it('ignores the answer when another project opened meanwhile', async () => {
      let resolve!: (value: unknown) => void;
      Object.assign(projectService, {
        updateProject: vi.fn(() => new Promise(r => (resolve = r))),
      });

      const pending = component.togglePublicSharing();
      expect(component['isUpdatingPublicSharing']()).toBe(true);
      // A second click while the first is out is ignored
      await component.togglePublicSharing();
      expect(projectService.updateProject).toHaveBeenCalledTimes(1);

      projectSignal.set({ ...mockProject, id: 'other' });
      resolve(publicProject);
      await pending;

      expect(updateProjectState).not.toHaveBeenCalled();
    });

    it('says so when the change fails', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      Object.assign(projectService, {
        updateProject: vi.fn().mockRejectedValue(new Error('offline')),
      });

      await component.togglePublicSharing();

      expect(snackBar.open).toHaveBeenCalledWith(
        'Could not update public access.',
        'Close',
        { duration: 5000 }
      );
      expect(updateProjectState).not.toHaveBeenCalled();
      expect(component['isUpdatingPublicSharing']()).toBe(false);
    });

    it('copies the link', async () => {
      projectSignal.set(publicProject);
      const writeText = vi.fn().mockResolvedValue(undefined);
      stubClipboard(writeText);

      await component.copyPublicShareLink();

      expect(writeText).toHaveBeenCalledWith(
        expect.stringMatching(
          /\/public\/testuser\/test-project\?server=https%3A%2F%2Finkweld\.test$/
        )
      );
      expect(snackBar.open).toHaveBeenCalledWith(
        'Public project link copied',
        'Close',
        { duration: 3000 }
      );
    });

    it('copies nothing while the project is private', async () => {
      const writeText = vi.fn();
      stubClipboard(writeText);

      await component.copyPublicShareLink();

      expect(writeText).not.toHaveBeenCalled();
    });

    it('says so when the link cannot be copied', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      projectSignal.set(publicProject);
      stubClipboard(vi.fn().mockRejectedValue(new Error('denied')));

      await component.copyPublicShareLink();

      expect(snackBar.open).toHaveBeenCalledWith(
        'Could not copy the link. Copy it from the address above.',
        'Close',
        { duration: 5000 }
      );
    });

    function query(testId: string): HTMLElement | null {
      return fixture.nativeElement.querySelector(`[data-testid="${testId}"]`);
    }

    it('shows an off switch and no link while private', () => {
      fixture.detectChanges();

      const toggle = query('toggle-public-sharing');
      expect(toggle).not.toBeNull();
      expect(
        toggle?.querySelector('button')?.getAttribute('aria-checked')
      ).toBe('false');
      expect(query('public-share-url')).toBeNull();
    });

    it('shows the link in a URL box once public', () => {
      projectSignal.set(publicProject);
      fixture.detectChanges();

      expect(
        query('toggle-public-sharing')
          ?.querySelector('button')
          ?.getAttribute('aria-checked')
      ).toBe('true');
      const url = component['publicShareUrl']();
      expect(url).toContain('/public/testuser/test-project');
      const box = query('public-share-url');
      expect(box?.querySelector('code')?.textContent?.trim()).toBe(url);
      expect(query('open-public-share-link-button')?.getAttribute('href')).toBe(
        url
      );
      expect(query('copy-public-share-link-button')).not.toBeNull();
    });

    it('offers comments and activity switches once public, both off', () => {
      fixture.detectChanges();
      expect(query('toggle-publicComments')).toBeNull();
      expect(query('toggle-publicActivity')).toBeNull();

      projectSignal.set(publicProject);
      fixture.detectChanges();

      for (const key of ['publicComments', 'publicActivity']) {
        expect(
          query(`toggle-${key}`)
            ?.querySelector('button')
            ?.getAttribute('aria-checked')
        ).toBe('false');
      }
    });

    it.each(['publicComments', 'publicActivity'] as const)(
      'lets the owner show %s to readers',
      async option => {
        projectSignal.set(publicProject);
        const shared = { ...publicProject, [option]: true };
        Object.assign(projectService, {
          updateProject: vi.fn().mockResolvedValue(shared),
        });
        updateProjectState.mockImplementation((p: unknown) =>
          projectSignal.set(p)
        );
        const source = { checked: true };

        await component.onPublicSharingOptionToggle(option, {
          source,
          checked: true,
        } as unknown as MatSlideToggleChange);

        expect(projectService.updateProject).toHaveBeenCalledWith(
          'testuser',
          'test-project',
          { [option]: true },
          { queueIfOffline: false }
        );
        expect(source.checked).toBe(true);
      }
    );

    it('snaps an option back when saving fails', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      projectSignal.set({ ...publicProject, publicActivity: true });
      Object.assign(projectService, {
        updateProject: vi.fn().mockRejectedValue(new Error('offline')),
      });
      const source = { checked: false };

      await component.onPublicSharingOptionToggle('publicActivity', {
        source,
        checked: false,
      } as unknown as MatSlideToggleChange);

      expect(projectService.updateProject).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        { publicActivity: false },
        { queueIfOffline: false }
      );
      expect(source.checked).toBe(true);
    });

    it('disables the switch for a collaborator who is not the owner', () => {
      (projectStateService.isOwner as ReturnType<typeof signal<boolean>>).set(
        false
      );
      fixture.detectChanges();

      expect(
        query('toggle-public-sharing')
          ?.querySelector('button')
          ?.hasAttribute('disabled')
      ).toBe(true);
    });

    it('flipping the switch updates the project and keeps it in step', async () => {
      Object.assign(projectService, {
        updateProject: vi.fn().mockResolvedValue(publicProject),
      });
      updateProjectState.mockImplementation((p: unknown) =>
        projectSignal.set(p)
      );
      const source = { checked: true };

      await component.onPublicSharingToggle({
        source,
        checked: true,
      } as unknown as MatSlideToggleChange);

      expect(projectService.updateProject).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        { isPublic: true },
        { queueIfOffline: false }
      );
      expect(source.checked).toBe(true);
    });

    it('snaps the switch back when the change fails', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      Object.assign(projectService, {
        updateProject: vi.fn().mockRejectedValue(new Error('offline')),
      });
      const source = { checked: true };

      await component.onPublicSharingToggle({
        source,
        checked: true,
      } as unknown as MatSlideToggleChange);

      expect(source.checked).toBe(false);
    });
  });

  describe('Server Storage', () => {
    it('should load server storage size', async () => {
      await component.loadServerStorageSize();

      expect(projectsService.getProjectStorageSize).toHaveBeenCalledWith(
        'testuser',
        'test-project'
      );
      expect(component['serverStorageSize']()).toEqual({
        dataBytes: 100,
        mediaBytes: 200,
        totalBytes: 300,
      });
      expect(component['isLoadingStorageSize']()).toBe(false);
      expect(component['storageSizeError']()).toBeNull();
    });

    it('should set an error when loading storage size fails', async () => {
      projectsService.getProjectStorageSize = vi
        .fn()
        .mockReturnValue(throwError(() => new Error('boom')));

      await component.loadServerStorageSize();

      expect(component['serverStorageSize']()).toBeNull();
      expect(component['storageSizeError']()).toBe(
        'Failed to load storage size'
      );
      expect(component['isLoadingStorageSize']()).toBe(false);
    });

    it('should ignore a stale response from a previous project', async () => {
      // First request resolves later than the second.
      let resolveFirst!: (v: unknown) => void;
      projectsService.getProjectStorageSize = vi
        .fn()
        .mockReturnValueOnce(new Promise(resolve => (resolveFirst = resolve)))
        .mockReturnValueOnce(
          of({ dataBytes: 7, mediaBytes: 8, totalBytes: 15 })
        );

      const first = component.loadServerStorageSize();
      const second = component.loadServerStorageSize();
      await second;
      resolveFirst({
        dataBytes: 1,
        mediaBytes: 2,
        totalBytes: 3,
      });
      await first;

      // The stale (first) response must not overwrite the current value.
      expect(component['serverStorageSize']()).toEqual({
        dataBytes: 7,
        mediaBytes: 8,
        totalBytes: 15,
      });
    });
  });

  describe('Media Sync', () => {
    it('should check media sync status', async () => {
      await component.checkMediaSyncStatus();

      expect(mediaSyncService.checkSyncStatus).toHaveBeenCalledWith(
        'testuser/test-project'
      );
    });

    it('should download all media', async () => {
      await component.downloadAllMedia();

      expect(mediaSyncService.downloadAllFromServer).toHaveBeenCalledWith(
        'testuser/test-project'
      );
      expect(snackBar.open).toHaveBeenCalledWith(
        'All media downloaded successfully',
        'Close',
        { duration: 3000 }
      );
    });

    it('should upload all media', async () => {
      await component.uploadAllMedia();

      expect(mediaSyncService.uploadAllToServer).toHaveBeenCalledWith(
        'testuser/test-project'
      );
      expect(snackBar.open).toHaveBeenCalledWith(
        'All media uploaded successfully',
        'Close',
        { duration: 3000 }
      );
    });

    it('should handle error when downloading media', async () => {
      (
        mediaSyncService.downloadAllFromServer as ReturnType<typeof vi.fn>
      ).mockRejectedValue(new Error('Download failed'));

      await component.downloadAllMedia();

      expect(snackBar.open).toHaveBeenCalledWith(
        'Failed to download some media files',
        'Close',
        { duration: 3000 }
      );
    });

    it('should handle error when uploading media', async () => {
      (
        mediaSyncService.uploadAllToServer as ReturnType<typeof vi.fn>
      ).mockRejectedValue(new Error('Upload failed'));

      await component.uploadAllMedia();

      expect(snackBar.open).toHaveBeenCalledWith(
        'Failed to upload some media files',
        'Close',
        { duration: 3000 }
      );
    });

    it('should not download media without project key', async () => {
      (projectStateService.project as ReturnType<typeof signal>).set(undefined);
      await component.downloadAllMedia();
      expect(mediaSyncService.downloadAllFromServer).not.toHaveBeenCalled();
    });

    it('should not upload media without project key', async () => {
      (projectStateService.project as ReturnType<typeof signal>).set(undefined);
      await component.uploadAllMedia();
      expect(mediaSyncService.uploadAllToServer).not.toHaveBeenCalled();
    });

    it('should handle errors when checking media sync status', async () => {
      (
        mediaSyncService.checkSyncStatus as ReturnType<typeof vi.fn>
      ).mockRejectedValue(new Error('sync check failed'));

      await component.checkMediaSyncStatus();

      expect(snackBar.open).toHaveBeenCalledWith(
        'Failed to check media sync status',
        'Close',
        { duration: 3000 }
      );
    });
  });

  describe('Utility methods', () => {
    it('should get server total size', () => {
      mediaSyncStateSignal.set({
        items: [
          {
            mediaId: '1',
            size: 1000,
            status: 'server-only',
            server: { filename: 'file1.jpg', size: 1000 },
          },
          {
            mediaId: '2',
            size: 2000,
            status: 'server-only',
            server: { filename: 'file2.jpg', size: 2000 },
          },
        ],
        needsDownload: 0,
        needsUpload: 0,
        isSyncing: false,
        downloadProgress: 0,
        lastChecked: null,
      });

      expect(component.getServerTotalSize()).toBe(3000);
    });

    it('should get local total size', () => {
      mediaSyncStateSignal.set({
        items: [
          {
            mediaId: '1',
            size: 500,
            status: 'local-only',
            local: {
              mediaId: '1',
              mimeType: 'image/jpeg',
              size: 500,
              createdAt: '2025-01-15T10:00:00.000Z',
            },
          },
          {
            mediaId: '2',
            size: 1500,
            status: 'local-only',
            local: {
              mediaId: '2',
              mimeType: 'image/jpeg',
              size: 1500,
              createdAt: '2025-01-15T10:00:00.000Z',
            },
          },
        ],
        needsDownload: 0,
        needsUpload: 0,
        isSyncing: false,
        downloadProgress: 0,
        lastChecked: null,
      });

      expect(component.getLocalTotalSize()).toBe(2000);
    });

    it('should get server file count', () => {
      mediaSyncStateSignal.set({
        items: [
          {
            mediaId: '1',
            size: 1000,
            status: 'server-only',
            server: { filename: 'file1.jpg', size: 1000 },
          },
          {
            mediaId: '2',
            size: 2000,
            status: 'server-only',
            server: { filename: 'file2.jpg', size: 2000 },
          },
          {
            mediaId: '3',
            size: 500,
            status: 'local-only',
            local: {
              mediaId: '3',
              mimeType: 'image/jpeg',
              size: 500,
              createdAt: '2025-01-15T10:00:00.000Z',
            },
          },
        ],
        needsDownload: 0,
        needsUpload: 0,
        isSyncing: false,
        downloadProgress: 0,
        lastChecked: null,
      });

      expect(component.getServerFileCount()).toBe(2);
    });

    it('should get local file count', () => {
      mediaSyncStateSignal.set({
        items: [
          {
            mediaId: '1',
            size: 1000,
            status: 'synced',
            server: { filename: 'file1.jpg', size: 1000 },
            local: {
              mediaId: '1',
              mimeType: 'image/jpeg',
              size: 1000,
              createdAt: '2025-01-15T10:00:00.000Z',
            },
          },
          {
            mediaId: '2',
            size: 500,
            status: 'local-only',
            local: {
              mediaId: '2',
              mimeType: 'image/jpeg',
              size: 500,
              createdAt: '2025-01-15T10:00:00.000Z',
            },
          },
        ],
        needsDownload: 0,
        needsUpload: 0,
        isSyncing: false,
        downloadProgress: 0,
        lastChecked: null,
      });

      expect(component.getLocalFileCount()).toBe(2);
    });
  });

  describe('Collaboration Management', () => {
    it('should load collaborators on init when in server mode', async () => {
      await component.loadCollaborators();
      await fixture.whenStable();

      expect(collaborationService.listCollaborators).toHaveBeenCalledWith(
        'testuser',
        'test-project'
      );
      expect(component['collaborators']()).toHaveLength(2);
    });

    it('should get active collaborators count', async () => {
      await component.loadCollaborators();
      await fixture.whenStable();

      expect(component.getActiveCollaboratorsCount()).toBe(1);
    });

    it('should get pending invitations count', async () => {
      await component.loadCollaborators();
      await fixture.whenStable();

      expect(component.getPendingInvitationsCount()).toBe(1);
    });

    describe('cards', () => {
      const connectedApp: Collaborator = {
        ...mockCollaborators[0],
        userId: 'user-1',
        username: 'testuser',
        name: null,
        collaboratorType: CollaboratorCollaboratorType.OauthApp,
        clientName: 'Claude',
        role: CollaboratorRole.Admin,
        acceptedAt: Date.UTC(2026, 9, 25, 12),
      };

      function query(testId: string): HTMLElement | null {
        return fixture.nativeElement.querySelector(`[data-testid="${testId}"]`);
      }

      function show(collaborators: Collaborator[]): void {
        component['collaborators'].set(collaborators);
        component['isLoadingCollaborators'].set(false);
        component['collaboratorsError'].set(null);
        fixture.detectChanges();
      }

      it('counts people only, not connected apps', () => {
        show([
          mockCollaborators[1],
          connectedApp,
          { ...connectedApp, userId: 'u3' },
        ]);

        expect(component.getActiveCollaboratorsCount()).toBe(0);
        expect(component.getPendingInvitationsCount()).toBe(1);
        expect(query('collaborators-count')?.textContent?.trim()).toBe('1');
        expect(
          fixture.nativeElement.querySelectorAll(
            '[data-testid="collaborator-item"]'
          )
        ).toHaveLength(1);
        expect(
          fixture.nativeElement.querySelectorAll(
            '[data-testid="connected-app-item"]'
          )
        ).toHaveLength(2);
      });

      it('writes the invite line as one sentence', () => {
        show([mockCollaborators[1]]);

        const meta =
          query('collaborator-item')?.querySelector('.collaborator-meta');
        expect(meta?.textContent?.replaceAll(/\s+/g, ' ').trim()).toMatch(
          /^Invited .+ by testuser$/
        );
      });

      it('falls back to the invite date when an accepted collaborator has no join date', () => {
        show([{ ...mockCollaborators[0], acceptedAt: null }]);

        const meta =
          query('collaborator-item')?.querySelector('.collaborator-meta');
        expect(meta?.textContent?.replaceAll(/\s+/g, ' ').trim()).toMatch(
          /^Invited .+ by testuser$/
        );
      });

      it('writes the app line as one sentence', () => {
        show([connectedApp]);

        const meta =
          query('connected-app-item')?.querySelector('.collaborator-meta');
        expect(meta?.textContent?.replaceAll(/\s+/g, ' ').trim()).toMatch(
          /^Authorized by testuser on .+2026$/
        );
      });

      it('keeps the card, with an invite button, when no one else has access', () => {
        show([connectedApp]);

        expect(query('collaborators-card')).not.toBeNull();
        expect(query('collaborators-empty')).not.toBeNull();
        expect(
          query('collaborators-card')?.querySelector(
            '[data-testid="show-invite-form-button"]'
          )
        ).not.toBeNull();
      });

      it('shows the role as a menu button and ticks it in the menu', async () => {
        show([mockCollaborators[0]]);

        const button = query('collaborator-role-button');
        expect(button?.textContent).toContain('Editor');
        expect(button?.getAttribute('aria-label')).toBe(
          'Role for collaborator1: Editor'
        );

        button?.click();
        fixture.detectChanges();
        await fixture.whenStable();

        const options = Array.from(
          document.querySelectorAll<HTMLElement>(
            '[data-testid="collaborator-role-option"]'
          )
        );
        expect(options.map(o => o.getAttribute('aria-checked'))).toEqual([
          'false',
          'true',
          'false',
        ]);
        expect(options[2].textContent).toContain(
          'Full access including settings'
        );

        options[2].click();
        await fixture.whenStable();
        expect(collaborationService.updateCollaborator).toHaveBeenCalledWith(
          'testuser',
          'test-project',
          'user-1',
          { role: CollaboratorRole.Admin }
        );
      });

      it('does not call the server when the same role is picked again', async () => {
        await component.updateCollaboratorRole(
          mockCollaborators[0],
          CollaboratorRole.Editor
        );

        expect(collaborationService.updateCollaborator).not.toHaveBeenCalled();
      });

      it('hides the invite button while the invite form is open', () => {
        show([]);
        component.toggleInviteForm();
        fixture.detectChanges();

        expect(query('show-invite-form-button')).toBeNull();
        expect(query('invite-username-input')).not.toBeNull();
      });
    });

    it('should invite a collaborator', async () => {
      await component.loadCollaborators();
      component.inviteModel.set({
        inviteUsername: 'newuser',
        inviteRole: CollaboratorRole.Editor,
      });

      await component.inviteCollaborator();
      await fixture.whenStable();

      expect(collaborationService.inviteCollaborator).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        {
          username: 'newuser',
          role: CollaboratorRole.Editor,
        }
      );
      expect(snackBar.open).toHaveBeenCalled();
    });

    it('should not invite if username is empty', async () => {
      component.inviteModel.update(m => ({ ...m, inviteUsername: '' }));

      await component.inviteCollaborator();
      await fixture.whenStable();

      expect(collaborationService.inviteCollaborator).not.toHaveBeenCalled();
    });

    it('should remove a collaborator', async () => {
      await component.loadCollaborators();
      await fixture.whenStable();

      const collaborator = mockCollaborators[0];
      await component.removeCollaborator(collaborator);
      await fixture.whenStable();

      expect(collaborationService.removeCollaborator).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        collaborator.userId
      );
      expect(snackBar.open).toHaveBeenCalled();
    });

    it('should handle error when loading collaborators', async () => {
      // Reset collaborators first and set up error mock
      component['collaborators'].set([]);
      (
        collaborationService.listCollaborators as ReturnType<typeof vi.fn>
      ).mockReturnValue(throwError(() => new Error('Network error')));

      await component.loadCollaborators();
      await fixture.whenStable();

      // Should remain empty after error
      expect(component['collaborators']()).toHaveLength(0);
      expect(component['collaboratorsError']()).toBe(
        'Failed to load collaborators'
      );
    });

    it('should handle error when inviting collaborator', async () => {
      (
        collaborationService.inviteCollaborator as ReturnType<typeof vi.fn>
      ).mockReturnValue(
        throwError(
          () =>
            new HttpErrorResponse({
              status: 404,
              error: { error: 'Not Found', message: 'User not found' },
            })
        )
      );

      component.inviteModel.set({
        inviteUsername: 'nonexistent',
        inviteRole: CollaboratorRole.Editor,
      });

      await component.inviteCollaborator();
      await fixture.whenStable();

      expect(snackBar.open).toHaveBeenCalledWith(
        'User not found',
        expect.anything(),
        expect.anything()
      );
    });

    it('should handle error when updating collaborator role', async () => {
      await component.loadCollaborators();
      (
        collaborationService.updateCollaborator as ReturnType<typeof vi.fn>
      ).mockReturnValue(throwError(() => new Error('Update failed')));

      const collaborator = mockCollaborators[0];
      await component.updateCollaboratorRole(
        collaborator,
        CollaboratorRole.Admin
      );

      expect(snackBar.open).toHaveBeenCalledWith(
        'Failed to update role',
        'Close',
        { duration: 3000 }
      );
    });

    it('should handle error when removing collaborator', async () => {
      await component.loadCollaborators();
      (
        collaborationService.removeCollaborator as ReturnType<typeof vi.fn>
      ).mockReturnValue(throwError(() => new Error('Remove failed')));

      const collaborator = mockCollaborators[0];
      await component.removeCollaborator(collaborator);

      expect(snackBar.open).toHaveBeenCalledWith(
        'Failed to remove collaborator',
        'Close',
        { duration: 3000 }
      );
    });

    it('should not update collaborator without project', async () => {
      (projectStateService.project as ReturnType<typeof signal>).set(undefined);
      await component.updateCollaboratorRole(
        mockCollaborators[0],
        CollaboratorRole.Admin
      );
      expect(collaborationService.updateCollaborator).not.toHaveBeenCalled();
    });

    it('should not remove collaborator without project', async () => {
      (projectStateService.project as ReturnType<typeof signal>).set(undefined);
      await component.removeCollaborator(mockCollaborators[0]);
      expect(collaborationService.removeCollaborator).not.toHaveBeenCalled();
    });

    it('should toggle invite form', () => {
      expect(component['showInviteForm']()).toBe(false);

      component.toggleInviteForm();
      expect(component['showInviteForm']()).toBe(true);

      component.toggleInviteForm();
      expect(component['showInviteForm']()).toBe(false);
    });

    it('should reset invite form', () => {
      component.inviteModel.set({
        inviteUsername: 'someone',
        inviteRole: CollaboratorRole.Admin,
      });

      component.resetInviteForm();

      expect(component.inviteModel().inviteUsername).toBe('');
      expect(component.inviteModel().inviteRole).toBe(CollaboratorRole.Viewer);
    });

    it('should not invite collaborator without project', async () => {
      (projectStateService.project as ReturnType<typeof signal>).set(undefined);
      component.inviteModel.update(m => ({ ...m, inviteUsername: 'newuser' }));
      await component.inviteCollaborator();
      expect(collaborationService.inviteCollaborator).not.toHaveBeenCalled();
    });

    it('should open authorized apps settings and reload collaborators', async () => {
      const reloadSpy = vi.spyOn(component, 'loadCollaborators');

      await component.openAuthorizedAppsSettings();

      expect(dialogGateway.openUserSettingsDialog).toHaveBeenCalledWith(
        'authorized-apps'
      );
      expect(reloadSpy).toHaveBeenCalled();
    });
  });

  describe('Section Navigation', () => {
    it('should select a section', () => {
      component.selectSection('sync');
      expect(component['selectedSection']()).toBe('sync');
    });
  });

  describe('Project Rename', () => {
    it.each<{ name: string; slug: string; valid: boolean }>([
      {
        name: 'should validate slug - empty slug is invalid',
        slug: '',
        valid: false,
      },
      {
        name: 'should validate slug - too short slug is invalid',
        slug: 'ab',
        valid: false,
      },
      {
        name: 'should validate slug - valid slug with 3 chars',
        slug: 'abc',
        valid: true,
      },
    ])('$name', ({ slug, valid }) => {
      component['renameModel'].set({ newProjectSlug: slug });
      expect(component.isValidSlug()).toBe(valid);
    });

    it('should validate slug - invalid chars are rejected', () => {
      component['renameModel'].set({ newProjectSlug: 'invalid_slug' });
      expect(component.isValidSlug()).toBe(false);

      component['renameModel'].set({ newProjectSlug: 'Invalid' });
      expect(component.isValidSlug()).toBe(false);

      component['renameModel'].set({ newProjectSlug: 'has spaces' });
      expect(component.isValidSlug()).toBe(false);
    });

    it('says so when a typed slug would be refused', () => {
      component['renameModel'].set({ newProjectSlug: '' });
      expect(component.isSlugMalformed()).toBe(false);

      component['renameModel'].set({ newProjectSlug: 'My Book' });
      expect(component.isSlugMalformed()).toBe(true);

      component['renameModel'].set({ newProjectSlug: 'my-book' });
      expect(component.isSlugMalformed()).toBe(false);
    });

    it('should validate slug - same as current slug is invalid', () => {
      component['renameModel'].set({ newProjectSlug: 'test-project' });
      expect(component.isValidSlug()).toBe(false);
    });

    it('should cancel rename form', () => {
      component['showRenameForm'].set(true);
      component['renameModel'].set({ newProjectSlug: 'some-slug' });
      component['renameError'].set('Some error');

      component.cancelRename();

      expect(component['showRenameForm']()).toBe(false);
      expect(component['renameModel']().newProjectSlug).toBe('');
      expect(component['renameError']()).toBeNull();
    });

    it('should not rename if slug is invalid', async () => {
      component['renameModel'].set({ newProjectSlug: '' });
      await component.renameProject();
      expect(projectsService.updateProject).not.toHaveBeenCalled();
    });

    it('offers renaming on a server profile', () => {
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="rename-project-card"]'
        )
      ).not.toBeNull();
    });

    it('hides renaming and never calls the server outside a server profile', async () => {
      (setupService.getMode as ReturnType<typeof vi.fn>).mockReturnValue(
        'local'
      );
      fixture.destroy();
      fixture = TestBed.createComponent(SettingsTabComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();

      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="rename-project-card"]'
        )
      ).toBeNull();
      component['renameModel'].set({ newProjectSlug: 'new-slug' });
      await component.renameProject();
      expect(projectsService.updateProject).not.toHaveBeenCalled();
    });

    it('should not rename if no project', async () => {
      (projectStateService.project as ReturnType<typeof signal>).set(undefined);
      component['renameModel'].set({ newProjectSlug: 'new-slug' });
      await component.renameProject();
      expect(projectsService.updateProject).not.toHaveBeenCalled();
    });

    it('should call API to rename project with valid slug', async () => {
      component['renameModel'].set({ newProjectSlug: 'new-slug' });
      await component.renameProject();

      expect(projectsService.updateProject).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        { slug: 'new-slug' }
      );
      expect(snackBar.open).toHaveBeenCalledWith(
        expect.stringContaining('renamed'),
        'Close',
        expect.any(Object)
      );
    });

    describe('after a successful rename', () => {
      let location: { href: string };

      beforeEach(() => {
        location = { href: '' };
        vi.stubGlobal('location', location);
      });

      afterEach(() => {
        vi.unstubAllGlobals();
      });

      it('carries activation and local data to the new slug in one pass, then reloads there', async () => {
        component['renameModel'].set({ newProjectSlug: 'new-slug' });
        await component.renameProject();

        const disconnectOrder = vi.mocked(projectStateService.disconnectSync!)
          .mock.invocationCallOrder[0];
        const clearOrder =
          localProjectData.clearForNewProject.mock.invocationCallOrder[0];
        const activateOrder = vi.mocked(projectActivation.activate!).mock
          .invocationCallOrder[0];
        const migrateOrder = vi.mocked(renameMigration.migrateProject!).mock
          .invocationCallOrder[0];
        expect(disconnectOrder).toBeLessThan(clearOrder);
        expect(clearOrder).toBeLessThan(activateOrder);
        expect(activateOrder).toBeLessThan(migrateOrder);
        // What a deleted project left there would get into this one
        expect(localProjectData.clearForNewProject).toHaveBeenCalledWith(
          'testuser',
          'new-slug'
        );
        expect(projectActivation.activate).toHaveBeenCalledWith(
          'testuser/new-slug'
        );
        // One migration does the whole move; the storage rename is not
        // run a second time on top of it
        expect(renameMigration.migrateProject).toHaveBeenCalledTimes(1);
        expect(renameMigration.migrateProject).toHaveBeenCalledWith(
          'testuser',
          'test-project',
          'new-slug'
        );
        expect(storageContext.renameProjectInContext).not.toHaveBeenCalled();
        expect(location.href).toBe('/testuser/new-slug/settings');
      });

      it('still reloads on the new slug when moving local data fails', async () => {
        const errorSpy = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});
        (
          projectActivation.activate as ReturnType<typeof vi.fn>
        ).mockRejectedValue(new Error('idb closed'));
        (
          renameMigration.migrateProject as ReturnType<typeof vi.fn>
        ).mockRejectedValue(new Error('migrate failed'));

        component['renameModel'].set({ newProjectSlug: 'new-slug' });
        await component.renameProject();

        expect(location.href).toBe('/testuser/new-slug/settings');
        expect(component['renameError']()).toBeNull();
        expect(errorSpy).toHaveBeenCalledTimes(2);
      });

      it('logs databases that could not be moved and still reloads', async () => {
        const errorSpy = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});
        (
          renameMigration.migrateProject as ReturnType<typeof vi.fn>
        ).mockResolvedValue({
          documentsMigrated: 1,
          documentsFailed: 1,
          errors: ['Failed to copy a to b: boom'],
          success: false,
        });

        component['renameModel'].set({ newProjectSlug: 'new-slug' });
        await component.renameProject();

        expect(errorSpy).toHaveBeenCalledWith('Failed to migrate local data:', [
          'Failed to copy a to b: boom',
        ]);
        expect(location.href).toBe('/testuser/new-slug/settings');
      });
    });

    it('does not touch local state when the rename fails', async () => {
      (
        projectsService.updateProject as ReturnType<typeof vi.fn>
      ).mockReturnValue(throwError(() => new Error('Slug already exists')));

      component['renameModel'].set({ newProjectSlug: 'existing-slug' });
      await component.renameProject();

      expect(projectStateService.disconnectSync).not.toHaveBeenCalled();
      expect(projectActivation.activate).not.toHaveBeenCalled();
      expect(renameMigration.migrateProject).not.toHaveBeenCalled();
    });

    it('should set isRenaming during rename operation', async () => {
      component['renameModel'].set({ newProjectSlug: 'new-slug' });

      expect(component['isRenaming']()).toBe(false);

      const renamePromise = component.renameProject();
      // isRenaming should be true during the operation
      expect(component['isRenaming']()).toBe(true);

      await renamePromise;
      // isRenaming should be false after completion
      expect(component['isRenaming']()).toBe(false);
    });

    it('should handle rename error', async () => {
      (
        projectsService.updateProject as ReturnType<typeof vi.fn>
      ).mockReturnValue(throwError(() => new Error('Slug already exists')));

      component['renameModel'].set({ newProjectSlug: 'existing-slug' });
      await component.renameProject();

      expect(component['renameError']()).toBe('Slug already exists');
      expect(component['isRenaming']()).toBe(false);
    });

    it('should handle rename error without message', async () => {
      (
        projectsService.updateProject as ReturnType<typeof vi.fn>
      ).mockReturnValue(throwError(() => 'Unknown error'));

      component['renameModel'].set({ newProjectSlug: 'some-slug' });
      await component.renameProject();

      expect(component['renameError']()).toBe(
        'A project with this slug may already exist'
      );
    });

    it('should have unsent changes sent before asking about the local data reset', async () => {
      const getDatabasesSpy = vi.spyOn(component as any, 'getProjectDatabases');

      await component.resetLocalData();

      const { check } = vi.mocked(dialogGateway.openConfirmationDialog!).mock
        .calls[0][0];
      const onProgress = vi.fn();
      const found = { requireConfirmationText: 'DELETE' };
      localCopyCheck.checkProject.mockResolvedValue(found);
      await expect(check!(onProgress)).resolves.toBe(found);
      expect(localCopyCheck.checkProject).toHaveBeenCalledWith(
        projectStateService.project!(),
        onProgress,
        'documents'
      );
      // The answer was no
      expect(getDatabasesSpy).not.toHaveBeenCalled();
    });

    it.each(['local', 'cloud'])(
      'should not offer or run a reset in a %s profile, which may hold the only copy',
      async mode => {
        (setupService.getMode as ReturnType<typeof vi.fn>).mockReturnValue(
          mode
        );
        fixture.destroy();
        fixture = TestBed.createComponent(SettingsTabComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
        component['selectedSection'].set('sync');
        fixture.detectChanges();

        expect(
          (fixture.nativeElement as HTMLElement).querySelector(
            '[data-testid="reset-local-data-button"]'
          )
        ).toBeNull();

        await component.resetLocalData();
        expect(dialogGateway.openConfirmationDialog).not.toHaveBeenCalled();
      }
    );

    it('should refuse a reset while edits may not have reached the server', async () => {
      (
        projectStateService.getSyncState as WritableSignal<DocumentSyncState>
      ).set(DocumentSyncState.Unavailable);

      await component.resetLocalData();

      expect(dialogGateway.openConfirmationDialog).not.toHaveBeenCalled();
      expect(snackBar.open).toHaveBeenCalledOnce();
    });

    it('keeps local data when the connection drops while asking', async () => {
      vi.mocked(dialogGateway.openConfirmationDialog!).mockImplementation(
        () => {
          (
            projectStateService.getSyncState as WritableSignal<DocumentSyncState>
          ).set(DocumentSyncState.Local);
          return Promise.resolve(true);
        }
      );
      const getDatabasesSpy = vi.spyOn(component as any, 'getProjectDatabases');

      await component.resetLocalData();

      expect(getDatabasesSpy).not.toHaveBeenCalled();
      expect(snackBar.open).toHaveBeenCalledOnce();
      expect(component['isResettingLocalData']()).toBe(false);
    });

    it('should reset local data and schedule a reload', async () => {
      vi.useFakeTimers();
      vi.mocked(dialogGateway.openConfirmationDialog!).mockResolvedValue(true);
      vi.spyOn(component as any, 'getProjectDatabases').mockResolvedValue([
        'db-one',
        'db-two',
      ]);
      vi.spyOn(component as any, 'deleteDatabase').mockResolvedValue(undefined);

      const reloadSpy = vi.fn();
      vi.stubGlobal('location', { reload: reloadSpy });

      await component.resetLocalData();
      vi.advanceTimersByTime(1000);

      expect((component as any).deleteDatabase).toHaveBeenCalledTimes(2);
      expect(snackBar.open).toHaveBeenCalledWith(
        'Local data cleared. Reloading project...',
        'Close',
        { duration: 3000 }
      );
      expect(reloadSpy).toHaveBeenCalled();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    });

    it('should handle local data reset failures', async () => {
      vi.mocked(dialogGateway.openConfirmationDialog!).mockResolvedValue(true);
      vi.spyOn(component as any, 'getProjectDatabases').mockRejectedValue(
        new Error('db lookup failed')
      );

      await component.resetLocalData();

      expect(snackBar.open).toHaveBeenCalledWith(
        'Failed to reset local data',
        'Close',
        { duration: 5000 }
      );
      expect(component['isResettingLocalData']()).toBe(false);
    });

    it('should enumerate project databases from IndexedDB when supported', async () => {
      vi.stubGlobal('indexedDB', {
        databases: vi.fn().mockResolvedValue([
          { name: 'local:testuser:test-project:elements' },
          { name: 'local:testuser:test-project:doc-1' },
          { name: 'local:worldbuilding:testuser:test-project:char-1' },
          { name: 'local:someone-else:other-project:elements' },
          // Other profiles' copies of the same project are left alone
          { name: 'srv:abc123:testuser:test-project:doc-1' },
          { name: 'srv:abc123:worldbuilding:testuser:test-project:char-1' },
          { name: 'worldbuilding:testuser:test-project:char-2' },
          // A project whose slug starts with this one's
          { name: 'local:testuser:test-project-2:doc-1' },
          { name: 'local:worldbuilding:testuser:test-project-2:char-1' },
        ]),
      });

      const databases = await (component as any).getProjectDatabases(
        'testuser',
        'test-project'
      );

      expect(databases).toEqual([
        'local:testuser:test-project:elements',
        'local:testuser:test-project:doc-1',
        'local:worldbuilding:testuser:test-project:char-1',
      ]);
    });

    it('should fall back to known database patterns when IndexedDB enumeration is unavailable', async () => {
      (projectStateService.elements as ReturnType<typeof signal>).set([
        { id: 'doc-1' },
        { id: 'doc-2' },
      ]);
      vi.stubGlobal('indexedDB', {
        databases: vi.fn().mockResolvedValue([]),
      });

      const databases = await (component as any).getProjectDatabases(
        'testuser',
        'test-project'
      );

      expect(databases).toEqual([
        'local:testuser:test-project:elements',
        'local:testuser:test-project:doc-1',
        'local:worldbuilding:testuser:test-project:doc-1',
        'local:testuser:test-project:doc-2',
        'local:worldbuilding:testuser:test-project:doc-2',
      ]);
    });

    it('should resolve when deleting an IndexedDB database succeeds', async () => {
      const request: Record<string, (() => void) | undefined> = {};
      vi.stubGlobal('indexedDB', {
        deleteDatabase: vi.fn().mockImplementation(() => request),
      });

      const promise = (component as any).deleteDatabase('test-db');
      request['onsuccess']?.();

      await expect(promise).resolves.toBeUndefined();
    });

    it('should reject when deleting an IndexedDB database fails', async () => {
      const request: Record<string, (() => void) | undefined> = {};
      vi.stubGlobal('indexedDB', {
        deleteDatabase: vi.fn().mockImplementation(() => request),
      });

      const promise = (component as any).deleteDatabase('test-db');
      request['onerror']?.();

      await expect(promise).rejects.toThrow(
        'Failed to delete database: test-db'
      );
    });

    it('should resolve and warn when an IndexedDB delete is blocked', async () => {
      const request: Record<string, (() => void) | undefined> = {};
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.stubGlobal('indexedDB', {
        deleteDatabase: vi.fn().mockImplementation(() => request),
      });

      const promise = (component as any).deleteDatabase('test-db');
      request['onblocked']?.();

      await expect(promise).resolves.toBeUndefined();
      expect(warnSpy).toHaveBeenCalledWith(
        'Database test-db delete was blocked'
      );
    });
  });

  describe('Project Actions', () => {
    it('should export project successfully', async () => {
      await component.exportProject();

      expect(exportService.exportProject).toHaveBeenCalled();
      expect(snackBar.open).toHaveBeenCalledWith(
        'Project exported successfully',
        'Close',
        expect.any(Object)
      );
    });

    it('starts no second export while one is running', async () => {
      const button = (
        fixture.nativeElement as HTMLElement
      ).querySelector<HTMLButtonElement>(
        '[data-testid="export-project-button"]'
      )!;
      expect(button.disabled).toBe(false);

      exportService.isExporting!.set(true);
      await fixture.whenStable();

      expect(button.disabled).toBe(true);
    });

    it.each([
      ['media', { mediaIncomplete: true }, 'some media files could not be'],
      ['changes', { mayBeOutdated: true }, 'what is saved on this device'],
      [
        'changes and media',
        { mayBeOutdated: true, mediaIncomplete: true },
        'what is saved on this device',
      ],
    ])('says that %s may be missing', async (_what, lacks, message) => {
      vi.mocked(exportService.exportProject!).mockResolvedValue({
        ...COMPLETE_EXPORT,
        ...lacks,
      });

      await component.exportProject();

      expect(snackBar.open).toHaveBeenCalledWith(
        expect.stringContaining(message),
        'Close',
        { duration: 8000 }
      );
    });

    it.each([
      [['Storm', 'Letter'], 'without the text of Storm, Letter:'],
      [
        ['Storm', 'Letter', 'Ada', 'Mast', 'Port'],
        'without the text of Storm, Letter, Ada and 2 more:',
      ],
    ])('names %s and stays until it is closed', async (missing, message) => {
      vi.mocked(exportService.exportProject!).mockResolvedValue({
        missing,
        mayBeOutdated: true,
        mediaIncomplete: true,
      });

      await component.exportProject();

      expect(snackBar.open).toHaveBeenCalledWith(
        expect.stringContaining(message),
        'Close',
        { duration: undefined }
      );
    });

    it('should handle export error', async () => {
      (
        exportService.exportProject as ReturnType<typeof vi.fn>
      ).mockRejectedValue(new Error('Export failed'));

      await component.exportProject();

      expect(snackBar.open).toHaveBeenCalledWith(
        'Failed to export project',
        'Close',
        expect.any(Object)
      );
    });

    it('should open import dialog', () => {
      component.importProject();

      expect(dialogGateway.openImportProjectDialog).toHaveBeenCalled();
    });

    it('should navigate to an imported project after snackbar action', async () => {
      (
        dialogGateway.openImportProjectDialog as ReturnType<typeof vi.fn>
      ).mockResolvedValue({
        success: true,
        username: 'importer',
        slug: 'imported-project',
      });

      component.importProject();
      await Promise.resolve();

      expect(snackBar.open).toHaveBeenCalledWith(
        'Project imported successfully!',
        'View',
        { duration: 5000 }
      );
      // Not to a project of the owner of the one that is open
      expect(router.navigate).toHaveBeenCalledWith([
        '/',
        'importer',
        'imported-project',
      ]);
    });

    it('should delete a project after confirmation', async () => {
      (
        dialogGateway.openConfirmationDialog as ReturnType<typeof vi.fn>
      ).mockResolvedValue(true);

      let leave = (): void => {};
      vi.mocked(router.navigate!).mockReturnValue(
        new Promise<boolean>(resolve => (leave = () => resolve(true)))
      );

      await component.deleteProject();

      expect(projectService.deleteProject).toHaveBeenCalledWith(
        'testuser',
        'test-project'
      );
      expect(router.navigate).toHaveBeenCalledWith(['/']);
      // Leaving a project keeps versions of the chapters that were written in
      expect(autoSnapshots.clearDirtyState).toHaveBeenCalledBefore(
        vi.mocked(router.navigate!)
      );
      // The page still has its documents open
      expect(localProjectData.removeDeleted).not.toHaveBeenCalled();

      leave();
      await vi.waitFor(() => {
        expect(localProjectData.removeDeleted).toHaveBeenCalledWith(
          'testuser',
          'test-project'
        );
      });
    });

    it('should not delete a project when confirmation is rejected', async () => {
      await component.deleteProject();

      expect(projectService.deleteProject).not.toHaveBeenCalled();
    });

    it('should handle project deletion failures', async () => {
      (
        dialogGateway.openConfirmationDialog as ReturnType<typeof vi.fn>
      ).mockResolvedValue(true);
      (
        projectService.deleteProject as ReturnType<typeof vi.fn>
      ).mockRejectedValue(new Error('delete failed'));

      await component.deleteProject();

      expect(snackBar.open).toHaveBeenCalledWith(
        'Failed to delete project',
        'Close',
        { duration: 5000 }
      );
      expect(component['isDeleting']()).toBe(false);
      expect(router.navigate).not.toHaveBeenCalled();
      expect(localProjectData.removeDeleted).not.toHaveBeenCalled();
    });
  });
});
