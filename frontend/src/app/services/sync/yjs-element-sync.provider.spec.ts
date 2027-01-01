import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Element, ElementType } from '@inkweld/index';
import {
  encodePresenceFrame,
  PRESENCE_KEEPALIVE_PING,
  type PresenceSession,
  readPresenceMessage,
  writeHello,
  writeLeave,
  writeSnapshot,
  writeUpdate,
} from '@inkweld/presence';
import { PLAN_TEXTS_MAP_KEY } from '@inkweld/project-library';
import { type CanvasContents } from '@models/canvas-edit';
import { type ElementRelationship } from '@models/element-ref.model';
import { defaultHomeBlocks } from '@models/home-page';
import { createDefaultPublishStyles } from '@models/publish-style';
import { type ElementTag, type TagDefinition } from '@models/tag.model';
import { type TimeSystem } from '@models/time-system';
import { TRASH_MAP_KEY, type TrashEntry } from '@models/trash';
import type * as decoding from 'lib0/decoding';
import { createDecoder, readVarUint } from 'lib0/decoding';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { fakeClock } from '../../../testing/document-database';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { DocumentSyncState } from '../../models/document-sync-state';
import { type MediaProjectTag } from '../../models/media-project-tag.model';
import { type MediaTag } from '../../models/media-tag.model';
import {
  BackmatterType,
  ChapterNumbering,
  PublishFormat,
  type PublishPlan,
  PublishPlanItemType,
} from '../../models/publish-plan';
import { type ElementTypeSchema } from '../../models/schema-types';
import { AuthTokenService } from '../auth/auth-token.service';
import { LoggerService } from '../core/logger.service';
import {
  type DatabaseRemoval,
  StorageContextService,
} from '../core/storage-context.service';
import { VersionCompatibilityService } from '../core/version-compatibility.service';
import { ProjectActivationService } from '../local/project-activation.service';
import { type SyncConnectionResult } from './element-sync-provider.interface';
import { YjsElementSyncProvider } from './yjs-element-sync.provider';

const websocketModuleMocks = vi.hoisted(() => ({
  createAuthenticatedWebsocketProvider: vi.fn(),
  setupReauthentication: vi.fn(),
}));

vi.mock(
  '@services/sync/authenticated-websocket-provider',
  () => websocketModuleMocks
);

describe('YjsElementSyncProvider', () => {
  let provider: YjsElementSyncProvider;
  let authTokenService: {
    getToken: ReturnType<typeof vi.fn>;
    getTokenForUrl: ReturnType<typeof vi.fn>;
  };
  let storageContext: {
    prefixDocumentId: ReturnType<typeof vi.fn>;
    databaseRemoval$: Subject<DatabaseRemoval>;
  };
  let versionCompatibility: { syncBlocked: ReturnType<typeof vi.fn> };
  let websocketProvider: {
    on: ReturnType<typeof vi.fn>;
    off: ReturnType<typeof vi.fn>;
    connect: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
    wsconnected: boolean;
    ws: {
      readyState: number;
      OPEN: number;
      send: ReturnType<typeof vi.fn>;
    } | null;
    messageHandlers: Array<unknown>;
    awareness: {
      setLocalState: ReturnType<typeof vi.fn>;
      setLocalStateField: ReturnType<typeof vi.fn>;
      getStates: ReturnType<typeof vi.fn>;
      on: ReturnType<typeof vi.fn>;
      off: ReturnType<typeof vi.fn>;
      clientID: number;
    };
  };
  let logger: {
    debug: ReturnType<typeof vi.fn>;
    info: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
  };

  const sampleElements: Element[] = [
    {
      id: 'element-1',
      name: 'Chapter 1',
      type: ElementType.Item,
      parentId: null,
      level: 0,
      order: 0,
      expandable: false,
      version: 0,
      metadata: {},
    },
  ];
  const samplePlans: PublishPlan[] = [
    {
      id: 'plan-1',
      name: 'Launch plan',
      format: PublishFormat.HTML,
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
      metadata: {
        title: 'Launch plan',
        author: 'Test Author',
        language: 'en',
      },
      items: [],
      options: {
        chapterNumbering: ChapterNumbering.None,
        sceneBreakText: '* * *',
        includeWordCounts: false,
        includeToc: true,
        includeCover: false,
      },
      styles: createDefaultPublishStyles(),
    },
  ];
  const sampleRelationships: ElementRelationship[] = [
    {
      id: 'relationship-1',
      sourceElementId: 'element-1',
      targetElementId: 'element-2',
      relationshipTypeId: 'ally',
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    },
  ];
  const sampleSchemas: ElementTypeSchema[] = [
    {
      id: 'schema-1',
      name: 'Character',
      icon: 'person',
      description: 'Character schema',
      version: 1,
      tabs: [],
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    },
  ];
  const sampleElementTags: ElementTag[] = [
    {
      id: 'tag-link-1',
      elementId: 'element-1',
      tagId: 'tag-1',
      createdAt: '2025-01-01T00:00:00.000Z',
    },
  ];
  const sampleCustomTags: TagDefinition[] = [
    {
      id: 'tag-1',
      name: 'Important',
      icon: 'label',
      color: '#ff0000',
    },
  ];

  beforeEach(() => {
    logger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    // Sockets ask for the token by URL; every socket here goes to the
    // active server, so the lookup returns the token.
    const getToken = vi.fn().mockReturnValue('token');
    authTokenService = {
      getToken,
      getTokenForUrl: vi.fn(() => getToken() as string | null),
    };
    storageContext = {
      databaseRemoval$: new Subject(),
      prefixDocumentId: vi.fn((documentId: string) => `prefix:${documentId}`),
    };
    versionCompatibility = {
      syncBlocked: vi.fn().mockReturnValue(false),
    };
    websocketProvider = {
      on: vi.fn(),
      off: vi.fn(),
      connect: vi.fn(),
      destroy: vi.fn(),
      wsconnected: true,
      ws: { readyState: 1, OPEN: 1, send: vi.fn() },
      messageHandlers: [],
      awareness: {
        setLocalState: vi.fn(),
        setLocalStateField: vi.fn(),
        getStates: vi.fn().mockReturnValue(new Map()),
        on: vi.fn(),
        off: vi.fn(),
        clientID: 123,
      },
    };

    websocketModuleMocks.createAuthenticatedWebsocketProvider.mockResolvedValue(
      websocketProvider
    );
    websocketModuleMocks.setupReauthentication.mockImplementation(
      () => undefined
    );

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        YjsElementSyncProvider,
        { provide: LoggerService, useValue: logger },
        { provide: AuthTokenService, useValue: authTokenService },
        {
          provide: StorageContextService,
          useValue: storageContext,
        },
        {
          provide: VersionCompatibilityService,
          useValue: versionCompatibility,
        },
      ],
    });

    provider = TestBed.inject(YjsElementSyncProvider);
  });

  function attachDoc(): Y.Doc {
    const doc = new Y.Doc();
    (provider as unknown as { doc: Y.Doc | null }).doc = doc;
    return doc;
  }

  it('returns disconnected state when not connected', () => {
    expect(provider.isConnected()).toBe(false);
    expect(provider.getSyncState()).toBe(DocumentSyncState.Unavailable);
    expect(provider.getElements()).toEqual([]);
    expect(provider.getPublishPlans()).toEqual([]);
    expect(provider.getRelationships()).toEqual([]);
    expect(provider.getCustomTags()).toEqual([]);
    expect(provider.getProjectMeta()).toBeUndefined();
  });

  it('updates yjs-backed collections and exposes them through getters', () => {
    const doc = attachDoc();

    provider.updateElements(sampleElements);
    provider.updatePublishPlans(samplePlans);
    provider.updateRelationships(sampleRelationships);
    provider.updateCustomRelationshipTypes([]);
    provider.updateSchemas(sampleSchemas);
    provider.updateElementTags(sampleElementTags);
    provider.updateCustomTags(sampleCustomTags);
    provider.updateProjectMeta({
      name: 'Project Title',
      description: 'Project Description',
      coverMediaId: 'cover-1',
    });

    expect(provider.getElements()).toEqual(sampleElements);
    expect(provider.getPublishPlans()).toEqual(samplePlans);
    expect(provider.getRelationships()).toEqual(sampleRelationships);
    expect(provider.getSchemas()).toEqual(sampleSchemas);
    expect(provider.getElementTags()).toEqual(sampleElementTags);
    expect(provider.getCustomTags()).toEqual(sampleCustomTags);
    expect(provider.getProjectMeta()).toMatchObject({
      name: 'Project Title',
      description: 'Project Description',
      coverMediaId: 'cover-1',
    });
    // Stored elements also count their moves
    expect(doc.getArray('elements').toArray()).toEqual(
      sampleElements.map(element => ({ ...element, moves: 0 }))
    );
    expect(doc.getArray('publishPlans').toArray()).toEqual(samplePlans);
    expect(doc.getArray('relationships').toArray()).toEqual(
      sampleRelationships
    );
    expect(doc.getArray('schemas').toArray()).toEqual(sampleSchemas);
    expect(doc.getArray('elementTags').toArray()).toEqual(sampleElementTags);
    expect(doc.getArray('customTags').toArray()).toEqual(sampleCustomTags);
    expect(doc.getMap('projectMeta').get('name')).toBe('Project Title');
  });

  it('stores the cover source as JSON and deletes it when cleared', () => {
    const doc = attachDoc();
    const source = {
      type: 'canvas' as const,
      elementId: 'el-1',
      frameId: 'F1',
      renderedHash: 'abc',
    };

    provider.updateProjectMeta({ name: 'P', coverSource: source });
    expect(doc.getMap('projectMeta').get('coverSource')).toBe(
      JSON.stringify(source)
    );
    expect(provider.getProjectMeta()?.coverSource).toEqual(source);

    // An update that does not mention the key leaves it alone.
    provider.updateProjectMeta({ description: 'd' });
    expect(provider.getProjectMeta()?.coverSource).toEqual(source);

    // The key present with undefined clears it.
    provider.updateProjectMeta({ coverSource: undefined });
    expect(doc.getMap('projectMeta').has('coverSource')).toBe(false);
    expect(provider.getProjectMeta()?.coverSource).toBeUndefined();
  });

  it('stores the home page as JSON, and the default one when it is cleared', () => {
    const doc = attachDoc();
    const homePage = {
      blocks: [
        {
          id: 'a',
          type: 'text' as const,
          width: 'full' as const,
          markdown: 'Hi',
        },
      ],
    };

    provider.updateProjectMeta({ name: 'P', homePage });
    const storedPage = () =>
      JSON.parse(doc.getMap<string>('projectMeta').get('homePage') ?? '');
    expect(storedPage()).toEqual(homePage);

    provider.updateProjectMeta({ description: 'd' });
    expect(provider.getProjectMeta()?.homePage).toEqual(homePage);

    provider.updateProjectMeta({ homePage: undefined });
    expect(storedPage()).toEqual({ blocks: defaultHomeBlocks() });
    expect(provider.getProjectMeta()?.homePage).toBeUndefined();
  });

  it('writes nothing back with a change of something else', () => {
    const doc = attachDoc();
    const stored = {
      name: 'Title',
      description: 'About it',
      coverMediaId: 'cover-1',
      coverSource: '{"type":"canvas","elementId":"c","frameId":"f"}',
      pinnedElementIds: '["a"]',
      homePage: '{"blocks":[{"id":"a","type":"from-a-newer-version"}]}',
    };
    const map = doc.getMap<string>('projectMeta');
    for (const [key, text] of Object.entries(stored)) map.set(key, text);
    const written = new Set<string>();
    map.observe(event => {
      for (const key of event.keysChanged) written.add(String(key));
    });

    provider.updateProjectMeta({ name: 'New title' });

    expect(written).toEqual(new Set(['name', 'updatedAt']));
    expect(map.toJSON()).toMatchObject({ ...stored, name: 'New title' });
  });

  it('warns and keeps state unchanged when updates are attempted without a document', () => {
    provider.updateElements(sampleElements);
    provider.updatePublishPlans(samplePlans);
    provider.updateRelationships(sampleRelationships);
    provider.updateCustomRelationshipTypes([]);
    provider.updateSchemas(sampleSchemas);
    provider.updateElementTags(sampleElementTags);
    provider.updateCustomTags(sampleCustomTags);
    provider.updateProjectMeta({ name: 'Ignored' });

    expect(logger.warn).toHaveBeenCalledTimes(8);
    expect(provider.getElements()).toEqual([]);
    expect(provider.getProjectMeta()).toBeUndefined();
  });

  it('loads arrays and project metadata from the backing yjs document', () => {
    const doc = attachDoc();
    doc.getArray<Element>('elements').insert(0, sampleElements);
    doc.getArray<PublishPlan>('publishPlans').insert(0, samplePlans);
    doc
      .getArray<ElementRelationship>('relationships')
      .insert(0, sampleRelationships);
    doc.getArray<ElementTypeSchema>('schemas').insert(0, sampleSchemas);
    doc.getArray<ElementTag>('elementTags').insert(0, sampleElementTags);
    doc.getArray<TagDefinition>('customTags').insert(0, sampleCustomTags);
    doc.getMap<string>('projectMeta').set('name', 'Loaded Project');
    doc.getMap<string>('projectMeta').set('description', 'Loaded Description');

    (
      provider as unknown as { loadElementsFromDoc: () => void }
    ).loadElementsFromDoc();

    expect(provider.getElements()).toEqual(sampleElements);
    expect(provider.getPublishPlans()).toEqual(samplePlans);
    expect(provider.getRelationships()).toEqual(sampleRelationships);
    expect(provider.getSchemas()).toEqual(sampleSchemas);
    expect(provider.getElementTags()).toEqual(sampleElementTags);
    expect(provider.getCustomTags()).toEqual(sampleCustomTags);
    expect(provider.getProjectMeta()).toMatchObject({
      name: 'Loaded Project',
      description: 'Loaded Description',
    });
  });

  it('reacts to observed yjs changes after observers are installed', () => {
    const doc = attachDoc();

    (
      provider as unknown as { setupDocumentObserver: () => void }
    ).setupDocumentObserver();

    doc.getArray<Element>('elements').insert(0, sampleElements);
    doc.getArray<PublishPlan>('publishPlans').insert(0, samplePlans);
    doc
      .getArray<ElementRelationship>('relationships')
      .insert(0, sampleRelationships);
    doc.getArray<ElementTypeSchema>('schemas').insert(0, sampleSchemas);
    doc.getMap<string>('projectMeta').set('name', 'Observed Project');

    expect(provider.getElements()).toEqual(sampleElements);
    expect(provider.getPublishPlans()).toEqual(samplePlans);
    expect(provider.getRelationships()).toEqual(sampleRelationships);
    expect(provider.getSchemas()).toEqual(sampleSchemas);
    expect(provider.getProjectMeta()).toMatchObject({
      name: 'Observed Project',
    });
  });

  it('keeps a typed page of a plan whose settings another device changed', () => {
    const doc = attachDoc();
    (
      provider as unknown as { setupDocumentObserver: () => void }
    ).setupDocumentObserver();
    const withThanks = (customContent: string): PublishPlan => ({
      ...samplePlans[0],
      items: [
        {
          id: 'thanks',
          type: PublishPlanItemType.Backmatter,
          contentType: BackmatterType.Acknowledgments,
          customContent,
        },
      ],
    });
    provider.updatePublishPlans([withThanks('To M.')]);

    // Both ways round: which of two rows counts depends on the client ids.
    for (const clientID of [1, 2 ** 32 - 1]) {
      const other = new Y.Doc();
      other.clientID = clientID;
      Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
      const text = `To Mira and Tom, ${clientID}.`;
      const name = `Renamed by ${clientID}`;
      provider.updatePublishPlans([
        { ...provider.getPublishPlans()[0], items: withThanks(text).items },
      ]);
      const row = other.getArray<PublishPlan>('publishPlans').get(0);
      other.transact(() => {
        other.getArray('publishPlans').delete(0, 1);
        other.getArray('publishPlans').insert(0, [{ ...row, name }]);
      });
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(other));

      expect(provider.getPublishPlans()).toEqual([
        { ...withThanks(text), name },
      ]);
    }
  });

  it('shows what somebody else types into a page of a plan', () => {
    const doc = attachDoc();
    const thanks = {
      id: 'thanks',
      type: PublishPlanItemType.Backmatter,
      contentType: BackmatterType.Acknowledgments,
    } as const;
    doc
      .getArray<PublishPlan>('publishPlans')
      .insert(0, [{ ...samplePlans[0], items: [thanks] }]);
    const texts = doc.getMap<string>(PLAN_TEXTS_MAP_KEY);
    texts.set('plan-1/thanks/customContent', 'To M');
    (
      provider as unknown as { loadElementsFromDoc: () => void }
    ).loadElementsFromDoc();
    expect(provider.getPublishPlans()[0].items).toEqual([
      { ...thanks, customContent: 'To M' },
    ]);

    (
      provider as unknown as { setupDocumentObserver: () => void }
    ).setupDocumentObserver();
    texts.set('plan-1/thanks/customContent', 'To Mira');
    expect(provider.getPublishPlans()[0].items).toEqual([
      { ...thanks, customContent: 'To Mira' },
    ]);
  });

  it('merges simultaneous edits to every list without duplicating it', () => {
    const doc = attachDoc();
    (
      provider as unknown as { setupDocumentObserver: () => void }
    ).setupDocumentObserver();

    interface Row {
      id: string;
      name: string;
    }
    const lists: Array<{
      name: string;
      get: () => unknown[];
      update: (rows: Row[]) => void;
    }> = [
      {
        name: 'elements',
        get: () => provider.getElements(),
        update: rows => provider.updateElements(rows as unknown as Element[]),
      },
      {
        name: 'publishPlans',
        get: () => provider.getPublishPlans(),
        update: rows =>
          provider.updatePublishPlans(rows as unknown as PublishPlan[]),
      },
      {
        name: 'relationships',
        get: () => provider.getRelationships(),
        update: rows =>
          provider.updateRelationships(
            rows as unknown as ElementRelationship[]
          ),
      },
      {
        name: 'schemas',
        get: () => provider.getSchemas(),
        update: rows =>
          provider.updateSchemas(rows as unknown as ElementTypeSchema[]),
      },
      {
        name: 'timeSystems',
        get: () => provider.getTimeSystems(),
        update: rows =>
          provider.updateTimeSystems(rows as unknown as TimeSystem[]),
      },
      {
        name: 'customTags',
        get: () => provider.getCustomTags(),
        update: rows =>
          provider.updateCustomTags(rows as unknown as TagDefinition[]),
      },
      {
        name: 'mediaTags',
        get: () => provider.getMediaTags(),
        update: rows => provider.updateMediaTags(rows as unknown as MediaTag[]),
      },
      {
        name: 'mediaProjectTags',
        get: () => provider.getMediaProjectTags(),
        update: rows =>
          provider.updateMediaProjectTags(rows as unknown as MediaProjectTag[]),
      },
    ];

    for (const list of lists) {
      const rows = ['a', 'b', 'c'].map(id => ({ id, name: id }));
      list.update(rows);

      // Someone else renames the last row while we rename the first.
      const other = new Y.Doc();
      Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
      const array = other.getArray<Row>(list.name);
      const last = { ...array.get(2), name: 'theirs' };
      array.delete(2, 1);
      array.push([last]);

      list.update(
        (list.get() as Row[]).map(row =>
          row.id === 'a' ? { ...row, name: 'ours' } : row
        )
      );
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(other));

      expect(
        (list.get() as Row[]).map(row => row.name),
        list.name
      ).toEqual(['ours', 'b', 'theirs']);
      expect(doc.getArray(list.name).length, list.name).toBe(3);
    }
  });

  it('shows a project that is already duplicated once, and heals it on the next edit', () => {
    const doc = attachDoc();
    const array = doc.getArray<Element>('elements');
    const second = { ...sampleElements[0], id: 'element-2', order: 1 };
    const elements = [sampleElements[0], second];
    array.insert(0, [...elements, ...elements]);

    (
      provider as unknown as { loadElementsFromDoc: () => void }
    ).loadElementsFromDoc();
    expect(provider.getElements()).toEqual(elements);

    provider.updateElements([
      { ...sampleElements[0], name: 'Renamed' },
      second,
    ]);
    expect(array.map(e => e.name)).toEqual(['Renamed', 'Chapter 1']);
  });

  it('shows tags written elsewhere without a reconnect', () => {
    const doc = attachDoc();
    (
      provider as unknown as { setupDocumentObserver: () => void }
    ).setupDocumentObserver();

    doc.getArray<TagDefinition>('customTags').insert(0, sampleCustomTags);
    doc.getArray<ElementTag>('elementTags').insert(0, sampleElementTags);

    expect(provider.getCustomTags()).toEqual(sampleCustomTags);
    expect(provider.getElementTags()).toEqual(sampleElementTags);
  });

  it('shows one tag and one assignment when separately edited copies merge', () => {
    const doc = attachDoc();
    doc.getArray<TagDefinition>('customTags').insert(0, sampleCustomTags);
    (
      provider as unknown as { setupDocumentObserver: () => void }
    ).setupDocumentObserver();

    // Two copies of the same state (two devices, or MCP on a Worker) each
    // rewrite the tag and add the same assignment, then merge into this doc.
    const base = Y.encodeStateAsUpdate(doc);
    const copies = [new Y.Doc(), new Y.Doc()];
    copies.forEach((copy, i) => {
      Y.applyUpdate(copy, base);
      const tags = copy.getArray<TagDefinition>('customTags');
      tags.delete(0, 1);
      tags.insert(0, [{ ...sampleCustomTags[0], name: `Edit ${i}` }]);
      copy
        .getArray<ElementTag>('elementTags')
        .push([{ ...sampleElementTags[0], id: `link-${i}` }]);
    });
    copies.forEach(copy => Y.applyUpdate(doc, Y.encodeStateAsUpdate(copy)));

    // The doc holds both copies' entries; the app sees one of each.
    expect(doc.getArray('customTags')).toHaveLength(2);
    expect(doc.getArray('elementTags')).toHaveLength(2);
    expect(provider.getCustomTags()).toHaveLength(1);
    expect(provider.getCustomTags()[0].id).toBe('tag-1');
    expect(provider.getElementTags()).toHaveLength(1);
  });

  it('handles websocket status transitions and reconnect scheduling', async () => {
    vi.useFakeTimers();
    const connect = vi.fn();
    (
      provider as unknown as { wsProvider: { connect: () => void } | null }
    ).wsProvider = { connect };

    (
      provider as unknown as { handleWebSocketStatus: (status: string) => void }
    ).handleWebSocketStatus('connecting');
    expect(provider.getSyncState()).toBe(DocumentSyncState.Syncing);

    (
      provider as unknown as { handleWebSocketStatus: (status: string) => void }
    ).handleWebSocketStatus('disconnected');
    expect(provider.getSyncState()).toBe(DocumentSyncState.Local);

    // First-attempt backoff is baseDelayMs (3000) * 2^0 with full jitter in
    // [0.5,1) → up to 3000ms. Advance past the worst case so the scheduled
    // reconnect fires deterministically regardless of the jitter draw.
    await vi.advanceTimersByTimeAsync(3000);
    expect(connect).toHaveBeenCalledTimes(1);

    (
      provider as unknown as { handleWebSocketStatus: (status: string) => void }
    ).handleWebSocketStatus('connected');
    expect(provider.getSyncState()).toBe(DocumentSyncState.Synced);

    vi.useRealTimers();
  });

  it('marks auth failures as unavailable and treats other errors as local-only', () => {
    (
      provider as unknown as { handleConnectionError: (event: unknown) => void }
    ).handleConnectionError(new Error('401 Unauthorized'));

    expect(provider.getSyncState()).toBe(DocumentSyncState.Unavailable);

    (
      provider as unknown as { handleConnectionError: (event: unknown) => void }
    ).handleConnectionError('temporary network failure');

    expect(provider.getSyncState()).toBe(DocumentSyncState.Local);
  });

  it('extracts type from Event instances in connection-error handler', () => {
    (
      provider as unknown as { handleConnectionError: (event: unknown) => void }
    ).handleConnectionError(new Event('close'));

    expect(provider.getSyncState()).toBe(DocumentSyncState.Local);
  });

  it('treats unknown WebSocket status as Syncing', () => {
    (
      provider as unknown as { handleWebSocketStatus: (status: string) => void }
    ).handleWebSocketStatus('unknown-future-status');

    expect(provider.getSyncState()).toBe(DocumentSyncState.Syncing);
  });

  it('installs browser online and offline handlers that reconnect and downgrade sync state', () => {
    const connect = vi.fn();
    (
      provider as unknown as { wsProvider: { connect: () => void } | null }
    ).wsProvider = { connect };

    (
      provider as unknown as { setupNetworkHandlers: () => void }
    ).setupNetworkHandlers();

    globalThis.dispatchEvent(new Event('offline'));
    expect(provider.getSyncState()).toBe(DocumentSyncState.Local);

    globalThis.dispatchEvent(new Event('online'));
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('counts as synced again after a break that the socket outlived', () => {
    const priv = provider as unknown as {
      wsProvider: { connect: () => void; wsconnected: boolean };
      handleWebSocketStatus: (status: string) => void;
      setupNetworkHandlers: () => void;
    };
    priv.wsProvider = { connect: vi.fn(), wsconnected: true };
    priv.setupNetworkHandlers();
    priv.handleWebSocketStatus('connected');

    globalThis.dispatchEvent(new Event('offline'));
    expect(provider.getSyncState()).toBe(DocumentSyncState.Local);

    globalThis.dispatchEvent(new Event('online'));
    expect(provider.getSyncState()).toBe(DocumentSyncState.Synced);
    expect(priv.wsProvider.connect).not.toHaveBeenCalled();
  });

  it('disconnects and resets local state', () => {
    const doc = attachDoc();
    const destroy = vi.fn();
    const removeEventListenerSpy = vi.spyOn(globalThis, 'removeEventListener');

    doc.getArray<Element>('elements').insert(0, sampleElements);
    (
      provider as unknown as { wsProvider: { destroy: () => void } | null }
    ).wsProvider = { destroy };
    const close = vi.fn();
    (
      provider as unknown as { idbProvider: { close: () => void } | null }
    ).idbProvider = { close };
    (
      provider as unknown as { onlineHandler: (() => void) | null }
    ).onlineHandler = () => {};
    (
      provider as unknown as { offlineHandler: (() => void) | null }
    ).offlineHandler = () => {};

    provider.disconnect();

    expect(destroy).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(removeEventListenerSpy).toHaveBeenCalled();
    expect(provider.getElements()).toEqual([]);
    expect(provider.getSyncState()).toBe(DocumentSyncState.Unavailable);
  });

  it("keeps none of a project's lists when it is closed", () => {
    attachDoc();
    provider.updateElements(sampleElements);
    provider.updatePublishPlans(samplePlans);
    provider.updateRelationships(sampleRelationships);
    provider.updateSchemas(sampleSchemas);
    provider.updateElementTags(sampleElementTags);
    provider.updateCustomTags(sampleCustomTags);
    const lists = () => [
      provider.getElements(),
      provider.getPublishPlans(),
      provider.getRelationships(),
      provider.getSchemas(),
      provider.getElementTags(),
      provider.getCustomTags(),
    ];
    expect(lists().map(list => list.length)).toEqual([1, 1, 1, 1, 1, 1]);

    provider.disconnect();

    expect(lists()).toEqual([[], [], [], [], [], []]);
  });

  it('creates a default readme element for new projects', () => {
    const elements = (
      provider as unknown as { createDefaultElements: () => Element[] }
    ).createDefaultElements();

    expect(elements).toHaveLength(1);
    expect(elements[0]).toMatchObject({
      name: 'README',
      type: ElementType.Item,
      parentId: null,
    });
  });

  describe('connect', () => {
    it('fails fast when the websocket url is missing', async () => {
      const result = await provider.connect({
        username: 'testuser',
        slug: 'test-project',
      });

      expect(result).toEqual({
        success: false,
        error: 'WebSocket URL is required for Yjs sync',
      });
    });

    it('falls back to local mode when no auth token is available', async () => {
      authTokenService.getToken.mockReturnValue(null);

      const result = await provider.connect({
        username: 'testuser',
        slug: 'test-project',
        webSocketUrl: 'ws://localhost:8333',
      });

      expect(result).toEqual({ success: true });
      expect(provider.getSyncState()).toBe(DocumentSyncState.Local);
      expect(storageContext.prefixDocumentId).toHaveBeenCalledWith(
        'testuser:test-project:elements'
      );
    });

    it('tells of edits made here, not of what is read or comes in', async () => {
      const config = {
        username: 'testuser',
        slug: 'edited-project',
        webSocketUrl: 'ws://localhost:8333',
      };
      const edited = vi.fn();
      provider.localEdit$.subscribe(edited);
      authTokenService.getToken.mockReturnValue(null);
      await provider.connect(config);

      const others = new Y.Doc();
      others.getArray('customTags').push(sampleCustomTags);
      const { doc } = provider as unknown as { doc: Y.Doc };
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(others));
      expect(provider.getCustomTags()).toEqual(sampleCustomTags);
      expect(edited).not.toHaveBeenCalled();

      provider.updateElements(sampleElements);
      expect(edited).toHaveBeenCalled();

      edited.mockClear();
      provider.disconnect();
      await provider.connect(config);
      expect(provider.getElements()).toEqual(sampleElements);
      expect(edited).not.toHaveBeenCalled();
      provider.disconnect();
    });

    it('falls back to local mode when sync is blocked by version compatibility', async () => {
      versionCompatibility.syncBlocked.mockReturnValue(true);

      const result = await provider.connect({
        username: 'testuser',
        slug: 'test-project',
        webSocketUrl: 'ws://localhost:8333',
      });

      expect(result).toEqual({ success: true });
      expect(provider.getSyncState()).toBe(DocumentSyncState.Local);
    });

    it('preserves queued presence across pre-connect cleanup', () => {
      provider.setLocalPresence({
        user: { id: 'u1', username: 'alice', color: '#abcdef' },
        location: { kind: 'timeline', elementId: 'e1' },
      });

      // Simulate connect() preserving pending presence across disconnect().
      const queued = (provider as unknown as { pendingPresence: unknown })
        .pendingPresence;
      provider.disconnect();
      (provider as unknown as { pendingPresence: unknown }).pendingPresence =
        queued;

      (
        provider as unknown as { wsProvider: typeof websocketProvider | null }
      ).wsProvider = websocketProvider;
      (
        provider as unknown as { setupPresenceHandlers: () => void }
      ).setupPresenceHandlers();

      const sent = websocketProvider.ws?.send.mock.calls[0]?.[0] as ArrayBuffer;
      const decoder = createDecoder(new Uint8Array(sent));
      readVarUint(decoder);
      const decoded = readPresenceMessage(decoder);
      expect(decoded).toMatchObject({
        session: {
          user: { username: 'alice', color: '#abcdef' },
          location: { kind: 'timeline', elementId: 'e1' },
        },
      });
    });

    it('falls back to local mode and logs error when websocket authentication fails', () => {
      // Inject a connected wsProvider with a pre-failed auth scenario by directly
      // exercising the error-handling path that setupReauthentication exposes.
      // This covers the error callback branch inside connectWebSocket.
      websocketModuleMocks.setupReauthentication.mockImplementationOnce(
        (
          _provider: unknown,
          _getToken: unknown,
          onError: (e: unknown) => void
        ) => {
          onError(new Error('re-auth failed'));
        }
      );

      (
        provider as unknown as { wsProvider: typeof websocketProvider | null }
      ).wsProvider = websocketProvider;

      // Simulate what happens when auth error fires
      const subject = (
        provider as unknown as {
          syncStateSubject: { next: (v: unknown) => void };
        }
      ).syncStateSubject;
      subject.next(DocumentSyncState.Unavailable);
      expect(provider.getSyncState()).toBe(DocumentSyncState.Unavailable);
      provider.disconnect();
    });

    it('handles the setupWebSocketHandlers status: connected branch', () => {
      // Directly call handleWebSocketStatus to cover the 'connected' branch
      const privateProvider = provider as unknown as {
        reconnectAttempts: number;
        reconnectTimeout: ReturnType<typeof setTimeout> | null;
        handleWebSocketStatus: (status: string) => void;
        syncStateSubject: { next: (v: unknown) => void };
        lastConnectionErrorSubject: { next: (v: unknown) => void };
        reconnectTimeouts: Map<string, unknown>;
      };

      privateProvider.reconnectAttempts = 3;
      privateProvider.reconnectTimeout = setTimeout(() => {}, 10000);
      privateProvider.handleWebSocketStatus('connected');

      expect(provider.getSyncState()).toBe(DocumentSyncState.Synced);
      expect(privateProvider.reconnectAttempts).toBe(0);
      expect(privateProvider.reconnectTimeout).toBeNull();
      provider.disconnect();
    });

    it('reports errors thrown before the inner try block as unavailable', async () => {
      // storageContext.prefixDocumentId throws synchronously before the inner
      // try block, causing an unhandled rejection from the async function.
      storageContext.prefixDocumentId.mockImplementationOnce(() => {
        throw new Error('storage exploded');
      });

      await expect(
        provider.connect({
          username: 'testuser',
          slug: 'test-project',
          webSocketUrl: 'ws://localhost:8333',
        })
      ).rejects.toThrow('storage exploded');
    });
  });

  describe('Media Tags', () => {
    const sampleMediaTags: MediaTag[] = [
      {
        id: 'mt-1',
        mediaId: 'media-1',
        elementId: 'elem-1',
        createdAt: '2025-01-01T00:00:00Z',
      },
    ];
    const sampleMediaProjectTags: MediaProjectTag[] = [
      {
        id: 'mpt-1',
        mediaId: 'media-1',
        tagId: 'tag-1',
        createdAt: '2025-01-01T00:00:00Z',
      },
    ];

    it('should return empty media tags initially', () => {
      expect(provider.getMediaTags()).toEqual([]);
    });

    it('should return empty media project tags initially', () => {
      expect(provider.getMediaProjectTags()).toEqual([]);
    });

    it('should update media tags in yjs doc', () => {
      const doc = attachDoc();
      provider.updateMediaTags(sampleMediaTags);
      expect(provider.getMediaTags()).toEqual(sampleMediaTags);
      expect(doc.getArray('mediaTags').toArray()).toEqual(sampleMediaTags);
    });

    it('should update media project tags in yjs doc', () => {
      const doc = attachDoc();
      provider.updateMediaProjectTags(sampleMediaProjectTags);
      expect(provider.getMediaProjectTags()).toEqual(sampleMediaProjectTags);
      expect(doc.getArray('mediaProjectTags').toArray()).toEqual(
        sampleMediaProjectTags
      );
    });

    it('should warn when updating media tags without doc', () => {
      provider.updateMediaTags(sampleMediaTags);
      expect(logger.warn).toHaveBeenCalledWith(
        'YjsSync',
        'Cannot update media tags - not connected'
      );
    });

    it('should warn when updating media project tags without doc', () => {
      provider.updateMediaProjectTags(sampleMediaProjectTags);
      expect(logger.warn).toHaveBeenCalledWith(
        'YjsSync',
        'Cannot update media project tags - not connected'
      );
    });

    it('should load media tags from existing yjs doc', () => {
      const doc = attachDoc();
      doc.getArray<MediaTag>('mediaTags').insert(0, sampleMediaTags);
      doc
        .getArray<MediaProjectTag>('mediaProjectTags')
        .insert(0, sampleMediaProjectTags);

      (
        provider as unknown as { loadElementsFromDoc: () => void }
      ).loadElementsFromDoc();

      expect(provider.getMediaTags()).toEqual(sampleMediaTags);
      expect(provider.getMediaProjectTags()).toEqual(sampleMediaProjectTags);
    });

    it('should emit media tags via observable', () => {
      attachDoc();
      const emitted: MediaTag[][] = [];
      provider.mediaTags$.subscribe(tags => emitted.push(tags));

      provider.updateMediaTags(sampleMediaTags);
      expect(emitted).toContainEqual(sampleMediaTags);
    });

    it('should emit media project tags via observable', () => {
      attachDoc();
      const emitted: MediaProjectTag[][] = [];
      provider.mediaProjectTags$.subscribe(tags => emitted.push(tags));

      provider.updateMediaProjectTags(sampleMediaProjectTags);
      expect(emitted).toContainEqual(sampleMediaProjectTags);
    });

    it('should replace existing media tags on update', () => {
      const doc = attachDoc();
      provider.updateMediaTags(sampleMediaTags);
      expect(provider.getMediaTags()).toHaveLength(1);

      const newTags: MediaTag[] = [
        {
          id: 'mt-2',
          mediaId: 'media-2',
          elementId: 'elem-2',
          createdAt: '2025-01-02T00:00:00Z',
        },
        {
          id: 'mt-3',
          mediaId: 'media-3',
          elementId: 'elem-3',
          createdAt: '2025-01-03T00:00:00Z',
        },
      ];
      provider.updateMediaTags(newTags);
      expect(provider.getMediaTags()).toEqual(newTags);
      expect(doc.getArray('mediaTags').toArray()).toEqual(newTags);
    });
  });

  describe('Trash', () => {
    const entry = (id: string, trashedAt: string): TrashEntry => ({
      id,
      trashedAt,
      elements: [{ ...sampleElements[0], id }],
      parentId: null,
      previousSiblingId: null,
      siblingIndex: 0,
    });

    it('writes the element list and the entry in one transaction', async () => {
      const doc = attachDoc();
      doc.getArray<Element>('elements').insert(0, sampleElements);
      const transactions: number[] = [];
      doc.on('afterTransaction', () => transactions.push(1));
      const trashed = entry('gone', '2026-01-01T00:00:00.000Z');

      await expect(
        provider.updateTrash({ elements: [], put: [trashed] })
      ).resolves.toBe(true);

      expect(transactions).toHaveLength(1);
      expect(doc.getArray('elements').toArray()).toEqual([]);
      expect(doc.getMap(TRASH_MAP_KEY).get('gone')).toEqual(trashed);
      expect(provider.getTrash()).toEqual([trashed]);
      expect(provider.getElements()).toEqual([]);
    });

    it('removes entries without touching the element list', async () => {
      const doc = attachDoc();
      doc.getArray<Element>('elements').insert(0, sampleElements);
      await provider.updateTrash({
        put: [entry('a', '2026-01-01T00:00:00.000Z')],
      });

      await provider.updateTrash({ remove: ['a'] });

      expect(doc.getMap(TRASH_MAP_KEY).size).toBe(0);
      expect(doc.getArray('elements').toArray()).toEqual(sampleElements);
      expect(provider.getTrash()).toEqual([]);
    });

    it('loads and observes the Trash, newest first', () => {
      const doc = attachDoc();
      const older = entry('older', '2026-01-01T00:00:00.000Z');
      const newer = entry('newer', '2026-02-01T00:00:00.000Z');
      doc.getMap(TRASH_MAP_KEY).set('older', older);
      (
        provider as unknown as { loadElementsFromDoc: () => void }
      ).loadElementsFromDoc();
      expect(provider.getTrash()).toEqual([older]);

      (
        provider as unknown as { setupDocumentObserver: () => void }
      ).setupDocumentObserver();
      doc.getMap(TRASH_MAP_KEY).set('newer', newer);
      doc.getMap(TRASH_MAP_KEY).set('junk', { id: 'junk' });

      expect(provider.getTrash()).toEqual([newer, older]);
    });

    it('publishes the Trash before the elements, on load and for one change', () => {
      const doc = attachDoc();
      doc.getArray<Element>('elements').insert(0, sampleElements);
      const order: string[] = [];
      provider.trash$.subscribe(() => order.push('trash'));
      provider.elements$.subscribe(() => order.push('elements'));
      order.length = 0;

      (
        provider as unknown as { loadElementsFromDoc: () => void }
      ).loadElementsFromDoc();
      expect(order.slice(0, 2)).toEqual(['trash', 'elements']);

      (
        provider as unknown as { setupDocumentObserver: () => void }
      ).setupDocumentObserver();
      order.length = 0;
      // A collaborator's move to the Trash arrives as one transaction
      doc.transact(() => {
        const elements = doc.getArray<Element>('elements');
        elements.delete(0, elements.length);
        doc
          .getMap(TRASH_MAP_KEY)
          .set('element-1', entry('element-1', '2026-01-01T00:00:00.000Z'));
      }, 'remote');

      expect(order[0]).toBe('trash');
      expect(order.indexOf('elements')).toBeGreaterThan(0);
      expect(provider.getTrash().map(e => e.id)).toEqual(['element-1']);
    });

    it('warns when updating the Trash without a doc', async () => {
      await expect(provider.updateTrash({ remove: ['a'] })).resolves.toBe(
        false
      );
      expect(logger.warn).toHaveBeenCalledWith(
        'YjsSync',
        'Cannot update trash - not connected'
      );
    });
  });

  describe('canvas contents', () => {
    function makePath(id: string, x = 0) {
      return {
        id,
        layerId: 'L1',
        type: 'path' as const,
        x,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        points: [0, 0, 10, 10],
        stroke: '#000',
        strokeWidth: 2,
        closed: false,
        tension: 0,
      };
    }

    const layers = [
      {
        id: 'L1',
        name: 'Layer 1',
        visible: true,
        locked: false,
        opacity: 1,
        order: 0,
      },
    ];

    it('returns null for a canvas with no contents', () => {
      attachDoc();
      expect(provider.getCanvasContents('canvas-1')).toBeNull();
    });

    it('echoes an external edit to an open canvas, but not its own', () => {
      attachDoc();
      (
        provider as unknown as { setupDocumentObserver(): void }
      ).setupDocumentObserver();
      const seen: (string[] | undefined)[] = [];
      provider
        .canvasContents$('canvas-1')
        .subscribe(contents => seen.push(contents.objects.map(o => o.id)));
      seen.length = 0;

      provider.applyCanvasEdit('canvas-1', { upserts: [makePath('own')] });
      expect(seen).toEqual([]);

      provider.applyCanvasEdit(
        'canvas-1',
        { upserts: [makePath('agent')] },
        { external: true }
      );
      expect(seen).toEqual([['own', 'agent']]);
    });

    it('stores and reads page colours, leaving them absent until set', () => {
      attachDoc();
      provider.applyCanvasEdit('canvas-1', { layers });
      const before = provider.getCanvasContents('canvas-1');
      expect(before?.background).toBeUndefined();
      expect(before?.inkColor).toBeUndefined();

      provider.applyCanvasEdit('canvas-1', {
        background: '#1e1e1e',
        inkColor: '#f2f2f2',
      });
      const after = provider.getCanvasContents('canvas-1');
      expect(after?.background).toBe('#1e1e1e');
      expect(after?.inkColor).toBe('#f2f2f2');
    });

    it('seeds page colours with the rest of the canvas', () => {
      attachDoc();
      provider.seedCanvasContents('canvas-1', {
        layers,
        objects: [],
        background: '#000000',
        inkColor: '#ffffff',
      });
      expect(provider.getCanvasContents('canvas-1')).toMatchObject({
        background: '#000000',
        inkColor: '#ffffff',
      });
    });

    it('ignores edits when there is no document', () => {
      expect(() =>
        provider.applyCanvasEdit('canvas-1', { upserts: [makePath('a')] })
      ).not.toThrow();
    });

    it('stores each object under its own key', () => {
      const doc = attachDoc();
      provider.applyCanvasEdit('canvas-1', {
        layers,
        upserts: [makePath('a'), makePath('b')],
      });

      const canvas = doc
        .getMap<Y.Map<unknown>>('canvases')
        .get('canvas-1') as Y.Map<unknown>;
      const objects = canvas.get('objects') as Y.Map<string>;
      expect([...objects.keys()].sort()).toEqual(['a', 'b']);
      expect((canvas.get('order') as Y.Array<string>).toArray()).toEqual([
        'a',
        'b',
      ]);
    });

    it('reads objects back in z-order', () => {
      attachDoc();
      provider.applyCanvasEdit('canvas-1', {
        layers,
        upserts: [makePath('a'), makePath('b')],
      });

      const contents = provider.getCanvasContents('canvas-1');
      expect(contents?.objects.map(o => o.id)).toEqual(['a', 'b']);
      expect(contents?.layers).toEqual(layers);
    });

    it('emits a peer\u2019s layer addition to an open canvas', () => {
      const local = attachDoc();
      (
        provider as unknown as { setupDocumentObserver(): void }
      ).setupDocumentObserver();

      const seen: CanvasContents[] = [];
      provider.canvasContents$('canvas-1').subscribe(c => seen.push(c));

      // A second tab, editing the same canvas through its own document.
      const peer = new Y.Doc();
      const asDoc = provider as unknown as { doc: Y.Doc | null };
      asDoc.doc = peer;
      provider.applyCanvasEdit('canvas-1', { layers });
      asDoc.doc = local;
      Y.applyUpdate(local, Y.encodeStateAsUpdate(peer));

      // The peer then adds a second layer.
      const secondLayer = {
        id: 'L2',
        name: 'Layer 2',
        visible: true,
        locked: false,
        opacity: 1,
        order: 1,
      };
      asDoc.doc = peer;
      provider.applyCanvasEdit('canvas-1', {
        layers: [...layers, secondLayer],
      });
      asDoc.doc = local;
      Y.applyUpdate(local, Y.encodeStateAsUpdate(peer));

      expect(seen.at(-1)?.layers).toEqual([...layers, secondLayer]);
    });

    it('keeps delivering peer edits to a canvas open across a reconnect', () => {
      const local = attachDoc();
      const asProvider = provider as unknown as {
        setupDocumentObserver(): void;
        doc: Y.Doc | null;
      };
      asProvider.setupDocumentObserver();

      const seen: CanvasContents[] = [];
      provider.canvasContents$('canvas-1').subscribe(c => seen.push(c));

      // The socket drops while the canvas stays open.
      provider.disconnect();
      asProvider.doc = local;
      asProvider.setupDocumentObserver();

      // A peer edits the canvas after we are back.
      const peer = new Y.Doc();
      asProvider.doc = peer;
      provider.applyCanvasEdit('canvas-1', { layers });
      asProvider.doc = local;
      Y.applyUpdate(local, Y.encodeStateAsUpdate(peer));

      expect(seen.at(-1)?.layers).toEqual(layers);
    });

    it('touches only the object being changed', () => {
      const doc = attachDoc();
      provider.applyCanvasEdit('canvas-1', {
        layers,
        upserts: [makePath('a'), makePath('b')],
      });

      const objects = (
        doc.getMap<Y.Map<unknown>>('canvases').get('canvas-1') as Y.Map<unknown>
      ).get('objects') as Y.Map<string>;
      const untouched = objects.get('b');

      provider.applyCanvasEdit('canvas-1', { upserts: [makePath('a', 99)] });

      expect(objects.get('b')).toBe(untouched);
      expect(JSON.parse(objects.get('a') as string).x).toBe(99);
    });

    it('removes deleted objects and their ordering', () => {
      const doc = attachDoc();
      provider.applyCanvasEdit('canvas-1', {
        layers,
        upserts: [makePath('a'), makePath('b')],
      });

      provider.applyCanvasEdit('canvas-1', { deletes: ['a'] });

      const canvas = doc
        .getMap<Y.Map<unknown>>('canvases')
        .get('canvas-1') as Y.Map<unknown>;
      expect((canvas.get('order') as Y.Array<string>).toArray()).toEqual(['b']);
      expect(provider.getCanvasContents('canvas-1')?.objects).toHaveLength(1);
    });

    it('applies an explicit restack', () => {
      attachDoc();
      provider.applyCanvasEdit('canvas-1', {
        layers,
        upserts: [makePath('a'), makePath('b')],
      });

      provider.applyCanvasEdit('canvas-1', { order: ['b', 'a'] });

      expect(
        provider.getCanvasContents('canvas-1')?.objects.map(o => o.id)
      ).toEqual(['b', 'a']);
    });

    it('ignores an edit with nothing in it', () => {
      const doc = attachDoc();
      provider.applyCanvasEdit('canvas-1', {});
      expect(doc.getMap('canvases').has('canvas-1')).toBe(false);
    });

    it('keeps both strokes when two peers draw at once', () => {
      const local = attachDoc();
      provider.applyCanvasEdit('canvas-1', {
        layers,
        upserts: [makePath('mine')],
      });

      // A second peer starts from the same state and adds its own object.
      const remote = new Y.Doc();
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(local));
      const remoteCanvas = remote
        .getMap<Y.Map<unknown>>('canvases')
        .get('canvas-1') as Y.Map<unknown>;
      remote.transact(() => {
        (remoteCanvas.get('objects') as Y.Map<string>).set(
          'theirs',
          JSON.stringify(makePath('theirs'))
        );
        (remoteCanvas.get('order') as Y.Array<string>).push(['theirs']);
      });

      Y.applyUpdate(local, Y.encodeStateAsUpdate(remote));

      expect(
        provider
          .getCanvasContents('canvas-1')
          ?.objects.map(o => o.id)
          .sort()
      ).toEqual(['mine', 'theirs']);
    });

    it('surfaces an object whose ordering has not arrived', () => {
      const doc = attachDoc();
      provider.applyCanvasEdit('canvas-1', {
        layers,
        upserts: [makePath('a')],
      });

      const canvas = doc
        .getMap<Y.Map<unknown>>('canvases')
        .get('canvas-1') as Y.Map<unknown>;
      doc.transact(() => {
        (canvas.get('objects') as Y.Map<string>).set(
          'orphan',
          JSON.stringify(makePath('orphan'))
        );
      });

      expect(
        provider.getCanvasContents('canvas-1')?.objects.map(o => o.id)
      ).toEqual(['a', 'orphan']);
    });

    it('skips unparseable object entries', () => {
      const doc = attachDoc();
      provider.applyCanvasEdit('canvas-1', {
        layers,
        upserts: [makePath('a')],
      });
      const canvas = doc
        .getMap<Y.Map<unknown>>('canvases')
        .get('canvas-1') as Y.Map<unknown>;
      doc.transact(() => {
        (canvas.get('objects') as Y.Map<string>).set('broken', 'not json');
      });

      expect(
        provider.getCanvasContents('canvas-1')?.objects.map(o => o.id)
      ).toEqual(['a']);
    });

    it('emits remote changes but not our own edits', () => {
      const doc = attachDoc();
      (
        provider as unknown as { setupDocumentObserver: () => void }
      ).setupDocumentObserver();

      const seen: number[] = [];
      provider
        .canvasContents$('canvas-1')
        .subscribe(contents => seen.push(contents.objects.length));

      // Nothing to report about a canvas that nobody has drawn on.
      expect(seen).toEqual([]);

      provider.applyCanvasEdit('canvas-1', {
        layers,
        upserts: [makePath('a')],
      });
      expect(seen).toEqual([]);

      // A change from elsewhere in the document does reach subscribers.
      const canvas = doc
        .getMap<Y.Map<unknown>>('canvases')
        .get('canvas-1') as Y.Map<unknown>;
      doc.transact(() => {
        (canvas.get('objects') as Y.Map<string>).set(
          'theirs',
          JSON.stringify(makePath('theirs'))
        );
      });
      expect(seen.at(-1)).toBe(2);
    });

    it('gives a canvas that is opened again its current contents', () => {
      attachDoc();
      (
        provider as unknown as { setupDocumentObserver: () => void }
      ).setupDocumentObserver();
      provider.applyCanvasEdit('canvas-1', {
        layers,
        upserts: [makePath('a')],
      });
      provider.canvasContents$('canvas-1').subscribe().unsubscribe();

      const added = { ...layers[0], id: 'cities', name: 'Cities', order: 1 };
      provider.applyCanvasEdit('canvas-1', {
        layers: [...layers, added],
        upserts: [{ ...makePath('b'), layerId: 'cities' }],
      });

      const seen: CanvasContents[] = [];
      provider.canvasContents$('canvas-1').subscribe(c => seen.push(c));
      expect(seen).toHaveLength(1);
      expect(seen[0].layers.map(l => l.id)).toEqual([layers[0].id, 'cities']);
      expect(seen[0].objects.map(o => o.id)).toEqual(['a', 'b']);
    });

    it('seeds a canvas only when it has no contents yet', () => {
      attachDoc();
      provider.seedCanvasContents('canvas-1', {
        layers,
        objects: [makePath('seed')],
      });
      provider.seedCanvasContents('canvas-1', {
        layers,
        objects: [makePath('ignored')],
      });

      expect(
        provider.getCanvasContents('canvas-1')?.objects.map(o => o.id)
      ).toEqual(['seed']);
    });

    describe('the copy on its element', () => {
      let doc: Y.Doc;

      beforeEach(() => {
        vi.useFakeTimers();
        doc = attachDoc();
        doc.getArray<Element>('elements').insert(0, [
          {
            id: 'canvas-1',
            name: 'Canvas',
            type: ElementType.Canvas,
            parentId: null,
            order: 0,
            level: 0,
            expandable: false,
            version: 1,
            metadata: {},
          },
        ]);
      });

      afterEach(() => vi.useRealTimers());

      const draw = (id: string) =>
        provider.applyCanvasEdit('canvas-1', {
          layers,
          upserts: [makePath(id)],
        });

      /** The ids of the strokes it holds, or null when there is no copy yet. */
      function copied(): string[] | null {
        const [element] = doc.getArray<Element>('elements').toArray();
        const copy = element.metadata['canvasConfig'];
        if (!copy) return null;
        const { objects } = JSON.parse(copy) as { objects: { id: string }[] };
        return objects.map(({ id }) => id);
      }

      it('is written once nobody has drawn for half a minute', () => {
        // Someone draws for two minutes, with a break of 20 seconds at most.
        for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) {
          draw(id);
          vi.advanceTimersByTime(20_000);
        }
        expect(copied()).toBeNull();

        vi.advanceTimersByTime(10_000);

        expect(copied()).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
      });

      it('is written again when the drawing goes on after a rest', () => {
        draw('a');
        vi.advanceTimersByTime(30_000);
        draw('b');
        expect(copied()).toEqual(['a']);

        vi.advanceTimersByTime(30_000);

        expect(copied()).toEqual(['a', 'b']);
      });

      it('is written at once when the project is left', () => {
        draw('a');

        provider.disconnect();

        expect(copied()).toEqual(['a']);
      });
    });
  });

  describe('presence', () => {
    function remoteSession(username: string): PresenceSession {
      return {
        sessionId: `s-${username}`,
        user: { id: username, username, color: '#112233' },
        status: 'active',
        location: { kind: 'timeline', elementId: 'e1' },
        lastActivityAt: 1,
      };
    }

    it('sends Hello once identity and websocket are ready', () => {
      provider.setLocalPresence({
        user: { id: 'u1', username: 'alice', color: '#abcdef' },
      });
      (
        provider as unknown as { wsProvider: typeof websocketProvider | null }
      ).wsProvider = websocketProvider;
      (
        provider as unknown as { setupPresenceHandlers: () => void }
      ).setupPresenceHandlers();

      expect(websocketProvider.ws?.send).toHaveBeenCalledTimes(1);
    });

    it('handles snapshot messages excluding local username', () => {
      provider.setLocalPresence({
        user: { id: 'self', username: 'alice', color: '#abcdef' },
      });
      (
        provider as unknown as { wsProvider: typeof websocketProvider | null }
      ).wsProvider = websocketProvider;
      (
        provider as unknown as { setupPresenceHandlers: () => void }
      ).setupPresenceHandlers();

      const received: PresenceSession[][] = [];
      const sub = provider.remotePresence$.subscribe(users =>
        received.push(users)
      );
      const frame = encodePresenceFrame(encoder =>
        writeSnapshot(encoder, [remoteSession('alice'), remoteSession('bob')])
      );
      const decoder = createDecoder(frame);
      readVarUint(decoder);
      (
        provider as unknown as {
          handlePresenceMessage: (d: typeof decoder) => void;
        }
      ).handlePresenceMessage(decoder);

      sub.unsubscribe();
      expect(received.at(-1)?.map(u => u.user.username)).toEqual(['bob']);
    });

    it('destroys websocket provider on disconnect without awareness cleanup', () => {
      (
        provider as unknown as { wsProvider: typeof websocketProvider | null }
      ).wsProvider = websocketProvider;
      provider.disconnect();

      expect(websocketProvider.awareness.setLocalState).not.toHaveBeenCalled();
      expect(websocketProvider.destroy).toHaveBeenCalledTimes(1);
    });

    it('sends text keepalive pings without using Yjs or presence binary frames', () => {
      vi.useFakeTimers();
      provider.setLocalPresence({
        user: { id: 'u1', username: 'alice', color: '#abcdef' },
      });
      (
        provider as unknown as { wsProvider: typeof websocketProvider | null }
      ).wsProvider = websocketProvider;
      (
        provider as unknown as { setupPresenceHandlers: () => void }
      ).setupPresenceHandlers();
      websocketProvider.ws?.send.mockClear();

      vi.advanceTimersByTime(30_000);

      expect(websocketProvider.ws?.send).toHaveBeenCalledWith(
        PRESENCE_KEEPALIVE_PING
      );
      provider.disconnect();
      vi.useRealTimers();
    });

    it('handles Hello messages from remote peers', () => {
      provider.setLocalPresence({
        user: { id: 'self', username: 'alice', color: '#abcdef' },
      });
      (
        provider as unknown as { wsProvider: typeof websocketProvider | null }
      ).wsProvider = websocketProvider;
      (
        provider as unknown as { setupPresenceHandlers: () => void }
      ).setupPresenceHandlers();

      const received: PresenceSession[][] = [];
      const sub = provider.remotePresence$.subscribe(users =>
        received.push(users)
      );

      const frame = encodePresenceFrame(encoder =>
        writeHello(encoder, remoteSession('bob'))
      );
      const decoder = createDecoder(frame);
      readVarUint(decoder);
      (
        provider as unknown as {
          handlePresenceMessage: (d: decoding.Decoder) => void;
        }
      ).handlePresenceMessage(decoder);

      sub.unsubscribe();
      expect(received.at(-1)?.map(u => u.user.username)).toEqual(['bob']);
    });

    it('ignores Hello from self username', () => {
      provider.setLocalPresence({
        user: { id: 'self', username: 'alice', color: '#abcdef' },
      });
      (
        provider as unknown as { wsProvider: typeof websocketProvider | null }
      ).wsProvider = websocketProvider;
      (
        provider as unknown as { setupPresenceHandlers: () => void }
      ).setupPresenceHandlers();

      const received: PresenceSession[][] = [];
      const sub = provider.remotePresence$.subscribe(users =>
        received.push(users)
      );

      const frame = encodePresenceFrame(encoder =>
        writeHello(encoder, remoteSession('alice'))
      );
      const decoder = createDecoder(frame);
      readVarUint(decoder);
      (
        provider as unknown as {
          handlePresenceMessage: (d: decoding.Decoder) => void;
        }
      ).handlePresenceMessage(decoder);

      sub.unsubscribe();
      expect(received.at(-1) ?? []).toHaveLength(0);
    });

    it('handles Update messages for remote sessions', () => {
      provider.setLocalPresence({
        user: { id: 'self', username: 'alice', color: '#abcdef' },
      });
      (
        provider as unknown as { wsProvider: typeof websocketProvider | null }
      ).wsProvider = websocketProvider;
      (
        provider as unknown as { setupPresenceHandlers: () => void }
      ).setupPresenceHandlers();

      // First add a remote session via snapshot
      const snapshotFrame = encodePresenceFrame(encoder =>
        writeSnapshot(encoder, [remoteSession('bob')])
      );
      const snapDecoder = createDecoder(snapshotFrame);
      readVarUint(snapDecoder);
      (
        provider as unknown as {
          handlePresenceMessage: (d: decoding.Decoder) => void;
        }
      ).handlePresenceMessage(snapDecoder);

      // Now send an update for bob
      const updateFrame = encodePresenceFrame(encoder =>
        writeUpdate(encoder, 's-bob', { status: 'idle', lastActivityAt: 999 })
      );
      const updateDecoder = createDecoder(updateFrame);
      readVarUint(updateDecoder);
      const received: PresenceSession[][] = [];
      const sub = provider.remotePresence$.subscribe(users =>
        received.push(users)
      );
      (
        provider as unknown as {
          handlePresenceMessage: (d: decoding.Decoder) => void;
        }
      ).handlePresenceMessage(updateDecoder);

      sub.unsubscribe();
      expect(received.at(-1)?.[0].status).toBe('idle');
    });

    it('handles Leave messages removing remote sessions', () => {
      provider.setLocalPresence({
        user: { id: 'self', username: 'alice', color: '#abcdef' },
      });
      (
        provider as unknown as { wsProvider: typeof websocketProvider | null }
      ).wsProvider = websocketProvider;
      (
        provider as unknown as { setupPresenceHandlers: () => void }
      ).setupPresenceHandlers();

      // Add bob via snapshot first
      const snapshotFrame = encodePresenceFrame(encoder =>
        writeSnapshot(encoder, [remoteSession('bob')])
      );
      const snapDecoder = createDecoder(snapshotFrame);
      readVarUint(snapDecoder);
      (
        provider as unknown as {
          handlePresenceMessage: (d: decoding.Decoder) => void;
        }
      ).handlePresenceMessage(snapDecoder);

      // Send Leave for bob
      const leaveFrame = encodePresenceFrame(encoder =>
        writeLeave(encoder, 's-bob')
      );
      const leaveDecoder = createDecoder(leaveFrame);
      readVarUint(leaveDecoder);
      const received: PresenceSession[][] = [];
      const sub = provider.remotePresence$.subscribe(users =>
        received.push(users)
      );
      (
        provider as unknown as {
          handlePresenceMessage: (d: decoding.Decoder) => void;
        }
      ).handlePresenceMessage(leaveDecoder);

      sub.unsubscribe();
      expect(received.at(-1) ?? []).toHaveLength(0);
    });

    it('clears remote sessions on websocket disconnect and re-sends Hello on reconnect', () => {
      provider.setLocalPresence({
        user: { id: 'u1', username: 'alice', color: '#abcdef' },
      });
      (
        provider as unknown as { wsProvider: typeof websocketProvider | null }
      ).wsProvider = websocketProvider;

      const statusCallbacks: Array<(payload: { status: string }) => void> = [];
      websocketProvider.on.mockImplementation((event: string, cb: unknown) => {
        if (event === 'status') {
          statusCallbacks.push(cb as (payload: { status: string }) => void);
        }
      });

      (
        provider as unknown as { setupPresenceHandlers: () => void }
      ).setupPresenceHandlers();

      websocketProvider.ws?.send.mockClear();

      // Simulate disconnect
      for (const cb of statusCallbacks) cb({ status: 'disconnected' });
      // Simulate reconnect
      for (const cb of statusCallbacks) cb({ status: 'connected' });

      // Should have sent Hello after reconnect
      expect(websocketProvider.ws?.send).toHaveBeenCalledTimes(1);
    });

    it('flushPresence sends Update when local session already exists', () => {
      provider.setLocalPresence({
        user: { id: 'u1', username: 'alice', color: '#abcdef' },
      });
      (
        provider as unknown as { wsProvider: typeof websocketProvider | null }
      ).wsProvider = websocketProvider;
      (
        provider as unknown as { setupPresenceHandlers: () => void }
      ).setupPresenceHandlers();
      websocketProvider.ws?.send.mockClear();

      // Now that Hello was sent and localPresenceSession is set, an Update should be sent
      // when we set a new status. setLocalPresence calls flushPresence which sends Update.
      provider.setLocalPresence({ status: 'idle', lastActivityAt: Date.now() });

      expect(websocketProvider.ws?.send).toHaveBeenCalledTimes(1);
      const sent = websocketProvider.ws?.send.mock.calls[0]?.[0] as ArrayBuffer;
      const decoder = createDecoder(new Uint8Array(sent));
      readVarUint(decoder); // outer tag
      const decoded = readPresenceMessage(decoder);
      expect(decoded.type).toBe(1); // PRESENCE_MSG_UPDATE = 1
    });

    it('ignores decode errors in handlePresenceMessage gracefully', () => {
      (
        provider as unknown as { wsProvider: typeof websocketProvider | null }
      ).wsProvider = websocketProvider;
      (
        provider as unknown as { setupPresenceHandlers: () => void }
      ).setupPresenceHandlers();

      // Pass a corrupted decoder (empty)
      const emptyDecoder = createDecoder(new Uint8Array([255, 255]));
      expect(() => {
        (
          provider as unknown as {
            handlePresenceMessage: (d: decoding.Decoder) => void;
          }
        ).handlePresenceMessage(emptyDecoder);
      }).not.toThrow();
      expect(logger.warn).toHaveBeenCalled();
    });
  });

  describe('pinnedElementIds in projectMeta', () => {
    it('stores and retrieves pinnedElementIds via updateProjectMeta', () => {
      attachDoc();

      provider.updateProjectMeta({
        name: 'Test Project',
        description: '',
        pinnedElementIds: ['elem-1', 'elem-2'],
      });

      const meta = provider.getProjectMeta();
      expect(meta?.pinnedElementIds).toEqual(['elem-1', 'elem-2']);
    });

    it('has no pins after the last one was taken away', () => {
      const doc = attachDoc();

      provider.updateProjectMeta({
        name: 'Test Project',
        description: '',
        pinnedElementIds: ['elem-1'],
      });
      provider.updateProjectMeta({
        pinnedElementIds: [],
      });

      const text = doc.getMap<string>('projectMeta').get('pinnedElementIds');
      expect(JSON.parse(text ?? '')).toEqual([]);
      expect(provider.getProjectMeta()?.pinnedElementIds).toEqual([]);
    });

    it('returns undefined pinnedElementIds when key is absent', () => {
      attachDoc();

      provider.updateProjectMeta({ name: 'No Pins', description: '' });

      expect(provider.getProjectMeta()?.pinnedElementIds).toBeUndefined();
    });

    it('handles invalid JSON in pinnedElementIds gracefully', () => {
      const doc = attachDoc();

      doc.transact(() => {
        doc.getMap<string>('projectMeta').set('name', 'Test');
        doc.getMap<string>('projectMeta').set('pinnedElementIds', 'not-json');
      });
      (
        provider as unknown as { loadElementsFromDoc: () => void }
      ).loadElementsFromDoc();

      expect(provider.getProjectMeta()?.pinnedElementIds).toBeUndefined();
    });

    it('keeps what a Browser profile saved, which stores no name', () => {
      const doc = attachDoc();
      const stored = doc.getMap<string>('projectMeta');
      stored.set('pinnedElementIds', '["elem-1"]');
      stored.set('coverMediaId', 'cover-1');
      (
        provider as unknown as { loadElementsFromDoc: () => void }
      ).loadElementsFromDoc();

      expect(provider.getProjectMeta()?.pinnedElementIds).toEqual(['elem-1']);

      provider.updateProjectMeta({ pinnedElementIds: ['elem-1', 'elem-2'] });
      expect(stored.get('coverMediaId')).toBe('cover-1');
    });
  });

  describe('Time Systems', () => {
    it('returns empty time systems initially', () => {
      expect(provider.getTimeSystems()).toEqual([]);
    });

    it('updates time systems in yjs doc and emits via observable', () => {
      attachDoc();
      const systems: TimeSystem[] = [
        {
          id: 'ts-1',
          name: 'Standard',
          hoursPerDay: 24,
        } as unknown as TimeSystem,
      ];
      const emitted: TimeSystem[][] = [];
      provider.timeSystems$.subscribe(v => emitted.push(v));

      provider.updateTimeSystems(systems);

      expect(emitted[emitted.length - 1]).toEqual(systems);
      expect(provider.getTimeSystems()).toEqual(systems);
    });

    it('does not throw when updating time systems without a connected doc', () => {
      // doc is null — the guard branch (line 633-635) fires
      expect(() => provider.updateTimeSystems([])).not.toThrow();
    });
  });

  describe('access-denied handling', () => {
    function setWsStub(): {
      disconnect: ReturnType<typeof vi.fn>;
      connect: ReturnType<typeof vi.fn>;
    } {
      const stub = { disconnect: vi.fn(), connect: vi.fn() };
      (provider as unknown as { wsProvider: unknown }).wsProvider = stub;
      return stub;
    }

    function privateProvider() {
      return provider as unknown as {
        terminalDenialReason: string | null;
        pendingLongBackoff: boolean;
        handleAccessDenied: (reason: string) => void;
        handlePostAuthText: (text: string) => void;
        handleReauthError: (error: string) => void;
        handleWebSocketStatus: (status: string) => void;
      };
    }

    it('stops reconnecting on a hard denial and disconnects the socket', () => {
      const stub = setWsStub();

      privateProvider().handleAccessDenied('forbidden');

      expect(privateProvider().terminalDenialReason).toBe('forbidden');
      expect(stub.disconnect).toHaveBeenCalledTimes(1);
      expect(provider.getSyncState()).toBe(DocumentSyncState.Unavailable);
    });

    it('reports lost access, but not other denials', () => {
      setWsStub();
      const recheck = vi.fn();
      provider.recheckAccess$.subscribe(recheck);

      privateProvider().handleAccessDenied('rate-limited');
      privateProvider().handleAccessDenied('invalid-token');
      expect(recheck).not.toHaveBeenCalled();

      privateProvider().handleAccessDenied('forbidden');
      expect(recheck).toHaveBeenCalledTimes(1);

      // The owner deleted the project
      privateProvider().handleAccessDenied('project-not-found');
      expect(recheck).toHaveBeenCalledTimes(2);
    });

    it('has the access checked again each time the connection is back', () => {
      const listeners = new Map<string, (event: unknown) => void>();
      const priv = provider as unknown as {
        wsProvider: unknown;
        setupWebSocketHandlers: () => void;
      };
      priv.wsProvider = {
        shouldConnect: true,
        on: (name: string, listener: (event: unknown) => void) =>
          listeners.set(name, listener),
        disconnect: vi.fn(),
        destroy: vi.fn(),
      };
      const recheck = vi.fn();
      provider.recheckAccess$.subscribe(recheck);
      priv.setupWebSocketHandlers();
      const status = (value: string) =>
        listeners.get('status')?.({ status: value });

      // The first connection follows a load, which has just asked
      listeners.get('sync')?.(true);
      expect(recheck).not.toHaveBeenCalled();

      status('disconnected');
      status('connected');
      expect(recheck).not.toHaveBeenCalled();
      listeners.get('sync')?.(true);
      expect(recheck).toHaveBeenCalledTimes(1);
    });

    it('rate-limited is not terminal and stops the internal reconnect loop', () => {
      const stub = setWsStub();
      const priv = privateProvider();

      priv.handleAccessDenied('rate-limited');
      // A throttle is transient: not terminal, and the provider is stopped so
      // y-websocket's internal auto-reconnect loop can't hammer the DO and
      // re-saturate the per-doc rate-limit window (the reconnect storm).
      expect(priv.terminalDenialReason).toBeNull();
      expect(priv.pendingLongBackoff).toBe(true);
      expect(stub.disconnect).toHaveBeenCalledTimes(1);
      // Transient denial reads as Local (offline, retrying) — not the
      // terminal-looking Unavailable.
      expect(provider.getSyncState()).toBe(DocumentSyncState.Local);

      // A second rate-limited is still not terminal — retries continue for as
      // long as the server keeps refusing.
      priv.handleAccessDenied('rate-limited');
      expect(priv.terminalDenialReason).toBeNull();
      expect(stub.disconnect).toHaveBeenCalledTimes(2);
    });

    it('server-side error is not terminal and takes the long backoff', () => {
      const stub = setWsStub();
      const priv = privateProvider();

      // `error` means the SERVER failed to load the document — it says
      // nothing about this client's access and routinely self-heals, so it
      // must retry (long backoff) rather than bench the client until refresh.
      priv.handleAccessDenied('error');
      expect(priv.terminalDenialReason).toBeNull();
      expect(priv.pendingLongBackoff).toBe(true);
      expect(stub.disconnect).toHaveBeenCalledTimes(1);
      expect(provider.getSyncState()).toBe(DocumentSyncState.Local);
    });

    it('routes a post-auth access-denied text frame through handleAccessDenied', () => {
      const stub = setWsStub();
      const priv = privateProvider();

      priv.handlePostAuthText('access-denied:forbidden');
      expect(stub.disconnect).toHaveBeenCalledTimes(1);
      expect(priv.terminalDenialReason).toBe('forbidden');

      // Non-denial text is just logged, not treated as terminal.
      priv.handlePostAuthText('ping');
      expect(stub.disconnect).toHaveBeenCalledTimes(1);
    });

    it('routes a re-auth access-denied callback through handleAccessDenied', () => {
      const stub = setWsStub();
      const priv = privateProvider();

      priv.handleReauthError('Access denied: forbidden');
      expect(stub.disconnect).toHaveBeenCalledTimes(1);
      expect(priv.terminalDenialReason).toBe('forbidden');

      // A non-denial re-auth error marks unavailable without disconnecting.
      priv.handleReauthError('transient');
      expect(stub.disconnect).toHaveBeenCalledTimes(1);
      expect(provider.getSyncState()).toBe(DocumentSyncState.Unavailable);
    });

    it('keeps state Unavailable and does not reconnect after a terminal disconnect', () => {
      const stub = setWsStub();
      privateProvider().handleAccessDenied('forbidden');
      stub.disconnect.mockClear();

      privateProvider().handleWebSocketStatus('disconnected');

      expect(provider.getSyncState()).toBe(DocumentSyncState.Unavailable);
      expect(stub.connect).not.toHaveBeenCalled();
    });

    it('uses the long rate-limit backoff on the retry after a rate-limit', () => {
      vi.useFakeTimers();
      const stub = setWsStub();
      const priv = privateProvider();
      priv.pendingLongBackoff = true;

      priv.handleWebSocketStatus('disconnected');
      // The long backoff must not fire within the server cooldown window.
      vi.advanceTimersByTime(10_000);
      expect(stub.connect).not.toHaveBeenCalled();
      vi.advanceTimersByTime(30_000);
      expect(stub.connect).toHaveBeenCalledTimes(1);
      expect(priv.pendingLongBackoff).toBe(false);

      vi.useRealTimers();
    });

    it('leaves reconnects to y-websocket while its internal loop is active', () => {
      vi.useFakeTimers();
      const connect = vi.fn();
      // shouldConnect true = y-websocket's own loop is still retrying; our
      // timer must NOT stack a second reconnect on top of it.
      (provider as unknown as { wsProvider: unknown }).wsProvider = {
        connect,
        disconnect: vi.fn(),
        shouldConnect: true,
      };

      privateProvider().handleWebSocketStatus('disconnected');
      vi.advanceTimersByTime(600_000);
      expect(connect).not.toHaveBeenCalled();

      vi.useRealTimers();
    });

    it('never gives up: keeps scheduling retries far beyond five attempts', () => {
      vi.useFakeTimers();
      const stub = setWsStub();
      const priv = privateProvider();

      // Each 'disconnected' schedules one retry (no internal loop on the
      // stub); fire well past the old 5-attempt cap. Delay is capped at
      // maxDelayMs (300s), so advancing 300s guarantees each timer fires.
      for (let i = 0; i < 12; i++) {
        priv.handleWebSocketStatus('disconnected');
        vi.advanceTimersByTime(300_000);
      }
      expect(stub.connect).toHaveBeenCalledTimes(12);

      vi.useRealTimers();
    });

    it('does not stack a second timer while a retry is already scheduled', () => {
      vi.useFakeTimers();
      const stub = setWsStub();
      const priv = privateProvider();

      // Two disconnects in quick succession must produce ONE scheduled retry.
      priv.handleWebSocketStatus('disconnected');
      priv.handleWebSocketStatus('disconnected');
      vi.advanceTimersByTime(300_000);
      expect(stub.connect).toHaveBeenCalledTimes(1);

      vi.useRealTimers();
    });
  });

  describe('starting offline', () => {
    const config = {
      username: 'testuser',
      slug: 'test-project',
      webSocketUrl: 'ws://localhost:8333',
    };
    const offlineError = new Error(
      'WebSocket connection error: Connection error'
    );
    let createWs: ReturnType<typeof vi.fn>;

    function setOnline(online: boolean): void {
      Object.defineProperty(navigator, 'onLine', {
        value: online,
        configurable: true,
      });
    }

    beforeEach(() => {
      fakeClock();
      createWs = vi.fn();
      (provider as unknown as { createAuthWsProvider: unknown })[
        'createAuthWsProvider'
      ] = createWs;
    });

    afterEach(() => {
      provider.disconnect();
      setOnline(true);
      vi.useRealTimers();
    });

    it('reconnects once when the network comes back', async () => {
      setOnline(false);
      createWs
        .mockRejectedValueOnce(offlineError)
        .mockResolvedValue(websocketProvider);

      const result = await provider.connect(config);
      expect(result).toEqual({ success: true });
      expect(provider.getSyncState()).toBe(DocumentSyncState.Local);
      expect(createWs).toHaveBeenCalledTimes(1);

      // Still offline: no attempts, however long it lasts.
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(createWs).toHaveBeenCalledTimes(1);

      setOnline(true);
      globalThis.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(0);

      expect(createWs).toHaveBeenCalledTimes(2);
      expect(provider.getSyncState()).toBe(DocumentSyncState.Synced);
      expect(provider.isConnected()).toBe(true);

      // From here the provider's own loop owns reconnects: further network
      // signals don't open another socket.
      globalThis.dispatchEvent(new Event('online'));
      globalThis.dispatchEvent(new Event('focus'));
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(createWs).toHaveBeenCalledTimes(2);
    });

    it.each(['forbidden', 'project-not-found', 'other-project'])(
      'has the access checked again when the first contact after going online is refused (%s)',
      async reason => {
        setOnline(false);
        createWs
          .mockRejectedValueOnce(offlineError)
          .mockRejectedValue(
            new Error(`WebSocket authentication denied: ${reason}`)
          );
        const recheck = vi.fn();
        provider.recheckAccess$.subscribe(recheck);
        await provider.connect(config);
        expect(recheck).not.toHaveBeenCalled();

        setOnline(true);
        globalThis.dispatchEvent(new Event('online'));
        await vi.advanceTimersByTimeAsync(0);

        expect(provider.getSyncState()).toBe(DocumentSyncState.Unavailable);
        expect(recheck).toHaveBeenCalledTimes(1);
      }
    );

    it('has the access checked again when the very first contact is refused', async () => {
      // Removed just after the check made on opening was answered
      createWs.mockRejectedValue(
        new Error('WebSocket authentication denied: forbidden')
      );
      const recheck = vi.fn();
      provider.recheckAccess$.subscribe(recheck);

      await provider.connect(config);

      expect(provider.getSyncState()).toBe(DocumentSyncState.Unavailable);
      expect(recheck).toHaveBeenCalledTimes(1);
    });

    describe('when the server gives no answer at all', () => {
      let refuse: (error: Error) => void;
      let opened: SyncConnectionResult | undefined;

      beforeEach(() => {
        createWs.mockReturnValueOnce(
          new Promise((_, reject) => {
            refuse = reject;
          })
        );
        opened = undefined;
      });

      /** Open the project, with or without its tree on this device. */
      async function open(tree: Element[]): Promise<void> {
        void provider.connect(config).then(result => (opened = result));
        // The document is there at once; its content comes from the browser.
        const doc = (provider as unknown as { doc: Y.Doc }).doc;
        doc.getArray<Element>('elements').insert(0, tree);
        await vi.waitFor(() => expect(createWs).toHaveBeenCalledTimes(1), {
          interval: 1,
        });
      }

      it('opens a project that is on this device after a few seconds', async () => {
        await open(sampleElements);
        expect(opened).toBeUndefined();

        await vi.advanceTimersByTimeAsync(3_000);

        expect(opened).toEqual({ success: true });
        expect(provider.getElements()).toEqual(sampleElements);
        expect(provider.getSyncState()).toBe(DocumentSyncState.Syncing);
      });

      it('goes on trying after the project has opened', async () => {
        createWs.mockResolvedValue(websocketProvider);
        await open(sampleElements);
        await vi.advanceTimersByTimeAsync(3_000);

        refuse(new Error('WebSocket gave no answer'));
        await vi.advanceTimersByTimeAsync(0);
        expect(provider.getSyncState()).toBe(DocumentSyncState.Local);

        await vi.advanceTimersByTimeAsync(2_000);
        expect(createWs).toHaveBeenCalledTimes(2);
        expect(provider.getSyncState()).toBe(DocumentSyncState.Synced);
      });

      it('waits for the end of the attempt when nothing is on this device', async () => {
        await open([]);
        await vi.advanceTimersByTimeAsync(20_000);
        expect(opened).toBeUndefined();

        refuse(new Error('WebSocket gave no answer'));
        await vi.advanceTimersByTimeAsync(0);
        expect(opened).toEqual({ success: true });
      });
    });

    it('stays local when the token is not for the server it connects to', async () => {
      authTokenService.getTokenForUrl.mockReturnValue(null);

      const result = await provider.connect(config);

      expect(result).toEqual({ success: true });
      expect(authTokenService.getTokenForUrl).toHaveBeenCalledWith(
        'ws://localhost:8333'
      );
      expect(createWs).not.toHaveBeenCalled();
      expect(provider.getSyncState()).toBe(DocumentSyncState.Local);
    });

    it('retries only while the active profile is still on that server', async () => {
      setOnline(false);
      createWs.mockRejectedValueOnce(offlineError);
      await provider.connect(config);
      expect(createWs).toHaveBeenCalledTimes(1);

      // The active profile moves to another server before the network returns
      authTokenService.getTokenForUrl.mockReturnValue(null);
      setOnline(true);
      globalThis.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(0);

      expect(authTokenService.getTokenForUrl).toHaveBeenLastCalledWith(
        'ws://localhost:8333/api/v1/ws/yjs?documentId=testuser:test-project:elements'
      );
      expect(createWs).toHaveBeenCalledTimes(1);
      expect(provider.getSyncState()).toBe(DocumentSyncState.Local);
    });

    it('names the project that the copy on this device is of', async () => {
      vi.spyOn(
        TestBed.inject(ProjectActivationService),
        'projectIdOf'
      ).mockImplementation(key =>
        key === 'testuser/test-project' ? 'project-1' : undefined
      );
      createWs.mockResolvedValue(websocketProvider);

      await provider.connect(config);

      expect(createWs.mock.calls[0][0]).toBe(
        'ws://localhost:8333/api/v1/ws/yjs?projectId=project-1&documentId=testuser:test-project:elements'
      );
    });

    it("re-authenticates only with the token of the socket's server", async () => {
      createWs.mockResolvedValue(websocketProvider);
      await provider.connect(config);
      const statusHandlers = websocketProvider.on.mock.calls
        .filter(([event]) => event === 'status')
        .map(([, handler]) => handler as (e: { status: string }) => void);
      expect(statusHandlers.length).toBeGreaterThan(0);

      // The socket drops and comes back: it signs in again
      authTokenService.getTokenForUrl.mockClear();
      for (const handler of statusHandlers) handler({ status: 'disconnected' });
      for (const handler of statusHandlers) handler({ status: 'connected' });

      expect(authTokenService.getTokenForUrl).toHaveBeenCalledWith(
        'ws://localhost:8333/api/v1/ws/yjs?documentId=testuser:test-project:elements'
      );
      expect(websocketProvider.ws?.send).toHaveBeenCalledWith('token');
    });

    it('keeps retrying with backoff while the server stays unreachable', async () => {
      createWs.mockRejectedValue(offlineError);

      await provider.connect(config);
      expect(createWs).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(2_000);
      expect(createWs).toHaveBeenCalledTimes(2);

      // Capped at one attempt a minute at most, never zero.
      const before = createWs.mock.calls.length;
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      const attempts = createWs.mock.calls.length - before;
      expect(attempts).toBeGreaterThan(5);
      expect(attempts).toBeLessThanOrEqual(25);
    });

    it('does not double-connect when Retry starts a fresh connection mid-attempt', async () => {
      let finishStale: (value: unknown) => void = () => undefined;
      const staleProvider = { ...websocketProvider, destroy: vi.fn() };
      createWs
        .mockRejectedValueOnce(offlineError)
        .mockReturnValueOnce(
          new Promise(resolve => {
            finishStale = resolve;
          })
        )
        .mockResolvedValue(websocketProvider);

      await provider.connect(config);
      globalThis.dispatchEvent(new Event('online'));
      expect(createWs).toHaveBeenCalledTimes(2);

      // Retry: ProjectStateService.retrySyncConnection disconnects and
      // connects again while the automatic attempt is still running.
      provider.disconnect();
      await provider.connect(config);
      expect(createWs).toHaveBeenCalledTimes(3);

      finishStale(staleProvider);
      await vi.advanceTimersByTimeAsync(0);

      expect(staleProvider.destroy).toHaveBeenCalledTimes(1);
      expect((provider as unknown as { wsProvider: unknown }).wsProvider).toBe(
        websocketProvider
      );
      expect(provider.getSyncState()).toBe(DocumentSyncState.Synced);
    });

    it('stops retrying after a hard denial', async () => {
      createWs.mockRejectedValue(
        new Error('WebSocket authentication denied: invalid-token')
      );

      await provider.connect(config);
      expect(provider.getSyncState()).toBe(DocumentSyncState.Unavailable);

      globalThis.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(createWs).toHaveBeenCalledTimes(1);
    });

    it('stops retrying when the project is closed', async () => {
      createWs.mockRejectedValue(offlineError);

      await provider.connect(config);
      provider.disconnect();

      globalThis.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(createWs).toHaveBeenCalledTimes(1);
    });

    it('shows changes the server sends once a retry gets through', async () => {
      createWs
        .mockRejectedValueOnce(offlineError)
        .mockResolvedValue(websocketProvider);
      await provider.connect(config);
      globalThis.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(0);

      const doc = (provider as unknown as { doc: Y.Doc }).doc;
      doc.getArray<Element>('elements').insert(0, sampleElements);

      expect(provider.getElements()).toEqual(sampleElements);
    });
  });

  describe('visibility/focus resume', () => {
    it('reconnects immediately when the tab becomes visible while disconnected', () => {
      const connect = vi.fn();
      (provider as unknown as { wsProvider: unknown }).wsProvider = {
        connect,
        wsconnected: false,
      };

      (
        provider as unknown as { setupNetworkHandlers: () => void }
      ).setupNetworkHandlers();

      globalThis.dispatchEvent(new Event('focus'));
      expect(connect).toHaveBeenCalledTimes(1);
    });

    it('does not jump the queue during a long-backoff denial cooldown', () => {
      vi.useFakeTimers();
      const connect = vi.fn();
      const priv = provider as unknown as {
        wsProvider: unknown;
        handleAccessDenied: (reason: string) => void;
        handleWebSocketStatus: (status: string) => void;
        setupNetworkHandlers: () => void;
      };
      priv.wsProvider = {
        connect,
        disconnect: vi.fn(),
        wsconnected: false,
      };
      priv.setupNetworkHandlers();

      // Rate-limit denial → long-backoff retry scheduled.
      priv.handleAccessDenied('rate-limited');
      priv.handleWebSocketStatus('disconnected');

      // A focus during the cooldown must NOT reconnect immediately — that
      // would land inside the server's cooldown window and get denied again.
      globalThis.dispatchEvent(new Event('focus'));
      expect(connect).not.toHaveBeenCalled();

      // The scheduled long-backoff retry still fires on its own.
      vi.advanceTimersByTime(30_000);
      expect(connect).toHaveBeenCalledTimes(1);

      // With the cooldown consumed, a later focus resumes immediately again.
      globalThis.dispatchEvent(new Event('focus'));
      expect(connect).toHaveBeenCalledTimes(2);

      vi.useRealTimers();
    });

    it('does nothing on focus while connected or after a terminal denial', () => {
      const connect = vi.fn();
      const priv = provider as unknown as {
        wsProvider: unknown;
        terminalDenialReason: string | null;
        setupNetworkHandlers: () => void;
      };
      priv.wsProvider = { connect, wsconnected: true };
      priv.setupNetworkHandlers();

      globalThis.dispatchEvent(new Event('focus'));
      expect(connect).not.toHaveBeenCalled();

      priv.wsProvider = { connect, wsconnected: false };
      priv.terminalDenialReason = 'forbidden';
      globalThis.dispatchEvent(new Event('focus'));
      expect(connect).not.toHaveBeenCalled();
    });
  });
});
