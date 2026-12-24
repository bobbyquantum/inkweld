import { extendedSchema as schema } from '@components/element-ref/extended-schema';
import { type Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';

import { replaceText, replaceTrimmedText } from './replace-text';

const strong = schema.marks['strong'].create();
const link = schema.marks['link'].create({ href: 'https://example.com' });
const comment = schema.marks['comment'].create({ commentId: 'c1' });

/** The text runs left after replacing everything in one paragraph. */
function replaced(
  content: Node[],
  text: string,
  replace = replaceText
): [string, string[]][] {
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, content),
  ]);
  const tr = replace(
    EditorState.create({ doc }).tr,
    1,
    doc.content.size - 1,
    text
  );
  return tr.doc
    .child(0)
    .children.map(node => [
      node.text ?? '',
      node.marks.map(mark => mark.type.name),
    ]);
}

describe('replaceText', () => {
  it('leaves the runs around a change as they are', () => {
    const runs = [schema.text('red '), schema.text('blue', [strong])];
    expect(replaced(runs, 'red blue!')).toEqual([
      ['red ', []],
      ['blue!', ['strong']],
    ]);
    expect(replaced(runs, 'Red blue')).toEqual([
      ['Red ', []],
      ['blue', ['strong']],
    ]);
  });

  it.each([
    ['link', link],
    ['comment', comment],
  ])('keeps a %s that starts inside the text', (name, mark) => {
    const runs = [schema.text('salt'), schema.text('mere', [mark])];
    expect(replaced(runs, 'saltmere')).toEqual([
      ['salt', []],
      ['mere', [name]],
    ]);
    expect(replaced(runs, 'Oxford')).toEqual([['Oxford', [name]]]);
  });

  it('keeps every comment the text carries, and its first link', () => {
    const other = (name: string, attrs: object) =>
      schema.marks[name].create({ ...attrs });
    expect(
      replaced(
        [
          schema.text('ab', [comment]),
          schema.text('cd', [other('comment', { commentId: 'c2' })]),
        ],
        'WXYZ'
      )
    ).toEqual([['WXYZ', ['comment', 'comment']]]);
    expect(
      replaced(
        [
          schema.text('ab', [link]),
          schema.text('cd', [other('link', { href: 'https://other.com' })]),
        ],
        'WXYZ'
      )
    ).toEqual([['WXYZ', ['link']]]);
  });

  it('takes text out', () => {
    expect(replaced([schema.text('salty')], 'salt')).toEqual([['salt', []]]);
    expect(replaced([schema.text('salt')], '')).toEqual([]);
  });

  it('never splits a surrogate pair', () => {
    const face = (code: number) => String.fromCodePoint(code);
    const runs = [schema.text(`a${face(0x1f600)}b`)];
    // The two emoji share their first half
    expect(replaced(runs, `a${face(0x1f601)}b`)).toEqual([
      [`a${face(0x1f601)}b`, []],
    ]);
    // These share their second half
    expect(replaced(runs, `a${face(0x1fa00)}b`)).toEqual([
      [`a${face(0x1fa00)}b`, []],
    ]);
  });
});

describe('replaceTrimmedText', () => {
  const linked = [schema.text('site ', [link])];

  it('leaves text alone that differs only in the spaces around it', () => {
    expect(replaced(linked, 'site', replaceTrimmedText)).toEqual([
      ['site ', ['link']],
    ]);
  });

  it('keeps the spaces around changed text', () => {
    expect(replaced(linked, 'page', replaceTrimmedText)).toEqual([
      ['page ', ['link']],
    ]);
  });
});
