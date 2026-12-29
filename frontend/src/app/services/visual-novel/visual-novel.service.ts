import { computed, inject, Injectable, signal } from '@angular/core';
import { type Element, ElementType } from '@inkweld/index';
import {
  createNovelConfig,
  NOVEL_CONFIG_META_KEY,
  type NovelConfig,
  novelConfigMetadata,
  parseTarget,
  readNovelConfig,
} from '@inkweld/visual-novel';
import { type PublishPlan } from '@models/publish-plan';
import { isConversation } from '@models/scene-metadata';
import { ProjectStateService } from '@services/project/project-state.service';

/** A visual novel of the project and its settings. */
export interface ProjectNovel {
  element: Element;
  config: NovelConfig;
}

/** Somewhere in a conversation to show once it is open. */
export interface PassagePlace {
  elementId: string;
  passageId: string;
}

/**
 * The project's visual novels and their settings, which are kept in the
 * element's metadata. {@link NovelBuildService} makes stories of them.
 */
@Injectable({ providedIn: 'root' })
export class VisualNovelService {
  private readonly projectState = inject(ProjectStateService);

  /** Parsed settings by their stored form, so signals see the same object. */
  private readonly parsed = new Map<
    string,
    { stored: string; config: NovelConfig }
  >();

  readonly novels = computed<ProjectNovel[]>(() =>
    this.projectState
      .elements()
      .filter(element => element.type === ElementType.VisualNovel)
      .map(element => ({ element, config: this.read(element) }))
  );

  /** A passage to scroll to when its conversation opens. */
  readonly pendingPlace = signal<PassagePlace | null>(null);

  novel(elementId: string): ProjectNovel | undefined {
    return this.novels().find(({ element }) => element.id === elementId);
  }

  /**
   * The novel a publish plan is for. One that names none, such as a plan
   * written by an agent, is for the first.
   */
  novelOfPlan({
    novelId,
  }: Pick<PublishPlan, 'novelId'>): ProjectNovel | undefined {
    return novelId ? this.novel(novelId) : this.novels()[0];
  }

  /** The novel a conversation is a chapter of: the first, if several. */
  novelWithChapter(chapterId: string): ProjectNovel | undefined {
    return this.novels().find(({ config }) =>
      config.chapters.includes(chapterId)
    );
  }

  /** Conversations of the project, in tree order. */
  readonly conversations = computed<Element[]>(() =>
    this.projectState
      .elements()
      .filter(
        element =>
          element.type === ElementType.Item && isConversation(element.metadata)
      )
  );

  /** Change a novel's settings. Does nothing for a reader. */
  update(
    elementId: string,
    change: (config: NovelConfig) => NovelConfig
  ): void {
    if (!this.projectState.canWrite()) return;
    const novel = this.novel(elementId);
    if (!novel) return;
    const next = change(novel.config);
    if (next === novel.config) return;
    this.projectState.updateElementMetadata(
      elementId,
      novelConfigMetadata(next)
    );
  }

  /** Create a novel beside `chapterId`, with it as the first chapter. */
  createFromChapter(chapterId: string, name: string): Element | undefined {
    const element = this.projectState.createElement(
      ElementType.VisualNovel,
      name,
      { afterElementId: chapterId }
    );
    if (!element) return undefined;
    this.projectState.updateElementMetadata(
      element.id,
      novelConfigMetadata({ ...createNovelConfig(), chapters: [chapterId] })
    );
    return element;
  }

  /** Create an empty conversation next to the novel and make it a chapter. */
  createChapter(novelId: string, name: string): Element | undefined {
    const novel = this.novel(novelId);
    if (!novel) return undefined;
    const last = novel.config.chapters.at(-1);
    const exists = this.projectState.elements().some(e => e.id === last);
    const chapter = this.projectState.createElement(ElementType.Item, name, {
      afterElementId: exists ? last : novelId,
      preset: 'conversation',
    });
    if (!chapter) return undefined;
    this.update(novelId, config => ({
      ...config,
      chapters: [...config.chapters, chapter.id],
    }));
    return chapter;
  }

  /** Where `target`, written in `fromChapter`, is. */
  placeOf(target: string, fromChapter: string): PassagePlace | null {
    const parsed = parseTarget(target);
    if (parsed.to === 'chapter') {
      return { elementId: parsed.chapter, passageId: '' };
    }
    if (parsed.to !== 'passage') return null;
    return { elementId: parsed.chapter ?? fromChapter, passageId: parsed.id };
  }

  private read(element: Element): NovelConfig {
    const stored = element.metadata?.[NOVEL_CONFIG_META_KEY] ?? '';
    const cached = this.parsed.get(element.id);
    if (cached?.stored === stored) return cached.config;
    const config = readNovelConfig(element.metadata);
    this.parsed.set(element.id, { stored, config });
    return config;
  }
}
