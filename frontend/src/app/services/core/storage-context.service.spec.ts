import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { environment } from '../../../environments/environment';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { addressOf } from '../local/copy-plan';
import {
  APP_CONFIG_STORAGE_KEY,
  type AppConfigV2,
  buildCloudConfigId,
  buildLocalConfigId,
  buildServerConfigId,
  cloneDatabase,
  type DatabaseRemoval,
  extractContextPrefix,
  getCloudProviderDisplayName,
  getLocalConfigDisplayName,
  isLocalOrCloudMode,
  LOCAL_CONFIG_ID,
  ProfileNotEmptyError,
  type ProjectMoveResult,
  projectTreeStateKey,
  StorageContextService,
} from './storage-context.service';

describe('StorageContextService', () => {
  let service: StorageContextService;
  let mockStorage: Record<string, string>;
  let originalLocalStorageDescriptor: PropertyDescriptor | undefined;

  /**
   * Helper to create a fresh service instance with a clean localStorage mock.
   * Call this instead of using the default `service` when you need to pre-populate storage.
   */
  function _createFreshService(): StorageContextService {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [provideZonelessChangeDetection(), StorageContextService],
    });
    return TestBed.inject(StorageContextService);
  }

  beforeEach(() => {
    // Reset mock storage to a fresh empty object
    mockStorage = {};
    originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      'localStorage'
    );

    // Mock localStorage by replacing window.localStorage
    const localStorageMock = {
      getItem: vi.fn((key: string) => mockStorage[key] ?? null),
      setItem: vi.fn((key: string, value: string) => {
        mockStorage[key] = value;
      }),
      removeItem: vi.fn((key: string) => {
        delete mockStorage[key];
      }),
      key: vi.fn((index: number) => {
        const keys = Object.keys(mockStorage);
        return keys[index] ?? null;
      }),
      get length() {
        return Object.keys(mockStorage).length;
      },
      clear: vi.fn(() => {
        mockStorage = {};
      }),
    };

    Object.defineProperty(globalThis, 'localStorage', {
      value: localStorageMock,
      writable: true,
      configurable: true,
    });

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), StorageContextService],
    });

    service = TestBed.inject(StorageContextService);
  });

  afterEach(() => {
    if (originalLocalStorageDescriptor) {
      Object.defineProperty(
        globalThis,
        'localStorage',
        originalLocalStorageDescriptor
      );
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
    vi.clearAllMocks();
  });

  describe('initialization', () => {
    it('should return null config when localStorage is empty', () => {
      expect(service.getConfig()).toBeNull();
      expect(service.getActiveConfig()).toBeNull();
      expect(service.isConfigured()).toBe(false);
    });

    it('should default to local prefix when no config exists', () => {
      expect(service.getPrefix()).toBe('local:');
    });

    it('should load v2 config from localStorage', () => {
      const v2Config: AppConfigV2 = {
        version: 2,
        activeConfigId: 'local',
        configurations: [
          {
            id: 'local',
            type: 'local',
            displayName: 'My Local',
            addedAt: '2025-01-01T00:00:00Z',
            lastUsedAt: '2025-01-01T00:00:00Z',
          },
        ],
      };
      mockStorage[APP_CONFIG_STORAGE_KEY] = JSON.stringify(v2Config);

      service.reloadConfig();

      const config = service.getConfig();
      expect(config!.version).toBe(2);
      expect(config!.configurations[0].displayName).toBe('My Local');
    });
  });

  describe('prefix generation', () => {
    it('should normalize URLs before hashing', () => {
      const hash1 = service.hashServerUrl('https://inkweld.example.com/');
      const hash2 = service.hashServerUrl('https://inkweld.example.com');
      const hash3 = service.hashServerUrl('HTTPS://INKWELD.EXAMPLE.COM');
      expect(hash1).toBe(hash2);
      expect(hash2).toBe(hash3);
    });

    it('should generate different hashes for different URLs', () => {
      const hash1 = service.hashServerUrl('https://server1.example.com');
      const hash2 = service.hashServerUrl('https://server2.example.com');
      expect(hash1).not.toBe(hash2);
    });
  });

  describe('prefixKey', () => {
    it('should prefix a key with current context', () => {
      service.addLocalConfig({ name: 'Test', username: 'test' });

      expect(service.prefixKey('inkweld-media')).toBe('local:inkweld-media');
    });

    it('should prefix with server context when in server mode', () => {
      service.addServerConfig('https://example.com');
      service.switchToConfig(service.hashServerUrl('https://example.com'));

      const key = service.prefixKey('inkweld-media');
      expect(key).toMatch(/^srv:[a-f0-9]{8}:inkweld-media$/);
    });
  });

  describe('prefixDbName', () => {
    it('should prefix database name with current context', () => {
      service.addLocalConfig({ name: 'Test', username: 'test' });

      expect(service.prefixDbName('inkweld-snapshots')).toBe(
        'local:inkweld-snapshots'
      );
    });
  });

  describe('prefixDocumentId', () => {
    it('should prefix Yjs document ID with current context', () => {
      service.addLocalConfig({ name: 'Test', username: 'test' });

      expect(service.prefixDocumentId('alice:my-novel:elements')).toBe(
        'local:alice:my-novel:elements'
      );
    });
  });

  describe('getApiBaseUrl', () => {
    it('returns the runtime-configured server URL when a server config is active', () => {
      service.addServerConfig('https://my-server.example.com/');
      expect(service.getApiBaseUrl()).toBe('https://my-server.example.com');
    });

    it('falls back to the build-time environment default in local mode', () => {
      service.addLocalConfig({ name: 'Local User', username: 'localuser' });
      expect(service.getApiBaseUrl()).toBe(environment.apiUrl);
    });
  });

  describe('configuration management', () => {
    describe('addLocalConfig', () => {
      it('should add local config as first config', () => {
        service.addLocalConfig({
          name: 'Local User',
          username: 'localuser',
        });
        const config = service.getConfigurations()[0];

        expect(config.id).toBe(LOCAL_CONFIG_ID);
        expect(config.type).toBe('local');
        expect(config.displayName).toBe('Browser');
        expect(config.userProfile?.username).toBe('localuser');
        expect(service.getConfigurations()).toHaveLength(1);
      });

      it('should keep a second Browser username as a separate profile', () => {
        service.addLocalConfig({ name: 'User 1', username: 'user1' });
        const second = service.addLocalConfig({
          name: 'User 2',
          username: 'user2',
        });

        expect(service.getConfigurations()).toHaveLength(2);
        expect(second.id).toBe(buildLocalConfigId('user2'));
        // Adding does not switch; the first profile stays active
        expect(service.getActiveConfig()?.userProfile?.username).toBe('user1');
      });
    });

    describe('addServerConfig', () => {
      it('should add server config', () => {
        const config = service.addServerConfig(
          'https://inkweld.example.com',
          'My Writing Server'
        );

        expect(config.type).toBe('server');
        expect(config.serverUrl).toBe('https://inkweld.example.com');
        expect(config.displayName).toBe('My Writing Server');
        expect(service.getConfigurations()).toHaveLength(1);
      });

      it('should use hostname as default display name', () => {
        const config = service.addServerConfig('https://inkweld.example.com');

        expect(config.displayName).toBe('inkweld.example.com');
      });

      it('should update existing server config with same URL', () => {
        service.addServerConfig('https://example.com', 'Server 1');
        service.addServerConfig('https://example.com', 'Server 2');

        expect(service.getConfigurations()).toHaveLength(1);
        expect(service.getConfigurations()[0].displayName).toBe('Server 2');
      });
    });

    describe('removeConfig', () => {
      it('should remove a configuration', () => {
        service.addLocalConfig({ name: 'Test', username: 'test' });
        service.addServerConfig('https://example.com');

        service.removeConfig(service.hashServerUrl('https://example.com'));

        expect(service.getConfigurations()).toHaveLength(1);
        expect(service.getConfigurations()[0].type).toBe('local');
      });

      it('should switch to another config when removing active config', () => {
        service.addLocalConfig({ name: 'Test', username: 'test' });
        const serverConfig = service.addServerConfig('https://example.com');
        service.switchToConfig(serverConfig.id);

        expect(service.getActiveConfig()?.id).toBe(serverConfig.id);

        service.removeConfig(serverConfig.id);

        expect(service.getActiveConfig()?.id).toBe(LOCAL_CONFIG_ID);
      });
    });

    describe('switchToConfig', () => {
      it('should switch active configuration', () => {
        service.addLocalConfig({ name: 'Test', username: 'test' });
        const serverConfig = service.addServerConfig('https://example.com');

        expect(service.getActiveConfig()?.type).toBe('local');

        service.switchToConfig(serverConfig.id);

        expect(service.getActiveConfig()?.id).toBe(serverConfig.id);
        expect(service.getActiveConfig()?.type).toBe('server');
      });

      it('should update lastUsedAt when switching', () => {
        service.addLocalConfig({ name: 'Test', username: 'test' });
        const serverConfig = service.addServerConfig('https://example.com');
        const originalLastUsed = serverConfig.lastUsedAt;

        // Wait a bit to ensure time difference
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-25T00:00:00Z'));

        service.switchToConfig(serverConfig.id);

        const updated = service.getConfigById(serverConfig.id);
        expect(updated?.lastUsedAt).not.toBe(originalLastUsed);

        vi.useRealTimers();
      });

      it('should not fail when switching to non-existent config', () => {
        service.addLocalConfig({ name: 'Test', username: 'test' });

        expect(() => service.switchToConfig('nonexistent')).not.toThrow();
        expect(service.getActiveConfig()?.id).toBe(LOCAL_CONFIG_ID);
      });
    });

    describe('updateConfigDisplayName', () => {
      it('should update display name', () => {
        service.addServerConfig('https://example.com', 'Old Name');
        const configId = service.hashServerUrl('https://example.com');

        service.updateConfigDisplayName(configId, 'New Name');

        expect(service.getConfigById(configId)?.displayName).toBe('New Name');
      });
    });

    describe('updateConfigUserProfile', () => {
      it('should update user profile', () => {
        service.addLocalConfig({ name: 'Old', username: 'old' });

        service.updateConfigUserProfile(LOCAL_CONFIG_ID, {
          name: 'New Name',
          username: 'newuser',
          avatarUrl: 'https://example.com/avatar.png',
        });

        const profile = service.getActiveConfig()?.userProfile;
        expect(profile?.name).toBe('New Name');
        expect(profile?.username).toBe('newuser');
        expect(profile?.avatarUrl).toBe('https://example.com/avatar.png');
      });
    });

    describe('clearConfigUserProfile', () => {
      it('should clear user profile from config', () => {
        service.addLocalConfig({ name: 'Test', username: 'testuser' });
        service.updateConfigUserProfile(LOCAL_CONFIG_ID, {
          name: 'Test User',
          username: 'testuser',
        });
        expect(service.getActiveConfig()?.userProfile).toBeDefined();

        service.clearConfigUserProfile(LOCAL_CONFIG_ID);

        expect(service.getActiveConfig()?.userProfile).toBeUndefined();
      });

      it('should do nothing when no config is loaded', () => {
        const freshService = _createFreshService();
        expect(() =>
          freshService.clearConfigUserProfile('non-existent-id')
        ).not.toThrow();
      });
    });

    describe('hasServerConfig', () => {
      it('should return true if server is configured', () => {
        service.addServerConfig('https://example.com');

        expect(service.hasServerConfig('https://example.com')).toBe(true);
        expect(service.hasServerConfig('https://example.com/')).toBe(true);
        expect(service.hasServerConfig('HTTPS://EXAMPLE.COM')).toBe(true);
      });

      it('should return false if server is not configured', () => {
        expect(service.hasServerConfig('https://example.com')).toBe(false);
      });

      it('should tell servers on one host apart by their path', () => {
        service.addServerConfig('https://example.com/inkweld-a');

        expect(service.hasServerConfig('https://example.com/inkweld-a/')).toBe(
          true
        );
        expect(service.hasServerConfig('https://example.com/inkweld-b')).toBe(
          false
        );
        expect(service.hasServerConfig('https://example.com')).toBe(false);
      });
    });
  });

  describe('server profile ids', () => {
    // Two hosts whose original profile ids are the same 8-character hash
    const collidingA = 'https://writers-72144.example.com';
    const collidingB = 'https://writers-85358.example.com';

    it('keeps the original id for a server that shares it with no one', () => {
      const config = service.addServerConfig('https://ink.example.com/');

      expect(config.id).toBe(service.hashServerUrl('https://ink.example.com'));
    });

    it('gives a second server on the same host its own profile', () => {
      const a = service.addServerConfig('https://example.com/inkweld-a', 'A');
      service.updateConfigUserProfile(a.id, {
        name: 'Alice',
        username: 'alice',
      });
      service.switchToConfig(a.id);
      mockStorage[`srv:${a.id}:auth_token`] = 'token-a';

      const b = service.addServerConfig('https://example.com/inkweld-b');
      const aliceOnB = service.addServerConfig(
        'https://example.com/inkweld-b',
        undefined,
        { name: 'Alice', username: 'alice' },
        { username: 'alice' }
      );

      expect(a.id).toBe(service.hashServerUrl('https://example.com'));
      expect(b.id).not.toBe(a.id);
      expect(aliceOnB.id).toBe(b.id);
      expect(service.getConfigurations()).toHaveLength(2);
      // The first server's profile, session and storage are untouched
      const first = service.getConfigById(a.id);
      expect(first?.serverUrl).toBe('https://example.com/inkweld-a');
      expect(first?.displayName).toBe('A');
      expect(first?.userProfile?.username).toBe('alice');
      expect(mockStorage[`srv:${a.id}:auth_token`]).toBe('token-a');
      expect(service.getActiveConfig()?.id).toBe(a.id);
      expect(service.getPrefixForConfig(b.id)).not.toBe(
        service.getPrefixForConfig(a.id)
      );
      expect(extractContextPrefix(`srv:${b.id}:auth_token`)).toBe(
        `srv:${b.id}:`
      );
    });

    it('gives a server whose hash collides with another server its own id', () => {
      expect(service.hashServerUrl(collidingA)).toBe(
        service.hashServerUrl(collidingB)
      );
      const a = service.addServerConfig(collidingA, 'A');
      mockStorage[`srv:${a.id}:auth_token`] = 'token-a';

      const b = service.addServerConfig(collidingB);

      expect(b.id).not.toBe(a.id);
      expect(b.id).toMatch(/^[0-9a-f]{8}$/);
      expect(service.getConfigById(a.id)?.serverUrl).toBe(collidingA);
      expect(service.getConfigById(a.id)?.displayName).toBe('A');
      expect(service.getConfigById(b.id)?.serverUrl).toBe(collidingB);
      expect(mockStorage[`srv:${a.id}:auth_token`]).toBe('token-a');
      expect(mockStorage[`srv:${b.id}:auth_token`]).toBeUndefined();
    });

    it('gives a colliding author profile its own id too', () => {
      const shared = service.addServerConfig('https://example.com/inkweld-a');
      service.updateConfigUserProfile(shared.id, {
        name: 'Alice',
        username: 'alice',
      });
      const bobOnA = service.addServerConfig(
        'https://example.com/inkweld-a',
        undefined,
        { name: 'Bob', username: 'bob' },
        { username: 'bob' }
      );
      const bobOnAAgain = service.addServerConfig(
        'https://example.com/inkweld-a',
        undefined,
        undefined,
        { username: 'bob' }
      );
      expect(bobOnAAgain.id).toBe(bobOnA.id);

      // Bob on the second server would get the same user-specific id
      const bobOnB = service.addServerConfig(
        'https://example.com/inkweld-b',
        undefined,
        { name: 'Bob', username: 'bob' },
        { username: 'bob' }
      );
      service.addServerConfig('https://example.com/inkweld-b', undefined, {
        name: 'Carol',
        username: 'carol',
      });
      const bobOnBAgain = service.addServerConfig(
        'https://example.com/inkweld-b',
        undefined,
        undefined,
        { username: 'BOB' }
      );

      expect(bobOnA.id).toBe(buildServerConfigId(shared.id, 'bob'));
      expect(bobOnB.id).not.toBe(bobOnA.id);
      expect(bobOnBAgain.id).toBe(bobOnB.id);
      expect(service.getConfigById(bobOnA.id)?.serverUrl).toBe(
        'https://example.com/inkweld-a'
      );
      expect(service.getConfigById(bobOnB.id)?.serverUrl).toBe(
        'https://example.com/inkweld-b'
      );
    });

    it('maps the same server back to its profile when it is added again', () => {
      const a = service.addServerConfig(collidingA);
      const b = service.addServerConfig(collidingB, 'B');

      expect(service.addServerConfig(`${collidingB}/`).id).toBe(b.id);
      expect(service.addServerConfig(collidingB.toUpperCase()).id).toBe(b.id);
      // Even once the id it could not have is free again
      service.removeConfig(a.id);
      expect(service.addServerConfig(collidingB).id).toBe(b.id);
      expect(service.getConfigurations()).toHaveLength(1);
    });

    it('keeps the ids of profiles that are already stored', () => {
      const ingressUrl = 'http://ha.local:8123/api/hassio_ingress/abc123';
      const storedId = service.hashServerUrl(ingressUrl);
      const stored: AppConfigV2 = {
        version: 2,
        activeConfigId: storedId,
        configurations: [
          {
            id: storedId,
            type: 'server',
            serverUrl: ingressUrl,
            displayName: 'Home Assistant',
            userProfile: { name: 'Alice', username: 'alice' },
            addedAt: '2025-01-01T00:00:00Z',
            lastUsedAt: '2025-01-01T00:00:00Z',
          },
          {
            id: buildServerConfigId(storedId, 'bob'),
            type: 'server',
            serverUrl: ingressUrl,
            displayName: 'Home Assistant',
            userProfile: { name: 'Bob', username: 'bob' },
            addedAt: '2025-01-01T00:00:00Z',
            lastUsedAt: '2025-01-01T00:00:00Z',
          },
        ],
      };
      mockStorage[APP_CONFIG_STORAGE_KEY] = JSON.stringify(stored);
      service.reloadConfig();

      expect(service.addServerConfig(ingressUrl, 'Home Assistant').id).toBe(
        storedId
      );
      expect(
        service.addServerConfig(ingressUrl, undefined, undefined, {
          username: 'Bob',
        }).id
      ).toBe(buildServerConfigId(storedId, 'bob'));
      expect(service.getConfigurations().map(c => c.id)).toEqual([
        storedId,
        buildServerConfigId(storedId, 'bob'),
      ]);
    });

    it('forks a login on a path-prefixed server within that server', () => {
      const a = service.addServerConfig('https://example.com/inkweld-a', 'A', {
        name: 'Alice',
        username: 'alice',
      });
      const b = service.addServerConfig('https://example.com/inkweld-b', 'B', {
        name: 'Alice',
        username: 'alice',
      });
      service.switchToConfig(b.id);

      const forked = service.adoptServerLogin({ name: 'Bob', username: 'bob' });

      expect(forked.forkedFrom).toBe(b.id);
      expect(forked.config.serverUrl).toBe('https://example.com/inkweld-b');
      expect(forked.config.id).not.toBe(a.id);
      expect(service.getConfigById(a.id)?.userProfile?.username).toBe('alice');
      expect(service.getConfigById(a.id)?.serverUrl).toBe(
        'https://example.com/inkweld-a'
      );
    });

    it('treats a server whose path changed as a new server', () => {
      // A Home Assistant app reinstalled under a new ingress path
      const before = 'http://ha.local:8123/api/hassio_ingress/first';
      const after = 'http://ha.local:8123/api/hassio_ingress/second';
      const old = service.addServerConfig(before, 'Home Assistant', {
        name: 'Alice',
        username: 'alice',
      });
      const oldBob = service.addServerConfig(
        before,
        'Home Assistant',
        { name: 'Bob', username: 'bob' },
        { username: 'bob' }
      );
      mockStorage[`srv:${old.id}:auth_token`] = 'token-before';

      const fresh = service.addServerConfig(after, 'Home Assistant');

      expect(fresh.id).not.toBe(old.id);
      expect(fresh.id).not.toBe(oldBob.id);
      expect(fresh.userProfile).toBeUndefined();
      // The old profiles keep their ids, storage and session
      expect(service.getConfigById(old.id)).toEqual(
        expect.objectContaining({
          serverUrl: before,
          userProfile: { name: 'Alice', username: 'alice' },
        })
      );
      expect(service.getConfigById(oldBob.id)?.serverUrl).toBe(before);
      expect(mockStorage[`srv:${old.id}:auth_token`]).toBe('token-before');
      expect(service.getConfigurations()).toHaveLength(3);
    });
  });

  describe('helper methods', () => {
    describe('getMode', () => {
      it('should return "local" for local mode', () => {
        service.addLocalConfig({ name: 'Test', username: 'test' });
        expect(service.getMode()).toBe('local');
      });

      it('should return "server" for server mode', () => {
        const config = service.addServerConfig('https://example.com');
        service.switchToConfig(config.id);
        expect(service.getMode()).toBe('server');
      });

      it('should default to "local" when no config', () => {
        expect(service.getMode()).toBe('local');
      });
    });

    describe('getServerUrl', () => {
      it('should return undefined for local mode', () => {
        service.addLocalConfig({ name: 'Test', username: 'test' });
        expect(service.getServerUrl()).toBeUndefined();
      });

      it('should return server URL for server mode', () => {
        const config = service.addServerConfig('https://example.com');
        service.switchToConfig(config.id);
        expect(service.getServerUrl()).toBe('https://example.com');
      });
    });

    describe('getWebSocketUrl', () => {
      it('should return undefined for local mode', () => {
        service.addLocalConfig({ name: 'Test', username: 'test' });
        expect(service.getWebSocketUrl()).toBeUndefined();
      });

      it.each([
        ['https://example.com', 'wss://example.com'],
        ['http://localhost:8333', 'ws://localhost:8333'],
        [
          'https://ha.local:8123/api/hassio_ingress/abc/',
          'wss://ha.local:8123/api/hassio_ingress/abc',
        ],
      ])('maps server %s to %s', (serverUrl, expected) => {
        const config = service.addServerConfig(serverUrl);
        service.switchToConfig(config.id);
        expect(service.getWebSocketUrl()).toBe(expected);
      });
    });
  });

  describe('clearConfig', () => {
    it('should remove config from localStorage', () => {
      service.addLocalConfig({ name: 'Test', username: 'test' });
      expect(mockStorage[APP_CONFIG_STORAGE_KEY]).toBeDefined();

      service.clearConfig();

      expect(mockStorage[APP_CONFIG_STORAGE_KEY]).toBeUndefined();
      expect(service.getConfig()).toBeNull();
    });
  });

  describe('computed signals', () => {
    it('should update isConfigured when config changes', () => {
      expect(service.isConfigured()).toBe(false);

      service.addLocalConfig({ name: 'Test', username: 'test' });

      expect(service.isConfigured()).toBe(true);
    });

    it('should update isLocalMode when switching configs', () => {
      service.addLocalConfig({ name: 'Test', username: 'test' });
      const serverConfig = service.addServerConfig('https://example.com');

      expect(service.isLocalMode()).toBe(true);

      service.switchToConfig(serverConfig.id);

      expect(service.isLocalMode()).toBe(false);
    });

    it('should update prefix when switching configs', () => {
      service.addLocalConfig({ name: 'Test', username: 'test' });
      const serverConfig = service.addServerConfig('https://example.com');

      expect(service.prefix()).toBe('local:');

      service.switchToConfig(serverConfig.id);

      expect(service.prefix()).toMatch(/^srv:[a-f0-9]{8}:$/);
    });
  });

  describe('listLocalStorageKeysForContext', () => {
    it('should list keys for a specific context', () => {
      mockStorage['local:inkweld-projects'] = 'test1';
      mockStorage['local:inkweld-user'] = 'test2';
      mockStorage['srv:abc12345:inkweld-projects'] = 'test3';
      mockStorage['other-key'] = 'test4';

      const localKeys = service.listLocalStorageKeysForContext(LOCAL_CONFIG_ID);

      expect(localKeys).toHaveLength(2);
      expect(localKeys).toContain('local:inkweld-projects');
      expect(localKeys).toContain('local:inkweld-user');
    });
  });

  describe('multiple profiles per kind', () => {
    it('gives a second Browser username its own id and prefix', () => {
      const first = service.addLocalConfig({
        name: 'A',
        username: 'testuserA',
      });
      const second = service.addLocalConfig({
        name: 'B',
        username: 'testuserB',
      });
      const firstAgain = service.addLocalConfig({
        name: 'A renamed',
        username: 'TestUserA',
      });

      expect(first.id).toBe(LOCAL_CONFIG_ID);
      expect(second.id).toBe(buildLocalConfigId('testuserB'));
      expect(second.id.startsWith('local-')).toBe(true);
      expect(firstAgain.id).toBe(LOCAL_CONFIG_ID);
      expect(firstAgain.userProfile?.name).toBe('A renamed');
      expect(
        service.getConfigurations().filter(c => c.type === 'local')
      ).toHaveLength(2);
      expect(service.getPrefixForConfig(second.id)).toBe(`${second.id}:`);
      expect(extractContextPrefix(`${second.id}:inkweld-media`)).toBe(
        `${second.id}:`
      );
    });

    it('keeps one server profile per author on the same server', () => {
      const url = 'https://ink.example.com';
      const shared = service.addServerConfig(url, 'Ink');
      // First login claims the unbound profile
      const alice = service.addServerConfig(url, undefined, undefined, {
        username: 'alice',
      });
      service.updateConfigUserProfile(alice.id, {
        name: 'Alice',
        username: 'alice',
      });
      // Second author gets a separate profile
      const bob = service.addServerConfig(url, undefined, undefined, {
        username: 'bob',
      });
      const aliceAgain = service.addServerConfig(url, undefined, undefined, {
        username: 'Alice',
      });

      expect(alice.id).toBe(shared.id);
      expect(bob.id).toBe(buildServerConfigId(shared.id, 'bob'));
      expect(bob.id).not.toBe(shared.id);
      expect(aliceAgain.id).toBe(shared.id);
      expect(service.getPrefixForConfig(bob.id)).toBe(`srv:${bob.id}:`);
      expect(extractContextPrefix(`srv:${bob.id}:auth_token`)).toBe(
        `srv:${bob.id}:`
      );
    });

    it('adoptServerLogin binds in place for the same or no user, forks for another', () => {
      const url = 'https://ink.example.com';
      const shared = service.addServerConfig(url, 'Ink');
      service.switchToConfig(shared.id);

      const first = service.adoptServerLogin({
        name: 'Alice',
        username: 'alice',
      });
      expect(first.forkedFrom).toBeNull();
      expect(first.config.id).toBe(shared.id);

      const same = service.adoptServerLogin({
        name: 'Alice B',
        username: 'ALICE',
      });
      expect(same.forkedFrom).toBeNull();
      expect(service.getConfigById(shared.id)?.userProfile?.name).toBe(
        'Alice B'
      );

      const forked = service.adoptServerLogin({ name: 'Bob', username: 'bob' });
      expect(forked.forkedFrom).toBe(shared.id);
      expect(forked.config.id).toBe(buildServerConfigId(shared.id, 'bob'));
      expect(forked.config.displayName).toBe('Ink');
      expect(service.getActiveConfig()?.id).toBe(forked.config.id);
      // Alice's profile is untouched by Bob's fork (her last login wrote the
      // username as typed, matched case-insensitively)
      expect(service.getConfigById(shared.id)?.userProfile?.username).toBe(
        'ALICE'
      );
    });

    it('gives a second author on one cloud account a separate profile', () => {
      const first = service.addCloudConfig({
        provider: 'dropbox',
        accountId: 'dbid:1',
        userProfile: { name: 'A', username: 'alice' },
      });
      const second = service.addCloudConfig({
        provider: 'dropbox',
        accountId: 'dbid:1',
        userProfile: { name: 'B', username: 'bob' },
      });
      const firstAgain = service.addCloudConfig({
        provider: 'dropbox',
        accountId: 'dbid:1',
        userProfile: { name: 'Alice!', username: 'ALICE' },
      });
      const otherAccount = service.addCloudConfig({
        provider: 'dropbox',
        accountId: 'dbid:2',
        userProfile: { name: 'A', username: 'alice' },
      });

      expect(first.id).toBe(buildCloudConfigId('dropbox', 'dbid:1'));
      expect(second.id).toBe(buildCloudConfigId('dropbox', 'dbid:1', 'bob'));
      expect(firstAgain.id).toBe(first.id);
      expect(firstAgain.userProfile?.name).toBe('Alice!');
      expect(otherAccount.id).toBe(buildCloudConfigId('dropbox', 'dbid:2'));
      expect(extractContextPrefix(`${second.id}:inkweld-media`)).toBe(
        `${second.id}:`
      );
      expect(service.getPrefixForConfig(second.id)).toBe(`${second.id}:`);
    });

    it('adoptServerLogin refuses outside a server profile', () => {
      service.addLocalConfig({ name: 'A', username: 'a' });
      expect(() =>
        service.adoptServerLogin({ name: 'A', username: 'a' })
      ).toThrow();
    });
  });

  describe('cloneContextData', () => {
    const TARGET = buildCloudConfigId('dropbox', 'dbid:1');
    const TO = `${TARGET}:`;
    const NOTE = `${TO}inkweld-unfinished-copy`;
    /** After a failed copy the note stays, in case something else did */
    const CLEARED = { 'inkweld-unfinished-copy': '' };

    // A fresh factory per test, as for renameProjectInContext below
    beforeEach(() => {
      vi.stubGlobal('indexedDB', new IDBFactory());
      service.addLocalConfig({ name: 'Ann', username: 'ann' });
    });
    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    type Entry = [key: string | null, value: unknown];

    const done = <T>(request: IDBRequest<T>): Promise<T> =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('failed'));
      });

    /** Fill one store of a database, creating both the way the app does */
    async function fill(
      name: string,
      store: string,
      entries: Entry[],
      options?: IDBObjectStoreParameters
    ): Promise<void> {
      const opening = indexedDB.open(name, 1);
      opening.onupgradeneeded = () => {
        opening.result.createObjectStore(store, options);
      };
      const db = await done(opening);
      const objects = db.transaction(store, 'readwrite').objectStore(store);
      await Promise.all(
        entries.map(([key, value]) =>
          done(objects.put(value, key ?? undefined))
        )
      );
      db.close();
    }
    const doc = (name: string, ...updates: string[]): Promise<void> =>
      fill(
        name,
        'updates',
        updates.map((text): Entry => [null, text]),
        { autoIncrement: true }
      );
    const media = (prefix: string, ...ids: string[]): Promise<void> =>
      fill(
        `${prefix}inkweld-media`,
        'media',
        ids.map((id): Entry => [null, { id, blob: `picture ${id}` }]),
        { keyPath: 'id' }
      );
    const list = (...projects: object[]): void => {
      mockStorage['local:inkweld-local-projects'] = JSON.stringify(projects);
    };

    /** Everything stored under a prefix: databases with records, and keys */
    async function stored(prefix: string): Promise<Record<string, unknown>> {
      const out: Record<string, unknown> = {};
      for (const { name = '' } of await indexedDB.databases()) {
        if (!name.startsWith(prefix)) continue;
        const db = await done(indexedDB.open(name));
        for (const store of Array.from(db.objectStoreNames)) {
          const objects = db.transaction(store).objectStore(store);
          const [keys, values] = await Promise.all([
            done(objects.getAllKeys()),
            done(objects.getAll()),
          ]);
          out[name.slice(prefix.length)] = Object.fromEntries(
            keys.map((key, i) => [key as string, values[i] as unknown])
          );
        }
        db.close();
      }
      for (const [key, value] of Object.entries(mockStorage)) {
        if (key.startsWith(prefix)) out[key.slice(prefix.length)] = value;
      }
      return out;
    }

    /** A profile with a finished book, and one that was deleted long ago */
    async function fillBrowserProfile(): Promise<void> {
      list({ username: 'ann', slug: 'novel', title: 'Novel' });
      mockStorage['local:userSettings'] = '{"theme":"dark"}';
      mockStorage['local:ann/novel:published-files'] = '["f1"]';
      mockStorage['local:inkweld-tree-state:ann/novel'] = '{"open":["a"]}';
      await doc('local:ann:novel:elements', 'tree');
      await doc('local:ann:novel:chapter', 'one', 'two');
      await doc('local:worldbuilding:ann:novel:hero', 'brave');
      await media('local:', 'ann/novel:cover', 'ann/old:cover');
      const version = (slug: string): Entry => [
        null,
        {
          id: `ann/${slug}:ann:${slug}:chapter:v1`,
          projectKey: `ann/${slug}`,
          documentId: `ann:${slug}:chapter`,
          text: `version of ${slug}`,
        },
      ];
      await fill(
        'local:inkweld-snapshots',
        'snapshots',
        [version('novel'), version('old')],
        { keyPath: 'id' }
      );
      await fill('local:documentCache', 'openedDocuments', [
        ['ann/novel/documents/tabs', [{ id: 'chapter' }]],
        ['ann/old/documents/tabs', [{ id: 'chapter' }]],
      ]);

      mockStorage['local:ann/old:published-files'] = '["f0"]';
      mockStorage['local:inkweld-tree-state:ann/old'] = '{"open":["b"]}';
      mockStorage['local:inkweld-migrated-projects'] = '[{"originalSlug":"x"}]';
      await doc('local:ann:old:elements', 'old tree');
      await doc('local:worldbuilding:ann:old:hero', 'old hero');
      await fill(
        'local:inkweld-sync',
        'tombstones',
        [[null, { projectKey: 'ann/old', deletedAt: '2026-01-01' }]],
        { keyPath: 'projectKey' }
      );
      await fill(
        'local:inkweld-activations',
        'activations',
        [[null, { projectKey: 'ann/old' }]],
        { keyPath: 'projectKey' }
      );
      await fill('local:projectCache', 'projects', [['ann/old', {}]]);
    }

    it('copies the listed projects and nothing a deleted one left behind', async () => {
      await fillBrowserProfile();
      const before = await stored('local:');

      const result = await service.cloneContextData(LOCAL_CONFIG_ID, TARGET);

      const {
        'inkweld-local-projects': projects,
        'inkweld-activations': activations,
        ...content
      } = await stored(TO);
      expect(content).toEqual({
        userSettings: '{"theme":"dark"}',
        'ann/novel:published-files': '["f1"]',
        'inkweld-tree-state:ann/novel': '{"open":["a"]}',
        'ann:novel:elements': { 1: 'tree' },
        'ann:novel:chapter': { 1: 'one', 2: 'two' },
        'worldbuilding:ann:novel:hero': { 1: 'brave' },
        'inkweld-media': {
          'ann/novel:cover': {
            id: 'ann/novel:cover',
            blob: 'picture ann/novel:cover',
          },
        },
        'inkweld-snapshots': {
          'ann/novel:ann:novel:chapter:v1': {
            id: 'ann/novel:ann:novel:chapter:v1',
            projectKey: 'ann/novel',
            documentId: 'ann:novel:chapter',
            text: 'version of novel',
          },
        },
        documentCache: { 'ann/novel/documents/tabs': [{ id: 'chapter' }] },
        // Gone once the profile is added
        'inkweld-unfinished-copy': expect.any(String) as string,
      });
      expect(JSON.parse(projects as string)).toEqual([
        {
          username: 'ann',
          slug: 'novel',
          title: 'Novel',
          updatedDate: expect.any(String) as string,
        },
      ]);
      expect(Object.keys(activations as object)).toEqual(['ann/novel']);
      expect(result).toEqual({
        databases: 6,
        localStorageKeys: 3,
        projectCount: 1,
      });
      expect(await stored('local:')).toEqual(before);
    });

    it('gives a project its new address in everything it stores', async () => {
      await fillBrowserProfile();
      list(
        { username: 'ann', slug: 'novel' },
        { username: 'ann', slug: 'novel-2' }
      );
      await doc('local:ann:novel-2:elements', 'the other tree');

      await service.cloneContextData(LOCAL_CONFIG_ID, TARGET, ({ slug }) => ({
        username: 'Ann',
        slug: slug === 'novel' ? 'novel-3' : slug,
      }));

      const copy = await stored(TO);
      expect(Object.keys(copy).filter(k => /novel/.test(k))).toEqual([
        'Ann:novel-3:elements',
        'Ann:novel-3:chapter',
        'worldbuilding:Ann:novel-3:hero',
        'Ann:novel-2:elements',
        'Ann/novel-3:published-files',
        'inkweld-tree-state:Ann/novel-3',
      ]);
      expect(copy['Ann:novel-2:elements']).toEqual({ 1: 'the other tree' });
      expect(Object.keys(copy['inkweld-media'] as object)).toEqual([
        'Ann/novel-3:cover',
      ]);
      // A chapter finds its versions by this id, which names the chapter
      expect(copy['inkweld-snapshots']).toEqual({
        'Ann/novel-3:Ann:novel-3:chapter:v1': {
          id: 'Ann/novel-3:Ann:novel-3:chapter:v1',
          projectKey: 'Ann/novel-3',
          documentId: 'Ann:novel-3:chapter',
          text: 'version of novel',
        },
      });
      expect(copy['documentCache']).toEqual({
        'Ann/novel-3/documents/tabs': [{ id: 'chapter' }],
      });
      expect(Object.keys(copy['inkweld-activations'] as object)).toEqual([
        'Ann/novel-2',
        'Ann/novel-3',
      ]);
    });

    it("copies the author's own picture", async () => {
      await media('local:', 'ann/_user:avatar', 'bob/_user:avatar');

      await service.cloneContextData(LOCAL_CONFIG_ID, TARGET, ({ slug }) => ({
        username: 'annie',
        slug,
      }));

      expect((await stored(TO))['inkweld-media']).toEqual({
        'annie/_user:avatar': {
          id: 'annie/_user:avatar',
          blob: 'picture ann/_user:avatar',
        },
      });
    });

    it('dates the copies now, in the order they had', async () => {
      list(
        { username: 'ann', slug: 'old', updatedDate: '2025-01-01T00:00:00Z' },
        { username: 'ann', slug: 'new', updatedDate: '2026-01-01T00:00:00Z' }
      );
      const before = new Date(Date.now() - 1000).toISOString();

      await service.cloneContextData(LOCAL_CONFIG_ID, TARGET);

      const [old, recent] = JSON.parse(
        mockStorage[`${TO}inkweld-local-projects`]
      ) as { updatedDate: string }[];
      expect(old.updatedDate > before).toBe(true);
      expect(recent.updatedDate > old.updatedDate).toBe(true);
    });

    it('refuses two projects that would get the same address', async () => {
      list(
        { username: 'ann', slug: 'novel' },
        { username: 'bo', slug: 'novel' }
      );

      await expect(
        service.cloneContextData(LOCAL_CONFIG_ID, TARGET, ({ slug }) => ({
          username: 'ann',
          slug,
        }))
      ).rejects.toThrow('same address');
    });

    it('leaves alone what an earlier profile left behind', async () => {
      await fillBrowserProfile();
      await doc(`${TO}ann:novel:chapter`, 'written elsewhere');
      const before = await stored(TO);

      await expect(
        service.cloneContextData(LOCAL_CONFIG_ID, TARGET)
      ).rejects.toThrow(ProfileNotEmptyError);

      expect(await stored(TO)).toEqual(before);
    });

    it('fills in databases that are there but empty', async () => {
      await fillBrowserProfile();
      await media(TO);
      await doc(`${TO}ann:novel:chapter`);

      await service.cloneContextData(LOCAL_CONFIG_ID, TARGET);

      const copy = await stored(TO);
      expect(copy['ann:novel:chapter']).toEqual({ 1: 'one', 2: 'two' });
      expect(Object.keys(copy['inkweld-media'] as object)).toHaveLength(1);
    });

    it('refuses a profile, also one that another window has just added', async () => {
      await fillBrowserProfile();
      const own = mockStorage[APP_CONFIG_STORAGE_KEY];
      service.addCloudConfig({ provider: 'dropbox', accountId: 'dbid:1' });
      const both = mockStorage[APP_CONFIG_STORAGE_KEY];

      await expect(
        service.cloneContextData(LOCAL_CONFIG_ID, TARGET)
      ).rejects.toThrow(ProfileNotEmptyError);

      mockStorage[APP_CONFIG_STORAGE_KEY] = own;
      service.reloadConfig();
      vi.spyOn(indexedDB, 'databases').mockImplementationOnce(() => {
        mockStorage[APP_CONFIG_STORAGE_KEY] = both;
        return Promise.resolve([]);
      });
      await expect(
        service.cloneContextData(LOCAL_CONFIG_ID, TARGET)
      ).rejects.toThrow(ProfileNotEmptyError);
      expect(await stored(TO)).toEqual({});
    });

    it('starts over after a copy that was cut off', async () => {
      await fillBrowserProfile();
      const databases = vi
        .spyOn(indexedDB, 'databases')
        .mockResolvedValueOnce([])
        .mockImplementationOnce(() => new Promise(() => {}));
      void service.cloneContextData(LOCAL_CONFIG_ID, TARGET);
      await vi.waitFor(() => expect(databases).toHaveBeenCalledTimes(2));
      databases.mockRestore();
      await media(TO, 'ann/novel:half');
      expect(mockStorage[`${TO}userSettings`]).toBeDefined();

      await service.cloneContextData(LOCAL_CONFIG_ID, TARGET);

      expect((await stored(TO))['inkweld-media']).toEqual({
        'ann/novel:cover': {
          id: 'ann/novel:cover',
          blob: 'picture ann/novel:cover',
        },
      });
    });

    /** Let `instead` stand in for the write of the record with this text */
    function onWriteOf(
      text: string,
      instead: (store: IDBObjectStore) => void
    ): void {
      const put = IDBObjectStore.prototype.put;
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<IDBObjectStore['put']>
      ) {
        if (args[0] !== text) return put.apply(this, args);
        instead(this);
        return this.count() as IDBRequest<IDBValidKey>;
      });
    }

    it('removes the copy again when there is no room for all of it', async () => {
      await fillBrowserProfile();
      const before = await stored('local:');
      onWriteOf('two', () => {
        throw new DOMException('full', 'QuotaExceededError');
      });

      await expect(
        service.cloneContextData(LOCAL_CONFIG_ID, TARGET)
      ).rejects.toMatchObject({ name: 'QuotaExceededError' });

      expect(await stored(TO)).toEqual(CLEARED);
      vi.restoreAllMocks();
      expect(await stored('local:')).toEqual(before);
    });

    it('says why a record could not be written', async () => {
      await fillBrowserProfile();
      onWriteOf('two', store => store.add('two', 1));

      await expect(
        service.cloneContextData(LOCAL_CONFIG_ID, TARGET)
      ).rejects.toMatchObject({ name: 'ConstraintError' });

      expect(await stored(TO)).toEqual(CLEARED);
    });

    it('does not wait for ever when the last record has no room', async () => {
      await fillBrowserProfile();
      const put = IDBObjectStore.prototype.put;
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<IDBObjectStore['put']>
      ) {
        const request = put.apply(this, args);
        if (this.name === 'activations') {
          request.onsuccess = () => this.transaction.abort();
        }
        return request;
      });

      await expect(
        service.cloneContextData(LOCAL_CONFIG_ID, TARGET)
      ).rejects.toThrow('Activation');

      expect(await stored(TO)).toEqual(CLEARED);
    });

    it('notices when a record has not arrived', async () => {
      await fillBrowserProfile();
      onWriteOf('two', () => {});

      await expect(
        service.cloneContextData(LOCAL_CONFIG_ID, TARGET)
      ).rejects.toThrow('ann:novel:chapter');

      expect(await stored(TO)).toEqual(CLEARED);
    });

    it('fails when a project is added or deleted meanwhile', async () => {
      await fillBrowserProfile();
      onWriteOf('two', store => {
        list({ username: 'ann', slug: 'other' });
        store.add('two', 2);
      });

      await expect(
        service.cloneContextData(LOCAL_CONFIG_ID, TARGET)
      ).rejects.toThrow('Something changed');

      expect(await stored(TO)).toEqual(CLEARED);
    });

    it('leaves a profile alone that another window adds meanwhile', async () => {
      await fillBrowserProfile();
      const own = mockStorage[APP_CONFIG_STORAGE_KEY];
      service.addCloudConfig({ provider: 'dropbox', accountId: 'dbid:1' });
      const both = mockStorage[APP_CONFIG_STORAGE_KEY];
      mockStorage[APP_CONFIG_STORAGE_KEY] = own;
      service.reloadConfig();
      onWriteOf('two', store => {
        mockStorage[APP_CONFIG_STORAGE_KEY] = both;
        store.add('two', 2);
      });

      await expect(
        service.cloneContextData(LOCAL_CONFIG_ID, TARGET)
      ).rejects.toThrow('Something changed');

      expect((await stored(TO))['ann:novel:chapter']).toBeDefined();
    });

    it('touches nothing when the browser cannot list its databases', async () => {
      await fillBrowserProfile();
      mockStorage[`${TO}userSettings`] = 'left behind';
      vi.spyOn(indexedDB, 'databases').mockRejectedValue(new Error('no list'));

      await expect(
        service.cloneContextData(LOCAL_CONFIG_ID, TARGET)
      ).rejects.toThrow('no list');

      expect(mockStorage[`${TO}userSettings`]).toBe('left behind');
      expect(mockStorage[NOTE]).toBeUndefined();
    });

    it('gives way to another window that starts the same copy', async () => {
      list({ username: 'ann', slug: 'novel' });
      await doc('local:ann:novel:chapter', 'one');
      onWriteOf('one', () => {
        mockStorage[NOTE] = 'the other window';
        mockStorage[`${TO}inkweld-local-projects`] = 'its list';
      });

      await expect(
        service.cloneContextData(LOCAL_CONFIG_ID, TARGET)
      ).rejects.toThrow('Another window');

      // Neither cleared nor written over: that is the other window's work now
      expect(mockStorage[NOTE]).toBe('the other window');
      expect(mockStorage[`${TO}inkweld-local-projects`]).toBe('its list');
    });

    it('clears at the next try what the browser could not delete', async () => {
      await fillBrowserProfile();
      onWriteOf('two', () => {
        // From here on the page is cut off from its databases
        vi.spyOn(indexedDB, 'databases').mockResolvedValue([]);
        throw new Error('Connection lost');
      });
      await expect(
        service.cloneContextData(LOCAL_CONFIG_ID, TARGET)
      ).rejects.toThrow();
      vi.restoreAllMocks();
      const names = (await indexedDB.databases()).map(db => db.name ?? '');
      expect(names.some(name => name.startsWith(TO))).toBe(true);
      expect(mockStorage[NOTE]).toBe('');

      await expect(
        service.cloneContextData(LOCAL_CONFIG_ID, TARGET)
      ).resolves.toMatchObject({ projectCount: 1 });
    });

    it('does not list a note that is left alone as data to clean up', async () => {
      mockStorage[NOTE] = '';
      expect(await service.findOrphanedData()).toEqual([]);

      await doc(`${TO}ann:novel:chapter`, 'one');
      expect(await service.findOrphanedData()).toEqual([
        {
          prefix: TO,
          databases: [`${TO}ann:novel:chapter`],
          localStorageKeys: [],
        },
      ]);
    });

    it('never clears what a profile holds', async () => {
      await fillBrowserProfile();
      await service.cloneContextData(LOCAL_CONFIG_ID, TARGET);
      mockStorage[NOTE] = 'left by an older version';
      const own = mockStorage[APP_CONFIG_STORAGE_KEY];
      service.addCloudConfig({ provider: 'dropbox', accountId: 'dbid:1' });
      const copy = await stored(TO);
      expect(copy['ann:novel:chapter']).toBeDefined();
      expect(copy).not.toHaveProperty('inkweld-unfinished-copy');

      mockStorage[NOTE] = 'left by an older version';
      await service.discardUnfinishedCopy(TARGET);
      delete mockStorage[NOTE];
      expect(await stored(TO)).toEqual(copy);

      // Nor when the profile is missing from the list for some reason
      mockStorage[APP_CONFIG_STORAGE_KEY] = own;
      service.reloadConfig();
      await service.discardUnfinishedCopy(TARGET);
      expect(await stored(TO)).toEqual(copy);
    });
  });

  describe('cloneDatabase', () => {
    function open(
      name: string,
      version: number,
      setup: (db: IDBDatabase) => void
    ): Promise<IDBDatabase> {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open(name, version);
        req.onupgradeneeded = () => setup(req.result);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('open failed'));
      });
    }
    function yStores(db: IDBDatabase): void {
      db.createObjectStore('updates', { autoIncrement: true });
      db.createObjectStore('custom');
    }
    function write(
      db: IDBDatabase,
      store: string,
      entries: { value: unknown; key?: IDBValidKey }[]
    ): Promise<void> {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        for (const { value, key } of entries) {
          if (key === undefined) tx.objectStore(store).put(value);
          else tx.objectStore(store).put(value, key);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('write failed'));
      });
    }
    function readAll(name: string, store: string): Promise<unknown[]> {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open(name);
        req.onsuccess = () => {
          const db = req.result;
          const all = db
            .transaction(store, 'readonly')
            .objectStore(store)
            .getAll();
          all.onsuccess = () => {
            db.close();
            resolve(all.result);
          };
          all.onerror = () => reject(all.error ?? new Error('read failed'));
        };
        req.onerror = () => reject(req.error ?? new Error('open failed'));
      });
    }
    function drop(name: string): Promise<void> {
      return new Promise(resolve => {
        const req = indexedDB.deleteDatabase(name);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    }

    it('merges into an existing target instead of overwriting its records', async () => {
      const src = await open('clone-merge-src', 1, yStores);
      await write(src, 'updates', [
        { value: new Uint8Array([1]) },
        { value: new Uint8Array([2]) },
      ]);
      await write(src, 'custom', [
        { value: 'source', key: 'shared' },
        { value: 'only-source', key: 'extra' },
      ]);
      src.close();
      // The target already has its own edit under key 1
      const dst = await open('clone-merge-dst', 1, yStores);
      await write(dst, 'updates', [{ value: new Uint8Array([7]) }]);
      await write(dst, 'custom', [{ value: 'target', key: 'shared' }]);
      dst.close();

      await cloneDatabase('clone-merge-src', 'clone-merge-dst');

      const updates = (await readAll('clone-merge-dst', 'updates')).map(u =>
        Array.from(u as Uint8Array)
      );
      expect(updates).toEqual([[7], [1], [2]]);
      expect((await readAll('clone-merge-dst', 'custom')).sort()).toEqual([
        'only-source',
        'target',
      ]);

      await drop('clone-merge-src');
      await drop('clone-merge-dst');
    });

    it('adds stores an existing target lacks', async () => {
      const src = await open('clone-stores-src', 1, yStores);
      await write(src, 'updates', [{ value: new Uint8Array([3]) }]);
      src.close();
      const dst = await open('clone-stores-dst', 1, db => {
        db.createObjectStore('custom');
      });
      dst.close();

      await cloneDatabase('clone-stores-src', 'clone-stores-dst');

      const updates = await readAll('clone-stores-dst', 'updates');
      expect(updates.map(u => Array.from(u as Uint8Array))).toEqual([[3]]);

      await drop('clone-stores-src');
      await drop('clone-stores-dst');
    });

    it('fails for a source that is gone, and creates neither', async () => {
      await expect(
        cloneDatabase('clone-gone-src', 'clone-gone-tgt')
      ).rejects.toThrow('clone-gone-src is gone');

      const names = (await indexedDB.databases()).map(d => d.name);
      expect(names).not.toContain('clone-gone-src');
      expect(names).not.toContain('clone-gone-tgt');
    });

    it('creates a missing target at the source version', async () => {
      const src = await open('clone-new-src', 3, yStores);
      src.close();

      await cloneDatabase('clone-new-src', 'clone-new-dst');

      const dst = await open('clone-new-dst', 3, () => {
        throw new Error('should not upgrade');
      });
      expect(dst.version).toBe(3);
      expect(Array.from(dst.objectStoreNames).sort()).toEqual([
        'custom',
        'updates',
      ]);
      dst.close();

      await drop('clone-new-src');
      await drop('clone-new-dst');
    });
  });

  describe('moveProjectInContext', () => {
    // A fresh factory per test: specs share fake-indexeddb (isolate: false),
    // and a connection another spec file left open would block the drops
    // below, stalling every later open of that database.
    beforeEach(() => {
      vi.stubGlobal('indexedDB', new IDBFactory());
    });

    function move(from: string, to: string): Promise<ProjectMoveResult> {
      return service.moveProjectInContext(
        LOCAL_CONFIG_ID,
        addressOf(from),
        addressOf(to)
      );
    }

    function open(
      name: string,
      setup: (db: IDBDatabase) => void
    ): Promise<IDBDatabase> {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open(name, 1);
        req.onupgradeneeded = () => setup(req.result);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('open failed'));
      });
    }
    function write(
      db: IDBDatabase,
      store: string,
      value: unknown,
      key?: IDBValidKey
    ): Promise<void> {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        if (key === undefined) tx.objectStore(store).put(value);
        else tx.objectStore(store).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('write failed'));
      });
    }
    function keysOf(name: string, store: string): Promise<IDBValidKey[]> {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open(name);
        req.onsuccess = () => {
          const db = req.result;
          const all = db
            .transaction(store, 'readonly')
            .objectStore(store)
            .getAllKeys();
          all.onsuccess = () => {
            db.close();
            resolve(all.result);
          };
          all.onerror = () => reject(all.error ?? new Error('keys failed'));
        };
        req.onerror = () => reject(req.error ?? new Error('open failed'));
      });
    }
    function dbExists(name: string): Promise<boolean> {
      return indexedDB.databases().then(all => all.some(d => d.name === name));
    }
    function drop(name: string): Promise<void> {
      return new Promise(resolve => {
        const req = indexedDB.deleteDatabase(name);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    }

    it('says when the list of published files does not fit, and moves it later', async () => {
      mockStorage['local:a/novel:published-files'] =
        '[{"id":"f1","projectId":"a/novel"}]';
      const setItem = vi.spyOn(localStorage, 'setItem');
      setItem.mockImplementationOnce(() => {
        throw new Error('quota exceeded');
      });

      const { errors } = await move('a/novel', 'a/my-novel');
      expect(errors).toEqual([expect.stringContaining('quota exceeded')]);
      expect(mockStorage['local:a/novel:published-files']).toBeDefined();

      await expect(move('a/novel', 'a/my-novel')).resolves.toMatchObject({
        errors: [],
      });
      expect(
        JSON.parse(mockStorage['local:a/my-novel:published-files'])
      ).toEqual([{ id: 'f1', projectId: 'a/my-novel' }]);
    });

    it('is not held up by a list of published files that is damaged', async () => {
      mockStorage['local:a/novel:published-files'] = '[{"id":"f1"}]';
      mockStorage['local:a/my-novel:published-files'] = '{damaged';

      await expect(move('a/novel', 'a/my-novel')).resolves.toMatchObject({
        errors: [],
      });

      expect(
        JSON.parse(mockStorage['local:a/my-novel:published-files'])
      ).toEqual([{ id: 'f1' }]);
    });

    it('tells which databases it is about to move or delete', async () => {
      const removals: DatabaseRemoval[] = [];
      service.databaseRemoval$.subscribe(removal => removals.push(removal));

      const moving = move('a/novel', 'a/my-novel');
      // Before anything else happens
      const moved = [
        { prefix: 'local:a:novel:', newPrefix: 'local:a:my-novel:' },
        {
          prefix: 'local:worldbuilding:a:novel:',
          newPrefix: 'local:worldbuilding:a:my-novel:',
        },
      ];
      expect(removals).toEqual(moved);
      await moving;

      // Also when another window has moved them
      removals.length = 0;
      service.addLocalConfig({ name: 'A', username: 'a' });
      service.switchToConfig(LOCAL_CONFIG_ID);
      service.announceMove(addressOf('a/novel'), addressOf('a/my-novel'));
      expect(removals).toEqual(moved);

      removals.length = 0;
      await service.removeProjectInContext(LOCAL_CONFIG_ID, 'a', 'my-novel');
      expect(removals).toEqual([
        { prefix: 'local:a:my-novel:' },
        { prefix: 'local:worldbuilding:a:my-novel:' },
      ]);

      removals.length = 0;
      await service.clearContextData(LOCAL_CONFIG_ID);
      expect(removals).toEqual([{ prefix: 'local:' }]);
    });

    it('deletes single documents of the active profile, and says so first', async () => {
      const removals: DatabaseRemoval[] = [];
      service.databaseRemoval$.subscribe(removal => removals.push(removal));
      service.addLocalConfig({ name: 'A', username: 'a' });
      service.switchToConfig(LOCAL_CONFIG_ID);
      const [one, two, entry] = [
        'a:novel:one',
        'a:novel:two',
        'worldbuilding:a:novel:x',
      ];
      const databases = await Promise.all(
        [one, two, entry].map(id =>
          open(`local:${id}`, db => {
            db.createObjectStore('updates');
          })
        )
      );
      for (const database of databases) database.close();

      await service.deleteDocumentDatabases([one, entry]);

      expect(removals).toEqual([
        { name: 'local:a:novel:one' },
        { name: 'local:worldbuilding:a:novel:x' },
      ]);
      await expect(dbExists(`local:${one}`)).resolves.toBe(false);
      await expect(dbExists(`local:${two}`)).resolves.toBe(true);
      await expect(dbExists(`local:${entry}`)).resolves.toBe(false);
      await drop(`local:${two}`);
    });

    it('tells when the browser keeps the database of a chapter', async () => {
      const request = {} as IDBOpenDBRequest;
      vi.spyOn(indexedDB, 'deleteDatabase').mockImplementationOnce(() => {
        queueMicrotask(() => request.onerror?.(new Event('error')));
        return request;
      });

      await expect(
        service.deleteDocumentDatabases(['a:novel:one'])
      ).rejects.toThrow('Could not delete local:a:novel:one');
    });

    it('moves databases, composite records and the list entry to the new address', async () => {
      service.addLocalConfig({ name: 'A', username: 'a' });
      mockStorage['local:inkweld-local-projects'] = JSON.stringify([
        { username: 'a', slug: 'novel', title: 'Novel' },
        { username: 'a', slug: 'other' },
      ]);
      const doc = await open('local:a:novel:elements', db => {
        db.createObjectStore('updates', { autoIncrement: true });
      });
      await write(doc, 'updates', new Uint8Array([9]));
      doc.close();
      const media = await open('local:inkweld-media', db => {
        db.createObjectStore('media', { keyPath: 'id' });
      });
      await write(media, 'media', { id: 'a/novel:m1', projectKey: 'a/novel' });
      await write(media, 'media', { id: 'a/other:m2', projectKey: 'a/other' });
      media.close();

      await move('a/novel', 'a/my-novel');

      expect(await dbExists('local:a:my-novel:elements')).toBe(true);
      expect(await dbExists('local:a:novel:elements')).toBe(false);
      expect((await keysOf('local:inkweld-media', 'media')).sort()).toEqual([
        'a/my-novel:m1',
        'a/other:m2',
      ]);
      const list = JSON.parse(mockStorage['local:inkweld-local-projects']) as {
        slug: string;
      }[];
      expect(list.map(p => p.slug)).toEqual(['my-novel', 'other']);

      for (const name of ['local:a:my-novel:elements', 'local:inkweld-media']) {
        await drop(name);
      }
    });

    it('removes the content of one project and nothing else', async () => {
      const names = [
        'local:a:novel:elements',
        'local:worldbuilding:a:novel:hero',
        'local:a:novel-two:elements',
        'srv:x:a:novel:elements',
      ];
      for (const name of names) {
        (await open(name, db => db.createObjectStore('updates'))).close();
      }
      const media = await open('local:inkweld-media', db =>
        db.createObjectStore('media', { keyPath: 'id' })
      );
      for (const id of ['a/novel:m1', 'a/novel:m2', 'a/novel-two:m1']) {
        await write(media, 'media', { id });
      }
      media.close();
      const cache = await open('local:documentCache', db =>
        db.createObjectStore('openedDocuments')
      );
      for (const slug of ['novel', 'novel-two', 'novel2']) {
        await write(cache, 'openedDocuments', [], `a/${slug}/documents/tabs`);
        mockStorage[`local:inkweld-tree-state:a/${slug}`] = '{}';
        mockStorage[`local:a/${slug}:published-files`] = '[]';
      }
      cache.close();

      const has = (slug: string) =>
        service.hasProjectInContext(LOCAL_CONFIG_ID, 'a', slug);
      expect(await has('novel')).toBe(true);

      await service.removeProjectInContext(LOCAL_CONFIG_ID, 'a', 'novel');
      expect(await has('novel')).toBe(false);
      await drop('local:a:novel-two:elements');
      expect(await has('novel-two')).toBe(true); // The picture

      const left = await Promise.all(names.map(dbExists));
      expect(left).toEqual([false, false, false, true]);
      expect(await keysOf('local:inkweld-media', 'media')).toEqual([
        'a/novel-two:m1',
      ]);
      expect(await keysOf('local:documentCache', 'openedDocuments')).toEqual([
        'a/novel-two/documents/tabs',
        'a/novel2/documents/tabs',
      ]);
      expect(
        Object.keys(mockStorage)
          .filter(key => key.includes(':a/'))
          .sort()
      ).toEqual([
        'local:a/novel-two:published-files',
        'local:a/novel2:published-files',
        'local:inkweld-tree-state:a/novel-two',
        'local:inkweld-tree-state:a/novel2',
      ]);
    });

    function yDoc(name: string, bytes: number[]): Promise<void> {
      return open(name, db => {
        db.createObjectStore('updates', { autoIncrement: true });
        db.createObjectStore('custom');
      }).then(async db => {
        await write(db, 'updates', new Uint8Array(bytes));
        db.close();
      });
    }
    function updatesOf(name: string): Promise<number[][]> {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open(name);
        req.onsuccess = () => {
          const db = req.result;
          const all = db
            .transaction('updates', 'readonly')
            .objectStore('updates')
            .getAll();
          all.onsuccess = () => {
            db.close();
            resolve(all.result.map(u => Array.from(u as Uint8Array)));
          };
          all.onerror = () => reject(all.error ?? new Error('read failed'));
        };
        req.onerror = () => reject(req.error ?? new Error('open failed'));
      });
    }

    it('moves the list of published files, and joins it with one that is there', async () => {
      const file = (id: string, projectId: string) => ({ id, projectId });
      mockStorage['local:a/novel:published-files'] = JSON.stringify([
        // One is only on this device, one is on the server as well
        file('here', 'a/novel'),
        file('there', 'server-id'),
      ]);
      mockStorage['local:a/saga:published-files'] = JSON.stringify([
        file('there', 'older'),
        file('other', 'server-id'),
      ]);

      await move('a/novel', 'a/saga');

      expect(mockStorage['local:a/novel:published-files']).toBeUndefined();
      expect(JSON.parse(mockStorage['local:a/saga:published-files'])).toEqual([
        file('other', 'server-id'),
        file('here', 'a/saga'),
        file('there', 'server-id'),
      ]);
    });

    it('leaves a list of published files that it cannot read', async () => {
      mockStorage['local:a/novel:published-files'] = '{';

      await expect(move('a/novel', 'a/saga')).resolves.toMatchObject({
        errors: [],
      });

      expect(mockStorage['local:a/novel:published-files']).toBe('{');
    });

    it('merges into an existing database without losing its edits', async () => {
      service.addLocalConfig({ name: 'M', username: 'm' });
      await yDoc('local:m:old:doc1', [1]);
      await yDoc('local:m:new:doc1', [9]);

      await move('m/old', 'm/new');

      expect(await updatesOf('local:m:new:doc1')).toEqual([[9], [1]]);
      expect(await dbExists('local:m:old:doc1')).toBe(false);

      await drop('local:m:new:doc1');
    });

    it('moves saved tabs and tree state to the new address', async () => {
      service.addLocalConfig({ name: 'T', username: 't' });
      const tabs = [{ id: 'doc-1', type: 'document' }];
      const cache = await open('local:documentCache', db => {
        db.createObjectStore('openedDocuments');
      });
      await write(cache, 'openedDocuments', tabs, 't/old/documents/tabs');
      await write(
        cache,
        'openedDocuments',
        'doc-1',
        't/old/documents/selected'
      );
      await write(cache, 'openedDocuments', [], 't/older/documents/tabs');
      cache.close();
      const treeState = JSON.stringify({ expanded: ['f1'], scrollTop: 40 });
      mockStorage[`local:${projectTreeStateKey('t', 'old')}`] = treeState;

      await move('t/old', 't/new');

      expect(
        (await keysOf('local:documentCache', 'openedDocuments')).sort()
      ).toEqual([
        't/new/documents/selected',
        't/new/documents/tabs',
        't/older/documents/tabs',
      ]);
      const movedTabs = await new Promise<unknown>((resolve, reject) => {
        const req = indexedDB.open('local:documentCache');
        req.onsuccess = () => {
          const db = req.result;
          const get = db
            .transaction('openedDocuments', 'readonly')
            .objectStore('openedDocuments')
            .get('t/new/documents/tabs');
          get.onsuccess = () => {
            db.close();
            resolve(get.result);
          };
          get.onerror = () => reject(get.error ?? new Error('get failed'));
        };
        req.onerror = () => reject(req.error ?? new Error('open failed'));
      });
      // Arrays stay arrays rather than being spread into {0: …}
      expect(movedTabs).toEqual(tabs);
      expect(mockStorage[`local:${projectTreeStateKey('t', 'new')}`]).toBe(
        treeState
      );
      expect(
        mockStorage[`local:${projectTreeStateKey('t', 'old')}`]
      ).toBeUndefined();

      await drop('local:documentCache');
    });

    it('moves the cached project to the new address', async () => {
      service.addLocalConfig({ name: 'C', username: 'c' });
      const cache = await open('local:projectCache', db => {
        db.createObjectStore('projects');
        db.createObjectStore('projectsList');
      });
      await write(cache, 'projects', { slug: 'old', title: 'T' }, 'c/old');
      cache.close();

      await move('c/old', 'c/new');

      expect(await keysOf('local:projectCache', 'projects')).toEqual(['c/new']);
      const moved = await new Promise<unknown>((resolve, reject) => {
        const req = indexedDB.open('local:projectCache');
        req.onsuccess = () => {
          const db = req.result;
          const get = db
            .transaction('projects', 'readonly')
            .objectStore('projects')
            .get('c/new');
          get.onsuccess = () => {
            db.close();
            resolve(get.result);
          };
        };
        req.onerror = () => reject(req.error ?? new Error('open failed'));
      });
      expect(moved).toEqual({ username: 'c', slug: 'new', title: 'T' });

      await drop('local:projectCache');
    });

    it('keeps the original and reports a database that fails to copy', async () => {
      service.addLocalConfig({ name: 'F', username: 'f' });
      await yDoc('local:f:old:doc1', [1]);
      const openSpy = vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
        throw new Error('boom');
      });

      const result = await move('f/old', 'f/new');
      openSpy.mockRestore();

      expect(result.databasesMoved).toBe(0);
      expect(result.errors).toEqual([
        'Failed to copy local:f:old:doc1 to local:f:new:doc1: boom',
      ]);
      expect(await dbExists('local:f:old:doc1')).toBe(true);

      await drop('local:f:old:doc1');
    });

    it('does nothing when the address is unchanged', async () => {
      expect(await move('a/x', 'a/x')).toEqual({
        databasesMoved: 0,
        errors: [],
      });
    });

    it('moves worldbuilding databases, also when the username equals the slug', async () => {
      service.addLocalConfig({ name: 'A', username: 'a' });
      for (const name of [
        'local:worldbuilding:novel:novel:w1',
        'local:novel:novel:e1',
        // Another profile's copy and a bare legacy name stay put
        'srv:abc:worldbuilding:novel:novel:w1',
        'worldbuilding:novel:novel:w1',
      ]) {
        const db = await open(name, d => {
          d.createObjectStore('updates', { autoIncrement: true });
        });
        await write(db, 'updates', new Uint8Array([9]));
        db.close();
      }

      await move('novel/novel', 'novel/saga');

      const names = (await indexedDB.databases())
        .map(d => d.name ?? '')
        .filter(name => name.includes('novel:'))
        .sort();
      expect(names).toEqual([
        'local:novel:saga:e1',
        'local:worldbuilding:novel:saga:w1',
        'srv:abc:worldbuilding:novel:novel:w1',
        'worldbuilding:novel:novel:w1',
      ]);
      for (const name of names) await drop(name);
    });
  });

  describe('activateProjectsInContext', () => {
    it('writes an activation record for every listed project', async () => {
      service.addLocalConfig({ name: 'A', username: 'a' });
      mockStorage['local:inkweld-local-projects'] = JSON.stringify([
        { username: 'a', slug: 'one' },
        { username: 'a', slug: 'two' },
      ]);

      const count = await service.activateProjectsInContext(LOCAL_CONFIG_ID);

      expect(count).toBe(2);
      const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
        const req = indexedDB.open('local:inkweld-activations');
        req.onsuccess = () => {
          const db = req.result;
          const all = db
            .transaction('activations', 'readonly')
            .objectStore('activations')
            .getAllKeys();
          all.onsuccess = () => {
            db.close();
            resolve(all.result);
          };
          all.onerror = () => reject(all.error ?? new Error('keys failed'));
        };
        req.onerror = () => reject(req.error ?? new Error('open failed'));
      });
      expect(keys.sort()).toEqual(['a/one', 'a/two']);
      await new Promise<void>(resolve => {
        const del = indexedDB.deleteDatabase('local:inkweld-activations');
        del.onsuccess = () => resolve();
        del.onerror = () => resolve();
        del.onblocked = () => resolve();
      });
    });
  });

  describe('recordMigration', () => {
    it('notes the move on both connections', () => {
      service.addLocalConfig({ name: 'B', username: 'b' });
      const target = service.addServerConfig('https://ink.example.com', 'Ink');

      service.recordMigration(LOCAL_CONFIG_ID, target.id, {
        username: 'bobby',
        projectCount: 2,
      });

      const local = service.getConfigById(LOCAL_CONFIG_ID);
      const server = service.getConfigById(target.id);
      expect(local?.migratedTo).toMatchObject({
        configId: target.id,
        displayName: 'Ink',
        username: 'bobby',
        projectCount: 2,
      });
      expect(server?.migratedFrom).toMatchObject({
        configId: LOCAL_CONFIG_ID,
        displayName: 'Browser',
        projectCount: 2,
      });
      expect(getLocalConfigDisplayName({ ...local!, displayName: '' })).toBe(
        'Browser'
      );
    });

    it('ignores unknown connections', () => {
      service.addLocalConfig({ name: 'B', username: 'b' });
      service.recordMigration(LOCAL_CONFIG_ID, 'missing', { projectCount: 1 });
      expect(
        service.getConfigById(LOCAL_CONFIG_ID)?.migratedTo
      ).toBeUndefined();
    });
  });

  describe('when another window changes the profiles', () => {
    /** Another window with the same profiles changes them and stores that */
    function inOtherWindow(
      change: (other: StorageContextService) => void
    ): void {
      const other = new StorageContextService();
      change(other);
      other.ngOnDestroy();
      globalThis.dispatchEvent(
        new StorageEvent('storage', { key: APP_CONFIG_STORAGE_KEY })
      );
    }
    const dropbox = {
      provider: 'dropbox' as const,
      accountId: 'dbid:1',
      userProfile: { name: 'Ann', username: 'ann' },
    };

    beforeEach(() => {
      service.addLocalConfig({ name: 'Ann', username: 'ann' });
    });

    it('stays in its profile and says that it was moved', () => {
      inOtherWindow(other => {
        const { id } = other.addCloudConfig(dropbox);
        other.switchToConfig(id);
        other.recordMigration(LOCAL_CONFIG_ID, id, { projectCount: 2 });
      });

      expect(service.getPrefix()).toBe('local:');
      expect(service.movedMeanwhile()).toMatchObject({
        configId: buildCloudConfigId('dropbox', 'dbid:1'),
        displayName: 'Dropbox',
      });
    });

    it('keeps the profile added there when it saves its own', () => {
      inOtherWindow(other => other.addCloudConfig(dropbox));

      service.updateConfigDisplayName(LOCAL_CONFIG_ID, 'Mine');

      service.reloadConfig();
      expect(service.getConfigurations().map(c => c.displayName)).toEqual([
        'Mine',
        'Dropbox',
      ]);
      expect(service.movedMeanwhile()).toBeNull();
    });

    it('does not repeat an old move, or tell of one from another profile', () => {
      const { id } = service.addCloudConfig(dropbox);
      service.recordMigration(LOCAL_CONFIG_ID, id, { projectCount: 1 });

      inOtherWindow(other => {
        const bo = other.addLocalConfig({ name: 'Bo', username: 'bo' });
        other.recordMigration(bo.id, id, { projectCount: 1 });
      });

      expect(service.movedMeanwhile()).toBeNull();
    });

    it.each([
      ['loads the app again when its profile was removed there', null, 1],
      ['goes on when its profile is only gone from the list', '[]', 0],
    ])('%s', (_, projectList, loads) => {
      const assign = vi.fn();
      vi.stubGlobal('location', { ...globalThis.location, assign });
      service.addCloudConfig(dropbox);
      if (projectList) {
        mockStorage['local:inkweld-local-projects'] = projectList;
      }

      inOtherWindow(other => other.removeConfig(LOCAL_CONFIG_ID));

      expect(assign).toHaveBeenCalledTimes(loads);
      expect(service.getPrefix()).toBe('local:');
      expect(service.movedMeanwhile()).toBeNull();
      vi.unstubAllGlobals();
    });
  });

  describe('device storage scanning', () => {
    it('extractContextPrefix recognises every prefix shape', () => {
      expect(extractContextPrefix('local:inkweld-media')).toBe('local:');
      expect(extractContextPrefix('srv:abc12345:auth_token')).toBe(
        'srv:abc12345:'
      );
      expect(extractContextPrefix('cloud-dropbox-1a2b3c:inkweld-sync')).toBe(
        'cloud-dropbox-1a2b3c:'
      );
      expect(extractContextPrefix('cloud-google-drive-ff00:x')).toBe(
        'cloud-google-drive-ff00:'
      );
      expect(extractContextPrefix('inkweld-app-config')).toBeNull();
    });

    it('describeContextData lists databases and keys under the prefix', async () => {
      // A dedicated server profile: fake-indexeddb is shared across spec
      // files, so the common "local:" prefix may hold other suites' databases
      const config = service.addServerConfig(
        'https://describe-spec.example.com'
      );
      const prefix = service.getPrefixForConfig(config.id);
      mockStorage[`${prefix}userSettings`] = '{}';
      mockStorage['srv:abc12345:auth_token'] = 't';
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open(`${prefix}inkweld-media`, 1);
        req.onsuccess = () => {
          req.result.close();
          resolve();
        };
        req.onerror = () => reject(req.error ?? new Error('open failed'));
      });

      const summary = await service.describeContextData(config.id);

      expect(summary.prefix).toBe(prefix);
      expect(summary.databases).toEqual([`${prefix}inkweld-media`]);
      expect(summary.localStorageKeys).toEqual([`${prefix}userSettings`]);

      await service.clearContextData(config.id);
      expect(await service.describeContextData(config.id)).toEqual({
        prefix,
        databases: [],
        localStorageKeys: [],
      });
    });

    it('findOrphanedData reports prefixes with no configuration', async () => {
      service.addLocalConfig({ name: 'B', username: 'b' });
      mockStorage['local:userSettings'] = '{}';
      mockStorage['srv:dead0000:auth_token'] = 't';
      mockStorage['srv:dead0000:userSettings'] = '{}';
      mockStorage['cloud-dropbox-beef:inkweld-local-projects'] = '[]';

      const orphans = await service.findOrphanedData();

      const prefixes = orphans.map(o => o.prefix);
      expect(prefixes).toEqual(
        expect.arrayContaining(['cloud-dropbox-beef:', 'srv:dead0000:'])
      );
      expect(prefixes).not.toContain('local:');
      expect(
        orphans.find(o => o.prefix === 'srv:dead0000:')?.localStorageKeys
      ).toHaveLength(2);
    });

    it('clearContextData removes only that prefix', async () => {
      const config = service.addServerConfig('https://clear-spec.example.com');
      const prefix = service.getPrefixForConfig(config.id);
      mockStorage[`${prefix}userSettings`] = '{}';
      mockStorage['srv:abc12345:auth_token'] = 't';

      await service.clearContextData(config.id);

      expect(mockStorage[`${prefix}userSettings`]).toBeUndefined();
      expect(mockStorage['srv:abc12345:auth_token']).toBe('t');
      expect(mockStorage[APP_CONFIG_STORAGE_KEY]).toBeDefined();
    });
  });

  describe('edge cases', () => {
    it('should handle invalid JSON in localStorage', () => {
      mockStorage[APP_CONFIG_STORAGE_KEY] = 'invalid json {{{';

      expect(() => service.reloadConfig()).not.toThrow();
      expect(service.getConfig()).toBeNull();
    });

    it('should handle localhost URLs', () => {
      const config = service.addServerConfig('http://localhost:8333');
      expect(config.displayName).toBe('localhost');
    });
  });
  describe('cloud sync configurations', () => {
    it('builds a stable, provider-scoped config id from the account id', () => {
      const id = buildCloudConfigId('dropbox', 'dbid:abc');
      expect(id).toMatch(/^cloud-dropbox-[0-9a-f]+$/);
      expect(buildCloudConfigId('dropbox', 'dbid:abc')).toBe(id);
      expect(buildCloudConfigId('dropbox', 'dbid:other')).not.toBe(id);
      expect(buildCloudConfigId('google-drive', 'dbid:abc')).not.toBe(id);
    });

    it('addCloudConfig adds and activates the first config', () => {
      const config = service.addCloudConfig({
        provider: 'dropbox',
        accountId: 'dbid:abc',
        accountLabel: 'bobby@example.com',
        userProfile: { name: 'Bobby', username: 'bobby' },
      });

      expect(config.type).toBe('cloud');
      expect(config.cloudProvider).toBe('dropbox');
      expect(config.cloudAccountId).toBe('dbid:abc');
      expect(config.cloudAccountLabel).toBe('bobby@example.com');
      expect(config.displayName).toBe('Dropbox');
      expect(service.getActiveConfig()?.id).toBe(config.id);
      expect(service.getMode()).toBe('cloud');
    });

    it('uses a cloud-specific storage prefix', () => {
      const config = service.addCloudConfig({
        provider: 'dropbox',
        accountId: 'dbid:abc',
      });
      expect(service.getPrefix()).toBe(`${config.id}:`);
      expect(service.prefixDbName('inkweld-media')).toBe(
        `${config.id}:inkweld-media`
      );
      expect(service.getPrefixForConfig(config.id)).toBe(`${config.id}:`);
    });

    it('keeps two accounts on the same provider in separate contexts', () => {
      const a = service.addCloudConfig({
        provider: 'dropbox',
        accountId: 'dbid:a',
      });
      const b = service.addCloudConfig({
        provider: 'dropbox',
        accountId: 'dbid:b',
      });
      expect(a.id).not.toBe(b.id);
      expect(service.getConfigurations()).toHaveLength(2);
    });

    it('updates an existing config for the same account without duplicating', () => {
      service.addLocalConfig();
      const first = service.addCloudConfig({
        provider: 'dropbox',
        accountId: 'dbid:abc',
        accountLabel: 'old@example.com',
      });
      const second = service.addCloudConfig({
        provider: 'dropbox',
        accountId: 'dbid:abc',
        accountLabel: 'new@example.com',
        userProfile: { name: 'Bobby', username: 'bobby' },
      });

      expect(second.id).toBe(first.id);
      expect(service.getConfigurations()).toHaveLength(2);
      expect(second.cloudAccountLabel).toBe('new@example.com');
      expect(second.userProfile?.username).toBe('bobby');
      // Adding does not switch away from the active (local) config
      expect(service.getActiveConfig()?.id).toBe(LOCAL_CONFIG_ID);
    });

    it('reports cloud mode as local-like and not server', () => {
      service.addCloudConfig({ provider: 'dropbox', accountId: 'x' });
      expect(service.isLocalMode()).toBe(true);
      expect(service.isCloudMode()).toBe(true);
      expect(service.isServerMode()).toBe(false);
      expect(service.getServerUrl()).toBeUndefined();
      expect(service.getWebSocketUrl()).toBeUndefined();
    });

    it('isLocalMode is false for server mode and when unconfigured', () => {
      expect(service.isLocalMode()).toBe(false);
      service.addServerConfig('https://api.example.com');
      expect(service.isLocalMode()).toBe(false);
      expect(service.isServerMode()).toBe(true);
    });

    it('isLocalOrCloudMode helper', () => {
      expect(isLocalOrCloudMode('local')).toBe(true);
      expect(isLocalOrCloudMode('cloud')).toBe(true);
      expect(isLocalOrCloudMode('server')).toBe(false);
      expect(isLocalOrCloudMode(null)).toBe(false);
      expect(isLocalOrCloudMode(undefined)).toBe(false);
    });

    it('getCloudProviderDisplayName', () => {
      expect(getCloudProviderDisplayName('dropbox')).toBe('Dropbox');
      expect(getCloudProviderDisplayName('google-drive')).toBe('Google Drive');
      expect(getCloudProviderDisplayName('onedrive')).toBe('OneDrive');
    });
  });
});
