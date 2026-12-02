import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { DEFAULT_EDITOR_APPEARANCE } from '@models/editor-appearance';
import { BackgroundService } from '@services/core/background.service';
import { SettingsService } from '@services/core/settings.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { ThemeService } from '@themes/theme.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import { AppearanceSettingsComponent } from './appearance-settings.component';

describe('AppearanceSettingsComponent', () => {
  let component: AppearanceSettingsComponent;
  let fixture: ComponentFixture<AppearanceSettingsComponent>;
  let settingsService: SettingsService;
  let localStorageMock: Record<string, string>;
  const originalLocalStorage = window.localStorage;

  beforeEach(async () => {
    localStorageMock = {};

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
      imports: [translocoTestProvider(), AppearanceSettingsComponent],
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
        // The background picker is a child of this tab; disabled, it renders
        // nothing, which keeps these tests to the density control.
        {
          provide: BackgroundService,
          useValue: {
            userBackgroundEnabled: signal(false),
            userBackgroundUploadEnabled: signal(false),
            hasUpload: signal(false),
            preference: signal({ kind: 'default' }),
            refresh: vi.fn().mockResolvedValue(undefined),
            setPreference: vi.fn().mockResolvedValue(undefined),
            userBackgroundUrl: vi.fn().mockReturnValue(''),
          },
        },
        { provide: MatSnackBar, useValue: { open: vi.fn() } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AppearanceSettingsComponent);
    component = fixture.componentInstance;
    settingsService = TestBed.inject(SettingsService);
    await fixture.whenStable();
  });

  afterEach(() => {
    Object.defineProperty(window, 'localStorage', {
      value: originalLocalStorage,
      writable: true,
    });
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('density', () => {
    it('should report compact when the setting is unset, matching the default', () => {
      expect(settingsService.denseLayout()).toBe(true);
      expect(component.density).toBe('compact');
    });

    it('should reflect the stored value', () => {
      settingsService.setDenseLayout(false);
      expect(component.density).toBe('comfortable');

      settingsService.setDenseLayout(true);
      expect(component.density).toBe('compact');
    });

    it('should persist and update the signal when changed', () => {
      component.setDensity('comfortable');
      expect(settingsService.denseLayout()).toBe(false);
      expect(JSON.parse(localStorageMock['userSettings']).denseLayout).toBe(
        false
      );

      component.setDensity('compact');
      expect(settingsService.denseLayout()).toBe(true);
      expect(JSON.parse(localStorageMock['userSettings']).denseLayout).toBe(
        true
      );
    });

    it('should treat anything but "compact" as comfortable', () => {
      settingsService.setDenseLayout(true);
      // @ts-expect-error Testing an unknown value
      component.setDensity('nonsense');
      expect(settingsService.denseLayout()).toBe(false);
    });
  });

  describe('previews', () => {
    it('should offer exactly the two density options', () => {
      expect(component['densityOptions'].map(o => o.value)).toEqual([
        'comfortable',
        'compact',
      ]);
    });

    it('should fit more rows into the compact preview than the comfortable one', () => {
      const [comfortable, compact] = component['densityOptions'];
      expect(compact.preview.rows.length).toBeGreaterThan(
        comfortable.preview.rows.length
      );
      expect(compact.preview.barHeight).toBeLessThan(
        comfortable.preview.barHeight
      );
    });

    it('should keep every preview row inside the viewBox', () => {
      for (const option of component['densityOptions']) {
        for (const y of option.preview.rows) {
          expect(y).toBeGreaterThanOrEqual(option.preview.barHeight);
          expect(y + component['rowHeight']).toBeLessThanOrEqual(
            component['previewHeight']
          );
        }
      }
    });
  });

  it('should render a card per density option', async () => {
    await fixture.whenStable();
    const cards = fixture.nativeElement.querySelectorAll(
      '[data-testid="density-comfortable"], [data-testid="density-compact"]'
    );
    expect(cards).toHaveLength(2);
    // Each card carries its own miniature.
    expect(
      fixture.nativeElement.querySelectorAll('svg.density-preview')
    ).toHaveLength(2);
  });

  describe('theme', () => {
    it('offers light, dark and follow-system, showing the current one', async () => {
      const themeService = TestBed.inject(ThemeService);
      themeService.update('dark-theme');
      await fixture.whenStable();

      const group = fixture.nativeElement.querySelector(
        '[data-testid="appearance-theme-group"]'
      );
      expect(group).not.toBeNull();
      for (const value of ['light-theme', 'dark-theme', 'system']) {
        expect(
          fixture.nativeElement.querySelector(
            `[data-testid="appearance-theme-${value}"]`
          )
        ).not.toBeNull();
      }
      const checked = fixture.nativeElement.querySelector(
        '[data-testid="appearance-theme-dark-theme"]'
      );
      expect(checked.classList).toContain('mat-button-toggle-checked');

      // The real service themes the body; leave it as other specs expect.
      themeService.update('system');
    });

    it('changes the theme through the theme service', () => {
      const themeService = TestBed.inject(ThemeService);
      const update = vi
        .spyOn(themeService, 'update')
        .mockImplementation(() => undefined);
      component.setTheme('light-theme');
      expect(update).toHaveBeenCalledWith('light-theme');
    });

    it('ignores an unknown theme', () => {
      const themeService = TestBed.inject(ThemeService);
      const update = vi
        .spyOn(themeService, 'update')
        .mockImplementation(() => undefined);
      // @ts-expect-error Testing an unknown value
      component.setTheme('sepia');
      expect(update).not.toHaveBeenCalled();
    });
  });

  describe('editor appearance', () => {
    const query = (testId: string): HTMLElement =>
      fixture.nativeElement.querySelector(`[data-testid="${testId}"]`);

    it('renders every control, the preview and the reset button', () => {
      for (const id of [
        'editor-font-select',
        'editor-font-size-slider',
        'editor-line-height-slider',
        'editor-column-width-group',
        'editor-paragraph-spacing-group',
        'editor-first-line-indent-toggle',
        'editor-appearance-preview',
        'editor-appearance-reset',
      ]) {
        expect(query(id), id).not.toBeNull();
      }
    });

    it('stores a change and shows it in the preview', async () => {
      component.setEditorAppearance({ font: 'typewriter', fontSize: 22 });
      await fixture.whenStable();

      expect(settingsService.editorAppearance()).toMatchObject({
        font: 'typewriter',
        fontSize: 22,
      });
      expect(
        JSON.parse(localStorageMock['userSettings']).editorAppearance.font
      ).toBe('typewriter');

      const preview = query('editor-appearance-preview');
      expect(preview.style.getPropertyValue('--editor-font-size')).toBe('22px');
      expect(preview.style.getPropertyValue('--editor-font-family')).toContain(
        'Courier Prime'
      );
      expect(query('editor-font-size-value').textContent).toContain('22');
    });

    it('applies a column width chosen from its toggle group', async () => {
      query('editor-column-width-narrow').querySelector('button')!.click();
      await fixture.whenStable();
      expect(settingsService.editorAppearance().columnWidth).toBe('narrow');
      expect(
        query('editor-appearance-preview').style.getPropertyValue(
          '--editor-column-width'
        )
      ).toBe('60ch');
    });

    it('applies the paragraph spacing and first-line indent', async () => {
      query('editor-paragraph-spacing-relaxed')
        .querySelector('button')!
        .click();
      query('editor-first-line-indent-toggle').querySelector('button')!.click();
      await fixture.whenStable();
      expect(settingsService.editorAppearance()).toMatchObject({
        paragraphSpacing: 'relaxed',
        firstLineIndent: true,
      });
    });

    it('enables reset only away from the defaults, and resets', async () => {
      const reset = () => query('editor-appearance-reset') as HTMLButtonElement;
      expect(reset().disabled).toBe(true);

      component.setEditorAppearance({ lineHeight: 2 });
      await fixture.whenStable();
      expect(reset().disabled).toBe(false);

      reset().click();
      await fixture.whenStable();
      expect(settingsService.editorAppearance()).toEqual(
        DEFAULT_EDITOR_APPEARANCE
      );
      expect(reset().disabled).toBe(true);
    });
  });
});
