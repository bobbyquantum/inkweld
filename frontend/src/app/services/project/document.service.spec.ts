import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Editor } from '@bobbyquantum/ngx-editor';
import { DocumentsService } from '@inkweld/api/documents.service';
import { type PresenceSession } from '@inkweld/presence';
import { proseTabDocumentId } from '@inkweld/project-library';
import { generateUserColor } from '@services/presence/user-color';
import { type Node as ProseMirrorDoc, Schema } from 'prosemirror-model';
import { EditorState, type Plugin } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { firstValueFrom, of } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  onTestFinished,
  vi,
} from 'vitest';
import { type DeepMockProxy } from 'vitest-mock-extended';
import { type WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';

import templateDocuments from '../../../../public/assets/project-templates/worldbuilding-empty/documents.json';
import {
  deleteDatabase,
  refuseWrites,
  seedDatabase,
} from '../../../testing/document-database';
import {
  linesIn,
  OpenChapter,
  paragraph,
  type,
} from '../../../testing/open-chapter';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { undo } from '../../components/editor-history';
import { extendedSchema } from '../../components/element-ref/extended-schema';
import { DocumentSyncState } from '../../models/document-sync-state';
import { AuthTokenService } from '../auth/auth-token.service';
import { CLOUD_SYNC_ORIGIN } from '../cloud-sync/cloud-sync-origin';
import { SetupService } from '../core/setup.service';
import { SystemConfigService } from '../core/system-config.service';
import {
  type DocumentPersistence,
  UnreadableDocumentError,
} from '../local/document-persistence';
import { DocumentStorageService } from '../local/document-storage.service';
import { ProjectActivationService } from '../local/project-activation.service';
import { type BroadcastSyncProvider } from '../sync/broadcast-sync.provider';
import { UnifiedUserService } from '../user/unified-user.service';
import { isKnownEmpty } from '../worldbuilding/entry-values';
import { WorldbuildingService } from '../worldbuilding/worldbuilding.service';
import { type DocumentConnection, DocumentService } from './document.service';
import { ProjectStateService } from './project-state.service';

// y-websocket is mocked globally in setup-vitest.ts
// @bobbyquantum/ngx-editor is only used as a type import — no mock needed
// authenticated-websocket-provider is mocked via service instance properties
// (vi.mock can't intercept local source files bundled by esbuild)

const testSchema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: {
      content: 'text*',
      group: 'block',
      parseDOM: [{ tag: 'p' }],
      toDOM: () => ['p', 0],
    },
    text: { group: 'inline' },
  },
});

describe('DocumentService', () => {
  let service: DocumentService;
  let mockProjectStateService: DeepMockProxy<ProjectStateService>;
  let mockDocumentsService: DeepMockProxy<DocumentsService>;
  let mockWebSocketProvider: DeepMockProxy<WebsocketProvider>;
  let _mockIndexedDbProvider: DeepMockProxy<DocumentPersistence>;
  let mockBroadcastProvider: BroadcastSyncProvider;
  let mockEditor: DeepMockProxy<Editor>;
  let mockSetupService: DeepMockProxy<SetupService>;
  let mockSystemConfigService: DeepMockProxy<SystemConfigService>;
  let mockUnifiedUserService: DeepMockProxy<UnifiedUserService>;
  let mockAuthTokenService: DeepMockProxy<AuthTokenService>;
  let mockCreateAuthWsProvider: ReturnType<typeof vi.fn>;
  let mockSetupWsReauth: ReturnType<typeof vi.fn>;

  const testDocumentId = 'testuser:test-project:test-doc';

  beforeEach(() => {
    // Reset mocks before each test
    vi.clearAllMocks();

    // Mock WebSocket and IndexedDB providers (these have side effects)
    mockWebSocketProvider = {
      on: vi.fn().mockReturnValue(() => {}), // Return cleanup function
      off: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
      destroy: vi.fn(),
      awareness: {
        setLocalState: vi.fn(),
        setLocalStateField: vi.fn(),
        getStates: () => new Map(),
      },
    } as unknown as DeepMockProxy<WebsocketProvider>;

    _mockIndexedDbProvider = {
      whenSynced: Promise.resolve(),
      close: vi.fn().mockResolvedValue(undefined),
    } as unknown as DeepMockProxy<DocumentPersistence>;

    mockBroadcastProvider = {
      destroy: vi.fn(),
    } as unknown as BroadcastSyncProvider;

    // Mock Editor (ngx-editor) - needs view property for real ProseMirror
    mockEditor = {
      view: {
        state: {
          plugins: [], // Real ProseMirror spreads this array
          doc: {
            textBetween: vi.fn().mockReturnValue(''),
            content: { size: 0 },
          },
          reconfigure: vi.fn().mockReturnValue({}),
        },
        updateState: vi.fn(),
        dispatch: vi.fn(),
      },
      state: {
        reconfigure: vi.fn().mockReturnValue({}),
      },
    } as unknown as DeepMockProxy<Editor>;
    // Note: WebsocketProvider is already mocked in setup-vitest.ts

    // Mock ProjectStateService
    // isLocallyCreatedElement returns true to bypass the empty-document guard
    // in tests (the guard is tested separately in project-state.service.spec.ts)
    mockProjectStateService = {
      isLocallyCreatedElement: vi.fn().mockReturnValue(true),
      project: vi.fn().mockReturnValue({
        username: 'testuser',
        slug: 'test-project',
      }),
    } as unknown as DeepMockProxy<ProjectStateService>;

    // Mock DocumentsService
    mockDocumentsService = {
      getDocument: vi.fn().mockReturnValue({
        content: '<p>Mocked document content</p>',
      }),
      saveDocument: vi.fn().mockReturnValue(Promise.resolve()),
      renderDocumentAsHtml: vi
        .fn()
        .mockReturnValue(of('<html>Rendered</html>')),
    } as unknown as DeepMockProxy<DocumentsService>;

    // Mock SetupService
    mockSetupService = {
      getWebSocketUrl: vi.fn().mockReturnValue('ws://localhost:8333'),
      getMode: vi.fn().mockReturnValue('server'),
    } as unknown as DeepMockProxy<SetupService>;

    // Mock SystemConfigService
    mockSystemConfigService = {
      isAiLintingEnabled: vi.fn().mockReturnValue(true),
      refreshSystemFeatures: vi.fn(),
    } as unknown as DeepMockProxy<SystemConfigService>;

    // Mock UnifiedUserService to prevent real API calls
    mockUnifiedUserService = {
      currentUser: vi.fn().mockReturnValue({
        id: 'test-user-id',
        username: 'testuser',
        name: 'Test User',
        enabled: true,
      }),
      isAuthenticated: vi.fn().mockReturnValue(true),
    } as unknown as DeepMockProxy<UnifiedUserService>;

    // Mock AuthTokenService. Sockets ask for the token by URL; every socket
    // here goes to the active server, so the lookup returns the token.
    const getToken = vi.fn().mockReturnValue('test-auth-token');
    mockAuthTokenService = {
      getToken,
      getTokenForUrl: vi.fn(() => getToken() as string | null),
    } as unknown as DeepMockProxy<AuthTokenService>;

    // Configure TestBed and inject service
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withXhr()),
        DocumentService,
        { provide: ProjectStateService, useValue: mockProjectStateService },
        { provide: DocumentsService, useValue: mockDocumentsService },
        { provide: SetupService, useValue: mockSetupService },
        { provide: SystemConfigService, useValue: mockSystemConfigService },
        { provide: UnifiedUserService, useValue: mockUnifiedUserService },
        { provide: AuthTokenService, useValue: mockAuthTokenService },
      ],
    });

    service = TestBed.inject(DocumentService);

    // Override websocket factory functions on the service instance
    // (vi.mock can't intercept local source files bundled by esbuild)
    mockCreateAuthWsProvider = vi.fn().mockResolvedValue(mockWebSocketProvider);
    mockSetupWsReauth = vi.fn();
    service['createAuthWsProvider'] = mockCreateAuthWsProvider as any;
    service['setupWsReauth'] = mockSetupWsReauth as any;

    // Mock window location for WebSocket URL
    // Include reload() to prevent unhandled exceptions from leaked timers
    // Use vi.stubGlobal so vi.unstubAllGlobals() in global afterEach restores it
    vi.stubGlobal('location', {
      protocol: 'http:',
      host: 'localhost:4200',
      reload: () => {},
      href: 'http://localhost:4200/',
      origin: 'http://localhost:4200',
      pathname: '/',
      search: '',
      hash: '',
    });
  });

  afterEach(() => {
    // Clean up all document connections to prevent memory leaks and async issues.
    service.disconnect();
    vi.restoreAllMocks();
  });

  describe('Document Connection Management', () => {
    it('should create new document connection', async () => {
      await service.setupCollaboration(mockEditor, testDocumentId);

      expect(service.isConnected(testDocumentId)).toBe(true);
    });

    it('should reuse existing document connection', async () => {
      // First connection
      await service.setupCollaboration(mockEditor, testDocumentId);
      // Second connection attempt
      await service.setupCollaboration(mockEditor, testDocumentId);

      expect(service.isConnected(testDocumentId)).toBe(true);
    });

    it('should disconnect specific document', async () => {
      await service.setupCollaboration(mockEditor, testDocumentId);
      service.disconnect(testDocumentId);

      expect(service.isConnected(testDocumentId)).toBe(false);
    });

    it('should disconnect all documents', async () => {
      await service.setupCollaboration(mockEditor, testDocumentId);
      service.disconnect();

      expect(service.isConnected(testDocumentId)).toBe(false);
    });
  });

  describe('Sync Status Management', () => {
    /** Capture provider callbacks, then open the document. */
    async function connectAndCaptureCallbacks(): Promise<
      Record<string, (payload: unknown) => void>
    > {
      const callbacks: Record<string, (payload: unknown) => void> = {};
      mockWebSocketProvider.on.mockImplementation(
        (event: string, callback: any) => {
          callbacks[event] = callback;
          return () => {};
        }
      );
      await service.setupCollaboration(mockEditor, testDocumentId);
      // connectWebSocketInBackground is fire-and-forget
      await vi.waitFor(() => expect(callbacks['status']).toBeDefined());
      return callbacks;
    }

    it('should report Synced once the authenticated provider is up', async () => {
      await connectAndCaptureCallbacks();

      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Synced
      );
    });

    it('should return to Synced when the WebSocket reconnects', async () => {
      const callbacks = await connectAndCaptureCallbacks();
      // Swallow the reconnect the 'disconnected' handler schedules
      vi.spyOn(globalThis, 'setTimeout').mockReturnValue(
        1 as unknown as ReturnType<typeof setTimeout>
      );

      callbacks['status']({ status: 'disconnected' });
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Local
      );

      callbacks['status']({ status: 'connected' });
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Synced
      );
    });

    it('should fall back to Local on a WebSocket connection error', async () => {
      const callbacks = await connectAndCaptureCallbacks();
      callbacks['connection-error'](new Error('Connection refused'));

      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Local
      );
    });

    it('should initialize with Offline status', () => {
      let currentStatus: DocumentSyncState | undefined;
      TestBed.runInInjectionContext(() => {
        const syncStatus = service.getSyncStatusSignal(testDocumentId);
        currentStatus = syncStatus();
      });

      expect(currentStatus).toBe(DocumentSyncState.Local);
    });
  });

  describe('Document Import/Export', () => {
    it('should export document content', async () => {
      await service.setupCollaboration(mockEditor, testDocumentId);
      service.importDocument(testDocumentId, '<paragraph>Hello</paragraph>');

      const content = await firstValueFrom(
        service.exportDocument(testDocumentId)
      );

      expect(content).toBe('<paragraph>Hello</paragraph>');
    });

    it('should throw error when exporting non-existent document', () => {
      expect(() => service.exportDocument('non-existent')).toThrow(
        'No connection found for document non-existent'
      );
    });

    it('should import document content into the connected document', async () => {
      await service.setupCollaboration(mockEditor, testDocumentId);

      service.importDocument(
        testDocumentId,
        '<paragraph>First</paragraph><paragraph>Second</paragraph>'
      );

      const fragment = service
        .getConnectedYDoc(testDocumentId)!
        .getXmlFragment('prosemirror');
      expect(fragment.toJSON()).toBe(
        '<paragraph>First</paragraph><paragraph>Second</paragraph>'
      );
    });

    it('should throw error when importing to non-existent document', () => {
      const mockContent = '<p>Test content</p>';
      expect(() => service.importDocument('non-existent', mockContent)).toThrow(
        'No connection found for document non-existent'
      );
    });

    it('should replace fragment content when importing an XML string', () => {
      const testDoc = new Y.Doc();
      const testFragment = testDoc.getXmlFragment('test');
      service.importXmlString(
        testDoc,
        testFragment,
        '<paragraph>Old content</paragraph>'
      );

      service.importXmlString(
        testDoc,
        testFragment,
        '<paragraph>New <strong>bold</strong> text</paragraph>'
      );

      expect(testFragment).toHaveLength(1);
      expect(testFragment.toJSON()).toBe(
        '<paragraph>New <strong>bold</strong> text</paragraph>'
      );
      // bold is a mark on the text, not a <strong> element
      const paragraph = testFragment.get(0) as Y.XmlElement;
      expect(paragraph.firstChild).toBeInstanceOf(Y.XmlText);
      expect((paragraph.firstChild as Y.XmlText).toDelta()).toEqual([
        { insert: 'New ' },
        { insert: 'bold', attributes: { strong: {} } },
        { insert: ' text' },
      ]);
    });

    it('should apply an XML import as a single Yjs transaction', () => {
      const testDoc = new Y.Doc();
      const testFragment = testDoc.getXmlFragment('test');
      const onUpdate = vi.fn();
      testDoc.on('update', onUpdate);

      service.importXmlString(
        testDoc,
        testFragment,
        '<paragraph>One</paragraph><paragraph>Two</paragraph>'
      );

      expect(onUpdate).toHaveBeenCalledTimes(1);
    });
  });

  describe('Helper methods and accessors', () => {
    /**
     * Runs `action` with `setTimeout` calling its callback on the spot, so work
     * it defers with a zero-delay timer has started by the time it returns.
     *
     * Only for synchronous code: never hold this spy across an `await`. Spec
     * files in a worker share globals, so a real timer left by an earlier test
     * can fire during the wait. If that timer reschedules itself through the
     * spy, as a ReconnectScheduler whose attempt fails at once does, the loop
     * never yields to the event loop: no timer fires again, not even the test
     * timeout, and the worker runs out of heap.
     */
    function runWithImmediateTimers(action: () => void): void {
      const setTimeoutSpy = vi
        .spyOn(globalThis, 'setTimeout')
        .mockImplementation((callback: TimerHandler) => {
          (callback as () => void)();
          return 1 as unknown as ReturnType<typeof setTimeout>;
        });
      try {
        action();
      } finally {
        setTimeoutSpy.mockRestore();
      }
    }

    it('should expose active connections and connected document ids', () => {
      const otherDocumentId = 'testuser:test-project:other-doc';
      const ydoc = new Y.Doc();
      const connectionMap = (
        service as unknown as { connections: Map<string, unknown> }
      ).connections;

      connectionMap.set(testDocumentId, {
        ydoc,
        provider: mockWebSocketProvider,
        type: ydoc.getXmlFragment('prosemirror'),
        indexeddbProvider: _mockIndexedDbProvider,
        broadcastProvider: mockBroadcastProvider,
      });
      connectionMap.set(otherDocumentId, {
        ydoc: new Y.Doc(),
        provider: null,
        type: ydoc.getXmlFragment('other'),
        indexeddbProvider: _mockIndexedDbProvider,
        broadcastProvider: mockBroadcastProvider,
      });

      expect(service.getConnectedDocumentIds()).toEqual([
        testDocumentId,
        otherDocumentId,
      ]);
      expect(service.getActiveConnections()).toHaveLength(1);
    });

    it('computes a base64 state digest from IndexedDB', async () => {
      const digest = await service.getLocalStateDigest(testDocumentId);

      expect(typeof digest).toBe('string');
      expect(digest).not.toBe('');
      expect(() => atob(digest!)).not.toThrow();
    });

    describe('in the browser', () => {
      let names: MockInstance<(documentId: string) => string>;

      beforeEach(() => {
        names = vi.spyOn(
          service as unknown as {
            localDbName: (documentId: string) => string;
          },
          'localDbName'
        );
      });

      afterEach(() => deleteDatabase(`local:${testDocumentId}`));

      it('stores and reads documents under the active profile prefix', async () => {
        await seedDatabase(`local:${testDocumentId}`, 1);

        await service.getLocalStateDigest(testDocumentId);
        await service.getDocumentContent(testDocumentId);
        await service.getYDoc(testDocumentId);
        await service.setupCollaboration(mockEditor, testDocumentId);

        // "local:" is the prefix when no configuration is stored. The editor
        // connection names both its database and its cross-tab channel.
        expect(names.mock.results.map(r => r.value)).toEqual(
          Array.from({ length: 5 }, () => `local:${testDocumentId}`)
        );
        // The cross-tab channel is scoped the same way
        const connections = (
          service as unknown as { connections: Map<string, DocumentConnection> }
        ).connections;
        expect(connections.get(testDocumentId)?.broadcastProvider?.docId).toBe(
          `local:${testDocumentId}`
        );
      });

      // It would count as a document that is here from then on.
      it('gives a document that is not here no database by reading it', async () => {
        await expect(
          service.getDocumentContent(testDocumentId)
        ).resolves.toBeNull();
        await expect(service.getYDoc(testDocumentId)).resolves.toBeNull();

        expect(names).not.toHaveBeenCalled();
      });
    });

    it('returns no digest of a copy that can not be read', async () => {
      vi.spyOn(indexedDB, 'open').mockImplementation(() => {
        throw new DOMException('Internal error', 'UnknownError');
      });

      await expect(
        service.getLocalStateDigest(testDocumentId)
      ).resolves.toBeNull();
    });

    it('should initialize and update word count signals', () => {
      let initialCount = -1;
      let updatedCount = -1;

      TestBed.runInInjectionContext(() => {
        initialCount = service.getWordCountSignal(testDocumentId)();
      });

      service.updateWordCount(testDocumentId, 42);

      TestBed.runInInjectionContext(() => {
        updatedCount = service.getWordCountSignal(testDocumentId)();
      });

      expect(initialCount).toBe(0);
      expect(updatedCount).toBe(42);
    });

    it('should export, read, and reuse the active Yjs document connection', async () => {
      const ydoc = new Y.Doc();
      const fragment = ydoc.getXmlFragment('prosemirror');
      const connectionMap = (
        service as unknown as { connections: Map<string, unknown> }
      ).connections;

      service.importXmlString(
        ydoc,
        fragment,
        '<paragraph>Hello <strong>world</strong></paragraph>'
      );
      connectionMap.set(testDocumentId, {
        ydoc,
        provider: mockWebSocketProvider,
        type: fragment,
        indexeddbProvider: _mockIndexedDbProvider,
        broadcastProvider: mockBroadcastProvider,
      });

      const exportedContent = await new Promise<unknown>(resolve => {
        service.exportDocument(testDocumentId).subscribe(content => {
          resolve(content);
        });
      });

      const activeYDoc = await service.getYDoc(testDocumentId);
      const content = await service.getDocumentContent(testDocumentId);

      expect(exportedContent).toEqual(fragment.toJSON());
      expect(activeYDoc).toBe(ydoc);
      expect(content).toEqual([
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Hello ' },
            {
              type: 'text',
              text: 'world',
              marks: [{ type: 'strong', attrs: {} }],
            },
          ],
        },
      ]);
    });

    it('should open rendered html in a new browser tab', () => {
      const openSpy = vi.spyOn(globalThis, 'open').mockReturnValue(null);

      service.openDocumentAsHtml('testuser', 'test-project', 'test-doc');

      expect(mockDocumentsService.renderDocumentAsHtml).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        'test-doc'
      );
      expect(openSpy).toHaveBeenCalledWith(
        expect.stringContaining('blob:'),
        '_blank'
      );
    });

    it('should convert ProseMirror JSON structures to XML strings', () => {
      const toXml = (
        service as unknown as {
          prosemirrorJsonToXml: (content: unknown) => string | null;
        }
      ).prosemirrorJsonToXml.bind(service);

      expect(
        toXml({
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'A & B' },
                {
                  type: 'elementRef',
                  attrs: { refId: 'elem-1', metadata: { flag: true } },
                },
              ],
            },
          ],
        })
      ).toBe(
        '<paragraph>A &amp; B<elementRef refId="elem-1" metadata="{&quot;flag&quot;:true}"/></paragraph>'
      );
      expect(toXml(null)).toBeNull();
      expect(toXml([])).toBeNull();
    });

    describe('imported text formatting', () => {
      const toXml = (content: unknown) =>
        (
          service as unknown as {
            prosemirrorJsonToXml: (content: unknown) => string | null;
          }
        ).prosemirrorJsonToXml(content);

      const para = (...content: unknown[]) => [{ type: 'paragraph', content }];

      it('wraps marked text in mark tags, first mark outermost', () => {
        expect(
          toXml(
            para(
              { type: 'text', text: 'plain ' },
              {
                type: 'text',
                text: 'both',
                marks: [{ type: 'strong' }, { type: 'em' }],
              },
              { type: 'text', text: 'code', marks: [{ type: 'code' }] }
            )
          )
        ).toBe(
          '<paragraph>plain <strong><em>both</em></strong><code>code</code></paragraph>'
        );
      });

      it('writes links with their attributes, escaped', () => {
        expect(
          toXml(
            para({
              type: 'text',
              text: 'docs',
              marks: [
                {
                  type: 'link',
                  attrs: { href: 'https://x.test/?a=1&b="2"', title: null },
                },
              ],
            })
          )
        ).toBe(
          '<paragraph><a href="https://x.test/?a=1&amp;b=&quot;2&quot;">docs</a></paragraph>'
        );
      });

      it('keeps marks without an HTML tag as data-mark spans', () => {
        expect(
          toXml(
            para({
              type: 'text',
              text: 'red',
              marks: [{ type: 'text_color', attrs: { color: '#f00' } }],
            })
          )
        ).toBe(
          '<paragraph><span data-mark="text_color" color="#f00">red</span></paragraph>'
        );
      });

      it('reads the older mark names bold and italic as strong and em', () => {
        expect(
          toXml(
            para({
              type: 'text',
              text: 'old',
              marks: [{ type: 'bold' }, { type: 'italic' }],
            })
          )
        ).toBe('<paragraph><bold><italic>old</italic></bold></paragraph>');
      });

      const importJson = (content: unknown): Y.XmlFragment => {
        const ydoc = new Y.Doc();
        const fragment = ydoc.getXmlFragment('prosemirror');
        const xml = toXml(content);
        service.importXmlString(ydoc, fragment, xml ?? '');
        return fragment;
      };
      const deltaOf = (fragment: Y.XmlFragment): unknown =>
        ((fragment.get(0) as Y.XmlElement).firstChild as Y.XmlText).toDelta();

      it('keeps strong, em, code and links as marks on the imported text', () => {
        const fragment = importJson(
          para(
            { type: 'text', text: 'a ' },
            {
              type: 'text',
              text: 'b',
              marks: [{ type: 'strong' }, { type: 'em' }],
            },
            { type: 'text', text: ' ' },
            { type: 'text', text: 'c', marks: [{ type: 'code' }] },
            { type: 'text', text: ' ' },
            {
              type: 'text',
              text: 'd',
              marks: [{ type: 'link', attrs: { href: 'https://x.test' } }],
            }
          )
        );

        expect(deltaOf(fragment)).toEqual([
          { insert: 'a ' },
          { insert: 'b', attributes: { strong: {}, em: {} } },
          { insert: ' ' },
          { insert: 'c', attributes: { code: {} } },
          { insert: ' ' },
          { insert: 'd', attributes: { link: { href: 'https://x.test' } } },
        ]);
      });

      it('maps the older mark names onto the editor marks', () => {
        const fragment = importJson(
          para({
            type: 'text',
            text: 'old',
            marks: [{ type: 'bold' }, { type: 'italic' }],
          })
        );

        expect(deltaOf(fragment)).toEqual([
          { insert: 'old', attributes: { strong: {}, em: {} } },
        ]);
      });

      it('shows the bold text of the worldbuilding starter README as bold', () => {
        const readme = templateDocuments.find(
          d => d.elementId === 'readme-001'
        );
        const fragment = importJson(readme?.content);

        const deltas: unknown[] = [];
        const collect = (node: Y.XmlElement | Y.XmlText | Y.XmlFragment) => {
          if (node instanceof Y.XmlText) deltas.push(node.toDelta() as unknown);
          else
            (node.toArray() as (Y.XmlElement | Y.XmlText)[]).forEach(collect);
        };
        collect(fragment);
        const strong = JSON.stringify(deltas);
        expect(strong).toContain('"strong":{}');
      });

      it('keeps the marks of text around an inline node and in nested blocks', () => {
        const fragment = importJson([
          {
            type: 'bullet_list',
            content: [
              {
                type: 'list_item',
                content: para(
                  { type: 'text', text: 'Bold', marks: [{ type: 'strong' }] },
                  { type: 'elementRef', attrs: { elementId: 'e1' } },
                  { type: 'text', text: 'after', marks: [{ type: 'em' }] }
                ),
              },
            ],
          },
        ]);

        const item = (fragment.get(0) as Y.XmlElement)
          .firstChild as Y.XmlElement;
        const paragraph = item.firstChild as Y.XmlElement;
        const [before, ref, after] = paragraph.toArray() as [
          Y.XmlText,
          Y.XmlElement,
          Y.XmlText,
        ];
        expect(before.toDelta()).toEqual([
          { insert: 'Bold', attributes: { strong: {} } },
        ]);
        expect(ref.nodeName).toBe('elementRef');
        expect(after.toDelta()).toEqual([
          { insert: 'after', attributes: { em: {} } },
        ]);
      });
    });

    it('should keep sync state local when websocket setup cannot proceed', async () => {
      const ydoc = new Y.Doc();
      const connection = {
        ydoc,
        provider: null,
        type: ydoc.getXmlFragment('prosemirror'),
        indexeddbProvider: _mockIndexedDbProvider,
        broadcastProvider: mockBroadcastProvider,
      };
      type OfflineConnection = typeof connection;
      const privateService = service as unknown as {
        connectWebSocketInBackground: (
          websocketUrl: string | null,
          documentId: string,
          doc: Y.Doc,
          connection: OfflineConnection
        ) => Promise<void>;
        versionCompatibility: { syncBlocked: () => boolean };
      };

      service.initializeSyncStatus(testDocumentId);
      await privateService.connectWebSocketInBackground(
        null,
        testDocumentId,
        ydoc,
        connection
      );
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Local
      );

      mockAuthTokenService.getToken.mockReturnValue(null);
      await privateService.connectWebSocketInBackground(
        'ws://localhost:8333',
        testDocumentId,
        ydoc,
        connection
      );
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Local
      );

      mockAuthTokenService.getToken.mockReturnValue('token');
      privateService.versionCompatibility = { syncBlocked: () => true };
      await privateService.connectWebSocketInBackground(
        'ws://localhost:8333',
        testDocumentId,
        ydoc,
        connection
      );
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Local
      );
    });

    it('only connects with a token for the server the socket goes to', async () => {
      const ydoc = new Y.Doc();
      const connection = {
        ydoc,
        provider: null,
        type: ydoc.getXmlFragment('prosemirror'),
        indexeddbProvider: _mockIndexedDbProvider,
        broadcastProvider: mockBroadcastProvider,
      };
      type OfflineConnection = typeof connection;
      const privateService = service as unknown as {
        connectWebSocketInBackground: (
          websocketUrl: string | null,
          documentId: string,
          doc: Y.Doc,
          connection: OfflineConnection
        ) => Promise<void>;
      };
      // The active profile now belongs to another server
      mockAuthTokenService.getTokenForUrl.mockImplementation((url: string) =>
        url.startsWith('wss://other.example') ? 'other-token' : null
      );
      mockCreateAuthWsProvider.mockClear();

      service.initializeSyncStatus(testDocumentId);
      await privateService.connectWebSocketInBackground(
        'ws://localhost:8333',
        testDocumentId,
        ydoc,
        connection
      );

      expect(mockAuthTokenService.getTokenForUrl).toHaveBeenCalledWith(
        'ws://localhost:8333'
      );
      expect(mockCreateAuthWsProvider).not.toHaveBeenCalled();
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Local
      );
    });

    it('should generate a stable user color and derive the project key', () => {
      const privateService = service as unknown as {
        getProjectKey: () => string | null;
      };

      expect(generateUserColor('testuser')).toMatch(/^#[0-9a-f]{6}$/i);
      expect(generateUserColor('testuser')).toBe(generateUserColor('testuser'));
      expect(privateService.getProjectKey()).toBe('testuser/test-project');
    });

    it('should restore existing media urls and attach a cleanup observer', async () => {
      const dom = document.createElement('div');
      const image = document.createElement('img');
      image.setAttribute('src', 'media:media-1');
      dom.append(image);

      const privateService = service as unknown as {
        startMediaUrlObserver: (
          view: { dom: HTMLElement },
          documentId: string
        ) => void;
        connections: Map<string, unknown>;
        localStorage: {
          getMediaUrl: (
            projectKey: string,
            mediaId: string
          ) => Promise<string | null>;
        };
      };

      privateService.localStorage = {
        getMediaUrl: vi.fn().mockResolvedValue('blob:resolved-media'),
      };
      privateService.connections.set(testDocumentId, {
        ydoc: new Y.Doc(),
        provider: mockWebSocketProvider,
        type: new Y.Doc().getXmlFragment('prosemirror'),
        indexeddbProvider: _mockIndexedDbProvider,
        broadcastProvider: mockBroadcastProvider,
      });

      runWithImmediateTimers(() =>
        privateService.startMediaUrlObserver({ dom }, testDocumentId)
      );
      await Promise.resolve();
      await Promise.resolve();

      expect(image.src).toContain('blob:resolved-media');
      expect(image.dataset['mediaId']).toBe('media-1');
      expect(
        (
          privateService.connections.get(testDocumentId) as {
            mediaObserver?: MutationObserver;
          }
        ).mediaObserver
      ).toBeInstanceOf(MutationObserver);
    });

    it('should resolve media:// images through the server-aware resolver', async () => {
      const dom = document.createElement('div');
      const image = document.createElement('img');
      image.setAttribute('src', 'media://generated-1793215040156.jpg');
      dom.append(image);

      const privateService = service as unknown as {
        startMediaUrlObserver: (
          view: { dom: HTMLElement },
          documentId: string
        ) => void;
        localStorage: { getMediaUrl: ReturnType<typeof vi.fn> };
        appearance: { resolveImageReference: ReturnType<typeof vi.fn> };
      };

      privateService.localStorage = { getMediaUrl: vi.fn() };
      privateService.appearance = {
        resolveImageReference: vi
          .fn()
          .mockResolvedValue('blob:downloaded-media'),
      };

      runWithImmediateTimers(() =>
        privateService.startMediaUrlObserver({ dom }, testDocumentId)
      );
      await Promise.resolve();
      await Promise.resolve();

      expect(
        privateService.appearance.resolveImageReference
      ).toHaveBeenCalledWith(
        'media://generated-1793215040156.jpg',
        'testuser',
        'test-project'
      );
      expect(privateService.localStorage.getMediaUrl).not.toHaveBeenCalled();
      expect(image.src).toContain('blob:downloaded-media');
      expect(image.dataset['mediaId']).toBe('generated-1793215040156');
    });

    it('should not overwrite an image whose src changed while resolving', async () => {
      const dom = document.createElement('div');
      const image = document.createElement('img');
      image.setAttribute('src', 'media://old.jpg');
      dom.append(image);

      const privateService = service as unknown as {
        startMediaUrlObserver: (
          view: { dom: HTMLElement },
          documentId: string
        ) => void;
        appearance: { resolveImageReference: ReturnType<typeof vi.fn> };
      };

      let finishOld: (url: string) => void = () => {};
      privateService.appearance = {
        resolveImageReference: vi.fn((reference: string) =>
          reference === 'media://old.jpg'
            ? new Promise<string>(resolve => (finishOld = resolve))
            : Promise.resolve('blob:new')
        ),
      };

      runWithImmediateTimers(() =>
        privateService.startMediaUrlObserver({ dom }, testDocumentId)
      );
      image.setAttribute('src', 'media://new.jpg');
      // The observer handles that change on a zero-delay timer: let it queue the
      // timer, then let the timer fire. The old src is still resolving, so it
      // leaves the busy image alone, and only the old resolve finishing can pick
      // up the new src.
      await Promise.resolve();
      await new Promise(resolve => setTimeout(resolve));
      expect(
        privateService.appearance.resolveImageReference
      ).toHaveBeenCalledTimes(1);

      finishOld('blob:old');
      await vi.waitFor(() => expect(image.src).toContain('blob:new'));

      expect(image.dataset['mediaId']).toBe('new');
      expect(
        privateService.appearance.resolveImageReference
      ).toHaveBeenCalledWith('media://new.jpg', 'testuser', 'test-project');
    });

    it('should fully clean up a populated document connection on disconnect', () => {
      const ydoc = new Y.Doc();
      const mediaObserver = {
        disconnect: vi.fn(),
      } as unknown as MutationObserver;
      const provider = {
        awareness: { setLocalState: vi.fn(), clientID: 123 },
        disconnect: vi.fn(),
        destroy: vi.fn(),
      };
      const indexeddbProvider = { close: vi.fn().mockResolvedValue(undefined) };
      const privateService = service as unknown as {
        connections: Map<string, unknown>;
        reconnectTimeouts: Map<string, number>;
        syncStatusSignals: Map<string, unknown>;
        unsyncedChanges: Map<string, boolean>;
        wordCountSignals: Map<string, unknown>;
      };
      const timeoutId = setTimeout(() => {}, 0) as unknown as number;

      const broadcastProvider = { destroy: vi.fn() };

      privateService.connections.set(testDocumentId, {
        ydoc,
        provider,
        type: ydoc.getXmlFragment('prosemirror'),
        indexeddbProvider,
        broadcastProvider,
        mediaObserver,
      });
      privateService.reconnectTimeouts.set(testDocumentId, timeoutId);
      privateService.syncStatusSignals.set(testDocumentId, {});
      privateService.unsyncedChanges.set(testDocumentId, true);
      privateService.wordCountSignals.set(testDocumentId, {});

      service.disconnect(testDocumentId);

      expect(mediaObserver.disconnect).toHaveBeenCalledTimes(1);
      expect(broadcastProvider.destroy).toHaveBeenCalledTimes(1);
      expect(provider.awareness.setLocalState).not.toHaveBeenCalled();
      expect(provider.disconnect).toHaveBeenCalledTimes(1);
      expect(provider.destroy).toHaveBeenCalledTimes(1);
      // While the socket still tells whether the server has everything
      expect(indexeddbProvider.close).toHaveBeenCalledBefore(
        provider.disconnect
      );
      expect(service.isConnected(testDocumentId)).toBe(false);
      expect(privateService.reconnectTimeouts.has(testDocumentId)).toBe(false);
      expect(privateService.syncStatusSignals.has(testDocumentId)).toBe(false);
      expect(privateService.unsyncedChanges.has(testDocumentId)).toBe(false);
      expect(privateService.wordCountSignals.has(testDocumentId)).toBe(false);
    });

    it('should connect websocket in the background and react to status changes', async () => {
      const ydoc = new Y.Doc();
      const connection: DocumentConnection = {
        ydoc,
        provider: null,
        type: ydoc.getXmlFragment('prosemirror'),
        indexeddbProvider: _mockIndexedDbProvider,
        broadcastProvider: mockBroadcastProvider,
      };
      const callbacks: Record<string, (payload: unknown) => void> = {};
      const editorWithView = {
        ...mockEditor,
        view: {
          ...mockEditor.view,
          dom: { parentNode: {} },
          state: {
            ...mockEditor.view.state,
            plugins: [],
            reconfigure: vi.fn().mockReturnValue({}),
          },
          updateState: vi.fn(),
        },
      } as unknown as DeepMockProxy<Editor>;
      connection.editors = new Set([editorWithView]);
      const privateService = service as unknown as {
        connectWebSocketInBackground: (
          websocketUrl: string | null,
          documentId: string,
          doc: Y.Doc,
          connection: DocumentConnection
        ) => Promise<void>;
      };
      let scheduledReconnect: (() => void) | undefined;
      const setTimeoutSpy = vi
        .spyOn(globalThis, 'setTimeout')
        .mockImplementation((callback: TimerHandler) => {
          scheduledReconnect = callback as () => void;
          return 1 as unknown as ReturnType<typeof setTimeout>;
        });

      mockWebSocketProvider.on.mockImplementation((event: string, cb: any) => {
        callbacks[event] = cb;
        return () => {};
      });

      service.initializeSyncStatus(testDocumentId);
      // Register the connection the way setupCollaboration does; otherwise the
      // new provider is treated as orphaned and torn down.
      (
        service as unknown as { connections: Map<string, unknown> }
      ).connections.set(testDocumentId, connection);

      await privateService.connectWebSocketInBackground(
        'ws://localhost:8333',
        testDocumentId,
        ydoc,
        connection
      );

      expect(mockCreateAuthWsProvider).toHaveBeenCalled();
      expect(connection.provider).toBe(mockWebSocketProvider);
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Synced
      );
      expect(mockSetupWsReauth).toHaveBeenCalledTimes(1);
      // Re-authentication asks for the token of this socket's server only
      const reauthToken = mockSetupWsReauth.mock.calls[0][1] as () =>
        string | null;
      mockAuthTokenService.getTokenForUrl.mockClear();
      reauthToken();
      expect(mockAuthTokenService.getTokenForUrl).toHaveBeenCalledWith(
        `ws://localhost:8333/api/v1/ws/yjs?documentId=${testDocumentId}`
      );

      callbacks['status']?.({ status: 'disconnected' });
      scheduledReconnect?.();
      expect(mockWebSocketProvider.connect).toHaveBeenCalledTimes(1);

      callbacks['status']?.({ status: 'connected' });
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Synced
      );

      callbacks['connection-error']?.('401 Unauthorized');
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Unavailable
      );

      setTimeoutSpy.mockRestore();
    }, 15000);
  });

  /**
   * Reconnect state machine — exercises the stability-aware backoff reset,
   * circuit breaker, and sticky authFailed flag added to fix the overnight
   * reconnect storm. Drives the status handler via the captured 'status'
   * callback (the same approach as the skipped lifecycle test above) so it
   * doesn't depend on real provider timing.
   */
  describe('reconnect state machine', () => {
    type StatusCb = (payload: { status: string }) => void;
    type ErrCb = (error: Error | string | Event) => void;

    /**
     * Wire up a document connection and return handles to its captured
     * provider event callbacks so a test can drive the state machine.
     */
    async function setupConnection(): Promise<{
      callbacks: Record<string, StatusCb | ErrCb>;
      scheduled: (() => void)[];
      advanceReconnect: () => void;
    }> {
      const ydoc = new Y.Doc();
      const connection: DocumentConnection = {
        ydoc,
        provider: null,
        type: ydoc.getXmlFragment('prosemirror'),
        indexeddbProvider: _mockIndexedDbProvider,
        broadcastProvider: mockBroadcastProvider,
      };
      const callbacks: Record<string, StatusCb | ErrCb> = {};
      const scheduled: (() => void)[] = [];
      const editorWithView = {
        ...mockEditor,
        view: {
          ...mockEditor.view,
          dom: { parentNode: {} },
          state: {
            ...mockEditor.view.state,
            plugins: [],
            reconfigure: vi.fn().mockReturnValue({}),
          },
          updateState: vi.fn(),
        },
      } as unknown as DeepMockProxy<Editor>;
      connection.editors = new Set([editorWithView]);
      const privateService = service as unknown as {
        connectWebSocketInBackground: (
          websocketUrl: string | null,
          documentId: string,
          doc: Y.Doc,
          connection: DocumentConnection
        ) => Promise<void>;
      };

      vi.spyOn(globalThis, 'setTimeout').mockImplementation(
        (cb: TimerHandler) => {
          scheduled.push(cb as () => void);
          return 1 as unknown as ReturnType<typeof setTimeout>;
        }
      );

      // Cast the `on` mock to a loose signature so we can capture callbacks
      // without matching y-websocket's strict event-union typing.
      (mockWebSocketProvider.on as ReturnType<typeof vi.fn>).mockImplementation(
        (event: string, cb: StatusCb | ErrCb) => {
          callbacks[event] = cb;
          return () => {};
        }
      );

      service.initializeSyncStatus(testDocumentId);

      // connectWebSocketInBackground expects the connection to already be
      // registered in the service's connections map (the 'disconnected'
      // handler bails if it isn't). Register it the way setupCollaboration
      // does before invoking the background connect.
      (
        service as unknown as { connections: Map<string, unknown> }
      ).connections.set(testDocumentId, connection);

      await privateService.connectWebSocketInBackground(
        'ws://localhost:8333',
        testDocumentId,
        ydoc,
        connection
      );

      return {
        callbacks,
        scheduled,
        advanceReconnect: () => {
          const fn = scheduled.shift();
          fn?.();
        },
      };
    }

    it('exercises the connect/disconnect/backoff path without resetting on a short session', async () => {
      const { callbacks, advanceReconnect } = await setupConnection();
      const status = callbacks['status'] as StatusCb;

      // A short (sub-stable) session: connect, then drop almost immediately.
      // The backoff counter must NOT reset to 0 on the next connected, so the
      // breaker can still engage after repeated flaps.
      status({ status: 'disconnected' });
      expect(mockWebSocketProvider.connect).not.toHaveBeenCalled();
      advanceReconnect(); // attempt 1
      expect(mockWebSocketProvider.connect).toHaveBeenCalledTimes(1);
      status({ status: 'connected' });
      // Immediate disconnect — short session.
      status({ status: 'disconnected' });
      advanceReconnect(); // attempt 2 (not reset because session was < 60s)
      status({ status: 'connected' });
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Synced
      );
    });

    it('trips the circuit breaker after MAX_RECONNECT_ATTEMPTS and stops the provider', async () => {
      const { callbacks, advanceReconnect } = await setupConnection();
      const status = callbacks['status'] as StatusCb;

      // Drive MAX_RECONNECT_ATTEMPTS (5) failed reconnect cycles.
      status({ status: 'disconnected' });
      for (let i = 0; i < 5; i++) {
        advanceReconnect(); // scheduled reconnect attempt
        // Each attempt connects but immediately drops again (flap).
        status({ status: 'disconnected' });
      }

      // After the 5th attempt the circuit breaker trips: provider.disconnect()
      // is called to stop y-websocket's internal loop, and state goes Unavailable.
      expect(mockWebSocketProvider.disconnect).toHaveBeenCalled();
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Unavailable
      );
    });

    it('does not retry after an auth failure (sticky authFailed flag)', async () => {
      const { callbacks, advanceReconnect } = await setupConnection();
      const status = callbacks['status'] as StatusCb;
      const errCb = callbacks['connection-error'] as ErrCb;

      // An auth error trips the sticky flag and disconnects.
      errCb(new Error('401 Unauthorized'));

      // The 'disconnected' event fired by the disconnect() above must NOT
      // schedule a reconnect (dead session).
      const connectCallsBefore =
        mockWebSocketProvider.connect.mock.calls.length;
      status({ status: 'disconnected' });
      advanceReconnect(); // no-op if nothing was scheduled
      expect(mockWebSocketProvider.connect.mock.calls).toHaveLength(
        connectCallsBefore
      );
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Unavailable
      );
    });

    /**
     * Pull the `onTextMessage` callback the service passed into the auth-ws
     * provider options, so a test can deliver a post-auth text frame (e.g. a
     * server `access-denied` that arrives *after* `authenticated`).
     */
    function capturedOnTextMessage(): ((text: string) => void) | undefined {
      const calls = mockCreateAuthWsProvider.mock.calls;
      const opts = calls[calls.length - 1]?.[4] as
        { onTextMessage?: (text: string) => void } | undefined;
      return opts?.onTextMessage;
    }

    it('stops reconnecting after a post-auth hard access-denied', async () => {
      const { callbacks, advanceReconnect } = await setupConnection();
      const status = callbacks['status'] as StatusCb;

      // Server revoked access mid-session: `authenticated` was already
      // processed, so the denial arrives as a post-auth text frame routed to
      // onTextMessage.
      capturedOnTextMessage()?.('access-denied:forbidden');

      // The close that follows must NOT schedule a reconnect.
      const connectCallsBefore =
        mockWebSocketProvider.connect.mock.calls.length;
      status({ status: 'disconnected' });
      advanceReconnect();
      expect(mockWebSocketProvider.connect.mock.calls).toHaveLength(
        connectCallsBefore
      );
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Unavailable
      );
    });

    it('retries with the long backoff after a server-side error denial', async () => {
      const { callbacks, advanceReconnect, scheduled } =
        await setupConnection();
      const status = callbacks['status'] as StatusCb;

      // `access-denied:error` means the SERVER failed to load the document —
      // it says nothing about this client's access and routinely self-heals,
      // so it must schedule a long-backoff retry rather than bench the
      // document until the user refreshes.
      capturedOnTextMessage()?.('access-denied:error');
      status({ status: 'disconnected' });

      expect(scheduled).toHaveLength(1);
      const before = mockWebSocketProvider.connect.mock.calls.length;
      advanceReconnect();
      expect(mockWebSocketProvider.connect.mock.calls).toHaveLength(before + 1);
    });

    it('rate-limited backs off with the long delay and is not terminal', async () => {
      const { callbacks, advanceReconnect, scheduled } =
        await setupConnection();
      const status = callbacks['status'] as StatusCb;
      const onText = capturedOnTextMessage();

      // First rate-limit: the server's close drives a single long-backoff
      // retry (not the tight exponential loop), and the socket is stopped so
      // y-websocket's internal loop can't storm the DO.
      onText?.('access-denied:rate-limited');
      status({ status: 'disconnected' });
      expect(scheduled).toHaveLength(1);
      expect(mockWebSocketProvider.disconnect).toHaveBeenCalled();
      const before = mockWebSocketProvider.connect.mock.calls.length;
      advanceReconnect();
      expect(mockWebSocketProvider.connect.mock.calls).toHaveLength(before + 1);

      // A second rate-limit is NOT terminal: a transient throttle clears on
      // its own, so it schedules another long-backoff retry (only the
      // max-attempts breaker stops a genuinely stuck server). advanceReconnect
      // above shifted the first callback out, so the array holds just the new
      // one here.
      onText?.('access-denied:rate-limited');
      status({ status: 'disconnected' });
      expect(scheduled).toHaveLength(1);
      const beforeSecond = mockWebSocketProvider.connect.mock.calls.length;
      advanceReconnect();
      expect(mockWebSocketProvider.connect.mock.calls).toHaveLength(
        beforeSecond + 1
      );
    });

    it('treats a re-auth access-denied callback as terminal', async () => {
      // Capture the onAuthError wrapper that connectWebSocketInBackground hands
      // to setupReauthentication, so we can deliver a denial the way the real
      // re-auth path would (a string like "Access denied: forbidden"). This
      // covers the re-auth wrapper that routes denials into markDenied.
      let capturedOnAuthError: ((error: string) => void) | undefined;
      service['setupWsReauth'] = vi.fn(
        (
          _provider: unknown,
          _getToken: unknown,
          onError: (e: string) => void
        ) => {
          capturedOnAuthError = onError;
        }
      ) as never;

      const { callbacks, advanceReconnect } = await setupConnection();
      const status = callbacks['status'] as StatusCb;

      const disconnectCallsBefore =
        mockWebSocketProvider.disconnect.mock.calls.length;
      capturedOnAuthError?.('Access denied: forbidden');

      // Hard denial: the provider is disconnected and the loop is stopped.
      expect(mockWebSocketProvider.disconnect.mock.calls).toHaveLength(
        disconnectCallsBefore + 1
      );
      const connectCallsBefore =
        mockWebSocketProvider.connect.mock.calls.length;
      status({ status: 'disconnected' });
      advanceReconnect(); // no-op: hard-stopped
      expect(mockWebSocketProvider.connect.mock.calls).toHaveLength(
        connectCallsBefore
      );
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Unavailable
      );
    });

    it('reconnects when the network comes back online', async () => {
      const { callbacks } = await setupConnection();
      const status = callbacks['status'] as StatusCb;
      status({ status: 'connected' });

      const connectCallsBefore =
        mockWebSocketProvider.connect.mock.calls.length;
      globalThis.dispatchEvent(new Event('online'));

      // The window 'online' listener registered by connectWebSocketInBackground
      // must call provider.connect() to resume the sync session.
      expect(mockWebSocketProvider.connect.mock.calls).toHaveLength(
        connectCallsBefore + 1
      );
    });

    it('removes the window online listener when the document disconnects', async () => {
      await setupConnection();

      // Disconnect tears down the connection — including the window 'online'
      // listener registered for it (leak regression: previously the listener
      // stayed registered for the page lifetime and reconnected a destroyed
      // provider).
      service.disconnect(testDocumentId);

      const connectCallsBefore =
        mockWebSocketProvider.connect.mock.calls.length;
      globalThis.dispatchEvent(new Event('online'));

      expect(mockWebSocketProvider.connect.mock.calls).toHaveLength(
        connectCallsBefore
      );
    });

    it('tears down an orphaned provider when the connection is disconnected during provider creation', async () => {
      // Defer provider resolution so the connection can be torn down while
      // createAuthWsProvider is still pending — the race coderabbit flagged.
      // The continuation must detect the stale connection, tear down the
      // freshly-created provider, and skip wiring an online listener.
      let resolveProvider!: (p: WebsocketProvider) => void;
      const deferredProvider = new Promise<WebsocketProvider>(
        r => (resolveProvider = r)
      );
      mockCreateAuthWsProvider.mockReturnValueOnce(deferredProvider);

      const ydoc = new Y.Doc();
      const connection: DocumentConnection = {
        ydoc,
        provider: null,
        type: ydoc.getXmlFragment('prosemirror'),
        indexeddbProvider: _mockIndexedDbProvider,
        broadcastProvider: mockBroadcastProvider,
      };
      const editorWithView = {
        ...mockEditor,
        view: {
          ...mockEditor.view,
          dom: { parentNode: {} },
          state: {
            ...mockEditor.view.state,
            plugins: [],
            reconfigure: vi.fn().mockReturnValue({}),
          },
          updateState: vi.fn(),
        },
      } as unknown as DeepMockProxy<Editor>;
      connection.editors = new Set([editorWithView]);

      service.initializeSyncStatus(testDocumentId);
      (
        service as unknown as { connections: Map<string, unknown> }
      ).connections.set(testDocumentId, connection);

      const privateService = service as unknown as {
        connectWebSocketInBackground: (
          websocketUrl: string | null,
          documentId: string,
          doc: Y.Doc,
          connection: DocumentConnection
        ) => Promise<void>;
      };

      const connectPromise = privateService.connectWebSocketInBackground(
        'ws://localhost:8333',
        testDocumentId,
        ydoc,
        connection
      );

      // Teardown while the provider is still being created.
      service.disconnect(testDocumentId);

      // Resolve the provider; the continuation must notice the connection was
      // removed, disconnect + destroy the orphaned provider, and return
      // without registering an online listener.
      resolveProvider(mockWebSocketProvider);
      await connectPromise;

      expect(mockWebSocketProvider.disconnect).toHaveBeenCalled();
      expect(mockWebSocketProvider.destroy).toHaveBeenCalled();

      // No 'online' listener was registered for the orphaned provider, so an
      // 'online' event must not reconnect it.
      const connectCallsBefore =
        mockWebSocketProvider.connect.mock.calls.length;
      globalThis.dispatchEvent(new Event('online'));
      expect(mockWebSocketProvider.connect.mock.calls).toHaveLength(
        connectCallsBefore
      );
    });

    it('still destroys the orphaned provider when disconnect throws', async () => {
      // Guard that disconnect() and destroy() are torn down independently: a
      // disconnect() failure must not skip destroy() (whose wrapper clears the
      // keepalive interval).
      let resolveProvider!: (p: WebsocketProvider) => void;
      const deferredProvider = new Promise<WebsocketProvider>(
        r => (resolveProvider = r)
      );
      mockCreateAuthWsProvider.mockReturnValueOnce(deferredProvider);
      mockWebSocketProvider.disconnect.mockImplementationOnce(() => {
        throw new Error('boom');
      });

      const ydoc = new Y.Doc();
      const connection: DocumentConnection = {
        ydoc,
        provider: null,
        type: ydoc.getXmlFragment('prosemirror'),
        indexeddbProvider: _mockIndexedDbProvider,
        broadcastProvider: mockBroadcastProvider,
      };
      const editorWithView = {
        ...mockEditor,
        view: {
          ...mockEditor.view,
          dom: { parentNode: {} },
          state: {
            ...mockEditor.view.state,
            plugins: [],
            reconfigure: vi.fn().mockReturnValue({}),
          },
          updateState: vi.fn(),
        },
      } as unknown as DeepMockProxy<Editor>;
      connection.editors = new Set([editorWithView]);

      service.initializeSyncStatus(testDocumentId);
      (
        service as unknown as { connections: Map<string, unknown> }
      ).connections.set(testDocumentId, connection);

      const privateService = service as unknown as {
        connectWebSocketInBackground: (
          websocketUrl: string | null,
          documentId: string,
          doc: Y.Doc,
          connection: DocumentConnection
        ) => Promise<void>;
      };

      const connectPromise = privateService.connectWebSocketInBackground(
        'ws://localhost:8333',
        testDocumentId,
        ydoc,
        connection
      );
      service.disconnect(testDocumentId);
      resolveProvider(mockWebSocketProvider);
      await connectPromise;

      // disconnect() threw, but destroy() must still have run.
      expect(mockWebSocketProvider.destroy).toHaveBeenCalled();
    });
  });

  describe('opened offline', () => {
    const offlineError = new Error(
      'WebSocket connection error: Connection error'
    );

    function setOnline(online: boolean): void {
      Object.defineProperty(navigator, 'onLine', {
        value: online,
        configurable: true,
      });
    }

    /** Register a connection and run its first (background) connect. */
    async function openDocument(): Promise<DocumentConnection> {
      const ydoc = new Y.Doc();
      const connection: DocumentConnection = {
        ydoc,
        provider: null,
        type: ydoc.getXmlFragment('prosemirror'),
        indexeddbProvider: _mockIndexedDbProvider,
        broadcastProvider: mockBroadcastProvider,
      };
      const editorWithView = {
        ...mockEditor,
        view: {
          ...mockEditor.view,
          dom: { parentNode: {} },
          state: {
            ...mockEditor.view.state,
            plugins: [],
            reconfigure: vi.fn().mockReturnValue({}),
          },
          updateState: vi.fn(),
        },
      } as unknown as DeepMockProxy<Editor>;
      connection.editors = new Set([editorWithView]);
      service.initializeSyncStatus(testDocumentId);
      (
        service as unknown as { connections: Map<string, unknown> }
      ).connections.set(testDocumentId, connection);
      await (
        service as unknown as {
          connectWebSocketInBackground: (
            websocketUrl: string | null,
            documentId: string,
            doc: Y.Doc,
            connection: DocumentConnection
          ) => Promise<void>;
        }
      ).connectWebSocketInBackground(
        'ws://localhost:8333',
        testDocumentId,
        ydoc,
        connection
      );
      return connection;
    }

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      service.disconnect(testDocumentId);
      setOnline(true);
      vi.useRealTimers();
    });

    it('connects once the network comes back, so offline edits reach the server', async () => {
      setOnline(false);
      mockCreateAuthWsProvider
        .mockRejectedValueOnce(offlineError)
        .mockResolvedValue(mockWebSocketProvider);

      const connection = await openDocument();
      expect(connection.provider).toBeNull();
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Local
      );

      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(mockCreateAuthWsProvider).toHaveBeenCalledTimes(1);

      setOnline(true);
      globalThis.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(0);

      expect(mockCreateAuthWsProvider).toHaveBeenCalledTimes(2);
      // The handshake binds the same Y.Doc, so y-websocket's sync sends the
      // edits made while offline.
      expect(mockCreateAuthWsProvider.mock.calls[1][2]).toBe(connection.ydoc);
      expect(connection.provider).toBe(mockWebSocketProvider);
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Synced
      );
      expect(connection.initialConnectRetry?.isActive).toBe(false);
    });

    it('leaves no socket behind when an attempt fails after it was connected', async () => {
      setOnline(false);
      const addPresence = vi
        .spyOn(
          service as unknown as { addPresencePluginToEditor: () => void },
          'addPresencePluginToEditor'
        )
        .mockImplementationOnce(() => {
          throw new Error('The editor is gone');
        });

      const connection = await openDocument();

      expect(addPresence).toHaveBeenCalledOnce();
      expect(mockWebSocketProvider.destroy).toHaveBeenCalledOnce();
      expect(connection.provider).toBeNull();
    });

    it('stops retrying once the document is closed', async () => {
      mockCreateAuthWsProvider.mockRejectedValue(offlineError);

      await openDocument();
      service.disconnect(testDocumentId);

      globalThis.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(mockCreateAuthWsProvider).toHaveBeenCalledTimes(1);
    });

    it('does not retry a hard denial', async () => {
      mockCreateAuthWsProvider.mockRejectedValue(
        new Error('WebSocket authentication denied: forbidden')
      );

      const connection = await openDocument();

      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Unavailable
      );
      expect(connection.initialConnectRetry).toBeUndefined();
      globalThis.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(mockCreateAuthWsProvider).toHaveBeenCalledTimes(1);
    });
  });

  describe('Collaboration Setup', () => {
    /** An editor that takes plugins; `types()` are the Yjs types it is bound to. */
    function makeEditor() {
      const reconfigure = vi.fn(
        (_config: { plugins: Plugin[] }): object => ({})
      );
      const dom = document.createElement('div');
      document.createElement('div').appendChild(dom);
      const editor = {
        ...mockEditor,
        view: {
          ...mockEditor.view,
          dom,
          state: {
            ...mockEditor.view.state,
            schema: testSchema,
            plugins: [],
            reconfigure,
          },
          updateState: vi.fn(),
        },
      } as unknown as Editor;
      const plugins = () => reconfigure.mock.calls.flatMap(c => c[0].plugins);
      const types = () =>
        plugins()
          .filter(p => pluginKey(p) === 'y-sync$')
          .map(p => (p.spec.state!.init({}, null!) as { type: unknown }).type);
      const hasPresence = () =>
        plugins().some(p => pluginKey(p).startsWith('remote-presence-'));
      return { editor, plugins, types, hasPresence };
    }

    const pluginKey = (plugin: Plugin): string =>
      (plugin.spec.key as unknown as { key: string } | undefined)?.key ?? '';

    it('should add the Yjs sync plugin to the editor', async () => {
      const reconfiguredState = {};
      const reconfigure = vi.fn().mockReturnValue(reconfiguredState);
      const dom = document.createElement('div');
      document.createElement('div').appendChild(dom);
      const editorWithView = {
        ...mockEditor,
        view: {
          ...mockEditor.view,
          dom,
          state: {
            ...mockEditor.view.state,
            schema: testSchema,
            plugins: [],
            reconfigure,
          },
          updateState: vi.fn(),
        },
      } as unknown as DeepMockProxy<Editor>;

      await service.setupCollaboration(editorWithView, testDocumentId);

      // The first reconfigure adds the core plugins (presence follows later)
      expect(reconfigure).toHaveBeenCalled();
      const { plugins } = reconfigure.mock.calls[0][0] as {
        plugins: { spec: { key?: { key: string } } }[];
      };
      expect(plugins.map(p => p.spec.key?.key)).toContain('y-sync$');
      expect(editorWithView.view.updateState).toHaveBeenCalledWith(
        reconfiguredState
      );
    });

    it('should bind a second editor to an already-open document', async () => {
      const makeEditor = () => {
        const reconfigure = vi.fn().mockReturnValue({});
        const dom = document.createElement('div');
        document.createElement('div').appendChild(dom);
        const editor = {
          ...mockEditor,
          view: {
            ...mockEditor.view,
            dom,
            state: {
              ...mockEditor.view.state,
              schema: testSchema,
              plugins: [],
              reconfigure,
            },
            updateState: vi.fn(),
          },
        } as unknown as DeepMockProxy<Editor>;
        return { editor, reconfigure };
      };
      const first = makeEditor();
      const second = makeEditor();

      await service.setupCollaboration(first.editor, testDocumentId);
      // e.g. the zen-mode overlay opening over the document tab
      await service.setupCollaboration(second.editor, testDocumentId);

      expect(second.reconfigure).toHaveBeenCalled();
      const { plugins } = second.reconfigure.mock.calls[0][0] as {
        plugins: { spec: { key?: { key: string } } }[];
      };
      expect(plugins.map(p => p.spec.key?.key)).toContain('y-sync$');
    });

    it('lets Undo take back what was written before others came along', async () => {
      const view = new EditorView(document.createElement('div'), {
        state: EditorState.create({ schema: extendedSchema }),
        handleScrollToSelection: () => true,
      });
      onTestFinished(() => view.destroy());
      const editor = { view } as unknown as Editor;
      const opening = service.setupCollaboration(editor, testDocumentId);
      expect(service.isInEditor(testDocumentId)).toBe(false);
      await opening;
      expect(service.isInEditor(testDocumentId)).toBe(true);
      type(view, 'The ferry left.');

      // The connection comes up, and with it what a co-author has written.
      await vi.waitFor(() =>
        expect(view.state.plugins.map(pluginKey)).toContainEqual(
          expect.stringMatching(/^remote-presence-/)
        )
      );
      const ydoc = await service.getYDoc(testDocumentId);
      const other = new OpenChapter();
      Y.applyUpdate(other.doc, Y.encodeStateAsUpdate(ydoc!));
      const { state, dispatch } = other.openEditor();
      dispatch(
        state.tr.insert(state.doc.content.size, paragraph('She waved.'))
      );
      Y.applyUpdate(ydoc!, Y.encodeStateAsUpdate(other.doc));
      expect(linesIn(view)).toEqual(['The ferry left.', 'She waved.']);

      undo(view);
      expect(linesIn(view)).toEqual(['She waved.']);
    });

    it('keeps the empty lines of a text that is pasted', async () => {
      const { editor, plugins } = makeEditor();
      await service.setupCollaboration(editor, testDocumentId);

      const view = new EditorView(null, {
        state: EditorState.create({
          schema: extendedSchema,
          plugins: plugins().filter(p => p.props.clipboardTextParser),
        }),
      });
      onTestFinished(() => view.destroy());
      view.pasteText('a\n\nb\nc', new Event('paste') as ClipboardEvent);

      expect(view.state.doc.toString()).toBe(
        'doc(paragraph("a"), paragraph, paragraph("b"), paragraph("c"))'
      );
    });

    it('opens a link with Ctrl+click', async () => {
      const open = vi.spyOn(globalThis, 'open').mockReturnValue(null);
      const { editor, plugins } = makeEditor();
      await service.setupCollaboration(editor, testDocumentId);

      const link = document.createElement('a');
      link.setAttribute('href', 'https://a.org');
      const click = new MouseEvent('click', { ctrlKey: true });
      Object.defineProperty(click, 'target', { value: link });
      const view = { editable: true } as EditorView;
      const isHandled = plugins().some(p =>
        p.props.handleClick?.call(p, view, 1, click)
      );

      expect(isHandled).toBe(true);
      expect(open).toHaveBeenCalledOnce();
    });

    describe('with two editors, or none', () => {
      /** The local copies that are loading, each with what ends the loading. */
      function holdLocalCopies() {
        const copies: {
          load: () => void;
          close: ReturnType<typeof vi.fn>;
        }[] = [];
        service['openLocalPersistence'] = (_documentId, { ydoc }) => {
          let load!: () => void;
          const whenSynced = new Promise<void>(resolve => (load = resolve));
          const close = vi.fn().mockResolvedValue(undefined);
          ydoc.on('destroy', close);
          copies.push({ load, close });
          return { whenSynced, close } as unknown as DocumentPersistence;
        };
        return copies;
      }

      it('opens a document once for two editors that ask at the same time', async () => {
        const copies = holdLocalCopies();
        const zen = makeEditor();
        const tab = makeEditor();

        const setups = [zen, tab].map(({ editor }) =>
          service.setupCollaboration(editor, testDocumentId)
        );
        await vi.waitFor(() => expect(copies).toHaveLength(1));
        copies[0].load();
        await Promise.all(setups);

        expect(copies).toHaveLength(1);
        expect(mockCreateAuthWsProvider).toHaveBeenCalledOnce();
        expect(zen.types()).toHaveLength(1);
        expect(tab.types()).toEqual(zen.types());
        // Others see where the user writes, in whichever of them that is
        await vi.waitFor(() => expect(tab.hasPresence()).toBe(true));
        expect(zen.hasPresence()).toBe(true);
      });

      it('keeps the document open until the last of them has left', async () => {
        const tab = makeEditor();
        const zen = makeEditor();
        await service.setupCollaboration(tab.editor, testDocumentId);
        await service.setupCollaboration(zen.editor, testDocumentId);

        service.disconnect(testDocumentId, zen.editor);
        expect(service.isConnected(testDocumentId)).toBe(true);

        service.disconnect(testDocumentId, tab.editor);
        expect(service.isConnected(testDocumentId)).toBe(false);
      });

      it('knows the other editor on the same document', async () => {
        const [tab, zen, elsewhere] = [
          makeEditor(),
          makeEditor(),
          makeEditor(),
        ].map(({ editor }) => editor);
        expect(service.otherEditor(testDocumentId, zen)).toBeUndefined();

        await service.setupCollaboration(tab, testDocumentId);
        await service.setupCollaboration(zen, testDocumentId);
        await service.setupCollaboration(elsewhere, 'testuser:test-project:b');

        expect(service.otherEditor(testDocumentId, zen)).toBe(tab);
        expect(service.otherEditor(testDocumentId, tab)).toBe(zen);
        service.disconnect(testDocumentId, tab);
        expect(service.otherEditor(testDocumentId, zen)).toBeUndefined();
      });

      it('does not open a document that was left while it was loading', async () => {
        const copies = holdLocalCopies();
        const { editor, types } = makeEditor();
        const setup = service.setupCollaboration(editor, testDocumentId);
        await vi.waitFor(() => expect(copies).toHaveLength(1));

        service.disconnect(testDocumentId, editor);
        copies[0].load();
        await setup;

        expect(copies[0].close).toHaveBeenCalledOnce();
        expect(service.isConnected(testDocumentId)).toBe(false);
        expect(mockCreateAuthWsProvider).not.toHaveBeenCalled();
        expect(types()).toEqual([]);
      });

      it('opens it for the editor that comes back while the first is still loading', async () => {
        const copies = holdLocalCopies();
        const first = makeEditor();
        const second = makeEditor();
        const setup = service.setupCollaboration(first.editor, testDocumentId);
        await vi.waitFor(() => expect(copies).toHaveLength(1));
        service.disconnect(testDocumentId, first.editor);

        const again = service.setupCollaboration(second.editor, testDocumentId);
        await vi.waitFor(() => expect(copies).toHaveLength(2));
        copies.forEach(({ load }) => load());
        await Promise.all([setup, again]);

        expect(copies[0].close).toHaveBeenCalledOnce();
        expect(copies[1].close).not.toHaveBeenCalled();
        expect(service.isConnected(testDocumentId)).toBe(true);
        expect(first.types()).toEqual([]);
        expect(second.types()).toHaveLength(1);
        expect(mockCreateAuthWsProvider).toHaveBeenCalledOnce();
      });

      it('closes every document that is still loading along with the project', async () => {
        const copies = holdLocalCopies();
        const { editor } = makeEditor();
        const setup = service.setupCollaboration(editor, testDocumentId);
        await vi.waitFor(() => expect(copies).toHaveLength(1));

        service.disconnect();
        copies[0].load();
        await setup;

        expect(service.isConnected(testDocumentId)).toBe(false);
      });
    });

    describe('when this browser cannot read its copy', () => {
      let unreadable: ReturnType<typeof vi.spyOn>;

      beforeEach(() => {
        unreadable = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
          throw new Error('no storage');
        });
      });

      it("opens the server's", async () => {
        const copy = new Y.Doc();
        copy
          .getXmlFragment('prosemirror')
          .insert(0, [new Y.XmlElement('paragraph')]);
        const readServerCopy = vi
          .spyOn(service, 'readServerCopy')
          .mockResolvedValue(copy);

        await service.setupCollaboration(mockEditor, testDocumentId);

        expect(readServerCopy).toHaveBeenCalledExactlyOnceWith(testDocumentId);
        const connection = service['connections'].get(testDocumentId)!;
        expect(connection.type.toJSON()).toBe('<paragraph></paragraph>');
      });

      it('does not open an empty chapter in its place', async () => {
        vi.spyOn(service, 'readServerCopy').mockRejectedValue(
          new Error('The server is away')
        );

        await expect(
          service.setupCollaboration(mockEditor, testDocumentId)
        ).rejects.toThrow(UnreadableDocumentError);
        expect(service.isConnected(testDocumentId)).toBe(false);

        // The next try opens it
        unreadable.mockRestore();
        await service.setupCollaboration(mockEditor, testDocumentId);
        expect(service.isConnected(testDocumentId)).toBe(true);
      });
    });

    it('should handle editor initialization errors', async () => {
      // Simulate missing editor view
      mockEditor.view = null as unknown as typeof mockEditor.view;

      await expect(
        service.setupCollaboration(mockEditor, testDocumentId)
      ).rejects.toThrow('Editor Yjs not properly initialized');
    });

    it('should skip re-adding plugins when collaboration is already set up', async () => {
      // First call sets up collaboration normally
      await service.setupCollaboration(mockEditor, testDocumentId);

      // Store spy call counts before second call
      const pluginCountBefore = mockEditor.view.state.plugins.length;

      // Second call should detect existing y-sync plugin and return early
      // (no throw, just silently skips)
      await service.setupCollaboration(mockEditor, testDocumentId);

      // Plugins should not have been re-added
      expect(mockEditor.view.state.plugins).toHaveLength(pluginCountBefore);
    });
  });

  describe('Presence Decorations', () => {
    it('renders remote ProseMirror cursors and selections from relative positions', () => {
      const ydoc = new Y.Doc();
      const yXmlFragment = ydoc.getXmlFragment('prosemirror');
      yXmlFragment.insert(
        0,
        Array.from('hello world').map(character => new Y.XmlText(character))
      );
      const doc = testSchema.node('doc', null, [
        testSchema.node('paragraph', null, [testSchema.text('hello world')]),
      ]);
      const encodePosition = (index: number) =>
        Y.encodeRelativePosition(
          Y.createRelativePositionFromTypeIndex(yXmlFragment, index)
        );
      const session: PresenceSession = {
        sessionId: 'session-1',
        user: { id: 'user-2', username: 'peer', color: '#336699' },
        status: 'editing',
        location: { kind: 'document', documentId: testDocumentId },
        selection: {
          kind: 'prosemirror',
          documentId: testDocumentId,
          anchor: encodePosition(1),
          head: encodePosition(5),
        },
        lastActivityAt: 1,
      };
      const privateService = service as unknown as {
        createRemotePresenceDecorations: (
          sessions: PresenceSession[],
          documentId: string,
          ydoc: Y.Doc,
          yXmlFragment: Y.XmlFragment,
          yjsMapping: Map<unknown, { nodeSize?: number }>,
          doc: ProseMirrorDoc
        ) => { find: (from: number, to: number) => unknown[] };
        createRemoteCursorElement: (session: PresenceSession) => HTMLElement;
      };

      const decorations = privateService.createRemotePresenceDecorations(
        [session],
        testDocumentId,
        ydoc,
        yXmlFragment,
        new Map(),
        doc
      );

      expect(decorations.find(0, doc.content.size)).toHaveLength(2);
      const cursor = privateService.createRemoteCursorElement(session);
      expect(cursor.dataset['presenceSessionId']).toBe('session-1');
      expect(cursor.textContent).toBe('peer');
      expect(cursor.style.borderColor).toBe('rgb(51, 102, 153)');
    });

    it('skips sessions whose selection documentId does not match', () => {
      const ydoc = new Y.Doc();
      const yXmlFragment = ydoc.getXmlFragment('prosemirror');
      const doc = testSchema.node('doc', null, [
        testSchema.node('paragraph', null, [testSchema.text('hi')]),
      ]);
      const encodePosition = (index: number) =>
        Y.encodeRelativePosition(
          Y.createRelativePositionFromTypeIndex(yXmlFragment, index)
        );
      const session: PresenceSession = {
        sessionId: 'session-other',
        user: { id: 'u2', username: 'bob', color: '#ff0000' },
        status: 'active',
        location: { kind: 'document', documentId: 'other-doc' },
        selection: {
          kind: 'prosemirror',
          documentId: 'other-doc',
          anchor: encodePosition(0),
          head: encodePosition(1),
        },
        lastActivityAt: 1,
      };
      const privateService = service as unknown as {
        createRemotePresenceDecorations: (
          sessions: PresenceSession[],
          documentId: string,
          ydoc: Y.Doc,
          yXmlFragment: Y.XmlFragment,
          yjsMapping: Map<unknown, unknown>,
          doc: ProseMirrorDoc
        ) => { find: (from: number, to: number) => unknown[] };
      };

      // documentId 'test-doc' doesn't match session's 'other-doc'
      const decorations = privateService.createRemotePresenceDecorations(
        [session],
        testDocumentId,
        ydoc,
        yXmlFragment,
        new Map(),
        doc
      );
      expect(decorations.find(0, doc.content.size)).toHaveLength(0);
    });

    it('skips sessions with no selection', () => {
      const ydoc = new Y.Doc();
      const yXmlFragment = ydoc.getXmlFragment('prosemirror');
      const doc = testSchema.node('doc', null, [
        testSchema.node('paragraph', null, [testSchema.text('hi')]),
      ]);
      const session: PresenceSession = {
        sessionId: 'session-nosel',
        user: { id: 'u3', username: 'charlie', color: '#00ff00' },
        status: 'active',
        location: { kind: 'document', documentId: testDocumentId },
        lastActivityAt: 1,
      };
      const privateService = service as unknown as {
        createRemotePresenceDecorations: (
          sessions: PresenceSession[],
          documentId: string,
          ydoc: Y.Doc,
          yXmlFragment: Y.XmlFragment,
          yjsMapping: Map<unknown, unknown>,
          doc: ProseMirrorDoc
        ) => { find: (from: number, to: number) => unknown[] };
      };

      const decorations = privateService.createRemotePresenceDecorations(
        [session],
        testDocumentId,
        ydoc,
        yXmlFragment,
        new Map(),
        doc
      );
      expect(decorations.find(0, doc.content.size)).toHaveLength(0);
    });

    it('renders only cursor widget (no selection decoration) when anchor equals head', () => {
      const ydoc = new Y.Doc();
      const yXmlFragment = ydoc.getXmlFragment('prosemirror');
      yXmlFragment.insert(
        0,
        Array.from('hello').map(ch => new Y.XmlText(ch))
      );
      const doc = testSchema.node('doc', null, [
        testSchema.node('paragraph', null, [testSchema.text('hello')]),
      ]);
      const encodePosition = (index: number) =>
        Y.encodeRelativePosition(
          Y.createRelativePositionFromTypeIndex(yXmlFragment, index)
        );
      const session: PresenceSession = {
        sessionId: 'session-cursor',
        user: { id: 'u4', username: 'dave', color: '#336699' },
        status: 'editing',
        location: { kind: 'document', documentId: testDocumentId },
        selection: {
          kind: 'prosemirror',
          documentId: testDocumentId,
          anchor: encodePosition(2),
          head: encodePosition(2), // same position → collapsed selection
        },
        lastActivityAt: 1,
      };
      const privateService = service as unknown as {
        createRemotePresenceDecorations: (
          sessions: PresenceSession[],
          documentId: string,
          ydoc: Y.Doc,
          yXmlFragment: Y.XmlFragment,
          yjsMapping: Map<unknown, unknown>,
          doc: ProseMirrorDoc
        ) => { find: (from: number, to: number) => unknown[] };
      };

      const decorations = privateService.createRemotePresenceDecorations(
        [session],
        testDocumentId,
        ydoc,
        yXmlFragment,
        new Map(),
        doc
      );
      // Only the cursor widget, not the selection range decoration
      expect(decorations.find(0, doc.content.size)).toHaveLength(1);
    });

    it('colorWithAlpha returns original color for non-hex input', () => {
      const privateService = service as unknown as {
        colorWithAlpha: (color: string, alpha: number) => string;
      };
      expect(privateService.colorWithAlpha('red', 0.5)).toBe('red');
      expect(privateService.colorWithAlpha('rgb(1,2,3)', 0.5)).toBe(
        'rgb(1,2,3)'
      );
    });

    it('colorWithAlpha correctly converts hex to rgba', () => {
      const privateService = service as unknown as {
        colorWithAlpha: (color: string, alpha: number) => string;
      };
      expect(privateService.colorWithAlpha('#336699', 0.18)).toBe(
        'rgba(51, 102, 153, 0.18)'
      );
    });

    it('relativePositionToAbsolutePosition returns null for unresolvable position', () => {
      // A relative position encoded against one doc cannot be resolved in another
      const ydoc1 = new Y.Doc();
      const yXmlFragment1 = ydoc1.getXmlFragment('prosemirror');
      yXmlFragment1.insert(0, [new Y.XmlText('hello')]);

      const ydoc2 = new Y.Doc(); // different doc — position won't resolve
      const yXmlFragment2 = ydoc2.getXmlFragment('prosemirror');

      const relPos = Y.createRelativePositionFromTypeIndex(yXmlFragment1, 0);
      const encoded = Y.encodeRelativePosition(relPos);

      const privateService = service as unknown as {
        relativePositionToAbsolutePosition: (
          relPos: Y.RelativePosition,
          ydoc: Y.Doc,
          yXmlFragment: Y.XmlFragment,
          mapping: Map<unknown, unknown>
        ) => number | null;
      };

      const result = privateService.relativePositionToAbsolutePosition(
        Y.decodeRelativePosition(encoded),
        ydoc2,
        yXmlFragment2,
        new Map()
      );
      expect(result).toBeNull();
    });

    it('yjsMappedNodeSize returns XmlText length for XmlText', () => {
      const ydoc = new Y.Doc();
      const xmlText = new Y.XmlText('hello');
      ydoc.getXmlFragment('x').insert(0, [xmlText]);

      const privateService = service as unknown as {
        yjsMappedNodeSize: (
          yjsType: Y.AbstractType<unknown>,
          mapping: Map<unknown, unknown>
        ) => number;
      };

      expect(
        privateService.yjsMappedNodeSize(
          xmlText as unknown as Y.AbstractType<unknown>,
          new Map()
        )
      ).toBe(5);
    });

    it('yjsMappedNodeSize returns 0 for unmapped type', () => {
      const ydoc = new Y.Doc();
      const xmlEl = new Y.XmlElement('p');
      ydoc.getXmlFragment('x').insert(0, [xmlEl]);

      const privateService = service as unknown as {
        yjsMappedNodeSize: (
          yjsType: Y.AbstractType<unknown>,
          mapping: Map<unknown, unknown>
        ) => number;
      };

      expect(
        privateService.yjsMappedNodeSize(
          xmlEl as unknown as Y.AbstractType<unknown>,
          new Map()
        )
      ).toBe(0);
    });

    it('yjsMappedNodeSize sums nodeSize for array-mapped type', () => {
      const ydoc = new Y.Doc();
      const xmlEl = new Y.XmlElement('p');
      ydoc.getXmlFragment('x').insert(0, [xmlEl]);

      const privateService = service as unknown as {
        yjsMappedNodeSize: (
          yjsType: Y.AbstractType<unknown>,
          mapping: Map<unknown, unknown>
        ) => number;
      };

      const mapping = new Map<unknown, unknown>([
        [xmlEl, [{ nodeSize: 3 }, { nodeSize: 5 }]],
      ]);
      expect(
        privateService.yjsMappedNodeSize(
          xmlEl as unknown as Y.AbstractType<unknown>,
          mapping
        )
      ).toBe(8);
    });
  });

  describe('Network Handling', () => {
    it('should extract message from Error instances in connection-error handler', async () => {
      let connectionErrorHandler:
        ((error: Error | string | Event) => void) | undefined;
      mockWebSocketProvider.on.mockImplementation(
        (event: string, callback: any) => {
          if (event === 'connection-error') connectionErrorHandler = callback;
          return () => {};
        }
      );

      service.initializeSyncStatus(testDocumentId);
      await service.setupCollaboration(mockEditor, testDocumentId);
      // Flush microtask queue — connectWebSocketInBackground is fire-and-forget
      await new Promise(r => setTimeout(r, 0));

      // Invoke with Error instance — covers the `error instanceof Error` branch
      connectionErrorHandler!(new Error('Connection refused'));
      // Non-auth errors fall through to Local state (not Unavailable)
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Local
      );
    });

    it('should extract type from Event instances in connection-error handler', async () => {
      let connectionErrorHandler:
        ((error: Error | string | Event) => void) | undefined;
      mockWebSocketProvider.on.mockImplementation(
        (event: string, callback: any) => {
          if (event === 'connection-error') connectionErrorHandler = callback;
          return () => {};
        }
      );

      service.initializeSyncStatus(testDocumentId);
      await service.setupCollaboration(mockEditor, testDocumentId);
      // Flush microtask queue — connectWebSocketInBackground is fire-and-forget
      await new Promise(r => setTimeout(r, 0));

      // Invoke with Event instance — covers the `else` branch (not Error, not string)
      connectionErrorHandler!(new Event('error'));
      // Non-auth errors fall through to Local state
      expect(service.getSyncStatusSignal(testDocumentId)()).toBe(
        DocumentSyncState.Local
      );
    });
  });

  describe('Unsynced Changes Tracking', () => {
    /** Open the document and wait for the background WebSocket setup. */
    async function connect(): Promise<{
      ydoc: Y.Doc;
      statusCallback: () => (payload: { status: string }) => void;
    }> {
      let status: ((payload: { status: string }) => void) | undefined;
      mockWebSocketProvider.on.mockImplementation(
        (event: string, callback: any) => {
          if (event === 'status') status = callback;
          return () => {};
        }
      );
      await service.setupCollaboration(mockEditor, testDocumentId);
      await vi.waitFor(() => expect(status).toBeDefined());
      return {
        ydoc: service.getConnectedYDoc(testDocumentId)!,
        statusCallback: () => status!,
      };
    }

    function edit(ydoc: Y.Doc, origin?: unknown): void {
      ydoc.transact(() => {
        ydoc.getXmlFragment('prosemirror').push([new Y.XmlText('edit')]);
      }, origin);
    }

    it('should track unsynced changes when document is modified locally', async () => {
      const { ydoc } = await connect();
      expect(service.hasUnsyncedChanges(testDocumentId)).toBe(false);

      edit(ydoc);

      expect(service.hasUnsyncedChanges(testDocumentId)).toBe(true);
    });

    it('should not track changes from the provider as unsynced', async () => {
      const { ydoc } = await connect();

      edit(ydoc, mockWebSocketProvider);

      expect(service.hasUnsyncedChanges(testDocumentId)).toBe(false);
    });

    it('should not report updates pulled by Cloud Sync as local edits', async () => {
      const { ydoc } = await connect();
      const edits: string[] = [];
      const sub = service.localEdit$.subscribe(id => edits.push(id));

      edit(ydoc, CLOUD_SYNC_ORIGIN);
      expect(edits).toEqual([]);

      edit(ydoc);
      expect(edits).toEqual([testDocumentId]);
      sub.unsubscribe();
    });

    it('should clear unsynced changes when reconnecting', async () => {
      const { ydoc, statusCallback } = await connect();
      edit(ydoc);
      expect(service.hasUnsyncedChanges(testDocumentId)).toBe(true);

      statusCallback()({ status: 'connected' });

      expect(service.hasUnsyncedChanges(testDocumentId)).toBe(false);
    });

    it('should return false for hasUnsyncedChanges on non-existent document', () => {
      expect(service.hasUnsyncedChanges('non-existent')).toBe(false);
    });
  });

  describe('Headless Document Sync', () => {
    describe('syncDocumentToServer', () => {
      it('should throw error for invalid documentId format', async () => {
        await expect(
          service.syncDocumentToServer('invalid-id')
        ).rejects.toThrow('Invalid documentId format');
      });

      it('should throw error for empty documentId parts', async () => {
        await expect(
          service.syncDocumentToServer('user::docId')
        ).rejects.toThrow('Invalid documentId');
      });

      it('should skip sync when WebSocket URL is not available', async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue(null);

        // Should not throw, just skip
        await service.syncDocumentToServer(testDocumentId);

        // Verify no WebSocket connection was attempted (the function returns early)
        expect(mockCreateAuthWsProvider).not.toHaveBeenCalled();
      });

      it('should skip sync when auth token is not available', async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue('ws://localhost:8333');
        mockAuthTokenService.getToken.mockReturnValue(null);

        // Should not throw, just skip
        await service.syncDocumentToServer(testDocumentId);

        // Verify getToken was called
        expect(mockAuthTokenService.getToken).toHaveBeenCalled();
      });

      it("should only sync with a token for the socket's server", async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue('ws://localhost:8333');
        // A token is stored, but not one for this server
        mockAuthTokenService.getTokenForUrl.mockReturnValue(null);
        mockCreateAuthWsProvider.mockClear();

        await expect(
          service.syncDocumentToServer(testDocumentId)
        ).resolves.toBeNull();

        expect(mockAuthTokenService.getTokenForUrl).toHaveBeenCalledWith(
          'ws://localhost:8333'
        );
        expect(mockCreateAuthWsProvider).not.toHaveBeenCalled();
      });

      it('should log source suffix when sourceDocumentId is provided', async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue(null);

        // Exercises the sourceSuffix truthy branch (sourceDocumentId is defined)
        await service.syncDocumentToServer(
          testDocumentId,
          30000,
          'other:project:doc'
        );

        // Method returns early because webSocketUrl is null, but the sourceSuffix
        // branch was exercised in the logger.info call before the early return
        expect(mockSetupService.getWebSocketUrl).toHaveBeenCalled();
      });

      it('should call createAuthWsProvider when syncing a document', async () => {
        mockWebSocketProvider.on.mockImplementation(
          (event: string, callback: any) => {
            if (event === 'sync') callback(true);
            return () => {};
          }
        );

        await service.syncDocumentToServer(testDocumentId, 1000);

        expect(mockCreateAuthWsProvider).toHaveBeenCalledWith(
          'ws://localhost:8333/api/v1/ws/yjs?documentId=testuser:test-project:test-doc',
          '',
          expect.any(Y.Doc),
          'test-auth-token',
          expect.objectContaining({ disableBc: undefined })
        );
        expect(mockWebSocketProvider.disconnect).toHaveBeenCalledTimes(1);
        expect(mockWebSocketProvider.destroy).toHaveBeenCalledTimes(1);
      });

      it('reads the local copy from the profile-scoped database but syncs the bare id', async () => {
        mockWebSocketProvider.on.mockImplementation(
          (event: string, callback: any) => {
            if (event === 'sync') callback(true);
            return () => {};
          }
        );
        const names = vi.spyOn(
          service as unknown as { localDbName: (id: string) => string },
          'localDbName'
        );

        await service.syncDocumentToServer(testDocumentId, 1000);
        await service.syncDocumentToServer(
          testDocumentId,
          1000,
          'olduser:old-project:test-doc',
          'abc123'
        );

        expect(names.mock.results.map(r => r.value as string)).toEqual([
          `local:${testDocumentId}`,
          // Migration: read the source profile's copy of the source document
          'srv:abc123:olduser:old-project:test-doc',
        ]);
        for (const [url] of mockCreateAuthWsProvider.mock.calls) {
          expect(url).toBe(
            `ws://localhost:8333/api/v1/ws/yjs?documentId=${testDocumentId}`
          );
        }
      });

      // With an empty database it would count as one that is on this device
      it('keeps a document only once the server has answered', async () => {
        const storage = TestBed.inject(DocumentStorageService);
        const name = `local:${testDocumentId}`;
        mockCreateAuthWsProvider.mockRejectedValueOnce(new Error('refused'));

        await expect(
          service.syncDocumentToServer(testDocumentId, 1000)
        ).rejects.toThrow('refused');
        expect(await storage.isStored(name)).toBe(false);

        mockWebSocketProvider.on.mockImplementation(
          (event: string, callback: any) => {
            if (event === 'sync') callback(true);
            return () => {};
          }
        );
        await service.syncDocumentToServer(testDocumentId, 1000);
        expect(await storage.isStored(name)).toBe(true);
        await deleteDatabase(name);
      });

      it('does not count as synced what this device can not store', async () => {
        const name = `local:${testDocumentId}`;
        mockWebSocketProvider.on.mockImplementation(
          (event: string, callback: any) => {
            if (event === 'sync') callback(true);
            return () => {};
          }
        );
        const full = refuseWrites();

        await expect(
          service.syncDocumentToServer(testDocumentId, 1000)
        ).rejects.toThrow();
        full.mockRestore();
        await deleteDatabase(name);
      });

      it('returns the post-sync state digest', async () => {
        mockWebSocketProvider.on.mockImplementation(
          (event: string, callback: any) => {
            if (event === 'sync') callback(true);
            return () => {};
          }
        );

        const digest = await service.syncDocumentToServer(testDocumentId, 1000);

        // Base64 of a Yjs snapshot (an empty doc still encodes a valid one).
        expect(typeof digest).toBe('string');
        expect(digest).not.toBe('');
        expect(() => atob(digest!)).not.toThrow();
      });

      it('fails as soon as the connection closes before syncing', async () => {
        vi.useFakeTimers();
        try {
          mockWebSocketProvider.on.mockImplementation(
            (event: string, callback: any) => {
              if (event === 'status') {
                setTimeout(() => callback({ status: 'disconnected' }), 10);
              }
              return () => {};
            }
          );

          const result = service.syncDocumentToServer(testDocumentId, 30000);
          const assertion = expect(result).rejects.toThrow(
            /Connection closed before sync/
          );
          await vi.advanceTimersByTimeAsync(20);
          await assertion;
          expect(mockWebSocketProvider.destroy).toHaveBeenCalledTimes(1);
        } finally {
          vi.useRealTimers();
        }
      });

      it('returns null when there is no WebSocket URL', async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue(null);
        await expect(
          service.syncDocumentToServer(testDocumentId)
        ).resolves.toBeNull();
      });

      it('returns null when there is no auth token', async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue('ws://localhost:8333');
        mockAuthTokenService.getToken.mockReturnValue(null);
        await expect(
          service.syncDocumentToServer(testDocumentId)
        ).resolves.toBeNull();
      });
    });

    describe('syncDocumentsToServer', () => {
      it('should sync multiple documents and report success/failure', async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue(null);

        const documentIds = [
          'user1:project1:doc1',
          'user1:project1:doc2',
          'user1:project1:doc3',
        ];

        const result = await service.syncDocumentsToServer(documentIds);

        // All should succeed (skipped due to no WebSocket URL)
        expect(result.success).toHaveLength(3);
        expect(result.failed).toHaveLength(0);
        // No WebSocket sync happened, so no digests were produced.
        expect(result.digests.size).toBe(0);
      });

      it('collects the digest of each successfully synced document', async () => {
        mockWebSocketProvider.on.mockImplementation(
          (event: string, callback: any) => {
            if (event === 'sync') callback(true);
            return () => {};
          }
        );

        const result = await service.syncDocumentsToServer([
          'user:project:doc1',
          'user:project:doc2',
        ]);

        expect(result.success).toHaveLength(2);
        expect(result.digests.size).toBe(2);
        expect(result.digests.get('user:project:doc1')).toBeTruthy();
        expect(result.digests.get('user:project:doc2')).toBeTruthy();
      });

      it('should handle empty document list', async () => {
        const result = await service.syncDocumentsToServer([]);

        expect(result.success).toEqual([]);
        expect(result.failed).toEqual([]);
      });

      it('should respect concurrency limit', async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue(null);

        const documentIds = Array.from(
          { length: 10 },
          (_, i) => `user:project:doc${i}`
        );

        // With concurrency of 2, should process in batches
        const result = await service.syncDocumentsToServer(documentIds, 2);

        expect(result.success).toHaveLength(10);
        expect(result.failed).toHaveLength(0);
      });
    });

    describe('syncWorldbuildingToServer', () => {
      it('should throw error for invalid worldbuildingId format', async () => {
        await expect(
          service.syncWorldbuildingToServer('invalid-id')
        ).rejects.toThrow('Invalid worldbuildingId format');
      });

      it('should throw error for worldbuildingId without worldbuilding prefix', async () => {
        await expect(
          service.syncWorldbuildingToServer('user:project:elementId')
        ).rejects.toThrow('Invalid worldbuildingId format');
      });

      it('should throw error for empty worldbuildingId parts', async () => {
        await expect(
          service.syncWorldbuildingToServer('worldbuilding:user::elementId')
        ).rejects.toThrow('Invalid worldbuildingId');
      });

      it('should skip sync when WebSocket URL is not available', async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue(null);

        // Should not throw, just skip
        await service.syncWorldbuildingToServer(
          'worldbuilding:user:project:element123'
        );

        // Verify no WebSocket connection was attempted (the function returns early)
        expect(mockCreateAuthWsProvider).not.toHaveBeenCalled();
      });

      it('should skip sync when auth token is not available', async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue('ws://localhost:8333');
        mockAuthTokenService.getToken.mockReturnValue(null);

        // Should not throw, just skip
        await service.syncWorldbuildingToServer(
          'worldbuilding:user:project:element123'
        );

        // Verify getToken was called
        expect(mockAuthTokenService.getToken).toHaveBeenCalled();
      });

      it("should only sync with a token for the socket's server", async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue('ws://localhost:8333');
        // A token is stored, but not one for this server
        mockAuthTokenService.getTokenForUrl.mockReturnValue(null);
        mockCreateAuthWsProvider.mockClear();

        await service.syncWorldbuildingToServer(
          'worldbuilding:user:project:element123'
        );

        expect(mockAuthTokenService.getTokenForUrl).toHaveBeenCalledWith(
          'ws://localhost:8333'
        );
        expect(mockCreateAuthWsProvider).not.toHaveBeenCalled();
      });

      it('should log source suffix when sourceWorldbuildingId is provided', async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue(null);

        // Exercises the wbSourceSuffix truthy branch (sourceWorldbuildingId is defined)
        await service.syncWorldbuildingToServer(
          'worldbuilding:testuser:project:element123',
          30000,
          'worldbuilding:other:project:elemABC'
        );

        // Method returns early because webSocketUrl is null, but the wbSourceSuffix
        // branch was exercised in the logger.info call before the early return
        expect(mockSetupService.getWebSocketUrl).toHaveBeenCalled();
      });

      it('should call createAuthWsProvider when syncing worldbuilding', async () => {
        mockWebSocketProvider.on.mockImplementation(
          (event: string, callback: any) => {
            if (event === 'sync') callback(true);
            return () => {};
          }
        );

        await service.syncWorldbuildingToServer(
          'worldbuilding:testuser:test-project:element123',
          1000
        );

        expect(mockCreateAuthWsProvider).toHaveBeenCalledWith(
          'ws://localhost:8333/api/v1/ws/yjs?documentId=testuser:test-project:element123',
          '',
          expect.any(Y.Doc),
          'test-auth-token',
          expect.objectContaining({ disableBc: undefined })
        );
        expect(mockWebSocketProvider.disconnect).toHaveBeenCalledTimes(1);
        expect(mockWebSocketProvider.destroy).toHaveBeenCalledTimes(1);
      });

      it('reads the local copy from the profile-scoped database but syncs the bare id', async () => {
        mockWebSocketProvider.on.mockImplementation(
          (event: string, callback: any) => {
            if (event === 'sync') callback(true);
            return () => {};
          }
        );
        const names = vi.spyOn(
          service as unknown as { localDbName: (id: string) => string },
          'localDbName'
        );

        await service.syncWorldbuildingToServer(
          'worldbuilding:testuser:test-project:element123',
          1000
        );
        await service.syncWorldbuildingToServer(
          'worldbuilding:testuser:test-project:element123',
          1000,
          'worldbuilding:olduser:old-project:element123',
          'abc123'
        );

        expect(names.mock.results.map(r => r.value as string)).toEqual([
          'local:worldbuilding:testuser:test-project:element123',
          // Migration: read the source profile's copy of the source element
          'srv:abc123:worldbuilding:olduser:old-project:element123',
        ]);
        for (const [url] of mockCreateAuthWsProvider.mock.calls) {
          expect(url).toBe(
            'ws://localhost:8333/api/v1/ws/yjs?documentId=testuser:test-project:element123'
          );
        }
      });
    });

    describe('syncWorldbuildingToServerBatch', () => {
      it('keeps what was filled in here when the server holds a blank sheet', async () => {
        const entry = (clientID: number, values: Record<string, string>) => {
          const ydoc = new Y.Doc();
          ydoc.clientID = clientID;
          const map = ydoc.getMap('worldbuilding');
          for (const [key, value] of Object.entries(values)) {
            map.set(key, value);
          }
          return Y.encodeStateAsUpdate(ydoc);
        };
        // The higher client id wins, so what is on the server would.
        const stored = entry(2 ** 30, { name: 'Mira Voss', age: '42' });
        const onServer = entry(2 ** 31, { name: 'Mira', age: '' });
        let merged: unknown;
        service['createAuthWsProvider'] = (_url, _room, ydoc) => {
          Y.applyUpdate(ydoc, stored);
          Y.applyUpdate(ydoc, onServer);
          merged = ydoc.getMap('worldbuilding').toJSON();
          return Promise.resolve(mockWebSocketProvider);
        };
        Object.assign(mockWebSocketProvider, { synced: true });
        const id = 'worldbuilding:testuser:test-project:element123';

        await service.syncWorldbuildingToServerBatch(
          [id],
          1,
          undefined,
          undefined,
          new Map([[id, 'Mira']])
        );

        expect(merged).toEqual({ name: 'Mira Voss', age: '42' });
      });

      it('should sync multiple worldbuilding elements and report success/failure', async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue(null);

        const worldbuildingIds = [
          'worldbuilding:user1:project1:elem1',
          'worldbuilding:user1:project1:elem2',
          'worldbuilding:user1:project1:elem3',
        ];

        const result =
          await service.syncWorldbuildingToServerBatch(worldbuildingIds);

        // All should succeed (skipped due to no WebSocket URL)
        expect(result.success).toHaveLength(3);
        expect(result.failed).toHaveLength(0);
      });

      it('should handle empty worldbuilding list', async () => {
        const result = await service.syncWorldbuildingToServerBatch([]);

        expect(result.success).toEqual([]);
        expect(result.failed).toEqual([]);
      });

      it('should respect concurrency limit', async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue(null);

        const worldbuildingIds = Array.from(
          { length: 10 },
          (_, i) => `worldbuilding:user:project:elem${i}`
        );

        // With concurrency of 2, should process in batches
        const result = await service.syncWorldbuildingToServerBatch(
          worldbuildingIds,
          2
        );

        expect(result.success).toHaveLength(10);
        expect(result.failed).toHaveLength(0);
      });

      it('should track failures when some worldbuilding elements have invalid format', async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue(null);

        const worldbuildingIds = [
          'worldbuilding:user1:project1:elem1',
          'invalid:id', // Invalid format - will fail
          'worldbuilding:user1:project1:elem3',
        ];

        const result =
          await service.syncWorldbuildingToServerBatch(worldbuildingIds);

        // 2 should succeed, 1 should fail
        expect(result.success).toHaveLength(2);
        expect(result.failed).toHaveLength(1);
        expect(result.failed[0]).toBe('invalid:id');
      });
    });

    describe('syncElementsToServer', () => {
      it('should throw error when WebSocket URL is not available', async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue(null);

        await expect(
          service.syncElementsToServer('testuser', 'test-project')
        ).rejects.toThrow('No WebSocket URL available');
      });

      it('should throw error when auth token is not available', async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue('ws://localhost:8333');
        mockAuthTokenService.getToken.mockReturnValue(null);

        await expect(
          service.syncElementsToServer('testuser', 'test-project')
        ).rejects.toThrow('No auth token available');
      });

      it("should only sync with a token for the socket's server", async () => {
        mockSetupService.getWebSocketUrl.mockReturnValue('ws://localhost:8333');
        // A token is stored, but not one for this server
        mockAuthTokenService.getTokenForUrl.mockReturnValue(null);
        mockCreateAuthWsProvider.mockClear();

        await expect(
          service.syncElementsToServer('testuser', 'test-project')
        ).rejects.toThrow('No auth token available');

        expect(mockAuthTokenService.getTokenForUrl).toHaveBeenCalledWith(
          'ws://localhost:8333'
        );
        expect(mockCreateAuthWsProvider).not.toHaveBeenCalled();
      });

      it('should call createAuthWsProvider when syncing elements', async () => {
        mockWebSocketProvider.on.mockImplementation(
          (event: string, callback: any) => {
            if (event === 'sync') callback(true);
            return () => {};
          }
        );

        await service.syncElementsToServer('testuser', 'test-project', 1000);

        expect(mockCreateAuthWsProvider).toHaveBeenCalledWith(
          'ws://localhost:8333/api/v1/ws/yjs?documentId=testuser:test-project:elements',
          '',
          expect.any(Y.Doc),
          'test-auth-token',
          expect.objectContaining({ disableBc: undefined })
        );
        expect(mockWebSocketProvider.disconnect).toHaveBeenCalledTimes(1);
        expect(mockWebSocketProvider.destroy).toHaveBeenCalledTimes(1);
      });
    });

    it.each([
      [
        'a chapter',
        'test-doc',
        () => service.syncDocumentToServer(testDocumentId, 1000),
      ],
      [
        'the values of a character',
        'hero',
        () =>
          service.syncWorldbuildingToServer(
            'worldbuilding:testuser:test-project:hero',
            1000
          ),
      ],
      [
        'the list of elements',
        'elements',
        () => service.syncElementsToServer('testuser', 'test-project', 1000),
      ],
    ])(
      'names the project of the copy when it sends %s',
      async (_, id, send) => {
        vi.spyOn(
          TestBed.inject(ProjectActivationService),
          'projectIdOf'
        ).mockImplementation(key =>
          key === 'testuser/test-project' ? 'project-1' : undefined
        );
        mockWebSocketProvider.on.mockImplementation(
          (event: string, callback: any) => {
            if (event === 'sync') callback(true);
            return () => {};
          }
        );

        await send();

        expect(mockCreateAuthWsProvider.mock.calls[0][0]).toBe(
          `ws://localhost:8333/api/v1/ws/yjs?projectId=project-1&documentId=testuser:test-project:${id}`
        );
      }
    );

    describe('what the server holds in the end', () => {
      const entryId = 'worldbuilding:testuser:test-project:hero';
      const send = {
        chapter: () => service.syncDocumentsToServer([testDocumentId]),
        entry: () => service.syncWorldbuildingToServerBatch([entryId]),
      };

      /** Have the next headless sync find writing stored on this device. */
      function writtenOnThisDevice(): void {
        const get = Y.Doc.prototype.get;
        vi.spyOn(Y.Doc.prototype, 'get').mockImplementationOnce(function (
          this: Y.Doc,
          ...args
        ) {
          (get.call(this, 'notes', Y.Text) as Y.Text).insert(0, 'Offline.');
          return get.apply(this, args);
        });
      }

      /** Connect to a server that keeps what it is sent, or drops it. */
      function connectTo(server: 'keeps' | 'drops') {
        const request = vi.fn();
        service['createAuthWsProvider'] = ((
          _url: string,
          _room: string,
          doc: Y.Doc
        ) => {
          const copy = server === 'keeps' ? doc : new Y.Doc();
          const provider = Object.assign(mockWebSocketProvider, {
            doc,
            synced: true,
            messageHandlers: [
              (_reply: unknown, _data: unknown, reader: { doc: Y.Doc }) =>
                Y.applyUpdate(reader.doc, Y.encodeStateAsUpdate(copy)),
            ],
            ws: {
              send: request.mockImplementation(() =>
                provider.messageHandlers[0](
                  null,
                  { arr: [1], pos: 0 },
                  provider,
                  true,
                  0
                )
              ),
            },
          }) as any;
          return Promise.resolve(provider);
        }) as any;
        return request;
      }

      it.each(['chapter', 'entry'] as const)(
        'counts a dropped %s as failed',
        async kind => {
          connectTo('drops');
          writtenOnThisDevice();

          const result = await send[kind]();

          expect(result.failed).toHaveLength(1);
          expect(result.success).toHaveLength(0);
          expect(result.digests.size).toBe(0);
        }
      );

      it.each(['chapter', 'entry'] as const)(
        'returns the digest of a kept %s',
        async kind => {
          connectTo('keeps');
          writtenOnThisDevice();

          const result = await send[kind]();

          expect(result.failed).toHaveLength(0);
          expect(result.digests.size).toBe(1);
        }
      );

      it('notes an element that has no content here nor there', async () => {
        const isNotedEmpty = () =>
          TestBed.inject(DocumentStorageService).use(
            `local:${entryId}`,
            new Y.Doc(),
            isKnownEmpty
          );
        connectTo('keeps');
        await send.entry();
        expect(await isNotedEmpty()).toBe(true);
        await deleteDatabase(`local:${entryId}`);
        const connect = service['createAuthWsProvider'];
        service['createAuthWsProvider'] = (url, room, ydoc, ...rest) => {
          ydoc.getMap('worldbuilding').set('age', '42');
          return connect(url, room, ydoc, ...rest);
        };
        await send.entry();
        expect(await isNotedEmpty()).toBe(false);
        await deleteDatabase(`local:${entryId}`);
      });

      // A viewer's device can have such edits, and in a bulk sync the chapters
      // only come after the tree.
      it('does not reject over edits of the tree the server dropped', async () => {
        const request = connectTo('drops');
        writtenOnThisDevice();

        await service.syncElementsToServer('testuser', 'test-project');

        expect(request).not.toHaveBeenCalled();
      });

      it('asks the server nothing when this device had nothing', async () => {
        const request = connectTo('drops');

        const result = await send.chapter();

        expect(result.digests.size).toBe(1);
        expect(request).not.toHaveBeenCalled();
      });

      it('asks the server nothing when a document is only fetched', async () => {
        const request = connectTo('drops');
        writtenOnThisDevice();

        await expect(
          service.syncDocumentToServer(testDocumentId)
        ).resolves.toEqual(expect.any(String));
        expect(request).not.toHaveBeenCalled();
      });
    });

    describe('when the server refuses a document opened too often', () => {
      const THROTTLED = 'access-denied:rate-limited';

      /** Have the server refuse the first `refusals` openings, then sync. */
      function refuse(refusals: number, message = THROTTLED) {
        mockCreateAuthWsProvider = vi.fn((...args: any[]) => {
          const isRefused =
            mockCreateAuthWsProvider.mock.calls.length <= refusals;
          const provider = {
            ...mockWebSocketProvider,
            synced: !isRefused,
            on: (event: string, callback: any) => {
              if (event !== 'status') return;
              setTimeout(() => {
                args[4].onTextMessage(message);
                callback({ status: 'disconnected' });
              }, 10);
            },
          };
          return Promise.resolve(provider);
        });
        service['createAuthWsProvider'] = mockCreateAuthWsProvider as any;
      }

      beforeEach(() => vi.useFakeTimers());
      afterEach(() => vi.useRealTimers());

      it('tries again after the cooldown', async () => {
        refuse(1);
        const result = service.syncDocumentsToServer([testDocumentId]);

        await vi.advanceTimersByTimeAsync(5_000);
        expect(mockCreateAuthWsProvider).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(2_000);

        expect((await result).success).toEqual([testDocumentId]);
        expect(mockCreateAuthWsProvider).toHaveBeenCalledTimes(2);
        expect(mockWebSocketProvider.destroy).toHaveBeenCalledTimes(2);
      });

      it('gives up when it is refused every time', async () => {
        refuse(3);
        const result = service.syncDocumentsToServer([testDocumentId]);
        await vi.advanceTimersByTimeAsync(60_000);

        expect((await result).failed).toEqual([testDocumentId]);
        expect(mockCreateAuthWsProvider).toHaveBeenCalledTimes(3);
      });

      it('does not try again after another refusal', async () => {
        refuse(1, 'access-denied:forbidden');
        const result = service.syncDocumentsToServer([testDocumentId]);
        await vi.advanceTimersByTimeAsync(60_000);

        expect((await result).failed).toEqual([testDocumentId]);
        expect(mockCreateAuthWsProvider).toHaveBeenCalledTimes(1);
      });
    });

    describe('readServerCopy', () => {
      it('gives what the server has, without help from other tabs', async () => {
        mockWebSocketProvider.synced = true;
        mockCreateAuthWsProvider = vi.fn(
          (_url: string, _room: string, doc: Y.Doc) => {
            doc.getText('text').insert(0, 'On the server');
            return Promise.resolve(mockWebSocketProvider);
          }
        );
        service['createAuthWsProvider'] = mockCreateAuthWsProvider as any;

        const copy = await service.readServerCopy('testuser:novel:elements');

        expect(copy.getText('text').toJSON()).toBe('On the server');
        expect(mockCreateAuthWsProvider).toHaveBeenCalledWith(
          'ws://localhost:8333/api/v1/ws/yjs?documentId=testuser:novel:elements',
          '',
          expect.any(Y.Doc),
          'test-auth-token',
          expect.objectContaining({ disableBc: true })
        );
        expect(mockWebSocketProvider.destroy).toHaveBeenCalledTimes(1);
      });

      it('rejects without a sign-in', async () => {
        mockAuthTokenService.getTokenForUrl.mockReturnValue(null);

        await expect(
          service.readServerCopy('testuser:novel:elements')
        ).rejects.toThrow('Not connected');
      });
    });
  });

  describe('prose tabs of a worldbuilding element', () => {
    const elementDocumentId = 'testuser:test-project:hero';
    const tabId = proseTabDocumentId(elementDocumentId, 'lore');
    let elementDoc: Y.Doc;
    let openElementDocument: ReturnType<typeof vi.spyOn>;
    let listeners: Set<(provider: WebsocketProvider) => void>;

    function openWith(provider: WebsocketProvider | null) {
      elementDoc = new Y.Doc();
      listeners = new Set();
      openElementDocument = vi
        .spyOn(TestBed.inject(WorldbuildingService), 'openElementDocument')
        .mockResolvedValue({
          ydoc: elementDoc,
          provider,
          onProvider: listener => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        });
    }

    it("edits the text in the element's own document", async () => {
      openWith(null);
      await service.setupCollaboration(mockEditor, tabId);

      expect(openElementDocument).toHaveBeenCalledWith(
        'hero',
        'testuser',
        'test-project'
      );
      expect(service.isConnected(tabId)).toBe(true);
      expect(service['connections'].get(tabId)?.type).toBe(
        elementDoc.getXmlFragment('prose:lore')
      );
      expect(mockCreateAuthWsProvider).not.toHaveBeenCalled();
      expect(service.getSyncStatusSignal(tabId)()).toBe(
        DocumentSyncState.Local
      );
    });

    it("reports the element's socket and leaves it open when closed", async () => {
      let onStatus: (event: { status: string }) => void = () => {};
      mockWebSocketProvider.on.mockImplementation(
        (event: string, callback: any) => {
          if (event === 'status') onStatus = callback;
          return () => {};
        }
      );
      (mockWebSocketProvider as { wsconnected: boolean }).wsconnected = true;
      openWith(mockWebSocketProvider);
      const destroyed = vi.fn();
      elementDoc.on('destroy', destroyed);
      await service.setupCollaboration(mockEditor, tabId);
      expect(service.getSyncStatusSignal(tabId)()).toBe(
        DocumentSyncState.Synced
      );
      onStatus({ status: 'disconnected' });
      expect(service.getSyncStatusSignal(tabId)()).toBe(
        DocumentSyncState.Local
      );

      service.disconnect(tabId);

      expect(service.isConnected(tabId)).toBe(false);
      expect(mockWebSocketProvider.off).toHaveBeenCalledWith(
        'status',
        onStatus
      );
      expect(mockWebSocketProvider.destroy).not.toHaveBeenCalled();
      expect(destroyed).not.toHaveBeenCalled();
    });

    it('goes live when the element connects after it was opened', async () => {
      openWith(null);
      const addPresence = vi.spyOn(
        service as unknown as { addPresencePluginToEditor: () => void },
        'addPresencePluginToEditor'
      );
      await service.setupCollaboration(mockEditor, tabId);
      expect(addPresence).not.toHaveBeenCalled();

      (mockWebSocketProvider as { wsconnected: boolean }).wsconnected = true;
      for (const listener of listeners) listener(mockWebSocketProvider);

      expect(service.getSyncStatusSignal(tabId)()).toBe(
        DocumentSyncState.Synced
      );
      expect(addPresence).toHaveBeenCalledTimes(1);
      service.disconnect(tabId);
      expect(mockWebSocketProvider.destroy).not.toHaveBeenCalled();
    });

    it('stops waiting for the element to connect when closed', async () => {
      openWith(null);
      await service.setupCollaboration(mockEditor, tabId);
      expect(listeners.size).toBe(1);
      service.disconnect(tabId);
      expect(listeners.size).toBe(0);
    });

    it('leaves the document open when every document is closed', async () => {
      openWith(null);
      const destroyed = vi.fn();
      elementDoc.on('destroy', destroyed);
      await service.setupCollaboration(mockEditor, tabId);
      service.disconnect();

      expect(service.isConnected(tabId)).toBe(false);
      expect(destroyed).not.toHaveBeenCalled();
    });

    it("leaves the element's document alone when the editor cannot show the text", async () => {
      openWith(null);
      const destroyed = vi.fn();
      elementDoc.on('destroy', destroyed);
      vi.spyOn(
        service as unknown as { addCorePluginsToEditor: () => void },
        'addCorePluginsToEditor'
      ).mockImplementation(() => {
        throw new Error('unreadable');
      });
      await expect(
        service.setupCollaboration(mockEditor, tabId)
      ).rejects.toThrow('unreadable');

      service.disconnect(tabId);
      // The document would be destroyed a few promise steps later.
      await new Promise(resolve => setTimeout(resolve));
      expect(destroyed).not.toHaveBeenCalled();
    });

    it('does nothing more when the tab closed while loading', async () => {
      openWith(null);
      (mockEditor.view as { isDestroyed: boolean }).isDestroyed = true;
      await service.setupCollaboration(mockEditor, tabId);

      expect(service.isConnected(tabId)).toBe(false);
    });

    it('fails when the element cannot be opened', async () => {
      vi.spyOn(
        TestBed.inject(WorldbuildingService),
        'openElementDocument'
      ).mockResolvedValue(null);

      await expect(
        service.setupCollaboration(mockEditor, tabId)
      ).rejects.toThrow('Document unavailable');
    });

    it('reads the text of a tab', async () => {
      openWith(null);
      const paragraph = new Y.XmlElement('paragraph');
      paragraph.insert(0, [new Y.XmlText('Born at sea')]);
      elementDoc.getXmlFragment('prose:lore').insert(0, [paragraph]);

      expect(JSON.stringify(await service.getDocumentContent(tabId))).toContain(
        'Born at sea'
      );
    });
  });
});
