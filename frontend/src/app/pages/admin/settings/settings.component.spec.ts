import { provideHttpClient, withXhr } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import {
  CUSTOM_ELEMENTS_SCHEMA,
  provideZonelessChangeDetection,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { type MatSelect } from '@angular/material/select';
import { By } from '@angular/platform-browser';
import { BASE_PATH } from '@inkweld/variables';
import { SystemConfigService } from '@services/core/system-config.service';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import { AdminSettingsComponent } from './settings.component';

// Helper to wait for next microtask
const flushMicrotasks = () => new Promise(resolve => setTimeout(resolve, 0));

/** Flush all initial config GET requests that loadConfig() triggers */
function flushAllConfigRequests(
  httpMock: HttpTestingController,
  overrides: Partial<Record<string, string>> = {}
): void {
  const defaults: Record<string, string> = {
    USER_APPROVAL_REQUIRED: 'true',
    AI_KILL_SWITCH: 'true',
    REQUIRE_EMAIL: 'false',
    PASSWORD_MIN_LENGTH: '8',
    PASSWORD_REQUIRE_UPPERCASE: 'true',
    PASSWORD_REQUIRE_LOWERCASE: 'true',
    PASSWORD_REQUIRE_NUMBER: 'true',
    PASSWORD_REQUIRE_SYMBOL: 'true',
    SITE_URL: '',
    PASSKEYS_ENABLED: 'true',
    PASSWORD_LOGIN_ENABLED: 'true',
    EMAIL_RECOVERY_ENABLED: 'false',
    MCP_ENABLED: 'true',
    PRIVACY_POLICY_URL: '',
    TERMS_OF_SERVICE_URL: '',
    CUSTOM_HEAD_HTML: '',
    CUSTOM_BODY_HTML: '',
    PRIVACY_POLICY_CONTENT: '',
    TERMS_OF_SERVICE_CONTENT: '',
    REQUIRE_POLICY_ACCEPTANCE: 'false',
    SYNC_QUOTA_ENABLED: 'false',
    SYNC_QUOTA_DEFAULT_BYTES: '104857600',
    CONTENT_SECURITY_POLICY_MODE: 'enforce',
    CONTENT_SECURITY_POLICY_TRUSTED_SOURCES: '',
    ALLOW_INKWELD_APP_CLIENT: 'false',
  };
  const values = { ...defaults, ...overrides };

  for (const [key, value] of Object.entries(values)) {
    httpMock.expectOne(`/api/v1/admin/config/${key}`).flush({
      key,
      value,
      source: 'database',
    });
  }
}

describe('AdminSettingsComponent', () => {
  let component: AdminSettingsComponent;
  let fixture: ComponentFixture<AdminSettingsComponent>;
  let httpMock: HttpTestingController;
  let mockDialog: { open: ReturnType<typeof vi.fn> };
  let mockSystemConfigService: {
    isAiKillSwitchLockedByEnv: ReturnType<typeof vi.fn>;
    refreshSystemFeatures: ReturnType<typeof vi.fn>;
    isEmailEnabled: ReturnType<typeof vi.fn>;
    isAiKillSwitchEnabled: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    mockDialog = {
      open: vi.fn().mockReturnValue({
        afterClosed: () => of(true),
      }),
    };

    mockSystemConfigService = {
      isAiKillSwitchLockedByEnv: vi.fn().mockReturnValue(false),
      refreshSystemFeatures: vi.fn(),
      isEmailEnabled: vi.fn().mockReturnValue(true),
      isAiKillSwitchEnabled: vi.fn().mockReturnValue(false),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), AdminSettingsComponent],
      providers: [
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        provideZonelessChangeDetection(),
        { provide: BASE_PATH, useValue: '' },
        { provide: SystemConfigService, useValue: mockSystemConfigService },
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    })
      .overrideProvider(MatDialog, { useValue: mockDialog })
      .compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AdminSettingsComponent);
    component = fixture.componentInstance;
  });

  it('should call setConfig when toggle is changed', async () => {
    fixture.detectChanges();
    flushAllConfigRequests(httpMock);

    // Trigger toggle
    const togglePromise = component.toggleUserApproval(false);

    // Respond to PUT request
    const putReq = httpMock.expectOne(
      '/api/v1/admin/config/USER_APPROVAL_REQUIRED'
    );
    expect(putReq.request.method).toBe('PUT');
    expect(putReq.request.body).toEqual({ value: 'false' });
    putReq.flush(null);

    await togglePromise;
    httpMock.verify();
  });

  it('should update signal value after successful save', async () => {
    fixture.detectChanges();
    flushAllConfigRequests(httpMock, { USER_APPROVAL_REQUIRED: 'false' });

    // Wait for initial config load to complete
    await flushMicrotasks();

    // Trigger toggle to true
    const togglePromise = component.toggleUserApproval(true);

    // Respond to PUT request
    const putReq = httpMock.expectOne(
      '/api/v1/admin/config/USER_APPROVAL_REQUIRED'
    );
    putReq.flush(null);

    await togglePromise;

    expect(component.userApprovalRequired()).toBe(true);
    httpMock.verify();
  });

  describe('AI Kill Switch', () => {
    it('should load AI kill switch value on init', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { AI_KILL_SWITCH: 'false' });

      // Wait for async operations to complete
      await flushMicrotasks();
      fixture.detectChanges();

      expect(component.aiKillSwitchEnabled()).toBe(false);
    });

    it('should show confirmation dialog when disabling kill switch', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);

      await flushMicrotasks();

      // Trigger toggle to false (disabling kill switch = enabling AI)
      const togglePromise = component.toggleAiKillSwitch(false);

      // Wait for dialog to close and async operations
      await flushMicrotasks();

      const putReq = httpMock.expectOne('/api/v1/admin/config/AI_KILL_SWITCH');
      expect(putReq.request.body).toEqual({ value: 'false' });
      putReq.flush(null);

      await togglePromise;

      expect(mockDialog.open).toHaveBeenCalled();
      expect(mockSystemConfigService.refreshSystemFeatures).toHaveBeenCalled();
    });

    it('should not show dialog when enabling kill switch', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { AI_KILL_SWITCH: 'false' });

      await flushMicrotasks();

      // Trigger toggle to true (enabling kill switch = disabling AI)
      const togglePromise = component.toggleAiKillSwitch(true);

      const putReq = httpMock.expectOne('/api/v1/admin/config/AI_KILL_SWITCH');
      expect(putReq.request.body).toEqual({ value: 'true' });
      putReq.flush(null);

      await togglePromise;

      expect(mockDialog.open).not.toHaveBeenCalled();
      expect(component.aiKillSwitchEnabled()).toBe(true);
    });

    it('should check lock status from system config', async () => {
      mockSystemConfigService.isAiKillSwitchLockedByEnv.mockReturnValue(true);

      fixture.detectChanges();
      flushAllConfigRequests(httpMock);

      await flushMicrotasks();
      fixture.detectChanges();

      expect(component.aiKillSwitchLockedByEnv()).toBe(true);
    });
  });

  describe('Password Policy', () => {
    it('should load password policy values on init', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, {
        PASSWORD_MIN_LENGTH: '12',
        PASSWORD_REQUIRE_UPPERCASE: 'false',
      });

      await flushMicrotasks();

      expect(component.passwordMinLength()).toBe(12);
      expect(component.passwordRequireUppercase()).toBe(false);
      expect(component.passwordRequireLowercase()).toBe(true);
      expect(component.passwordRequireNumber()).toBe(true);
      expect(component.passwordRequireSymbol()).toBe(true);
    });

    it('should fall back to 8 when stored PASSWORD_MIN_LENGTH is non-numeric', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { PASSWORD_MIN_LENGTH: 'abc' });

      await flushMicrotasks();

      // parseInt('abc') is NaN → NaN || 8 → Math.max(1, 8) → 8
      expect(component.passwordMinLength()).toBe(8);
    });

    it('should fall back to 8 when stored PASSWORD_MIN_LENGTH is 0', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { PASSWORD_MIN_LENGTH: '0' });

      await flushMicrotasks();

      // parseInt('0') is 0 → 0 || 8 → Math.max(1, 8) → 8
      expect(component.passwordMinLength()).toBe(8);
    });

    it('should save password min length', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();

      const savePromise = component.savePasswordMinLength('10');

      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/PASSWORD_MIN_LENGTH'
      );
      expect(putReq.request.body).toEqual({ value: '10' });
      putReq.flush(null);

      await savePromise;

      expect(component.passwordMinLength()).toBe(10);
      expect(mockSystemConfigService.refreshSystemFeatures).toHaveBeenCalled();
    });

    it('should toggle password policy requirement', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();

      const togglePromise = component.togglePasswordPolicy(
        'PASSWORD_REQUIRE_SYMBOL',
        false
      );

      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/PASSWORD_REQUIRE_SYMBOL'
      );
      expect(putReq.request.body).toEqual({ value: 'false' });
      putReq.flush(null);

      await togglePromise;

      expect(component.passwordRequireSymbol()).toBe(false);
      expect(mockSystemConfigService.refreshSystemFeatures).toHaveBeenCalled();
    });
  });

  describe('Site URL', () => {
    it('should load site URL on init', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { SITE_URL: 'https://example.com' });

      await flushMicrotasks();

      expect(component.siteUrl()).toBe('https://example.com');
    });

    it('should save site URL', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();

      const savePromise = component.saveSiteUrl('https://mysite.com');

      const putReq = httpMock.expectOne('/api/v1/admin/config/SITE_URL');
      expect(putReq.request.body).toEqual({ value: 'https://mysite.com' });
      putReq.flush(null);

      await savePromise;

      expect(component.siteUrl()).toBe('https://mysite.com');
    });
  });

  describe('savePasswordMinLength', () => {
    it.each<{
      description: string;
      input: string;
      savedValue: string;
      expectedMinLength: number;
    }>([
      {
        description: 'should clamp empty string to 8 (default)',
        input: '',
        savedValue: '8',
        expectedMinLength: 8,
      },
      {
        description: 'should clamp non-numeric input to 8 (default)',
        input: 'abc',
        savedValue: '8',
        expectedMinLength: 8,
      },
      {
        description: 'should clamp negative input to 1',
        input: '-5',
        savedValue: '1',
        expectedMinLength: 1,
      },
      {
        description: 'should clamp zero to default of 8 (falsy)',
        input: '0',
        savedValue: '8',
        expectedMinLength: 8,
      },
      {
        description: 'should accept a valid positive number',
        input: '12',
        savedValue: '12',
        expectedMinLength: 12,
      },
    ])('$description', async ({ input, savedValue, expectedMinLength }) => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();

      const savePromise = component.savePasswordMinLength(input);

      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/PASSWORD_MIN_LENGTH'
      );
      // parseInt('0') returns 0, which is falsy, so || 8 gives 8
      expect(putReq.request.body).toEqual({ value: savedValue });
      putReq.flush(null);

      await savePromise;

      expect(component.passwordMinLength()).toBe(expectedMinLength);
    });
  });

  describe('Passkeys', () => {
    it('should load passkeysEnabled value on init', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { PASSKEYS_ENABLED: 'false' });
      await flushMicrotasks();
      expect(component.passkeysEnabled()).toBe(false);
    });

    it('should enable passkeys via togglePasskeys(true)', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { PASSKEYS_ENABLED: 'false' });
      await flushMicrotasks();

      const togglePromise = component.togglePasskeys(true);
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/PASSKEYS_ENABLED'
      );
      expect(putReq.request.method).toBe('PUT');
      expect(putReq.request.body).toEqual({ value: 'true' });
      putReq.flush(null);

      await togglePromise;
      expect(component.passkeysEnabled()).toBe(true);
      expect(component.isSaving()).toBe(false);
      expect(mockSystemConfigService.refreshSystemFeatures).toHaveBeenCalled();
    });

    it('should disable passkeys via togglePasskeys(false)', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();

      const togglePromise = component.togglePasskeys(false);
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/PASSKEYS_ENABLED'
      );
      expect(putReq.request.body).toEqual({ value: 'false' });
      putReq.flush(null);

      await togglePromise;
      expect(component.passkeysEnabled()).toBe(false);
    });

    it('should revert state and not call refresh when save fails', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();

      mockSystemConfigService.refreshSystemFeatures.mockClear();

      const togglePromise = component.togglePasskeys(false);
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/PASSKEYS_ENABLED'
      );
      putReq.error(new ProgressEvent('error'), { status: 500 });

      await togglePromise;
      // State reverted to opposite of attempted value
      expect(component.passkeysEnabled()).toBe(true);
      expect(component.isSaving()).toBe(false);
      expect(
        mockSystemConfigService.refreshSystemFeatures
      ).not.toHaveBeenCalled();
      expect(consoleErrorSpy).toHaveBeenCalled();
      consoleErrorSpy.mockRestore();
    });
  });

  describe('Email Recovery toggle', () => {
    it('does not show SMTP warning when email is configured', async () => {
      mockSystemConfigService.isEmailEnabled.mockReturnValue(true);
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();
      fixture.detectChanges();

      const warning = fixture.nativeElement.querySelector(
        '[data-testid="email-recovery-no-smtp-warning"]'
      );
      expect(warning).toBeFalsy();
    });

    it('shows SMTP warning and reports email not enabled when SMTP is not configured', async () => {
      mockSystemConfigService.isEmailEnabled.mockReturnValue(false);
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();
      fixture.detectChanges();

      // The service signal should report email not enabled
      expect(component.isEmailEnabled()).toBe(false);

      const warning = fixture.nativeElement.querySelector(
        '[data-testid="email-recovery-no-smtp-warning"]'
      );
      expect(warning).toBeTruthy();
    });

    it('enables email recovery without confirming when password login is on', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, {
        PASSWORD_LOGIN_ENABLED: 'true',
        EMAIL_RECOVERY_ENABLED: 'false',
      });
      await flushMicrotasks();
      mockDialog.open.mockClear();

      const togglePromise = component.toggleEmailRecovery(true);
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/EMAIL_RECOVERY_ENABLED'
      );
      expect(putReq.request.method).toBe('PUT');
      expect(putReq.request.body).toEqual({ value: 'true' });
      putReq.flush(null);

      await togglePromise;
      expect(mockDialog.open).not.toHaveBeenCalled();
      expect(component.emailRecoveryEnabled()).toBe(true);
      expect(mockSystemConfigService.refreshSystemFeatures).toHaveBeenCalled();
    });

    it('disables email recovery without confirming when password login is on', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, {
        PASSWORD_LOGIN_ENABLED: 'true',
        EMAIL_RECOVERY_ENABLED: 'true',
      });
      await flushMicrotasks();
      mockDialog.open.mockClear();

      const togglePromise = component.toggleEmailRecovery(false);
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/EMAIL_RECOVERY_ENABLED'
      );
      expect(putReq.request.body).toEqual({ value: 'false' });
      putReq.flush(null);

      await togglePromise;
      expect(mockDialog.open).not.toHaveBeenCalled();
      expect(component.emailRecoveryEnabled()).toBe(false);
    });

    it('requires confirmation when disabling in passwordless mode and proceeds when confirmed', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, {
        PASSWORD_LOGIN_ENABLED: 'false',
        EMAIL_RECOVERY_ENABLED: 'true',
      });
      await flushMicrotasks();
      mockDialog.open.mockClear();
      mockDialog.open.mockReturnValueOnce({ afterClosed: () => of(true) });

      const togglePromise = component.toggleEmailRecovery(false);
      // Wait a microtask so dialog logic resolves before we expect the PUT
      await flushMicrotasks();
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/EMAIL_RECOVERY_ENABLED'
      );
      putReq.flush(null);

      await togglePromise;
      expect(mockDialog.open).toHaveBeenCalledOnce();
      expect(component.emailRecoveryEnabled()).toBe(false);
    });

    it('aborts disable in passwordless mode when confirmation is cancelled', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, {
        PASSWORD_LOGIN_ENABLED: 'false',
        EMAIL_RECOVERY_ENABLED: 'true',
      });
      await flushMicrotasks();
      mockDialog.open.mockClear();
      mockDialog.open.mockReturnValueOnce({ afterClosed: () => of(false) });

      await component.toggleEmailRecovery(false);

      expect(mockDialog.open).toHaveBeenCalledOnce();
      // No PUT — verify by asking the controller for outstanding requests
      httpMock.expectNone('/api/v1/admin/config/EMAIL_RECOVERY_ENABLED');
      expect(component.emailRecoveryEnabled()).toBe(true);
    });

    it('reverts state when the save fails', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, {
        PASSWORD_LOGIN_ENABLED: 'true',
        EMAIL_RECOVERY_ENABLED: 'false',
      });
      await flushMicrotasks();

      const togglePromise = component.toggleEmailRecovery(true);
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/EMAIL_RECOVERY_ENABLED'
      );
      putReq.error(new ProgressEvent('error'), { status: 500 });

      await togglePromise;
      expect(component.emailRecoveryEnabled()).toBe(false);
      expect(component.isSaving()).toBe(false);
      expect(consoleErrorSpy).toHaveBeenCalled();
      consoleErrorSpy.mockRestore();
    });
  });

  describe('Password Login toggle', () => {
    it('refuses to disable when passkeys are also disabled', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, {
        PASSKEYS_ENABLED: 'false',
        PASSWORD_LOGIN_ENABLED: 'true',
      });
      await flushMicrotasks();
      mockDialog.open.mockClear();

      await component.togglePasswordLogin(false);

      // Symmetric guard: never lets both auth methods be off — no PUT, no
      // dialog, state untouched.
      expect(mockDialog.open).not.toHaveBeenCalled();
      httpMock.expectNone('/api/v1/admin/config/PASSWORD_LOGIN_ENABLED');
      expect(component.passwordLoginEnabled()).toBe(true);
    });

    it('enables password login without confirming', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { PASSWORD_LOGIN_ENABLED: 'false' });
      await flushMicrotasks();
      mockDialog.open.mockClear();

      const togglePromise = component.togglePasswordLogin(true);
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/PASSWORD_LOGIN_ENABLED'
      );
      expect(putReq.request.body).toEqual({ value: 'true' });
      putReq.flush(null);

      await togglePromise;
      expect(mockDialog.open).not.toHaveBeenCalled();
      expect(component.passwordLoginEnabled()).toBe(true);
      expect(mockSystemConfigService.refreshSystemFeatures).toHaveBeenCalled();
    });

    it('requires confirmation when disabling and proceeds when confirmed', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, {
        PASSKEYS_ENABLED: 'true',
        PASSWORD_LOGIN_ENABLED: 'true',
      });
      await flushMicrotasks();
      mockDialog.open.mockClear();
      mockDialog.open.mockReturnValueOnce({ afterClosed: () => of(true) });

      const togglePromise = component.togglePasswordLogin(false);
      await flushMicrotasks();
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/PASSWORD_LOGIN_ENABLED'
      );
      putReq.flush(null);

      await togglePromise;
      expect(mockDialog.open).toHaveBeenCalledOnce();
      expect(component.passwordLoginEnabled()).toBe(false);
    });

    it('aborts disable when confirmation is cancelled', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, {
        PASSKEYS_ENABLED: 'true',
        PASSWORD_LOGIN_ENABLED: 'true',
      });
      await flushMicrotasks();
      mockDialog.open.mockClear();
      mockDialog.open.mockReturnValueOnce({ afterClosed: () => of(false) });

      await component.togglePasswordLogin(false);

      expect(mockDialog.open).toHaveBeenCalledOnce();
      httpMock.expectNone('/api/v1/admin/config/PASSWORD_LOGIN_ENABLED');
      expect(component.passwordLoginEnabled()).toBe(true);
    });

    it('reverts state when the save fails', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { PASSWORD_LOGIN_ENABLED: 'false' });
      await flushMicrotasks();

      const togglePromise = component.togglePasswordLogin(true);
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/PASSWORD_LOGIN_ENABLED'
      );
      putReq.error(new ProgressEvent('error'), { status: 500 });

      await togglePromise;
      expect(component.passwordLoginEnabled()).toBe(false);
      expect(component.isSaving()).toBe(false);
      expect(consoleErrorSpy).toHaveBeenCalled();
      consoleErrorSpy.mockRestore();
    });
  });

  describe('toggleMcp', () => {
    it('disables MCP access and refreshes system features', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { MCP_ENABLED: 'true' });
      await flushMicrotasks();

      const togglePromise = component.toggleMcp(false);
      const putReq = httpMock.expectOne('/api/v1/admin/config/MCP_ENABLED');
      expect(putReq.request.body).toEqual({ value: 'false' });
      putReq.flush(null);

      await togglePromise;
      expect(component.mcpEnabled()).toBe(false);
      expect(mockSystemConfigService.refreshSystemFeatures).toHaveBeenCalled();
    });

    it('enables MCP access and refreshes system features', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { MCP_ENABLED: 'false' });
      await flushMicrotasks();

      const togglePromise = component.toggleMcp(true);
      const putReq = httpMock.expectOne('/api/v1/admin/config/MCP_ENABLED');
      expect(putReq.request.body).toEqual({ value: 'true' });
      putReq.flush(null);

      await togglePromise;
      expect(component.mcpEnabled()).toBe(true);
      expect(mockSystemConfigService.refreshSystemFeatures).toHaveBeenCalled();
    });

    it('reverts state when the save fails', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { MCP_ENABLED: 'true' });
      await flushMicrotasks();

      const togglePromise = component.toggleMcp(false);
      const putReq = httpMock.expectOne('/api/v1/admin/config/MCP_ENABLED');
      putReq.error(new ProgressEvent('error'), { status: 500 });

      await togglePromise;
      expect(component.mcpEnabled()).toBe(true);
      expect(component.isSaving()).toBe(false);
      expect(consoleErrorSpy).toHaveBeenCalled();
      consoleErrorSpy.mockRestore();
    });
  });

  describe('toggleInkweldAppClient', () => {
    it('asks for confirmation before enabling, then saves', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();
      mockDialog.open.mockClear();
      mockDialog.open.mockReturnValueOnce({ afterClosed: () => of(true) });

      const togglePromise = component.toggleInkweldAppClient(true);
      await flushMicrotasks();
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/ALLOW_INKWELD_APP_CLIENT'
      );
      expect(putReq.request.body).toEqual({ value: 'true' });
      putReq.flush(null);

      await togglePromise;
      expect(mockDialog.open).toHaveBeenCalledOnce();
      const data = mockDialog.open.mock.calls[0][1].data as {
        details: string[];
      };
      expect(data.details).toHaveLength(3);
      expect(component.inkweldAppClientEnabled()).toBe(true);
    });

    it('leaves the setting off when cancelled', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();
      mockDialog.open.mockClear();
      mockDialog.open.mockReturnValueOnce({ afterClosed: () => of(false) });

      await component.toggleInkweldAppClient(true);

      httpMock.expectNone('/api/v1/admin/config/ALLOW_INKWELD_APP_CLIENT');
      expect(component.inkweldAppClientEnabled()).toBe(false);
    });

    it('disables without confirmation', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { ALLOW_INKWELD_APP_CLIENT: 'true' });
      await flushMicrotasks();
      expect(component.inkweldAppClientEnabled()).toBe(true);
      mockDialog.open.mockClear();

      const togglePromise = component.toggleInkweldAppClient(false);
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/ALLOW_INKWELD_APP_CLIENT'
      );
      expect(putReq.request.body).toEqual({ value: 'false' });
      putReq.flush(null);

      await togglePromise;
      expect(mockDialog.open).not.toHaveBeenCalled();
      expect(component.inkweldAppClientEnabled()).toBe(false);
    });

    it('shows the keep-up-to-date warning only while enabled', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { ALLOW_INKWELD_APP_CLIENT: 'true' });
      await flushMicrotasks();
      fixture.detectChanges();

      const el = fixture.nativeElement as HTMLElement;
      expect(
        el.querySelector('[data-testid="inkweld-app-client-update-warning"]')
      ).not.toBeNull();

      component.inkweldAppClientEnabled.set(false);
      fixture.detectChanges();
      expect(
        el.querySelector('[data-testid="inkweld-app-client-update-warning"]')
      ).toBeNull();
    });

    it('reverts state when the save fails', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { ALLOW_INKWELD_APP_CLIENT: 'true' });
      await flushMicrotasks();

      const togglePromise = component.toggleInkweldAppClient(false);
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/ALLOW_INKWELD_APP_CLIENT'
      );
      putReq.error(new ProgressEvent('error'), { status: 500 });

      await togglePromise;
      expect(component.inkweldAppClientEnabled()).toBe(true);
      expect(component.isSaving()).toBe(false);
      consoleErrorSpy.mockRestore();
    });
  });

  describe('toggleRequireEmail', () => {
    it('persists the new value and refreshes system features on success', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { REQUIRE_EMAIL: 'false' });
      await flushMicrotasks();
      mockSystemConfigService.refreshSystemFeatures.mockClear();

      const togglePromise = component.toggleRequireEmail(true);
      const putReq = httpMock.expectOne('/api/v1/admin/config/REQUIRE_EMAIL');
      expect(putReq.request.method).toBe('PUT');
      expect(putReq.request.body).toEqual({ value: 'true' });
      putReq.flush(null);

      await togglePromise;
      expect(component.requireEmailEnabled()).toBe(true);
      expect(mockSystemConfigService.refreshSystemFeatures).toHaveBeenCalled();
      expect(component.isSaving()).toBe(false);
    });

    it('reverts on save failure', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { REQUIRE_EMAIL: 'false' });
      await flushMicrotasks();

      const togglePromise = component.toggleRequireEmail(true);
      const putReq = httpMock.expectOne('/api/v1/admin/config/REQUIRE_EMAIL');
      putReq.error(new ProgressEvent('error'), { status: 500 });

      await togglePromise;
      expect(component.requireEmailEnabled()).toBe(false);
      expect(component.isSaving()).toBe(false);
      consoleErrorSpy.mockRestore();
    });
  });

  describe('toggleUserApproval error path', () => {
    it('reverts on save failure', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { USER_APPROVAL_REQUIRED: 'true' });
      await flushMicrotasks();

      const togglePromise = component.toggleUserApproval(false);
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/USER_APPROVAL_REQUIRED'
      );
      putReq.error(new ProgressEvent('error'), { status: 500 });

      await togglePromise;
      expect(component.userApprovalRequired()).toBe(true);
      expect(component.isSaving()).toBe(false);
      consoleErrorSpy.mockRestore();
    });
  });

  describe('loadConfig error path', () => {
    it('records an error and stops loading when loadConfig throws', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      mockSystemConfigService.isAiKillSwitchLockedByEnv.mockImplementation(
        () => {
          throw new Error('boom');
        }
      );

      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();
      await flushMicrotasks();

      expect(component.isLoading()).toBe(false);
      expect(component.error()).toBeInstanceOf(Error);
      expect(consoleErrorSpy).toHaveBeenCalled();
      consoleErrorSpy.mockRestore();
    });

    it('shows an error instead of defaults when the server fails', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      fixture.detectChanges();
      for (const req of httpMock.match(() => true)) {
        req.flush('Boom', { status: 500, statusText: 'Boom' });
      }
      await flushMicrotasks();
      await flushMicrotasks();
      fixture.detectChanges();

      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelector('.error-card')).not.toBeNull();
      expect(root.querySelector('.setting-card')).toBeNull();
      consoleErrorSpy.mockRestore();
    });
  });

  describe('branding & custom HTML settings', () => {
    it('loads legal link and custom HTML values on init', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, {
        PRIVACY_POLICY_URL: 'https://example.com/privacy',
        TERMS_OF_SERVICE_URL: 'https://example.com/terms',
        CUSTOM_HEAD_HTML: '<meta name="x" content="y">',
        CUSTOM_BODY_HTML:
          '<script src="https://analytics.example.com"></script>',
      });
      await flushMicrotasks();

      expect(component.privacyPolicyUrl()).toBe('https://example.com/privacy');
      expect(component.termsUrl()).toBe('https://example.com/terms');
      expect(component.customHeadHtml()).toBe('<meta name="x" content="y">');
      expect(component.customBodyHtml()).toBe(
        '<script src="https://analytics.example.com"></script>'
      );
    });

    it('saves privacy policy URL trimmed and updates the signal', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();

      const savePromise = component.savePrivacyPolicyUrl(
        '  https://example.com/privacy  '
      );
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/PRIVACY_POLICY_URL'
      );
      expect(putReq.request.method).toBe('PUT');
      expect(putReq.request.body).toEqual({
        value: 'https://example.com/privacy',
      });
      putReq.flush(null);

      await savePromise;
      expect(component.privacyPolicyUrl()).toBe('https://example.com/privacy');
      expect(component.isSaving()).toBe(false);
    });

    it('loads hosted legal text and the acceptance flag on init', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, {
        PRIVACY_POLICY_CONTENT: '# Privacy',
        TERMS_OF_SERVICE_CONTENT: '# Terms',
        REQUIRE_POLICY_ACCEPTANCE: 'true',
      });
      await flushMicrotasks();

      expect(component.privacyPolicyContent()).toBe('# Privacy');
      expect(component.termsContent()).toBe('# Terms');
      expect(component.requirePolicyAcceptance()).toBe(true);
    });

    it('saves hosted legal text and refreshes the public features', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();

      const savePromise = component.saveLegalContent(
        'TERMS_OF_SERVICE_CONTENT',
        '  # Terms\n\nBe nice.  '
      );
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/TERMS_OF_SERVICE_CONTENT'
      );
      expect(putReq.request.body).toEqual({ value: '# Terms\n\nBe nice.' });
      putReq.flush(null);
      await savePromise;

      expect(component.termsContent()).toBe('# Terms\n\nBe nice.');
      expect(mockSystemConfigService.refreshSystemFeatures).toHaveBeenCalled();
    });

    it('toggles policy acceptance and reverts on failure', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();

      let promise = component.enableRequirePolicyAcceptance();
      let putReq = httpMock.expectOne(
        '/api/v1/admin/config/REQUIRE_POLICY_ACCEPTANCE'
      );
      expect(putReq.request.body).toEqual({ value: 'true' });
      putReq.flush(null);
      await promise;
      expect(component.requirePolicyAcceptance()).toBe(true);

      promise = component.disableRequirePolicyAcceptance();
      putReq = httpMock.expectOne(
        '/api/v1/admin/config/REQUIRE_POLICY_ACCEPTANCE'
      );
      putReq.error(new ProgressEvent('error'), { status: 500 });
      await promise;
      expect(component.requirePolicyAcceptance()).toBe(true);

      promise = component.disableRequirePolicyAcceptance();
      putReq = httpMock.expectOne(
        '/api/v1/admin/config/REQUIRE_POLICY_ACCEPTANCE'
      );
      expect(putReq.request.body).toEqual({ value: 'false' });
      putReq.flush(null);
      await promise;
      expect(component.requirePolicyAcceptance()).toBe(false);

      promise = component.enableRequirePolicyAcceptance();
      putReq = httpMock.expectOne(
        '/api/v1/admin/config/REQUIRE_POLICY_ACCEPTANCE'
      );
      putReq.error(new ProgressEvent('error'), { status: 500 });
      await promise;
      expect(component.requirePolicyAcceptance()).toBe(false);
      consoleErrorSpy.mockRestore();
    });

    describe('sync capacity', () => {
      it('loads the switch and shows the default allowance in MB', async () => {
        fixture.detectChanges();
        flushAllConfigRequests(httpMock, {
          SYNC_QUOTA_ENABLED: 'true',
          SYNC_QUOTA_DEFAULT_BYTES: String(250 * 1024 * 1024),
        });
        await flushMicrotasks();

        expect(component.syncQuotaEnabled()).toBe(true);
        expect(component.syncQuotaDefaultMb()).toBe(250);
      });

      it('falls back to 100 MB for an unusable stored default', async () => {
        fixture.detectChanges();
        flushAllConfigRequests(httpMock, { SYNC_QUOTA_DEFAULT_BYTES: 'junk' });
        await flushMicrotasks();

        expect(component.syncQuotaDefaultMb()).toBe(100);
      });

      it('toggles enforcement and reverts on failure', async () => {
        const consoleErrorSpy = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});
        fixture.detectChanges();
        flushAllConfigRequests(httpMock);
        await flushMicrotasks();

        let promise = component.enableSyncQuota();
        let putReq = httpMock.expectOne(
          '/api/v1/admin/config/SYNC_QUOTA_ENABLED'
        );
        expect(putReq.request.body).toEqual({ value: 'true' });
        putReq.flush(null);
        await promise;
        expect(component.syncQuotaEnabled()).toBe(true);

        promise = component.disableSyncQuota();
        putReq = httpMock.expectOne('/api/v1/admin/config/SYNC_QUOTA_ENABLED');
        putReq.error(new ProgressEvent('error'), { status: 500 });
        await promise;
        expect(component.syncQuotaEnabled()).toBe(true);
        consoleErrorSpy.mockRestore();
      });

      it('saves the default allowance in bytes', async () => {
        fixture.detectChanges();
        flushAllConfigRequests(httpMock);
        await flushMicrotasks();

        const promise = component.saveSyncQuotaDefaultMb({ value: '500' });
        const putReq = httpMock.expectOne(
          '/api/v1/admin/config/SYNC_QUOTA_DEFAULT_BYTES'
        );
        expect(putReq.request.body).toEqual({
          value: String(500 * 1024 * 1024),
        });
        putReq.flush(null);
        await promise;
        expect(component.syncQuotaDefaultMb()).toBe(500);
      });

      it('rejects a blank, zero or negative default and restores the field', async () => {
        fixture.detectChanges();
        flushAllConfigRequests(httpMock);
        await flushMicrotasks();

        for (const value of ['', '0', '-5']) {
          const input = { value };
          await component.saveSyncQuotaDefaultMb(input);
          expect(input.value).toBe('100');
        }
        httpMock.expectNone('/api/v1/admin/config/SYNC_QUOTA_DEFAULT_BYTES');
        expect(component.syncQuotaDefaultMb()).toBe(100);
      });
    });

    it('does not update the custom HTML signal when the save fails', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();

      const savePromise = component.saveCustomHtml(
        'CUSTOM_HEAD_HTML',
        '<meta name="a" content="b">'
      );
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/CUSTOM_HEAD_HTML'
      );
      putReq.error(new ProgressEvent('error'), { status: 500 });

      await savePromise;
      expect(component.customHeadHtml()).toBe('');
      expect(component.isSaving()).toBe(false);
      consoleErrorSpy.mockRestore();
    });

    it('clears a slot by saving an empty value', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, { CUSTOM_BODY_HTML: '<b>old</b>' });
      await flushMicrotasks();

      const savePromise = component.saveCustomHtml('CUSTOM_BODY_HTML', '');
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/CUSTOM_BODY_HTML'
      );
      expect(putReq.request.body).toEqual({ value: '' });
      putReq.flush(null);

      await savePromise;
      expect(component.customBodyHtml()).toBe('');
    });
  });

  describe('content security policy settings', () => {
    it('loads the mode and trusted sources on init', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, {
        CONTENT_SECURITY_POLICY_MODE: 'report-only',
        CONTENT_SECURITY_POLICY_TRUSTED_SOURCES: 'https://a.example.com',
      });
      await flushMicrotasks();

      expect(component.cspMode()).toBe('report-only');
      expect(component.cspTrustedSources()).toBe('https://a.example.com');
    });

    it('treats an unknown stored mode as enforce, like the server', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock, {
        CONTENT_SECURITY_POLICY_MODE: 'something-else',
      });
      await flushMicrotasks();

      expect(component.cspMode()).toBe('enforce');
    });

    it('saves a new mode', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();

      const savePromise = component.saveCspMode('off');
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/CONTENT_SECURITY_POLICY_MODE'
      );
      expect(putReq.request.body).toEqual({ value: 'off' });
      putReq.flush(null);

      await savePromise;
      expect(component.cspMode()).toBe('off');
    });

    it('saves trusted sources with whitespace normalised', async () => {
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();

      const savePromise = component.saveCspTrustedSources(
        '  https://a.example.com\n\n  https://b.example.com  '
      );
      const putReq = httpMock.expectOne(
        '/api/v1/admin/config/CONTENT_SECURITY_POLICY_TRUSTED_SOURCES'
      );
      expect(putReq.request.body).toEqual({
        value: 'https://a.example.com https://b.example.com',
      });
      putReq.flush(null);

      await savePromise;
      expect(component.cspTrustedSources()).toBe(
        'https://a.example.com https://b.example.com'
      );
    });

    it('goes back to the previous mode when the save fails', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      fixture.detectChanges();
      flushAllConfigRequests(httpMock);
      await flushMicrotasks();
      await fixture.whenStable();
      const select = fixture.debugElement.query(
        By.css('[data-testid="csp-mode-select"]')
      ).componentInstance as MatSelect;
      select.open();
      await fixture.whenStable();

      select.options
        .find(({ value }) => value === 'off')!
        ._selectViaInteraction();
      expect(select.value).toBe('off');
      httpMock
        .expectOne('/api/v1/admin/config/CONTENT_SECURITY_POLICY_MODE')
        .error(new ProgressEvent('error'), { status: 500 });
      await fixture.whenStable();

      expect(component.cspMode()).toBe('enforce');
      expect(select.value).toBe('enforce');
      consoleErrorSpy.mockRestore();
    });
  });
});
