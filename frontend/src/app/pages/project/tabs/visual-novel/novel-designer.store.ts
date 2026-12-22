import {
  computed,
  effect,
  inject,
  Injectable,
  signal,
  untracked,
} from '@angular/core';
import {
  type NovelConfig,
  picturesIn,
  type Story,
  type StoryIssue,
  variableUses,
} from '@inkweld/visual-novel';
import { TranslocoService } from '@jsverse/transloco';
import { LoggerService } from '@services/core/logger.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';
import {
  type BuiltNovel,
  NovelBuildService,
} from '@services/visual-novel/novel-build.service';
import { NovelPicturesService } from '@services/visual-novel/novel-pictures.service';
import {
  type ProjectNovel,
  VisualNovelService,
} from '@services/visual-novel/visual-novel.service';

import { type PlayerStart } from '../../../../../vn-player';

export const DESIGNER_VIEWS = ['map', 'state', 'cast', 'look', 'play'] as const;
export type DesignerView = (typeof DESIGNER_VIEWS)[number];

/**
 * What the views of the designer share: the novel, the story made of it, and
 * the changes they can make. Provided by the tab, so each has its own.
 */
@Injectable()
export class NovelDesignerStore {
  private readonly novels = inject(VisualNovelService);
  private readonly builder = inject(NovelBuildService);
  private readonly pictures = inject(NovelPicturesService);
  private readonly navigation = inject(ElementNavigationService);
  private readonly projectState = inject(ProjectStateService);
  private readonly transloco = inject(TranslocoService);
  private readonly logger = inject(LoggerService);

  readonly elementId = signal('');
  readonly view = signal<DesignerView>('map');
  /** Where "Play" starts; null for the title screen. */
  readonly startAt = signal<PlayerStart | null>(null);

  readonly novel = computed(() => this.novels.novel(this.elementId()));
  readonly config = computed(() => this.novel()?.config);
  readonly canWrite = this.projectState.canWrite;

  /** The story as last read; undefined until the first time. */
  readonly built = signal<BuiltNovel | undefined>(undefined);
  private readonly reading = signal(0);
  readonly building = computed(() => this.reading() > 0);
  /** What is wrong with the story. One that isn't begun has nothing wrong. */
  readonly issues = computed<StoryIssue[]>(() =>
    this.config()?.chapters.length ? (this.built()?.issues ?? []) : []
  );
  readonly uses = computed(() => {
    const built = this.built();
    return built ? variableUses(built.story) : new Map<string, number>();
  });

  /** Image references → URLs, for everything the story shows. */
  readonly pictureUrls = signal<Readonly<Record<string, string>>>({});

  /** The story and its pictures, once they are there to be shown. */
  readonly playable = signal<Story | undefined>(undefined);

  /** What the story is made of, apart from the text of its chapters. */
  private readonly ingredients = computed(
    () => {
      const novel = this.novel();
      if (!novel) return null;
      const names = new Map(
        this.projectState.elements().map(e => [e.id, e.name])
      );
      const { chapters, cast, protagonist } = novel.config;
      const used = [...chapters, ...cast.map(({ key }) => key), protagonist];
      const titles = used.map(id => names.get(id.replace(/^id:/, '')) ?? '');
      return {
        id: novel.element.id,
        config: novel.config,
        names: [novel.element.name, ...titles].join('\n'),
      };
    },
    {
      equal: (a, b) =>
        a?.id === b?.id && a?.config === b?.config && a?.names === b?.names,
    }
  );

  /** Later builds overtake earlier ones that are still reading. */
  private generation = 0;
  /** Chapters whose newest text has been asked for. */
  private readonly fetched = new Set<string>();

  constructor() {
    effect(() => {
      if (this.ingredients()) untracked(() => void this.refresh());
    });
    effect(() => {
      this.elementId();
      this.built.set(undefined);
      this.playable.set(undefined);
      this.startAt.set(null);
    });
  }

  /**
   * Read the chapters again. Those new to the story are fetched from the
   * server too, as they may be newer there; `all` fetches every one.
   */
  async refresh(all = false): Promise<void> {
    const novel = this.novel();
    if (!novel) return;
    this.reading.update(n => n + 1);
    try {
      await this.read(novel);
      const chapters = novel.config.chapters.filter(
        id => all || !this.fetched.has(id)
      );
      if (chapters.length === 0) return;
      for (const id of chapters) this.fetched.add(id);
      await this.builder.syncChapters({
        ...novel,
        config: { ...novel.config, chapters },
      });
      // Meanwhile the writer may have changed the novel, or left it.
      const now = this.novel();
      if (now?.element.id === novel.element.id) await this.read(now);
    } catch (error) {
      this.logger.error('VisualNovel', 'Could not read the story', error);
    } finally {
      this.reading.update(n => n - 1);
    }
  }

  private async read(novel: ProjectNovel): Promise<void> {
    const generation = ++this.generation;
    const built = await this.builder.build(novel);
    if (generation === this.generation) this.show(built);
  }

  private show(built: BuiltNovel): void {
    // The same story again must not start what is playing from the top.
    if (JSON.stringify(built) === JSON.stringify(this.built())) return;
    this.built.set(built);
    void this.loadPictures(built);
  }

  private async loadPictures({ story }: BuiltNovel): Promise<void> {
    const known = this.pictureUrls();
    const wanted = picturesIn(story).filter(r => !Object.hasOwn(known, r));
    if (wanted.length > 0) {
      const found = await this.pictures.urls(wanted);
      this.pictureUrls.update(urls => ({ ...urls, ...found }));
    }
    if (this.built()?.story === story) this.playable.set(story);
  }

  update(change: (config: NovelConfig) => NovelConfig): void {
    this.novels.update(this.elementId(), change);
  }

  set<K extends keyof NovelConfig>(key: K, value: NovelConfig[K]): void {
    this.update(config => ({ ...config, [key]: value }));
  }

  /** Let the writer choose a picture; null when they don't. */
  pickPicture(): Promise<string | null> {
    return this.pictures.pick(
      this.transloco.translate('visualNovel.cast.pictureTitle')
    );
  }

  playFrom(start: PlayerStart | null): void {
    this.startAt.set(start);
    this.view.set('play');
  }

  /** Open a chapter in the editor, at a passage if there is one. */
  openPlace(chapterId: string, passageId = ''): void {
    const element = this.projectState
      .elements()
      .find(({ id }) => id === chapterId);
    if (!element) return;
    if (passageId) {
      this.novels.pendingPlace.set({ elementId: chapterId, passageId });
    }
    this.navigation.openElement(element);
  }
}
