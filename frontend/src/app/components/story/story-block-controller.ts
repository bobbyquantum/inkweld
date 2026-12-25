import {
  computed,
  effect,
  inject,
  Injectable,
  signal,
  untracked,
} from '@angular/core';
import { parseTarget } from '@inkweld/visual-novel';
import { ProjectStateService } from '@services/project/project-state.service';
import { NovelBuildService } from '@services/visual-novel/novel-build.service';
import { NovelPicturesService } from '@services/visual-novel/novel-pictures.service';
import { StoryEditorService } from '@services/visual-novel/story-editor.service';
import { VisualNovelService } from '@services/visual-novel/visual-novel.service';
import { type Node as PMNode } from 'prosemirror-model';
import { type Command, NodeSelection } from 'prosemirror-state';
import { type EditorView } from 'prosemirror-view';

import {
  branchToNewPassage,
  deleteStoryBlock,
  goToPassage,
  leaveStep,
  setStoryAttrs,
  storyOutline,
} from './story-commands';
import {
  editingStoryBlock,
  refreshStoryBlocks,
  setEditingStoryBlock,
} from './story-plugin';

/** The block whose editor is open, as it is now. */
export interface OpenStoryBlock {
  anchor: DOMRect;
  node: PMNode;
  doc: PMNode;
}

/**
 * Connects one document editor with the branching blocks in it: opens and
 * applies the block editor, keeps what the blocks say about the rest of the
 * novel up to date, and goes to a passage someone followed a link to.
 * Provided by the editor component, so each editor has its own.
 */
@Injectable()
export class StoryBlockController {
  private readonly story = inject(StoryEditorService);
  private readonly novels = inject(VisualNovelService);
  private readonly build = inject(NovelBuildService);
  private readonly projectState = inject(ProjectStateService);
  private readonly pictures = inject(NovelPicturesService);

  private readonly view = signal<EditorView | null>(null);
  private readonly elementId = signal<string | null>(null);
  /** Bumped on every editor update. */
  private readonly version = signal(0);
  private readonly anchor = signal<DOMRect | null>(null);

  /** The other chapters, the same list until one is added, moved or removed. */
  private readonly otherChapterIds = computed(
    () => this.story.otherChapters().map(({ id }) => id),
    {
      equal: (a, b) => a.length === b.length && a.every((id, i) => id === b[i]),
    }
  );

  /** The passages of the other chapters have been read from this device. */
  private readonly hasRead = signal(false);
  /** Places in other chapters that have been looked for on the server. */
  private readonly lookedFor = new Set<string>();

  readonly open = computed<OpenStoryBlock | null>(() => {
    this.version();
    const view = this.view();
    const anchor = this.anchor();
    const block = view && anchor ? editingStoryBlock(view.state) : null;
    return block && anchor && view
      ? { anchor, node: block.node, doc: view.state.doc }
      : null;
  });

  constructor() {
    effect(() => {
      const event = this.story.blockClick();
      if (!event || event.view !== this.view()) return;
      this.story.blockClick.set(null);
      untracked(() => this.openAt(event.pos, event.rect));
    });

    // The other chapters are read once per document, and again when the
    // novel's list of chapters changes.
    effect(() => {
      const view = this.view();
      const id = this.elementId();
      const chapters = this.otherChapterIds();
      if (!view || !id) return;
      // Reading looks at the project's elements, which change all the time.
      void untracked(() => this.build.readPassages(chapters)).then(passages => {
        if (this.elementId() !== id) return;
        this.story.passages.set(passages);
        this.hasRead.set(true);
      });
    });

    // A passage that isn't known here may be new: written by someone else, or
    // on another device.
    effect(() => {
      this.version();
      const view = this.view();
      if (!view || !this.hasRead()) return;
      const places = this.unknownPlaces(view.state.doc);
      if (places.size > 0) untracked(() => void this.lookFor(places));
    });

    // Blocks name variables and other chapters: draw them again when those
    // change.
    effect(() => {
      const view = this.view();
      this.story.variables();
      this.story.otherChapters();
      this.story.missingPlaces();
      if (view) untracked(() => refreshStoryBlocks(view));
    });

    effect(() => {
      const place = this.novels.pendingPlace();
      const view = this.view();
      if (!view || !place || place.elementId !== this.elementId()) return;
      // The text arrives after the editor does: look again when it changes.
      this.version();
      const isEmpty = view.state.doc.textContent === '';
      if (place.passageId && isEmpty) return;
      this.novels.pendingPlace.set(null);
      if (!place.passageId) return;
      untracked(() => {
        if (!goToPassage(place.passageId)(view.state, view.dispatch)) return;
        view.focus();
        // A document that has only just opened has no height to scroll in yet.
        requestAnimationFrame(() => this.showCursorBlock(view));
      });
    });
  }

  /** The document `elementId` is ready in `view`. */
  connect(view: EditorView, elementId: string): void {
    this.hasRead.set(false);
    this.lookedFor.clear();
    this.story.missingPlaces.set(new Set());
    this.elementId.set(elementId);
    this.story.documentId.set(elementId);
    this.view.set(view);
  }

  disconnect(): void {
    this.anchor.set(null);
    this.view.set(null);
    this.elementId.set(null);
  }

  /** The editor has changed. */
  tick(): void {
    this.version.update(version => version + 1);
  }

  /** Open the editor of the story step that has just been added. */
  openSelected(): void {
    const view = this.view();
    if (!view || !(view.state.selection instanceof NodeSelection)) return;
    const pos = view.state.selection.from;
    const dom = view.nodeDOM(pos);
    if (dom instanceof HTMLElement) {
      this.openAt(pos, dom.getBoundingClientRect());
    }
  }

  /** `clicked` is what the writer clicked to close it, if they did. */
  close(clicked: EventTarget | null = null): void {
    this.anchor.set(null);
    const view = this.view();
    if (!view) return;
    // A field that loses the focus applies what was typed in it, so the block
    // has to be known until then.
    view.focus();
    // A step that stays selected would be replaced by the next line or table.
    // A click in the text puts the cursor there by itself.
    const isInText = clicked instanceof Node && view.dom.contains(clicked);
    if (!isInText) leaveStep(view.state, view.dispatch);
    setEditingStoryBlock(view, null);
  }

  setAttrs(attrs: Record<string, string | null>): void {
    this.apply(pos => setStoryAttrs(pos, attrs));
  }

  /** Lead the block to a new passage, and go there to write it. */
  branch(): void {
    this.apply(pos => branchToNewPassage(pos));
    this.close();
  }

  delete(): void {
    this.apply(pos => deleteStoryBlock(pos));
    this.close();
  }

  /** Make a visual novel with this conversation as its first chapter. */
  createNovel(): void {
    const id = this.elementId();
    const element = this.projectState.elements().find(e => e.id === id);
    if (!element) return;
    const name = this.story.label('novelName', { name: element.name });
    this.novels.createFromChapter(element.id, name);
  }

  async pickImage(): Promise<void> {
    const view = this.view();
    if (!view) return;
    // The dialog is outside the popover: hide it, but keep track of the block.
    this.anchor.set(null);
    const src = await this.pictures.pick(this.story.label('pickImageTitle'));
    if (this.view() !== view) return;
    if (src) this.setAttrs({ src });
    this.close();
  }

  /** Scroll the block the cursor is in to the top. */
  private showCursorBlock(view: EditorView): void {
    if (this.view() !== view) return;
    const { $from } = view.state.selection;
    const block = $from.depth > 0 ? view.nodeDOM($from.before(1)) : null;
    const scroller = scrollerOf(view.dom);
    if (!(block instanceof HTMLElement) || !scroller) return;
    // Not scrollIntoView: that also moves the app's own frame.
    scroller.scrollTop +=
      block.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  }

  /** Targets of `doc` in other chapters that lack the passage: → chapter. */
  private unknownPlaces(doc: PMNode): Map<string, string> {
    const chapters = this.otherChapterIds();
    const places = new Map<string, string>();
    for (const source of storyOutline(doc).incoming.keys()) {
      const target = parseTarget(source);
      if (target.to !== 'passage' || this.lookedFor.has(source)) continue;
      const { chapter, id } = target;
      if (!chapter || !chapters.includes(chapter)) continue;
      const known = this.story.passages().get(chapter);
      if (!known?.some(passage => passage.id === id)) {
        places.set(source, chapter);
      }
    }
    return places;
  }

  /**
   * Fetch the chapters of `places` and read them again. Only a passage that
   * is not in the newest text is missing.
   */
  private async lookFor(places: ReadonlyMap<string, string>): Promise<void> {
    const id = this.elementId();
    const novel = this.story.novel();
    if (!novel) return;
    for (const source of places.keys()) this.lookedFor.add(source);
    const chapters = [...new Set(places.values())];
    const config = { ...novel.config, chapters };
    const warnings = await this.build.syncChapters({ ...novel, config });
    const passages = await this.build.readPassages(chapters);
    if (this.elementId() !== id) return;
    this.story.passages.update(all => new Map([...all, ...passages]));
    if (warnings.length > 0) return;
    this.story.missingPlaces.update(all => new Set([...all, ...places.keys()]));
  }

  private openAt(pos: number, rect: DOMRect): void {
    const view = this.view();
    if (!view) return;
    setEditingStoryBlock(view, pos);
    this.anchor.set(rect);
    this.tick();
  }

  private apply(command: (pos: number) => Command): void {
    const view = this.view();
    const block = view ? editingStoryBlock(view.state) : null;
    if (view && block) command(block.pos)(view.state, view.dispatch);
  }
}

/** The element that scrolls the text: the editor itself or one around it. */
function scrollerOf(element: HTMLElement | null): HTMLElement | null {
  for (let current = element; current; current = current.parentElement) {
    const { overflowY } = getComputedStyle(current);
    const scrolls = overflowY === 'auto' || overflowY === 'scroll';
    if (scrolls && current.scrollHeight > current.clientHeight) return current;
  }
  return null;
}
