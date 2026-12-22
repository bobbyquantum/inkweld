import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { picturesIn, type Story } from '@inkweld/visual-novel';
import { TranslocoService } from '@jsverse/transloco';
import { PublishFormat } from '@models/publish-plan';
import { SharePermission } from '@models/published-file';
import { LoggerService } from '@services/core/logger.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { PublishedFilesService } from '@services/publish/published-files.service';
import { slugify } from '@utils/string-utils';
import { firstValueFrom } from 'rxjs';

import { novelPage, type PlayerStrings } from '../../../vn-player';
import { type BuiltNovel, NovelBuildService } from './novel-build.service';
import { NovelPicturesService } from './novel-pictures.service';
import { type ProjectNovel } from './visual-novel.service';

/** The bundled player, see `scripts/build-novel-player.ts`. */
const PLAYER_SCRIPT = 'assets/visual-novel/player.js';

/** A novel as one page that needs nothing else. */
export interface NovelPageFile {
  file: File;
  /** Pictures that could not be put in. */
  missingPictures: string[];
}

export interface ExportedNovel extends NovelPageFile {
  novel: BuiltNovel;
  /** Chapters whose newest text could not be fetched. */
  warnings: string[];
}

/** Turns a visual novel into a self-contained HTML file. */
@Injectable({ providedIn: 'root' })
export class NovelExportService {
  private readonly builder = inject(NovelBuildService);
  private readonly pictures = inject(NovelPicturesService);
  private readonly publishedFiles = inject(PublishedFilesService);
  private readonly projectState = inject(ProjectStateService);
  private readonly transloco = inject(TranslocoService);
  private readonly http = inject(HttpClient);
  private readonly logger = inject(LoggerService);

  /** The words of the player itself, in the language of the app. */
  playerStrings(): PlayerStrings {
    return this.transloco.translateObject<PlayerStrings>('visualNovel.player');
  }

  /** Fetch the newest chapters, build the page and download it. */
  async export(novel: ProjectNovel): Promise<ExportedNovel> {
    const warnings = await this.builder.syncChapters(novel);
    const built = await this.builder.build(novel);
    const page = await this.page(built.story);
    download(page.file);
    await this.keep(page.file, novel, built.story);
    return { ...page, novel: built, warnings };
  }

  async page(story: Story): Promise<NovelPageFile> {
    const references = picturesIn(story);
    const [images, script] = await Promise.all([
      this.pictures.dataUris(references),
      firstValueFrom(this.http.get(PLAYER_SCRIPT, { responseType: 'text' })),
    ]);
    const html = novelPage(
      story,
      {
        lang: this.transloco.getActiveLang(),
        strings: this.playerStrings(),
        images,
      },
      script
    );
    return {
      file: new File([html], `${slugify(story.title) || 'story'}.html`, {
        type: 'text/html',
      }),
      missingPictures: references.filter(r => !Object.hasOwn(images, r)),
    };
  }

  /** List it with the project's published files, from where it can be shared. */
  private async keep(
    file: File,
    { element, config }: ProjectNovel,
    story: Story
  ): Promise<void> {
    const project = this.projectState.project();
    if (!project || !this.projectState.canWrite()) return;
    try {
      await this.publishedFiles.savePublishedFile(
        `${project.username}/${project.slug}`,
        file,
        {
          filename: file.name,
          format: PublishFormat.HTML,
          mimeType: file.type,
          planName: element.name,
          planId: element.id,
          sharePermission: SharePermission.Private,
          metadata: {
            title: story.title,
            author: story.author,
            subtitle: story.subtitle,
            itemCount: config.chapters.length,
          },
        }
      );
    } catch (error) {
      this.logger.warn('VisualNovel', 'Could not keep the export', error);
    }
  }
}

function download(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
