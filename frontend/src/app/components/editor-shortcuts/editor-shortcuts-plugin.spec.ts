import { Schema } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it, vi } from 'vitest';

import editorEn from '../../../../public/assets/i18n/en/editor.json';
import {
  displayOnlyShortcutKey,
  EDITOR_DISPLAY_ONLY_SHORTCUTS,
  EDITOR_SHORTCUT_KEYS,
  EDITOR_SHORTCUTS,
  editorShortcutLabelKey,
} from './editor-shortcut-definitions';
import {
  buildEditorKeyBindings,
  createKeyboardShortcutsPlugin,
} from './editor-shortcuts-plugin';

// Create a minimal schema for testing with toDOM specs
const testSchema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: {
      group: 'block',
      content: 'inline*',
      toDOM: () => ['p', 0],
      parseDOM: [{ tag: 'p' }],
    },
    heading: {
      attrs: { level: { default: 1 } },
      content: 'inline*',
      group: 'block',
      defining: true,
      toDOM: node => ['h' + (node.attrs['level'] as number), 0],
      parseDOM: [
        { tag: 'h1', attrs: { level: 1 } },
        { tag: 'h2', attrs: { level: 2 } },
        { tag: 'h3', attrs: { level: 3 } },
        { tag: 'h4', attrs: { level: 4 } },
        { tag: 'h5', attrs: { level: 5 } },
        { tag: 'h6', attrs: { level: 6 } },
      ],
    },
    blockquote: {
      content: 'block+',
      group: 'block',
      defining: true,
      toDOM: () => ['blockquote', 0],
      parseDOM: [{ tag: 'blockquote' }],
    },
    horizontal_rule: {
      group: 'block',
      toDOM: () => ['hr'],
      parseDOM: [{ tag: 'hr' }],
    },
    bullet_list: {
      content: 'list_item+',
      group: 'block',
      toDOM: () => ['ul', 0],
      parseDOM: [{ tag: 'ul' }],
    },
    ordered_list: {
      content: 'list_item+',
      group: 'block',
      toDOM: () => ['ol', 0],
      parseDOM: [{ tag: 'ol' }],
    },
    list_item: {
      content: 'paragraph block*',
      defining: true,
      toDOM: () => ['li', 0],
      parseDOM: [{ tag: 'li' }],
    },
    text: { group: 'inline' },
  },
  marks: {
    strong: {
      toDOM: () => ['strong', 0],
      parseDOM: [{ tag: 'strong' }],
    },
    em: {
      toDOM: () => ['em', 0],
      parseDOM: [{ tag: 'em' }],
    },
    u: {
      toDOM: () => ['u', 0],
      parseDOM: [{ tag: 'u' }],
    },
    s: {
      toDOM: () => ['s', 0],
      parseDOM: [{ tag: 's' }],
    },
    code: {
      toDOM: () => ['code', 0],
      parseDOM: [{ tag: 'code' }],
    },
    link: {
      attrs: { href: { default: '' } },
      toDOM: node => ['a', { href: node.attrs['href'] as string }, 0],
      parseDOM: [
        {
          tag: 'a[href]',
          getAttrs: (dom: HTMLElement) => ({ href: dom.getAttribute('href') }),
        },
      ],
    },
  },
});

describe('createKeyboardShortcutsPlugin', () => {
  it('should register keymap bindings for formatting shortcuts', () => {
    const plugin = createKeyboardShortcutsPlugin(testSchema);
    // The plugin spec should have props with handleKeyDown
    expect(plugin.spec.props).toBeDefined();
    expect(plugin.spec.props?.handleKeyDown).toBeDefined();
  });

  it('should work with a schema missing optional nodes', () => {
    // Create a minimal schema without optional nodes
    const minimalSchema = new Schema({
      nodes: {
        doc: { content: 'block+' },
        paragraph: {
          group: 'block',
          content: 'inline*',
          toDOM: () => ['p', 0],
        },
        text: { group: 'inline' },
      },
      marks: {
        strong: { toDOM: () => ['strong', 0] },
        em: { toDOM: () => ['em', 0] },
      },
    });

    const plugin = createKeyboardShortcutsPlugin(minimalSchema);

    // Create state and verify it works
    const state = EditorState.create({
      schema: minimalSchema,
      plugins: [plugin],
    });
    expect(state.plugins).toHaveLength(1);

    const bindings = buildEditorKeyBindings(minimalSchema);
    expect(bindings['Mod-1'](state)).toBe(false);
    expect(bindings['Mod-Shift-8'](state)).toBe(false);
  });
});

/** The keys the editor bound before its shortcuts moved to shared definitions. */
const KEYS_BOUND_WITHOUT_CALLBACKS = [
  'Mod-b',
  'Mod-i',
  'Mod-u',
  'Mod-Shift-x',
  'Mod-e',
  'Mod-1',
  'Mod-2',
  'Mod-3',
  'Mod-4',
  'Mod-5',
  'Mod-6',
  'Mod-0',
  'Mod-Shift-7',
  'Mod-Shift-8',
  'Mod-Shift-9',
  'Mod-Shift-h',
  'Mod-\\',
];
const CALLBACK_KEYS = ['Mod-k', 'Mod-f', 'Mod-Shift-i', 'Mod-Alt-m'];

describe('buildEditorKeyBindings', () => {
  it('should bind the same keys as before without callbacks', () => {
    const bindings = buildEditorKeyBindings(testSchema);
    expect(Object.keys(bindings).sort()).toEqual(
      [...KEYS_BOUND_WITHOUT_CALLBACKS].sort()
    );
  });

  it('should bind the callback keys when their callbacks are given', () => {
    const options = {
      onInsertLink: vi.fn(),
      onOpenFind: vi.fn(),
      onInsertImage: vi.fn(),
      onAddComment: vi.fn(),
    };
    const bindings = buildEditorKeyBindings(testSchema, options);
    expect(Object.keys(bindings).sort()).toEqual(
      [...KEYS_BOUND_WITHOUT_CALLBACKS, ...CALLBACK_KEYS].sort()
    );

    const state = EditorState.create({ schema: testSchema });
    expect(bindings['Mod-k'](state)).toBe(true);
    expect(bindings['Mod-f'](state)).toBe(true);
    expect(bindings['Mod-Shift-i'](state)).toBe(true);
    expect(bindings['Mod-Alt-m'](state)).toBe(true);
    expect(options.onInsertLink).toHaveBeenCalledOnce();
    expect(options.onOpenFind).toHaveBeenCalledOnce();
    expect(options.onInsertImage).toHaveBeenCalledOnce();
    expect(options.onAddComment).toHaveBeenCalledOnce();
  });

  it('should bind exactly the keys in EDITOR_SHORTCUTS when every callback is given', () => {
    const bindings = buildEditorKeyBindings(testSchema, {
      onInsertLink: vi.fn(),
      onOpenFind: vi.fn(),
      onInsertImage: vi.fn(),
      onAddComment: vi.fn(),
    });
    expect(new Set(Object.keys(bindings))).toEqual(
      new Set(EDITOR_SHORTCUTS.map(s => s.key))
    );
  });

  it('should not bind the display-only undo/redo keys (ngx-editor does)', () => {
    const bindings = buildEditorKeyBindings(testSchema, {
      onInsertLink: vi.fn(),
      onOpenFind: vi.fn(),
      onInsertImage: vi.fn(),
      onAddComment: vi.fn(),
    });
    for (const key of ['Mod-z', 'Mod-y', 'Mod-Shift-z']) {
      expect(bindings[key]).toBeUndefined();
    }
  });
});

describe('EDITOR_SHORTCUTS', () => {
  it('should have unique ids and keys', () => {
    const ids = EDITOR_SHORTCUTS.map(s => s.id);
    const keys = EDITOR_SHORTCUTS.map(s => s.key);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('should have an English label for every shortcut', () => {
    const labels = editorEn.shortcuts as Record<string, string>;
    for (const shortcut of EDITOR_SHORTCUTS) {
      expect(editorShortcutLabelKey(shortcut.id)).toBe(
        `editor.shortcuts.${shortcut.id}`
      );
      expect(labels[shortcut.id]).toBeTruthy();
    }
  });

  it('should list every key the editor handles in EDITOR_SHORTCUT_KEYS', () => {
    for (const shortcut of EDITOR_SHORTCUTS) {
      expect(EDITOR_SHORTCUT_KEYS.has(shortcut.key)).toBe(true);
    }
    for (const key of ['Mod-z', 'Mod-y', 'Mod-Shift-z']) {
      expect(EDITOR_SHORTCUT_KEYS.has(key)).toBe(true);
    }
  });
});

describe('EDITOR_DISPLAY_ONLY_SHORTCUTS', () => {
  it('should document undo and redo as ngx-editor binds them', () => {
    const [undo, redo] = EDITOR_DISPLAY_ONLY_SHORTCUTS;
    expect(displayOnlyShortcutKey(undo, false)).toBe('Mod-z');
    expect(displayOnlyShortcutKey(undo, true)).toBe('Mod-z');
    expect(displayOnlyShortcutKey(redo, false)).toBe('Mod-y');
    expect(displayOnlyShortcutKey(redo, true)).toBe('Mod-Shift-z');
  });

  it('should have an English label for each', () => {
    const labels = editorEn.shortcuts as Record<string, string>;
    for (const shortcut of EDITOR_DISPLAY_ONLY_SHORTCUTS) {
      expect(labels[shortcut.id]).toBeTruthy();
    }
  });
});
