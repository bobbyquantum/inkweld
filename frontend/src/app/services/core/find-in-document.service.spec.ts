import { TestBed } from '@angular/core/testing';
import { type Editor } from '@bobbyquantum/ngx-editor';
import { Schema } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { createFindPlugin } from '../../components/find-in-document/find-plugin';
import { FindInDocumentService } from './find-in-document.service';
import { LoggerService } from './logger.service';

// Basic schema for tests
const testSchema = new Schema({
  nodes: {
    doc: {
      content: 'paragraph+',
    },
    paragraph: {
      content: 'text*',
      group: 'block',
      parseDOM: [{ tag: 'p' }],
      toDOM() {
        return ['p', 0];
      },
    },
    text: {
      group: 'inline',
    },
  },
  marks: {},
});

describe('FindInDocumentService', () => {
  let service: FindInDocumentService;
  let mockLogger: Partial<LoggerService>;

  beforeEach(() => {
    mockLogger = {
      debug: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        FindInDocumentService,
        { provide: LoggerService, useValue: mockLogger },
      ],
    });

    service = TestBed.inject(FindInDocumentService);
  });

  describe('open/close', () => {
    it('should open the find bar', () => {
      // Create a mock editor with view
      const mockView = createMockEditorView();
      const mockEditor = { view: mockView } as unknown as Editor;
      service.setEditor(mockEditor);

      service.open();
      expect(service.isOpen()).toBe(true);
    });

    it('should warn when opening without editor', () => {
      service.open();
      expect(mockLogger.warn).toHaveBeenCalled();
      expect(service.isOpen()).toBe(false);
    });

    it('should close the find bar', () => {
      const mockView = createMockEditorView();
      const mockEditor = { view: mockView } as unknown as Editor;
      service.setEditor(mockEditor);

      service.open();
      service.search('test');
      service.close();

      expect(service.isOpen()).toBe(false);
      expect(service.query()).toBe('');
    });

    it('should close when editor is set to null', () => {
      const mockView = createMockEditorView();
      const mockEditor = { view: mockView } as unknown as Editor;
      service.setEditor(mockEditor);
      service.open();

      service.setEditor(null);

      expect(service.isOpen()).toBe(false);
    });

    it('should end the search when another editor comes in front', () => {
      const first = createMockEditorView('test test');
      service.setEditor({ view: first } as unknown as Editor);
      service.open();
      service.search('test');
      expect(first.dom.querySelectorAll('.find-match')).toHaveLength(2);

      const second = createMockEditorView('test');
      service.setEditor({ view: second } as unknown as Editor);

      expect(service.isOpen()).toBe(false);
      expect(service.matchCount()).toBe(0);
      expect(first.dom.querySelectorAll('.find-match')).toHaveLength(0);
    });

    it('should keep the search when the same editor registers again', () => {
      const editor = {
        view: createMockEditorView('test'),
      } as unknown as Editor;
      service.setEditor(editor);
      service.open();
      service.search('test');

      service.setEditor(editor);

      expect(service.isOpen()).toBe(true);
      expect(service.matchCount()).toBe(1);
    });

    it('should let go of the editor it has, but of no other', () => {
      const editor = { view: createMockEditorView() } as unknown as Editor;
      service.setEditor(editor);
      service.open();

      service.releaseEditor({
        view: createMockEditorView(),
      } as unknown as Editor);
      expect(service.isOpen()).toBe(true);

      service.releaseEditor(editor);
      expect(service.isOpen()).toBe(false);
      service.open();
      expect(service.isOpen()).toBe(false);
    });

    it('should let go of an editor that is gone already', () => {
      const view = createMockEditorView('test');
      const editor = { view } as unknown as Editor;
      service.setEditor(editor);
      service.open();
      service.search('test');
      view.destroy();

      service.releaseEditor(editor);

      expect(service.isOpen()).toBe(false);
    });
  });

  it('offers replacing once the document becomes editable', () => {
    const view = { editable: false, dispatch: vi.fn() };
    service.setEditor({ view } as unknown as Editor);
    service.open();
    expect(service.canReplace()).toBe(false);

    view.editable = true;
    service.refreshEditable();
    expect(service.canReplace()).toBe(true);
  });

  describe('search', () => {
    it('should update query signal', () => {
      const mockView = createMockEditorView();
      const mockEditor = { view: mockView } as unknown as Editor;
      service.setEditor(mockEditor);

      service.search('test');

      expect(service.query()).toBe('test');
    });

    it('should update match count from plugin state', () => {
      const mockView = createMockEditorView('test test test');
      const mockEditor = { view: mockView } as unknown as Editor;
      service.setEditor(mockEditor);

      service.search('test');

      expect(service.matchCount()).toBe(3);
      expect(service.currentMatchNumber()).toBe(1);
    });
  });

  describe('navigation', () => {
    it('should navigate to next match', () => {
      const mockView = createMockEditorView('test test test');
      const mockEditor = { view: mockView } as unknown as Editor;
      service.setEditor(mockEditor);
      service.search('test');

      service.nextMatch();

      expect(service.currentMatchNumber()).toBe(2);
    });

    it('should navigate to previous match', () => {
      const mockView = createMockEditorView('test test test');
      const mockEditor = { view: mockView } as unknown as Editor;
      service.setEditor(mockEditor);
      service.search('test');
      service.nextMatch(); // Go to 2

      service.previousMatch();

      expect(service.currentMatchNumber()).toBe(1);
    });
  });

  describe('case sensitivity', () => {
    it('should toggle case sensitivity', () => {
      const mockView = createMockEditorView('Test TEST test');
      const mockEditor = { view: mockView } as unknown as Editor;
      service.setEditor(mockEditor);
      service.search('test');

      expect(service.matchCount()).toBe(3); // Case insensitive

      service.toggleCaseSensitive();

      expect(service.caseSensitive()).toBe(true);
      expect(service.matchCount()).toBe(1); // Only lowercase 'test'
    });
  });

  describe('getPluginState', () => {
    it('should return undefined when no editor is set', () => {
      expect(service.getPluginState()).toBeUndefined();
    });

    it('should return plugin state when editor is set', () => {
      const mockView = createMockEditorView('test text');
      const mockEditor = { view: mockView } as unknown as Editor;
      service.setEditor(mockEditor);
      service.search('test');

      const state = service.getPluginState();
      expect(state).toBeDefined();
      expect(state?.query).toBe('test');
    });
  });

  describe('replace mode', () => {
    it('should toggle replace mode off', () => {
      service.toggleReplaceMode(); // on
      service.toggleReplaceMode(); // off
      expect(service.isReplaceMode()).toBe(false);
      expect(mockLogger.debug).toHaveBeenCalledWith(
        'FindInDocumentService',
        'Replace mode disabled'
      );
    });

    it('should reset replace mode on close', () => {
      const mockView = createMockEditorView();
      const mockEditor = { view: mockView } as unknown as Editor;
      service.setEditor(mockEditor);

      service.toggleReplaceMode();
      service.setReplacementText('replacement');
      expect(service.isReplaceMode()).toBe(true);
      expect(service.replacementText()).toBe('replacement');

      service.close();
      expect(service.isReplaceMode()).toBe(false);
      expect(service.replacementText()).toBe('');
    });
  });

  describe('replace', () => {
    it('should return false when no editor is set', () => {
      expect(service.replace()).toBe(false);
    });

    it('should return false when no matches exist', () => {
      const mockView = createMockEditorView('hello world');
      const mockEditor = { view: mockView } as unknown as Editor;
      service.setEditor(mockEditor);
      service.search('xyz'); // No matches

      expect(service.replace()).toBe(false);
    });
  });

  describe('replaceAll', () => {
    it('should return 0 when no editor is set', () => {
      expect(service.replaceAll()).toBe(0);
    });

    it('should return 0 when no matches exist', () => {
      const mockView = createMockEditorView('hello world');
      const mockEditor = { view: mockView } as unknown as Editor;
      service.setEditor(mockEditor);
      service.search('xyz'); // No matches

      expect(service.replaceAll()).toBe(0);
    });
  });
});

/**
 * Create a mock EditorView with the find plugin installed
 */
function createMockEditorView(text = ''): EditorView {
  const container = document.createElement('div');
  document.body.appendChild(container);

  const doc = testSchema.nodeFromJSON({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: text
          ? [
              {
                type: 'text',
                text,
              },
            ]
          : [],
      },
    ],
  });

  const plugin = createFindPlugin();
  const editorState = EditorState.create({
    doc,
    schema: testSchema,
    plugins: [plugin],
  });

  return new EditorView(container, {
    state: editorState,
  });
}
