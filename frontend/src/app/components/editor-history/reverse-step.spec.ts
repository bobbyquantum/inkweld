import { beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { joinTexts } from './renewal';
import { reverseStep } from './reverse-step';
import { UndoStep } from './undo-step';

/** A chapter in one window. It notes what the writer does there as steps. */
class Chapter {
  readonly doc = new Y.Doc();
  readonly text = this.doc.getXmlFragment('prosemirror');
  private readonly steps: UndoStep[] = [];
  private readonly undone: UndoStep[] = [];

  constructor() {
    this.doc.on('beforeObserverCalls', joinTexts);
  }

  line(index: number): Y.XmlElement {
    return this.text.get(index) as Y.XmlElement;
  }

  words(line: number): Y.XmlText {
    return this.line(line).get(0) as Y.XmlText;
  }

  /** Change the text in one step. */
  step(change: () => void): void {
    this.steps.push(this.note(change));
    this.undone.length = 0;
  }

  /** Change something else, still in the same step. */
  goOn(change: () => void): void {
    this.note(change, this.steps.at(-1));
  }

  undo(): void {
    this.takeStep(this.steps, this.undone);
  }

  redo(): void {
    this.takeStep(this.undone, this.steps);
  }

  undoAll(): void {
    while (this.steps.length) this.undo();
  }

  redoAll(): void {
    while (this.undone.length) this.redo();
  }

  private takeStep(from: UndoStep[], to: UndoStep[]): void {
    const step = from.pop()!;
    to.push(this.note(change => reverseStep(change, this.text, step)));
  }

  private note(
    change: (transaction: Y.Transaction) => void,
    step = new UndoStep()
  ): UndoStep {
    const add = (transaction: Y.Transaction) => step.add(transaction);
    this.doc.on('afterTransaction', add);
    this.doc.transact(change);
    this.doc.off('afterTransaction', add);
    return step;
  }
}

function wordsOf(letters: string): Y.XmlText {
  return new Y.XmlText(letters);
}

function element(
  name: string,
  ...content: (Y.XmlElement | Y.XmlText)[]
): Y.XmlElement {
  const node = new Y.XmlElement(name);
  node.push(content);
  return node;
}

const paragraph = (letters: string) => element('paragraph', wordsOf(letters));

let mine: Chapter;
let hers: Chapter;

beforeEach(() => {
  mine = new Chapter();
  hers = new Chapter();
  // Where both write at the same moment, the higher number comes later.
  hers.doc.clientID = 1;
  mine.doc.clientID = 2;
});

/** Begin with these blocks, which nobody has written just now. */
const open = (...blocks: Y.XmlElement[]) => {
  mine.text.push(blocks);
  exchange();
};

/** Let each window hear what has changed in the other one. */
const exchange = () => {
  Y.applyUpdate(hers.doc, Y.encodeStateAsUpdate(mine.doc));
  Y.applyUpdate(mine.doc, Y.encodeStateAsUpdate(hers.doc));
};

/** The text, which has to be the same in both windows. */
const now = () => {
  exchange();
  expect(hers.text.toJSON()).toBe(mine.text.toJSON());
  return mine.text.toJSON();
};

type Action = () => void;

const remove =
  (at: number, count: number): Action =>
  () =>
    mine.step(() => mine.words(0).delete(at, count));
const type =
  (at: number, letters: string): Action =>
  () =>
    mine.step(() => mine.words(0).insert(at, letters));
const removeLine: Action = () => mine.step(() => mine.text.delete(0));
const undo: Action = () => mine.undo();
const redo: Action = () => mine.redo();
/** Somebody else writes something. */
const other =
  (at: number, letters: string): Action =>
  () => {
    exchange();
    hers.words(0).insert(at, letters);
    exchange();
  };

describe('steps that are taken back one after the other', () => {
  it.each<[string, Action[], string]>([
    ['words that were typed', [type(3, 'X'), type(1, 'Y')], 'abcdef'],
    ['a word that was deleted', [remove(1, 2), remove(1, 2)], 'abcdef'],
    [
      'words that were deleted twice, and then their line',
      [remove(3, 1), remove(0, 4), undo, remove(1, 1), removeLine],
      'abcdef',
    ],
    [
      'a word that is divided by what was typed since',
      [remove(0, 3), undo, type(2, 'X'), remove(3, 3), removeLine],
      'abcdef',
    ],
    [
      'a word that is divided near its end',
      [remove(1, 4), undo, type(3, 'X'), remove(4, 3), removeLine],
      'abcdef',
    ],
    [
      'a word that is divided by what a co-author has typed',
      [remove(0, 3), undo, other(1, '0'), remove(2, 3), removeLine],
      'a0bcdef',
    ],
    [
      'a word that is typed, deleted, brought back and changed',
      [type(3, 'XYZ'), remove(3, 3), undo, redo, undo, type(4, '-')],
      'abcdef',
    ],
    [
      'a line with a word that was brought back in it before',
      [type(3, 'XYZ'), remove(3, 3), undo, removeLine],
      'abcdef',
    ],
    [
      'a line that is brought back again and again',
      [remove(2, 2), removeLine, undo, redo, undo, redo, undo, type(3, 'X')],
      'abcdef',
    ],
  ])('bring back %s', (_name, actions, beginning) => {
    open(paragraph('abcdef'), paragraph('The end.'));
    actions.forEach(action => action());
    const written = now();

    mine.undoAll();
    expect(now()).toBe(
      `<paragraph>${beginning}</paragraph><paragraph>The end.</paragraph>`
    );
    mine.redoAll();
    expect(now()).toBe(written);
  });

  it('bring back words in the same order for everybody', () => {
    open(paragraph('abcdef'));
    remove(2, 4)();
    undo();
    type(5, 'X')();
    exchange();
    removeLine();
    undo();
    expect(now()).toBe('<paragraph>abcdeXf</paragraph>');
  });

  it('bring back all that was deleted in one go', () => {
    open(paragraph('abcdef'));
    remove(1, 1)();
    mine.goOn(() => mine.words(0).delete(2, 1));
    expect(now()).toBe('<paragraph>acef</paragraph>');
    undo();
    expect(now()).toBe('<paragraph>abcdef</paragraph>');
  });

  it('change nothing in the other texts of a document', () => {
    open(paragraph('abc'));
    const notes = mine.doc.getXmlFragment('notes');
    notes.push([paragraph('ghi')]);
    mine.step(() => {
      mine.words(0).insert(3, 'def');
      notes.delete(0);
      notes.push([paragraph('jkl')]);
    });
    undo();
    expect(now()).toBe('<paragraph>abc</paragraph>');
    expect(notes.toJSON()).toBe('<paragraph>jkl</paragraph>');
  });

  it('leave no old notes behind of where a letter stands', () => {
    open(paragraph('def'));
    type(0, 'abc')();
    remove(0, 3)();
    // To find the place, Yjs notes that "def" is where the text begins.
    type(2, 'X')();
    undo();
    undo();
    type(2, 'X')();
    expect(now()).toBe('<paragraph>abXcdef</paragraph>');
  });
});

describe('beside a co-author', () => {
  beforeEach(() => open(paragraph('abcdef')));

  it('leaves the letters behind those that the writer has typed', () => {
    type(3, 'X')();
    // The app itself writes, for example what an assistant says.
    mine.words(0).insert(4, '0');
    undo();
    expect(now()).toBe('<paragraph>abc0def</paragraph>');
  });

  it('takes a new line away only if nobody has written in it', () => {
    mine.step(() => mine.text.push([paragraph('X'), paragraph('Y')]));
    exchange();
    (hers.line(1).get(0) as Y.XmlText).insert(1, '0');
    exchange();
    undo();
    expect(now()).toBe('<paragraph>abcdef</paragraph><paragraph>0</paragraph>');
    redo();
    expect(now()).toBe(
      '<paragraph>abcdef</paragraph>' +
        '<paragraph>X0</paragraph><paragraph>Y</paragraph>'
    );
  });

  it('brings nothing back into a line that a co-author has deleted', () => {
    remove(1, 2)();
    removeLine();
    undo();
    exchange();
    hers.text.delete(0);
    exchange();
    undo();
    expect(now()).toBe('');
  });

  it("keeps a new line for a co-author's words that come back", () => {
    mine.step(() => mine.text.push([paragraph('X')]));
    exchange();
    hers.words(1).insert(1, '0');
    exchange();
    mine.goOn(() => mine.words(1).delete(0, 2));
    expect(now()).toBe('<paragraph>abcdef</paragraph><paragraph></paragraph>');
    undo();
    expect(now()).toBe('<paragraph>abcdef</paragraph><paragraph>0</paragraph>');
  });
});

describe('a node that comes back', () => {
  it('holds all that earlier steps bring back into it', () => {
    open(element('list', paragraph('One'), paragraph('Two')));
    mine.step(() => mine.line(0).delete(1));
    removeLine();
    undo();
    redo();
    mine.undoAll();
    expect(now()).toBe(
      '<list><paragraph>One</paragraph><paragraph>Two</paragraph></list>'
    );
  });

  it('has the attributes that it had last', () => {
    open(paragraph('One'));
    const setLevel = (level: string) => mine.line(0).setAttribute('l', level);
    mine.step(() => setLevel('1'));
    mine.step(() => setLevel('2'));
    removeLine();
    undo();
    expect(now()).toBe('<paragraph l="2">One</paragraph>');
    undo();
    expect(now()).toBe('<paragraph l="1">One</paragraph>');
    redo();
    expect(now()).toBe('<paragraph l="2">One</paragraph>');
  });

  it('has none of the attributes that were set and lost in one step', () => {
    open(paragraph('One'));
    mine.step(() => mine.line(0).setAttribute('l', '1'));
    mine.step(() => {
      mine.line(0).setAttribute('l', '2');
      mine.text.delete(0);
    });
    undo();
    expect(now()).toBe('<paragraph l="1">One</paragraph>');
  });

  it('keeps an attribute that a co-author has set since', () => {
    open(paragraph('One'));
    mine.step(() => mine.line(0).setAttribute('l', '1'));
    mine.step(() => mine.line(0).setAttribute('l', '2'));
    exchange();
    hers.line(0).setAttribute('l', '3');
    exchange();
    undo();
    undo();
    expect(now()).toBe('<paragraph l="3">One</paragraph>');
  });

  it('leaves an attribute away that a co-author has removed since', () => {
    open(paragraph('One'));
    mine.line(0).setAttribute('l', '1');
    mine.step(() => mine.line(0).setAttribute('l', '2'));
    exchange();
    hers.line(0).setAttribute('l', '3');
    hers.line(0).removeAttribute('l');
    exchange();
    undo();
    expect(now()).toBe('<paragraph>One</paragraph>');
  });

  it('leaves an attribute away that a co-author has taken from it', () => {
    open(paragraph('One'));
    mine.line(0).setAttribute('l', '1');
    mine.step(() => mine.line(0).setAttribute('l', '2'));
    exchange();
    hers.line(0).removeAttribute('l');
    exchange();
    undo();
    expect(now()).toBe('<paragraph>One</paragraph>');
  });

  it('gets an attribute back that the writer has removed', () => {
    open(paragraph('One'));
    mine.line(0).setAttribute('l', '1');
    mine.step(() => mine.line(0).setAttribute('l', '2'));
    mine.step(() => mine.line(0).removeAttribute('l'));
    undo();
    expect(now()).toBe('<paragraph l="2">One</paragraph>');
    undo();
    expect(now()).toBe('<paragraph l="1">One</paragraph>');
    redo();
    redo();
    expect(now()).toBe('<paragraph>One</paragraph>');
    mine.undoAll();
    expect(now()).toBe('<paragraph l="1">One</paragraph>');
  });

  it('gets an attribute back that was set and removed in one step', () => {
    open(paragraph('One'));
    mine.line(0).setAttribute('l', '1');
    mine.step(() => mine.line(0).setAttribute('l', '2'));
    mine.goOn(() => mine.line(0).removeAttribute('l'));
    undo();
    expect(now()).toBe('<paragraph l="1">One</paragraph>');
  });
});

describe('texts side by side', () => {
  it('are none when a text comes back beside another one', () => {
    open(element('paragraph', wordsOf('ab'), element('image')));
    mine.step(() => mine.line(0).delete(0));
    exchange();
    // Now the picture stands first, and others write in front of it.
    hers.line(0).insert(0, [wordsOf('0')]);
    exchange();
    mine.words(0).insert(1, '1');
    undo();
    expect(mine.line(0)).toHaveLength(2);
    expect(now()).toBe('<paragraph>01ab<image></image></paragraph>');
  });

  it('come back when the one beside them is gone', () => {
    open(element('paragraph', wordsOf('ab'), element('image')));
    mine.step(() => mine.line(0).delete(0));
    mine.step(() => mine.line(0).insert(0, [wordsOf('cd')]));
    removeLine();
    mine.undoAll();
    expect(now()).toBe('<paragraph>ab<image></image></paragraph>');
  });

  it('are made one when two begin to write in the same empty line', () => {
    open(element('paragraph'));
    hers.line(0).push([wordsOf('hers')]);
    mine.step(() => mine.line(0).push([wordsOf('mind')]));
    remove(1, 2)();
    expect(now()).toBe('<paragraph>hersmd</paragraph>');
    expect(mine.line(0)).toHaveLength(1);

    undo();
    expect(now()).toBe('<paragraph>hersmind</paragraph>');
    undo();
    expect(now()).toBe('<paragraph>hers</paragraph>');
    mine.redoAll();
    expect(now()).toBe('<paragraph>hersmd</paragraph>');
  });

  it('bring nothing back into a text that goes in the same step', () => {
    open(element('paragraph', wordsOf('abcd')));
    remove(1, 2)();
    mine.step(() => {
      mine.words(0).insert(1, 'X');
      mine.line(0).delete(0);
      mine.line(0).push([wordsOf('Y')]);
    });
    undo();
    expect(now()).toBe('<paragraph>ad</paragraph>');
    undo();
    expect(now()).toBe('<paragraph>abcd</paragraph>');
  });
});
