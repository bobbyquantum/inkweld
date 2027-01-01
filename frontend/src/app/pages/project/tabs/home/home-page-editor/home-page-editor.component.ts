import {
  CdkDrag,
  type CdkDragDrop,
  CdkDragHandle,
  CdkDropList,
  moveItemInArray,
} from '@angular/cdk/drag-drop';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  model,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { ElementType } from '@inkweld/index';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  createHomeBlock,
  defaultHomeBlocks,
  HOME_BLOCK_ICONS,
  HOME_BLOCK_TYPES,
  type HomeBlock,
  type HomeBlockType,
  type HomeBlockWidth,
  type HomeDocumentBlock,
  type HomeFolderBlock,
  type HomeImageBlock,
  type HomeLinksBlock,
  SINGLE_HOME_BLOCKS,
} from '@models/home-page';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { HomePageDraftService } from '@services/project/home-page-draft.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { buildMediaReference } from '@utils/media-reference';

import { HomeImageBlockComponent } from '../home-image-block/home-image-block.component';

/** Most elements that can be added to a links block at once. */
const MAX_LINKS_PER_PICK = 50;

/**
 * Edits the project's home page: which blocks it has, their order and what
 * each one shows. Works on the draft, so nothing changes for anyone else
 * until it is saved.
 */
@Component({
  selector: 'app-home-page-editor',
  imports: [
    CdkDrag,
    CdkDragHandle,
    CdkDropList,
    HomeImageBlockComponent,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatMenuModule,
    MatTooltipModule,
    TooltipAriaLabelDirective,
    TranslocoModule,
  ],
  templateUrl: './home-page-editor.component.html',
  styleUrl: './home-page-editor.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomePageEditorComponent {
  private readonly draft = inject(HomePageDraftService);
  private readonly projectState = inject(ProjectStateService);
  private readonly dialogs = inject(DialogGatewayService);
  private readonly transloco = inject(TranslocoService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Whether the page is shown as it would look instead of the block list. */
  readonly preview = model(false);

  protected readonly icons = HOME_BLOCK_ICONS;
  protected readonly blocks = computed(() => this.draft.blocks() ?? []);

  /** Block types that can still be added. */
  protected readonly addableTypes = computed(() => {
    const used = new Set(this.blocks().map(block => block.type));
    return HOME_BLOCK_TYPES.filter(
      type => !SINGLE_HOME_BLOCKS.has(type) || !used.has(type)
    );
  });

  private readonly elementNames = computed(
    () => new Map(this.projectState.elements().map(e => [e.id, e.name]))
  );

  /** Name of a chosen element, or null once it is no longer in the tree. */
  protected nameOf(elementId: string): string | null {
    return this.elementNames().get(elementId) ?? null;
  }

  protected add(type: HomeBlockType): void {
    const block = createHomeBlock(type);
    this.draft.update(blocks => [...blocks, block]);
    this.focusInBlock(block.id, '.block-card');
  }

  protected remove(id: string): void {
    const index = this.blocks().findIndex(block => block.id === id);
    this.draft.update(blocks => blocks.filter(block => block.id !== id));
    // The button just used is gone: go on from the block that took its place.
    const next = this.blocks()[index] ?? this.blocks().at(-1);
    if (next) this.focusInBlock(next.id, '.block-card');
  }

  protected drop(event: CdkDragDrop<unknown>): void {
    this.reorder(event.previousIndex, event.currentIndex);
  }

  protected move(id: string, from: number, by: -1 | 1): void {
    this.reorder(from, from + by);
    // Moving the card in the page drops focus from the button just used; at
    // either end that button is off, so the other one takes over.
    const last = this.blocks().length - 1;
    const to = from + by;
    const up = by === -1 ? to > 0 : to === last;
    this.focusInBlock(id, up ? '.move-up' : '.move-down');
  }

  protected setWidth(id: string, width: HomeBlockWidth): void {
    this.patch<HomeBlock>(id, { width });
  }

  protected setText(
    id: string,
    field: 'title' | 'markdown' | 'alt' | 'caption',
    event: Event
  ): void {
    const { value } = event.target as HTMLInputElement | HTMLTextAreaElement;
    this.patch(id, { [field]: value });
  }

  protected setExcerpt(id: string, excerpt: boolean): void {
    this.patch<HomeDocumentBlock>(id, { excerpt });
  }

  protected async addLinks(block: HomeLinksBlock): Promise<void> {
    const result = await this.dialogs.openElementPickerDialog({
      title: this.label('chooseElements'),
      excludeIds: block.elementIds,
      maxSelections: MAX_LINKS_PER_PICK,
    });
    const added = result?.elements.map(e => e.id) ?? [];
    if (added.length === 0) return;
    this.patch<HomeLinksBlock>(block.id, {
      elementIds: [...block.elementIds, ...added],
    });
  }

  protected removeLink(block: HomeLinksBlock, elementId: string): void {
    this.patch<HomeLinksBlock>(block.id, {
      elementIds: block.elementIds.filter(id => id !== elementId),
    });
  }

  /** Choose the folder or document a block shows, or what an image opens. */
  protected async chooseElement(
    block: HomeFolderBlock | HomeDocumentBlock | HomeImageBlock
  ): Promise<void> {
    const picker = {
      folder: { titleKey: 'chooseFolder', filterType: ElementType.Folder },
      document: { titleKey: 'chooseDocument', filterType: ElementType.Item },
      image: { titleKey: 'chooseTarget', filterType: undefined },
    }[block.type];
    const result = await this.dialogs.openElementPickerDialog({
      title: this.label(picker.titleKey),
      filterType: picker.filterType,
      maxSelections: 1,
    });
    const elementId = result?.elements[0]?.id;
    if (elementId) this.patch<HomeFolderBlock>(block.id, { elementId });
  }

  protected clearTarget(id: string): void {
    this.patch<HomeImageBlock>(id, { elementId: undefined });
  }

  protected async chooseImage(id: string): Promise<void> {
    const project = this.projectState.project();
    if (!project) return;
    const result = await this.dialogs.openMediaSelectorDialog({
      username: project.username,
      slug: project.slug,
      filterType: 'image',
      title: this.label('chooseImage'),
    });
    if (!result?.selected) return;
    this.patch<HomeImageBlock>(id, {
      image: buildMediaReference(result.selected),
    });
  }

  protected reset(): void {
    this.draft.update(() => defaultHomeBlocks());
  }

  protected cancel(): void {
    this.draft.cancel();
  }

  protected async save(): Promise<void> {
    if (this.draft.replacesOthers()) {
      const replace = await this.dialogs.openConfirmationDialog({
        title: this.label('conflictTitle'),
        message: this.label('conflictMessage'),
        confirmText: this.label('conflictConfirm'),
        cancelText: this.label('cancel'),
      });
      if (!replace) return;
    }
    this.draft.save();
  }

  private reorder(from: number, to: number): void {
    this.draft.update(blocks => {
      const next = [...blocks];
      moveItemInArray(next, from, to);
      return next;
    });
  }

  /** Change some of a block's fields; `changes` must fit the block's type. */
  private patch<T extends HomeBlock>(id: string, changes: Partial<T>): void {
    this.draft.update(blocks =>
      blocks.map(block => (block.id === id ? { ...block, ...changes } : block))
    );
  }

  private focusInBlock(id: string, selector: string): void {
    afterNextRender(
      () => {
        const card = this.host.nativeElement.querySelector(
          `[data-block-id="${CSS.escape(id)}"]`
        );
        const target = card?.matches(selector)
          ? card
          : card?.querySelector(selector);
        if (target instanceof HTMLElement) target.focus();
      },
      { injector: this.injector }
    );
  }

  private label(key: string): string {
    return this.transloco.translate(`project.homeTab.editor.${key}`);
  }
}
