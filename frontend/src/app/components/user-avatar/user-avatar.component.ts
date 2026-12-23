import {
  ChangeDetectionStrategy,
  Component,
  inject,
  Input,
  type OnChanges,
  type OnDestroy,
  type OnInit,
  signal,
  type SimpleChanges,
} from '@angular/core';
import { DomSanitizer, type SafeUrl } from '@angular/platform-browser';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { isLocalOrCloudMode } from '@services/core/storage-context.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { UserService } from '@services/user/user.service';
import { generateFracticonDataURL } from 'fracticons';
import { type Subscription } from 'rxjs';

@Component({
  selector: 'app-user-avatar',
  imports: [TranslocoModule],
  templateUrl: './user-avatar.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./user-avatar.component.scss'],
})
export class UserAvatarComponent implements OnInit, OnChanges, OnDestroy {
  private readonly unifiedUserService = inject(UnifiedUserService);
  private readonly userService = inject(UserService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly transloco = inject(TranslocoService);

  get avatarAlt(): string {
    return this.transloco.translate('userAvatar', {
      username: this.username,
    });
  }

  @Input() username!: string;
  @Input() size: 'xsmall' | 'small' | 'medium' | 'large' = 'medium';
  /** When false, skip server request and use fallback directly. Undefined = unknown, try server. */
  @Input() hasAvatar?: boolean;

  protected readonly avatarUrl = signal<SafeUrl | undefined>(undefined);
  protected readonly fallbackAvatarUrl = signal<string | undefined>(undefined);
  protected readonly isLoading = signal(false);
  protected readonly error = signal(false);

  private currentObjectUrl: string | undefined;
  private avatarSubscription: Subscription | undefined;

  ngOnInit() {
    void this.loadAvatar();
  }

  ngOnChanges(changes: SimpleChanges) {
    if (changes['username'] || changes['hasAvatar']) {
      void this.loadAvatar();
    }
  }

  ngOnDestroy() {
    this.cleanup();
  }

  private cleanup(): void {
    // Revoke object URL to prevent memory leaks
    if (this.currentObjectUrl) {
      URL.revokeObjectURL(this.currentObjectUrl);
      this.currentObjectUrl = undefined;
    }
    // Cancel any pending subscription
    if (this.avatarSubscription) {
      this.avatarSubscription.unsubscribe();
      this.avatarSubscription = undefined;
    }
  }

  private generateFallbackAvatar(): void {
    if (!this.username) return;

    // Generate a deterministic fractal avatar based on username
    const sizeMap: Record<string, number> = {
      xsmall: 64,
      small: 64,
      medium: 96,
    };
    const size = sizeMap[this.size] ?? 256;
    this.fallbackAvatarUrl.set(
      generateFracticonDataURL(this.username, {
        size,
        circular: true,
      })
    );
  }

  public async loadAvatar() {
    if (!this.username) return;

    // Clean up previous resources
    this.cleanup();

    // Always generate fallback avatar first
    this.generateFallbackAvatar();

    // If we know the user has no avatar, use fallback directly without server request
    if (this.hasAvatar === false) {
      this.error.set(true);
      this.isLoading.set(false);
      return;
    }

    const mode = this.unifiedUserService.getMode();

    // In offline mode, try to load from IndexedDB cache
    if (isLocalOrCloudMode(mode)) {
      await this.loadFromOfflineCache();
      return;
    }

    // In server mode, first try local cache, then fall back to server
    this.isLoading.set(true);
    this.error.set(false);
    this.avatarUrl.set(undefined);

    // First try to load from local cache (faster and works if server is slow)
    const cachedUrl = await this.localStorage.getUserAvatarUrl(this.username);
    if (cachedUrl) {
      this.avatarUrl.set(this.sanitizer.bypassSecurityTrustUrl(cachedUrl)); // NOSONAR — URL from trusted IndexedDB cache
      this.error.set(false);
      this.isLoading.set(false);
      return;
    }

    // Try to load avatar from server. A name that cannot be a path segment
    // ('.' or '..') is refused before any request and keeps the fallback.
    try {
      this.avatarSubscription = this.userService
        .getUserAvatar(this.username)
        .subscribe({
          next: (blob: Blob) => {
            void (async () => {
              if (blob && blob.size > 0) {
                // Cache the avatar locally for offline access
                await this.localStorage.saveUserAvatar(this.username, blob);
                this.currentObjectUrl = URL.createObjectURL(blob);
                this.avatarUrl.set(
                  this.sanitizer.bypassSecurityTrustUrl(this.currentObjectUrl) // NOSONAR — blob URL from createObjectURL
                );
                this.error.set(false);
              } else {
                // Empty blob means no avatar, use fallback
                this.error.set(true);
              }
              this.isLoading.set(false);
            })();
          },
          error: () => {
            this.error.set(true);
            this.isLoading.set(false);
          },
        });
    } catch {
      this.error.set(true);
      this.isLoading.set(false);
    }
  }

  /**
   * Load avatar from IndexedDB cache (for offline mode)
   */
  private async loadFromOfflineCache(): Promise<void> {
    this.isLoading.set(true);
    this.error.set(false);
    this.avatarUrl.set(undefined);

    try {
      const url = await this.localStorage.getUserAvatarUrl(this.username);
      if (url) {
        this.avatarUrl.set(this.sanitizer.bypassSecurityTrustUrl(url)); // NOSONAR — URL from trusted IndexedDB cache
        this.error.set(false);
      } else {
        // No cached avatar, use fallback
        this.error.set(true);
      }
    } catch (err) {
      console.warn('Failed to load avatar from cache:', err);
      this.error.set(true);
    } finally {
      this.isLoading.set(false);
    }
  }
}
