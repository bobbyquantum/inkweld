import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { picturesIn, type Story } from '@inkweld/visual-novel';
import { TranslocoService } from '@jsverse/transloco';
import { slugify } from '@utils/string-utils';
import { firstValueFrom } from 'rxjs';

import { novelPage, type PlayerStrings } from '../../../vn-player';
import { type BuiltNovel, NovelBuildService } from './novel-build.service';
import { NovelFontsService } from './novel-fonts.service';
import { NovelPicturesService } from './novel-pictures.service';
import { type ProjectNovel } from './visual-novel.service';

/** The bundled player, see `scripts/build-novel-player.ts`. */
const PLAYER_SCRIPT = 'assets/visual-novel/player.js';

/** A novel as one page that needs nothing else. */
export interface ExportedNovel {
  file: File;
  novel: BuiltNovel;
  /** What the page is missing, in words for the writer. */
  warnings: string[];
}

/** Turns a visual novel into a self-contained HTML file. */
@Injectable({ providedIn: 'root' })
export class NovelExportService {
  private readonly builder = inject(NovelBuildService);
  private readonly pictures = inject(NovelPicturesService);
  private readonly fonts = inject(NovelFontsService);
  private readonly transloco = inject(TranslocoService);
  private readonly http = inject(HttpClient);

  /** The words of the player itself, in the language of the app. */
  playerStrings(): PlayerStrings {
    return this.transloco.translateObject<PlayerStrings>('visualNovel.player');
  }

  /** Build the page from the chapters as they are on this device. */
  async make(novel: ProjectNovel): Promise<ExportedNovel> {
    const built = await this.builder.build(novel);
    const { file, missingPictures, missingFonts } = await this.page(
      built.story
    );
    const chapters = built.issues
      .filter(({ code, detail }) => code === 'missingChapter' && detail)
      .map(({ detail }) => detail)
      .join(', ');
    const count = missingPictures.length;
    return {
      file,
      novel: built,
      warnings: [
        ...(chapters ? [this.say('withoutText', { chapters })] : []),
        ...(count > 0 ? [this.say('withoutPictures', { count })] : []),
        ...(missingFonts > 0 ? [this.say('withoutFonts')] : []),
      ],
    };
  }

  private say(key: string, params?: Record<string, unknown>): string {
    return this.transloco.translate(`visualNovel.export.${key}`, params);
  }

  private async page(
    story: Story
  ): Promise<{ file: File; missingPictures: string[]; missingFonts: number }> {
    const references = picturesIn(story);
    const [images, fonts, script] = await Promise.all([
      this.pictures.dataUris(references),
      this.fonts.embed(story),
      firstValueFrom(this.http.get(PLAYER_SCRIPT, { responseType: 'text' })),
    ]);
    const html = novelPage(
      story,
      {
        lang: this.transloco.getActiveLang(),
        strings: this.playerStrings(),
        images,
      },
      { script, fonts: fonts.rules }
    );
    return {
      file: new File([html], `${slugify(story.title) || 'story'}.html`, {
        type: 'text/html',
      }),
      missingPictures: references.filter(r => !Object.hasOwn(images, r)),
      missingFonts: fonts.missing,
    };
  }
}
