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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { NovelPicturesService } from './novel-pictures.service';
import { type ProjectNovel, VisualNovelService } from './visual-novel.service';

const { paragraph, step } = storyBlocks;

describe('NovelExportService', () => {
  let project: FakeProjectState;
  let builder: MockProxy<NovelBuildService>;
  let pictures: MockProxy<NovelPicturesService>;
  let http: HttpTestingController;
  let service: NovelExportService;
  let novel: ProjectNovel;
  let downloads: string[];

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

  /** Export, answering the request for the player. */
  async function run() {
    const exporting = service.export(novel);
    await vi.waitFor(() =>
      http.expectOne('assets/visual-novel/player.js').flush('/* player */')
    );
    return exporting;
  }

  beforeEach(() => {
    project = new FakeProjectState([
      conversationElement('c1', 'Arrival'),
      novelWith({ chapters: ['c1'], author: 'Mira' }),
    ]);
    builder = mock<NovelBuildService>();
    builder.syncChapters.mockResolvedValue([]);
    builder.build.mockImplementation(n => Promise.resolve(built(n)));
    pictures = mock<NovelPicturesService>();
    pictures.dataUris.mockResolvedValue({
      'media://sky.png': 'data:image/png;base64,c2t5',
    });
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideHttpClientTesting(),
        { provide: ProjectStateService, useValue: project },
        { provide: NovelBuildService, useValue: builder },
        { provide: NovelPicturesService, useValue: pictures },
        { provide: LoggerService, useValue: mock<LoggerService>() },
      ],
    });
    service = TestBed.inject(NovelExportService);
    http = TestBed.inject(HttpTestingController);
    novel = TestBed.inject(VisualNovelService).novel('novel')!;
    downloads = [];
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:page');
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      downloads.push(this.download);
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it('downloads one page with everything in it', async () => {
    const { file, missingPictures, warnings } = await run();
    expect(downloads).toEqual(['the-harbour.html']);
    expect(missingPictures).toEqual([]);
    expect(warnings).toEqual([]);

    const html = await file.text();
    const page = new DOMParser().parseFromString(html, 'text/html');
    expect(page.title).toBe('The Harbour');
    expect(html).toContain('data:image/png;base64,c2t5');
    expect(html).toContain('/* player */');
    // Text of the story cannot end the script that holds it.
    expect(html).not.toContain('Fog </script>');
    expect(page.querySelectorAll('[src], link[href]')).toHaveLength(0);
  });

  it('reads the chapters after fetching the newest', async () => {
    builder.syncChapters.mockResolvedValue(['Arrival']);
    const { warnings } = await run();
    expect(warnings).toEqual(['Arrival']);
    expect(builder.syncChapters.mock.invocationCallOrder[0]).toBeLessThan(
      builder.build.mock.invocationCallOrder[0]
    );
  });

  it('says which pictures are missing', async () => {
    pictures.dataUris.mockResolvedValue({});
    expect((await run()).missingPictures).toEqual(['media://sky.png']);
  });
});
