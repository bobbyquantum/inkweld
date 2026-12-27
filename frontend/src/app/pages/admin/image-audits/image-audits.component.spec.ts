import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { ImageViewerDialogComponent } from '@dialogs/image-viewer-dialog/image-viewer-dialog.component';
import {
  AdminImageAuditsService,
  type ImageGenerationAudit,
  ImageGenerationAuditStatus,
} from 'api-client';
import { of, Subject, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import { AdminImageAuditsComponent } from './image-audits.component';

describe('AdminImageAuditsComponent', () => {
  let component: AdminImageAuditsComponent;
  let fixture: ComponentFixture<AdminImageAuditsComponent>;

  let mockAuditService: {
    adminListImageAudits: ReturnType<typeof vi.fn>;
    adminGetImageAuditStats: ReturnType<typeof vi.fn>;
  };

  let mockDialog: { open: ReturnType<typeof vi.fn> };

  const createMockAudit = (
    overrides: Partial<ImageGenerationAudit> = {}
  ): ImageGenerationAudit => ({
    id: '1',
    userId: 'user-1',
    username: 'testuser',
    profileId: 'profile-1',
    profileName: 'Test Profile',
    prompt: 'Test prompt',
    referenceImageUrls: null,
    outputImageUrls: null,
    creditCost: 1,
    status: ImageGenerationAuditStatus.Success,
    message: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  });

  beforeEach(async () => {
    mockAuditService = {
      adminListImageAudits: vi.fn().mockReturnValue(
        of({
          audits: [],
          total: 0,
        })
      ),
      adminGetImageAuditStats: vi.fn().mockReturnValue(
        of({
          totalRequests: 0,
          successfulRequests: 0,
          blockedRequests: 0,
          moderatedRequests: 0,
          totalCreditsUsed: 0,
        })
      ),
    };

    mockDialog = {
      open: vi.fn().mockReturnValue({
        afterClosed: () => of(undefined),
      }),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), AdminImageAuditsComponent],
      providers: [
        { provide: AdminImageAuditsService, useValue: mockAuditService },
        { provide: MatDialog, useValue: mockDialog },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminImageAuditsComponent);
    component = fixture.componentInstance;
  });

  describe('ngOnInit', () => {
    it('should load audits on init', async () => {
      fixture.detectChanges();
      await fixture.whenStable();

      expect(mockAuditService.adminListImageAudits).toHaveBeenCalled();
    });

    it('should load stats on init', async () => {
      fixture.detectChanges();
      await fixture.whenStable();

      expect(mockAuditService.adminGetImageAuditStats).toHaveBeenCalled();
    });
  });

  it.each([
    ['fails', (older: Subject<unknown>) => older.error(new Error('down'))],
    [
      'answers',
      (older: Subject<unknown>) => older.next({ audits: [], total: 0 }),
    ],
  ])('keeps the latest results when an older request %s', async (_, end) => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const older = new Subject<unknown>();
    const audit = createMockAudit();
    mockAuditService.adminListImageAudits
      .mockReturnValueOnce(older)
      .mockReturnValueOnce(of({ audits: [audit], total: 1 }));
    fixture.detectChanges();
    component.onStatusFilterChange('success');
    await fixture.whenStable();

    end(older);
    await fixture.whenStable();

    expect(component.audits()).toEqual([audit]);
    expect(component.total()).toBe(1);
    expect(component.loadFailed()).toBe(false);
    expect(component.isLoading()).toBe(false);
    consoleSpy.mockRestore();
  });

  it('says a failed load failed, and retries', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockAuditService.adminListImageAudits.mockReturnValueOnce(
      throwError(() => new Error('down'))
    );
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Failed to load image audits');
    expect(root.textContent).not.toContain('No audit records found');

    root
      .querySelector<HTMLButtonElement>('[data-testid="audits-retry"]')!
      .click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(root.textContent).toContain('No audit records found');
    consoleSpy.mockRestore();
  });

  describe('truncatePrompt', () => {
    it('should return full prompt if under max length', () => {
      const shortPrompt = 'Short prompt';
      expect(component.truncatePrompt(shortPrompt)).toBe(shortPrompt);
    });

    it('should truncate and add ellipsis for long prompts', () => {
      const longPrompt =
        'This is a very long prompt that exceeds the default maximum length of eighty characters and should be truncated';
      const result = component.truncatePrompt(longPrompt);
      expect(result).toHaveLength(83); // 80 + '...'
      expect(result.endsWith('...')).toBe(true);
    });

    it('should respect custom max length', () => {
      const prompt = 'This is a test prompt';
      const result = component.truncatePrompt(prompt, 10);
      expect(result).toBe('This is a ...');
    });
  });

  describe('onStatusFilterChange', () => {
    it('should set status filter and reset page', () => {
      fixture.detectChanges();

      component.onStatusFilterChange('success');

      expect(component.statusFilter()).toBe('success');
      expect(component.page()).toBe(1);
    });

    it('should reload audits', () => {
      fixture.detectChanges();
      mockAuditService.adminListImageAudits.mockClear();

      component.onStatusFilterChange('moderated');

      expect(mockAuditService.adminListImageAudits).toHaveBeenCalled();
    });
  });

  describe('onPageChange', () => {
    it('should update page and limit', () => {
      fixture.detectChanges();

      component.onPageChange({ pageIndex: 2, pageSize: 50, length: 100 });

      expect(component.page()).toBe(3); // pageIndex is 0-based
      expect(component.limit()).toBe(50);
    });

    it('should reload audits', () => {
      fixture.detectChanges();
      mockAuditService.adminListImageAudits.mockClear();

      component.onPageChange({ pageIndex: 1, pageSize: 25, length: 50 });

      expect(mockAuditService.adminListImageAudits).toHaveBeenCalled();
    });
  });

  describe('the generated picture', () => {
    // What the server stores for a picture that came as data
    const KEPT_NOWHERE = 'data:image/png;base64,[generated-image]';
    const LINK = 'https://v3.fal.media/files/b/cover.png';

    const viewButton = async (
      outputImageUrls: string[] | null
    ): Promise<HTMLElement | null> => {
      mockAuditService.adminListImageAudits.mockReturnValue(
        of({ audits: [createMockAudit({ outputImageUrls })], total: 1 })
      );
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      return (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="audit-view-image"]'
      );
    };

    it.each([
      ['there was none', null],
      ['the list is empty', []],
      ['only a note of it was kept', [KEPT_NOWHERE]],
    ])("can't be opened when %s", async (_, urls) => {
      expect(await viewButton(urls)).toBeNull();
    });

    it('opens from its link', async () => {
      (await viewButton([KEPT_NOWHERE, LINK]))!.click();

      expect(mockDialog.open).toHaveBeenCalledExactlyOnceWith(
        ImageViewerDialogComponent,
        expect.objectContaining({
          data: { imageUrl: LINK, fileName: 'Image made with Test Profile' },
        })
      );
    });
  });

  describe('refresh', () => {
    it('should reload audits and stats', () => {
      fixture.detectChanges();
      mockAuditService.adminListImageAudits.mockClear();
      mockAuditService.adminGetImageAuditStats.mockClear();

      component.refresh();

      expect(mockAuditService.adminListImageAudits).toHaveBeenCalled();
      expect(mockAuditService.adminGetImageAuditStats).toHaveBeenCalled();
    });
  });
});
