import {
  provideZonelessChangeDetection,
  signal,
  type WritableSignal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DEFAULT_EDITOR_APPEARANCE } from '@models/editor-appearance';
import { beforeEach, describe, expect, it } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { SettingsService } from './settings.service';
import { StorageContextService } from './storage-context.service';

describe('SettingsService', () => {
  let service: SettingsService;
  let localStorageMock: { [key: string]: string };
  const originalLocalStorage = window.localStorage;

  /**
   * (Re)create the service against the current `localStorageMock` contents.
   * Defaults are read at construction, so tests that need a pre-populated
   * store must call this *after* seeding `localStorageMock`.
   */
  const createService = (): SettingsService => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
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
      ],
    });
    return TestBed.inject(SettingsService);
  };

  beforeEach(() => {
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

    service = createService();
  });

  afterEach(() => {
    // Restore original localStorage to prevent leaking mock to other tests (isolate: false)
    Object.defineProperty(window, 'localStorage', {
      value: originalLocalStorage,
      writable: true,
    });
  });

  describe('getSetting', () => {
    it('should return default value when setting does not exist', () => {
      const result = service.getSetting('nonexistent', 'default');
      expect(result).toBe('default');
    });

    it('should return default value when stored value is null', () => {
      service.setSetting('test', null);
      const result = service.getSetting('test', 'default');
      expect(result).toBe('default');
    });

    it('should handle different types of values', () => {
      service.setSetting('number', 42);
      service.setSetting('boolean', true);
      service.setSetting('object', { key: 'value' });

      expect(service.getSetting('number', 0)).toBe(42);
      expect(service.getSetting('boolean', false)).toBe(true);
      expect(service.getSetting('object', {})).toEqual({
        key: 'value',
      });
    });
  });

  describe('setSetting', () => {
    it('should preserve existing settings when adding new ones', () => {
      service.setSetting('first', 'one');
      service.setSetting('second', 'two');

      const storedSettings = JSON.parse(localStorageMock['userSettings']);
      expect(storedSettings).toEqual({
        first: 'one',
        second: 'two',
      });
    });

    it('should update existing setting', () => {
      service.setSetting('test', 'original');
      service.setSetting('test', 'updated');

      const storedSettings = JSON.parse(localStorageMock['userSettings']);
      expect(storedSettings.test).toBe('updated');
    });
  });

  describe('setShowBreadcrumbs', () => {
    it('defaults the signal to true when nothing is stored', () => {
      expect(service.showBreadcrumbs()).toBe(true);
    });

    it('persists the value and updates the reactive signal', () => {
      service.setShowBreadcrumbs(false);
      expect(service.showBreadcrumbs()).toBe(false);
      expect(JSON.parse(localStorageMock['userSettings']).showBreadcrumbs).toBe(
        false
      );

      service.setShowBreadcrumbs(true);
      expect(service.showBreadcrumbs()).toBe(true);
      expect(JSON.parse(localStorageMock['userSettings']).showBreadcrumbs).toBe(
        true
      );
    });

    it('still updates the signal when localStorage write throws', () => {
      Object.defineProperty(window, 'localStorage', {
        value: {
          getItem: () => null,
          setItem: () => {
            throw new Error('quota exceeded');
          },
          removeItem: () => undefined,
          clear: () => undefined,
        },
        writable: true,
      });

      expect(() => service.setShowBreadcrumbs(false)).not.toThrow();
      expect(service.showBreadcrumbs()).toBe(false);
    });
  });

  describe('setFolderClickOpens', () => {
    it('defaults the signal to false when nothing is stored', () => {
      expect(service.folderClickOpens()).toBe(false);
    });

    it('honours a stored opt-in', () => {
      localStorageMock['userSettings'] = JSON.stringify({
        folderClickOpens: true,
      });
      expect(createService().folderClickOpens()).toBe(true);
    });

    it('persists the value and updates the reactive signal', () => {
      service.setFolderClickOpens(true);
      expect(service.folderClickOpens()).toBe(true);
      expect(
        JSON.parse(localStorageMock['userSettings']).folderClickOpens
      ).toBe(true);
    });

    it('still updates the signal when localStorage write throws', () => {
      Object.defineProperty(window, 'localStorage', {
        value: {
          getItem: () => null,
          setItem: () => {
            throw new Error('quota exceeded');
          },
          removeItem: () => undefined,
          clear: () => undefined,
        },
        writable: true,
      });

      expect(() => service.setFolderClickOpens(true)).not.toThrow();
      expect(service.folderClickOpens()).toBe(true);
    });
  });

  describe('setMarkdownShortcuts', () => {
    it('defaults the signal to false when nothing is stored', () => {
      expect(service.markdownShortcuts()).toBe(false);
    });

    it('honours a stored opt-in', () => {
      localStorageMock['userSettings'] = JSON.stringify({
        markdownShortcuts: true,
      });
      expect(createService().markdownShortcuts()).toBe(true);
    });

    it('persists the value and updates the reactive signal', () => {
      service.setMarkdownShortcuts(true);
      expect(service.markdownShortcuts()).toBe(true);
      expect(
        JSON.parse(localStorageMock['userSettings']).markdownShortcuts
      ).toBe(true);
    });
  });

  describe('setAiAllowed', () => {
    it('defaults to No AI when nothing is stored', () => {
      expect(service.aiAllowed()).toBe(false);
    });

    it('honours a stored Allow AI', () => {
      localStorageMock['inkweld-ai'] = 'allow';
      expect(createService().aiAllowed()).toBe(true);
    });

    it('stores the choice for the browser, outside any profile', () => {
      service.setAiAllowed(true);
      expect(service.aiAllowed()).toBe(true);
      expect(localStorageMock['inkweld-ai']).toBe('allow');
      expect(localStorageMock['userSettings']).toBeUndefined();

      service.setAiAllowed(false);
      expect(service.aiAllowed()).toBe(false);
      expect(localStorageMock['inkweld-ai']).toBe('none');
    });

    it('marks the choice as not yet on the account', () => {
      expect(service.aiChoiceUnsynced()).toBe(false);
      service.setAiAllowed(true);
      expect(service.aiChoiceUnsynced()).toBe(true);
      expect(localStorageMock['inkweld-ai-unsynced']).toBe('1');
      expect(createService().aiChoiceUnsynced()).toBe(true);
    });

    it('works when storage throws', () => {
      Object.defineProperty(window, 'localStorage', {
        value: {
          getItem: () => {
            throw new Error('blocked');
          },
          setItem: () => {
            throw new Error('blocked');
          },
          removeItem: () => {
            throw new Error('blocked');
          },
        },
        writable: true,
      });
      const blocked = createService();
      expect(blocked.aiAllowed()).toBe(false);
      blocked.setAiAllowed(true);
      expect(blocked.aiAllowed()).toBe(true);
      expect(blocked.hasUnsentAiChoice('ann')).toBe(true);
    });

    it('counts the choices made in this tab, the same one again too', () => {
      service.setAiAllowed(true);
      service.setAiAllowed(true);
      expect(service.aiChoicesMade()).toBe(2);
    });
  });

  describe('whose choice it is', () => {
    it('is for the next account, as long as nobody has it', () => {
      expect(service.hasUnsentAiChoice('ann')).toBe(false);
      service.setAiAllowed(true);
      expect(service.hasUnsentAiChoice('ann')).toBe(true);
      expect(service.hasUnsentAiChoice('ben')).toBe(true);
    });

    it('stays with the account it was assigned to, also after a reload', () => {
      service.setAiAllowed(true);
      service.assignAiChoice('ann');
      expect(localStorageMock['inkweld-ai-account']).toBe('ann');

      const reloaded = createService();
      expect(reloaded.aiAllowed()).toBe(true);
      expect(reloaded.hasUnsentAiChoice('ann')).toBe(true);
      expect(reloaded.hasUnsentAiChoice('ben')).toBe(false);
    });

    it('is of the account that is signed in, from the start', () => {
      service.applyAccountAiChoice('ann', true);
      service.setAiAllowed(false);
      expect(localStorageMock['inkweld-ai-account']).toBe('ann');
      expect(service.hasUnsentAiChoice('ann')).toBe(true);
      expect(service.hasUnsentAiChoice('ben')).toBe(false);
    });

    it("is nobody's when it is made after they signed out", () => {
      service.applyAccountAiChoice('ann', true);
      service.leaveAiAccount();
      service.setAiAllowed(false);
      expect(localStorageMock['inkweld-ai-account']).toBeUndefined();
      expect(service.hasUnsentAiChoice('ben')).toBe(true);
    });
  });

  describe('applyAccountAiChoice', () => {
    it("takes the account's choice without marking it unsynced", () => {
      service.applyAccountAiChoice('ann', true);
      expect(service.aiAllowed()).toBe(true);
      expect(localStorageMock['inkweld-ai']).toBe('allow');
      expect(localStorageMock['inkweld-ai-account']).toBe('ann');
      expect(service.aiChoiceUnsynced()).toBe(false);
    });

    it('stores an account No AI so the browser has a choice', () => {
      service.applyAccountAiChoice('ann', false);
      expect(localStorageMock['inkweld-ai']).toBe('none');
    });

    it('forgets the choice of the person before', () => {
      service.setAiAllowed(true);
      service.assignAiChoice('ann');

      service.applyAccountAiChoice('ben', null);

      expect(service.aiAllowed()).toBe(false);
      expect(service.aiChoiceUnsynced()).toBe(false);
      expect(localStorageMock).toEqual({ 'inkweld-ai-account': 'ben' });
    });
  });

  describe('a change in another tab', () => {
    /** Another tab stores `values`, and this one is told about each. */
    const otherTabStores = (values: Record<string, string | null>): void => {
      for (const [key, value] of Object.entries(values)) {
        if (value === null) delete localStorageMock[key];
        else localStorageMock[key] = value;
      }
      for (const key of Object.keys(values)) {
        globalThis.dispatchEvent(new StorageEvent('storage', { key }));
      }
    };

    it('of the AI choice counts here too, but is not made here', () => {
      service.applyAccountAiChoice('ann', true);

      otherTabStores({ 'inkweld-ai': 'none', 'inkweld-ai-unsynced': '1' });

      expect(service.aiAllowed()).toBe(false);
      expect(service.hasUnsentAiChoice('ann')).toBe(true);
      expect(service.aiChoicesMade()).toBe(0);
    });

    it('of the AI choice is ignored when it is of another account', () => {
      service.applyAccountAiChoice('ann', false);

      otherTabStores({ 'inkweld-ai': 'allow', 'inkweld-ai-account': 'ben' });

      expect(service.aiAllowed()).toBe(false);
    });

    it('of the AI choice counts here too when it is made without an account', () => {
      service.applyAccountAiChoice('ann', true);

      otherTabStores({
        'inkweld-ai': 'none',
        'inkweld-ai-unsynced': '1',
        'inkweld-ai-account': null,
      });

      expect(service.aiAllowed()).toBe(false);
      expect(service.hasUnsentAiChoice('ann')).toBe(true);
    });

    it('of the AI choice counts in a tab without an account, whoever made it', () => {
      otherTabStores({ 'inkweld-ai': 'allow', 'inkweld-ai-account': 'ann' });
      expect(service.aiAllowed()).toBe(true);

      otherTabStores({ 'inkweld-ai': 'none', 'inkweld-ai-account': null });
      expect(service.aiAllowed()).toBe(false);
    });

    it('of the settings shows here', () => {
      otherTabStores({
        userSettings: JSON.stringify({
          showBreadcrumbs: false,
          denseLayout: false,
          folderClickOpens: true,
          markdownShortcuts: true,
          zenFocusMode: true,
        }),
      });

      expect(service.showBreadcrumbs()).toBe(false);
      expect(service.denseLayout()).toBe(false);
      expect(service.folderClickOpens()).toBe(true);
      expect(service.markdownShortcuts()).toBe(true);
      expect(service.zenFocusMode()).toBe(true);
    });

    it('puts everything back when the storage is emptied', () => {
      service.setAiAllowed(true);
      service.setShowBreadcrumbs(false);

      localStorageMock = {};
      globalThis.dispatchEvent(new StorageEvent('storage', { key: null }));

      expect(service.aiAllowed()).toBe(false);
      expect(service.showBreadcrumbs()).toBe(true);
    });

    it('no longer reaches a service that is gone', () => {
      const old = service;
      createService();
      otherTabStores({ 'inkweld-ai': 'allow' });
      expect(old.aiAllowed()).toBe(false);
    });
  });

  describe('markAiChoiceSynced', () => {
    it('clears the flag once the account has the current choice', () => {
      service.setAiAllowed(true);
      service.markAiChoiceSynced(true);
      expect(service.aiChoiceUnsynced()).toBe(false);
      expect(localStorageMock['inkweld-ai-unsynced']).toBeUndefined();
    });

    it('keeps the flag when the choice changed while it was being sent', () => {
      service.setAiAllowed(true);
      service.setAiAllowed(false);
      service.markAiChoiceSynced(true);
      expect(service.aiChoiceUnsynced()).toBe(true);
    });
  });

  describe('setDenseLayout', () => {
    it('defaults the signal to true (dense) when nothing is stored', () => {
      expect(service.denseLayout()).toBe(true);
    });

    it('honours a stored false opt-out', () => {
      localStorageMock['userSettings'] = JSON.stringify({
        denseLayout: false,
      });
      const fresh = createService();
      expect(fresh.denseLayout()).toBe(false);
    });

    it('persists the value and updates the reactive signal', () => {
      service.setDenseLayout(false);
      expect(service.denseLayout()).toBe(false);
      expect(JSON.parse(localStorageMock['userSettings']).denseLayout).toBe(
        false
      );

      service.setDenseLayout(true);
      expect(service.denseLayout()).toBe(true);
      expect(JSON.parse(localStorageMock['userSettings']).denseLayout).toBe(
        true
      );
    });

    it('still updates the signal when localStorage write throws', () => {
      Object.defineProperty(window, 'localStorage', {
        value: {
          getItem: () => null,
          setItem: () => {
            throw new Error('quota exceeded');
          },
          removeItem: () => undefined,
          clear: () => undefined,
        },
        writable: true,
      });

      expect(() => service.setDenseLayout(false)).not.toThrow();
      expect(service.denseLayout()).toBe(false);
    });
  });

  describe('editorAppearance', () => {
    const stored = () =>
      JSON.parse(localStorageMock['userSettings']) as Record<string, unknown>;

    const throwingStorage = () => {
      Object.defineProperty(window, 'localStorage', {
        value: {
          getItem: () => null,
          setItem: () => {
            throw new Error('quota exceeded');
          },
          removeItem: () => undefined,
          clear: () => undefined,
        },
        writable: true,
      });
    };

    it('defaults to the editor as it was when nothing is stored', () => {
      expect(service.editorAppearance()).toEqual(DEFAULT_EDITOR_APPEARANCE);
    });

    it('fills fields missing from an older save with defaults', () => {
      localStorageMock['userSettings'] = JSON.stringify({
        editorAppearance: { font: 'serif', fontSize: 'big' },
      });
      const fresh = createService();
      expect(fresh.editorAppearance()).toEqual({
        ...DEFAULT_EDITOR_APPEARANCE,
        font: 'serif',
      });
    });

    it('merges a change, persists the whole appearance and keeps other settings', () => {
      service.setShowBreadcrumbs(false);
      service.setEditorAppearance({ font: 'typewriter', fontSize: 20 });

      const expected = {
        ...DEFAULT_EDITOR_APPEARANCE,
        font: 'typewriter',
        fontSize: 20,
      };
      expect(service.editorAppearance()).toEqual(expected);
      expect(stored()['editorAppearance']).toEqual(expected);
      expect(stored()['showBreadcrumbs']).toBe(false);

      service.setEditorAppearance({ lineHeight: 2 });
      expect(service.editorAppearance()).toEqual({
        ...expected,
        lineHeight: 2,
      });
    });

    it('normalizes an invalid change rather than storing it', () => {
      service.setEditorAppearance({ fontSize: 500 });
      expect(service.editorAppearance().fontSize).toBe(28);
      expect(
        (stored()['editorAppearance'] as { fontSize: number }).fontSize
      ).toBe(28);
    });

    it('resets to the defaults and drops the stored value', () => {
      service.setShowBreadcrumbs(false);
      service.setEditorAppearance({ font: 'mono', firstLineIndent: true });

      service.resetEditorAppearance();

      expect(service.editorAppearance()).toEqual(DEFAULT_EDITOR_APPEARANCE);
      expect(stored()['editorAppearance']).toBeUndefined();
      expect(stored()['showBreadcrumbs']).toBe(false);
      expect(createService().editorAppearance()).toEqual(
        DEFAULT_EDITOR_APPEARANCE
      );
    });

    it('still updates the signal when localStorage write throws', () => {
      throwingStorage();
      expect(() => service.setEditorAppearance({ font: 'sans' })).not.toThrow();
      expect(service.editorAppearance().font).toBe('sans');
      expect(() => service.resetEditorAppearance()).not.toThrow();
      expect(service.editorAppearance().font).toBe('default');
    });
  });

  describe('zen writing aids', () => {
    it('defaults typewriter scrolling and focus mode to off', () => {
      expect(service.zenTypewriterScrolling()).toBe(false);
      expect(service.zenFocusMode()).toBe(false);
    });

    it('reads stored values, ignoring anything but true', () => {
      localStorageMock['userSettings'] = JSON.stringify({
        zenTypewriterScrolling: true,
        zenFocusMode: 'yes',
      });
      const fresh = createService();
      expect(fresh.zenTypewriterScrolling()).toBe(true);
      expect(fresh.zenFocusMode()).toBe(false);
    });

    it('persists each toggle and updates its signal', () => {
      service.setZenTypewriterScrolling(true);
      service.setZenFocusMode(true);
      expect(service.zenTypewriterScrolling()).toBe(true);
      expect(service.zenFocusMode()).toBe(true);
      const settings = JSON.parse(localStorageMock['userSettings']) as Record<
        string,
        unknown
      >;
      expect(settings['zenTypewriterScrolling']).toBe(true);
      expect(settings['zenFocusMode']).toBe(true);

      const fresh = createService();
      expect(fresh.zenTypewriterScrolling()).toBe(true);
      expect(fresh.zenFocusMode()).toBe(true);
    });

    it('still updates the signals when localStorage write throws', () => {
      Object.defineProperty(window, 'localStorage', {
        value: {
          getItem: () => null,
          setItem: () => {
            throw new Error('quota exceeded');
          },
          removeItem: () => undefined,
          clear: () => undefined,
        },
        writable: true,
      });
      expect(() => service.setZenTypewriterScrolling(true)).not.toThrow();
      expect(() => service.setZenFocusMode(true)).not.toThrow();
      expect(service.zenTypewriterScrolling()).toBe(true);
      expect(service.zenFocusMode()).toBe(true);
    });
  });

  describe('profile switches', () => {
    let prefix: WritableSignal<string>;

    const createProfileService = (): SettingsService => {
      prefix = signal('local:');
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          SettingsService,
          {
            provide: StorageContextService,
            useValue: {
              prefix,
              prefixKey: (key: string) => `${prefix()}${key}`,
            },
          },
        ],
      });
      return TestBed.inject(SettingsService);
    };

    const stored = (key: string) =>
      JSON.parse(localStorageMock[key]) as Record<string, unknown>;

    beforeEach(() => {
      localStorageMock['local:userSettings'] = JSON.stringify({
        editorAppearance: { font: 'mono', fontSize: 20 },
        zenFocusMode: true,
      });
      localStorageMock['srv:b:userSettings'] = JSON.stringify({
        editorAppearance: { font: 'serif' },
        zenTypewriterScrolling: true,
      });
    });

    it("merges a change into the new profile's values, not the old one's", () => {
      const profiles = createProfileService();
      expect(profiles.editorAppearance().font).toBe('mono');

      prefix.set('srv:b:');
      profiles.setEditorAppearance({ lineHeight: 2 });

      expect(stored('srv:b:userSettings')['editorAppearance']).toEqual({
        ...DEFAULT_EDITOR_APPEARANCE,
        font: 'serif',
        lineHeight: 2,
      });
      expect(
        (stored('local:userSettings')['editorAppearance'] as { font: string })
          .font
      ).toBe('mono');
    });

    it('re-reads the writing settings when the active profile changes', () => {
      const profiles = createProfileService();
      expect(profiles.zenFocusMode()).toBe(true);

      prefix.set('srv:b:');
      TestBed.tick();

      expect(profiles.editorAppearance()).toEqual({
        ...DEFAULT_EDITOR_APPEARANCE,
        font: 'serif',
      });
      expect(profiles.zenFocusMode()).toBe(false);
      expect(profiles.zenTypewriterScrolling()).toBe(true);
    });

    it("keeps each profile's zen toggles to itself", () => {
      const profiles = createProfileService();
      prefix.set('srv:b:');
      profiles.setZenFocusMode(true);
      profiles.resetEditorAppearance();

      expect(stored('srv:b:userSettings')['zenFocusMode']).toBe(true);
      expect(stored('srv:b:userSettings')['editorAppearance']).toBeUndefined();
      expect(stored('local:userSettings')['editorAppearance']).toBeDefined();
      expect(profiles.zenTypewriterScrolling()).toBe(true);
    });
  });

  describe('error handling', () => {
    it.each([
      ['invalid JSON', 'invalid json'],
      ['non-object JSON', '"string value"'],
      ['null', 'null'],
    ])('should handle %s in localStorage', (_label, stored) => {
      localStorageMock['userSettings'] = stored;
      const result = service.getSetting('test', 'default');
      expect(result).toBe('default');
    });
  });
});
