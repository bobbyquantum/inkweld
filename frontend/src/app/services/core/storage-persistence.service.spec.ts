import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LoggerService } from './logger.service';
import {
  type ServerConfig,
  StorageContextService,
} from './storage-context.service';
import {
  PERSISTENCE_ASKED_KEY,
  STORAGE_WARNING_CLOSED_KEY,
  STORAGE_WARNING_PAUSE_MS,
  StoragePersistenceService,
} from './storage-persistence.service';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
const SAFARI = `${MAC} AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15`;
const CHROME = `${MAC} AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36`;
const FIREFOX =
  'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0';
const FIREFOX_ON_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/146.0 Mobile/15E148 Safari/605.1.15';

const browserProfile: ServerConfig = {
  id: 'local',
  type: 'local',
  addedAt: '',
  lastUsedAt: '',
};
const MOVED = {
  configId: 'cloud-dropbox-1',
  projectCount: 1,
  at: '2026-12-01T12:00:00.000Z',
};

describe('StoragePersistenceService', () => {
  const persist = vi.fn<() => Promise<boolean>>();
  const activeConfig = signal<ServerConfig | null>(browserProfile);
  const logger = { warn: vi.fn() };

  /** A page load in the browser with this user agent */
  function load(
    userAgent: string,
    { installed = false, storage = { persist } } = {}
  ): StoragePersistenceService {
    vi.stubGlobal('navigator', { userAgent, storage, maxTouchPoints: 0 });
    vi.spyOn(globalThis.window, 'matchMedia').mockReturnValue({
      matches: installed,
    } as MediaQueryList);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: LoggerService, useValue: logger },
        { provide: StorageContextService, useValue: { activeConfig } },
      ],
    });
    return TestBed.inject(StoragePersistenceService);
  }

  beforeEach(() => {
    localStorage.clear();
    persist.mockReset().mockResolvedValue(false);
    logger.warn.mockReset();
    activeConfig.set(browserProfile);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    localStorage.clear();
  });

  describe('asking the browser', () => {
    it('asks when a project of a Browser profile is opened', async () => {
      await load(CHROME).projectOpened();

      expect(persist).toHaveBeenCalledOnce();
    });

    it.each(['cloud', 'server'] as const)(
      'does not ask in a %s profile, which has a second copy',
      async type => {
        activeConfig.set({ ...browserProfile, type });
        const service = load(FIREFOX);

        await service.shelfOpened();
        await service.projectOpened();

        expect(persist).not.toHaveBeenCalled();
        expect(localStorage.getItem(PERSISTENCE_ASKED_KEY)).toBeNull();
      }
    );

    it('asks again with every project where the browser decides by itself', async () => {
      const service = load(CHROME);

      await service.projectOpened();
      await service.projectOpened();

      expect(persist).toHaveBeenCalledTimes(2);
    });

    it('lets Firefox show its question once, and only for a project', async () => {
      const service = load(FIREFOX);

      await service.shelfOpened();
      expect(persist).not.toHaveBeenCalled();

      await service.projectOpened();
      await service.projectOpened();
      await load(FIREFOX).projectOpened();
      expect(persist).toHaveBeenCalledOnce();
    });
  });

  describe('warning', () => {
    it.each([
      ['Safari', SAFARI],
      ['Firefox on an iPhone', FIREFOX_ON_IPHONE],
    ])('warns when %s says no', async (_name, userAgent) => {
      const service = load(userAgent);
      expect(service.warns()).toBe(false);

      await service.shelfOpened();

      expect(service.deletesUnvisited).toBe(true);
      expect(service.warns()).toBe(true);
    });

    it('does not warn when Safari says yes', async () => {
      persist.mockResolvedValue(true);
      const service = load(SAFARI);

      await service.shelfOpened();

      expect(service.warns()).toBe(false);
    });

    it.each([
      ['Chrome', CHROME, false],
      ['Firefox', FIREFOX, false],
      ['the installed app of Safari', SAFARI, true],
    ])('does not warn in %s', async (_name, userAgent, installed) => {
      const service = load(userAgent, { installed });

      await service.shelfOpened();
      await service.projectOpened();

      expect(service.deletesUnvisited).toBe(false);
      expect(service.warns()).toBe(false);
    });

    it('warns when Safari has nothing to ask, as over plain http', async () => {
      const service = load(SAFARI, { storage: undefined });

      await service.shelfOpened();

      expect(service.warns()).toBe(true);
    });

    it('warns when Safari fails to answer', async () => {
      persist.mockRejectedValue(new Error('no storage'));
      const service = load(SAFARI);

      await service.shelfOpened();

      expect(service.warns()).toBe(true);
      expect(logger.warn).toHaveBeenCalledOnce();
    });

    it('does not warn where a second copy exists', async () => {
      const service = load(SAFARI);
      await service.shelfOpened();

      activeConfig.set({ ...browserProfile, type: 'cloud' });
      expect(service.warns()).toBe(false);

      activeConfig.set({ ...browserProfile, migratedTo: MOVED });
      expect(service.warns()).toBe(false);
    });

    it('stays away for a month after it was closed', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime('2026-12-27T12:00:00Z');
      const service = load(SAFARI);
      await service.shelfOpened();

      service.closeWarning();
      expect(service.warns()).toBe(false);

      vi.advanceTimersByTime(STORAGE_WARNING_PAUSE_MS - 1);
      const lateInTheMonth = load(SAFARI);
      await lateInTheMonth.shelfOpened();
      expect(lateInTheMonth.warns()).toBe(false);

      vi.advanceTimersByTime(1);
      const afterIt = load(SAFARI);
      await afterIt.shelfOpened();
      expect(afterIt.warns()).toBe(true);
    });

    it('closes the warning also when nothing can be stored', async () => {
      const service = load(SAFARI);
      await service.shelfOpened();
      vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
        throw new Error('full');
      });

      service.closeWarning();

      expect(service.warns()).toBe(false);
      expect(localStorage.getItem(STORAGE_WARNING_CLOSED_KEY)).toBeNull();
    });
  });
});
