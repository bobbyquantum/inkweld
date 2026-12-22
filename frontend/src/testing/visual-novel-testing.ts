import { type Provider, signal } from '@angular/core';
import { extendedSchema as schema } from '@components/element-ref/extended-schema';
import { type PassageEntry } from '@components/story/story-commands';
import { type Element, ElementType, type Project } from '@inkweld/index';
import {
  createNovelConfig,
  type NovelConfig,
  novelConfigMetadata,
  type NovelVariable,
} from '@inkweld/visual-novel';
import { SCENE_METADATA_KEYS } from '@models/scene-metadata';
import { LocalStorageService } from '@services/local/local-storage.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { StoryEditorService } from '@services/visual-novel/story-editor.service';
import { VisualNovelService } from '@services/visual-novel/visual-novel.service';
import { AppearanceService } from '@services/worldbuilding/appearance.service';
import { type Node as PMNode } from 'prosemirror-model';

/** Build an element with defaults for the fields these tests ignore. */
export function novelElement(
  id: string,
  type: ElementType,
  name: string,
  metadata: Record<string, string> = {}
): Element {
  return {
    id,
    name,
    type,
    parentId: null,
    order: 0,
    level: 0,
    expandable: false,
    version: 1,
    metadata,
  };
}

export function conversationElement(id: string, name: string): Element {
  return novelElement(id, ElementType.Item, name, {
    [SCENE_METADATA_KEYS.format]: 'conversation',
  });
}

export function novelWith(config: Partial<NovelConfig>): Element {
  return novelElement(
    'novel',
    ElementType.VisualNovel,
    'The Harbour',
    novelConfigMetadata({ ...createNovelConfig(), ...config })
  );
}

export function variable(
  name: string,
  type: NovelVariable['type'],
  label = ''
): NovelVariable {
  const initial = { number: 0, flag: false, text: '' }[type];
  return { name, type, initial, label, shown: false, ask: false };
}

/**
 * The parts of `ProjectStateService` that visual novels use, keeping the
 * project's elements in memory.
 */
export class FakeProjectState {
  readonly project = signal<Pick<Project, 'username' | 'slug'> | null>({
    username: 'mira',
    slug: 'harbour',
  });
  readonly canWrite = signal(true);
  readonly elements = signal<Element[]>([]);

  constructor(elements: Element[] = []) {
    this.elements.set(elements);
  }

  createElement(
    type: ElementType,
    name: string,
    options: { afterElementId?: string; preset?: string } = {}
  ): Element | undefined {
    if (!this.canWrite()) return undefined;
    const id = `new-${this.elements().length}`;
    const element =
      options.preset === 'conversation'
        ? conversationElement(id, name)
        : novelElement(id, type, name);
    const elements = [...this.elements()];
    const at = elements.findIndex(e => e.id === options.afterElementId);
    elements.splice(at < 0 ? elements.length : at + 1, 0, element);
    this.elements.set(elements);
    return element;
  }

  updateElementMetadata(id: string, metadata: Record<string, string>): void {
    this.elements.update(elements =>
      elements.map(e =>
        e.id === id ? { ...e, metadata: { ...e.metadata, ...metadata } } : e
      )
    );
  }
}

/** The project, and stand-ins for the services around the story editor. */
export function storyEditorProviders(project: FakeProjectState): Provider[] {
  return [
    { provide: ProjectStateService, useValue: project },
    {
      provide: ElementNavigationService,
      useValue: { openElement: () => undefined },
    },
    {
      provide: AppearanceService,
      useValue: { resolveImageReference: () => Promise.resolve(null) },
    },
    {
      provide: LocalStorageService,
      useValue: { getMediaUrl: () => Promise.resolve(null) },
    },
  ];
}

/**
 * For stories: the project as it is while the conversation `documentId` is
 * being edited, once the passages of the other chapters have been read.
 */
export function editingProviders(
  elements: Element[],
  documentId: string,
  passages: ReadonlyMap<string, PassageEntry[]> = new Map()
): Provider[] {
  return [
    ...storyEditorProviders(new FakeProjectState(elements)),
    VisualNovelService,
    {
      provide: StoryEditorService,
      useFactory: () => {
        const story = new StoryEditorService();
        story.documentId.set(documentId);
        story.passages.set(passages);
        return story;
      },
    },
  ];
}

/** Builders for the blocks of a branching conversation. */
const words = (text: string) => (text ? schema.text(text) : null);

export const storyBlocks = {
  paragraph: (text = '') => schema.nodes['paragraph'].create(null, words(text)),
  choice: (text = '', attrs: Record<string, string> = {}) =>
    schema.nodes['choice'].create(attrs, words(text)),
  passage: (id: string, title = id) =>
    schema.nodes['passage'].create({ id }, words(title)),
  step: (kind: string, attrs: Record<string, string> = {}) =>
    schema.nodes['story_step'].create({ kind, ...attrs }),
  doc: (...blocks: PMNode[]) => schema.nodes['doc'].create(null, blocks),
};
