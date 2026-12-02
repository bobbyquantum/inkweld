import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { SettingsService } from '@services/core/settings.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { AutoSnapshotService } from '@services/project/auto-snapshot.service';

import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import { ProjectSettingsComponent } from './project-settings.component';

describe('ProjectSettingsComponent', () => {
  // Updated
  let component: ProjectSettingsComponent; // Updated
  let fixture: ComponentFixture<ProjectSettingsComponent>; // Updated
  let settingsService: SettingsService;
  let localStorageMock: { [key: string]: string };

  beforeEach(async () => {
    localStorageMock = {};

    // Mock localStorage
    Object.defineProperty(window, 'localStorage', {
      value: {
        getItem: (key: string) => localStorageMock[key] || null,
        setItem: (key: string, value: string) => {
          localStorageMock[key] = value;
        },
        removeItem: (key: string) => {
          delete localStorageMock[key];
        },
        clear: () => {
          localStorageMock = {};
        },
      },
      writable: true,
    });

    await TestBed.configureTestingModule({
      imports: [
        translocoTestProvider(),
        ProjectSettingsComponent, // Updated
        MatSlideToggleModule,
        MatFormFieldModule, // Added
      ],
      providers: [
        provideZonelessChangeDetection(),
        SettingsService,
        {
          provide: StorageContextService,
          useValue: {
            prefixKey: (key: string) => key,
            prefixDbName: (key: string) => key,
            prefixDocumentId: (key: string) => key,
            getPrefix: () => 'local:',
            getPrefixForConfig: () => 'local:',
            getActiveConfig: () => null,
          },
        },
        {
          provide: AutoSnapshotService,
          useValue: {
            isEnabled: () =>
              settingsService.getSetting<boolean>('autoSnapshotsEnabled', true),
            setEnabled: (val: boolean) =>
              settingsService.setSetting('autoSnapshotsEnabled', val),
          },
        },
      ],
    }).compileComponents();

    settingsService = TestBed.inject(SettingsService);
    fixture = TestBed.createComponent(ProjectSettingsComponent); // Updated
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // Updated tests for zenModeFullscreen
  describe('zenModeFullscreen', () => {
    it('should return default value (true) when setting is not set', () => {
      expect(component.zenModeFullscreen).toBe(true); // Updated default
      expect(localStorageMock['userSettings']).toBeUndefined();
    });

    it('should return stored value when setting exists', () => {
      // Store setting directly in localStorage
      localStorageMock['userSettings'] = JSON.stringify({
        zenModeFullscreen: false, // Test with non-default
      });
      // Re-initialize component to pick up localStorage change before ngOnInit
      fixture = TestBed.createComponent(ProjectSettingsComponent);
      component = fixture.componentInstance;
      settingsService = TestBed.inject(SettingsService); // Re-inject service
      fixture.detectChanges();
      expect(component.zenModeFullscreen).toBe(false); // Updated check
    });

    it('should update setting when value is set', () => {
      component.setZenModeFullscreen(false); // Set to non-default
      expect(settingsService.getSetting('zenModeFullscreen', true)).toBe(
        false // Updated check
      );
      expect(JSON.parse(localStorageMock['userSettings'])).toEqual({
        zenModeFullscreen: false, // Updated check
      });
    });

    it('should reset to default (true) when non-boolean value is set', () => {
      // @ts-expect-error Testing invalid type
      component.setZenModeFullscreen('invalid');
      expect(settingsService.getSetting('zenModeFullscreen', true)).toBe(
        true // Updated check (should reset to default)
      );
      expect(JSON.parse(localStorageMock['userSettings'])).toEqual({
        zenModeFullscreen: true, // Updated check (should reset to default)
      });
    });
  });

  describe('useTabsDesktop', () => {
    it('should return default value (true) when setting is not set', () => {
      expect(component.useTabsDesktop).toBe(true);
    });

    it('should return stored value when setting exists', () => {
      localStorageMock['userSettings'] = JSON.stringify({
        useTabsDesktop: false,
      });
      fixture = TestBed.createComponent(ProjectSettingsComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
      expect(component.useTabsDesktop).toBe(false);
    });

    it('should update setting when value is set', () => {
      component.setUseTabsDesktop(false);
      expect(settingsService.getSetting('useTabsDesktop', true)).toBe(false);
    });

    it('should reset to default (true) when non-boolean value is set', () => {
      // @ts-expect-error Testing invalid type
      component.setUseTabsDesktop('invalid');
      expect(settingsService.getSetting('useTabsDesktop', true)).toBe(true);
    });
  });

  describe('autoSnapshots', () => {
    it('should return default value (true) when setting is not set', () => {
      expect(component.autoSnapshots).toBe(true);
    });

    it('should return stored value when setting exists', () => {
      localStorageMock['userSettings'] = JSON.stringify({
        autoSnapshotsEnabled: false,
      });
      fixture = TestBed.createComponent(ProjectSettingsComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
      expect(component.autoSnapshots).toBe(false);
    });

    it('should update setting when value is set', () => {
      component.setAutoSnapshots(false);
      expect(settingsService.getSetting('autoSnapshotsEnabled', true)).toBe(
        false
      );
    });

    it('should reset to default (true) when non-boolean value is set', () => {
      // @ts-expect-error Testing invalid type
      component.setAutoSnapshots('invalid');
      expect(settingsService.getSetting('autoSnapshotsEnabled', true)).toBe(
        true
      );
    });
  });

  describe('zen writing aids', () => {
    const toggle = (testId: string): HTMLButtonElement =>
      (fixture.nativeElement as HTMLElement).querySelector(
        `[data-testid="${testId}"] button`
      )!;

    it('shows typewriter scrolling and focus mode off by default', () => {
      expect(
        toggle('setting-zen-typewriter').getAttribute('aria-checked')
      ).toBe('false');
      expect(toggle('setting-zen-focus').getAttribute('aria-checked')).toBe(
        'false'
      );
    });

    it('stores each toggle in the settings', async () => {
      toggle('setting-zen-typewriter').click();
      toggle('setting-zen-focus').click();
      await fixture.whenStable();

      expect(settingsService.zenTypewriterScrolling()).toBe(true);
      expect(settingsService.zenFocusMode()).toBe(true);
      expect(toggle('setting-zen-focus').getAttribute('aria-checked')).toBe(
        'true'
      );
    });

    it('treats anything but true as off', () => {
      settingsService.setZenFocusMode(true);
      // @ts-expect-error Testing invalid type
      component.setZenFocusMode('yes');
      // @ts-expect-error Testing invalid type
      component.setZenTypewriterScrolling(1);
      expect(settingsService.zenFocusMode()).toBe(false);
      expect(settingsService.zenTypewriterScrolling()).toBe(false);
    });
  });
});
