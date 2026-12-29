import { DOCUMENT } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  fontFilesOf,
  type NovelDesign,
  type NovelFontFile,
  type Story,
} from '@inkweld/visual-novel';
import { LoggerService } from '@services/core/logger.service';
import { firstValueFrom } from 'rxjs';

import {
  EXTENDED_RANGE,
  fontFaceRule,
  fontFamily,
  needsExtendedLetters,
} from '../../../vn-player';
import { toDataUri } from './novel-pictures.service';

/** Where `scripts/build-novel-player.ts` puts the typefaces. */
function fileUrl({ font, subset, weight }: NovelFontFile): string {
  return `assets/visual-novel/fonts/${font}-${subset}-${weight}.woff2`;
}

export interface EmbeddedFonts {
  /** `@font-face` rules that hold the typefaces. */
  rules: string;
  /** How many files could not be loaded. */
  missing: number;
}

/** The typefaces of visual novels, for the app and for exported pages. */
@Injectable({ providedIn: 'root' })
export class NovelFontsService {
  private readonly http = inject(HttpClient);
  private readonly logger = inject(LoggerService);
  private readonly document = inject(DOCUMENT);

  /** Files the page knows of. */
  private readonly known = new Set<string>();

  /**
   * Make the typefaces of a design available in the app. The browser fetches
   * a file when there are words to show in it. They belong to the page,
   * because a shadow root can't bring its own.
   */
  use(design: NovelDesign): void {
    if (!('fonts' in this.document)) return;
    for (const file of fontFilesOf(design, true)) {
      const url = fileUrl(file);
      if (this.known.has(url)) continue;
      this.known.add(url);
      const face = new FontFace(fontFamily(file.font), `url(${url})`, {
        weight: String(file.weight),
        display: 'swap',
        ...(file.subset === 'latin-ext' && { unicodeRange: EXTENDED_RANGE }),
      });
      this.document.fonts.add(face);
    }
  }

  /** The typefaces a story uses, to go inside its page. */
  async embed(story: Story): Promise<EmbeddedFonts> {
    const files = fontFilesOf(story.look, needsExtendedLetters(story));
    const rules = await Promise.all(files.map(file => this.rule(file)));
    const found = rules.filter(rule => rule !== null);
    return { rules: found.join('\n'), missing: files.length - found.length };
  }

  private async rule(file: NovelFontFile): Promise<string | null> {
    const url = fileUrl(file);
    try {
      const blob = await firstValueFrom(
        this.http.get(url, { responseType: 'blob' })
      );
      const data = new Blob([blob], { type: 'font/woff2' });
      return fontFaceRule(file, await toDataUri(data));
    } catch (error) {
      // The page falls back to a typeface of the reader's own.
      this.logger.warn('NovelFonts', `Could not load ${url}`, error);
      return null;
    }
  }
}
