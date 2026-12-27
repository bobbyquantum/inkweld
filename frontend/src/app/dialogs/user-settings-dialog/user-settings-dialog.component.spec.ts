import { BreakpointObserver } from '@angular/cdk/layout';
import {
  ChangeDetectionStrategy,
  Component,
  output,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import { StorageContextService } from '@services/core/storage-context.service';
import { BehaviorSubject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { overrideComponentOnce } from '../../../testing/override-component-once';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { AccountSettingsComponent } from './tabs/account-settings/account-settings.component';
import { AppearanceSettingsComponent } from './tabs/appearance-settings/appearance-settings.component';
import { AuthorizedAppsComponent } from './tabs/authorized-apps/authorized-apps.component';
import { GeneralSettingsComponent } from './tabs/general-settings/general-settings.component';
import { ProjectSettingsComponent } from './tabs/project-settings/project-settings.component';
import { ProjectTreeSettingsComponent } from './tabs/project-tree-settings/project-tree-settings.component';
import {
  UserSettingsDialogComponent,
  type UserSettingsDialogData,
} from './user-settings-dialog.component';

// Stub each settings panel so the dialog's own template is exercised without
// pulling in the panels' services.
@Component({
  selector: 'app-account-settings',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '',
})
class MockAccountSettingsComponent {
  readonly viewProfile = output<void>();
}

@Component({
  selector: 'app-general-settings',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '',
})
class MockGeneralSettingsComponent {
  readonly showApps = output<void>();
}

@Component({
  selector: 'app-appearance-settings',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '',
})
class MockAppearanceSettingsComponent {}

@Component({
  selector: 'app-authorized-apps',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '',
})
class MockAuthorizedAppsComponent {}

@Component({
  selector: 'app-project-tree-settings',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '',
})
class MockProjectTreeSettingsComponent {}

@Component({
  selector: 'app-project-settings',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '',
})
class MockProjectSettingsComponent {}

// Order matches the nav list in the template.
const PANEL_SELECTORS = [
  'app-account-settings',
  'app-general-settings',
  'app-appearance-settings',
  'app-authorized-apps',
  'app-project-tree-settings',
  'app-project-settings',
];

describe('UserSettingsDialogComponent', () => {
  overrideComponentOnce(UserSettingsDialogComponent, {
    remove: {
      imports: [
        AccountSettingsComponent,
        GeneralSettingsComponent,
        AppearanceSettingsComponent,
        AuthorizedAppsComponent,
        ProjectTreeSettingsComponent,
        ProjectSettingsComponent,
      ],
    },
    add: {
      imports: [
        MockAccountSettingsComponent,
        MockGeneralSettingsComponent,
        MockAppearanceSettingsComponent,
        MockAuthorizedAppsComponent,
        MockProjectTreeSettingsComponent,
        MockProjectSettingsComponent,
      ],
    },
  });

  let component: UserSettingsDialogComponent;
  let fixture: ComponentFixture<UserSettingsDialogComponent>;
  let breakpoint$: BehaviorSubject<{ matches: boolean }>;
  const dialogRef = { close: vi.fn() };

  const tabs = () =>
    fixture.debugElement
      .queryAll(By.css('[role="tab"]'))
      .map(de => de.nativeElement as HTMLElement);

  const renderedPanels = () =>
    PANEL_SELECTORS.filter(
      selector => fixture.debugElement.query(By.css(selector)) !== null
    );

  async function createDialog(
    data?: UserSettingsDialogData,
    serverMode = true
  ): Promise<void> {
    breakpoint$ = new BehaviorSubject<{ matches: boolean }>({ matches: false });

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), UserSettingsDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: BreakpointObserver,
          useValue: { observe: vi.fn().mockReturnValue(breakpoint$) },
        },
        {
          provide: StorageContextService,
          useValue: { isServerMode: signal(serverMode) },
        },
        { provide: MatDialogRef, useValue: dialogRef },
        ...(data ? [{ provide: MAT_DIALOG_DATA, useValue: data }] : []),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(UserSettingsDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
  }

  beforeEach(() => createDialog());

  it('should initialize with account category selected', () => {
    expect(component.selectedCategory).toBe('account');
    expect(renderedPanels()).toEqual(['app-account-settings']);
  });

  it('should close when the profile page is opened', () => {
    const panel = fixture.debugElement.query(By.css('app-account-settings'));
    (
      panel.componentInstance as MockAccountSettingsComponent
    ).viewProfile.emit();
    expect(dialogRef.close).toHaveBeenCalled();
  });

  it('should show the authorized apps when the general tab asks for them', async () => {
    tabs()[1].click();
    fixture.detectChanges();
    const panel = fixture.debugElement.query(By.css('app-general-settings'));

    (panel.componentInstance as MockGeneralSettingsComponent).showApps.emit();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(renderedPanels()).toEqual(['app-authorized-apps']);
  });

  it('should change category when selectCategory is called', () => {
    component.selectCategory('project');
    expect(component.selectedCategory).toBe('project');
    expect(component.previousCategory).toBe('account');
  });

  it('should not slide in the first panel', () => {
    expect(component.getEnterAnimationClass()).toBe('no-slide');
  });

  it('should return correct animation classes when moving from account to project', () => {
    component.selectCategory('project');
    expect(component.getEnterAnimationClass()).toBe('slide-from-bottom');
    expect(component.getLeaveAnimationClass()).toBe('slide-to-top');
  });

  it('should return correct animation classes when moving from project to account', () => {
    component.selectCategory('project');
    component.selectCategory('account');
    expect(component.getEnterAnimationClass()).toBe('slide-from-top');
    expect(component.getLeaveAnimationClass()).toBe('slide-to-bottom');
  });

  it('should switch panels when a nav tab is clicked', async () => {
    for (const [index, selector] of PANEL_SELECTORS.entries()) {
      tabs()[index].click();
      fixture.detectChanges();
      await fixture.whenStable();

      expect(renderedPanels()).toEqual([selector]);
    }
  });

  it('should switch panels when Enter is pressed on a nav tab', async () => {
    tabs()[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    fixture.detectChanges();
    await fixture.whenStable();

    expect(component.selectedCategory).toBe('appearance');
    expect(renderedPanels()).toEqual(['app-appearance-settings']);
  });

  it('should mark only the selected nav tab as aria-selected', async () => {
    expect(tabs().map(tab => tab.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
      'false',
      'false',
      'false',
    ]);

    tabs()[5].click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(tabs().map(tab => tab.getAttribute('aria-selected'))).toEqual([
      'false',
      'false',
      'false',
      'false',
      'false',
      'true',
    ]);
    expect(tabs()[5].classList).toContain('active');
    expect(tabs()[0].classList).not.toContain('active');
  });

  it('should open on the category passed in the dialog data', async () => {
    TestBed.resetTestingModule();
    await createDialog({ selectedCategory: 'authorized-apps' });

    expect(component.selectedCategory).toBe('authorized-apps');
    expect(renderedPanels()).toEqual(['app-authorized-apps']);
    expect(tabs()[3].getAttribute('aria-selected')).toBe('true');
  });

  describe('Browser and Cloud Sync profiles', () => {
    beforeEach(async () => {
      TestBed.resetTestingModule();
      await createDialog(undefined, false);
    });

    it('should hide the authorized apps tab', () => {
      expect(tabs()).toHaveLength(PANEL_SELECTORS.length - 1);
      expect(
        fixture.debugElement.query(
          By.css('[data-testid="settings-authorized-apps-tab"]')
        )
      ).toBeNull();
    });

    it('should never render the authorized apps panel', async () => {
      component.selectCategory('authorized-apps');
      fixture.changeDetectorRef.markForCheck();
      await fixture.whenStable();

      expect(renderedPanels()).not.toContain('app-authorized-apps');
    });

    it('should open on the account tab when asked for authorized apps', async () => {
      TestBed.resetTestingModule();
      await createDialog({ selectedCategory: 'authorized-apps' }, false);

      expect(component.selectedCategory).toBe('account');
      expect(renderedPanels()).toEqual(['app-account-settings']);
    });
  });

  it('should switch to the mobile layout when the breakpoint matches', async () => {
    const container = () =>
      fixture.debugElement.query(By.css('.settings-container'))
        .nativeElement as HTMLElement;
    expect(container().classList).not.toContain('mobile');

    breakpoint$.next({ matches: true });
    await fixture.whenStable();

    expect(component.isMobile()).toBe(true);
    expect(container().classList).toContain('mobile');
  });

  it('should have a close button', () => {
    const closeButton = fixture.debugElement.query(
      By.css('[data-testid="settings-close-button"]')
    );
    expect(closeButton).toBeTruthy();
    expect(closeButton.attributes['mat-dialog-close']).toBeDefined();
    expect(
      (closeButton.nativeElement as HTMLElement).getAttribute('aria-label')
    ).toBe('Close');
  });
});
