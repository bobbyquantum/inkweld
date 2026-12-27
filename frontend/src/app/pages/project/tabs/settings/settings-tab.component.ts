import { Clipboard } from '@angular/cdk/clipboard';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  type OnDestroy,
  signal,
} from '@angular/core';
import { form, FormField, pattern, required } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialog } from '@angular/material/dialog';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatListModule } from '@angular/material/list';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import {
  type MatSlideToggleChange,
  MatSlideToggleModule,
} from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import { McpEndpointComponent } from '@components/mcp-endpoint/mcp-endpoint.component';
import { RelationshipsTabComponent } from '@components/relationships-tab/relationships-tab.component';
import { TagsTabComponent } from '@components/tags-tab/tags-tab.component';
import { TemplatesTabComponent } from '@components/templates-tab/templates-tab.component';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { CollaborationService as CollaborationApiService } from '@inkweld/api/collaboration.service';
import { ProjectsService } from '@inkweld/api/projects.service';
import {
  type Collaborator,
  CollaboratorCollaboratorType,
  CollaboratorRole,
  InvitationStatus,
  type UpdateProjectRequest,
} from '@inkweld/index';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { DocumentSyncState } from '@models/document-sync-state';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { PublicProjectContextService } from '@services/core/public-project-context.service';
import { SetupService } from '@services/core/setup.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { SystemConfigService } from '@services/core/system-config.service';
import { LocalProjectDataService } from '@services/local/local-project-data.service';
import {
  MediaQuotaExceededError,
  MediaSyncService,
} from '@services/local/media-sync.service';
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
import { appUrl } from '@utils/app-base';
import { copyText } from '@utils/copy-text';
import { formatBytes } from '@utils/format-bytes';
import { publicProjectUrl } from '@utils/public-project-link';
import { firstValueFrom } from 'rxjs';

import { GeneratorsSettingsComponent } from './generators-settings/generators-settings.component';
import { TimeSystemsSettingsComponent } from './time-systems-settings/time-systems-settings.component';

/**
 * Project Settings Tab Component
 *
 * Provides project-specific settings including:
 * - MCP connection instructions for external tools
 * - Media sync status (moved from user settings)
 * - Future: Collaboration settings
 */
/** A public link's optional extras: the project's comments and activity. */
type PublicSharingOption = 'publicComments' | 'publicActivity';

/** How many chapters a message names before it only counts the others. */
const MISSING_NAMES_SHOWN = 3;

/**
 * What the server said was wrong, when it said so. `error` is only the status
 * in words ("Not Found") if there is a `message` beside it.
 */
function serverErrorMessage(error: unknown): string | null {
  if (!(error instanceof HttpErrorResponse)) return null;
  const body = error.error as { error?: unknown; message?: unknown } | null;
  const text = body?.message ?? body?.error;
  return typeof text === 'string' ? text : null;
}

@Component({
  selector: 'app-settings-tab',
  templateUrl: './settings-tab.component.html',
  styleUrls: ['./settings-tab.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    TooltipAriaLabelDirective,
    DatePipe,
    FormField,
    MatButtonModule,
    MatCardModule,
    MatChipsModule,
    MatExpansionModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatListModule,
    MatMenuModule,
    MatProgressBarModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
    NgTemplateOutlet,
    TranslocoModule,
    McpEndpointComponent,
    RelationshipsTabComponent,
    TagsTabComponent,
    TemplatesTabComponent,
    TimeSystemsSettingsComponent,
    GeneratorsSettingsComponent,
  ],
})
export class SettingsTabComponent implements OnDestroy {
  protected readonly publicContext = inject(PublicProjectContextService);
  private readonly clipboard = inject(Clipboard);
  // Sidenav / responsive layout
  protected useSidenav = signal(true);
  protected readonly selectedSection = signal<string>('actions');
  private readonly resizeCleanup: (() => void) | null = null;

  // Section definitions — dynamically computed based on access level
  protected readonly sections = computed(() => {
    const sections = [
      { key: 'actions', icon: 'build', label: 'settings.sections.actions' },
    ];

    if (this.projectState.accessLoaded() && this.projectState.canWrite()) {
      sections.push(
        {
          key: 'templates',
          icon: 'description',
          label: 'settings.sections.templates',
        },
        {
          key: 'relationships',
          icon: 'hub',
          label: 'settings.sections.relationships',
        },
        { key: 'tags', icon: 'local_offer', label: 'settings.sections.tags' },
        {
          key: 'time-systems',
          icon: 'schedule',
          label: 'settings.sections.timeSystems',
        },
        {
          key: 'generators',
          icon: 'casino',
          label: 'settings.sections.generators',
        }
      );
    }

    sections.push({
      key: 'sync',
      icon: 'sync',
      label: 'settings.sections.sync',
    });

    if (this.projectState.accessLoaded() && this.projectState.isOwner()) {
      sections.push({
        key: 'collaboration',
        icon: 'group',
        label: 'settings.sections.collaboration',
      });
      if (!this.isAiKillSwitchEnabled() && this.isMcpEnabled()) {
        sections.push({
          key: 'mcp',
          icon: 'key',
          label: 'settings.sections.mcp',
        });
      }
      sections.push({
        key: 'danger',
        icon: 'warning',
        label: 'settings.dangerZone.title',
      });
    }

    return sections;
  });

  // Expansion states for accordion (mobile)
  protected actionsExpanded = signal(true);
  protected templatesExpanded = signal(false);
  protected relationshipsExpanded = signal(false);
  protected tagsExpanded = signal(false);
  protected timeSystemsExpanded = signal(false);
  protected generatorsExpanded = signal(false);
  protected syncExpanded = signal(false);
  protected collaborationExpanded = signal(false);
  protected mcpExpanded = signal(false);
  protected dangerExpanded = signal(false);
  protected readonly projectState = inject(ProjectStateService);
  private readonly collaborationService = inject(CollaborationApiService);
  private readonly projectsService = inject(ProjectsService);
  private readonly projectService = inject(UnifiedProjectService);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly snackBar = inject(MatSnackBar);
  private readonly setupService = inject(SetupService);
  private readonly storageContext = inject(StorageContextService);
  private readonly localCopyCheck = inject(LocalCopyCheckService);
  private readonly mediaSyncService = inject(MediaSyncService);
  private readonly systemConfigService = inject(SystemConfigService);
  protected readonly exportService = inject(ProjectExportService);
  private readonly transloco = inject(TranslocoService);
  private readonly projectActivation = inject(ProjectActivationService);
  private readonly renameMigration = inject(ProjectRenameMigrationService);
  private readonly localProjectData = inject(LocalProjectDataService);
  private readonly autoSnapshots = inject(AutoSnapshotService);

  // MCP settings are only visible when AI is on for this user: the admin's
  // kill switch is off and the user has chosen "Allow AI".
  protected readonly isAiKillSwitchEnabled =
    this.systemConfigService.isAiOffForUser;
  // MCP access as a whole (the AI kill switch still takes precedence).
  protected readonly isMcpEnabled = this.systemConfigService.isMcpEnabled;
  private readonly dialog = inject(MatDialog);

  // Current mode (server or offline)
  protected readonly currentMode = this.setupService.getMode();

  // Reset local data state
  protected readonly isResettingLocalData = signal(false);

  // Danger zone: project rename state
  protected readonly showRenameForm = signal(false);
  protected readonly isRenaming = signal(false);
  protected readonly renameError = signal<string | null>(null);
  readonly renameModel = signal<{ newProjectSlug: string }>({
    newProjectSlug: '',
  });
  readonly renameForm = form(this.renameModel, schemaPath => {
    required(schemaPath.newProjectSlug);
    pattern(schemaPath.newProjectSlug, /^[a-z0-9-]+$/, {
      message: 'validation.lowercaseHyphens',
    });
  });

  // Danger zone: project delete state
  protected readonly isDeleting = signal(false);

  // Collaboration state
  protected readonly collaborators = signal<Collaborator[]>([]);
  protected readonly isLoadingCollaborators = signal(true);
  protected readonly collaboratorsError = signal<string | null>(null);
  protected readonly showInviteForm = signal(false);

  // Computed signals for filtering human collaborators vs OAuth apps
  protected readonly humanCollaborators = computed(() =>
    this.collaborators().filter(
      c => c.collaboratorType !== CollaboratorCollaboratorType.OauthApp
    )
  );
  protected readonly oauthAppCollaborators = computed(() =>
    this.collaborators().filter(
      c => c.collaboratorType === CollaboratorCollaboratorType.OauthApp
    )
  );
  protected readonly isInviting = signal(false);
  readonly inviteModel = signal<{
    inviteUsername: string;
    inviteRole: CollaboratorRole;
  }>({
    inviteUsername: '',
    inviteRole: CollaboratorRole.Viewer,
  });
  readonly inviteForm = form(this.inviteModel);

  // Role options for dropdown
  protected readonly roleOptions = [
    {
      value: CollaboratorRole.Viewer,
      label: 'settings.collaboration.roles.viewer',
      description: 'settings.collaboration.roles.viewerDesc',
    },
    {
      value: CollaboratorRole.Editor,
      label: 'settings.collaboration.roles.editor',
      description: 'settings.collaboration.roles.editorDesc',
    },
    {
      value: CollaboratorRole.Admin,
      label: 'settings.collaboration.roles.admin',
      description: 'settings.collaboration.roles.adminDesc',
    },
  ];

  /** Transloco key for a role's name, for the role menu button. */
  protected roleLabel(role: CollaboratorRole): string {
    return (
      this.roleOptions.find(opt => opt.value === role)?.label ??
      'settings.collaboration.roles.viewer'
    );
  }

  // Media sync state
  protected readonly projectKey = computed(() => {
    const project = this.projectState.project();
    if (!project) return null;
    return `${project.username}/${project.slug}`;
  });
  protected readonly isUpdatingPublicSharing = signal(false);
  /** What a public link shows besides the project itself, off by default. */
  protected readonly publicSharingOptions: readonly {
    key: PublicSharingOption;
    label: string;
    hint: string;
  }[] = [
    {
      key: 'publicComments',
      label: 'project.publicSharing.showComments',
      hint: 'project.publicSharing.showCommentsHint',
    },
    {
      key: 'publicActivity',
      label: 'project.publicSharing.showActivity',
      hint: 'project.publicSharing.showActivityHint',
    },
  ];
  protected readonly publicShareUrl = computed(() => {
    const project = this.projectState.project();
    if (!project?.isPublic) return null;
    // Names the owner's server when the page it opens couldn't work it out:
    // the app is served from a different address than the server.
    return publicProjectUrl(
      project.username,
      project.slug,
      this.setupService.getServerUrl() ?? ''
    );
  });

  // Server-side storage size for this project (server mode only)
  protected readonly serverStorageSize = signal<{
    dataBytes: number;
    mediaBytes: number;
    totalBytes: number;
  } | null>(null);
  protected readonly isLoadingStorageSize = signal(false);
  protected readonly storageSizeError = signal<string | null>(null);
  /** Increments each time a storage-size request starts; guards stale responses. */
  private storageSizeRequestId = 0;

  /**
   * Reactive sync state that automatically updates when background syncs
   * (periodic, WebSocket, initial) modify the MediaSyncService's internal state.
   */
  protected readonly mediaSyncState = computed(() => {
    const key = this.projectKey();
    if (!key) return null;
    return this.mediaSyncService.getSyncState(key)();
  });

  constructor() {
    // Watch for project changes and trigger initial sync status check
    effect(() => {
      const key = this.projectKey();
      if (
        key &&
        this.currentMode === 'server' &&
        !this.publicContext.active()
      ) {
        void this.checkMediaSyncStatus();
        void this.loadCollaborators();
        void this.loadServerStorageSize();
      }
    });

    // Responsive layout: sidenav on >= 760px, accordion on mobile
    const browserWindow = globalThis.window;
    if (browserWindow) {
      const updateLayout = (): void => {
        this.useSidenav.set(browserWindow.innerWidth >= 760);
      };
      updateLayout();
      browserWindow.addEventListener('resize', updateLayout);
      this.resizeCleanup = () =>
        browserWindow.removeEventListener('resize', updateLayout);
    }

    // Honor ?section=<key> query param (e.g. deep link from timeline tab).
    // Deferred via effect() because write-gated sections (like time-systems)
    // only appear once canWrite() resolves, which may happen after init.
    const requestedSection = this.route.snapshot.queryParamMap.get('section');
    if (requestedSection) {
      let applied = false;
      effect(() => {
        if (applied) return;
        const validKeys = this.sections().map(s => s.key);
        if (validKeys.includes(requestedSection)) {
          applied = true;
          this.selectedSection.set(requestedSection);
          this.expandSection(requestedSection);
        }
      });
    }
  }

  ngOnDestroy(): void {
    if (this.resizeCleanup) {
      this.resizeCleanup();
    }
  }

  /** Select a section by key */
  selectSection(section: string): void {
    this.selectedSection.set(section);
  }

  /** Expand the accordion panel for the given section key (mobile layout). */
  private expandSection(key: string): void {
    const map: Record<string, ReturnType<typeof signal<boolean>> | undefined> =
      {
        actions: this.actionsExpanded,
        templates: this.templatesExpanded,
        relationships: this.relationshipsExpanded,
        tags: this.tagsExpanded,
        'time-systems': this.timeSystemsExpanded,
        generators: this.generatorsExpanded,
        sync: this.syncExpanded,
        collaboration: this.collaborationExpanded,
        mcp: this.mcpExpanded,
        danger: this.dangerExpanded,
      };
    map[key]?.set(true);
  }

  // =====================
  // Collaboration
  // =====================

  async loadCollaborators(): Promise<void> {
    const project = this.projectState.project();
    if (!project || this.currentMode !== 'server') {
      this.collaborators.set([]);
      this.isLoadingCollaborators.set(false);
      return;
    }

    this.isLoadingCollaborators.set(true);
    this.collaboratorsError.set(null);

    try {
      const collabs = await firstValueFrom(
        this.collaborationService.listCollaborators(
          project.username,
          project.slug
        )
      );
      this.collaborators.set(collabs);
    } catch (error) {
      console.error('Failed to load collaborators:', error);
      this.collaboratorsError.set(
        this.transloco.translate('settings.collaboration.loadFailed')
      );
    } finally {
      this.isLoadingCollaborators.set(false);
    }
  }

  /** Turn the project's public link on or off. */
  async togglePublicSharing(): Promise<void> {
    const project = this.projectState.project();
    if (project) {
      await this.updatePublicSharing({ isPublic: !project.isPublic });
    }
  }

  /** Show or hide comments or activity to a public link's readers. */
  async onPublicSharingOptionToggle(
    option: PublicSharingOption,
    event: MatSlideToggleChange
  ): Promise<void> {
    const project = this.projectState.project();
    if (project) {
      await this.updatePublicSharing({ [option]: !project[option] });
    }
    event.source.checked = !!this.projectState.project()?.[option];
  }

  /**
   * Save a change to what the public link shows. Only the owner may change
   * it; a response that lands after a project switch is ignored.
   */
  private async updatePublicSharing(
    change: Pick<UpdateProjectRequest, 'isPublic' | PublicSharingOption>
  ): Promise<void> {
    const project = this.projectState.project();
    if (
      !project ||
      !this.projectState.isOwner() ||
      this.currentMode !== 'server' ||
      this.isUpdatingPublicSharing()
    ) {
      return;
    }

    this.isUpdatingPublicSharing.set(true);
    try {
      const updated = await this.projectService.updateProject(
        project.username,
        project.slug,
        change,
        // Visibility must never look saved before the server has it: a queued
        // "turn off" would leave the project public while showing it private.
        { queueIfOffline: false }
      );
      if (this.projectState.project()?.id === project.id) {
        this.projectState.updateProject(updated);
      }
    } catch (error) {
      console.error('Failed to update public project sharing:', error);
      this.snackBar.open(
        this.transloco.translate('project.publicSharing.updateFailed'),
        this.transloco.translate('close'),
        { duration: 5000 }
      );
    } finally {
      this.isUpdatingPublicSharing.set(false);
    }
  }

  /** The switch stays bound to the project, so snap it back if nothing changed. */
  async onPublicSharingToggle(event: MatSlideToggleChange): Promise<void> {
    await this.togglePublicSharing();
    event.source.checked = !!this.projectState.project()?.isPublic;
  }

  async copyPublicShareLink(): Promise<void> {
    const url = this.publicShareUrl();
    if (!url) return;

    try {
      await copyText(url, this.clipboard);
      this.snackBar.open(
        this.transloco.translate('project.publicSharing.linkCopied'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
    } catch (error) {
      console.error('Failed to copy public project link:', error);
      this.snackBar.open(
        this.transloco.translate('project.publicSharing.copyFailed'),
        this.transloco.translate('close'),
        { duration: 5000 }
      );
    }
  }

  toggleInviteForm(): void {
    this.showInviteForm.update(show => !show);
    if (!this.showInviteForm()) {
      this.resetInviteForm();
    }
  }

  resetInviteForm(): void {
    this.inviteModel.set({
      inviteUsername: '',
      inviteRole: CollaboratorRole.Viewer,
    });
  }

  async inviteCollaborator(): Promise<void> {
    const project = this.projectState.project();
    if (!project || !this.inviteModel().inviteUsername.trim()) {
      return;
    }

    this.isInviting.set(true);

    try {
      const collaborator = await firstValueFrom(
        this.collaborationService.inviteCollaborator(
          project.username,
          project.slug,
          {
            username: this.inviteModel().inviteUsername.trim(),
            role: this.inviteModel().inviteRole,
          }
        )
      );

      this.collaborators.update(collabs => [...collabs, collaborator]);
      const role: string = this.transloco.translate(
        this.roleLabel(this.inviteModel().inviteRole)
      );
      this.snackBar.open(
        this.transloco.translate('settings.collaboration.invitedAs', {
          username: this.inviteModel().inviteUsername.trim(),
          role,
        }),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
      this.resetInviteForm();
      this.showInviteForm.set(false);
    } catch (error) {
      console.error('Failed to invite collaborator:', error);
      const message: string =
        serverErrorMessage(error) ??
        this.transloco.translate('settings.collaboration.inviteFailed');
      this.snackBar.open(message, this.transloco.translate('close'), {
        duration: 5000,
      });
    } finally {
      this.isInviting.set(false);
    }
  }

  async updateCollaboratorRole(
    collaborator: Collaborator,
    newRole: CollaboratorRole
  ): Promise<void> {
    const project = this.projectState.project();
    // Picking the role someone already has is a no-op, not a request
    if (!project || collaborator.role === newRole) return;

    try {
      await firstValueFrom(
        this.collaborationService.updateCollaborator(
          project.username,
          project.slug,
          collaborator.userId,
          { role: newRole }
        )
      );

      this.collaborators.update(collabs =>
        collabs.map(c =>
          c.userId === collaborator.userId ? { ...c, role: newRole } : c
        )
      );

      const role: string = this.transloco.translate(this.roleLabel(newRole));
      this.snackBar.open(
        this.transloco.translate('settings.collaboration.roleUpdated', {
          username: collaborator.username,
          role,
        }),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
    } catch (error) {
      console.error('Failed to update collaborator:', error);
      this.snackBar.open(
        this.transloco.translate('settings.collaboration.roleUpdateFailed'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
    }
  }

  async openAuthorizedAppsSettings(): Promise<void> {
    await this.dialogGateway.openUserSettingsDialog('authorized-apps');
    // Reload collaborators after returning from settings, as grants may have changed
    void this.loadCollaborators();
  }

  async removeCollaborator(collaborator: Collaborator): Promise<void> {
    const project = this.projectState.project();
    if (!project) return;

    try {
      await firstValueFrom(
        this.collaborationService.removeCollaborator(
          project.username,
          project.slug,
          collaborator.userId
        )
      );

      this.collaborators.update(collabs =>
        collabs.filter(c => c.userId !== collaborator.userId)
      );

      this.snackBar.open(
        this.transloco.translate('settings.collaboration.removed', {
          username: collaborator.username,
        }),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
    } catch (error) {
      console.error('Failed to remove collaborator:', error);
      this.snackBar.open(
        this.transloco.translate('settings.collaboration.removeFailed'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
    }
  }

  /** People only: connected apps are listed (and counted) in their own card. */
  getActiveCollaboratorsCount(): number {
    return this.humanCollaborators().filter(
      c => c.status === InvitationStatus.Accepted
    ).length;
  }

  getPendingInvitationsCount(): number {
    return this.humanCollaborators().filter(
      c => c.status === InvitationStatus.Pending
    ).length;
  }

  getRoleIcon(role: CollaboratorRole): string {
    switch (role) {
      case CollaboratorRole.Viewer:
        return 'visibility';
      case CollaboratorRole.Editor:
        return 'edit';
      case CollaboratorRole.Admin:
        return 'admin_panel_settings';
      default:
        return 'person';
    }
  }

  // =====================
  // Reset Local Data
  // =====================

  /** Whether the server has everything; says why not when it doesn't. */
  private canResetLocalData(): boolean {
    if (this.projectState.getSyncState() === DocumentSyncState.Synced) {
      return true;
    }
    this.snackBar.open(
      this.transloco.translate('settings.resetLocal.offline'),
      this.transloco.translate('close'),
      { duration: 6000 }
    );
    return false;
  }

  /**
   * Reset all local IndexedDB data for this project.
   * This will close connections, delete local databases, and reload the project.
   */
  async resetLocalData(): Promise<void> {
    const project = this.projectState.project();
    // Other profiles have no server to download the project from again
    if (!project || this.currentMode !== 'server') return;

    if (!this.canResetLocalData()) return;

    const username = project.username;
    const slug = project.slug;

    // Confirm with user
    const confirmed = await this.dialogGateway.openConfirmationDialog({
      title: this.transloco.translate('settings.resetLocal.title'),
      message: this.transloco.translate('settings.resetLocal.message', {
        title: project.title,
      }),
      confirmText: this.transloco.translate('settings.resetLocal.confirm'),
      cancelText: this.transloco.translate('cancel'),
      check: onProgress =>
        // Files, snapshots and details stay on this device.
        this.localCopyCheck.checkProject(project, onProgress, 'documents'),
    });

    if (!confirmed) return;
    // The connection may have dropped while the question was open.
    if (!this.canResetLocalData()) return;

    this.isResettingLocalData.set(true);

    try {
      // Get all IndexedDB databases
      const databases = await this.getProjectDatabases(username, slug);

      // Delete each database
      // Separate databases, so the deletions are independent.
      await Promise.all(databases.map(dbName => this.deleteDatabase(dbName)));

      // Also clear media for this project
      // The media service stores in 'inkweld-media' with keys like 'projectKey:mediaId'
      // We'll let the project reload handle re-downloading

      this.snackBar.open(
        this.transloco.translate('settings.resetLocal.done'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );

      // Reload the page to force fresh load from server
      setTimeout(() => {
        globalThis.location.reload();
      }, 1000);
    } catch (error) {
      console.error('Failed to reset local data:', error);
      this.snackBar.open(
        this.transloco.translate('settings.resetLocal.failed'),
        this.transloco.translate('close'),
        {
          duration: 5000,
        }
      );
      this.isResettingLocalData.set(false);
    }
  }

  /**
   * Get all IndexedDB databases that belong to this project in the active
   * profile. y-indexeddb creates databases named after the document ID;
   * elements, prose documents and worldbuilding docs all carry the profile
   * prefix.
   */
  private async getProjectDatabases(
    username: string,
    slug: string
  ): Promise<string[]> {
    // Trailing ':' so project "foo" never matches project "foo-bar"
    const projectPrefix = this.storageContext.prefixDocumentId(
      `${username}:${slug}:`
    );
    const worldbuildingPrefix = this.storageContext.prefixDocumentId(
      `worldbuilding:${username}:${slug}:`
    );
    const databases: string[] = [];

    // Try to get all databases (not supported in all browsers)
    if ('databases' in indexedDB) {
      try {
        const allDbs = await indexedDB.databases();
        for (const db of allDbs) {
          if (
            db.name &&
            (db.name.startsWith(projectPrefix) ||
              db.name.startsWith(worldbuildingPrefix))
          ) {
            databases.push(db.name);
          }
        }
      } catch {
        // Fall through to known patterns
      }
    }

    // If we couldn't enumerate, try known patterns
    if (databases.length === 0) {
      // Known document patterns:
      // - {prefix}{username}:{slug}:elements (element tree)
      // - {prefix}{username}:{slug}:{elementId} (prose documents)
      // - {prefix}worldbuilding:{username}:{slug}:{elementId} (worldbuilding data per element)
      databases.push(`${projectPrefix}elements`);

      // Try to get element IDs from current state
      const elements = this.projectState.elements();
      for (const element of elements) {
        databases.push(
          `${projectPrefix}${element.id}`,
          `${worldbuildingPrefix}${element.id}`
        );
      }
    }

    return databases;
  }

  /**
   * Delete a single IndexedDB database
   */
  private deleteDatabase(name: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () =>
        reject(new Error(`Failed to delete database: ${name}`));
      request.onblocked = () => {
        // Database is blocked, but we'll resolve anyway
        console.warn(`Database ${name} delete was blocked`);
        resolve();
      };
    });
  }

  // =====================
  // Media Sync
  // =====================

  /**
   * Load the approximate server-side storage size for the current project.
   * Uses a request id so a late response for a previous project can't
   * overwrite the value shown for the current one.
   */
  async loadServerStorageSize(): Promise<void> {
    const project = this.projectState.project();
    if (!project || this.currentMode !== 'server') return;

    const requestId = ++this.storageSizeRequestId;
    this.isLoadingStorageSize.set(true);
    this.storageSizeError.set(null);
    this.serverStorageSize.set(null);

    try {
      const size = await firstValueFrom(
        this.projectsService.getProjectStorageSize(
          project.username,
          project.slug
        )
      );
      if (requestId !== this.storageSizeRequestId) return;
      this.serverStorageSize.set(size);
    } catch (error) {
      if (requestId !== this.storageSizeRequestId) return;
      console.error('Failed to load project storage size:', error);
      this.storageSizeError.set(
        this.transloco.translate('settings.storageSize.loadFailed')
      );
    } finally {
      if (requestId === this.storageSizeRequestId) {
        this.isLoadingStorageSize.set(false);
      }
    }
  }

  async checkMediaSyncStatus(): Promise<void> {
    const key = this.projectKey();
    if (!key) return;

    try {
      await this.mediaSyncService.checkSyncStatus(key);
      // No need to set state — mediaSyncState is a computed that reads
      // directly from the service's reactive signal
    } catch (error) {
      console.error('Failed to check media sync status:', error);
      this.snackBar.open(
        this.transloco.translate('settings.mediaSync.checkFailed'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
    }
  }

  async downloadAllMedia(): Promise<void> {
    const key = this.projectKey();
    if (!key) return;

    try {
      await this.mediaSyncService.downloadAllFromServer(key);
      this.snackBar.open(
        this.transloco.translate('settings.mediaSync.downloaded'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
      // Re-check status to update counts (downloads don't update item list)
      await this.checkMediaSyncStatus();
    } catch (error) {
      console.error('Failed to download media:', error);
      this.snackBar.open(
        this.transloco.translate('settings.mediaSync.downloadFailed'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
    }
  }

  async uploadAllMedia(): Promise<void> {
    const key = this.projectKey();
    if (!key) return;

    try {
      await this.mediaSyncService.uploadAllToServer(key);
      this.snackBar.open(
        this.transloco.translate('settings.mediaSync.uploaded'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
      // Re-check status to update counts
      await this.checkMediaSyncStatus();
    } catch (error) {
      console.error('Failed to upload media:', error);
      if (error instanceof MediaQuotaExceededError) {
        this.snackBar.open(
          this.transloco.translate('settings.storage.uploadRefused'),
          this.transloco.translate('close'),
          { duration: 8000 }
        );
      } else {
        this.snackBar.open(
          this.transloco.translate('settings.mediaSync.uploadFailed'),
          this.transloco.translate('close'),
          {
            duration: 3000,
          }
        );
      }
      await this.checkMediaSyncStatus();
    }
  }

  formatBytes(bytes: number): string {
    return formatBytes(bytes);
  }

  getServerTotalSize(): number {
    const state = this.mediaSyncState();
    if (!state) return 0;
    return state.items
      .filter(item => item.server)
      .reduce((sum, item) => sum + (item.server?.size ?? 0), 0);
  }

  getLocalTotalSize(): number {
    const state = this.mediaSyncState();
    if (!state) return 0;
    return state.items
      .filter(item => item.local)
      .reduce((sum, item) => sum + (item.local?.size ?? 0), 0);
  }

  getServerFileCount(): number {
    const state = this.mediaSyncState();
    if (!state) return 0;
    return state.items.filter(item => item.server).length;
  }

  getLocalFileCount(): number {
    const state = this.mediaSyncState();
    if (!state) return 0;
    return state.items.filter(item => item.local).length;
  }

  // =====================
  // Danger Zone Methods
  // =====================

  /** Whether a slug has been typed that the server would refuse. */
  isSlugMalformed(): boolean {
    const slug = this.renameModel().newProjectSlug.trim();
    return !!slug && !/^[a-z0-9-]{3,}$/.test(slug);
  }

  /**
   * Check if the entered slug is valid
   */
  isValidSlug(): boolean {
    const slug = this.renameModel().newProjectSlug.trim();
    if (!slug || this.isSlugMalformed()) return false;

    // Check it's different from current slug
    const project = this.projectState.project();
    if (project?.slug === slug) return false;

    return true;
  }

  /**
   * Cancel the rename form
   */
  cancelRename(): void {
    this.showRenameForm.set(false);
    this.renameModel.set({ newProjectSlug: '' });
    this.renameError.set(null);
  }

  /**
   * Rename the project (change its slug)
   */
  async renameProject(): Promise<void> {
    const project = this.projectState.project();
    if (!project || !this.isValidSlug() || this.currentMode !== 'server') {
      return;
    }

    const newSlug = this.renameModel().newProjectSlug.trim();
    const oldSlug = project.slug;

    this.isRenaming.set(true);
    this.renameError.set(null);

    try {
      // Call the API to rename the project
      await firstValueFrom(
        this.projectsService.updateProject(project.username, oldSlug, {
          slug: newSlug,
        })
      );

      this.snackBar.open(
        this.transloco.translate('settings.dangerZone.rename.renamed', {
          slug: newSlug,
        }),
        this.transloco.translate('close'),
        { duration: 3000 }
      );

      await this.carryLocalStateToNewSlug(project.username, oldSlug, newSlug);

      // Full reload so every service starts over on the new slug
      globalThis.location.href = appUrl(
        `/${project.username}/${newSlug}/settings`
      );
    } catch (error) {
      console.error('Failed to rename project:', error);
      const message =
        error instanceof Error
          ? error.message
          : this.transloco.translate('settings.dangerZone.rename.failed');
      this.renameError.set(message);
    } finally {
      this.isRenaming.set(false);
    }
  }

  /**
   * Move this device's state for a renamed project to its new slug before
   * reloading. Without the activation record the project page would treat the
   * renamed project as never downloaded here and send the user home.
   * Best-effort: the server already holds the project under the new slug.
   */
  private async carryLocalStateToNewSlug(
    username: string,
    oldSlug: string,
    newSlug: string
  ): Promise<void> {
    // Stop the old-slug connections first: the server now rejects them, and
    // they would otherwise keep writing to the databases being moved
    this.projectState.disconnectSync();
    // Or the text of a project that was deleted there would get into this one
    await this.localProjectData.clearForNewProject(username, newSlug);

    try {
      await this.projectActivation.activate(`${username}/${newSlug}`);
    } catch (error) {
      console.error('Failed to activate renamed project:', error);
    }

    // Move the Yjs docs, media, snapshots, activation and project list
    // entry to the new slug, and drop the old-slug databases
    try {
      const result = await this.renameMigration.migrateProject(
        username,
        oldSlug,
        newSlug
      );
      if (!result.success) {
        console.error('Failed to migrate local data:', result.errors);
      }
    } catch (error) {
      console.error('Failed to migrate local data:', error);
    }
  }

  /**
   * Delete the project
   */
  async deleteProject(): Promise<void> {
    const project = this.projectState.project();
    if (!project) return;

    const confirmed = await this.dialogGateway.openConfirmationDialog({
      title: this.transloco.translate('settings.dangerZone.delete.title'),
      message: this.transloco.translate(
        'settings.dangerZone.delete.confirmMessage',
        { slug: project.slug }
      ),
      confirmText: this.transloco.translate('delete'),
      cancelText: this.transloco.translate('cancel'),
      requireConfirmationText: project.slug,
    });

    if (!confirmed) return;

    this.isDeleting.set(true);

    try {
      await this.projectService.deleteProject(project.username, project.slug);

      this.snackBar.open(
        this.transloco.translate('settings.dangerZone.delete.deleted'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );

      // Or leaving would keep versions of the chapters written in just now
      this.autoSnapshots.clearDirtyState();
      // Cleared from this device once the page has closed the project: what is
      // still open would block the deletion of its database.
      void this.router
        .navigate(['/'])
        .finally(() =>
          this.localProjectData.removeDeleted(project.username, project.slug)
        );
    } catch (error) {
      console.error('Failed to delete project:', error);
      this.snackBar.open(
        this.transloco.translate('settings.dangerZone.delete.failed'),
        this.transloco.translate('close'),
        { duration: 5000 }
      );
    } finally {
      this.isDeleting.set(false);
    }
  }

  // =====================
  // Project Actions
  // =====================

  /**
   * Export the current project as an .inkweld.zip archive.
   */
  async exportProject(): Promise<void> {
    try {
      const { message, duration } = this.describeExport(
        await this.exportService.exportProject()
      );
      this.snackBar.open(message, this.transloco.translate('close'), {
        duration,
      });
    } catch (error) {
      console.error('Export failed:', error);
      this.snackBar.open(
        this.transloco.translate('settings.projectActions.exportFailed'),
        this.transloco.translate('close'),
        {
          duration: 5000,
        }
      );
    }
  }

  /** What to say about an export, and for how long. */
  private describeExport({
    missing,
    mayBeOutdated,
    mediaIncomplete,
  }: ProjectExportResult): { message: string; duration?: number } {
    if (missing.length > 0) {
      // Stays until it is closed: whoever relies on the archive has to see it.
      const names = missing.slice(0, MISSING_NAMES_SHOWN).join(', ');
      const count = missing.length - MISSING_NAMES_SHOWN;
      return {
        message:
          count > 0
            ? this.transloco.translate(
                'project.snackbar.projectExportedWithoutMore',
                { names, count }
              )
            : this.transloco.translate(
                'project.snackbar.projectExportedWithout',
                { names }
              ),
      };
    }
    if (mayBeOutdated) {
      return {
        message: this.transloco.translate(
          'project.snackbar.projectExportedFromDevice'
        ),
        duration: 8000,
      };
    }
    if (mediaIncomplete) {
      return {
        message: this.transloco.translate(
          'project.snackbar.projectExportedMediaMissing'
        ),
        duration: 8000,
      };
    }
    return {
      message: this.transloco.translate('project.snackbar.projectExported'),
      duration: 3000,
    };
  }

  /**
   * Open the import project dialog.
   */
  importProject(): void {
    const project = this.projectState.project();
    void this.dialogGateway
      .openImportProjectDialog(project?.username)
      .then(result => {
        if (result?.success && result.slug) {
          this.snackBar
            .open('Project imported successfully!', 'View', {
              duration: 5000,
            })
            .onAction()
            .subscribe(() => {
              const username = project?.username ?? 'offline';
              void this.router.navigate(['/', username, result.slug]);
            });
        }
      });
  }
}
