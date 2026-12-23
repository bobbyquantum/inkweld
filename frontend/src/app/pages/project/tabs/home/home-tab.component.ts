import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { type Element, ElementType } from '@inkweld/index';
import { TranslocoModule } from '@jsverse/transloco';
import { defaultHomeBlocks, type HomeBlock } from '@models/home-page';
import { PopoutService } from '@services/core/popout.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { HomePageDraftService } from '@services/project/home-page-draft.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { childElementsOf } from '@utils/element-children';
import { renderHomeMarkdown } from '@utils/home-markdown';

import { ProjectCoverComponent } from '../../../../components/project-cover/project-cover.component';
import { RecentFilesService } from '../../../../services/project/recent-files.service';
import { HomeDocumentBlockComponent } from './home-document-block/home-document-block.component';
import { HomeElementListComponent } from './home-element-list/home-element-list.component';
import { HomeImageBlockComponent } from './home-image-block/home-image-block.component';
import { HomePageEditorComponent } from './home-page-editor/home-page-editor.component';
import { HomeRichTextComponent } from './home-rich-text/home-rich-text.component';

/** A block with what it shows looked up in the project. */
interface HomeBlockView {
  block: HomeBlock;
  title?: string;
  /** Translation key of the heading of a block without a title of its own. */
  titleKey?: string;
  /** The folder or document the block shows; its heading opens it. */
  element?: Element;
  /** Elements listed by a links or folder block. */
  elements?: Element[];
  /** Rendered text of a text block. */
  html?: string;
}

/**
 * The project's landing page: the blocks its owner chose, or the default page
 * (project details, pinned and recent elements). Blocks with nothing to show
 * are left out.
 */
@Component({
  selector: 'app-home-tab',
  templateUrl: './home-tab.component.html',
  styleUrl: './home-tab.component.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    MatButtonModule,
    MatIconModule,
    TranslocoModule,
    ProjectCoverComponent,
    HomeDocumentBlockComponent,
    HomeElementListComponent,
    HomeImageBlockComponent,
    HomePageEditorComponent,
    HomeRichTextComponent,
  ],
})
export class HomeTabComponent {
  protected readonly projectState = inject(ProjectStateService);
  protected readonly recentFilesService = inject(RecentFilesService);
  protected readonly draft = inject(HomePageDraftService);
  private readonly elementNavigation = inject(ElementNavigationService);
  private readonly popout = inject(PopoutService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** While editing: show the page as it would look instead of the editor. */
  protected readonly preview = signal(false);

  protected readonly canCustomize = computed(
    () =>
      this.projectState.canWrite() &&
      !this.draft.blocks() &&
      !this.popout.isPopout()
  );

  /** Ordered list of pinned elements, resolved against the current element list. */
  protected readonly pinnedElements = computed(() => {
    const ids = this.projectState.pinnedElementIds();
    const elements = this.projectState.elements();
    return ids
      .map(id => elements.find(e => e.id === id))
      .filter((e): e is NonNullable<typeof e> => e !== undefined);
  });

  /**
   * This project's recent files that are still in the tree: one deleted or
   * in the Trash is left out.
   */
  protected readonly recentFiles = computed(() => {
    const project = this.projectState.project();
    if (!project?.username || !project.slug) return [];
    const ids = new Set(this.projectState.elements().map(e => e.id));
    return this.recentFilesService
      .getRecentFilesForProject(project.username, project.slug)
      .filter(file => ids.has(file.id));
  });

  /** The page's blocks that have something to show. */
  protected readonly blocks = computed<HomeBlockView[]>(() => {
    const blocks =
      this.draft.blocks() ??
      this.projectState.homePage()?.blocks ??
      defaultHomeBlocks();
    return blocks
      .map(block => this.viewOf(block))
      .filter((view): view is HomeBlockView => view !== null);
  });

  constructor() {
    let wasEditing = false;
    effect(() => {
      const editing = this.draft.blocks() !== null;
      // Save and Cancel go away with the editor they are in.
      if (wasEditing && !editing) this.focus('.customize-button');
      wasEditing = editing;
    });
  }

  protected customize(): void {
    this.preview.set(false);
    this.draft.start();
    this.focus('.editor-title');
  }

  /** Move keyboard focus once the page has been redrawn. */
  private focus(selector: string): void {
    afterNextRender(
      () =>
        this.host.nativeElement
          .querySelector<HTMLElement>(selector)
          ?.focus({ preventScroll: true }),
      { injector: this.injector }
    );
  }

  protected openElement(element: Element): void {
    this.elementNavigation.openElement(element);
  }

  /** Look up what a block shows, or null when there is nothing. */
  private viewOf(block: HomeBlock): HomeBlockView | null {
    const title = block.title?.trim() || undefined;
    switch (block.type) {
      case 'header':
        return { block };
      case 'pinned':
        return this.pinnedElements().length > 0
          ? { block, title, titleKey: 'project.homeTab.pinned' }
          : null;
      case 'recent':
        return { block, title, titleKey: 'project.homeTab.recentElements' };
      case 'text':
        return block.markdown.trim()
          ? { block, title, html: renderHomeMarkdown(block.markdown) }
          : null;
      case 'image':
        return block.image ? { block, title } : null;
      case 'links': {
        const elements = block.elementIds
          .map(id => this.findElement(id))
          .filter((e): e is Element => e !== undefined);
        return elements.length > 0 ? { block, title, elements } : null;
      }
      case 'folder': {
        const element = this.findElement(block.elementId);
        if (element?.type !== ElementType.Folder) return null;
        const elements = childElementsOf(
          this.projectState.elements(),
          element.id
        );
        return elements.length > 0
          ? { block, title: title ?? element.name, element, elements }
          : null;
      }
      case 'document': {
        const element = this.findElement(block.elementId);
        return element?.type === ElementType.Item
          ? { block, title: title ?? element.name, element }
          : null;
      }
    }
  }

  private findElement(id: string | undefined): Element | undefined {
    return id ? this.projectState.elements().find(e => e.id === id) : undefined;
  }

  onRecentDocumentClick(documentId: string): void {
    this.openElementById(documentId);
  }

  onPinnedElementClick(element: Element): void {
    this.elementNavigation.openElement(element);
  }

  private openElementById(documentId: string): void {
    const elements = this.projectState.elements();
    const element = elements.find(e => e.id === documentId);
    if (element) {
      this.elementNavigation.openElement(element);
    }
  }
}
