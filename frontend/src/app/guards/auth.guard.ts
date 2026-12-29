import { inject } from '@angular/core';
import {
  type ActivatedRouteSnapshot,
  type CanActivateFn,
  Router,
  type RouterStateSnapshot,
} from '@angular/router';
import { isLocalOrCloudMode } from '@services/core/storage-context.service';
import { saveReturnUrl } from '@utils/return-url';

import { AuthTokenService } from '../services/auth/auth-token.service';
import { SetupService } from '../services/core/setup.service';
import { UnifiedUserService } from '../services/user/unified-user.service';

/** Who is signed in, or was when the app last ran, or null */
async function signedInUsername(
  userService: UnifiedUserService
): Promise<string | null> {
  const username = userService.currentUser()?.username;
  if (username && username !== 'anonymous') return username;
  return await userService.getCachedUsername();
}

export const authGuard: CanActivateFn = async (
  route: ActivatedRouteSnapshot,
  state: RouterStateSnapshot
) => {
  const router = inject(Router);
  const setupService = inject(SetupService);
  const unifiedUserService = inject(UnifiedUserService);
  const authTokenService = inject(AuthTokenService);

  // Whose session it is, so that the page is only given back to them
  let username: string | null = null;

  // Helper to redirect to home with return URL preserved
  const redirectToHome = () => {
    // Store the intended URL so we can redirect back after login
    if (state.url && state.url !== '/') {
      saveReturnUrl(state.url, username);
    }
    return router.createUrlTree(['/']);
  };

  // Check if app is configured first
  const isConfigured = setupService.checkConfiguration();
  if (!isConfigured) {
    return router.createUrlTree(['/setup']);
  }

  const mode = setupService.getMode();

  // For offline modes (browser / cloud sync), check if user is authenticated
  if (isLocalOrCloudMode(mode)) {
    if (unifiedUserService.isAuthenticated()) {
      return true;
    }
    // In offline mode, if not authenticated, redirect to setup
    return router.createUrlTree(['/setup']);
  }

  // For server mode, check cached user and try to load
  if (mode === 'server') {
    // Read now: initialize() forgets the user of an expired session
    username = await signedInUsername(unifiedUserService);
    // A session without a known user is one that has just moved to a profile
    // of its own; it still counts
    if (!username && !authTokenService.hasToken()) {
      // Nobody was signed in: go to the home page, which offers the login
      return redirectToHome();
    }

    // Try loading/refreshing user data
    try {
      await unifiedUserService.initialize();
    } catch {
      // Any error during load should redirect to home page
      return redirectToHome();
    }

    // Allow navigation if authenticated
    if (unifiedUserService.isAuthenticated()) {
      return true;
    }

    // Redirect to home page if not authenticated
    return redirectToHome();
  }

  // Fallback to setup if no valid mode
  return router.createUrlTree(['/setup']);
};
