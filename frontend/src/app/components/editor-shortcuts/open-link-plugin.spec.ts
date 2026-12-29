// @vitest-environment jsdom
import { extendedSchema as schema } from '@components/element-ref/extended-schema';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createOpenLinkPlugin } from './open-link-plugin';

describe('createOpenLinkPlugin', () => {
  const open = vi.fn();
  let editable: boolean;

  beforeEach(() => {
    editable = true;
    open.mockReset();
    vi.stubGlobal('open', open);
  });

  afterEach(() => vi.unstubAllGlobals());

  /** Click on a bold word that has a link; tells whether that was all. */
  function click(href: string | null, init: MouseEventInit): boolean {
    const marks = [
      schema.mark('strong'),
      ...(href === null ? [] : [schema.mark('link', { href })]),
    ];
    const paragraph = schema.node('paragraph', null, [
      schema.text('door', marks),
    ]);
    const view = new EditorView(null, {
      state: EditorState.create({
        doc: schema.node('doc', null, [paragraph]),
        plugins: [createOpenLinkPlugin()],
      }),
      editable: () => editable,
    });
    const event = new MouseEvent('click', init);
    Object.defineProperty(event, 'target', {
      value: view.dom.querySelector('strong'),
    });
    const isHandled = !!view.someProp('handleClick', handle =>
      handle(view, 1, event)
    );
    view.destroy();
    return isHandled;
  }

  it.each([{ ctrlKey: true }, { metaKey: true }])(
    'opens a link in a tab of its own with %o',
    init => {
      expect(click('https://a.org/x', init)).toBe(true);
      expect(open).toHaveBeenCalledExactlyOnceWith(
        'https://a.org/x',
        '_blank',
        'noopener,noreferrer'
      );
    }
  );

  it.each([
    ['a.org/x', 'https://a.org/x'],
    ['www.a.org', 'https://www.a.org'],
    ['anna@a.org', 'mailto:anna@a.org'],
  ])('completes an address without its protocol: %s', (href, target) => {
    click(href, { ctrlKey: true });

    expect(open.mock.lastCall?.[0]).toBe(target);
  });

  it.each([
    ['only puts the cursor there without a key', 'https://a.org', {}],
    ['finds no link', null, { ctrlKey: true }],
    ['would run a script', 'javascript:alert(1)', { ctrlKey: true }],
    ['leads nowhere', 'p.m.', { ctrlKey: true }],
  ])('leaves a click alone that %s', (_, href, init) => {
    expect(click(href, init)).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it('leaves links to the browser in a document that is only read', () => {
    editable = false;

    expect(click('https://a.org', { ctrlKey: true })).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });
});
