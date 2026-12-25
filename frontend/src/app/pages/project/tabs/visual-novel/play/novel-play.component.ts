import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { nodeIdOf, type StoryState } from '@inkweld/visual-novel';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';

import { NovelDesignerStore } from '../novel-designer.store';
import { NovelPlayerComponent } from '../player/novel-player.component';

/** Plays the story from anywhere, with its state beside it. */
@Component({
  selector: 'app-novel-play',
  imports: [MatIconModule, NovelPlayerComponent, TranslocoModule],
  templateUrl: './novel-play.component.html',
  styleUrls: ['../novel-form.scss', './novel-play.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NovelPlayComponent {
  protected readonly store = inject(NovelDesignerStore);
  private readonly transloco = inject(TranslocoService);

  protected readonly run = signal(0);
  /** On narrow windows the state stays closed, to leave room for the story. */
  protected readonly showsState = signal(false);
  private readonly state = signal<StoryState | null>(null);

  protected readonly story = this.store.playable;

  /** Every place the story can be started from, by chapter. */
  protected readonly places = computed(() => {
    const nodes = this.store.built()?.graph.nodes ?? [];
    return (this.story()?.chapters ?? []).map(({ id, title }) => ({
      id,
      title,
      passages: nodes.filter(n => n.chapterId === id && n.passageId),
    }));
  });

  protected readonly startId = computed(() => {
    const start = this.store.startAt();
    return start ? nodeIdOf(start.chapterId, start.passageId) : '';
  });

  protected readonly rows = computed(() => {
    const story = this.story();
    const values = this.state()?.variables ?? {};
    return (story?.variables ?? []).map(({ name, label, initial }) => ({
      name,
      label: label || name,
      value: this.inWords(values[name] ?? initial),
      changed: name in values && values[name] !== initial,
    }));
  });

  constructor() {
    effect(() => {
      this.store.startAt();
      this.story();
      this.run();
      this.state.set(null);
    });
  }

  protected onState(state: StoryState): void {
    this.state.set(state);
  }

  protected startFrom(id: string): void {
    const [chapterId, passageId] = id.split('#');
    this.store.startAt.set(
      chapterId ? { chapterId, ...(passageId ? { passageId } : {}) } : null
    );
    this.run.update(n => n + 1);
  }

  private inWords(value: string | number | boolean): string {
    if (typeof value !== 'boolean') return String(value) || '–';
    return this.transloco.translate(
      `visualNovel.state.${value ? 'yes' : 'no'}`
    );
  }
}
