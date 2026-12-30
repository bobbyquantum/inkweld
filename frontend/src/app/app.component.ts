import { Location } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  type OnInit,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatToolbarModule } from '@angular/material/toolbar';
import { Router, RouterOutlet } from '@angular/router';
import { NotSavedBarComponent } from '@components/not-saved-bar/not-saved-bar.component';
import { ProjectCoverOpenComponent } from '@components/project-cover-open/project-cover-open.component';
import { TutorialOverlayComponent } from '@components/tutorial-overlay/tutorial-overlay.component';
import { UpdateProgressComponent } from '@components/update-progress/update-progress.component';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  isCloudConfigId,
  isLocalOrCloudMode,
  type MigrationRecord,
  StorageContextService,
} from '@services/core/storage-context.service';
import { appUrl } from '@utils/app-base';
import { saveReturnUrl } from '@utils/return-url';

import { ThemeService } from '../themes/theme.service';
import { PolicyAcceptanceService } from './services/auth/policy-acceptance.service';
import { CloudSyncEngineService } from './services/cloud-sync/cloud-sync-engine.service';
import { BackgroundService } from './services/core/background.service';
import { DialogGatewayService } from './services/core/dialog-gateway.service';
import { GlobalCommandsService } from './services/core/global-commands.service';
import { GlobalShortcutService } from './services/core/global-shortcut.service';
import { LoadFailureService } from './services/core/load-failure.service';
import { LocaleService } from './services/core/locale.service';
import { PublicProjectContextService } from './services/core/public-project-context.service';
import { PwaInstallService } from './services/core/pwa-install.service';
import { SetupService } from './services/core/setup.service';
import { TooltipGesturesService } from './services/core/tooltip-gestures.service';
import { UpdateService } from './services/core/update.service';
import { VersionCompatibilityService } from './services/core/version-compatibility.service';
import { ViewportService } from './services/core/viewport.service';
import { WhatsNewService } from './services/core/whats-new.service';
import { BackgroundSyncService } from './services/local/background-sync.service';
import { LocalProjectService } from './services/local/local-project.service';
import { ProjectStateService } from './services/project/project-state.service';
import { AiPreferenceSyncService } from './services/user/ai-preference-sync.service';
import { UnifiedUserService } from './services/user/unified-user.service';
import { WebMcpService } from './services/webmcp/webmcp.service';

@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet,
    MatProgressSpinnerModule,
    MatToolbarModule,
    MatButtonModule,
    TranslocoModule,
    TutorialOverlayComponent,
    ProjectCoverOpenComponent,
    UpdateProgressComponent,
    NotSavedBarComponent,
  ],
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './app.component.scss',
})
export class AppComponent implements OnInit {
  private readonly publicContext = inject(PublicProjectContextService);
  protected readonly offlineMode = signal(false);
  protected readonly themeService = inject(ThemeService);
  protected readonly setupService = inject(SetupService);
  private readonly storageContext = inject(StorageContextService);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly transloco = inject(TranslocoService);
  private readonly localProjects = inject(LocalProjectService);
  private readonly projectState = inject(ProjectStateService);
  private readonly localeService = inject(LocaleService);
  protected readonly updateService = inject(UpdateService);
  private readonly whatsNew = inject(WhatsNewService);
  private readonly loadFailure = inject(LoadFailureService);
  private readonly pwaInstall = inject(PwaInstallService);
  private readonly tooltipGestures = inject(TooltipGesturesService);
  protected readonly versionCompatibility = inject(VersionCompatibilityService);
  protected readonly viewportService = inject(ViewportService);
  protected readonly unifiedUserService = inject(UnifiedUserService);
  protected readonly backgroundSync = inject(BackgroundSyncService);
  private readonly cloudSync = inject(CloudSyncEngineService);
  private readonly backgroundService = inject(BackgroundService);
  private readonly policyAcceptance = inject(PolicyAcceptanceService);
  private readonly webMcp = inject(WebMcpService);
  private readonly aiPreferenceSync = inject(AiPreferenceSyncService);
  private readonly globalCommands = inject(GlobalCommandsService);
  private readonly globalShortcuts = inject(GlobalShortcutService);
  protected readonly router = inject(Router);
  private readonly location = inject(Location);

  // Track if we ever had a real authenticated user session
  private hadRealUser = false;

  constructor() {
    // Track when we get a real user (not anonymous)
    effect(() => {
      const user = this.unifiedUserService.currentUser();
      if (user && user.username !== 'anonymous') {
        this.hadRealUser = true;
      }
    });

    // The background surface follows authentication, not the route: every
    // signed-in page (home, profile, settings, ...) shares the personalisable
    // app surface, and a hard refresh on any of them must resolve the same way
    // a navigation from home would.
    effect(() => {
      this.backgroundService.setSurface(
        this.unifiedUserService.isAuthenticated() ? 'app' : 'login'
      );
    });

    // Another window moved the projects of the profile this one writes in
    effect(() => {
      const move = this.storageContext.movedMeanwhile();
      if (move) untracked(() => void this.offerMovedProfile(move));
    });
  }

  ngOnInit(): void {
    this.themeService.initTheme();
    if (!this.isPublicProjectPath()) {
      this.policyAcceptance.start();
    }
    // Applies the cached background synchronously before the config fetch, so
    // a branded login page does not flash the bundled default first.
    this.backgroundService.initialize();
    this.localeService.init();
    this.updateService.initialize();
    // Once per version: "Updated to Inkweld X · What's new".
    this.whatsNew.initialize();
    // Pages and dialogs whose code can't be loaded, e.g. after an update.
    this.loadFailure.initialize();
    this.pwaInstall.initialize();
    this.tooltipGestures.start();
    // Registers WebMCP tools for browser AI agents once the user opts in.
    this.webMcp.start();
    // Keeps the "No AI / Allow AI" choice on the server account, so it
    // follows the user to every device.
    this.aiPreferenceSync.start();
    // Command palette commands and their keyboard shortcuts, app-wide.
    this.globalCommands.register();
    this.globalShortcuts.start();
    void this.initializeApp();
  }

  protected shouldShowErrorBar(): boolean {
    const error = this.unifiedUserService.error();

    return !!(
      error &&
      'code' in error &&
      error.code === 'SESSION_EXPIRED' &&
      !this.offlineMode() &&
      this.hadRealUser // Only show if we previously had a real user session
    );
  }

  protected async handleReAuthenticate(): Promise<void> {
    this.offlineMode.set(false);
    await this.unifiedUserService.logout();
  }

  protected handleContinueOffline(): void {
    this.offlineMode.set(true);
  }

  /**
   * Move focus to the page's main landmark. Handled here rather than by the
   * `#main-content` href, which would resolve against `<base href>` and
   * leave the current route (e.g. under Home Assistant ingress).
   */
  protected skipToContent(event: Event): void {
    event.preventDefault();
    const main = document.querySelector<HTMLElement>('main');
    if (!main) return;
    if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
    main.focus();
  }

  protected refreshPage(): void {
    globalThis.location.reload();
  }

  /**
   * Say that writing here doesn't reach the new profile, and offer that one.
   * A move to a server takes the projects off this profile's bookshelf. If
   * the open one is among them, nothing written in it here can be found
   * again; if it isn't, the move doesn't concern this window.
   */
  private async offerMovedProfile(move: MigrationRecord): Promise<void> {
    let textKey = 'app.profileMoved';
    if (!isCloudConfigId(move.configId)) {
      this.localProjects.reloadProjects();
      const open = this.projectState.project();
      if (open) {
        if (this.localProjects.getProject(open.username, open.slug)) return;
        textKey = 'app.projectMovedAway';
      }
    }
    const name = { name: move.displayName };
    const goThere = await this.dialogGateway.openConfirmationDialog(
      {
        title: this.transloco.translate(`${textKey}.title`),
        message: this.transloco.translate(`${textKey}.message`, name),
        cancelText: this.transloco.translate(`${textKey}.stay`),
        confirmText: this.transloco.translate(
          'dialogs.profileManager.switchTo',
          name
        ),
      },
      // Not on a button: the next space of somebody who is typing would press it
      { autoFocus: 'dialog' }
    );
    if (!goThere) return;
    this.storageContext.switchToConfig(move.configId);
    // Home, as for every switch: this address can be another project there
    globalThis.location.assign(appUrl('/'));
  }

  private async initializeApp(): Promise<void> {
    try {
      // Use window.location.pathname because this.router.url is still '/'
      // during bootstrap before the router resolves the actual URL.
      const currentPath = globalThis.location.pathname;
      const isPublicProject = this.isPublicProjectPath();
      if (isPublicProject) return;

      // The cloud sync OAuth callback is what *creates* the configuration on
      // a fresh browser, so it must be allowed through unconfigured.
      const isCloudSyncCallback = currentPath.startsWith(
        '/cloud-sync/callback'
      );

      // Check if app is configured
      const isConfigured = this.setupService.checkConfiguration();

      if (!isConfigured && !isCloudSyncCallback && !isPublicProject) {
        // An application's request for access goes on once a server is set up
        // and somebody has signed in. This redirect comes before the guard of
        // that page, so nothing else remembers it.
        if (currentPath.endsWith('/oauth/authorize')) {
          saveReturnUrl(this.location.path());
        }
        // Redirect to setup if not configured
        await this.router.navigate(['/setup']);
        return;
      }

      // Skip user initialization if we're on registration-related pages
      // This prevents session expired errors for users who just registered
      // but need approval or are being redirected.
      const skipUserLoading =
        isPublicProject ||
        currentPath.startsWith('/register') ||
        currentPath.startsWith('/welcome') ||
        currentPath.startsWith('/approval-pending') ||
        currentPath.startsWith('/oauth') ||
        isCloudSyncCallback;

      if (!skipUserLoading) {
        // Initialize user service based on mode
        await this.unifiedUserService.initialize();
      }

      // Set offline mode flag for UI
      const mode = this.setupService.getMode();
      this.offlineMode.set(isLocalOrCloudMode(mode));

      // Check version compatibility with server (only in server mode)
      // This runs in the background and updates syncBlocked signal if mismatch
      if (mode === 'server') {
        void this.versionCompatibility.initialize();
      }

      // Initialize background sync service for pending changes
      this.backgroundSync.initialize();

      // Cloud Sync mode: mirror local state to the user's cloud storage
      if (mode === 'cloud' && !skipUserLoading) {
        this.cloudSync.initialize();
      }
    } catch (error) {
      console.error('Failed to initialize app:', error);
      // On any error, redirect to setup
      await this.router.navigate(['/setup']);
    }
  }

  private isPublicProjectPath(): boolean {
    return this.publicContext.active();
  }
}
