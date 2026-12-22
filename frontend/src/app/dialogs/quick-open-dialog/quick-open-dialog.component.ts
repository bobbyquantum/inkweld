import { CdkListbox, CdkOption } from '@angular/cdk/listbox';
import {
  type AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  HostListener,
  inject,
  signal,
  ViewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { type Element } from '@inkweld/index';
import { TranslocoModule } from '@jsverse/transloco';
import { shortcutGroupTitleKey } from '@models/keyboard-shortcuts';
import { elementIcon } from '@utils/element-icon';
import { highlightMatches } from '@utils/fuzzy-match';

import {
  type CommandMatch,
  CommandRegistryService,
} from '../../services/core/command-registry.service';
import {
  COMMAND_MODE_PREFIX,
  type QuickOpenMode,
  type QuickOpenResult,
  QuickOpenService,
} from '../../services/core/quick-open.service';
import { ProjectStateService } from '../../services/project/project-state.service';
import { WorldbuildingService } from '../../services/worldbuilding/worldbuilding.service';

/** Data passed to the quick open dialog. */
export interface QuickOpenDialogData {
  /** Mode to open in; defaults to files. */
  mode?: QuickOpenMode;
}

/**
 * What the dialog closes with. Opening a file happens in the dialog; a command
 * is run by `QuickOpenService` once the dialog has closed.
 */
export interface QuickOpenDialogResult {
  element?: Element;
  commandId?: string;
}

/**
 * Quick open and command palette.
 *
 * - Files mode (Cmd/Ctrl + P): fuzzy search across project elements, recent
 *   files when the query is empty.
 * - Commands mode: the query starts with `>` (Cmd/Ctrl + Shift + P and
 *   Cmd/Ctrl + K open it that way). Outside a project it is the only mode.
 * - The input is a combobox driving a listbox through
 *   `aria-activedescendant`; arrow keys, Enter and Escape navigate.
 */
@Component({
  selector: 'app-quick-open-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CdkListbox,
    CdkOption,
    MatDialogModule,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    TranslocoModule,
  ],
  templateUrl: './quick-open-dialog.component.html',
  styleUrls: ['./quick-open-dialog.component.scss'],
})
export class QuickOpenDialogComponent implements AfterViewInit {
  private readonly dialogRef = inject(
    MatDialogRef<QuickOpenDialogComponent, QuickOpenDialogResult>
  );
  private readonly data = inject<QuickOpenDialogData | null>(MAT_DIALOG_DATA, {
    optional: true,
  });
  private readonly quickOpenService = inject(QuickOpenService);
  private readonly commandRegistry = inject(CommandRegistryService);
  private readonly projectState = inject(ProjectStateService);
  private readonly worldbuildingService = inject(WorldbuildingService);

  @ViewChild('searchInput') searchInput!: ElementRef<HTMLInputElement>;

  protected readonly listboxId = 'quick-open-listbox';
  protected readonly commandPrefix = COMMAND_MODE_PREFIX;
  protected readonly groupTitleKey = shortcutGroupTitleKey;

  /** Whether the pointer moved since the query last changed */
  private mouseMoved = false;

  /** Current search query, including the `>` of commands mode */
  readonly searchQuery = signal(
    this.data?.mode === 'commands' ? COMMAND_MODE_PREFIX : ''
  );

  /** Currently selected index in results */
  readonly selectedIndex = signal(0);

  /** Files mode needs a project; without one the palette only has commands. */
  readonly hasProject = computed(() => this.quickOpenService.hasProject());

  readonly mode = computed<QuickOpenMode>(() =>
    !this.hasProject() || this.searchQuery().startsWith(COMMAND_MODE_PREFIX)
      ? 'commands'
      : 'files'
  );

  /** The query without the `>` prefix. */
  readonly commandQuery = computed(() => {
    const query = this.searchQuery();
    return query.startsWith(COMMAND_MODE_PREFIX)
      ? query.slice(COMMAND_MODE_PREFIX.length)
      : query;
  });

  /** File results (files mode only) */
  readonly results = computed<QuickOpenResult[]>(() =>
    this.mode() === 'files'
      ? this.quickOpenService.search(this.searchQuery())
      : []
  );

  /** Command results (commands mode only) */
  readonly commandResults = computed<CommandMatch[]>(() =>
    this.mode() === 'commands'
      ? this.commandRegistry.search(this.commandQuery())
      : []
  );

  /** Number of options in the listbox, in either mode. */
  readonly itemCount = computed(() =>
    this.mode() === 'files'
      ? this.results().length
      : this.commandResults().length
  );

  /** Whether we're showing recent files (no query) */
  readonly showingRecent = computed(() => {
    return !this.searchQuery().trim();
  });

  /**
   * Heading above a row while no search is typed: the recent files come
   * first, then files that fill up the list without having been opened.
   */
  sectionTitle(index: number): string | null {
    if (!this.showingRecent()) return null;
    const results = this.results();
    const isRecent = results[index].isRecent;
    if (index > 0 && results[index - 1].isRecent === isRecent) return null;
    if (isRecent) return 'dialogs.quickOpen.recentFiles';
    return index > 0
      ? 'dialogs.quickOpen.otherFiles'
      : 'dialogs.quickOpen.filesList';
  }

  /**
   * Listbox value: the selected option's index, so it gets aria-selected.
   * Empty when there are no options (the listbox rejects unknown values).
   */
  readonly listboxValue = computed<readonly number[]>(() =>
    this.itemCount() > 0 ? [this.selectedIndex()] : []
  );

  /** Id of the selected option, for `aria-activedescendant`. */
  readonly activeDescendant = computed(() =>
    this.itemCount() > 0 ? this.optionId(this.selectedIndex()) : null
  );

  @HostListener('document:keydown', ['$event'])
  onDocumentKeydown(event: KeyboardEvent): void {
    this.handleKeydown(event);
  }

  ngAfterViewInit(): void {
    setTimeout(() => this.focusInput());
  }

  /**
   * Handle search input changes.
   */
  onSearchChange(value: string): void {
    this.searchQuery.set(value);
    this.selectedIndex.set(0); // Reset selection when query changes
    this.mouseMoved = false;
  }

  /**
   * Switch modes while open (e.g. Cmd/Ctrl + Shift + P pressed in files mode).
   */
  setMode(mode: QuickOpenMode): void {
    if (mode === this.mode()) return;
    this.onSearchChange(mode === 'commands' ? COMMAND_MODE_PREFIX : '');
    this.focusInput();
  }

  /** DOM id of an option. */
  optionId(index: number): string {
    return `quick-open-option-${index}`;
  }

  /**
   * Handle keyboard navigation.
   */
  private handleKeydown(event: KeyboardEvent): void {
    const count = this.itemCount();

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        event.stopPropagation();
        this.selectedIndex.set(Math.min(this.selectedIndex() + 1, count - 1));
        this.scrollSelectedIntoView();
        break;

      case 'ArrowUp':
        event.preventDefault();
        event.stopPropagation();
        this.selectedIndex.set(Math.max(this.selectedIndex() - 1, 0));
        this.scrollSelectedIntoView();
        break;

      case 'Enter':
        event.preventDefault();
        event.stopPropagation();
        this.activateSelected();
        break;

      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        this.dialogRef.close();
        break;
    }
  }

  private activateSelected(): void {
    const index = this.selectedIndex();
    if (this.mode() === 'files') {
      this.selectResult(this.results()[index]);
    } else {
      this.selectCommand(this.commandResults()[index]);
    }
  }

  private focusInput(): void {
    this.searchInput?.nativeElement?.focus();
  }

  /**
   * Scroll the selected item into view.
   */
  private scrollSelectedIntoView(): void {
    setTimeout(() => {
      const selected = document.getElementById(
        this.optionId(this.selectedIndex())
      );
      selected?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }

  /**
   * Select a result and open the document.
   */
  selectResult(result: QuickOpenResult | undefined): void {
    if (!result) return;

    this.projectState.openDocument(result.element);
    this.dialogRef.close({ element: result.element });
  }

  /**
   * Choose a command. It runs after the dialog has closed; greyed-out
   * commands do nothing.
   */
  selectCommand(match: CommandMatch | undefined): void {
    if (!match?.enabled) return;
    this.dialogRef.close({ commandId: match.command.id });
  }

  /**
   * Handle click on a result item.
   */
  onResultClick(result: QuickOpenResult, index: number): void {
    this.selectedIndex.set(index);
    this.selectResult(result);
  }

  /** Handle click on a command. */
  onCommandClick(match: CommandMatch, index: number): void {
    this.selectedIndex.set(index);
    this.selectCommand(match);
  }

  /**
   * Handle mouse enter on a result item. A list drawn under a pointer that
   * isn't moving fires this too; that must not take the selection from the
   * best match.
   */
  onResultMouseEnter(index: number): void {
    if (this.mouseMoved) this.selectedIndex.set(index);
  }

  /** The pointer has moved since the results last changed. */
  @HostListener('document:mousemove')
  onMouseMove(): void {
    this.mouseMoved = true;
  }

  /**
   * Get icon for an element.
   */
  getIcon(result: QuickOpenResult): string {
    const { element } = result;
    const schema = element.schemaId
      ? this.worldbuildingService.getSchemaById(element.schemaId)
      : null;
    return elementIcon(element, schema?.icon);
  }

  /**
   * Get highlighted name HTML for a result.
   * Wraps matched characters in <mark> tags, grouping consecutive matches.
   */
  getHighlightedName(result: QuickOpenResult): string {
    return highlightMatches(result.element.name, result.matchPositions);
  }

  /** Highlighted label HTML for a command. */
  getHighlightedLabel(match: CommandMatch): string {
    return highlightMatches(match.label, match.matchPositions);
  }

  /**
   * Track by function for results.
   */
  trackByElementId(_index: number, result: QuickOpenResult): string {
    return result.element.id;
  }
}
