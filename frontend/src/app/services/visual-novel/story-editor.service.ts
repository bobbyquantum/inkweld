import { computed, inject, Injectable, signal } from '@angular/core';
import {
  extractMediaId,
  type PassageEntry,
  type StoryBlockEvent,
  type StoryDescription,
  storyOutline,
  type StoryViewHost,
} from '@editor';
import {
  coerceValue,
  conditionInWords,
  effectsInWords,
  type NovelVariable,
  parseCondition,
  parseEffects,
  parseTarget,
  type StoryTarget,
  type StoryWords,
  toVariableName,
  variablesIn,
  type VariableType,
} from '@inkweld/visual-novel';
import { TranslocoService } from '@jsverse/transloco';
import { type Node as PMNode } from 'prosemirror-model';

import { LocalStorageService } from '../local/local-storage.service';
import { ElementNavigationService } from '../project/element-navigation.service';
import { ProjectStateService } from '../project/project-state.service';
import { AppearanceService } from '../worldbuilding/appearance.service';
import { VisualNovelService } from './visual-novel.service';

/** Another chapter that a choice can lead to. */
export interface ChapterEntry {
  id: string;
  title: string;
  passages: PassageEntry[];
}

/**
 * What the branching blocks need to know while a conversation is being
 * edited: the state of the novel it belongs to, its other chapters, and how
 * to put targets, conditions and changes into words.
 */
@Injectable({ providedIn: 'root' })
export class StoryEditorService {
  private readonly projectState = inject(ProjectStateService);
  private readonly novels = inject(VisualNovelService);
  private readonly navigation = inject(ElementNavigationService);
  private readonly appearance = inject(AppearanceService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly transloco = inject(TranslocoService);

  /** Set when a block is clicked; the editor opens the block editor. */
  readonly blockClick = signal<StoryBlockEvent | null>(null);

  /** The conversation being edited. */
  readonly documentId = signal<string | null>(null);

  readonly novel = computed(() => {
    const id = this.documentId();
    return id ? this.novels.novelWithChapter(id) : undefined;
  });

  readonly variables = computed<NovelVariable[]>(
    () => this.novel()?.config.variables ?? []
  );

  /** Passages of the other chapters, by chapter id, once the editor has read them. */
  readonly passages = signal<ReadonlyMap<string, PassageEntry[]>>(new Map());

  /** Targets in other chapters whose newest text doesn't have the passage. */
  readonly missingPlaces = signal<ReadonlySet<string>>(new Set());

  /** The other chapters of the novel, in order. */
  readonly otherChapters = computed<ChapterEntry[]>(() => {
    const elements = this.projectState.elements();
    const known = this.passages();
    return (this.novel()?.config.chapters ?? [])
      .filter(id => id !== this.documentId())
      .flatMap(id => {
        const element = elements.find(e => e.id === id);
        return element
          ? [{ id, title: element.name, passages: known.get(id) ?? [] }]
          : [];
      });
  });

  /** Add a variable to the novel's state; the existing one if it has it. */
  addVariable(label: string, type: VariableType): NovelVariable | null {
    const novel = this.novel();
    const name = toVariableName(label);
    if (!novel || !name) return null;
    const existing = novel.config.variables.find(v => v.name === name);
    if (existing) return existing;
    const variable: NovelVariable = {
      name,
      type,
      initial: coerceValue('', type),
      label: label.trim(),
      shown: false,
      ask: false,
    };
    this.novels.update(novel.element.id, config => ({
      ...config,
      variables: [...config.variables, variable],
    }));
    return variable;
  }

  /** Callbacks for the story blocks of the document `elementId`. */
  viewHost(elementId: string): StoryViewHost {
    return {
      label: (key, params) => this.label(key, params),
      describeTarget: (target, doc) => this.describeTarget(target, doc),
      describeCondition: source => this.describeCondition(source),
      describeEffects: source => this.describeEffects(source),
      imageUrl: reference => this.imageUrl(reference),
      onBlockClick: event => this.blockClick.set(event),
      onFollow: target => this.follow(target, elementId),
    };
  }

  label(key: string, params?: Record<string, unknown>): string {
    return this.transloco.translate(`editor.story.${key}`, params);
  }

  describeTarget(target: string, doc: PMNode): StoryDescription {
    const parsed = parseTarget(target);
    switch (parsed.to) {
      case 'below':
        return { text: this.label('goesBelow') };
      case 'choices':
        return { text: this.label('goesChoices') };
      case 'next':
        return { text: this.label('goesNext') };
      case 'end':
        return { text: this.label('goesEnd') };
      default:
        return this.describePlace(parsed, target, doc);
    }
  }

  describeCondition(source: string): StoryDescription {
    const parsed = parseCondition(source);
    const text = conditionInWords(source, this.words);
    if (!parsed.ok) {
      return { text, problem: this.label('badCondition') };
    }
    return { text, ...this.unknownVariables(variablesIn(parsed.value)) };
  }

  describeEffects(source: string): StoryDescription {
    const parsed = parseEffects(source);
    const text = effectsInWords(source, this.words);
    if (!parsed.ok) return { text, problem: this.label('badEffects') };
    const names = parsed.value.flatMap(effect => [
      effect.name,
      ...variablesIn(effect.value),
    ]);
    return { text, ...this.unknownVariables(names) };
  }

  /** A picture used by a story, as a URL to show it with. */
  imageUrl(reference: string): Promise<string | null> {
    const project = this.projectState.project();
    if (!project) return Promise.resolve(null);
    const { username, slug } = project;
    // The document editor writes `media:<id>`, everything else `media://`.
    const mediaId = extractMediaId(reference);
    if (mediaId && !reference.startsWith('media://')) {
      return this.localStorage.getMediaUrl(`${username}/${slug}`, mediaId);
    }
    return this.appearance.resolveImageReference(reference, username, slug);
  }

  /** Open the conversation `target` leads to, at the place it names. */
  follow(target: string, fromChapter: string): void {
    const place = this.novels.placeOf(target, fromChapter);
    const element = this.projectState
      .elements()
      .find(e => e.id === place?.elementId);
    if (!place || !element) return;
    this.novels.pendingPlace.set(place);
    this.navigation.openElement(element);
  }

  private readonly words: StoryWords = {
    nameOf: name =>
      this.variables().find(variable => variable.name === name)?.label || name,
    not: label => this.label('notMet', { name: label }),
  };

  /** Only in a novel: elsewhere there is nowhere variables could be listed. */
  private unknownVariables(names: string[]): Pick<StoryDescription, 'problem'> {
    if (!this.novel()) return {};
    const known = new Set(this.variables().map(variable => variable.name));
    const name = names.find(n => !known.has(n));
    return name ? { problem: this.label('unknownVariable', { name }) } : {};
  }

  private describePlace(
    target: Extract<StoryTarget, { to: 'passage' | 'chapter' }>,
    source: string,
    doc: PMNode
  ): StoryDescription {
    const broken = { text: source, problem: this.label('brokenTarget') };
    const here = storyOutline(doc).passages;
    const chapterId = target.chapter;
    if (!chapterId || chapterId === this.documentId()) {
      if (target.to === 'chapter') return { text: this.label('goesStart') };
      const passage = here.find(p => p.id === target.id);
      return passage ? { text: this.titleOf(passage) } : broken;
    }
    const element = this.projectState.elements().find(e => e.id === chapterId);
    if (!element) return { ...broken, text: this.label('missingChapter') };
    if (target.to === 'chapter') return { text: element.name };
    const passage = this.passages()
      .get(chapterId)
      ?.find(p => p.id === target.id);
    if (passage) return { text: `${element.name}: ${this.titleOf(passage)}` };
    // The copy on this device may be older than the passage.
    return this.missingPlaces().has(source)
      ? { ...broken, text: `${element.name}: ${target.id}` }
      : { text: element.name };
  }

  titleOf(passage: PassageEntry): string {
    return passage.title || this.label('untitledPassage');
  }
}
