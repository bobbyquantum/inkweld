import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import {
  createNovelLook,
  designOf,
  isReadable,
  LOOK_COLORS,
  LOOK_OPTIONS,
  type LookOption,
  NOVEL_FONT_IDS,
  NOVEL_FONTS,
  NOVEL_THEME_DESIGNS,
  NOVEL_THEMES,
  type NovelLook,
  type NovelTheme,
} from '@inkweld/visual-novel';
import { TranslocoModule } from '@jsverse/transloco';
import { NovelFontsService } from '@services/visual-novel/novel-fonts.service';

import { fontStack } from '../../../../../../vn-player';
import { NovelDesignerStore } from '../novel-designer.store';
import { NovelPlayerComponent } from '../player/novel-player.component';

/** Below this, what is behind the box makes its words hard to read. */
const SHEER_PERCENT = 50;

/** The title screen, the theme and what differs from it, beside a preview. */
@Component({
  selector: 'app-novel-look',
  imports: [NovelPlayerComponent, TranslocoModule],
  templateUrl: './novel-look.component.html',
  styleUrls: ['../novel-form.scss', './novel-look.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NovelLookComponent {
  protected readonly store = inject(NovelDesignerStore);
  private readonly fonts = inject(NovelFontsService);

  protected readonly texts = ['title', 'subtitle', 'author'] as const;
  protected readonly themes = NOVEL_THEMES.map(id => {
    const design = NOVEL_THEME_DESIGNS[id];
    return { id, design, font: fontStack(design.titleFont) };
  });

  /** Settings that are one of a few values, with a name each. */
  protected readonly choices = (
    ['layout', 'boxPosition', 'choices', 'words'] as const
  ).map(key => ({ key, options: LOOK_OPTIONS[key] }));
  protected readonly typefaces = ['textFont', 'titleFont'] as const;
  protected readonly fontOptions = NOVEL_FONT_IDS.map(id => ({
    id,
    name: NOVEL_FONTS[id].name,
  }));
  protected readonly colors = LOOK_COLORS;

  protected readonly story = this.store.playable;
  private readonly look = computed(
    () => this.store.config()?.look ?? createNovelLook()
  );
  /** The theme together with the author's own settings. */
  protected readonly design = computed(() => designOf(this.look()));
  /** Whether anything differs from the theme. */
  protected readonly isOwn = computed(() => {
    const look = this.look();
    const plain = createNovelLook(look.theme);
    return JSON.stringify(look) !== JSON.stringify(plain);
  });
  protected readonly themeHasEffects = computed(
    () => NOVEL_THEME_DESIGNS[this.look().theme].effects
  );
  protected readonly isHardToRead = computed(() => {
    const { boxColor, boxOpacity, textColor } = this.design();
    return boxOpacity < SHEER_PERCENT || !isReadable(textColor, boxColor);
  });

  /** What was changed in each theme, for when the author returns to it. */
  private readonly left = new Map<NovelTheme, NovelLook>();

  constructor() {
    // Every card of the picker shows the lettering of its theme.
    for (const { id } of this.themes) {
      this.fonts.use(designOf(createNovelLook(id)));
    }
  }

  protected setTheme(theme: NovelTheme): void {
    const look = this.look();
    this.left.set(look.theme, look);
    this.setLook(this.left.get(theme) ?? createNovelLook(theme));
  }

  /** Go back to the theme as it comes. */
  protected reset(): void {
    this.setLook(createNovelLook(this.look().theme));
  }

  /** The theme's own value is not stored, so that it can still change. */
  protected set<K extends LookOption | (typeof LOOK_COLORS)[number]>(
    key: K,
    value: string
  ): void {
    const ofTheme = NOVEL_THEME_DESIGNS[this.look().theme][key];
    this.change({ [key]: value === ofTheme ? '' : value });
  }

  protected setOpacity(boxOpacity: number): void {
    const ofTheme = NOVEL_THEME_DESIGNS[this.look().theme].boxOpacity;
    this.change({ boxOpacity: boxOpacity === ofTheme ? null : boxOpacity });
  }

  protected change(part: Partial<NovelLook>): void {
    this.setLook({ ...this.look(), ...part });
  }

  private setLook(look: NovelLook): void {
    this.store.update(config => ({ ...config, look }));
  }

  protected async chooseCover(): Promise<void> {
    const cover = await this.store.pickPicture();
    if (cover) this.store.set('cover', cover);
  }
}
