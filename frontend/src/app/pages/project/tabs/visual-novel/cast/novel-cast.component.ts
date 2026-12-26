import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import {
  CAST_SIDES,
  type NovelCastEntry,
  type NovelExpression,
  speakerKeyOf,
} from '@inkweld/visual-novel';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';

import { NovelDesignerStore } from '../novel-designer.store';

/** Who speaks in the story, and how they look. */
@Component({
  selector: 'app-novel-cast',
  imports: [MatIconModule, TranslocoModule],
  templateUrl: './novel-cast.component.html',
  styleUrls: ['../novel-form.scss', './novel-cast.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NovelCastComponent {
  protected readonly store = inject(NovelDesignerStore);
  private readonly transloco = inject(TranslocoService);

  protected readonly sides = CAST_SIDES;

  /** The reader as someone without lines of their own: "You". */
  protected readonly youKey = speakerKeyOf(
    null,
    this.transloco.translate('visualNovel.cast.you')
  );

  protected readonly speakers = computed(() => {
    const cast = this.store.built()?.story.cast ?? {};
    const urls = this.store.pictureUrls();
    return Object.entries(cast).map(([key, member]) => {
      const entry = this.entryOf(key);
      return {
        ...entry,
        name: member.name,
        shownColor: member.color,
        isLinked: key.startsWith('id:'),
        pictureUrl: urls[member.portrait] ?? '',
        expressions: entry.expressions.map(expression => ({
          ...expression,
          url: urls[expression.image] ?? '',
        })),
      };
    });
  });

  protected readonly protagonist = computed(
    () => this.store.config()?.protagonist ?? ''
  );

  /** Whether "You" has to be offered: not if someone is called that. */
  protected readonly offersYou = computed(
    () => !this.speakers().some(({ key }) => key === this.youKey)
  );

  protected setColor(key: string, color: string): void {
    this.change(key, { color });
  }

  protected setSide(key: string, side: string): void {
    this.change(key, { side: side as NovelCastEntry['side'] });
  }

  protected setPortrait(key: string, portrait: string): void {
    this.change(key, { portrait });
  }

  protected async choosePortrait(key: string): Promise<void> {
    const portrait = await this.store.pickPicture();
    if (portrait) this.change(key, { portrait });
  }

  protected async addExpression(key: string): Promise<void> {
    const image = await this.store.pickPicture();
    if (!image) return;
    const { expressions } = this.entryOf(key);
    this.change(key, { expressions: [...expressions, { name: '', image }] });
  }

  protected renameExpression(key: string, index: number, name: string): void {
    this.changeExpression(key, index, { name: name.trim() });
  }

  protected async chooseExpression(key: string, index: number): Promise<void> {
    const image = await this.store.pickPicture();
    if (image) this.changeExpression(key, index, { image });
  }

  protected removeExpression(key: string, index: number): void {
    const { expressions } = this.entryOf(key);
    this.change(key, {
      expressions: expressions.filter((_, i) => i !== index),
    });
  }

  private changeExpression(
    key: string,
    index: number,
    part: Partial<NovelExpression>
  ): void {
    this.change(key, {
      expressions: this.entryOf(key).expressions.map((expression, i) =>
        i === index ? { ...expression, ...part } : expression
      ),
    });
  }

  private entryOf(key: string): NovelCastEntry {
    return (
      this.store.config()?.cast.find(entry => entry.key === key) ?? {
        key,
        color: '',
        side: 'auto',
        portrait: '',
        expressions: [],
      }
    );
  }

  private change(key: string, part: Partial<NovelCastEntry>): void {
    const entry = { ...this.entryOf(key), ...part };
    this.store.update(config => ({
      ...config,
      cast: config.cast.some(e => e.key === key)
        ? config.cast.map(e => (e.key === key ? entry : e))
        : [...config.cast, entry],
    }));
  }
}
