import { inject, Injectable, signal } from '@angular/core';
import { MatDialog, type MatDialogRef } from '@angular/material/dialog';
import { type Element, ElementType } from '@inkweld/index';
import { fuzzyMatch } from '@utils/fuzzy-match';

import type {
  QuickOpenDialogComponent,
  QuickOpenDialogData,
  QuickOpenDialogResult,
} from '../../dialogs/quick-open-dialog/quick-open-dialog.component';
import { ProjectStateService } from '../project/project-state.service';
import { RecentFilesService } from '../project/recent-files.service';
import { CommandRegistryService } from './command-registry.service';

/**
 * Result item from quick open search
 */
export interface QuickOpenResult {
  element: Element;
  /** Highlighted match positions in name */
  matchPositions: number[];
  /** Score for ranking (higher is better match) */
  score: number;
  /** Path breadcrumb (e.g., "Folder > Subfolder") */
  path: string;
  /** Whether this is from recent files */
  isRecent: boolean;
}

/** What the quick open dialog searches: project files, or commands (`>`). */
export type QuickOpenMode = 'files' | 'commands';

/** Command context the project page enters while it is mounted. */
export const PROJECT_COMMAND_CONTEXT = 'project';

/** Prefix that switches the quick open dialog to commands, as in VS Code. */
export const COMMAND_MODE_PREFIX = '>';

/**
 * Quick open and the command palette, one dialog.
 *
 * Files mode (Cmd/Ctrl + P) fuzzy-searches the project's elements, recent
 * files first. Typing `>` (or opening it with Cmd/Ctrl + Shift + P or
 * Cmd/Ctrl + K) switches to commands from `CommandRegistryService`. Outside a
 * project it only offers commands. The shortcuts themselves are commands
 * (see `GlobalCommandsService`), run by `GlobalShortcutService`.
 */
@Injectable({
  providedIn: 'root',
})
export class QuickOpenService {
  private readonly dialog = inject(MatDialog);
  private readonly projectState = inject(ProjectStateService);
  private readonly recentFilesService = inject(RecentFilesService);
  private readonly commandRegistry = inject(CommandRegistryService);

  /** Whether the quick open dialog is currently open */
  readonly isOpen = signal(false);

  /** Mode to open in, updated by requests made while the dialog loads. */
  private pendingMode: QuickOpenMode = 'files';

  /** Current dialog reference */
  private dialogRef: MatDialogRef<
    QuickOpenDialogComponent,
    QuickOpenDialogResult
  > | null = null;

  /**
   * Open the dialog in the given mode. When it is already open, switch it to
   * that mode instead.
   */
  async open(mode: QuickOpenMode = 'files'): Promise<void> {
    if (this.isOpen()) {
      if (this.dialogRef) {
        this.dialogRef.componentInstance?.setMode(mode);
      } else {
        // Still loading the dialog: open it in the latest mode asked for.
        this.pendingMode = mode;
      }
      return;
    }

    this.isOpen.set(true);
    this.pendingMode = mode;
    try {
      const { QuickOpenDialogComponent } =
        await import('../../dialogs/quick-open-dialog/quick-open-dialog.component');
      mode = this.pendingMode;
      this.dialogRef = this.dialog.open<
        QuickOpenDialogComponent,
        QuickOpenDialogData,
        QuickOpenDialogResult
      >(QuickOpenDialogComponent, {
        data: { mode },
        width: '600px',
        maxWidth: '90vw',
        maxHeight: '80vh',
        panelClass: 'quick-open-dialog',
        autoFocus: 'dialog',
        // Focus goes back where it was (the editor, a tree row) on close.
        restoreFocus: true,
        hasBackdrop: true,
      });
    } catch (error) {
      this.isOpen.set(false);
      throw error;
    }

    this.dialogRef.afterClosed().subscribe(result => {
      this.isOpen.set(false);
      this.dialogRef = null;
      // Run a chosen command once the palette is gone and focus is back, so
      // a command that opens a dialog of its own restores focus correctly.
      if (result?.commandId) {
        this.commandRegistry.run(result.commandId, { recordRecent: true });
      }
    });
  }

  /**
   * Close the quick open dialog.
   */
  close(): void {
    if (this.dialogRef) {
      this.dialogRef.close();
    }
  }

  /**
   * Whether files mode is available: the project page is mounted (it enters
   * the `project` command context) and its project has loaded.
   */
  hasProject(): boolean {
    return (
      this.commandRegistry.isInContext(PROJECT_COMMAND_CONTEXT) &&
      !!this.projectState.project()
    );
  }

  /**
   * Search elements with fuzzy matching.
   *
   * @param query - Search query string
   * @returns Sorted array of matching results
   */
  search(query: string): QuickOpenResult[] {
    const elements = this.projectState.elements();
    const project = this.projectState.project();

    if (!elements.length || !project) {
      return [];
    }

    // Get recent files for this project
    const recentFiles = this.recentFilesService.getRecentFilesForProject(
      project.username,
      project.slug
    );
    const recentIds = new Set(recentFiles.map(f => f.id));

    // Build element map for path resolution
    const elementMap = new Map(elements.map(el => [el.id, el]));

    // If no query, return recent files
    if (!query.trim()) {
      return this.getRecentResults(elements, recentIds, elementMap);
    }

    const normalizedQuery = query.toLowerCase().trim();
    const results: QuickOpenResult[] = [];

    for (const element of elements) {
      // Only search openable elements (not folders unless they have no children)
      if (element.type === ElementType.Folder) {
        continue;
      }

      const matchResult = this.fuzzyMatch(element.name, normalizedQuery);
      if (matchResult) {
        results.push({
          element,
          matchPositions: matchResult.positions,
          score: matchResult.score + (recentIds.has(element.id) ? 100 : 0),
          path: this.getElementPath(element, elementMap),
          isRecent: recentIds.has(element.id),
        });
      }
    }

    // Sort by score (descending)
    results.sort((a, b) => b.score - a.score);

    // Limit results
    return results.slice(0, 50);
  }

  /**
   * Get recent files as results (when no search query).
   */
  private getRecentResults(
    elements: Element[],
    recentIds: Set<string>,
    elementMap: Map<string, Element>
  ): QuickOpenResult[] {
    const project = this.projectState.project();
    if (!project) return [];

    const recentFiles = this.recentFilesService.getRecentFilesForProject(
      project.username,
      project.slug
    );

    const results: QuickOpenResult[] = [];

    // Add recent files first
    for (const recent of recentFiles) {
      const element = elementMap.get(recent.id);
      if (element) {
        results.push({
          element,
          matchPositions: [],
          score: 1000 - results.length, // Preserve recent order
          path: this.getElementPath(element, elementMap),
          isRecent: true,
        });
      }
    }

    // Add other non-folder elements if we have room
    if (results.length < 10) {
      const remaining = elements
        .filter(el => el.type !== ElementType.Folder && !recentIds.has(el.id))
        .slice(0, 10 - results.length);

      for (const element of remaining) {
        results.push({
          element,
          matchPositions: [],
          score: 0,
          path: this.getElementPath(element, elementMap),
          isRecent: false,
        });
      }
    }

    return results;
  }

  /**
   * Fuzzy match a query against a target string (see `utils/fuzzy-match.ts`).
   */
  private fuzzyMatch(
    target: string,
    query: string
  ): { positions: number[]; score: number } | null {
    return fuzzyMatch(target, query);
  }

  /**
   * Get the path breadcrumb for an element.
   *
   * @param element - Element to get path for
   * @param elementMap - Map of all elements by ID
   * @returns Path string like "Folder > Subfolder"
   */
  private getElementPath(
    element: Element,
    elementMap: Map<string, Element>
  ): string {
    const pathParts: string[] = [];
    let current: Element | undefined = element;

    // Walk up the tree to build path
    while (current?.parentId) {
      const parent = elementMap.get(current.parentId);
      if (parent) {
        pathParts.unshift(parent.name);
        current = parent;
      } else {
        break;
      }
    }

    return pathParts.join(' › ');
  }
}
