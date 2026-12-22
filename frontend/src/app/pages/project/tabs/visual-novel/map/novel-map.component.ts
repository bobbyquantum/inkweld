import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { ProjectStateService } from '@services/project/project-state.service';
import { VisualNovelService } from '@services/visual-novel/visual-novel.service';

import { NovelDesignerStore } from '../novel-designer.store';
import { CARD_WIDTH, layOutNovel, type MapCard } from '../novel-map-layout';

const ZOOM_STEPS = [0.5, 0.65, 0.8, 1, 1.2];

/** The chapters and passages of the story, and the ways between them. */
@Component({
  selector: 'app-novel-map',
  imports: [MatIconModule, MatMenuModule, TranslocoModule],
  templateUrl: './novel-map.component.html',
  styleUrls: ['../novel-form.scss', './novel-map.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NovelMapComponent {
  protected readonly store = inject(NovelDesignerStore);
  private readonly novels = inject(VisualNovelService);
  private readonly projectState = inject(ProjectStateService);
  private readonly transloco = inject(TranslocoService);

  protected readonly cardWidth = CARD_WIDTH;

  private readonly zoomStep = signal(3);
  protected readonly zoom = computed(() => ZOOM_STEPS[this.zoomStep()]);
  protected readonly canZoomIn = computed(
    () => this.zoomStep() < ZOOM_STEPS.length - 1
  );
  protected readonly canZoomOut = computed(() => this.zoomStep() > 0);

  /** The card whose ways in and out are lit up. */
  protected readonly lit = signal<string | null>(null);

  protected readonly chapterIds = computed(
    () => this.store.config()?.chapters ?? []
  );

  protected readonly map = computed(() => {
    const built = this.store.built();
    return built ? layOutNovel(this.chapterIds(), built.graph) : null;
  });

  protected readonly lanes = computed(() => {
    const names = new Map(
      this.projectState.elements().map(e => [e.id, e.name])
    );
    const last = this.chapterIds().length - 1;
    return (this.map()?.lanes ?? []).map((lane, index) => {
      const title = names.get(lane.chapterId);
      const number = this.transloco.translate('visualNovel.map.chapterNumber', {
        number: index + 1,
      });
      return {
        ...lane,
        // A chapter that is called "Chapter 1" needs no number beside it.
        number: title === number ? '' : number,
        title,
        isFirst: index === 0,
        isLast: index === last,
      };
    });
  });

  /** Cards with a problem in them, by id. */
  protected readonly troubled = computed(
    () =>
      new Set(
        this.store
          .issues()
          .filter(issue => issue.severity === 'error')
          .map(({ chapterId, passageId }) =>
            passageId ? `${chapterId}#${passageId}` : chapterId
          )
      )
  );

  /** Conversations that can be made a chapter. */
  protected readonly available = computed(() => {
    const used = new Set(this.chapterIds());
    return this.novels.conversations().filter(({ id }) => !used.has(id));
  });

  protected zoomBy(step: number): void {
    this.zoomStep.update(current =>
      Math.min(ZOOM_STEPS.length - 1, Math.max(0, current + step))
    );
  }

  protected titleOf(card: MapCard): string {
    if (!card.node) return card.ending ?? '';
    return card.node.passageId
      ? card.node.title
      : this.transloco.translate('visualNovel.map.opening');
  }

  protected openCard(card: MapCard): void {
    const { node } = card;
    if (node) this.store.openPlace(node.chapterId, node.passageId);
  }

  protected playCard(card: MapCard): void {
    const { node } = card;
    if (!node) return;
    const { chapterId, passageId } = node;
    this.store.playFrom({ chapterId, ...(passageId ? { passageId } : {}) });
  }

  protected addNew(): void {
    const number = this.chapterIds().length + 1;
    const chapter = this.novels.createChapter(
      this.store.elementId(),
      this.transloco.translate('visualNovel.map.newChapterName', { number })
    );
    if (chapter) this.store.openPlace(chapter.id);
  }

  protected addExisting(id: string): void {
    this.store.set('chapters', [...this.chapterIds(), id]);
  }

  protected move(index: number, by: 1 | -1): void {
    const chapters = [...this.chapterIds()];
    const [chapter] = chapters.splice(index, 1);
    chapters.splice(index + by, 0, chapter);
    this.store.set('chapters', chapters);
  }

  /** Only out of the story: the conversation itself stays in the project. */
  protected remove(id: string): void {
    this.store.set(
      'chapters',
      this.chapterIds().filter(chapter => chapter !== id)
    );
  }
}
