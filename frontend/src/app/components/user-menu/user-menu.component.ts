import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  Input,
  type OnInit,
  signal,
} from '@angular/core';
import { MatBadgeModule } from '@angular/material/badge';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Router, RouterModule } from '@angular/router';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { type User } from '@inkweld/index';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { type TutorialTourId } from '@models/tutorial';
import { AnnouncementService } from '@services/announcement/announcement.service';
import { AuthTokenService } from '@services/auth/auth-token.service';
import { CloudSyncEngineService } from '@services/cloud-sync/cloud-sync-engine.service';
import { CloudTokenStoreService } from '@services/cloud-sync/cloud-token-store.service';
import { AppModePolicyService } from '@services/core/app-mode-policy.service';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { SetupService } from '@services/core/setup.service';
import {
  getLocalConfigDisplayName,
  type ServerConfig,
  StorageContextService,
} from '@services/core/storage-context.service';
import { TutorialService } from '@services/core/tutorial.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { type ThemeOption, ThemeService } from '@themes/theme.service';
import { appUrl, isHomeAssistantIngress } from '@utils/app-base';

import { UserAvatarComponent } from '../user-avatar/user-avatar.component';

@Component({
  selector: 'app-user-menu',
  imports: [
    TooltipAriaLabelDirective,
    MatBadgeModule,
    MatButtonModule,
    MatMenuModule,
    MatIconModule,
    MatDividerModule,
    MatTooltipModule,
    UserAvatarComponent,
    RouterModule,
    TranslocoModule,
  ],
  templateUrl: './user-menu.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './user-menu.component.scss',
})
export class UserMenuComponent implements OnInit {
  protected userService = inject(UnifiedUserService);
  protected setupService = inject(SetupService);
  protected announcementService = inject(AnnouncementService);
  protected storageContext = inject(StorageContextService);
  protected authTokenService = inject(AuthTokenService);
  protected cloudSync = inject(CloudSyncEngineService);
  private readonly cloudTokens = inject(CloudTokenStoreService);
  private readonly appModePolicy = inject(AppModePolicyService);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly router = inject(Router);
  private readonly themeService = inject(ThemeService);
  private readonly tutorialService = inject(TutorialService);
  private readonly transloco = inject(TranslocoService);

  @Input() user: User | undefined = undefined;
  @Input() miniMode = false;
  /** Which guided tour this menu offers; omit to hide the menu item. */
  @Input() tutorialTour: TutorialTourId | null = null;

  // Check if current user is an admin (only in server mode)
  protected isAdmin = computed(() => {
    const mode = this.setupService.getMode();
    if (mode !== 'server') {
      return false;
    }
    const currentUser = this.userService.currentUser();
    return currentUser?.isAdmin === true;
  });

  // Unread announcement count
  protected unreadCount = computed(() =>
    this.announcementService.unreadCount()
  );

  // Available profiles for switching
  protected profiles = computed(() => {
    return this.storageContext.configurations();
  });

  // Check if we have multiple profiles
  protected hasMultipleProfiles = computed(() => {
    return this.profiles().length > 1;
  });

  // Get the active profile
  protected activeProfile = computed(() => {
    return this.storageContext.activeConfig();
  });

  /** Whether the menu is showing the account list instead of the actions */
  protected readonly switcherOpen = signal(false);
  /**
   * Served through Home Assistant ingress: HA signs people in and each HA
   * user gets their own profile, so sign-out and profile switching are
   * hidden.
   */
  protected readonly ingress = isHomeAssistantIngress();

  /**
   * Where the active profile can move up to: Browser to cloud storage or a
   * server, cloud to a server, within what the home server's APP_MODE allows
   */
  private readonly upgradeTargets = computed(() =>
    this.appModePolicy.upgradeTargets(this.activeProfile()?.type)
  );

  protected canUpgrade = computed(() => this.upgradeTargets().length > 0);

  /** The next step up, worded for where the profile can go */
  protected upgradeAction = computed(() =>
    this.upgradeTargets().includes('cloud')
      ? { icon: 'cloud', label: 'settings.connectionTab.upgradeProfile' }
      : { icon: 'dns', label: 'settings.connectionTab.moveToServer' }
  );

  ngOnInit(): void {
    // Load unread count when in server mode, and keep the APP_MODE policy
    // fresh while a server is being talked to anyway (Browser and Cloud Sync
    // profiles never contact one on their own)
    if (this.setupService.getMode() === 'server') {
      // The About page shows this menu to signed-out visitors too. Asking for
      // their unread count gets a 401, which sends them to the home page.
      if (this.authTokenService.hasToken()) {
        void this.announcementService.loadUnreadCount();
      }
      void this.appModePolicy.ready();
    }
  }

  async onLogout() {
    try {
      await this.userService.logout();
    } catch (error) {
      console.error('Logout failed', error);
    }
  }

  async onSettings() {
    await this.dialogGateway.openUserSettingsDialog();
  }

  async onManageProfiles() {
    await this.dialogGateway.openProfileManagerDialog();
  }

  /** Add another profile via the welcome screen; existing ones are untouched */
  onAddConnection(): void {
    void this.router.navigate(['/setup']);
  }

  /** Flip between the action list and the account switcher, menu stays open */
  toggleSwitcher(event?: Event): void {
    event?.stopPropagation();
    event?.preventDefault();
    this.switcherOpen.update(open => !open);
  }

  /** Offer the upgrade paths for the active profile */
  async onUpgradeProfile(): Promise<void> {
    await this.dialogGateway.openProfileManagerDialog({ view: 'upgrade' });
  }

  onShowKeyboardShortcuts(): void {
    void this.dialogGateway.openKeyboardShortcutsDialog();
  }

  onStartTutorial(): void {
    if (this.tutorialTour) {
      this.tutorialService.start(this.tutorialTour);
    }
  }

  onThemeChange(theme: ThemeOption): void {
    this.themeService.update(theme);
  }

  getConnectionStatus(): { icon: string; text: string; cssClass: string } {
    const mode = this.setupService.getMode();
    if (mode === 'server') {
      return {
        icon: 'cloud_done',
        text: this.transloco.translate('settings.connectionTab.connected'),
        cssClass: 'online',
      };
    }
    if (mode === 'cloud') {
      return this.cloudStatus();
    }
    return {
      icon: 'computer',
      text: this.transloco.translate('settings.connectionTab.localStatus'),
      cssClass: 'local',
    };
  }

  /** What Cloud Sync couldn't sync, and why */
  protected readonly cloudProblem = computed(() => {
    const isError = this.cloudSync.status() === 'error';
    return isError ? this.cloudSync.lastError() : null;
  });

  /** Cloud Sync status line for the profile switcher */
  private cloudStatus(): { icon: string; text: string; cssClass: string } {
    switch (this.cloudSync.status()) {
      case 'syncing':
        return {
          icon: 'cloud_sync',
          text: this.transloco.translate('settings.connectionTab.cloudSyncing'),
          cssClass: 'online',
        };
      case 'synced':
        return {
          icon: 'cloud_done',
          text: this.transloco.translate('settings.connectionTab.cloudSynced'),
          cssClass: 'online',
        };
      case 'offline':
        return {
          icon: 'cloud_off',
          text: this.transloco.translate('settings.connectionTab.cloudOffline'),
          cssClass: 'local',
        };
      case 'error':
        return {
          icon: 'sync_problem',
          text: this.transloco.translate(
            this.cloudSync.failures().size > 0
              ? 'settings.connectionTab.cloudIncomplete'
              : 'settings.connectionTab.cloudError'
          ),
          cssClass: 'local',
        };
      case 'disconnected':
        return {
          icon: 'cloud_off',
          text: this.transloco.translate(
            'settings.connectionTab.cloudDisconnected'
          ),
          cssClass: 'local',
        };
      case 'paused':
        return {
          icon: 'cloud_off',
          text: this.transloco.translate('settings.connectionTab.cloudPaused'),
          cssClass: 'local',
        };
      case 'outdated':
        return {
          icon: 'system_update',
          text: this.transloco.translate('app.cloudSyncOutdated'),
          cssClass: 'local',
        };
      default:
        return {
          icon: 'cloud_sync',
          text: this.transloco.translate('settings.connectionTab.cloudMode'),
          cssClass: 'local',
        };
    }
  }

  onSyncNow(event?: Event): void {
    // Lives in the header card, so keep the menu open while it runs
    event?.stopPropagation();
    void this.cloudSync.syncNow();
  }

  /**
   * Get the display name for the current server/profile
   */
  getCurrentServerName(): string {
    const profile = this.activeProfile();
    if (!profile)
      return this.transloco.translate('settings.serverBubble.notConfigured');

    if (profile.type === 'local') {
      return getLocalConfigDisplayName(profile);
    }

    if (profile.type === 'cloud') {
      return (
        profile.displayName ??
        this.transloco.translate<string>('settings.connectionTab.cloudMode')
      );
    }

    // Use display name if set, otherwise extract hostname from URL
    if (profile.displayName) {
      return profile.displayName;
    }

    try {
      const url = new URL(profile.serverUrl ?? '');
      return url.hostname;
    } catch {
      return this.transloco.translate('settings.serverBubble.server');
    }
  }

  /**
   * Get display info for a profile
   */
  getProfileDisplay(profile: ServerConfig): {
    name: string;
    subtitle: string;
    /** Short kind label shown next to the name */
    kind: string;
    icon: string;
    isActive: boolean;
    hasAuth: boolean;
  } {
    const isActive = profile.id === this.activeProfile()?.id;
    const hasAuth = this.authTokenService.hasTokenForConfig(profile.id);

    // GitHub-style rows: the author is the headline, the place is the detail
    const user = profile.userProfile;
    const handle = user?.username ? `@${user.username}` : null;

    if (profile.type === 'local') {
      return {
        name: user?.name ?? getLocalConfigDisplayName(profile),
        subtitle: handle
          ? `${handle} · ${this.transloco.translate<string>('settings.connectionTab.thisBrowser')}`
          : this.transloco.translate('settings.connectionTab.thisBrowserOnly'),
        kind: this.transloco.translate('settings.connectionTab.localMode'),
        icon: 'computer',
        isActive,
        hasAuth: true, // Local mode doesn't need auth
      };
    }

    if (profile.type === 'cloud') {
      const provider =
        profile.displayName ??
        this.transloco.translate<string>('settings.connectionTab.cloudMode');
      return {
        name: user?.name ?? provider,
        subtitle: [handle, provider, profile.cloudAccountLabel ?? null]
          .filter(Boolean)
          .join(' · '),
        kind: this.transloco.translate('settings.connectionTab.cloudMode'),
        icon: 'cloud_sync',
        isActive,
        hasAuth: this.cloudTokens.has(profile.id),
      };
    }

    const serverLabel = this.transloco.translate<string>(
      'settings.serverBubble.server'
    );
    const serverName = profile.displayName ?? profile.serverUrl ?? serverLabel;
    const signedOut = this.transloco.translate<string>(
      'settings.connectionTab.notLoggedIn'
    );
    const signedInSubtitle = handle ? `${handle} · ${serverName}` : serverName;
    return {
      name: user?.name ?? serverName,
      subtitle:
        handle || hasAuth ? signedInSubtitle : `${serverName} · ${signedOut}`,
      kind: serverLabel,
      icon: 'dns',
      isActive,
      hasAuth,
    };
  }

  /**
   * Switch to a different profile
   */
  onSwitchProfile(profile: ServerConfig): void {
    if (profile.id === this.activeProfile()?.id) {
      return; // Already on this profile
    }

    // Switch the storage context
    this.storageContext.switchToConfig(profile.id);

    // Navigate to home - the current project URL won't exist in the new profile context
    globalThis.location.href = appUrl('/');
  }
}
