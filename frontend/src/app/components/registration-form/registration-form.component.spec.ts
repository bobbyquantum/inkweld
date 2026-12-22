import {
  HTTP_INTERCEPTORS,
  HttpClient,
  HttpErrorResponse,
  withInterceptorsFromDi,
  withXhr,
} from '@angular/common/http';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideRouter } from '@angular/router';
import {
  AuthenticationService,
  type SystemFeatures,
  type User,
} from '@inkweld/index';
import { AuthTokenService } from '@services/auth/auth-token.service';
import { SetupService } from '@services/core/setup.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { SystemConfigService } from '@services/core/system-config.service';
import { UserService } from '@services/user/user.service';
import { of, Subject, throwError } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockedObject,
  vi,
} from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { AuthInterceptor } from '../../interceptors/auth.interceptor';
import { RegistrationFormComponent } from './registration-form.component';

/** Valid password meeting all policy requirements, used throughout this spec */
const VALID_PASSWORD = 'ValidPass123!';

const DEFAULT_POLICY = {
  minLength: 8,
  requireUppercase: true,
  requireLowercase: true,
  requireNumber: true,
  requireSymbol: true,
};

describe('RegistrationFormComponent', () => {
  let component: RegistrationFormComponent;
  let fixture: ComponentFixture<RegistrationFormComponent>;
  let authService: MockedObject<AuthenticationService>;
  let userService: MockedObject<UserService>;
  let snackBar: MockedObject<MatSnackBar>;
  let setupService: MockedObject<SetupService>;
  let systemConfigService: {
    isRequireEmailEnabled: ReturnType<typeof vi.fn>;
    isPasswordLoginEnabled: ReturnType<typeof vi.fn>;
    passwordPolicy: ReturnType<typeof vi.fn>;
    requirePolicyAcceptance: ReturnType<typeof vi.fn>;
    policyVersion: ReturnType<typeof vi.fn>;
    hasPrivacyPolicy: ReturnType<typeof vi.fn>;
    hasTerms: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    authService = {
      registerUser: vi.fn(),
    } as unknown as MockedObject<AuthenticationService>;

    userService = {
      setCurrentUser: vi.fn(),
    } as unknown as MockedObject<UserService>;

    snackBar = {
      open: vi.fn(),
    } as unknown as MockedObject<MatSnackBar>;

    setupService = {
      getServerUrl: vi.fn().mockReturnValue(''),
    } as unknown as MockedObject<SetupService>;

    systemConfigService = {
      isRequireEmailEnabled: vi.fn().mockReturnValue(false),
      // Default to true so existing password-policy tests keep working;
      // passwordless-mode tests can flip this with `.mockReturnValue(false)`.
      isPasswordLoginEnabled: vi.fn().mockReturnValue(true),
      passwordPolicy: vi.fn().mockReturnValue(DEFAULT_POLICY),
      requirePolicyAcceptance: vi.fn().mockReturnValue(false),
      policyVersion: vi.fn().mockReturnValue(undefined),
      hasPrivacyPolicy: vi.fn().mockReturnValue(false),
      hasTerms: vi.fn().mockReturnValue(false),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), RegistrationFormComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        { provide: AuthenticationService, useValue: authService },
        { provide: UserService, useValue: userService },
        { provide: MatSnackBar, useValue: snackBar },
        { provide: SetupService, useValue: setupService },
        { provide: SystemConfigService, useValue: systemConfigService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(RegistrationFormComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('form initialization', () => {
    it('should have empty form controls initially', () => {
      expect(component.model().username).toBe('');
      expect(component.model().password).toBe('');
      expect(component.model().confirmPassword).toBe('');
    });

    it('should have form controls with validators', () => {
      const usernameErrors = component.form.username().errors();
      const passwordErrors = component.form.password().errors();
      const confirmPasswordErrors = component.form.confirmPassword().errors();

      expect(usernameErrors.some(e => e.kind === 'required')).toBe(true);
      expect(passwordErrors.some(e => e.kind === 'required')).toBe(true);
      expect(confirmPasswordErrors.some(e => e.kind === 'required')).toBe(true);
    });

    it('should have optional display name and email controls', () => {
      expect(component.model().displayName).toBe('');
      expect(component.model().email).toBe('');
      // Not required by default
      expect(component.form.displayName().valid()).toBe(true);
      expect(component.form.email().valid()).toBe(true);
    });

    it('should require email when requireEmail is enabled', async () => {
      systemConfigService.isRequireEmailEnabled.mockReturnValue(true);
      // Trigger the validator update via re-creation (config is read in schema)
      TestBed.resetTestingModule();
      await TestBed.configureTestingModule({
        imports: [translocoTestProvider(), RegistrationFormComponent],
        providers: [
          provideZonelessChangeDetection(),
          provideHttpClient(withXhr()),
          provideHttpClientTesting(),
          { provide: AuthenticationService, useValue: authService },
          { provide: UserService, useValue: userService },
          { provide: MatSnackBar, useValue: snackBar },
          { provide: SetupService, useValue: setupService },
          { provide: SystemConfigService, useValue: systemConfigService },
        ],
      }).compileComponents();
      fixture = TestBed.createComponent(RegistrationFormComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();

      const emailErrors = component.form.email().errors();
      expect(emailErrors.some(e => e.kind === 'required')).toBe(true);
    });

    it('should validate email format', () => {
      component.form.email().value.set('not-an-email');
      expect(
        component.form
          .email()
          .errors()
          .some(e => e.kind === 'email')
      ).toBe(true);
      component.form.email().value.set('valid@example.com');
      expect(component.form.email().valid()).toBe(true);
    });
  });

  describe('password validation', () => {
    it('should validate password minimum length', () => {
      component.form.password().value.set('short');
      expect(
        component.form
          .password()
          .errors()
          .some(e => e.kind === 'minLength')
      ).toBe(true);
    });

    it("follows the server's minimum password length", () => {
      systemConfigService.passwordPolicy.mockReturnValue({
        ...DEFAULT_POLICY,
        minLength: 12,
      });
      fixture = TestBed.createComponent(RegistrationFormComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();

      component.form.password().value.set(VALID_PASSWORD.slice(0, 11));
      component.form.password().markAsTouched();
      expect(component.getPasswordErrorMessage()).toContain('12');
      component.form.password().value.set(VALID_PASSWORD);
      expect(component.form.password().valid()).toBe(true);
    });

    it('should update password requirements on password change', async () => {
      component.form.password().value.set('Test123!@');
      await fixture.whenStable();
      expect(component.passwordRequirements['minLength'].met).toBe(true);
      expect(component.passwordRequirements['uppercase'].met).toBe(true);
      expect(component.passwordRequirements['lowercase'].met).toBe(true);
      expect(component.passwordRequirements['number'].met).toBe(true);
      expect(component.passwordRequirements['special'].met).toBe(true);
    });

    it.each(['#', '-', '_', '.', '~', '^'])(
      'should accept %s as a special character',
      async ch => {
        component.form.password().value.set(`Test123${ch}x`);
        await fixture.whenStable();
        expect(component.passwordRequirements['special'].met).toBe(true);
        expect(
          component.form
            .password()
            .errors()
            .some(e => e.kind === 'special')
        ).toBe(false);
      }
    );

    it('should list the enabled requirements as a hint before any error', () => {
      const hint = component.passwordRequirementsHint();
      expect(hint).toContain('special character');
      expect(hint).toContain('uppercase');
      expect(hint).not.toMatch(/^At least/);
    });

    it('should not meet requirements for weak password', () => {
      component.form.password().value.set('weak');
      expect(component.passwordRequirements['minLength'].met).toBe(false);
      expect(component.passwordRequirements['uppercase'].met).toBe(false);
      expect(component.passwordRequirements['number'].met).toBe(false);
      expect(component.passwordRequirements['special'].met).toBe(false);
    });

    it('should return true for isPasswordValid when all requirements are met', async () => {
      component.form.password().value.set(VALID_PASSWORD);
      await fixture.whenStable();
      expect(component.isPasswordValid()).toBe(true);
    });

    it('should return false for isPasswordValid when requirements are not met', () => {
      component.form.password().value.set('weak');
      expect(component.isPasswordValid()).toBe(false);
    });
  });

  describe('password match validation', () => {
    it('should show error when passwords do not match', () => {
      component.form.password().value.set(VALID_PASSWORD);
      component.form.confirmPassword().value.set('DifferentPass!');
      expect(
        component.form
          .confirmPassword()
          .errors()
          .some(e => e.kind === 'passwordMismatch')
      ).toBe(true);
    });

    it('should not show error when passwords match', () => {
      component.form.password().value.set(VALID_PASSWORD);
      component.form.confirmPassword().value.set(VALID_PASSWORD);
      expect(
        component.form
          .confirmPassword()
          .errors()
          .some(e => e.kind === 'passwordMismatch')
      ).toBe(false);
    });
  });

  describe('error message getters', () => {
    it('should return username required error', () => {
      component.form.username().markAsTouched();
      expect(component.getUsernameErrorMessage()).toBe('Username is required');
    });

    it('should return username minlength error', () => {
      component.form.username().value.set('ab');
      component.form.username().markAsTouched();
      expect(component.getUsernameErrorMessage()).toBe(
        'Username must be at least 3 characters'
      );
    });

    it('should return a username maxlength error', () => {
      component.form.username().value.set('a'.repeat(40));
      component.form.username().markAsTouched();
      expect(component.getUsernameErrorMessage()).toBe(
        'Username must be at most 39 characters'
      );
    });

    it.each([
      'alice/bob',
      'alice:bob',
      'alice\\bob',
      'alice bob',
      'alice.bob',
      'josé',
    ])('explains that %j uses characters outside the rule', name => {
      component.form.username().value.set(name);
      component.form.username().markAsTouched();
      expect(component.form.username().invalid()).toBe(true);
      expect(component.getUsernameErrorMessage()).toBe(
        'Use only letters, numbers, hyphens (-) and underscores (_)'
      );
    });

    it.each(['Octo-Cat_42', 'a'.repeat(39)])(
      'accepts the GitHub-style username %j',
      name => {
        component.form.username().value.set(name);
        expect(component.form.username().errors()).toEqual([]);
      }
    );

    it('should return password required error', () => {
      component.form.password().markAsTouched();
      expect(component.getPasswordErrorMessage()).toBe('Password is required');
    });

    it('should return confirm password required error', () => {
      component.form.confirmPassword().markAsTouched();
      expect(component.getConfirmPasswordErrorMessage()).toBe(
        'Please confirm your password'
      );
    });

    it('should return password mismatch error', () => {
      component.form.password().value.set(VALID_PASSWORD);
      component.form.confirmPassword().value.set('Different123!');
      component.form.confirmPassword().markAsTouched();
      expect(component.getConfirmPasswordErrorMessage()).toBe(
        'Passwords do not match'
      );
    });
  });

  describe('username suggestions', () => {
    it('should select suggestion and update form', () => {
      component.usernameSuggestions.set(['user123', 'user456']);
      component.selectSuggestion('user123');
      expect(component.model().username).toBe('user123');
      expect(component.usernameSuggestions()).toEqual([]);
    });
  });

  describe('submit', () => {
    it('should not submit when form is invalid', async () => {
      await component.submit();
      expect(authService.registerUser).not.toHaveBeenCalled();
    });

    it('should call authService.registerUser with correct data', async () => {
      component.model.set({
        username: 'testuser',
        displayName: '',
        email: '',
        password: VALID_PASSWORD,
        confirmPassword: VALID_PASSWORD,
        acceptPolicy: false,
      });

      const mockUser: User = {
        id: '1',
        username: 'testuser',
        enabled: true,
      };

      const registerUserMock = authService.registerUser as ReturnType<
        typeof vi.fn
      >;
      registerUserMock.mockReturnValue(
        of({
          message: 'Registration successful',
          user: mockUser,
          token: 'test-token',
          requiresApproval: false,
        })
      );

      await component.submit();

      expect(authService.registerUser).toHaveBeenCalledWith({
        username: 'testuser',
        password: VALID_PASSWORD,
      });
    });

    it('should include name and email when provided', async () => {
      component.model.set({
        username: 'testuser',
        displayName: 'Test User',
        email: 'test@example.com',
        password: VALID_PASSWORD,
        confirmPassword: VALID_PASSWORD,
        acceptPolicy: false,
      });

      const mockUser: User = {
        id: '1',
        username: 'testuser',
        name: 'Test User',
        email: 'test@example.com',
        enabled: true,
      };

      const registerUserMock = authService.registerUser as ReturnType<
        typeof vi.fn
      >;
      registerUserMock.mockReturnValue(
        of({
          message: 'Registration successful',
          user: mockUser,
          token: 'test-token',
          requiresApproval: false,
        })
      );

      await component.submit();

      expect(authService.registerUser).toHaveBeenCalledWith({
        username: 'testuser',
        password: VALID_PASSWORD,
        name: 'Test User',
        email: 'test@example.com',
      });
    });

    it('should emit registered event on successful registration', async () => {
      const registeredSpy = vi.fn();
      component.registered.subscribe(registeredSpy);

      component.model.set({
        username: 'testuser',
        displayName: '',
        email: '',
        password: VALID_PASSWORD,
        confirmPassword: VALID_PASSWORD,
        acceptPolicy: false,
      });

      const mockUser: User = {
        id: '1',
        username: 'testuser',
        enabled: true,
      };

      const registerUserMock = authService.registerUser as ReturnType<
        typeof vi.fn
      >;
      registerUserMock.mockReturnValue(
        of({
          message: 'Registration successful',
          user: mockUser,
          token: 'test-token',
          requiresApproval: false,
        })
      );

      await component.submit();

      expect(registeredSpy).toHaveBeenCalledWith({
        user: mockUser,
        token: 'test-token',
        requiresApproval: false,
      });
    });

    it('should emit registrationError event on error', async () => {
      const errorSpy = vi.fn();
      component.registrationError.subscribe(errorSpy);

      component.model.set({
        username: 'testuser',
        displayName: '',
        email: '',
        password: VALID_PASSWORD,
        confirmPassword: VALID_PASSWORD,
        acceptPolicy: false,
      });

      const errorResponse = new HttpErrorResponse({
        status: 500,
        statusText: 'Internal Server Error',
      });

      const registerUserMock = authService.registerUser as ReturnType<
        typeof vi.fn
      >;
      registerUserMock.mockReturnValue(throwError(() => errorResponse));

      await component.submit();

      expect(errorSpy).toHaveBeenCalled();
    });

    it('should set isRegistering to true during registration', async () => {
      component.model.set({
        username: 'testuser',
        displayName: '',
        email: '',
        password: VALID_PASSWORD,
        confirmPassword: VALID_PASSWORD,
        acceptPolicy: false,
      });

      const mockUser: User = {
        id: '1',
        username: 'testuser',
        enabled: true,
      };

      const registerUserMock = authService.registerUser as ReturnType<
        typeof vi.fn
      >;
      registerUserMock.mockReturnValue(
        of({
          message: 'Registration successful',
          user: mockUser,
          token: 'test-token',
          requiresApproval: false,
        })
      );

      const submitPromise = component.submit();
      expect(component.isRegistering()).toBe(true);
      await submitPromise;
      expect(component.isRegistering()).toBe(false);
    });
  });

  describe('externalSubmit mode', () => {
    it('should emit submitRequest instead of calling API', async () => {
      const submitRequestSpy = vi.fn();
      component.submitRequest.subscribe(submitRequestSpy);
      component.externalSubmit = true;

      component.model.set({
        username: 'testuser',
        displayName: '',
        email: '',
        password: VALID_PASSWORD,
        confirmPassword: VALID_PASSWORD,
        acceptPolicy: false,
      });

      await component.submit();

      expect(authService.registerUser).not.toHaveBeenCalled();
      expect(submitRequestSpy).toHaveBeenCalledWith({
        username: 'testuser',
        password: VALID_PASSWORD,
      });
    });
  });

  describe('username availability', () => {
    it('should check username availability successfully', async () => {
      // Provide server URL for the check
      component.serverUrl = 'https://test-server.example.com';
      component.form.username().value.set('newuser');
      const httpClient = TestBed.inject(HttpClient);
      vi.spyOn(httpClient, 'get').mockReturnValue(of({ available: true }));

      await component.checkUsernameAvailability();

      expect(component.usernameAvailability()).toBe('available');
      expect(component.usernameSuggestions()).toEqual([]);
    });

    it('should handle unavailable username with suggestions', async () => {
      // Provide server URL for the check
      component.serverUrl = 'https://test-server.example.com';
      component.form.username().value.set('taken');
      const httpClient = TestBed.inject(HttpClient);
      vi.spyOn(httpClient, 'get').mockReturnValue(
        of({ available: false, suggestions: ['taken1', 'taken2'] })
      );

      await component.checkUsernameAvailability();

      expect(component.usernameAvailability()).toBe('unavailable');
      expect(component.usernameSuggestions()).toEqual(['taken1', 'taken2']);
      expect(component['usernameTaken']()).toBe(true);
    });

    it('does not ask the server about a name outside the rule', async () => {
      component.serverUrl = 'https://test-server.example.com';
      component.form.username().value.set('alice/bob');
      const httpClient = TestBed.inject(HttpClient);
      const getSpy = vi.spyOn(httpClient, 'get');

      await component.checkUsernameAvailability();

      expect(getSpy).not.toHaveBeenCalled();
      expect(component.usernameAvailability()).toBe('unknown');
      expect(component['usernameTaken']()).toBe(false);
    });

    it.each([
      // An account has the name in another case (e.g. "alice" for "Alice").
      ['taken', 'Username already taken. Please choose another.'],
      ['reserved', 'This username is reserved. Please choose another.'],
      [
        'invalid',
        "This server doesn't accept this username. Please choose another.",
      ],
    ])('shows the server verdict %j', async (reason, message) => {
      component.serverUrl = 'https://test-server.example.com';
      component.form.username().value.set('Alice');
      const httpClient = TestBed.inject(HttpClient);
      vi.spyOn(httpClient, 'get').mockReturnValue(
        of({ available: false, reason, suggestions: ['Alice_new'] })
      );

      await component.checkUsernameAvailability();
      component.form.username().markAsTouched();

      expect(component.usernameAvailability()).toBe('unavailable');
      expect(component.usernameSuggestions()).toEqual(['Alice_new']);
      expect(component.form.username().invalid()).toBe(true);
      expect(component.getUsernameErrorMessage()).toBe(message);
    });

    it('treats a refusal without a reason as taken', async () => {
      component.serverUrl = 'https://test-server.example.com';
      component.form.username().value.set('taken');
      const httpClient = TestBed.inject(HttpClient);
      vi.spyOn(httpClient, 'get').mockReturnValue(
        of({ available: false, suggestions: [] })
      );

      await component.checkUsernameAvailability();
      component.form.username().markAsTouched();

      expect(component.getUsernameErrorMessage()).toBe(
        'Username already taken. Please choose another.'
      );
    });

    it('explains a refusal reason it does not know as a name the server does not accept', async () => {
      component.serverUrl = 'https://test-server.example.com';
      component.form.username().value.set('newer');
      const httpClient = TestBed.inject(HttpClient);
      vi.spyOn(httpClient, 'get').mockReturnValue(
        of({ available: false, reason: 'something-new', suggestions: [] })
      );

      await component.checkUsernameAvailability();
      component.form.username().markAsTouched();

      expect(component.form.username().invalid()).toBe(true);
      expect(component.getUsernameErrorMessage()).toBe(
        "This server doesn't accept this username. Please choose another."
      );
    });

    it('should skip check when skipUsernameCheck is true', async () => {
      component.skipUsernameCheck = true;
      component.form.username().value.set('testuser');
      const httpClient = TestBed.inject(HttpClient);
      const getSpy = vi.spyOn(httpClient, 'get');

      await component.checkUsernameAvailability();

      expect(getSpy).not.toHaveBeenCalled();
    });

    it('should skip check when no server URL is available', async () => {
      // No serverUrl set and setupService returns empty string
      component.serverUrl = undefined;
      component.form.username().value.set('testuser');
      const httpClient = TestBed.inject(HttpClient);
      const getSpy = vi.spyOn(httpClient, 'get');

      await component.checkUsernameAvailability();

      expect(getSpy).not.toHaveBeenCalled();
      expect(component.usernameAvailability()).toBe('unknown');
    });

    it('should use setupService URL when serverUrl input is not provided', async () => {
      // Mock setupService to return a URL
      setupService.getServerUrl.mockReturnValue(
        'https://configured-server.example.com'
      );
      component.serverUrl = undefined;
      component.form.username().value.set('testuser');
      const httpClient = TestBed.inject(HttpClient);
      vi.spyOn(httpClient, 'get').mockReturnValue(of({ available: true }));

      await component.checkUsernameAvailability();

      expect(httpClient.get).toHaveBeenCalledWith(
        'https://configured-server.example.com/api/v1/users/check-username?username=testuser',
        expect.anything()
      );
    });

    it('ignores a stale response when a newer check has started', async () => {
      // Picking a suggestion blurs the input (check #1 for the taken name)
      // and then sets the new value (check #2 for the suggestion). If #1's
      // response lands after #2's, it must not re-populate the suggestions or
      // flag the freshly picked name as taken.
      component.serverUrl = 'https://test-server.example.com';
      const httpClient = TestBed.inject(HttpClient);
      const first = new Subject<{
        available: boolean;
        suggestions?: string[];
      }>();
      const second = new Subject<{
        available: boolean;
        suggestions?: string[];
      }>();
      vi.spyOn(httpClient, 'get')
        .mockReturnValueOnce(first.asObservable())
        .mockReturnValueOnce(second.asObservable());

      component.form.username().value.set('taken');
      const firstCheck = component.checkUsernameAvailability();
      component.selectSuggestion('taken1');
      expect(httpClient.get).toHaveBeenCalledTimes(2);

      // Newer check resolves first: available.
      second.next({ available: true });
      second.complete();
      await Promise.resolve();
      expect(component.usernameAvailability()).toBe('available');

      // Stale check resolves afterwards: must be dropped.
      first.next({ available: false, suggestions: ['taken1', 'taken2'] });
      first.complete();
      await firstCheck;

      expect(component.usernameAvailability()).toBe('available');
      expect(component.usernameSuggestions()).toEqual([]);
      expect(component['usernameTaken']()).toBe(false);
    });

    it('ignores a stale check that fails after a newer check succeeded', async () => {
      component.serverUrl = 'https://test-server.example.com';
      const httpClient = TestBed.inject(HttpClient);
      const first = new Subject<{
        available: boolean;
        suggestions?: string[];
      }>();
      vi.spyOn(httpClient, 'get')
        .mockReturnValueOnce(first.asObservable())
        .mockReturnValueOnce(of({ available: true }));

      component.form.username().value.set('taken');
      const firstCheck = component.checkUsernameAvailability();
      component.selectSuggestion('taken1');
      await Promise.resolve();
      expect(component.usernameAvailability()).toBe('available');

      // The stale request errors out afterwards: no reset, no snackbar.
      first.error(new Error('Network error'));
      await firstCheck;

      expect(component.usernameAvailability()).toBe('available');
      expect(component.usernameSuggestions()).toEqual([]);
      expect(snackBar.open).not.toHaveBeenCalled();
    });
  });

  describe('username availability and the session token', () => {
    let httpTesting: HttpTestingController;

    beforeEach(async () => {
      localStorage.clear();
      TestBed.resetTestingModule();
      await TestBed.configureTestingModule({
        imports: [translocoTestProvider(), RegistrationFormComponent],
        providers: [
          provideZonelessChangeDetection(),
          provideRouter([]),
          provideHttpClient(withXhr(), withInterceptorsFromDi()),
          provideHttpClientTesting(),
          {
            provide: HTTP_INTERCEPTORS,
            useClass: AuthInterceptor,
            multi: true,
          },
          { provide: AuthenticationService, useValue: authService },
          { provide: UserService, useValue: userService },
          { provide: MatSnackBar, useValue: snackBar },
          { provide: SetupService, useValue: setupService },
          { provide: SystemConfigService, useValue: systemConfigService },
        ],
      }).compileComponents();
      httpTesting = TestBed.inject(HttpTestingController);

      // Signed in to the home server
      const storageContext = TestBed.inject(StorageContextService);
      const home = storageContext.addServerConfig('https://home.example.com');
      storageContext.switchToConfig(home.id);
      TestBed.inject(AuthTokenService).setToken('home-session');

      fixture = TestBed.createComponent(RegistrationFormComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
    });

    afterEach(() => {
      httpTesting.verify();
      localStorage.clear();
    });

    it('checks a server being added without the active session', async () => {
      component.serverUrl = 'https://other-server.example';
      component.form.username().value.set('alice');

      const check = component.checkUsernameAvailability();
      const request = httpTesting.expectOne(
        'https://other-server.example/api/v1/users/check-username?username=alice'
      );
      expect(request.request.headers.has('Authorization')).toBe(false);
      request.flush({ available: true });
      await check;

      expect(component.usernameAvailability()).toBe('available');
    });

    it('checks the active server without the session too', async () => {
      setupService.getServerUrl.mockReturnValue('https://home.example.com');
      component.serverUrl = undefined;
      component.form.username().value.set('alice');

      const check = component.checkUsernameAvailability();
      const request = httpTesting.expectOne(
        'https://home.example.com/api/v1/users/check-username?username=alice'
      );
      expect(request.request.headers.has('Authorization')).toBe(false);
      request.flush({ available: false, suggestions: ['alice1'] });
      await check;

      expect(component.usernameAvailability()).toBe('unavailable');
    });
  });

  describe('helper methods', () => {
    it('should get form values', () => {
      component.form.username().value.set('testuser');
      component.form.password().value.set('Password123!');

      const values = component.getFormValues();

      expect(values).toEqual({
        username: 'testuser',
        password: 'Password123!',
      });
    });

    it('should reset form', () => {
      component.form.username().value.set('testuser');
      component.form.password().value.set('Password123!');
      component.usernameAvailability.set('available');
      component.usernameSuggestions.set(['test1', 'test2']);

      component.reset();

      expect(component.model().username).toBe('');
      expect(component.usernameAvailability()).toBe('unknown');
      expect(component.usernameSuggestions()).toEqual([]);
    });

    it('should set loading state', () => {
      expect(component.isRegistering()).toBe(false);
      component.setLoading(true);
      expect(component.isRegistering()).toBe(true);
      component.setLoading(false);
      expect(component.isRegistering()).toBe(false);
    });

    it('should set error message', () => {
      component.setError('Custom error message');
      expect(component.serverValidationErrors()).toEqual({
        general: ['Custom error message'],
      });
    });

    it('should return isValid correctly', () => {
      expect(component.isValid).toBe(false);

      component.model.set({
        username: 'testuser',
        displayName: '',
        email: '',
        password: VALID_PASSWORD,
        confirmPassword: VALID_PASSWORD,
        acceptPolicy: false,
      });

      expect(component.isValid).toBe(true);
    });

    it('should return isSubmitting correctly', () => {
      expect(component.isSubmitting).toBe(false);
      component.setLoading(true);
      expect(component.isSubmitting).toBe(true);
    });
  });

  describe('password focus events', () => {
    it('should handle password focus and blur', () => {
      component.onPasswordFocus();
      expect(component.isPasswordFocused).toBe(true);

      component.onPasswordBlur();
      expect(component.isPasswordFocused).toBe(false);
    });
  });

  describe('error handling', () => {
    it('should handle HttpErrorResponse with validation errors', async () => {
      const httpError = new HttpErrorResponse({
        status: 400,
        error: {
          errors: {
            username: ['Username already taken'],
            password: ['Password is too weak'],
          },
        },
      });

      authService.registerUser.mockReturnValue(throwError(() => httpError));

      component.model.set({
        username: 'testuser',
        displayName: '',
        email: '',
        password: VALID_PASSWORD,
        confirmPassword: VALID_PASSWORD,
        acceptPolicy: false,
      });
      fixture.detectChanges();

      await component.submit();

      expect(component.serverValidationErrors()).toEqual({
        username: ['Username already taken'],
        password: ['Password is too weak'],
      });
      expect(component['usernameServerInvalid']()).toBe(true);
      expect(component['passwordServerInvalid']()).toBe(true);

      // They stay after the form's effects have run, until the field is edited
      fixture.detectChanges();
      await fixture.whenStable();
      expect(component.form.username().invalid()).toBe(true);
      expect(component.form.password().invalid()).toBe(true);

      component.form.username().value.set('testuser2');
      fixture.detectChanges();
      expect(component.form.username().invalid()).toBe(false);
      expect(component.form.password().invalid()).toBe(true);
    });

    it('keeps a general server error on screen until something is edited', () => {
      const banner = () =>
        fixture.nativeElement.querySelector(
          '[data-testid="registration-error-banner"]'
        );
      component.setError('Registration is closed');
      fixture.detectChanges();
      fixture.detectChanges();
      expect(banner()?.textContent).toContain('Registration is closed');

      component.form.username().value.set('someone');
      fixture.detectChanges();
      fixture.detectChanges();
      expect(banner()).toBeNull();
    });

    it('flags the username when the server says an account has it', async () => {
      const httpError = new HttpErrorResponse({
        status: 400,
        error: { error: 'Username already taken', code: 'USERNAME_TAKEN' },
      });
      authService.registerUser.mockReturnValue(throwError(() => httpError));
      const emitted: Error[] = [];
      component.registrationError.subscribe(error => emitted.push(error));

      component.model.set({
        username: 'Alice',
        displayName: '',
        email: '',
        password: VALID_PASSWORD,
        confirmPassword: VALID_PASSWORD,
        acceptPolicy: false,
      });
      fixture.detectChanges();

      await component.submit();

      expect(component.usernameAvailability()).toBe('unavailable');
      expect(component.form.username().invalid()).toBe(true);
      expect(component.getUsernameErrorMessage()).toBe(
        'Username already taken. Please choose another.'
      );
      expect(emitted.map(error => error.message)).toEqual([
        'Username already taken. Please choose another.',
      ]);
      expect(component.serverValidationErrors()['general']).toBeUndefined();
    });

    it('should handle HttpErrorResponse without validation errors', async () => {
      const httpError = new HttpErrorResponse({
        status: 500,
        statusText: 'Internal Server Error',
      });

      authService.registerUser.mockReturnValue(throwError(() => httpError));

      component.model.set({
        username: 'testuser',
        displayName: '',
        email: '',
        password: VALID_PASSWORD,
        confirmPassword: VALID_PASSWORD,
        acceptPolicy: false,
      });
      fixture.detectChanges();

      await component.submit();

      expect(component.isRegistering()).toBe(false);
    });

    it('should handle non-HttpErrorResponse errors', async () => {
      authService.registerUser.mockReturnValue(
        throwError(() => new Error('Network error'))
      );

      component.model.set({
        username: 'testuser',
        displayName: '',
        email: '',
        password: VALID_PASSWORD,
        confirmPassword: VALID_PASSWORD,
        acceptPolicy: false,
      });
      fixture.detectChanges();

      await component.submit();

      expect(component.isRegistering()).toBe(false);
    });

    it('should handle unknown error type', async () => {
      authService.registerUser.mockReturnValue(
        throwError(() => 'string error')
      );

      component.model.set({
        username: 'testuser',
        displayName: '',
        email: '',
        password: VALID_PASSWORD,
        confirmPassword: VALID_PASSWORD,
        acceptPolicy: false,
      });
      fixture.detectChanges();

      await component.submit();

      expect(component.isRegistering()).toBe(false);
    });
  });

  describe('serverFeatures input (registering on another server)', () => {
    const otherServer = (passwordLoginEnabled: boolean) =>
      ({
        passwordLoginEnabled,
        requireEmail: true,
        passwordPolicy: { ...DEFAULT_POLICY, minLength: 20 },
      }) as unknown as SystemFeatures;

    it("follows the other server's password setting over the active one", () => {
      // The active profile allows passwords; the target server does not
      component.serverFeatures = otherServer(false);

      expect(component.isPasswordLoginEnabled()).toBe(false);
      component.form.username().value.set('newuser');
      component.form.email().value.set('new@example.com');
      expect(component.form().valid()).toBe(true);
    });

    it("applies the other server's email and password rules", () => {
      component.serverFeatures = otherServer(true);

      expect(component.isRequireEmail()).toBe(true);
      component.form.password().value.set('Short1!');
      expect(
        component.form
          .password()
          .errors()
          .some(e => e.kind === 'minLength')
      ).toBe(true);
    });

    it('falls back to the active server when cleared', () => {
      component.serverFeatures = otherServer(false);
      component.serverFeatures = null;

      expect(component.isPasswordLoginEnabled()).toBe(true);
      expect(component.isRequireEmail()).toBe(false);
    });
  });

  describe('passwordless mode', () => {
    beforeEach(async () => {
      systemConfigService.isPasswordLoginEnabled.mockReturnValue(false);
      // Re-create component so the passwordless flag is read at construction.
      TestBed.resetTestingModule();
      await TestBed.configureTestingModule({
        imports: [translocoTestProvider(), RegistrationFormComponent],
        providers: [
          provideZonelessChangeDetection(),
          provideHttpClient(withXhr()),
          provideHttpClientTesting(),
          { provide: AuthenticationService, useValue: authService },
          { provide: UserService, useValue: userService },
          { provide: MatSnackBar, useValue: snackBar },
          { provide: SetupService, useValue: setupService },
          { provide: SystemConfigService, useValue: systemConfigService },
        ],
      }).compileComponents();
      fixture = TestBed.createComponent(RegistrationFormComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
    });

    it('exposes isPasswordLoginEnabled signal returning false', () => {
      expect(component.isPasswordLoginEnabled()).toBe(false);
    });

    it('clears password validators so the form can submit empty', () => {
      component.form.username().value.set('newuser');
      // No password / confirmPassword set
      expect(component.form.password().valid()).toBe(true);
      expect(component.form.confirmPassword().valid()).toBe(true);
      expect(component.form().valid()).toBe(true);
    });

    it('omits password from credentials on submit', async () => {
      const submitRequestSpy = vi.fn();
      component.submitRequest.subscribe(submitRequestSpy);
      component.externalSubmit = true;

      component.form.username().value.set('newuser');
      // Even if leftover text is in the password field, do not include it
      // when the flag is off — password login is disabled server-side.
      component.form.password().value.set('');

      await component.submit();

      expect(submitRequestSpy).toHaveBeenCalledWith({ username: 'newuser' });
      expect(authService.registerUser).not.toHaveBeenCalled();
    });

    it('omits password even if a stale value is in the password control', async () => {
      const submitRequestSpy = vi.fn();
      component.submitRequest.subscribe(submitRequestSpy);
      component.externalSubmit = true;

      component.form.username().value.set('newuser');
      // A stale password value: the gate checks the *flag* first, so this
      // should still be omitted even though formValues.password is truthy.
      component.form.password().value.set('LeftoverPass1!');

      await component.submit();

      const arg = submitRequestSpy.mock.calls[0][0];
      expect(arg).toEqual({ username: 'newuser' });
      expect(arg.password).toBeUndefined();
    });

    it('still includes name and email when provided in passwordless mode', async () => {
      const submitRequestSpy = vi.fn();
      component.submitRequest.subscribe(submitRequestSpy);
      component.externalSubmit = true;

      component.form.username().value.set('newuser');
      component.form.displayName().value.set('New User');
      component.form.email().value.set('new@example.com');

      await component.submit();

      expect(submitRequestSpy).toHaveBeenCalledWith({
        username: 'newuser',
        name: 'New User',
        email: 'new@example.com',
      });
    });
  });

  describe('policy acceptance', () => {
    const mockUser: User = { id: '1', username: 'newuser', enabled: true };

    function fillValidForm(): void {
      component.model.set({
        username: 'newuser',
        displayName: '',
        email: '',
        password: VALID_PASSWORD,
        confirmPassword: VALID_PASSWORD,
        acceptPolicy: false,
      });
    }

    function requireAcceptance(): void {
      systemConfigService.requirePolicyAcceptance.mockReturnValue(true);
      systemConfigService.policyVersion.mockReturnValue('v1');
      systemConfigService.hasPrivacyPolicy.mockReturnValue(true);
      systemConfigService.hasTerms.mockReturnValue(true);
      // Recreate so the computed/validators pick up the new mock values.
      fixture = TestBed.createComponent(RegistrationFormComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
      (authService.registerUser as ReturnType<typeof vi.fn>).mockReturnValue(
        of({ message: 'ok', user: mockUser, token: 't' })
      );
    }

    it('does not render the checkbox when acceptance is not required', () => {
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('[data-testid="policy-acceptance"]')).toBeNull();
    });

    it('renders the checkbox with links to both documents when required', () => {
      requireAcceptance();
      const el = fixture.nativeElement as HTMLElement;
      const block = el.querySelector('[data-testid="policy-acceptance"]');
      expect(block).toBeTruthy();
      const hrefs = Array.from(block!.querySelectorAll('a')).map(a =>
        a.getAttribute('href')
      );
      expect(hrefs).toEqual(['/privacy', '/terms']);
    });

    it('blocks submission until the box is ticked', async () => {
      requireAcceptance();
      fillValidForm();

      await component.submit();
      expect(authService.registerUser).not.toHaveBeenCalled();
      fixture.detectChanges();
      expect(
        (fixture.nativeElement as HTMLElement).querySelector(
          '[data-testid="policy-accept-error"]'
        )
      ).toBeTruthy();
    });

    it('sends the accepted policy version once ticked', async () => {
      requireAcceptance();
      fillValidForm();
      component.setPolicyAccepted(true);

      await component.submit();

      expect(authService.registerUser).toHaveBeenCalledWith({
        username: 'newuser',
        password: VALID_PASSWORD,
        acceptedPolicyVersion: 'v1',
      });
    });

    it('is not required in externalSubmit mode (different server)', async () => {
      requireAcceptance();
      component.externalSubmit = true;
      const spy = vi.fn();
      component.submitRequest.subscribe(spy);
      fillValidForm();

      await component.submit();

      expect(spy).toHaveBeenCalledWith({
        username: 'newuser',
        password: VALID_PASSWORD,
      });
    });
  });
});
