import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Element, ElementType, type Project } from '@inkweld/index';
import { createDefaultPublishPlan } from '@models/publish-plan';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { LoggerService } from '../core/logger.service';
import { DocumentService } from '../project/document.service';
import { ProjectStateService } from '../project/project-state.service';
import { type DocumentNode } from './document-node';
import {
  type DocumentTextOptions,
  DocumentTextService,
} from './document-text.service';
import { elementPlanItem } from './plan-contents';

const text = (value: string): DocumentNode => ({ type: 'text', text: value });
const paragraph = (...content: DocumentNode[]): DocumentNode => ({
  type: 'paragraph',
  content,
});
const heading = (level: number): DocumentNode => ({
  type: 'heading',
  attrs: { level },
  content: [text('Title')],
});

describe('DocumentTextService', () => {
  const project = signal<Project | undefined>(undefined);
  const elements = signal<Element[]>([]);
  const logger = { warn: vi.fn() };
  const getDocumentContent = vi.fn<DocumentService['getDocumentContent']>();
  let service: DocumentTextService;
  let warnings: string[];

  beforeEach(() => {
    project.set({ username: 'ann', slug: 'inn' } as Project);
    elements.set([]);
    logger.warn.mockReset();
    getDocumentContent.mockReset();
    warnings = [];
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        { provide: DocumentService, useValue: { getDocumentContent } },
        { provide: ProjectStateService, useValue: { project, elements } },
        { provide: LoggerService, useValue: logger },
      ],
    });
    service = TestBed.inject(DocumentTextService);
  });

  /** What a writer gets of a document that holds `content`. */
  async function contentOf(
    content: unknown,
    options: Partial<DocumentTextOptions> = {}
  ): Promise<DocumentNode[] | null> {
    getDocumentContent.mockResolvedValue(content);
    const write = vi.fn((_blocks: DocumentNode[]) => 'printed');
    const printed = await service.print(
      'chapter-1',
      { name: 'Chapter 1', typography: null, warnings, ...options },
      write
    );
    expect(printed).toBe(write.mock.calls.length > 0 ? 'printed' : '');
    return write.mock.calls[0]?.[0] ?? null;
  }

  it('hands the blocks of a document to the writer', async () => {
    const blocks = [paragraph(), paragraph(text('Rain.'))];

    expect(await contentOf(blocks)).toEqual(blocks);
    expect(await contentOf({ type: 'doc', content: blocks })).toEqual(blocks);
    expect(warnings).toEqual([]);
  });

  it.each([
    ['chapter-1', 'ann:inn:chapter-1'],
    ['bo:sea:chapter-1', 'bo:sea:chapter-1'],
  ])('reads the element %s as the document %s', async (elementId, expected) => {
    const options = { name: 'Chapter 1', typography: null, warnings };

    await service.print(elementId, options, () => '');

    expect(getDocumentContent).toHaveBeenCalledExactlyOnceWith(expected);
  });

  it('typesets it in the language of the book, unless it stays as typed', async () => {
    const typed = [paragraph(text('"Rain" -- again'))];

    expect(await contentOf(typed)).toEqual(typed);
    expect(await contentOf(typed, { typography: 'de' })).toEqual([
      paragraph(text('„Rain“ – again')),
    ]);
  });

  it('marks the blocks that run against the book, where a format shows it', async () => {
    const mixed = [paragraph(text('Rain.')), paragraph(text('גשם.'))];

    expect(await contentOf(mixed)).toEqual(mixed);
    expect(await contentOf(mixed, { direction: 'ltr' })).toEqual([
      paragraph(text('Rain.')),
      { ...paragraph(text('גשם.')), dir: 'rtl' },
    ]);
  });

  it('puts its headings below the one of the document', async () => {
    const levels = async (headingLevel?: number) =>
      (await contentOf([heading(1), heading(2)], { headingLevel }))?.map(
        node => node.attrs?.['level']
      );

    expect(await levels()).toEqual([1, 2]);
    expect(await levels(2)).toEqual([2, 3]);
  });

  it('prints a conversation with the names of its speakers', async () => {
    elements.set([
      { id: 'mia', name: 'Mia', type: ElementType.Worldbuilding } as Element,
    ]);
    const speech = {
      type: 'speech',
      attrs: { speakerId: 'mia' },
      content: [{ type: 'dialogue', content: [text('Rain.')] }],
    };

    expect(JSON.stringify(await contentOf([speech]))).toContain('Mia');
  });

  it.each<[string, unknown]>([
    ['is not on this device', null],
    ['has no blocks', []],
    ['has an empty line', [paragraph()]],
    ['has only blanks', [paragraph(text(' \u00a0\n'))]],
    [
      'has an empty list',
      [{ type: 'bullet_list', content: [{ type: 'list_item' }] }],
    ],
  ])('tells the writer about a document that %s', async (_what, content) => {
    expect(await contentOf(content)).toBeNull();
    expect(warnings).toEqual(['No text was found for “Chapter 1”']);
  });

  it.each(['image', 'horizontal_rule', 'table', 'elementRef'])(
    'prints a document that holds nothing but one %s',
    async type => {
      expect(await contentOf([paragraph({ type })])).not.toBeNull();
      expect(warnings).toEqual([]);
    }
  );

  it.each([
    [
      'read',
      () => getDocumentContent.mockRejectedValue(new Error('storage')),
      () => 'printed',
    ],
    [
      'written',
      () => getDocumentContent.mockResolvedValue([paragraph(text('Rain.'))]),
      () => Promise.reject(new Error('storage')),
    ],
  ])(
    'goes on without a document that cannot be %s',
    async (_how, set, write) => {
      set();

      const printed = await service.print(
        'chapter-1',
        { name: 'Chapter 1', typography: null, warnings },
        write
      );

      expect(printed).toBe('');
      expect(warnings).toEqual([
        "“Chapter 1” couldn't be read, so its text is missing",
      ]);
      expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
        'DocumentText',
        'Failed to print ann:inn:chapter-1',
        expect.any(Error)
      );
    }
  );

  describe('directionOf', () => {
    const HEBREW = 'הגשם ירד כל הלילה על הנמל';
    const ENGLISH = 'The rain fell all night on the harbour';
    const { Folder, Item, Worldbuilding } = ElementType;

    interface Entry {
      name?: string;
      type?: ElementType;
      content?: string | string[];
      isNote?: boolean;
      isListed?: boolean;
    }

    /** The direction of a book that lists some of the elements of a project. */
    function directionOf(
      entries: Entry[],
      { title = '', language = 'en' } = {}
    ): Promise<string> {
      const written = new Map(
        entries.map(({ content }, index) => [`ann:inn:${index}`, content])
      );
      getDocumentContent.mockImplementation(id => {
        const content = written.get(id);
        return content === undefined
          ? Promise.reject(new Error('storage'))
          : Promise.resolve(
              [content].flat().map(line => paragraph(text(line)))
            );
      });
      elements.set(
        entries.map(({ name = '', type = Item, isNote }, index): Element => ({
          id: `${index}`,
          name,
          type,
          level: type === Folder ? 0 : 1,
          parentId: null,
          order: index,
          expandable: type === Folder,
          version: 1,
          metadata: isNote ? { role: 'note' } : {},
        }))
      );
      const plan = createDefaultPublishPlan(title, 'Ann');
      return service.directionOf({
        ...plan,
        metadata: { ...plan.metadata, language },
        items: entries.flatMap(({ type = Item, isListed = true }, index) =>
          isListed ? [elementPlanItem(`${index}`, type)] : []
        ),
      });
    }

    it.each(['he', 'ar-EG', 'fa'])(
      'takes the word of a plan in %s',
      async language => {
        const book = { title: ENGLISH, language };

        expect(await directionOf([{ content: ENGLISH }], book)).toBe('rtl');
        expect(getDocumentContent).not.toHaveBeenCalled();
      }
    );

    it('goes by the words of a book that is said to be in English', async () => {
      expect(await directionOf([])).toBe('ltr');
      expect(await directionOf([], { title: HEBREW })).toBe('rtl');
      expect(await directionOf([{ content: HEBREW }])).toBe('rtl');
      expect(await directionOf([{ content: ENGLISH }])).toBe('ltr');
      expect(await directionOf([{ content: HEBREW }], { title: 'Rain' })).toBe(
        'rtl'
      );
      expect(await directionOf([{ content: ENGLISH }], { title: 'גשם' })).toBe(
        'ltr'
      );
    });

    it('counts the words of each paragraph on their own', async () => {
      const content = ['Rain', 'גשם', 'ים'];

      expect(await directionOf([{ content }])).toBe('rtl');
    });

    it('lets a mark at the beginning of a chapter speak for its line only', async () => {
      const content = ['\u200e*** גשם ***', HEBREW, HEBREW];

      expect(await directionOf([{ content }])).toBe('rtl');
    });

    it('counts no names of canvases and charts, which are not printed', async () => {
      const book = [
        { name: 'גשם ירד כל הלילה', type: ElementType.Canvas },
        { name: 'הנמל', type: ElementType.RelationshipChart },
        { content: 'The rain' },
      ];

      expect(await directionOf(book)).toBe('ltr');
    });

    it('counts the names of characters and places, which have no text', async () => {
      const places = ['נמל', 'מגדלור'].map(name => ({
        name,
        type: Worldbuilding,
      }));

      expect(await directionOf(places)).toBe('rtl');
      expect(getDocumentContent).not.toHaveBeenCalled();
    });

    it('goes by the chapters that it can read', async () => {
      const chapters = [{ name: 'One' }, { content: HEBREW }];

      expect(await directionOf(chapters)).toBe('rtl');
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('leaves out what the book leaves out', async () => {
      const folder = { name: 'גשם', type: Folder };
      const chapter = { content: HEBREW, isListed: false };
      const note = {
        content: ENGLISH.repeat(3),
        isNote: true,
        isListed: false,
      };
      const other = { type: Folder, isListed: false };

      expect(
        await directionOf([
          folder,
          chapter,
          note,
          other,
          { ...note, isNote: false },
        ])
      ).toBe('rtl');
      expect(getDocumentContent).toHaveBeenCalledExactlyOnceWith('ann:inn:1');
    });

    it('stops reading when it has seen enough words', async () => {
      const chapter = { content: `${HEBREW} `.repeat(30) };
      const others = Array.from({ length: 5 }, () => ({ content: ENGLISH }));

      expect(await directionOf([chapter, chapter, ...others])).toBe('rtl');
      expect(getDocumentContent).toHaveBeenCalledTimes(2);
    });
  });
});
