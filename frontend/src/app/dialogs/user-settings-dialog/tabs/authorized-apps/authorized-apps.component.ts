import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { McpEndpointComponent } from '@components/mcp-endpoint/mcp-endpoint.component';
import {
  type GrantRole,
  ProjectGrantListComponent,
} from '@components/project-grant-list/project-grant-list.component';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import {
  AddOAuthGrantRequestRole,
  OAuthService as OAuthApiService,
  type OAuthSessionDetails,
  type OAuthSessionDetailsGrantsInner,
  OAuthSessionDetailsGrantsInnerRole,
  type Project,
  ProjectsService,
  type PublicOAuthSession,
  type PublicOAuthSessionDefaultRole,
  type UpdateOAuthGrantRequestRole,
  type UpdateOAuthSessionSettingsRequestDefaultRole,
} from '@inkweld/index';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { SystemConfigService } from '@services/core/system-config.service';
import { firstValueFrom } from 'rxjs';

@Component({
  selector: 'app-authorized-apps',
  imports: [
    TooltipAriaLabelDirective,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    MatTooltipModule,
    TranslocoModule,
    McpEndpointComponent,
    ProjectGrantListComponent,
  ],
  templateUrl: './authorized-apps.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './authorized-apps.component.scss',
})
export class AuthorizedAppsComponent implements OnInit {
  /** Off where the page around it already has the heading. */
  readonly showHeading = input(true);

  /** The same words the grant list uses. */
  protected readonly roleLabels: Record<string, string> = {
    viewer: 'auth.oauthConsent.viewOnly',
    editor: 'auth.oauthConsent.viewAndEdit',
    admin: 'auth.oauthConsent.fullAccess',
  };

  private readonly oauthService = inject(OAuthApiService);
  private readonly projectsService = inject(ProjectsService);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);
  private readonly storageContext = inject(StorageContextService);

  private readonly systemConfig = inject(SystemConfigService);

  protected readonly isServerMode = this.storageContext.isServerMode;
  /** Hidden like the MCP section of the project settings. */
  protected readonly showMcpEndpoint = computed(
    () =>
      this.isServerMode() &&
      this.systemConfig.isMcpEnabled() &&
      !this.systemConfig.isAiOffForUser()
  );

  readonly sessions = signal<PublicOAuthSession[]>([]);
  readonly expandedSession = signal<OAuthSessionDetails | null>(null);
  readonly isLoading = signal(false);
  readonly isLoadingDetails = signal(false);
  readonly revokingSessionId = signal<string | null>(null);
  readonly revokingGrantKey = signal<string | null>(null);
  readonly updatingGrantKey = signal<string | null>(null);
  readonly addingProject = signal(false);
  readonly savingAllProjects = signal(false);

  /** All user projects (loaded on demand for the "add project" dropdown) */
  readonly userProjects = signal<Project[]>([]);
  /** Projects available to add (not already granted) */
  readonly availableProjects = signal<Project[]>([]);
  /** Whether the add-project row is visible */
  readonly showAddProject = signal(false);
  /** Selected project + role for the add form */
  readonly selectedProjectId = signal<string | null>(null);
  readonly selectedRole = signal<AddOAuthGrantRequestRole>(
    AddOAuthGrantRequestRole.Viewer
  );

  readonly roles = Object.values(OAuthSessionDetailsGrantsInnerRole);
  readonly addRoles = Object.values(AddOAuthGrantRequestRole);

  /** Rows for the shared {@link ProjectGrantListComponent}. */
  readonly grantRows = computed(() =>
    (this.expandedSession()?.grants ?? []).map(g => ({
      projectId: g.projectId,
      projectTitle: g.projectTitle,
      projectSlug: g.projectSlug,
      role: g.role,
    }))
  );

  /** All-projects state for the currently expanded session. */
  readonly accessAllProjects = computed(
    () => this.expandedSession()?.session.accessAllProjects ?? false
  );
  readonly defaultRole = computed<GrantRole>(
    () => this.expandedSession()?.session.defaultRole ?? 'viewer'
  );

  ngOnInit(): void {
    void this.loadSessions();
  }

  async loadSessions(): Promise<void> {
    // OAuth sessions only exist on an Inkweld Server; a Browser or Cloud Sync
    // profile must never contact one.
    if (!this.storageContext.isServerMode()) {
      this.sessions.set([]);
      return;
    }
    this.isLoading.set(true);
    try {
      const sessions = await firstValueFrom(
        this.oauthService.listOAuthSessions('body', false, {
          transferCache: false,
        })
      );
      this.sessions.set(sessions);
    } catch {
      this.snackBar.open(
        this.transloco.translate('settings.authorizedAppsTab.loadFailed'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
    } finally {
      this.isLoading.set(false);
    }
  }

  async loadSessionDetails(sessionId: string): Promise<void> {
    // Collapse if already expanded
    if (this.expandedSession()?.session.id === sessionId) {
      this.expandedSession.set(null);
      this.showAddProject.set(false);
      return;
    }

    this.isLoadingDetails.set(true);
    try {
      const details = await firstValueFrom(
        this.oauthService.getOAuthSessionDetails(sessionId, 'body', false, {
          transferCache: false,
        })
      );
      this.expandedSession.set(details);
    } catch {
      this.snackBar.open(
        this.transloco.translate(
          'settings.authorizedAppsTab.sessionLoadFailed'
        ),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
    } finally {
      this.isLoadingDetails.set(false);
    }
  }

  async revokeSession(session: PublicOAuthSession): Promise<void> {
    const confirmed = await this.dialogGateway.openConfirmationDialog({
      title: this.transloco.translate(
        'settings.authorizedAppsTab.disconnectTitle'
      ),
      message: this.transloco.translate(
        session.projectCount === 1
          ? 'settings.authorizedAppsTab.disconnectMessageOne'
          : 'settings.authorizedAppsTab.disconnectMessage',
        { name: session.client.name, count: session.projectCount }
      ),
      confirmText: this.transloco.translate(
        'settings.authorizedAppsTab.disconnect'
      ),
    });
    if (!confirmed) return;

    this.revokingSessionId.set(session.id);
    try {
      await firstValueFrom(
        this.oauthService.revokeOAuthSession(session.id, 'body', false, {
          transferCache: false,
        })
      );
      this.removeSessionFromState(session.id);
      this.snackBar.open(
        this.transloco.translate('settings.authorizedAppsTab.disconnected', {
          name: session.client.name,
        }),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
    } catch (error) {
      if (
        error instanceof HttpErrorResponse &&
        error.status >= 200 &&
        error.status < 300
      ) {
        this.removeSessionFromState(session.id);
        this.snackBar.open(
          this.transloco.translate('settings.authorizedAppsTab.disconnected', {
            name: session.client.name,
          }),
          this.transloco.translate('close'),
          {
            duration: 3000,
          }
        );
        return;
      }

      this.snackBar.open(
        this.transloco.translate('settings.authorizedAppsTab.disconnectFailed'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
    } finally {
      this.revokingSessionId.set(null);
    }
  }

  /** Shared component: change a grant's role. */
  async onGrantRoleChange(event: {
    projectId: string;
    role: string;
  }): Promise<void> {
    const session = this.expandedSession();
    if (!session) return;
    await this.updateGrantRole(
      session.session.id,
      event.projectId,
      event.role as OAuthSessionDetailsGrantsInnerRole
    );
  }

  async updateGrantRole(
    sessionId: string,
    projectId: string,
    newRole: OAuthSessionDetailsGrantsInnerRole
  ): Promise<void> {
    const key = `${sessionId}:${projectId}`;
    this.updatingGrantKey.set(key);
    try {
      await firstValueFrom(
        this.oauthService.updateOAuthGrant(sessionId, projectId, {
          role: newRole as unknown as UpdateOAuthGrantRequestRole,
        })
      );
      // Update local state
      this.expandedSession.update(details => {
        if (!details) return null;
        return {
          ...details,
          grants: details.grants.map(g =>
            g.projectId === projectId ? { ...g, role: newRole } : g
          ),
        };
      });
      this.snackBar.open(
        this.transloco.translate(
          'settings.authorizedAppsTab.permissionUpdated'
        ),
        this.transloco.translate('close'),
        { duration: 2000 }
      );
    } catch {
      this.snackBar.open(
        this.transloco.translate(
          'settings.authorizedAppsTab.permissionUpdateFailed'
        ),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
    } finally {
      this.updatingGrantKey.set(null);
    }
  }

  /** Shared component: revoke a project grant. */
  async onGrantRemove(projectId: string): Promise<void> {
    const session = this.expandedSession();
    if (!session) return;
    const grant = session.grants.find(g => g.projectId === projectId);
    if (!grant) return;
    await this.revokeGrant(session.session.id, grant);
  }

  async revokeGrant(
    sessionId: string,
    grant: OAuthSessionDetailsGrantsInner
  ): Promise<void> {
    const confirmed = await this.dialogGateway.openConfirmationDialog({
      title: this.transloco.translate('settings.authorizedAppsTab.revokeTitle'),
      message: this.transloco.translate(
        'settings.authorizedAppsTab.revokeMessage',
        { name: grant.projectTitle }
      ),
      confirmText: this.transloco.translate(
        'settings.authorizedAppsTab.revoke'
      ),
    });
    if (!confirmed) return;

    const key = `${sessionId}:${grant.projectId}`;
    this.revokingGrantKey.set(key);
    try {
      await firstValueFrom(
        this.oauthService.revokeOAuthGrant(sessionId, grant.projectId)
      );
      // Update local state
      this.expandedSession.update(details => {
        if (!details) return null;
        const grants = details.grants.filter(
          g => g.projectId !== grant.projectId
        );
        return { ...details, grants };
      });
      // Update session project count
      this.sessions.update(s =>
        s.map(session =>
          session.id === sessionId
            ? { ...session, projectCount: session.projectCount - 1 }
            : session
        )
      );
      this.snackBar.open(
        this.transloco.translate('settings.authorizedAppsTab.accessRevoked'),
        this.transloco.translate('close'),
        {
          duration: 2000,
        }
      );
    } catch {
      this.snackBar.open(
        this.transloco.translate('settings.authorizedAppsTab.revokeFailed'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
    } finally {
      this.revokingGrantKey.set(null);
    }
  }

  /** Shared component: toggle all-projects + default role. */
  async onAllProjectsChange(event: {
    accessAllProjects: boolean;
    defaultRole: string;
  }): Promise<void> {
    const session = this.expandedSession();
    if (!session) return;

    this.savingAllProjects.set(true);
    try {
      await firstValueFrom(
        this.oauthService.updateOAuthSessionSettings(session.session.id, {
          accessAllProjects: event.accessAllProjects,
          defaultRole:
            event.defaultRole as UpdateOAuthSessionSettingsRequestDefaultRole,
        })
      );
      // Refresh session details so the grants list reflects the expanded
      // all-projects set (the backend returns every owned project at the
      // default role, with explicit grants as overrides).
      const details = await firstValueFrom(
        this.oauthService.getOAuthSessionDetails(
          session.session.id,
          'body',
          false,
          { transferCache: false }
        )
      );
      this.expandedSession.set(details);

      // Keep the session-list entry's all-projects state in sync.
      const role = event.defaultRole as
        PublicOAuthSessionDefaultRole | null | undefined;
      this.sessions.update(s =>
        s.map(sess =>
          sess.id === session.session.id
            ? {
                ...sess,
                accessAllProjects: event.accessAllProjects,
                defaultRole: role,
              }
            : sess
        )
      );
      this.snackBar.open(
        this.transloco.translate(
          'settings.authorizedAppsTab.allProjectsUpdated'
        ),
        this.transloco.translate('close'),
        { duration: 2000 }
      );
    } catch {
      this.snackBar.open(
        this.transloco.translate(
          'settings.authorizedAppsTab.allProjectsUpdateFailed'
        ),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
    } finally {
      this.savingAllProjects.set(false);
    }
  }

  async toggleAddProject(): Promise<void> {
    if (this.showAddProject()) {
      this.showAddProject.set(false);
      return;
    }

    // Load user projects if not already loaded
    if (this.userProjects().length === 0) {
      try {
        const projects = await firstValueFrom(
          this.projectsService.listUserProjects()
        );
        this.userProjects.set(projects);
      } catch {
        this.snackBar.open(
          this.transloco.translate(
            'settings.authorizedAppsTab.projectsLoadFailed'
          ),
          this.transloco.translate('close'),
          {
            duration: 3000,
          }
        );
        return;
      }
    }

    this.updateAvailableProjects();
    this.selectedProjectId.set(null);
    this.selectedRole.set(AddOAuthGrantRequestRole.Viewer);
    this.showAddProject.set(true);
  }

  private updateAvailableProjects(): void {
    const grantedIds = new Set(
      (this.expandedSession()?.grants ?? []).map(g => g.projectId)
    );
    this.availableProjects.set(
      this.userProjects().filter(p => !grantedIds.has(p.id))
    );
  }

  async addProjectGrant(sessionId: string): Promise<void> {
    const projectId = this.selectedProjectId();
    const role = this.selectedRole();
    if (!projectId) return;

    this.addingProject.set(true);
    try {
      await firstValueFrom(
        this.oauthService.addOAuthGrant(sessionId, {
          projectId,
          role,
        })
      );

      // Reload session details to get updated grants
      const details = await firstValueFrom(
        this.oauthService.getOAuthSessionDetails(sessionId, 'body', false, {
          transferCache: false,
        })
      );
      this.expandedSession.set(details);

      // Update session project count
      this.sessions.update(s =>
        s.map(session =>
          session.id === sessionId
            ? { ...session, projectCount: session.projectCount + 1 }
            : session
        )
      );

      this.showAddProject.set(false);
      this.selectedProjectId.set(null);
      this.snackBar.open(
        this.transloco.translate('settings.authorizedAppsTab.accessGranted'),
        this.transloco.translate('close'),
        {
          duration: 2000,
        }
      );
    } catch {
      this.snackBar.open(
        this.transloco.translate('settings.authorizedAppsTab.grantFailed'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
    } finally {
      this.addingProject.set(false);
    }
  }

  cancelAddProject(): void {
    this.showAddProject.set(false);
    this.selectedProjectId.set(null);
  }

  formatDate(timestamp: number): string {
    return new Date(timestamp).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }

  grantKey(sessionId: string, projectId: string): string {
    return `${sessionId}:${projectId}`;
  }

  private removeSessionFromState(sessionId: string): void {
    this.sessions.update(sessions => sessions.filter(s => s.id !== sessionId));
    if (this.expandedSession()?.session.id === sessionId) {
      this.expandedSession.set(null);
    }
  }
}
