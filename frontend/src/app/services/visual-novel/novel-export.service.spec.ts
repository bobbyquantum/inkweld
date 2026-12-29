import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  buildStoryGraph,
  compileNovel,
  type DocNode,
} from '@inkweld/visual-novel';
import { LoggerService } from '@services/core/logger.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mock, type MockProxy } from 'vitest-mock-extended';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  conversationElement,
  FakeProjectState,
  novelWith,
  storyBlocks,
} from '../../../testing/visual-novel-testing';
import { type BuiltNovel, NovelBuildService } from './novel-build.service';
import { NovelExportService } from './novel-export.service';
import { NovelFontsService } from './novel-fonts.service';
import { NovelPicturesService } from './novel-pictures.service';
import { type ProjectNovel, VisualNovelService } from './visual-novel.service';

const { paragraph, step } = storyBlocks;

describe('NovelExportService', () => {
  let project: FakeProjectState;
  let builder: MockProxy<NovelBuildService>;
  let pictures: MockProxy<NovelPicturesService>;
  let fonts: MockProxy<NovelFontsService>;
  let http: HttpTestingController;
  let service: NovelExportService;
  let novel: ProjectNovel;

  function built({ element, config }: ProjectNovel): BuiltNovel {
    const content = [
      step('background', { src: 'media://sky.png' }),
      paragraph('Fog </script> over the harbour.'),
    ].map(node => node.toJSON() as DocNode);
    const compiled = compileNovel({
      id: element.id,
      name: element.name,
      config,
      chapters: [{ id: 'c1', title: 'Arrival', content }],
    });
    return { ...compiled, graph: buildStoryGraph(compiled.story) };
  }

  /** Make the page, answering the request for the player. */
  async function run() {
    const making = service.make(novel);
    await vi.waitFor(() =>
      http.expectOne('assets/visual-novel/player.js').flush('/* player */')
    );
    return making;
  }

  beforeEach(() => {
    project = new FakeProjectState([
      conversationElement('c1', 'Arrival'),
      novelWith({ chapters: ['c1'], author: 'Mira' }),
    ]);
    builder = mock<NovelBuildService>();
    builder.build.mockImplementation(n => Promise.resolve(built(n)));
    pictures = mock<NovelPicturesService>();
    pictures.dataUris.mockResolvedValue({
      'media://sky.png': 'data:image/png;base64,c2t5',
    });
    fonts = mock<NovelFontsService>();
    fonts.embed.mockResolvedValue({ rules: '@font-face{}', missing: 0 });
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideHttpClientTesting(),
        { provide: ProjectStateService, useValue: project },
        { provide: NovelBuildService, useValue: builder },
        { provide: NovelPicturesService, useValue: pictures },
        { provide: NovelFontsService, useValue: fonts },
        { provide: LoggerService, useValue: mock<LoggerService>() },
      ],
    });
    service = TestBed.inject(NovelExportService);
    http = TestBed.inject(HttpTestingController);
    novel = TestBed.inject(VisualNovelService).novel('novel')!;
  });

  it('makes one page with everything in it', async () => {
    const { file, warnings } = await run();
    expect(file.name).toBe('the-harbour.html');
    expect(warnings).toEqual([]);

    const html = await file.text();
    const page = new DOMParser().parseFromString(html, 'text/html');
    expect(page.title).toBe('The Harbour');
    expect(html).toContain('data:image/png;base64,c2t5');
    expect(html).toContain('/* player */');
    expect(html).toContain('@font-face{}');
    // Text of the story cannot end the script that holds it.
    expect(html).not.toContain('Fog </script>');
    expect(page.querySelectorAll('[src], link[href]')).toHaveLength(0);
  });

  it('says everything that is missing', async () => {
    pictures.dataUris.mockResolvedValue({});
    fonts.embed.mockResolvedValue({ rules: '', missing: 2 });
    builder.build.mockImplementation(n =>
      Promise.resolve({
        ...built(n),
        issues: [
          { code: 'missingChapter', chapterId: 'c2', detail: 'Morning' },
          { code: 'missingChapter', chapterId: 'gone', detail: '' },
        ],
      } as BuiltNovel)
    );
    expect((await run()).warnings.join(' ')).toMatch(
      /Morning\..*loaded: 1.*lettering/
    );
  });
});
