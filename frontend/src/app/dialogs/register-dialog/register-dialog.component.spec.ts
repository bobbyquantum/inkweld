import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import {
  provideZonelessChangeDetection,
  signal,
  type WritableSignal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideRouter, Router } from '@angular/router';
import { type RegistrationResult } from '@components/registration-form/registration-form.component';
import { AuthenticationService, type User } from '@inkweld/index';
import { PasskeyError, PasskeyService } from '@services/auth/passkey.service';
import { SetupService } from '@services/core/setup.service';
import { SystemConfigService } from '@services/core/system-config.service';
import { UserService } from '@services/user/user.service';
import { saveReturnUrl } from '@utils/return-url';
import { of } from 'rxjs';
import {
  beforeEach,
  describe,
  expect,
  it,
  type MockedObject,
  vi,
} from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { RegisterDialogComponent } from './register-dialog.component';

describe('RegisterDialogComponent', () => {
  let component: RegisterDialogComponent;
  let fixture: ComponentFixture<RegisterDialogComponent>;
  let dialogRef: MockedObject<MatDialogRef<RegisterDialogComponent>>;
  let snackBar: MockedObject<MatSnackBar>;
  let router: Router;
  let isPasswordLoginEnabled: WritableSignal<boolean>;
  let passkeyService: MockedObject<PasskeyService>;

  beforeEach(async () => {
    dialogRef = {
      close: vi.fn(),
    } as unknown as MockedObject<MatDialogRef<RegisterDialogComponent>>;

    const authService = {
      registerUser: vi.fn(),
      checkUsernameAvailability: vi.fn(),
      listOAuthProviders: vi.fn().mockReturnValue(of({ providers: [] })),
    } as unknown as MockedObject<AuthenticationService>;

    const userService = {
      setCurrentUser: vi.fn(),
    } as unknown as MockedObject<UserService>;

    snackBar = {
      open: vi.fn(),
    } as unknown as MockedObject<MatSnackBar>;

    const setupService = {
      getServerUrl: vi.fn().mockReturnValue(''),
    } as unknown as MockedObject<SetupService>;

    const systemConfigService = {
      isConfigLoaded: signal(true).asReadonly(),
      isOidcOnly: signal(false).asReadonly(),
      isRequireEmailEnabled: vi.fn().mockReturnValue(false),
      // Writable signal so individual tests can flip into passwordless mode
      // and re-render. Default true for existing password-flow coverage.
      isPasswordLoginEnabled: (isPasswordLoginEnabled = signal(true)),
      // Legal links default to unset — the dialog renders no policy links
      passwordPolicy: vi.fn().mockReturnValue({
        minLength: 8,
        requireUppercase: true,
        requireLowercase: true,
        requireNumber: true,
        requireSymbol: true,
      }),
      hasPrivacyPolicy: signal(false),
      hasTerms: signal(false),
      policyVersion: signal(undefined),
      requirePolicyAcceptance: signal(false),
    };

    // PasskeyService is injected by RegisterDialogComponent so it can chain
    // a passkey ceremony immediately after a passwordless registration.
    passkeyService = {
      register: vi.fn().mockResolvedValue(undefined),
    } as unknown as MockedObject<PasskeyService>;

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), RegisterDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: AuthenticationService, useValue: authService },
        { provide: UserService, useValue: userService },
        { provide: MatSnackBar, useValue: snackBar },
        { provide: SetupService, useValue: setupService },
        { provide: SystemConfigService, useValue: systemConfigService },
        { provide: PasskeyService, useValue: passkeyService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(RegisterDialogComponent);
    component = fixture.componentInstance;
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
    fixture.detectChanges();
  });

  describe('onRegistered', () => {
    it('should close dialog and navigate home on successful registration', async () => {
      const mockUser: User = {
        id: '1',
        username: 'testuser',
        name: 'Test User',
        enabled: true,
        approved: true,
      };

      const result: RegistrationResult = {
        user: mockUser,
        token: 'test-token',
        requiresApproval: false,
      };

      await component.onRegistered(result);

      expect(dialogRef.close).toHaveBeenCalledWith(true);
      expect(router.navigate).toHaveBeenCalledWith(['/']);
      expect(snackBar.open).toHaveBeenCalledWith(
        'Registration successful!',
        'Close',
        { duration: 3000 }
      );
    });

    it('should redirect to approval-pending when approval is required', async () => {
      const mockUser: User = {
        id: '1',
        username: 'testuser',
        name: 'Test User',
        enabled: false,
        approved: false,
      };

      const result: RegistrationResult = {
        user: mockUser,
        requiresApproval: true,
      };

      await component.onRegistered(result);

      expect(dialogRef.close).toHaveBeenCalledWith(false);
      expect(router.navigate).toHaveBeenCalledWith(['/approval-pending'], {
        queryParams: {
          username: 'testuser',
          name: 'Test User',
          userId: '1',
        },
      });
    });

    it('should use username as name when name is not provided', async () => {
      const mockUser: User = {
        id: '1',
        username: 'testuser',
        enabled: false,
        approved: false,
      };

      const result: RegistrationResult = {
        user: mockUser,
        requiresApproval: true,
      };

      await component.onRegistered(result);

      expect(router.navigate).toHaveBeenCalledWith(['/approval-pending'], {
        queryParams: {
          username: 'testuser',
          name: 'testuser',
          userId: '1',
        },
      });
    });
  });

  it('goes back to the page that asked for a sign-in', async () => {
    saveReturnUrl('/oauth/authorize?client_id=app');
    const navigateByUrl = vi
      .spyOn(router, 'navigateByUrl')
      .mockResolvedValue(true);

    await component.onRegistered({
      user: { id: '1', username: 'testuser', enabled: true },
      token: 'test-token',
      requiresApproval: false,
    });

    expect(navigateByUrl).toHaveBeenCalledWith(
      '/oauth/authorize?client_id=app'
    );
    expect(router.navigate).not.toHaveBeenCalled();
  });

  describe('onRegistrationError', () => {
    it('should show error message in snackbar', () => {
      const error = new Error('Registration failed: Username already exists');

      component.onRegistrationError(error);

      expect(snackBar.open).toHaveBeenCalledWith(
        'Registration failed: Username already exists',
        'Close',
        { duration: 5000 }
      );
    });
  });

  describe('onLoginClick', () => {
    it('should close dialog with login signal', () => {
      component.onLoginClick();

      expect(dialogRef.close).toHaveBeenCalledWith('login');
    });
  });

  describe('onProvidersLoaded', () => {
    it('should set providersLoaded to true', () => {
      // Reset to false to test the transition
      component['providersLoaded'].set(false);
      expect(component.providersLoaded()).toBe(false);

      component.onProvidersLoaded();

      expect(component.providersLoaded()).toBe(true);
    });
  });

  describe('passwordless mode', () => {
    const mockUser: User = {
      id: '1',
      username: 'testuser',
      name: 'Test User',
      enabled: true,
      approved: true,
    };

    beforeEach(() => {
      isPasswordLoginEnabled.set(false);
    });

    it('chains passkey enrolment after successful registration', async () => {
      const result: RegistrationResult = {
        user: mockUser,
        token: 'test-token',
        requiresApproval: false,
      };

      await component.onRegistered(result);

      expect(passkeyService.register).toHaveBeenCalledWith('Primary passkey', {
        token: 'test-token',
      });
      expect(dialogRef.close).toHaveBeenCalledWith(true);
      expect(router.navigate).toHaveBeenCalledWith(['/']);
      expect(component.isEnrollingPasskey()).toBe(false);
    });

    it('keeps the dialog open and shows snackbar on enrolment failure', async () => {
      passkeyService.register.mockRejectedValueOnce(
        new PasskeyError('CANCELLED', 'Passkey prompt was cancelled.')
      );

      const result: RegistrationResult = {
        user: mockUser,
        token: 'test-token',
        requiresApproval: false,
      };

      await component.onRegistered(result);

      expect(passkeyService.register).toHaveBeenCalled();
      expect(dialogRef.close).not.toHaveBeenCalled();
      expect(router.navigate).not.toHaveBeenCalled();
      expect(snackBar.open).toHaveBeenCalledWith(
        'Passkey prompt was cancelled.',
        'Dismiss',
        { duration: 6000 }
      );
      expect(component.isEnrollingPasskey()).toBe(false);
    });

    it('offers the passkey step again after it failed, not the form', async () => {
      passkeyService.register.mockRejectedValueOnce(new Error('no'));
      await component.onRegistered({
        user: mockUser,
        token: 'test-token',
        requiresApproval: false,
      });
      fixture.detectChanges();

      const host = fixture.nativeElement as HTMLElement;
      expect(host.querySelector('app-registration-form')).toBeNull();
      host
        .querySelector<HTMLButtonElement>(
          '[data-testid="register-set-up-passkey"]'
        )!
        .click();
      await vi.waitFor(() =>
        expect(dialogRef.close).toHaveBeenCalledWith(true)
      );
      expect(passkeyService.register).toHaveBeenCalledTimes(2);
      // Another tab may have signed in as somebody else before the retry
      expect(passkeyService.register).toHaveBeenLastCalledWith(
        'Primary passkey',
        { token: 'test-token' }
      );
    });

    it('shows generic message when error is not a PasskeyError', async () => {
      passkeyService.register.mockRejectedValueOnce(new Error('weird'));

      await component.onRegistered({
        user: mockUser,
        requiresApproval: false,
      });

      expect(snackBar.open).toHaveBeenCalledWith(
        'Could not set up your passkey. Please try again.',
        'Dismiss',
        { duration: 6000 }
      );
      expect(dialogRef.close).not.toHaveBeenCalled();
    });

    it('skips passkey enrolment when requiresApproval is true and no enrolmentToken is issued', async () => {
      // Backwards-compatible safety net: if the backend ever omits
      // enrolmentToken (e.g. older deployment, non-passwordless mode
      // misconfiguration) the dialog must still navigate to
      // /approval-pending rather than hanging on an enrolment ceremony
      // that has no session to authorise it.
      const result: RegistrationResult = {
        user: mockUser,
        requiresApproval: true,
      };

      await component.onRegistered(result);

      expect(passkeyService.register).not.toHaveBeenCalled();
      expect(dialogRef.close).toHaveBeenCalledWith(false);
      expect(router.navigate).toHaveBeenCalledWith(
        ['/approval-pending'],
        expect.anything()
      );
    });

    it('runs passkey enrolment with enrolmentToken before navigating to approval-pending', async () => {
      // The whole point of the enrolment-token contract: in
      // passwordless+requires-approval mode we MUST attach a passkey
      // before parking the user at /approval-pending, otherwise the
      // account has no credential of any kind and admin approval would
      // unlock something the user can't sign into.
      const result: RegistrationResult = {
        user: mockUser,
        enrolmentToken: 'enrol-jwt',
        requiresApproval: true,
      };

      await component.onRegistered(result);

      expect(passkeyService.register).toHaveBeenCalledWith('Primary passkey', {
        token: 'enrol-jwt',
      });

      expect(dialogRef.close).toHaveBeenCalledWith(false);
      expect(router.navigate).toHaveBeenCalledWith(
        ['/approval-pending'],
        expect.objectContaining({
          queryParams: expect.objectContaining({ username: 'testuser' }),
        })
      );
    });

    it('keeps the dialog open when the ceremony for a pending account fails', async () => {
      // If the WebAuthn ceremony fails (user cancelled, OS-level error)
      // we must NOT navigate to /approval-pending — the user needs to
      // retry.
      passkeyService.register.mockRejectedValueOnce(
        new PasskeyError('CANCELLED', 'Passkey prompt was cancelled.')
      );

      await component.onRegistered({
        user: mockUser,
        enrolmentToken: 'enrol-jwt',
        requiresApproval: true,
      });

      expect(dialogRef.close).not.toHaveBeenCalled();
      expect(router.navigate).not.toHaveBeenCalled();
      expect(snackBar.open).toHaveBeenCalledWith(
        'Passkey prompt was cancelled.',
        'Dismiss',
        { duration: 6000 }
      );
    });
  });
});
