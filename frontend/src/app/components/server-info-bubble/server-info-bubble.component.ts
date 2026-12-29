import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { AuthTokenService } from '@services/auth/auth-token.service';
import {
  getLocalConfigDisplayName,
  type ServerConfig,
  StorageContextService,
} from '@services/core/storage-context.service';
import { appUrl, isHomeAssistantIngress } from '@utils/app-base';
import { takeReturnUrlForNewProfile } from '@utils/return-url';

/**
 * Floating bubble that shows current server connection status.
 * Appears in the bottom-left corner of the screen.
 * Allows switching between configured profiles.
 */
@Component({
  selector: 'app-server-info-bubble',
  imports: [
    TooltipAriaLabelDirective,
    MatButtonModule,
    MatIconModule,
    MatMenuModule,
    MatTooltipModule,
    TranslocoModule,
  ],
  templateUrl: './server-info-bubble.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './server-info-bubble.component.scss',
})
export class ServerInfoBubbleComponent {
  private readonly storageContext = inject(StorageContextService);
  private readonly authTokenService = inject(AuthTokenService);
  private readonly transloco = inject(TranslocoService);

  /** Served through Home Assistant ingress, where the bubble has no use. */
  protected readonly ingress = isHomeAssistantIngress();

  /** All available profiles/configurations */
  readonly profiles = computed(() => this.storageContext.getConfigurations());

  /** Current active profile */
  readonly activeProfile = computed(() =>
    this.storageContext.getActiveConfig()
  );

  /** Whether there are multiple profiles to switch between */
  readonly hasMultipleProfiles = computed(() => this.profiles().length > 1);

  /** Whether we're in local mode */
  readonly isLocalMode = computed(() => this.storageContext.isLocalMode());

  /** Whether user is configured (has at least one profile) */
  readonly isConfigured = computed(() => this.storageContext.isConfigured());

  /**
   * Get display name for a profile
   */
  getProfileDisplayName(profile: ServerConfig): string {
    if (profile.type === 'local') {
      return getLocalConfigDisplayName(profile);
    }
    if (profile.type === 'cloud') {
      return profile.displayName || this.cloudLabel();
    }
    return profile.displayName || profile.serverUrl || this.serverLabel();
  }

  /**
   * Get short display name for current profile (for bubble)
   */
  getShortDisplayName(): string {
    const profile = this.activeProfile();
    if (!profile) {
      return this.transloco.translate('settings.serverBubble.notConfigured');
    }
    if (profile.type !== 'server') return this.getProfileDisplayName(profile);
    // Extract hostname from URL
    try {
      const url = new URL(profile.serverUrl ?? '');
      return url.hostname;
    } catch {
      return profile.displayName || this.serverLabel();
    }
  }

  private cloudLabel(): string {
    return this.transloco.translate('settings.connectionTab.cloudMode');
  }

  private serverLabel(): string {
    return this.transloco.translate('settings.serverBubble.server');
  }

  /**
   * Check if a profile has a stored auth token
   */
  hasTokenForProfile(profile: ServerConfig): boolean {
    return this.authTokenService.hasTokenForConfig(profile.id);
  }

  /**
   * Switch to a different profile
   */
  switchToProfile(profile: ServerConfig): void {
    if (profile.id === this.activeProfile()?.id) return;

    this.storageContext.switchToConfig(profile.id);
    // Not to the current project: its URL won't exist in the new profile
    globalThis.location.href = appUrl(
      profile.type === 'server' ? takeReturnUrlForNewProfile() : '/'
    );
  }

  /**
   * Get icon for profile type
   */
  getProfileIcon(profile: ServerConfig): string {
    if (profile.type === 'local') return 'folder';
    if (profile.type === 'cloud') return 'cloud_sync';
    return 'cloud';
  }

  /**
   * Get connection status icon
   */
  getStatusIcon(): string {
    const profile = this.activeProfile();
    if (!profile) return 'cloud_off';
    if (profile.type === 'local') return 'folder';
    if (profile.type === 'cloud') return 'cloud_sync';
    return 'cloud_done';
  }
}
