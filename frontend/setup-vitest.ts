/**
 * Vitest Setup File for Angular Tests
 *
 * ⚠️  IMPORTANT: Do not run vitest directly!
 *
 * This project uses `npm test` (which runs `ng test`) to properly configure:
 * - Path aliases (@inkweld/*, @services/*, @components/*, etc.)
 * - Angular JIT compilation
 * - Proper test environment setup
 *
 * Running `npx vitest` directly will fail with import resolution errors.
 * Always use: npm test
 */

import 'fake-indexeddb/auto';
import '@angular/compiler'; // Required for JIT compilation in tests

import { afterEach, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Fix for Angular vitest-mock-patch + Vitest 4.x stack-trace overflow
// ---------------------------------------------------------------------------
// Angular's vitest-mock-patch wraps vi.mock/vi.doMock with an extra stack
// frame.  Vitest 4.x's getImporter() uses createSimpleStackTrace with
// stackTraceLimit: 5, which isn't enough with the extra frame — causing
// parseSingleStack to receive undefined and crash with:
//   "Cannot read properties of undefined (reading 'trim')"
//
// Fix: intercept Error.stackTraceLimit so it never goes below 10, giving
// enough room for the Angular wrapper frame.  The interceptor is transparent
// to all other code and is removed after all vi.mock/vi.doMock calls.
// ---------------------------------------------------------------------------
let _stackTraceLimit = Error.stackTraceLimit;
const MIN_STACK_TRACE_LIMIT = 10;

Object.defineProperty(Error, 'stackTraceLimit', {
  get() {
    return _stackTraceLimit;
  },
  set(value: number) {
    _stackTraceLimit = Math.max(value, MIN_STACK_TRACE_LIMIT);
  },
  configurable: true,
});

// Mock @myriaddreamin/typst.ts globally BEFORE any imports that might use it
// This is needed for non-isolated test mode where module cache is shared.
//
// With `isolate: false` this setup file runs again before EVERY spec file in
// a worker, and each run re-creates the mocked typst modules — but modules
// that already imported them (e.g. `pdf-generator.service.ts`, loaded by an
// earlier spec) keep the object they captured first. If each run built new
// mock objects, a later spec patching `$typst.pdf` would patch a different
// object from the one the service calls, and assertions on the calls would
// see none (order-dependent failures). So the mocks are created once per
// worker and shared through `globalThis`: every run, every mock factory and
// every importer then sees the same objects.
function createTypstMocks() {
  return {
    global: {
      setCompilerInitOptions: vi.fn().mockReturnValue(undefined),
      setRendererInitOptions: vi.fn().mockReturnValue(undefined),
      pdf: vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3])),
      mapShadow: vi.fn().mockResolvedValue(undefined),
      // `use(...providers)` is called from PdfGeneratorService.initTypst() to
      // preload bundled fonts. The real signature accepts variadic providers
      // and returns void; the mock just no-ops.
      use: vi.fn().mockReturnValue(undefined),
    },
    // `TypstSnippet` is the class whose static helpers (preloadFonts,
    // preloadFontFromUrl, etc.) build provider objects passed to
    // `$typst.use()`. Tests don't need them to do anything real — they just
    // need to exist as callables that return *something* (we pass a token
    // through).
    snippet: {
      preloadFonts: vi.fn().mockReturnValue({}),
      preloadFontFromUrl: vi.fn().mockReturnValue({}),
      preloadFontData: vi.fn().mockReturnValue({}),
      preloadFontAssets: vi.fn().mockReturnValue({}),
      disableDefaultFontAssets: vi.fn().mockReturnValue({}),
    },
  };
}

const typstMockHolder = globalThis as typeof globalThis & {
  __inkweldTypstMocks?: ReturnType<typeof createTypstMocks>;
};
typstMockHolder.__inkweldTypstMocks ??= createTypstMocks();
const mockTypstGlobal = typstMockHolder.__inkweldTypstMocks.global;
const mockTypstSnippet = typstMockHolder.__inkweldTypstMocks.snippet;

vi.mock('@myriaddreamin/typst.ts', () => {
  const mockCompiler = {
    init: vi.fn().mockResolvedValue(undefined),
    pdf: vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3])),
    addSource: vi.fn().mockResolvedValue(undefined),
    mapShadow: vi.fn().mockResolvedValue(undefined),
  };
  const mockRenderer = {
    init: vi.fn().mockResolvedValue(undefined),
  };
  return {
    $typst: mockTypstGlobal,
    createTypstCompiler: vi.fn().mockResolvedValue(mockCompiler),
    createTypstRenderer: vi.fn().mockReturnValue(mockRenderer),
  };
});

vi.mock('@myriaddreamin/typst.ts/contrib/snippet', () => ({
  $typst: mockTypstGlobal,
  TypstSnippet: mockTypstSnippet,
}));

import { getTestBed } from '@angular/core/testing';
import {
  BrowserTestingModule,
  platformBrowserTesting,
} from '@angular/platform-browser/testing';

// Initialize Angular testing environment for zoneless mode
// Only initialize if not already initialized (prevents errors in watch mode)
if (!getTestBed().platform) {
  getTestBed().initTestEnvironment(
    BrowserTestingModule,
    platformBrowserTesting(),
    {
      errorOnUnknownElements: true,
      errorOnUnknownProperties: true,
    }
  );
}

// Keep jsdom's frame loop off fake timers. Removing or disabling an element
// makes jsdom schedule a focus fix-up on its frame loop, a `setInterval` it
// starts only when none is running. Started while a test had faked
// `setInterval`, that loop died with the fake clock, jsdom still counted it as
// running, and no requestAnimationFrame callback fired again in the worker: a
// later spec file waiting for a frame timed out.
const jsdomWindow = (
  globalThis as unknown as {
    jsdom?: { window: { _requestFocusFixup?: FocusFixupRequest } };
  }
).jsdom?.window;
type FocusFixupRequest = (() => void) & { skipsFakeTimers?: true };
const requestFocusFixup = jsdomWindow?._requestFocusFixup;
if (jsdomWindow && requestFocusFixup && !requestFocusFixup.skipsFakeTimers) {
  jsdomWindow._requestFocusFixup = Object.assign(
    () => {
      if (!vi.isFakeTimers()) requestFocusFixup();
    },
    { skipsFakeTimers: true as const }
  );
}

// Clean up after each test to prevent state leakage
// ---------------------------------------------------------------------------
// Filter known benign test-environment warnings from console output
// ---------------------------------------------------------------------------
// Some root-level services (e.g. SystemConfigService) fire HTTP requests on
// construction and log a console.warn when those requests fail in the test
// environment (no backend running).  These warnings are expected and carry no
// signal — they only clutter the test output.  We suppress the specific
// patterns here rather than silencing console.warn entirely, so genuine
// unexpected warnings remain visible.
// ---------------------------------------------------------------------------
const SUPPRESSED_WARN_PATTERNS: RegExp[] = [
  // SystemConfigService: HTTP call to /api/v1/config/features always fails in
  // tests because no backend is running.
  /\[SystemConfig\] Failed to load system features/,
];

const _originalWarn = console.warn.bind(console);
console.warn = (...args: unknown[]) => {
  const message = typeof args[0] === 'string' ? args[0] : '';
  if (SUPPRESSED_WARN_PATTERNS.some(re => re.test(message))) return;
  _originalWarn(...args);
};

// Note: Individual test files should handle their own cleanup in afterEach
// This global cleanup runs last and ensures TestBed is reset

afterEach(async () => {
  // Restore any globals stubbed by test files (e.g., indexedDB, fetch)
  // This prevents cross-test contamination with isolate: false
  vi.unstubAllGlobals();

  // Undo window.location replacements made with Object.defineProperty
  if (globalThis.location !== baselineLocation) {
    Object.defineProperty(globalThis, 'location', {
      writable: true,
      value: baselineLocation,
    });
  }
  resetBaselineLocation();

  // Undo navigator.onLine values set with Object.defineProperty, so jsdom's
  // getter (always online) is back. A spec file that left it false made the
  // next file in its worker run offline (cover-sync then skipped every sync).
  if ('value' in (Object.getOwnPropertyDescriptor(navigator, 'onLine') ?? {})) {
    delete (navigator as { onLine?: boolean }).onLine;
  }

  // Ensure fake timers are restored so subsequent tests aren't affected
  vi.useRealTimers();

  // Use destroyAfterEach instead of resetTestingModule for better cleanup
  try {
    getTestBed().resetTestingModule();
  } catch {
    // Ignore errors if TestBed was already reset
  }

  // Let Node's timer phase run before the next test. Vitest moves from one
  // test to the next on promise callbacks alone, so a run of synchronous tests
  // never reaches it, and every pending setTimeout and jsdom
  // requestAnimationFrame callback (jsdom runs those from a setInterval) keeps
  // what it closes over alive. Material components queue such callbacks on
  // every render (MatFormField's notched outline holds its label element in
  // one, the form field and expansion panel hold themselves in animation
  // timers), so each test's destroyed component tree stayed in memory: ~15 MB
  // per test in publish-plan-tab.component.spec.ts, which ran out of Node's
  // default heap.
  await new Promise<void>(resolve => setTimeout(resolve));
});

// Mock nanoid
vi.mock('nanoid', () => {
  let counter = 0;
  return {
    nanoid: () => `test-id-${counter++}`,
  };
});

// Only mock the side-effect packages (network/storage), not pure logic libraries
// Yjs core, ProseMirror, and y-prosemirror are pure JS/TS and work fine in tests

// Mock y-indexeddb with complete interface for non-isolated test mode
vi.mock('y-indexeddb', () => {
  return {
    IndexeddbPersistence: class IndexeddbPersistence {
      whenSynced = Promise.resolve();
      synced = true;
      private readonly _custom = new Map<string, unknown>();
      private readonly _listeners = new Map<
        string,
        Set<(...args: any[]) => void>
      >();

      constructor(
        readonly name: string,
        readonly doc: unknown
      ) {}

      get _db(): Promise<unknown> {
        return Promise.resolve({});
      }

      on(event: string, callback: (...args: any[]) => void): void {
        if (!this._listeners.has(event)) {
          this._listeners.set(event, new Set());
        }
        this._listeners.get(event)!.add(callback);
        // If already synced, immediately call synced handler
        if (event === 'synced' && this.synced) {
          queueMicrotask(() => callback());
        }
      }

      off(event: string, callback: (...args: any[]) => void): void {
        this._listeners.get(event)?.delete(callback);
      }

      get(key: string): Promise<unknown> {
        return Promise.resolve(this._custom.get(key));
      }

      set(key: string, value: unknown): Promise<unknown> {
        this._custom.set(key, value);
        return Promise.resolve(value);
      }

      destroy() {
        this._listeners.clear();
        return Promise.resolve();
      }
    },
    storeState: () => Promise.resolve(),
    fetchUpdates: () => Promise.resolve(),
    clearDocument: () => Promise.resolve(),
  };
});

// Mock y-websocket with complete interface for non-isolated test mode
vi.mock('y-websocket', () => {
  return {
    WebsocketProvider: class WebsocketProvider {
      ws: { onmessage: null; send: () => {} } | null = null;
      awareness = {
        setLocalState: () => {},
        setLocalStateField: () => {},
        getStates: () => new Map(),
        clientID: 123,
      };
      private readonly _listeners = new Map<
        string,
        Set<(...args: any[]) => void>
      >();

      on(event: string, callback: (...args: any[]) => void): void {
        if (!this._listeners.has(event)) {
          this._listeners.set(event, new Set());
        }
        this._listeners.get(event)!.add(callback);
      }

      off(event: string, callback: (...args: any[]) => void): void {
        this._listeners.get(event)?.delete(callback);
      }

      connect(): void {
        this.ws = { onmessage: null, send: () => ({}) };
      }

      disconnect(): void {
        this.ws = null;
      }

      destroy(): void {
        this._listeners.clear();
        this.ws = null;
      }
    },
  };
});

// Mock prosemirror-commands for components that use it
vi.mock('prosemirror-commands', async importOriginal => ({
  ...(await importOriginal<typeof import('prosemirror-commands')>()),
  toggleMark:
    () =>
    (_state: unknown, dispatch?: (tr: unknown) => void): boolean => {
      if (dispatch) dispatch({});
      return true;
    },
}));

// Mock prosemirror-history for editor-toolbar
vi.mock('prosemirror-history', () => ({
  undo: (_state: unknown, dispatch?: (tr: unknown) => void): boolean => {
    if (dispatch) dispatch({});
    return true;
  },
  redo: (_state: unknown, dispatch?: (tr: unknown) => void): boolean => {
    if (dispatch) dispatch({});
    return true;
  },
}));

// Mock @bobbyquantum/ngx-editor globally to avoid intermittent vi.mock failures
// from Angular's vitest-mock-patch with isolate: false. Individual specs used to
// mock this per-file, but the hoisted vi.mock races with the shared module cache.
vi.mock('@bobbyquantum/ngx-editor', () => {
  const { Subject } = require('rxjs');

  const createMockMark = (name: string) => ({
    name,
    isInSet: () => false,
    create: () => ({ type: { name } }),
  });

  const mockSchema = {
    marks: {
      strong: createMockMark('strong'),
      em: createMockMark('em'),
      u: createMockMark('u'),
      s: createMockMark('s'),
      link: createMockMark('link'),
    },
    nodes: {
      ordered_list: { name: 'ordered_list' },
      bullet_list: { name: 'bullet_list' },
      list_item: { name: 'list_item' },
      heading: { name: 'heading' },
      blockquote: { name: 'blockquote' },
      paragraph: { name: 'paragraph' },
    },
  };

  class MockEditor {
    constructor(public options?: unknown) {}
    view = {
      state: {
        plugins: [],
        doc: {
          textBetween: () => '',
          content: { size: 0 },
          nodeSize: 0,
          rangeHasMark: () => false,
          // The toolbar reads the selection on a timer, so a slow test
          // that renders it needs this too
          nodesBetween: () => {},
        },
        selection: {
          from: 0,
          to: 0,
          $from: { pos: 0, depth: -1, marks: () => [] },
          empty: true,
          ranges: [],
        },
        reconfigure: () => ({}),
        schema: mockSchema,
        storedMarks: null,
        tr: {
          addMark: () => ({}),
          removeMark: () => ({}),
        },
      },
      updateState: () => {},
      dispatch: () => {},
      focus: () => {},
      coordsAtPos: () => ({ left: 0, top: 0, right: 0, bottom: 0 }),
      hasFocus: () => false,
    };
    update = new Subject();
    destroy = () => {};
  }

  return {
    Editor: MockEditor,
    Toolbar: Array,
    NgxEditorModule: Object,
    NgxEditorComponent: Object,
    NgxEditorMenuComponent: Object,
    NgxEditorFloatingMenuComponent: Object,
    NgxEditorService: Object,
    ImageViewComponent: Object,
    DEFAULT_TOOLBAR: [],
    TOOLBAR_FULL: [],
    TOOLBAR_MINIMAL: [],
    Validators: {},
    emptyDoc: () => {},
    getKeyboardShortcuts: () => {},
    parseContent: () => {},
    toDoc: () => {},
    toHTML: () => {},
    NGX_EDITOR_CONFIG_TOKEN: Symbol('NGX_EDITOR_CONFIG_TOKEN'),
    provideMyServiceOptions: () => {},
  };
});

// NOTE: prosemirror-tables is deliberately NOT mocked.
//
// `vi.mock()` from this setup file does not reliably apply to it — under
// coverage instrumentation the real module is loaded regardless, which made
// specs pass locally and fail in CI. The real implementation is safe in unit
// tests instead: every table command bails out via `isInTable()` (or an
// equivalent guard) when the selection is not inside a table, which is the
// case for the mock editor views the specs build. Mock selections must
// therefore expose `$head` and `$anchor`, and mock schemas a `cached` object,
// because that is what the real commands read.

// Mock prosemirror-schema-list for list operations (wrapInList, liftListItem, etc.)
vi.mock('prosemirror-schema-list', () => ({
  wrapInList:
    () =>
    (_state: unknown, dispatch?: (tr: unknown) => void): boolean => {
      if (dispatch) dispatch({});
      return true;
    },
  liftListItem:
    () =>
    (_state: unknown, dispatch?: (tr: unknown) => void): boolean => {
      if (dispatch) dispatch({});
      return true;
    },
  sinkListItem:
    () =>
    (_state: unknown, dispatch?: (tr: unknown) => void): boolean => {
      if (dispatch) dispatch({});
      return true;
    },
  splitListItem:
    () =>
    (_state: unknown, dispatch?: (tr: unknown) => void): boolean => {
      if (dispatch) dispatch({});
      return true;
    },
}));

// ---------------------------------------------------------------------------
// Restore normal Error.stackTraceLimit behavior now that all vi.mock calls
// in this setup file are done.  Test files that call vi.mock for third-party
// packages also benefit because the interceptor stays active, but we leave
// it in place intentionally — removing it would re-expose the bug if any
// spec file calls vi.mock for a non-relative package.
// ---------------------------------------------------------------------------
// (intentionally kept active — see comment above)

// Mock File.arrayBuffer for jsdom (only if not already defined).
// jsdom provides Blob#arrayBuffer; reuse it for File which extends Blob.
if (!File.prototype.arrayBuffer) {
  Object.defineProperty(File.prototype, 'arrayBuffer', {
    value: function () {
      return Blob.prototype.arrayBuffer.call(this);
    },
  });
}

// Mock Blob.text for jsdom (only if not already defined)
if (!Blob.prototype.text) {
  Object.defineProperty(Blob.prototype, 'text', {
    value: function () {
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsText(this); // NOSONAR — this IS the Blob.text() polyfill, FileReader is the only option here
      });
    },
  });
}

// Mock URL.createObjectURL and URL.revokeObjectURL for jsdom environment
(globalThis as any).URL.createObjectURL = vi.fn(() => 'blob:mock-url');
(globalThis as any).URL.revokeObjectURL = vi.fn();

// Note: JSZip (@progress/jszip-esm) is NOT mocked globally.
// All test files use the real JSZip, which works fine in the test environment.
// Avoid vi.mock('@progress/jszip-esm') — it intermittently fails with
// "Cannot read properties of undefined (reading 'trim')" in Angular's
// vitest-mock-patch when isolate: false shares module cache across files.

// Mock localStorage for jsdom environment
const localStorageMock = (() => {
  let store: Record<string, string> = {};

  return {
    getItem: (key: string) => store[key] || null,
    setItem: (key: string, value: string) => {
      store[key] = value.toString();
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      store = {};
    },
    get length() {
      return Object.keys(store).length;
    },
    key: (index: number) => {
      const keys = Object.keys(store);
      return keys[index] || null;
    },
  };
})();

Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
  writable: true,
});

Object.defineProperty(globalThis, 'sessionStorage', {
  value: localStorageMock,
  writable: true,
});

// ---------------------------------------------------------------------------
// Suppress noisy console output during tests
// ---------------------------------------------------------------------------
// Many source files use raw console.log/debug/info instead of LoggerService.
// Migrating ~150+ calls is a separate effort; for now, silence them globally
// so test output stays clean.  console.warn and console.error are kept visible
// because they tend to surface real issues.
//
// Uses plain no-op replacement (not vi.spyOn) so that vi.restoreAllMocks()
// in individual spec files doesn't re-enable the noise.
// ---------------------------------------------------------------------------
const noop = () => {};
console.log = noop;
console.debug = noop;
console.info = noop;

// Mock matchMedia for Angular CDK BreakpointObserver
// This is required for components using BreakpointObserver (dialogs, responsive components)
// Uses plain functions (not vi.fn()) so vi.restoreAllMocks() doesn't clear them
Object.defineProperty(globalThis, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {}, // deprecated
    removeListener: () => {}, // deprecated
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
});

// Mock window.location.reload for tests that trigger page reloads
// (e.g., connection-settings component after server mode switch)
// Uses plain functions so vi.restoreAllMocks() doesn't clear them
Object.defineProperty(globalThis, 'location', {
  writable: true,
  value: {
    ...globalThis.location,
    reload: () => {},
    href: globalThis.location?.href || 'http://localhost/',
    origin: globalThis.location?.origin || 'http://localhost',
    pathname: globalThis.location?.pathname || '/',
    search: globalThis.location?.search || '',
    hash: globalThis.location?.hash || '',
  },
});

// Specs replace window.location with plain objects (e.g. `{ href: '' }`) to
// observe navigations, and not all of them put it back. With isolate: false
// that leaked object (no protocol/origin) reaches every later spec in the
// worker, so the global afterEach restores this baseline.
const baselineLocation = globalThis.location;

// The baseline is a plain object, so a spec writing `location.href = …` (or
// code under test navigating with it) changes the baseline itself. Reset its
// fields after each test too.
const baselineLocationFields = { ...baselineLocation };
function resetBaselineLocation(): void {
  const target = baselineLocation as unknown as Record<string, unknown>;
  for (const key of Object.keys(target)) {
    if (!(key in baselineLocationFields)) delete target[key];
  }
  Object.assign(target, baselineLocationFields);
}
