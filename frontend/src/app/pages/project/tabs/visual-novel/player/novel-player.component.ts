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

import {
  mountPlayer,
  PLAYER_STYLES,
  type PlayerStart,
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
  private readonly transloco = inject(TranslocoService);

  readonly story = input.required<Story>();
  readonly pictures = input<Readonly<Record<string, string>>>({});
  /** Where to start; the title screen when null. */
  readonly startAt = input<PlayerStart | null>(null);
  /** Change it to start again from the same place. */
  readonly run = input(0);

  readonly stateChange = output<StoryState>();

  private readonly root =
    this.host.nativeElement.shadowRoot ??
    this.host.nativeElement.attachShadow({ mode: 'open' });

  constructor() {
    const styles = document.createElement('style');
    styles.textContent = PLAYER_STYLES;
    this.root.append(styles);

    effect(onCleanup => {
      this.run();
      const pictures = this.pictures();
      const player = mountPlayer(this.root, this.story(), {
        strings: this.export.playerStrings(),
        lang: this.transloco.getActiveLang(),
        image: reference => pictures[reference] ?? '',
        startAt: this.startAt() ?? undefined,
        onState: state => this.stateChange.emit(state),
      });
      onCleanup(() => player.destroy());
    });
  }
}
