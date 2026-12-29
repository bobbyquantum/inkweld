import {
  ChangeDetectionStrategy,
  Component,
  effect,
  ElementRef,
  inject,
  input,
  output,
} from '@angular/core';
import { type Story, type StoryState } from '@inkweld/visual-novel';
import { TranslocoService } from '@jsverse/transloco';
import { NovelExportService } from '@services/visual-novel/novel-export.service';
import { NovelFontsService } from '@services/visual-novel/novel-fonts.service';

import {
  mountPlayer,
  type PlayerStart,
  type PlayerStorage,
  playerStyles,
} from '../../../../../../vn-player';

/**
 * The player that exported novels have, inside the app. It lives in a shadow
 * root, so neither's styles reach the other.
 */
@Component({
  selector: 'app-novel-player',
  template: '',
  styles: ':host { display: block; height: 100%; overflow: hidden; }',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NovelPlayerComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly export = inject(NovelExportService);
  private readonly fonts = inject(NovelFontsService);
  private readonly transloco = inject(TranslocoService);

  readonly story = input.required<Story>();
  readonly pictures = input<Readonly<Record<string, string>>>({});
  /** Where to start; the title screen when null. */
  readonly startAt = input<PlayerStart | null>(null);
  /** Change it to start again from the same place. */
  readonly run = input(0);

  /** Stay where the reader is when the story changes, as with a new look. */
  readonly keepPlace = input(false);

  readonly stateChange = output<StoryState>();

  /** The reader's place, for as long as this preview is open. */
  private readonly saved = new Map<string, string>();
  private readonly storage: PlayerStorage = {
    getItem: key => this.saved.get(key) ?? null,
    setItem: (key, value) => {
      this.saved.set(key, value);
    },
    removeItem: key => {
      this.saved.delete(key);
    },
  };
  private wasInStory = false;

  private readonly root =
    this.host.nativeElement.shadowRoot ??
    this.host.nativeElement.attachShadow({ mode: 'open' });

  constructor() {
    const styles = document.createElement('style');
    this.root.append(styles);

    effect(onCleanup => {
      this.run();
      const pictures = this.pictures();
      const story = this.story();
      this.fonts.use(story.look);
      styles.textContent = playerStyles(story.look.theme);
      const focused = document.activeElement;
      const player = mountPlayer(this.root, story, {
        strings: this.export.playerStrings(),
        lang: this.transloco.getActiveLang(),
        image: reference => pictures[reference] ?? '',
        ...(this.keepPlace() && {
          storage: this.storage,
          resume: this.wasInStory,
        }),
        startAt: this.startAt() ?? undefined,
        onState: state => this.stateChange.emit(state),
      });
      // A story takes the focus, but not from the setting that redrew it.
      if (this.wasInStory && focused instanceof HTMLElement) focused.focus();
      onCleanup(() => {
        this.wasInStory = player.inStory;
        player.destroy();
      });
    });
  }
}
