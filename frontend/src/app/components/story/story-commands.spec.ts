import { Fragment, type Node as PMNode, Slice } from 'prosemirror-model';
import {
  type Command,
  EditorState,
  NodeSelection,
  TextSelection,
} from 'prosemirror-state';
import { describe, expect, it } from 'vitest';

import { extendedSchema as schema } from '../element-ref/extended-schema';
import {
  addChoice,
  addElse,
  addIf,
  addPassage,
  addStep,
  backspaceInStory,
  branchToNewPassage,
  deleteInStory,
  deleteStoryBlock,
  enterInStory,
  goToPassage,
  leaveStep,
  newPassageId,
  openIfsAt,
  setStoryAttrs,
  storyOutline,
  withUniquePassages,
} from './story-commands';

const text = (words: string) => (words ? schema.text(words) : null);
const p = (words = '') => schema.nodes['paragraph'].create(null, text(words));
const choice = (words = '', attrs = {}) =>
  schema.nodes['choice'].create(attrs, text(words));
const passage = (id: string, words = id) =>
  schema.nodes['passage'].create({ id }, text(words));
const step = (kind: string, attrs = {}) =>
  schema.nodes['story_step'].create({ kind, ...attrs });

/** A state with the cursor at `offset` in block `index` (default: its end). */
function stateOf(blocks: PMNode[], index = 0, offset?: number): EditorState {
  const doc = schema.nodes['doc'].create(null, blocks);
  let pos = 0;
  for (let i = 0; i < index; i++) pos += doc.child(i).nodeSize;
  const at = pos + 1 + (offset ?? doc.child(index).content.size);
  return EditorState.create({
    doc,
    selection: TextSelection.create(doc, at),
  });
}

function run(state: EditorState, command: Command): EditorState {
  let next = state;
  expect(command(state, tr => (next = state.apply(tr)))).toBe(true);
  next.doc.check();
  return next;
}

/** Blocks as short strings: `choice:Go>there`, `passage#there:There`, `if`. */
function blocks(state: EditorState): string[] {
  const out: string[] = [];
  state.doc.forEach(node => {
    const words = node.textContent;
    const target = node.attrs['target'] ? `>${node.attrs['target']}` : '';
    if (node.type.name === 'passage') {
      out.push(`passage#${node.attrs['id']}:${words}`);
    } else if (node.type.name === 'story_step') {
      out.push(`${node.attrs['kind']}${target}`);
    } else {
      out.push(
        `${node.type.name === 'paragraph' ? 'p' : 'choice'}:${words}${target}`
      );
    }
  });
  return out;
}

/** The same state with the step at block `index` selected. */
function selecting(state: EditorState, index: number): EditorState {
  let pos = 0;
  for (let i = 0; i < index; i++) pos += state.doc.child(i).nodeSize;
  return state.apply(
    state.tr.setSelection(NodeSelection.create(state.doc, pos))
  );
}

const cursorBlock = (state: EditorState) => state.selection.$from.index(0);

describe('adding blocks', () => {
  it('adds a choice below the cursor, in place of an empty line', () => {
    expect(blocks(run(stateOf([p('Hi')]), addChoice))).toEqual([
      'p:Hi',
      'choice:',
    ]);
    expect(blocks(run(stateOf([p()]), addChoice))).toEqual(['choice:']);
  });

  it('does not stack up empty choices', () => {
    expect(addChoice(stateOf([choice()]))).toBe(false);
  });

  it('adds a passage after the section holding the cursor', () => {
    const state = run(
      stateOf([p('One'), p('Two'), passage('b'), p('Three')]),
      addPassage
    );
    expect(blocks(state)).toEqual([
      'p:One',
      'p:Two',
      'passage#passage:',
      'p:',
      'passage#b:b',
      'p:Three',
    ]);
    expect(cursorBlock(state)).toBe(2);
  });

  it('adds a selected step with a line to go on below it', () => {
    const state = run(stateOf([p('Hi')]), addStep('set'));
    expect(blocks(state)).toEqual(['p:Hi', 'set', 'p:']);
    expect(state.selection).toBeInstanceOf(NodeSelection);
  });

  it('adds an if with its end', () => {
    const state = run(stateOf([p('Hi')]), addIf);
    expect(blocks(state)).toEqual(['p:Hi', 'if', 'p:', 'endif', 'p:']);
    const middle = run(stateOf([p('Hi'), p('Bye')]), addIf);
    expect(blocks(middle)).toEqual(['p:Hi', 'if', 'p:', 'endif', 'p:Bye']);
  });

  it('adds an otherwise with the cursor in a line below it', () => {
    const state = run(stateOf([step('if'), p('a'), step('endif')], 1), addElse);
    expect(blocks(state)).toEqual(['if', 'p:a', 'else', 'p:', 'endif']);
    expect(cursorBlock(state)).toBe(3);
  });

  it('knows how many ifs are open', () => {
    const { doc } = stateOf([step('if'), step('if'), step('endif'), p('x')]);
    expect(openIfsAt(doc, 0)).toBe(0);
    expect(openIfsAt(doc, 2)).toBe(2);
    expect(openIfsAt(doc, 3)).toBe(1);
    const other = stateOf([step('if'), passage('a'), p()]);
    expect(openIfsAt(other.doc, other.doc.content.size)).toBe(0);
  });
});

describe('changing blocks', () => {
  it('sets attributes, storing blanks as unset', () => {
    const state = run(
      stateOf([choice('Go', { when: 'a' })]),
      setStoryAttrs(0, { target: '@end', when: '' })
    );
    expect(state.doc.firstChild?.attrs).toMatchObject({
      target: '@end',
      when: null,
    });
  });

  it('refuses when the block has gone', () => {
    expect(setStoryAttrs(0, {})(stateOf([p('Hi')]))).toBe(false);
    expect(setStoryAttrs(99, {})(stateOf([p('Hi')]))).toBe(false);
    expect(deleteStoryBlock(0)(stateOf([p('Hi')]))).toBe(false);
    expect(branchToNewPassage(0)(stateOf([p('Hi')]))).toBe(false);
  });

  it('leads a choice to a new passage named after it', () => {
    const state = run(
      stateOf([choice('Ask about the ship'), choice('Leave')]),
      branchToNewPassage(0)
    );
    expect(blocks(state)).toEqual([
      'choice:Ask about the ship>ask-about-the-ship',
      'choice:Leave',
      'passage#ask-about-the-ship:Ask about the ship',
      'p:',
    ]);
    expect(cursorBlock(state)).toBe(3);
  });

  it('puts the cursor in the name of a passage without one', () => {
    const state = run(
      stateOf([step('jump'), p('x')], 1),
      branchToNewPassage(0)
    );
    expect(blocks(state)).toEqual([
      'jump>passage',
      'p:x',
      'passage#passage:',
      'p:',
    ]);
    expect(cursorBlock(state)).toBe(2);
  });

  it('deletes a block, never leaving the document empty', () => {
    expect(blocks(run(stateOf([choice('Go')]), deleteStoryBlock(0)))).toEqual([
      'p:',
    ]);
    expect(
      blocks(run(stateOf([p('Hi'), step('set')]), deleteStoryBlock(4)))
    ).toEqual(['p:Hi']);
  });

  it('deletes an if with its own otherwise and end, keeping the lines', () => {
    const nested = stateOf(
      [
        step('if'),
        p('a'),
        step('if'),
        p('b'),
        step('elseif'),
        step('else'),
        p('c'),
        step('endif'),
        step('else'),
        p('d'),
        step('endif'),
      ],
      1
    );
    const inner = run(selecting(nested, 2), deleteInStory);
    expect(blocks(inner)).toEqual([
      'if',
      'p:a',
      'p:b',
      'p:c',
      'else',
      'p:d',
      'endif',
    ]);
    expect(blocks(run(selecting(nested, 0), backspaceInStory))).toEqual([
      'p:a',
      'if',
      'p:b',
      'elseif',
      'else',
      'p:c',
      'endif',
      'p:d',
    ]);
  });

  it('deletes an if without an end up to the next passage only', () => {
    const state = stateOf([p('a'), step('if'), passage('q'), step('endif')]);
    expect(blocks(run(state, deleteStoryBlock(3)))).toEqual([
      'p:a',
      'passage#q:q',
      'endif',
    ]);
    const alone = stateOf([p(), step('if'), step('endif')]);
    const last = run(alone, (s, d) => {
      d?.(s.tr.delete(0, 2));
      return true;
    });
    expect(blocks(run(last, deleteStoryBlock(0)))).toEqual(['p:']);
  });

  it('goes to a passage', () => {
    const state = run(stateOf([p('Hi'), passage('b')]), goToPassage('b'));
    expect(cursorBlock(state)).toBe(1);
    expect(goToPassage('nope')(state)).toBe(false);
  });
});

describe('Enter', () => {
  it('moves on from a selected step to an empty line below it', () => {
    const lines = stateOf([p('a'), step('set'), p('b')]);
    const added = run(selecting(lines, 1), enterInStory);
    expect(blocks(added)).toEqual(['p:a', 'set', 'p:', 'p:b']);
    expect(cursorBlock(added)).toBe(2);
    const empty = stateOf([p('a'), step('set'), p()]);
    const moved = run(selecting(empty, 1), leaveStep);
    expect(blocks(moved)).toEqual(['p:a', 'set', 'p:']);
    expect(cursorBlock(moved)).toBe(2);
    expect(leaveStep(lines)).toBe(false);
  });

  it('adds the next choice, and ends the menu on an empty one', () => {
    let state = run(stateOf([choice('Go', { target: 'x' })]), enterInStory);
    expect(blocks(state)).toEqual(['choice:Go>x', 'choice:']);
    state = run(state, enterInStory);
    expect(blocks(state)).toEqual(['choice:Go>x', 'p:']);
  });

  it('splits a choice, leaving where it leads with the first half', () => {
    const state = run(
      stateOf([choice('GoStay', { target: 'x' })], 0, 2),
      enterInStory
    );
    expect(blocks(state)).toEqual(['choice:Go>x', 'choice:Stay']);
  });

  it('moves from the name of a passage to its first line', () => {
    const fresh = run(stateOf([passage('a'), p()]), enterInStory);
    expect(blocks(fresh)).toEqual(['passage#a:a', 'p:']);
    expect(cursorBlock(fresh)).toBe(1);
    const written = run(stateOf([passage('a'), p('Hi')]), enterInStory);
    expect(blocks(written)).toEqual(['passage#a:a', 'p:', 'p:Hi']);
  });

  it('leaves other blocks alone', () => {
    expect(enterInStory(stateOf([p('Hi')]))).toBe(false);
  });
});

describe('Backspace', () => {
  it('turns a choice into a description, or removes it when empty', () => {
    expect(
      blocks(run(stateOf([choice('Go')], 0, 0), backspaceInStory))
    ).toEqual(['p:Go']);
    expect(
      blocks(run(stateOf([p('Hi'), choice()], 1), backspaceInStory))
    ).toEqual(['p:Hi']);
  });

  it('never merges the name of a passage into the line above', () => {
    const state = run(stateOf([p('Hi'), passage('a')], 1, 0), backspaceInStory);
    expect(blocks(state)).toEqual(['p:Hi', 'passage#a:a']);
    expect(backspaceInStory(stateOf([passage('a')]))).toBe(false);
  });
});

describe('Delete at the end of a line', () => {
  it('never pulls in the name of the passage below', () => {
    const speech = schema.nodes['speech'].create(null, [
      schema.nodes['dialogue'].create(null, text('Hi')),
    ]);
    expect(deleteInStory(stateOf([p('Hi'), passage('a')]))).toBe(true);
    const state = stateOf([speech, passage('a')]);
    const end = TextSelection.create(state.doc, 4);
    expect(end.$from.parent.type.name).toBe('dialogue');
    expect(deleteInStory(state.apply(state.tr.setSelection(end)))).toBe(true);
  });

  it('is left to the editor everywhere else', () => {
    expect(deleteInStory(stateOf([p('Hi'), passage('a')], 0, 1))).toBe(false);
    expect(deleteInStory(stateOf([p('Hi'), p('Ho')]))).toBe(false);
    expect(deleteInStory(stateOf([p(), passage('a')]))).toBe(false);
    expect(deleteInStory(stateOf([p('Hi'), passage('a', '')]))).toBe(false);
    expect(deleteInStory(stateOf([p('Hi')]))).toBe(false);
  });
});

describe('passage ids', () => {
  it('are readable, short and unique', () => {
    expect(newPassageId("Juno's café — at night", new Set())).toBe(
      'junos-café-at-night'
    );
    expect(newPassageId('Go', new Set(['go', 'go-2']))).toBe('go-3');
    expect(newPassageId('?!', new Set())).toBe('passage');
    expect(newPassageId('word '.repeat(30), new Set()).length).toBeLessThan(41);
  });

  it('are renewed for pasted passages, with the choices pasted along', () => {
    const { doc } = stateOf([passage('a'), choice('Go', { target: 'a' })]);
    const pasted = withUniquePassages(new Slice(doc.content, 0, 0), doc);
    const state = stateOf([p()]);
    const next = state.apply(state.tr.replaceWith(0, 2, pasted.content));
    expect(blocks(next)).toEqual(['passage#a-2:a', 'choice:Go>a-2']);
  });

  it('are kept when free, and so are links to passages not pasted', () => {
    const { doc } = stateOf([passage('a')]);
    const free = new Slice(Fragment.from([passage('b')]), 0, 0);
    expect(withUniquePassages(free, doc)).toBe(free);
    const link = new Slice(
      Fragment.from([choice('Go', { target: 'a' })]),
      0,
      0
    );
    expect(withUniquePassages(link, doc)).toBe(link);
  });

  it('are listed with the ways that lead to them', () => {
    const { doc } = stateOf([
      choice('Go', { target: 'a' }),
      step('jump', { target: 'a' }),
      passage('a', 'Alley'),
    ]);
    const outline = storyOutline(doc);
    expect(outline.passages).toEqual([{ id: 'a', title: 'Alley' }]);
    expect(outline.incoming.get('a')).toBe(2);
    expect(storyOutline(doc)).toBe(outline);
  });
});
