import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import {
  NOVEL_FONTS,
  NOVEL_LAYOUTS,
  NOVEL_TONES,
  type NovelLook,
} from '@inkweld/visual-novel';
import { TranslocoModule } from '@jsverse/transloco';

import { NovelDesignerStore } from '../novel-designer.store';
import { NovelPlayerComponent } from '../player/novel-player.component';

/** The title screen and the style of the player, beside a preview. */
@Component({
  selector: 'app-novel-look',
  imports: [NovelPlayerComponent, TranslocoModule],
  templateUrl: './novel-look.component.html',
  styleUrls: ['../novel-form.scss', './novel-look.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NovelLookComponent {
  protected readonly store = inject(NovelDesignerStore);

  /** Settings that are one of a few values. */
  protected readonly choices = [
    { key: 'layout', labels: 'layouts', options: NOVEL_LAYOUTS },
    { key: 'tone', labels: 'tones', options: NOVEL_TONES },
    { key: 'font', labels: 'fonts', options: NOVEL_FONTS },
  ] as const;
  protected readonly texts = ['title', 'subtitle', 'author'] as const;

  protected readonly story = this.store.playable;

  protected setLook(key: keyof NovelLook, value: string): void {
    this.store.update(config => ({
      ...config,
      look: { ...config.look, [key]: value },
    }));
  }

  protected async chooseCover(): Promise<void> {
    const cover = await this.store.pickPicture();
    if (cover) this.store.set('cover', cover);
  }
}
