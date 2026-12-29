import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Element, ElementType, type Project } from '@inkweld/index';
import {
  BackmatterType,
  ChapterHeadingStyle,
  createDefaultPublishPlan,
  FrontmatterType,
  type PublishPlan,
  type PublishPlanItem,
  PublishPlanItemType,
  SeparatorStyle,
} from '@models/publish-plan';
import JSZip from '@progress/jszip-esm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createCoverSourceMock } from '../../../testing/cover-source.mock';
import { skipTimerWaits } from '../../../testing/skip-timer-waits';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { createTypstMock } from '../../../testing/typst.mock';
import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { LocalStorageService } from '../local/local-storage.service';
import { MediaSyncService } from '../local/media-sync.service';
import { CoverSourceService } from '../project/cover-source.service';
import { DocumentService } from '../project/document.service';
import { ProjectStateService } from '../project/project-state.service';
import { type DocumentNode } from './document-node';
import { EpubGeneratorService } from './epub-generator.service';
import { HtmlGeneratorService } from './html-generator.service';
import { HtmlSiteGeneratorService } from './html-site-generator.service';
import { PdfGeneratorService } from './pdf-generator.service';
import { elementPlanItem } from './plan-contents';
import { PublishTypstEmitterService } from './publish-typst-emitter.service';
import { TypstService } from './typst.service';
import {
  type RenderedWorldbuildingEntry,
  WorldbuildingPublishRendererService,
} from './worldbuilding-publish-renderer.service';

const { Folder, Item, Worldbuilding } = ElementType;

/** What a writer can give a book besides its chapters, and what they hold. */
const PARTS = [
  'title',
  'subtitle',
  'author',
  'description',
  'series',
  'copyright',
  'dedication title',
  'dedication',
  'foreword title',
  'foreword',
  'afterword title',
  'afterword',
  'contents title',
  'chapter',
  'folder',
  'scene',
  'people',
  'person',
  'section title',
  'separator',
  'paragraph',
  'heading',
  'quotation',
  'item',
  'cell',
  'entry',
  'kind of entry',
  'entry description',
  'tab',
  'field',
  'value',
  'line of a long value',
  'point of a long value',
  'link',
  'tab with a text',
  'text of a tab',
  'chapter with a title of its own',
  'own title',
] as const;
type Part = (typeof PARTS)[number];

interface Book {
  language: string;
  /** Words of the language in which the book is written. */
  own: string;
  /** A word that runs the other way. */
  other: string;
  otherWay: 'ltr' | 'rtl';
}
const ENGLISH: Book = {
  language: 'en',
  own: 'The harbour lay quiet under the snow.',
  other: 'גשם',
  otherWay: 'rtl',
};
const HEBREW: Book = {
  language: 'he',
  own: 'הנמל היה שקט מתחת לשלג.',
  other: 'Rain',
  otherWay: 'ltr',
};

/** The name of a trait, as in a stat block. It counts with what follows it. */
const TRAIT = 'Amphibious.';

/**
 * A book in which everything runs the other way, except for the many words of
 * its first chapter. Each part has a number, so that it is found again.
 */
function contraryBook({ language, own, other }: Book) {
  const say = (part: Part) => `${other} ${PARTS.indexOf(part)}`;
  const block = (
    type: string,
    ...content: (string | DocumentNode)[]
  ): DocumentNode => ({
    type,
    content: content.map(child =>
      typeof child === 'string' ? { type: 'text', text: child } : child
    ),
  });
  const line = (part: Part) => block('paragraph', say(part));
  const chapters: Record<string, DocumentNode[]> = {
    chapter: [
      block('paragraph', `${own} `.repeat(60)),
      { ...block('heading', say('heading')), attrs: { level: 2 } },
      line('paragraph'),
      block('blockquote', line('quotation')),
      block(
        'bullet_list',
        block('list_item', block('paragraph', own)),
        block('list_item', line('item'))
      ),
      block(
        'table',
        block('table_row', block('table_cell', block('paragraph', own))),
        block('table_row', block('table_cell', line('cell')))
      ),
    ],
    scene: [block('paragraph', own)],
    'chapter with a title of its own': [
      { ...block('heading', say('own title')), attrs: { level: 1 } },
      block('paragraph', own),
    ],
    tale: [line('text of a tab')],
  };

  const element = (id: Part, type: ElementType, level = 0): Element => ({
    id,
    name: say(id),
    type,
    level,
    parentId: null,
    order: 0,
    expandable: type === Folder,
    version: 1,
    metadata: {},
  });
  const elements = [
    element('chapter', Item),
    element('folder', Folder),
    element('scene', Item, 1),
    element('people', Folder),
    element('person', Worldbuilding, 1),
    element('chapter with a title of its own', Item),
  ];

  const entry = (title: string): RenderedWorldbuildingEntry => ({
    elementId: 'entry',
    title,
    schemaLabel: say('kind of entry'),
    layout: 'card',
    description: say('entry description'),
    tabs: [
      {
        key: 'tab',
        label: say('tab'),
        fields: [
          {
            key: 'field',
            label: say('field'),
            rawValue: '',
            displayValue: say('value'),
            type: 'text',
          },
          {
            key: 'long',
            label: own,
            rawValue: '',
            displayValue: [
              say('line of a long value'),
              `- ${say('point of a long value')}`,
              `${TRAIT} ${other}`,
            ].join('\n'),
            type: 'textarea',
          },
          {
            key: 'links',
            label: own,
            rawValue: [],
            displayValue: say('link'),
            type: 'relationship',
            links: [{ id: 'nobody', name: say('link') }],
          },
        ],
      },
      {
        key: 'tale',
        label: say('tab with a text'),
        fields: [],
        proseDocumentId: 'ann:inn:tale',
      },
    ],
  });

  const matter = (
    type: PublishPlanItemType.Frontmatter | PublishPlanItemType.Backmatter,
    contentType: FrontmatterType | BackmatterType,
    title?: Part,
    text?: Part
  ) =>
    ({
      id: `${type}-${contentType}`,
      type,
      contentType,
      customTitle: title && say(title),
      customContent: text && say(text),
    }) as PublishPlanItem;
  const { Frontmatter, Backmatter } = PublishPlanItemType;
  const defaults = createDefaultPublishPlan('', '');
  const plan: PublishPlan = {
    ...defaults,
    metadata: {
      language,
      title: say('title'),
      subtitle: say('subtitle'),
      author: say('author'),
      description: say('description'),
      series: say('series'),
      copyright: say('copyright'),
    },
    options: {
      ...defaults.options,
      includeCover: false,
      includeToc: true,
      chapterHeadingStyle: ChapterHeadingStyle.DocumentName,
    },
    items: [
      matter(Frontmatter, FrontmatterType.TitlePage),
      matter(Frontmatter, FrontmatterType.Copyright),
      matter(
        Frontmatter,
        FrontmatterType.Dedication,
        'dedication title',
        'dedication'
      ),
      matter(Frontmatter, FrontmatterType.Custom, 'foreword title', 'foreword'),
      {
        id: 'contents',
        type: PublishPlanItemType.TableOfContents,
        title: say('contents title'),
      } as PublishPlanItem,
      elementPlanItem('chapter', Item),
      {
        id: 'separator',
        type: PublishPlanItemType.Separator,
        style: SeparatorStyle.SceneBreak,
        customText: say('separator'),
      },
      elementPlanItem('folder', Folder),
      elementPlanItem('people', Folder),
      elementPlanItem('chapter with a title of its own', Item),
      {
        id: 'section',
        type: PublishPlanItemType.Worldbuilding,
        categories: ['all'],
        format: 'appendix',
        title: say('section title'),
      },
      matter(Backmatter, BackmatterType.Custom, 'afterword title', 'afterword'),
    ],
  };

  return {
    plan,
    elements,
    contentOf: (documentId: string) =>
      chapters[documentId.split(':').at(-1) ?? ''] ?? null,
    /** One entry for each folder of people, and one for the section. */
    entriesOf: (shown: Element[]) => [
      entry(shown.length === 1 ? shown[0].name : say('entry')),
    ],
    partsIn(text: string): string[] {
      const parts = new RegExp(String.raw`${other} (\d+)`, 'g');
      return [
        ...(text.includes(own) ? [OWN_WORDS] : []),
        ...[...text.matchAll(parts)].map(([, index]) => PARTS[Number(index)]),
      ];
    },
  };
}
type ContraryBook = ReturnType<typeof contraryBook>;

/** What is written the same way as the book. */
const OWN_WORDS = 'own words';

/** Which way each part of a book runs: `either` if not everywhere the same. */
class Directions {
  private readonly found = new Map<string, string>();

  add(part: string, direction: string): void {
    const before = this.found.get(part) ?? direction;
    this.found.set(part, before === direction ? direction : 'either');
  }

  toObject(): Record<string, string> {
    return Object.fromEntries(this.found);
  }
}

/** What a finished book has to show, if `missing` isn't printed in its format. */
function expected(ownWay: string, otherWay: string, missing: Part[]) {
  const parts = PARTS.filter(part => !missing.includes(part));
  return {
    [OWN_WORDS]: ownWay,
    ...Object.fromEntries(parts.map(part => [part, otherWay])),
  };
}

/** Which way the parts of a book run on its pages. */
function directionsOnPages(
  pages: string[],
  type: DOMParserSupportedType,
  book: ContraryBook
) {
  const directions = new Directions();
  for (const page of pages) {
    const parsed = new DOMParser().parseFromString(page, type);
    const texts = parsed.createTreeWalker(
      parsed.querySelector('body')!,
      NodeFilter.SHOW_TEXT
    );
    while (texts.nextNode()) {
      const { textContent, parentElement } = texts.currentNode;
      const around = parentElement?.closest('[dir]')?.getAttribute('dir');
      for (const part of book.partsIn(textContent ?? '')) {
        directions.add(part, around ?? 'none');
      }
    }
  }
  return directions.toObject();
}

/** Which way the parts of a book run in the markup that Typst prints. */
function directionsInMarkup(markup: string, book: ContraryBook) {
  const directions = new Directions();
  const open: string[] = [];
  const pieces = markup.split(
    /(#turned\((?:ltr|rtl)\)\[|[[\]\u2066\u2067\u2069])/
  );
  for (const piece of pieces) {
    if (piece === '\u2066') open.push('ltr');
    else if (piece === '\u2067') open.push('rtl');
    else if (piece.startsWith('#turned(')) open.push(piece.slice(8, 11));
    else if (piece === '[') open.push('');
    else if (piece === ']' || piece === '\u2069') open.pop();
    for (const part of book.partsIn(piece)) {
      directions.add(part, open.filter(Boolean).at(-1) ?? 'none');
    }
  }
  return directions.toObject();
}

describe.each<[string, Book]>([
  ['English', ENGLISH],
  ['Hebrew', HEBREW],
])('a book in %s with parts that run the other way', (_, language) => {
  const { other, otherWay } = language;
  const isRtl = otherWay === 'ltr';
  /** A page says so only if it runs from right to left. */
  const ownWay = isRtl ? 'rtl' : 'none';
  let book: ContraryBook;
  let typst: ReturnType<typeof createTypstMock>;

  beforeEach(() => {
    book = contraryBook(language);
    typst = createTypstMock();
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            info: vi.fn(),
            warn: vi.fn(),
            error: vi.fn(),
          },
        },
        {
          provide: DocumentService,
          useValue: {
            getDocumentContent: (id: string) =>
              Promise.resolve(book.contentOf(id)),
          },
        },
        {
          provide: ProjectStateService,
          useValue: {
            project: signal({ username: 'ann', slug: 'inn' } as Project),
            elements: signal(book.elements),
            coverMediaId: signal(undefined),
          },
        },
        { provide: CoverSourceService, useValue: createCoverSourceMock() },
        { provide: LocalStorageService, useValue: {} },
        { provide: SetupService, useValue: { getMode: () => 'local' } },
        { provide: MediaSyncService, useValue: {} },
        { provide: TypstService, useValue: typst },
        {
          provide: WorldbuildingPublishRendererService,
          useValue: {
            holdRelationships: vi.fn(),
            releaseRelationships: vi.fn(),
            renderItem: (_item: unknown, shown: Element[]) =>
              Promise.resolve(book.entriesOf(shown)),
          },
        },
      ],
    });
    skipTimerWaits();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  async function unzipped(
    file: Blob | undefined
  ): Promise<Map<string, string>> {
    const zip = await new JSZip().loadAsync(file!);
    const files = Object.values(zip.files).filter(({ dir }) => !dir);
    const texts = await Promise.all(files.map(found => found.async('string')));
    return new Map(files.map(({ name }, index) => [name, texts[index]]));
  }

  it('turns them round in a web page', async () => {
    const { file } = await TestBed.inject(HtmlGeneratorService).generateHtml(
      book.plan
    );
    const page = await file!.text();

    expect(directionsOnPages([page], 'text/html', book)).toEqual(
      expected(ownWay, otherWay, ['description', 'series'])
    );
    expect(page).toContain(
      `<p${isRtl ? ' dir="ltr"' : ''}><strong><em>${TRAIT}</em></strong> ${other}</p>`
    );
  });

  it('turns them round on every page of a website', async () => {
    const { file } = await TestBed.inject(
      HtmlSiteGeneratorService
    ).generateSite(book.plan);
    const files = await unzipped(file);
    const pages = [...files].flatMap(([name, text]) =>
      name.endsWith('.html') ? [text] : []
    );

    expect(directionsOnPages(pages, 'text/html', book)).toEqual(
      // Its first page brings the contents, and each chapter has its own.
      expected(ownWay, otherWay, ['contents title', 'separator', 'series'])
    );
  });

  it('turns them round in an e-book', async () => {
    const { file } = await TestBed.inject(EpubGeneratorService).generateEpub(
      book.plan
    );
    const files = await unzipped(file);
    const pages = [...files].flatMap(([name, text]) =>
      name.endsWith('.xhtml') ? [text] : []
    );
    const start = isRtl ? 'right' : 'left';
    const styles = files.get('OEBPS/styles.css');

    expect(directionsOnPages(pages, 'application/xhtml+xml', book)).toEqual(
      expected(ownWay, otherWay, ['description', 'kind of entry'])
    );
    expect(
      files
        .get('OEBPS/content.opf')!
        .includes('page-progression-direction="rtl"')
    ).toBe(isRtl);
    expect(styles).toContain(`nav#toc ol ol { padding-${start}: 1.5em; }`);
    expect(styles).toContain(`.ink-doc-indent-1 { margin-${start}: 2em; }`);
  });

  it('turns them round in a PDF', async () => {
    const { success } = await TestBed.inject(PdfGeneratorService).generatePdf(
      book.plan
    );

    const { rules, text } = typst.book();
    const direction = isRtl ? 'rtl' : 'ltr';

    expect(success).toBe(true);
    expect(rules).toContain(`#set text(dir: ${direction})`);
    expect(rules).toContain(
      TestBed.inject(PublishTypstEmitterService).emitPreamble(
        book.plan.styles,
        direction
      )
    );
    expect(text).toContain(
      `${isRtl ? '#turned(ltr)[' : '\n\n'}#strong[#emph[${TRAIT}]] ${other}`
    );
    expect(directionsInMarkup(text, book)).toEqual(
      expected('none', otherWay, [
        'chapter with a title of its own',
        'contents title',
        'description',
        'folder',
        'kind of entry',
        'series',
      ])
    );
  });

  it('turns round a name that stands only in the contents of a PDF', async () => {
    book.plan.options.chapterHeadingStyle = ChapterHeadingStyle.None;
    await TestBed.inject(PdfGeneratorService).generatePdf(book.plan);
    const { text } = typst.book();

    expect(text).toMatch(
      new RegExp(String.raw`#chapter-start\[.${other} \d+.\]`)
    );
    expect(directionsInMarkup(text, book)).toMatchObject({
      chapter: otherWay,
      scene: otherWay,
    });
  });
});
