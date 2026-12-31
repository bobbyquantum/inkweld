import { createClipboardPlugin } from '@components/editor-clipboard/clipboard-plugin';
import { createCopyPlugin } from '@components/editor-clipboard/copy-plugin';
import { extendedSchema } from '@components/element-ref/extended-schema';
import { type Node } from 'prosemirror-model';
import {
  AllSelection,
  EditorState,
  Selection,
  TextSelection,
} from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';

import { createImagePastePlugin, MAX_PASTE_BYTES } from './image-paste-plugin';
import { type ImagePasteHost } from './pasted-images';

/** What a clipboard holds, or what is dropped. */
interface Contents {
  html?: string;
  text?: string;
  files?: File[];
}

const PROJECT = 'alice/novel';
const DRAWING = 'x'.repeat(200);

const file = (name: string, type = 'image/png') =>
  new File([DRAWING], name, { type });
const inside = (content = DRAWING, type = 'image/png') =>
  `data:${type};base64,${btoa(content)}`;
const LARGE = inside('x'.repeat(MAX_PASTE_BYTES));

/** A chapter in one line: paragraphs, and images with address and description. */
function textOf(doc: Node): string {
  return doc.children
    .map(block =>
      block.textBetween(0, block.content.size, ' | ', ({ type, attrs }) => {
        const { src, alt } = attrs as Record<string, string | null>;
        return type.name === 'image' ? `[${src}${alt ? ` "${alt}"` : ''}]` : '';
      })
    )
    .join(' / ');
}

describe('images in what is pasted', () => {
  let view: EditorView;
  let host: { [K in keyof ImagePasteHost]: Mock<ImagePasteHost[K]> };
  let project: string | null;
  let isEditable: boolean;

  beforeEach(() => {
    project = PROJECT;
    isEditable = true;
    let count = 0;
    host = {
      saveImage: vi.fn<ImagePasteHost['saveImage']>(() =>
        Promise.resolve(`img-${++count}`)
      ),
      copyImage: vi.fn<ImagePasteHost['copyImage']>(() =>
        Promise.resolve(`img-${++count}`)
      ),
      sayImagesLeftOut: vi.fn<ImagePasteHost['sayImagesLeftOut']>(),
      sayTooLarge: vi.fn<ImagePasteHost['sayTooLarge']>(),
    };
    const doc = extendedSchema.node('doc', null, [
      extendedSchema.node('paragraph', null, [extendedSchema.text('Dusk.')]),
      extendedSchema.node('paragraph', null, [extendedSchema.text('Dawn.')]),
    ]);
    const page = document.createElement('div');
    document.body.append(page);
    view = new EditorView(page, {
      state: EditorState.create({
        doc,
        selection: Selection.atEnd(doc),
        plugins: [
          createImagePastePlugin(host, () => project),
          createCopyPlugin(extendedSchema, {
            projectKey: () => project,
            speakerName: ({ name }) => name,
          }),
          createClipboardPlugin(),
        ],
      }),
      editable: () => isEditable,
      // jsdom doesn't lay out a page
      handleScrollToSelection: () => true,
    });
  });

  afterEach(() => {
    const page = view.dom.parentElement;
    view.destroy();
    page?.remove();
    vi.restoreAllMocks();
  });

  function give(kind: 'paste' | 'drop', contents: Contents): Event {
    const { html = '', text = '', files = [] } = contents;
    const data = {
      files,
      getData: (type: string) => (type === 'text/html' ? html : text),
    };
    const event = new Event(kind, { bubbles: true, cancelable: true });
    Object.assign(event, { clipboardData: data, dataTransfer: data });
    view.dom.dispatchEvent(event);
    return event;
  }

  /** Paste, and wait until everything has been stored. */
  async function paste(contents: Contents): Promise<string> {
    give('paste', contents);
    await new Promise(resolve => setTimeout(resolve, 5));
    return textOf(view.state.doc);
  }

  /** The same for something that is dropped behind "Dusk". */
  async function drop(contents: Contents): Promise<string> {
    vi.spyOn(view, 'posAtCoords').mockReturnValue({
      pos: 5,
      inside: 0,
      affinity: 1,
    });
    give('drop', contents);
    await new Promise(resolve => setTimeout(resolve, 5));
    return textOf(view.state.doc);
  }

  it.each<[string, Contents, string]>([
    [
      'a screenshot',
      { files: [file('image.png')] },
      'Dusk. / Dawn.[media:img-1]',
    ],
    [
      'an image that was copied on a web page',
      {
        html: '<img src="https://example.org/castle.jpg" alt="Castle">',
        files: [file('image.png')],
      },
      'Dusk. / Dawn.[media:img-1 "Castle"]',
    ],
    [
      'a file from a folder, with its name as text',
      { text: 'castle.png', files: [file('castle.png')] },
      'Dusk. / Dawn.[media:img-1]',
    ],
    [
      'an image from Word',
      {
        html: '<p><img src="file:///C:/Temp/clip_image001.png"><br></p>',
        files: [file('image.png')],
      },
      'Dusk. / Dawn.[media:img-1]',
    ],
    [
      'an image whose address is the whole image',
      {
        html: `<img src="${LARGE}">`,
        text: LARGE,
        files: [file('image.png')],
      },
      'Dusk. / Dawn.[media:img-1]',
    ],
    [
      'several files, in their order',
      { files: [file('a.png'), file('b.jpg', 'image/jpeg'), file('c.png')] },
      'Dusk. / Dawn.[media:img-1][media:img-2][media:img-3]',
    ],
    [
      'several images with their descriptions',
      {
        html: '<img src="//a.org/a" alt="A"><img src="//a.org/b" alt="B">',
        files: [file('a.png'), file('b.png')],
      },
      'Dusk. / Dawn.[media:img-1 "A"][media:img-2 "B"]',
    ],
  ])('arrive once: %s', async (_, contents, expected) => {
    await expect(paste(contents)).resolves.toBe(expected);
    expect(host.saveImage.mock.calls).toEqual(
      contents.files!.map(image => [PROJECT, image, image.name])
    );
    expect(host.sayImagesLeftOut).not.toHaveBeenCalled();
  });

  it('arrive without the other files beside them', async () => {
    const image = file('map.png');
    await expect(
      paste({ files: [file('notes.pdf', 'application/pdf'), image] })
    ).resolves.toBe('Dusk. / Dawn.[media:img-1]');
    expect(host.saveImage.mock.calls).toEqual([[PROJECT, image, 'map.png']]);
  });

  it.each<[string, string, string]>([
    [
      'Word on a Mac',
      '<p class=MsoNormal>Then she slept.</p>',
      'Dusk. / Dawn.Then she slept.',
    ],
    [
      'Excel',
      '<table><tr><td>41</td><td>42</td></tr></table>',
      'Dusk. / Dawn. / 41 | 42',
    ],
    [
      'this editor, with a mention and nothing else',
      '<p data-pm-slice="1 1 []"><span data-element-ref="true" data-element-id="e1" data-element-type="CHARACTER" data-original-name="Ann">Ann</span></p>',
      'Dusk. / Dawn.',
    ],
  ])(
    'stay behind if they only show the text: %s',
    async (_, html, expected) => {
      await expect(
        paste({ html, text: 'the text', files: [file('image.png')] })
      ).resolves.toBe(expected);
      expect(host.saveImage).not.toHaveBeenCalled();
    }
  );

  it('go into the project if they are inside the text', async () => {
    const html =
      `<p>A <b>map</b>: <img src="${inside('map'.repeat(99), 'image/webp')}" ` +
      `alt="Map" width="300"></p><p>The end.</p>`;

    await expect(paste({ html, text: 'A map: The end.' })).resolves.toBe(
      'Dusk. / Dawn.A map: [media:img-1 "Map"] / The end.'
    );
    expect(view.state.doc.child(1).lastChild!.attrs['width']).toBe('300');
    const [projectKey, image] = host.saveImage.mock.calls[0];
    expect(projectKey).toBe(PROJECT);
    expect(image.type).toBe('image/webp');
    await expect(image.text()).resolves.toBe('map'.repeat(99));
  });

  it('are stored once if they stand in the text more often', async () => {
    const ornament = `<p><img src="${inside()}"></p>`;
    await expect(
      paste({ html: `<p>One</p>${ornament}<p>Two</p>${ornament}<p>Three</p>` })
    ).resolves.toBe(
      'Dusk. / Dawn.One / [media:img-1] / Two / [media:img-1] / Three'
    );
    expect(host.saveImage).toHaveBeenCalledTimes(1);
  });

  it('are left out if only the other program can open them', async () => {
    const html = [
      'file:///C:/Users/Ann/clip_image001.png',
      'cid:image002.png@01DC7A',
      'webkit-fake-url://9F2C/image.tiff',
      'images/map.png',
      'blob:https://example.org/9f2c',
      'data:image/png;base64,%%%',
    ].map(address => `<p>Text<img src="${address}"></p>`);
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(paste({ html: html.join('') })).resolves.toBe(
      'Dusk. / Dawn.Text / Text / Text / Text / Text / Text'
    );
    expect(host.saveImage).not.toHaveBeenCalled();
    expect(host.sayImagesLeftOut.mock.calls).toEqual([[6]]);
  });

  it('leave the text as it is if there is nothing to paste', async () => {
    view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(
      paste({ html: '<p><img src="file:///C:/clip_image001.png"></p>' })
    ).resolves.toBe('Dusk. / Dawn.');
    expect(host.sayImagesLeftOut).toHaveBeenCalledWith(1);

    host.saveImage.mockResolvedValueOnce(null);
    await expect(paste({ files: [file('large.png')] })).resolves.toBe(
      'Dusk. / Dawn.'
    );
  });

  it('come along if the browser can still read them', async () => {
    const address = 'blob:https://example.org/9f2c';
    const found = (type: string) =>
      new Response(DRAWING, { headers: { 'content-type': type } });
    const read = vi.spyOn(globalThis, 'fetch');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const html = `<p>Text<img src="${address}"></p>`;

    read.mockResolvedValueOnce(found('image/png'));
    await expect(paste({ html })).resolves.toBe(
      'Dusk. / Dawn.Text[media:img-1]'
    );
    read.mockResolvedValueOnce(found('text/html'));
    await expect(paste({ html })).resolves.toBe(
      'Dusk. / Dawn.Text[media:img-1]Text'
    );
    expect(read.mock.calls).toEqual([[address], [address]]);
    expect(host.sayImagesLeftOut.mock.calls).toEqual([[1]]);
  });

  it('are left out where a text has no images', async () => {
    const { state } = view;
    const code = extendedSchema.nodes['code_block'];
    view.dispatch(state.tr.setBlockType(state.selection.from, undefined, code));

    await expect(
      paste({ html: `<p>Text<img src="${inside()}"></p>`, text: 'Text' })
    ).resolves.toBe('Dusk. / Dawn.Text');
    expect(host.saveImage).not.toHaveBeenCalled();
  });

  it('are left out without a word if they show nothing', async () => {
    const pixel =
      'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
    await expect(
      paste({ html: `<p>Text<img src="${pixel}"></p>` })
    ).resolves.toBe('Dusk. / Dawn.Text');
    expect(host.saveImage).not.toHaveBeenCalled();
    expect(host.sayImagesLeftOut).not.toHaveBeenCalled();
  });

  it.each([
    'https://example.org/map.png',
    '//example.org/map.png',
    'media:img-7',
  ])('stay where every reader can open them: %s', address => {
    give('paste', { html: `<p>Text<img src="${address}"></p>` });

    expect(textOf(view.state.doc)).toBe(`Dusk. / Dawn.Text[${address}]`);
    expect(host.saveImage).not.toHaveBeenCalled();
  });

  it('are not added if the browser refuses them', async () => {
    host.saveImage.mockResolvedValueOnce(null);
    await expect(
      paste({
        html: '<img src="//a.org/a" alt="A"><img src="//a.org/b" alt="B">',
        files: [file('large.png'), file('small.png')],
      })
    ).resolves.toBe('Dusk. / Dawn.[media:img-1 "B"]');

    host.saveImage.mockResolvedValueOnce(null);
    await expect(
      paste({ html: `<p>Text<img src="${inside()}"></p>` })
    ).resolves.toBe('Dusk. / Dawn.[media:img-1 "B"]Text');
    expect(host.sayImagesLeftOut).not.toHaveBeenCalled();
  });

  it('arrive in the order in which they were pasted', async () => {
    let finish: (id: string) => void = () => {};
    host.saveImage.mockReturnValueOnce(
      new Promise(resolve => (finish = resolve))
    );
    give('paste', { files: [file('large.png')] });
    await expect(paste({ files: [file('small.png')] })).resolves.toBe(
      'Dusk. / Dawn.'
    );

    finish('img-large');
    await vi.waitFor(
      () => {
        expect(textOf(view.state.doc)).toBe(
          'Dusk. / Dawn.[media:img-large][media:img-1]'
        );
      },
      { interval: 1 }
    );
  });

  it.each<[string, () => void]>([
    [
      'read-only',
      () => {
        isEditable = false;
        view.updateState(view.state);
      },
    ],
    ['closed', () => view.destroy()],
  ])('stay out of a chapter that is %s by then', async (_, change) => {
    give('paste', { files: [file('map.png')] });
    give('paste', { html: `<p>Text<img src="${inside()}"></p>` });
    change();

    await vi.waitFor(() => expect(host.saveImage).toHaveBeenCalledTimes(2), {
      interval: 1,
    });
    await new Promise(resolve => setTimeout(resolve, 5));
    expect(textOf(view.state.doc)).toBe('Dusk. / Dawn.Text');
  });

  describe('while they are stored', () => {
    let finish: (id: string | null) => void;

    beforeEach(() => {
      host.saveImage.mockReturnValueOnce(
        new Promise(resolve => (finish = resolve))
      );
    });

    const select = (from: number, to = from) =>
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(view.state.doc, from, to)
        )
      );

    /** What the text is once the image has been stored. */
    async function finished(id: string | null = 'img-a'): Promise<string> {
      finish(id);
      await new Promise(resolve => setTimeout(resolve, 5));
      return textOf(view.state.doc);
    }

    it('let the text arrive at once, without them', async () => {
      give('paste', { html: `<p>A <img src="${inside()}"> map</p>` });
      expect(textOf(view.state.doc)).toBe('Dusk. / Dawn.A  map');
      await expect(finished()).resolves.toBe(
        'Dusk. / Dawn.A [media:img-a] map'
      );
    });

    it('come where they were dropped, not where the writer is by then', async () => {
      await drop({ files: [file('a.png')] });
      select(8, 13);

      await expect(finished()).resolves.toBe('Dusk[media:img-a]. / Dawn.');
      const { from, to } = view.state.selection;
      expect(view.state.doc.textBetween(from, to)).toBe('Dawn.');
    });

    it('come before what is typed there and what is pasted later', async () => {
      give('paste', { files: [file('a.png')] });
      give('paste', { files: [file('b.png')] });
      view.dispatch(view.state.tr.insertText('!'));

      await expect(finished()).resolves.toBe(
        'Dusk. / Dawn.[media:img-a][media:img-1]!'
      );
    });

    it('replace what was selected, and nothing if they are refused', async () => {
      select(1, 6);
      give('paste', { files: [file('a.png')] });
      give('paste', { html: `<img src="${inside()}">` });
      select(13);

      await expect(finished(null)).resolves.toBe('[media:img-1] / Dawn.');
    });

    it.each([
      [
        'in front of it',
        'It is late.',
        '',
        'It is late. / Dusk[media:img-a]. / Dawn.',
      ],
      ['behind it', '', 'Night.', 'Dusk[media:img-a]. / Dawn. / Night.'],
    ])(
      'keep their place when a co-author writes %s',
      async (_, before, behind, expected) => {
        await drop({ files: [file('a.png')] });
        // Yjs replaces the whole text by the new one.
        const { doc, tr } = view.state;
        const added = (text: string) =>
          text
            ? [
                extendedSchema.node('paragraph', null, [
                  extendedSchema.text(text),
                ]),
              ]
            : [];
        const paragraphs = [
          ...added(before),
          ...doc.children,
          ...added(behind),
        ];
        view.dispatch(tr.replaceWith(0, doc.content.size, paragraphs));

        await expect(finished()).resolves.toBe(expected);
      }
    );

    it('keep a place in what a co-author has replaced', async () => {
      await drop({ files: [file('a.png')] });
      const { doc, tr } = view.state;
      view.dispatch(
        tr.replaceWith(0, doc.content.size, [
          extendedSchema.node('paragraph', null, [
            extendedSchema.text('Noon!'),
          ]),
          doc.child(1),
        ])
      );
      await expect(finished()).resolves.toBe('[media:img-a]Noon! / Dawn.');
    });
  });

  it('are left to the editor without a project', () => {
    project = null;
    give('paste', { html: `<p>Text<img src="${inside()}"></p>` });
    expect(textOf(view.state.doc)).toContain('Text[data:image/png');
  });

  it('wait while something else fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    host.saveImage.mockRejectedValueOnce(new Error('The database is closed'));

    await expect(paste({ files: [file('a.png')] })).resolves.toBe(
      'Dusk. / Dawn.'
    );
    await expect(paste({ files: [file('b.png')] })).resolves.toBe(
      'Dusk. / Dawn.[media:img-1]'
    );
  });

  describe('from another project', () => {
    /** The clipboard after everything was copied in a chapter of that project. */
    function copyFrom(from: string, address: string): string {
      const { image, paragraph } = extendedSchema.nodes;
      const { doc } = EditorState.create({
        doc: extendedSchema.node('doc', null, [
          paragraph.create(null, [
            extendedSchema.text('The map: '),
            image.create({ src: address, alt: 'Map' }),
          ]),
        ]),
      });
      project = from;
      const { dom } = view.serializeForClipboard(
        doc.slice(0, doc.content.size)
      );
      project = PROJECT;
      return dom.innerHTML;
    }

    it.each(['media:img-7', 'media://img-7.png'])(
      'come along: %s',
      async address => {
        const html = copyFrom('bob/atlas', address);

        await expect(paste({ html })).resolves.toBe(
          'Dusk. / Dawn. / The map: [media:img-1 "Map"]'
        );
        expect(host.copyImage).toHaveBeenCalledWith(
          PROJECT,
          'bob/atlas',
          'img-7'
        );
      }
    );

    it('are left out if they are not on this device', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      host.copyImage.mockRejectedValue(new Error("It isn't here"));

      await expect(
        paste({ html: copyFrom('bob/atlas', 'media:img-7') })
      ).resolves.toBe('Dusk. / Dawn. / The map: ');
      expect(host.sayImagesLeftOut).toHaveBeenCalledWith(1);
    });

    it('are left out if nobody has copied them there', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const forged =
        '<p>Text<img src="media:cover" data-project="bob/atlas"></p>';
      const otherImage = copyFrom('bob/atlas', 'media:img-7').replace(
        'media:img-7',
        'media:cover'
      );

      await expect(paste({ html: forged })).resolves.toBe('Dusk. / Dawn.Text');
      await expect(paste({ html: otherImage })).resolves.toBe(
        'Dusk. / Dawn.Text / The map: '
      );
      expect(host.copyImage).not.toHaveBeenCalled();
      expect(host.sayImagesLeftOut.mock.calls).toEqual([[1], [1]]);
    });

    it('come along in a browser that stores nothing', async () => {
      vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
        throw new DOMException('It is full', 'QuotaExceededError');
      });
      localStorage.clear();

      await paste({ html: copyFrom('bob/atlas', 'media:img-7') });
      expect(host.copyImage).toHaveBeenCalledTimes(1);
    });

    it('stay as they are if it is this one, or if they are on the web', async () => {
      const address = 'https://example.org/map.png';
      await paste({ html: copyFrom(PROJECT, 'media:img-7') });
      await expect(
        paste({ html: copyFrom('bob/atlas', address) })
      ).resolves.toBe(
        `Dusk. / Dawn. / The map: [media:img-7 "Map"] / The map: [${address} "Map"]`
      );
      expect(host.copyImage).not.toHaveBeenCalled();
    });

    it('say so on nothing but the images of the project', () => {
      expect(copyFrom('bob/atlas', 'media:img-7')).toContain(
        'data-project="bob/atlas"'
      );
      expect(
        copyFrom('bob/atlas', 'https://example.org/map.png')
      ).not.toContain('data-project');
    });
  });

  describe('that are dropped', () => {
    it('arrive where they are dropped, in their order', async () => {
      await expect(
        drop({ files: [file('a.png'), file('b.png')] })
      ).resolves.toBe('Dusk[media:img-1][media:img-2]. / Dawn.');
      expect(document.activeElement).toBe(view.dom);
    });

    it('are stored if they are inside a dropped text', async () => {
      const html = `<p>, <img src="${inside()}"> at last</p>`;
      await expect(drop({ html })).resolves.toBe(
        'Dusk, [media:img-1] at last. / Dawn.'
      );
    });

    it('only move if they are dragged inside the text', async () => {
      const image = extendedSchema.nodes['image'].create({
        src: 'media:img-7',
      });
      view.dispatch(view.state.tr.replaceSelectionWith(image));
      const at = view.state.doc.content.size - 2;
      const from = EditorState.create({ doc: view.state.doc });
      view.dispatch(
        view.state.tr.setSelection(
          Selection.findFrom(from.doc.resolve(at), 1) ?? view.state.selection
        )
      );
      view.dragging = {
        slice: view.state.doc.slice(at, at + 1),
        move: false,
      };

      await expect(
        drop({
          html: '<img src="media:img-7">',
          files: [file('image.png')],
        })
      ).resolves.toBe('Dusk[media:img-7]. / Dawn.[media:img-7]');
      expect(host.saveImage).not.toHaveBeenCalled();
    });

    it('are left to the editor away from the text', () => {
      vi.spyOn(view, 'posAtCoords').mockReturnValue(null);
      give('drop', { files: [file('a.png')] });
      expect(host.saveImage).not.toHaveBeenCalled();
    });
  });

  describe('with a very long text', () => {
    const text = 'é'.repeat(MAX_PASTE_BYTES / 2);

    it.each<[string, Contents]>([
      ['alone', {}],
      ['and an image of it', { files: [file('image.png')] }],
    ])('are not pasted: %s', async (_, others) => {
      const html = `<p>${text}!</p>`;
      const contents = { html, text: `${text}!`, ...others };
      const event = give('paste', contents);

      expect(event.defaultPrevented).toBe(true);
      expect(host.sayTooLarge.mock.calls).toEqual([
        [MAX_PASTE_BYTES + 1, MAX_PASTE_BYTES],
      ]);
      await expect(paste({})).resolves.toBe('Dusk. / Dawn.');
    });

    it('are pasted up to the limit', async () => {
      await expect(paste({ text })).resolves.toBe(`Dusk. / Dawn.${text}`);
      expect(host.sayTooLarge).not.toHaveBeenCalled();
    });
  });
});
