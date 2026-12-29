import { computed, inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import { type User } from '@inkweld/index';

import { PublicProjectContextService } from '../core/public-project-context.service';
import { SetupService } from '../core/setup.service';
import {
  isLocalOrCloudMode,
  type StorageConfigType,
} from '../core/storage-context.service';
import { LocalUserService } from '../local/local-user.service';
import { UserService } from './user.service';

@Injectable({
  providedIn: 'root',
})
export class UnifiedUserService {
  private readonly setupService = inject(SetupService);
  private readonly publicContext = inject(PublicProjectContextService);
  private readonly userService = inject(UserService);
  private readonly localUserService = inject(LocalUserService);
  private readonly router = inject(Router);

  readonly currentUser = computed(() => {
    if (this.publicContext.active())
      return {
        id: '',
        name: 'anonymous',
        username: 'anonymous',
        enabled: false,
      };
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      return this.localUserService.currentUser();
    }
    return this.userService.currentUser();
  });

  readonly isLoading = computed(() => {
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      return this.localUserService.isLoading();
    }
    return this.userService.isLoading();
  });

  readonly isAuthenticated = computed(() => {
    if (this.publicContext.active()) return false;
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      return this.localUserService.isAuthenticated();
    }
    return this.userService.isAuthenticated();
  });

  readonly initialized = computed(() => {
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      return this.localUserService.initialized();
    }
    return this.userService.initialized();
  });

  readonly error = computed(() => {
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      return undefined; // Offline mode doesn't have network errors
    }
    return this.userService.error();
  });

  async initialize(): Promise<void> {
    if (this.publicContext.active()) return;
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      this.localUserService.initializeFromSetup();
    } else if (mode === 'server') {
      // The server was out of reach a moment ago and is asked again in the
      // background. A page opened meanwhile doesn't wait for another attempt.
      if (this.userService.isRecheckingSession()) return;
      try {
        await this.userService.loadCurrentUser();
      } catch (error) {
        console.error('Failed to load user from server:', error);
        // Don't throw - let the auth guard handle this
      }
    }
  }

  async login(username: string, password: string): Promise<void> {
    const mode = this.setupService.getMode();
    if (mode === 'server') {
      return await this.userService.login(username, password);
    }
    throw new Error('Login not available in offline mode');
  }

  async logout(): Promise<void> {
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      this.localUserService.clearLocalUser();
      await this.router.navigate(['/setup']);
    } else if (mode === 'server') {
      return this.userService.logout();
    }
  }

  async updateUser(updates: Partial<User>): Promise<void> {
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      this.localUserService.updateLocalUser(updates);
    } else if (mode === 'server') {
      const current = this.userService.currentUser();
      const updated = { ...current, ...updates };
      await this.userService.setCurrentUser(updated);
    }
  }

  /** Who was last signed in on the active server profile, or null */
  getCachedUsername(): Promise<string | null> {
    return this.setupService.getMode() === 'server'
      ? this.userService.getCachedUsername()
      : Promise.resolve(null);
  }

  hasCachedUser(): Promise<boolean> {
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      return Promise.resolve(this.localUserService.hasCachedUser());
    } else if (mode === 'server') {
      return this.userService.hasCachedUser();
    }
    return Promise.resolve(false);
  }

  getMode(): StorageConfigType | null {
    return this.setupService.getMode();
  }
}
