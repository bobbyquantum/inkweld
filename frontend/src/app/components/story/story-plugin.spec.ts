import { type Node as PMNode, Slice } from 'prosemirror-model';
import { EditorState, NodeSelection, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ySyncPluginKey } from 'y-prosemirror';

import { extendedSchema as schema } from '../element-ref/extended-schema';
import { leaveStep, setStoryAttrs } from './story-commands';
import { type StoryViewHost } from './story-node-views';
import {
  createStoryPlugin,
  editingStoryBlock,
  refreshStoryBlocks,
  setEditingStoryBlock,
  storyDecorations,
  storyKeymap,
} from './story-plugin';

const text = (words: string) => (words ? schema.text(words) : null);
const p = (words = '') => schema.nodes['paragraph'].create(null, text(words));
const choice = (words = '', attrs = {}) =>
  schema.nodes['choice'].create(attrs, text(words));
const passage = (id: string, words = id) =>
  schema.nodes['passage'].create({ id }, text(words));
const step = (kind: string, attrs = {}) =>
  schema.nodes['story_step'].create({ kind, ...attrs });

describe('story plugin', () => {
  let view: EditorView;
  let place: HTMLElement;
  let suffix = '';
  const host = {
    label: vi.fn((key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${Object.values(params).join(' ')}` : key
    ),
    describeTarget: vi.fn((target: string) => ({
      text: `to ${target}${suffix}`,
      ...(target === 'gone' ? { problem: 'broken' } : {}),
    })),
    describeCondition: vi.fn((source: string) => ({ text: source })),
    describeEffects: vi.fn((source: string) => ({ text: source })),
    imageUrl: vi.fn(() => Promise.resolve('blob:sky')),
    onBlockClick: vi.fn(),
    onFollow: vi.fn(),
  } satisfies StoryViewHost;

  function open(blocks: PMNode[]): void {
    view = new EditorView(place, {
      state: EditorState.create({
        doc: schema.nodes['doc'].create(null, blocks),
        plugins: [createStoryPlugin(host)],
      }),
    });
  }

  const chips = (selector: string) =>
    Array.from(
      view.dom.querySelectorAll<HTMLElement>(`${selector} .story-chip`)
    ).map(chip => chip.lastElementChild?.textContent);

  beforeEach(() => {
    vi.clearAllMocks();
    suffix = '';
    place = document.createElement('div');
    document.body.appendChild(place);
  });

  afterEach(() => {
    view?.destroy();
    place.remove();
  });

  it('shows what a choice needs, changes and leads to', () => {
    open([
      choice('Go', { target: 'x', when: 'a', effects: 'b', once: 'true' }),
    ]);
    expect(chips('.story-choice')).toEqual([
      'onceChip',
      'ifCondition a',
      'b',
      'to x',
    ]);
    expect(
      view.dom.querySelector('.story-choice .story-block__words')?.textContent
    ).toBe('Go');
  });

  it('flags a broken link', () => {
    open([choice('Go', { target: 'gone' })]);
    const chip = view.dom.querySelector('.story-chip--problem');
    expect(chip?.getAttribute('title')).toBe('broken');
    expect(view.dom.querySelector('.story-block--problem')).not.toBeNull();
  });

  it.each([
    ['if', { when: 'a' }, 'ifStep a', false],
    ['if', {}, 'ifStep …', true],
    ['elseif', { when: 'a' }, 'elseifStep a', false],
    ['else', {}, 'elseStep', false],
    ['endif', {}, 'endifStep', false],
    ['set', { effects: 'x += 1' }, 'x += 1', false],
    ['set', {}, 'setStep', true],
    ['background', {}, 'backgroundClearStep', false],
    ['background', { src: 'media:sky' }, 'backgroundStep', false],
    ['jump', {}, 'titles.jump', true],
    ['jump', { target: '@end', label: 'Home' }, 'to @end: Home', false],
  ])('describes a %s step %o', (kind, attrs, expected, problem) => {
    open([step(kind, attrs), p()]);
    expect(chips('.story-step').at(-1)).toBe(expected);
    expect(!!view.dom.querySelector('.story-chip--problem')).toBe(problem);
  });

  it('shows the picture of a backdrop', async () => {
    open([step('background', { src: 'media:sky' }), p()]);
    await Promise.resolve();
    const picture = view.dom.querySelector('img');
    expect(picture?.getAttribute('src')).toBe('blob:sky');
    expect(picture?.hidden).toBe(false);
  });

  it('counts the ways to a passage as choices change', () => {
    open([choice('Go'), passage('a')]);
    expect(chips('.story-passage')).toEqual(['noWaysHere 0']);
    setStoryAttrs(0, { target: 'a' })(view.state, view.dispatch);
    expect(chips('.story-passage')).toEqual(['oneWayHere 1']);
  });

  it('flags two passages with one id', () => {
    open([passage('a'), passage('a', 'Again')]);
    expect(view.dom.querySelectorAll('.story-chip--problem')).toHaveLength(2);
  });

  it('draws blocks again when asked to', () => {
    open([choice('Go', { target: 'x' })]);
    suffix = '!';
    refreshStoryBlocks(view);
    expect(chips('.story-choice')).toEqual(['to x!']);
  });

  it('opens a block from its chips, unless read-only', () => {
    open([p('Hi'), choice('Go')]);
    const chip = view.dom.querySelector<HTMLElement>('.story-chip')!;
    chip.click();
    expect(host.onBlockClick).toHaveBeenCalledWith(
      expect.objectContaining({ pos: 4, view })
    );
    view.setProps({ editable: () => false });
    chip.click();
    expect(host.onBlockClick).toHaveBeenCalledTimes(1);
  });

  it('follows a choice here or to another chapter', () => {
    open([
      choice('Go', { target: 'a' }),
      choice('Away', { target: 'chapter:c2' }),
      choice('Stay'),
      passage('a'),
    ]);
    const arrows = Array.from(
      view.dom.querySelectorAll<HTMLButtonElement>('.story-block__follow')
    );
    expect(arrows.map(arrow => arrow.hidden)).toEqual([false, false, true]);
    // jsdom has no layout to scroll into view.
    view.setProps({ handleScrollToSelection: () => true });
    arrows[0].click();
    expect(view.state.selection.$from.index(0)).toBe(3);
    arrows[1].click();
    expect(host.onFollow).toHaveBeenCalledWith('chapter:c2');
  });

  it('keeps track of the block being edited', () => {
    open([p('Hi'), choice('Go'), p('Bye')]);
    setEditingStoryBlock(view, 4);
    expect(view.dom.querySelector('.is-editing')).not.toBeNull();
    setStoryAttrs(4, { target: '@end' })(view.state, view.dispatch);
    expect(editingStoryBlock(view.state)?.node.attrs['target']).toBe('@end');
    view.dispatch(view.state.tr.insert(0, p('Before')));
    expect(editingStoryBlock(view.state)?.pos).toBe(12);
    view.dispatch(view.state.tr.delete(10, 17));
    expect(editingStoryBlock(view.state)).toBeNull();
    setEditingStoryBlock(view, null);
  });

  describe('when a collaborator changes the document', () => {
    /** Replace everything at once, as y-prosemirror does. */
    const replaceAll = (...blocks: PMNode[]) => {
      const { tr, doc } = view.state;
      view.dispatch(
        tr
          .replaceWith(0, doc.content.size, blocks)
          .setMeta(ySyncPluginKey, { isChangeOrigin: true })
      );
    };
    const edited = () => editingStoryBlock(view.state)?.node.textContent;

    beforeEach(() => {
      open([p('One'), choice('Go'), choice('Stay'), p('Two')]);
      setEditingStoryBlock(view, 5);
      expect(edited()).toBe('Go');
    });

    it('follows the block being edited', () => {
      replaceAll(p('One more'), choice('Go'), choice('Stay'), p('Two'));
      expect(edited()).toBe('Go');
      replaceAll(p('One more'), choice('Go'), choice('Stay'), p('Two!'));
      expect(edited()).toBe('Go');
      replaceAll(p('One more'), choice('Go on'), choice('Stay'), p('Two!'));
      expect(edited()).toBe('Go on');
      replaceAll(p(), p(), choice('Go on'), choice('Stay'), p('Two!'));
      expect(edited()).toBe('Go on');
    });

    it('lets go of it when it is deleted', () => {
      replaceAll(p('One'), choice('Stay'), p('Two'));
      expect(edited()).toBeUndefined();
    });
  });

  it('shows a step it does not know, as something to delete', () => {
    open([step('goto', { target: 'x' })]);
    expect(chips('.story-step')).toEqual(['goto']);
    expect(view.dom.querySelector('.story-block--problem')).not.toBeNull();
  });

  it('keeps track of a step being edited', () => {
    open([step('set'), p()]);
    setEditingStoryBlock(view, 0);
    setStoryAttrs(0, { effects: 'x' })(view.state, view.dispatch);
    expect(editingStoryBlock(view.state)?.node.attrs['effects']).toBe('x');
  });

  it.each([{ ctrlKey: true }, { shiftKey: true }])(
    'keeps the name of a passage apart from the line above with %j',
    modifier => {
      open([p('Hi'), passage('a')]);
      const { tr, doc } = view.state;
      view.dispatch(tr.setSelection(TextSelection.create(doc, 5)));
      const event = new KeyboardEvent('keydown', {
        key: 'Backspace',
        ...modifier,
      });
      expect(
        view.someProp('handleKeyDown', handle => handle(view, event))
      ).toBe(true);
      expect(view.state.doc.childCount).toBe(2);
    }
  );

  it('leaves Ctrl+H alone except on a Mac, where it is Backspace', () => {
    expect(storyKeymap(false)['Ctrl-h']).toBeUndefined();
    expect(storyKeymap(true)['Ctrl-h']).toBe(storyKeymap(true)['Backspace']);
  });

  it('pastes words of a choice as words, not as the choice', () => {
    open([choice('Go up', { target: 'a' }), p()]);
    const words = view.state.doc.slice(1, 3);
    const pasted = view.someProp('transformPasted', transform =>
      transform(words, view, false)
    );
    expect(pasted?.content.firstChild?.isText).toBe(true);
  });

  describe('with a step selected', () => {
    beforeEach(() => {
      open([step('if'), step('endif')]);
      const { tr, doc } = view.state;
      view.dispatch(tr.setSelection(NodeSelection.create(doc, 0)));
    });

    const contents = () => {
      const out: string[] = [];
      view.state.doc.forEach(node =>
        out.push((node.attrs['kind'] as string) ?? node.textContent)
      );
      return out;
    };

    it('writes below it instead of in its place', () => {
      const typed = view.someProp('handleTextInput', handle =>
        handle(view, 0, 1, 'Hi', () => view.state.tr)
      );
      expect(typed).toBe(true);
      expect(contents()).toEqual(['if', 'Hi', 'endif']);
    });

    it('leaves typing elsewhere to the editor', () => {
      leaveStep(view.state, view.dispatch);
      const typed = view.someProp('handleTextInput', handle =>
        handle(view, 2, 2, 'Hi', () => view.state.tr)
      );
      expect(typed).toBeFalsy();
    });

    it('pastes below it', () => {
      const handled = view.someProp('handlePaste', handle =>
        handle(view, new Event('paste') as ClipboardEvent, Slice.empty, false)
      );
      // The cursor is there; the paste itself is the editor's.
      expect(handled).toBeFalsy();
      expect(contents()).toEqual(['if', '', 'endif']);
      expect(view.state.selection.$from.index(0)).toBe(1);
    });

    it('moves on with Shift and Enter', () => {
      const event = new KeyboardEvent('keydown', {
        key: 'Enter',
        shiftKey: true,
      });
      expect(
        view.someProp('handleKeyDown', handle => handle(view, event))
      ).toBe(true);
      expect(contents()).toEqual(['if', '', 'endif']);
    });

    it('makes room for words that are composed', () => {
      view.dom.dispatchEvent(new CompositionEvent('compositionstart'));
      expect(contents()).toEqual(['if', '', 'endif']);
    });
  });
});

describe('storyDecorations', () => {
  const classesOf = (blocks: PMNode[]) => {
    const doc = schema.nodes['doc'].create(null, blocks);
    const set = storyDecorations(doc);
    const out: string[] = [];
    doc.forEach((_node, pos) => {
      const found = set.find(pos, pos + 1).find(d => d.from === pos);
      const attrs = (
        found as unknown as { type?: { attrs?: { class?: string } } }
      )?.type?.attrs;
      out.push(attrs?.class ?? '');
    });
    return out;
  };

  it('indents what stands between if and endif', () => {
    expect(
      classesOf([
        step('if'),
        p('a'),
        step('else'),
        p('b'),
        step('endif'),
        p('c'),
      ])
    ).toEqual([
      '',
      'story-indent story-indent--1',
      '',
      'story-indent story-indent--1',
      '',
      '',
    ]);
  });

  it('marks the ends of a menu and what is still empty', () => {
    expect(classesOf([choice('a'), choice(), passage('x', '')])).toEqual([
      'story-choice--first',
      'story-choice--last is-empty',
      'is-empty',
    ]);
  });
});
