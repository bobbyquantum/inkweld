import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  ActivatedRoute,
  type Params,
  Router,
  RouterLink,
} from '@angular/router';
import { AnimatedBackdropComponent } from '@components/animated-backdrop/animated-backdrop.component';
import { LegalLinksComponent } from '@components/legal-links/legal-links.component';
import { ProjectGrantListComponent } from '@components/project-grant-list/project-grant-list.component';
import {
  type AuthorizationInfo,
  type AuthorizationInfoProjectsInner,
  ConsentRequestDefaultRole,
  ConsentRequestGrantsInnerRole,
  OAuthService as OAuthApiService,
} from '@inkweld/index';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { ProfileManagerService } from '@services/core/profile-manager.service';
import { SetupService } from '@services/core/setup.service';
import { saveReturnUrl } from '@utils/return-url';
import { isSafeNavigationUrl } from '@utils/safe-navigation-url';

/** Grant with selection state for the UI */
interface ProjectGrant {
  project: AuthorizationInfoProjectsInner;
  selected: boolean;
  role: ConsentRequestGrantsInnerRole;
}

/** Error response from OAuth API */
interface OAuthApiError {
  error?: {
    error?: string;
    error_description?: string;
  };
}

@Component({
  selector: 'app-oauth-consent',
  templateUrl: './oauth-consent.component.html',
  styleUrls: ['./oauth-consent.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AnimatedBackdropComponent,
    LegalLinksComponent,
    CommonModule,
    MatButtonModule,
    MatCardModule,
    MatIconModule,
    MatProgressBarModule,
    RouterLink,
    TranslocoModule,
    ProjectGrantListComponent,
  ],
})
export class OAuthConsentComponent implements OnInit {
  private readonly oauthApiService = inject(OAuthApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);
  private readonly setupService = inject(SetupService);
  private readonly profileManager = inject(ProfileManagerService);

  /**
   * The active profile has no server (Browser or Cloud Sync), so there is
   * nobody to ask about the application: a server profile has to be chosen
   * first. Asking anyway would send the request to the site this app is
   * served from, which answers with the app's own page.
   */
  readonly needsServerProfile = signal(false);

  /** The active profile's server refused the request or didn't answer */
  readonly loadFailed = signal(false);

  /** Server profiles on this device to choose instead of the active one */
  readonly serverProfiles = computed(() =>
    this.profileManager
      .connections()
      .filter(c => c.kind === 'server' && !c.isActive)
  );

  /** Authorization info from the backend */
  authInfo = signal<AuthorizationInfo | null>(null);

  /** Loading states */
  loading = signal(true);
  submitting = signal(false);

  /** Completed state — authorization was granted and redirect attempted */
  completed = signal(false);

  /** The redirect URI returned after successful consent */
  redirectUri = signal<string | null>(null);

  /** Error message to display */
  error = signal<string | null>(null);

  /** Query parameters from the URL */
  private readonly queryParams = signal<{
    clientId: string;
    redirectUri: string;
    responseType: string;
    codeChallenge: string;
    codeChallengeMethod: string;
    scope?: string;
    state?: string;
  } | null>(null);

  /** Project grants with selection state */
  projectGrants = signal<ProjectGrant[]>([]);

  /** Rows for the shared {@link ProjectGrantListComponent}. */
  grantRows = computed(() =>
    this.projectGrants().map(g => ({
      projectId: g.project.id,
      projectTitle: g.project.title,
      projectSlug: g.project.slug,
      role: this.effectiveRole(g),
      selected: g.selected,
    }))
  );

  /** Whether the user granted access to all projects */
  accessAllProjects = signal(false);

  /** Default role applied in all-projects mode */
  defaultRole = signal<ConsentRequestDefaultRole>(
    ConsentRequestDefaultRole.Viewer
  );

  /** Whether at least one project is selected (when not all-projects) */
  hasSelection = computed(() => {
    return (
      this.accessAllProjects() || this.projectGrants().some(g => g.selected)
    );
  });

  /** Client display info */
  clientName = computed(
    () =>
      this.authInfo()?.client?.clientName ??
      this.transloco.translate('auth.oauthConsent.unknownApp')
  );
  clientUri = computed(() => this.authInfo()?.client?.clientUri);
  clientLogo = computed(() => this.authInfo()?.client?.logoUri);

  ngOnInit(): void {
    this.route.queryParams.subscribe((params: Params) => {
      const clientId = params['client_id'] as string | undefined;
      const redirectUri = params['redirect_uri'] as string | undefined;
      const responseType = params['response_type'] as string | undefined;
      const codeChallenge = params['code_challenge'] as string | undefined;
      const codeChallengeMethod = params['code_challenge_method'] as
        string | undefined;
      const scope = params['scope'] as string | undefined;
      const state = params['state'] as string | undefined;

      // Validate required parameters
      if (
        !clientId ||
        !redirectUri ||
        !responseType ||
        !codeChallenge ||
        !codeChallengeMethod
      ) {
        this.error.set(
          this.transloco.translate('auth.oauthConsent.invalidRequest')
        );
        this.loading.set(false);
        return;
      }

      this.queryParams.set({
        clientId,
        redirectUri,
        responseType,
        codeChallenge,
        codeChallengeMethod,
        scope,
        state,
      });

      if (this.setupService.isLocalMode()) {
        this.needsServerProfile.set(true);
        this.loading.set(false);
        return;
      }

      this.loadAuthorizationInfo();
    });
  }

  /**
   * Continue with a server profile. A full load, because services hold
   * handles into the previous profile's storage; if nobody is signed in to
   * the profile, the route's guard asks for that and comes back here.
   */
  useServerProfile(configId: string): void {
    this.profileManager.switchTo(configId);
    globalThis.location.reload();
  }

  /** Add the server first; signing in to it comes back to this request. */
  connectToServer(): void {
    saveReturnUrl(this.router.url);
    void this.router.navigate(['/setup'], { queryParams: { mode: 'server' } });
  }

  /** Load authorization info from the backend */
  private loadAuthorizationInfo(): void {
    const params = this.queryParams();
    if (!params) return;

    this.loading.set(true);
    this.error.set(null);
    this.loadFailed.set(false);

    this.oauthApiService
      .getAuthorizationInfo(
        params.clientId,
        params.redirectUri,
        params.responseType,
        params.codeChallenge,
        params.codeChallengeMethod,
        params.scope,
        params.state
      )
      .subscribe({
        next: info => {
          this.authInfo.set(info);
          // Initialize project grants with all projects unselected, default to viewer
          this.projectGrants.set(
            info.projects.map(p => ({
              project: p,
              selected: false,
              role: ConsentRequestGrantsInnerRole.Viewer,
            }))
          );
          this.loading.set(false);
        },
        error: (err: OAuthApiError) => {
          console.error('Failed to load authorization info:', err);
          const errorMessage: string =
            err.error?.error_description ??
            err.error?.error ??
            this.transloco.translate('auth.oauthConsent.loadFailed');
          this.error.set(errorMessage);
          this.loadFailed.set(true);
          this.loading.set(false);
        },
      });
  }

  /**
   * The role a project gets: while all projects are chosen, one that isn't
   * ticked has the default role.
   */
  private effectiveRole(grant: ProjectGrant): ConsentRequestGrantsInnerRole {
    const hasDefault = this.accessAllProjects() && !grant.selected;
    return (
      hasDefault ? this.defaultRole() : grant.role
    ) as ConsentRequestGrantsInnerRole;
  }

  /** Toggle project selection */
  toggleProject(grant: ProjectGrant): void {
    this.patchGrant(grant.project.id, g => ({
      ...g,
      selected: !g.selected,
    }));
  }

  /** Update role for a project */
  updateRole(grant: ProjectGrant, role: ConsentRequestGrantsInnerRole): void {
    this.patchGrant(grant.project.id, g => ({ ...g, role }));
  }

  /**
   * Locate a grant by project ID and apply a partial update, preserving the
   * surrounding array reference so signal equality checks behave predictably.
   */
  private patchGrant(
    projectId: string,
    updater: (grant: ProjectGrant) => ProjectGrant
  ): void {
    const grants = this.projectGrants();
    const idx = grants.findIndex(g => g.project.id === projectId);
    if (idx >= 0) {
      const updated = [...grants];
      updated[idx] = updater(grants[idx]);
      this.projectGrants.set(updated);
    }
  }

  /** Shared component: toggle a project's selection */
  onGrantSelectionChange(event: {
    projectId: string;
    selected: boolean;
  }): void {
    this.patchGrant(event.projectId, g => ({
      ...g,
      role: this.effectiveRole(g),
      selected: event.selected,
    }));
  }

  /**
   * Shared component: change a project's role. While all projects are chosen
   * that makes it an exception, and only rows that are ticked are sent.
   */
  onGrantRoleChange(event: { projectId: string; role: string }): void {
    this.patchGrant(event.projectId, g => ({
      ...g,
      role: event.role as ConsentRequestGrantsInnerRole,
      selected: g.selected || this.accessAllProjects(),
    }));
  }

  /** Shared component: change all-projects + default role */
  onAllProjectsChange(event: {
    accessAllProjects: boolean;
    defaultRole: string;
  }): void {
    this.accessAllProjects.set(event.accessAllProjects);
    this.defaultRole.set(event.defaultRole as ConsentRequestDefaultRole);
  }

  /** Submit consent (approve) */
  approve(): void {
    const params = this.queryParams();
    if (!params) return;

    const selectedGrants = this.projectGrants()
      .filter(g => g.selected)
      .map(g => ({
        projectId: g.project.id,
        role: g.role,
      }));

    if (selectedGrants.length === 0 && !this.accessAllProjects()) {
      this.snackBar.open(
        this.transloco.translate('auth.oauthConsent.selectAtLeastOne'),
        this.transloco.translate('dismiss'),
        {
          duration: 3000,
        }
      );
      return;
    }

    this.submitting.set(true);

    this.oauthApiService
      .submitConsent(
        params.clientId,
        params.redirectUri,
        params.responseType,
        params.codeChallenge,
        params.codeChallengeMethod,
        params.scope,
        params.state,
        {
          grants: selectedGrants,
          accessAllProjects: this.accessAllProjects(),
          defaultRole: this.defaultRole(),
        }
      )
      .subscribe({
        next: response => {
          // Show the completion state first, then attempt the redirect.
          // For custom-scheme URIs (e.g. claude://) the browser tab stays open,
          // so the user will see the "return to your application" message.
          this.submitting.set(false);
          if (!this.navigateToClient(response.redirectUri)) return;
          this.redirectUri.set(response.redirectUri);
          this.completed.set(true);
        },
        error: (err: OAuthApiError) => {
          console.error('Failed to submit consent:', err);
          const errorMessage: string =
            err.error?.error_description ??
            err.error?.error ??
            this.transloco.translate('auth.oauthConsent.authorizeFailed');
          this.snackBar.open(
            errorMessage,
            this.transloco.translate('dismiss'),
            { duration: 5000 }
          );
          this.submitting.set(false);
        },
      });
  }

  /** Deny authorization */
  deny(): void {
    const params = this.queryParams();
    if (!params) {
      void this.router.navigate(['/']);
      return;
    }

    // Redirect back to the client with access_denied error
    const redirectUrl = new URL(params.redirectUri);
    redirectUrl.searchParams.set('error', 'access_denied');
    redirectUrl.searchParams.set(
      'error_description',
      'User denied the authorization request'
    );
    if (params.state) {
      redirectUrl.searchParams.set('state', params.state);
    }
    this.navigateToClient(redirectUrl.toString());
  }

  /**
   * Send the browser back to the client. Refuses a URL whose scheme would
   * run script or show content on this origin (a `javascript:` redirect URI
   * would run as the signed-in user); the server refuses those too, this is
   * the last line. Returns whether it navigated.
   */
  private navigateToClient(url: string): boolean {
    if (!isSafeNavigationUrl(url)) {
      this.snackBar.open(
        this.transloco.translate('auth.oauthConsent.unsafeRedirect'),
        this.transloco.translate('dismiss'),
        { duration: 5000 }
      );
      return false;
    }
    globalThis.location.href = url;
    return true;
  }

  /** Select all projects */
  selectAll(): void {
    this.projectGrants.update(grants =>
      grants.map(g => ({ ...g, selected: true }))
    );
  }

  /** Deselect all projects */
  deselectAll(): void {
    this.projectGrants.update(grants =>
      grants.map(g => ({ ...g, selected: false }))
    );
  }
}
