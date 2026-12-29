import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  createNovelLook,
  designOf,
  type NovelTheme,
  type Story,
} from '@inkweld/visual-novel';
import { LoggerService } from '@services/core/logger.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';

import { NovelFontsService } from './novel-fonts.service';

const PATH = 'assets/visual-novel/fonts/';

describe('NovelFontsService', () => {
  const added: { family: string; source: string; range?: string }[] = [];
  let service: NovelFontsService;
  let http: HttpTestingController;

  const design = (theme: NovelTheme) => designOf(createNovelLook(theme));

  beforeEach(() => {
    added.length = 0;
    vi.stubGlobal(
      'FontFace',
      class {
        constructor(
          public family: string,
          public source: string,
          public options: FontFaceDescriptors
        ) {}
      }
    );
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        add: (face: {
          family: string;
          source: string;
          options: FontFaceDescriptors;
        }) =>
          added.push({
            family: face.family,
            source: face.source,
            range: face.options.unicodeRange,
          }),
      },
    });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClientTesting(),
        { provide: LoggerService, useValue: mock<LoggerService>() },
      ],
    });
    service = TestBed.inject(NovelFontsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, 'fonts');
  });

  it('tells the page of each file once', () => {
    service.use(design('fantasy'));
    const count = added.length;
    expect(added).toContainEqual({
      family: 'vn-pirata-one',
      source: `url(${PATH}pirata-one-latin-400.woff2)`,
      range: undefined,
    });
    expect(
      added.find(({ source }) => source.includes('latin-ext'))?.range
    ).toContain('U+0100');
    service.use(design('fantasy'));
    expect(added).toHaveLength(count);
  });

  it('does without in a browser that has no font loading', () => {
    Reflect.deleteProperty(document, 'fonts');
    service.use(design('fantasy'));
    expect(added).toEqual([]);
  });

  it('packs what a story uses, and counts what is missing', async () => {
    const packing = service.embed({
      look: design('horror'),
      title: 'Łódź',
    } as Story);
    http
      .expectOne(`${PATH}special-elite-latin-400.woff2`)
      .flush(new Blob(['font']));
    http
      .expectOne(`${PATH}rock-salt-latin-400.woff2`)
      .error(new ProgressEvent('error'));
    const { rules, missing } = await packing;
    expect(missing).toBe(1);
    expect(rules).toContain(
      `url(data:font/woff2;base64,${btoa('font')}) format("woff2")`
    );
    expect(rules).not.toContain('rock-salt');
    http.verify();
  });
});
