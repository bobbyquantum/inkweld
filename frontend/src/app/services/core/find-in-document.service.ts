import { inject, Injectable, signal } from '@angular/core';
import { type Editor } from '@bobbyquantum/ngx-editor';

import {
  dispatchClose,
  dispatchNextMatch,
  dispatchPreviousMatch,
  dispatchReplace,
  dispatchReplaceAll,
  dispatchSearch,
  dispatchToggleCaseSensitive,
  findPluginKey,
  type FindPluginState,
  getFindState,
} from '../../components/find-in-document/find-plugin';
import { LoggerService } from '../core/logger.service';

/**
 * Service for managing "Find and Replace" functionality.
 *
 * Handles:
 * - Opening/closing the find/replace UI
 * - Coordinating between the UI component and ProseMirror plugin
 * - Keyboard shortcut state
 * - Single and batch replacement operations
 */
@Injectable({
  providedIn: 'root',
})
export class FindInDocumentService {
  private readonly logger = inject(LoggerService);

  /** Whether the find bar is currently visible */
  readonly isOpen = signal(false);

  /** Current search query */
  readonly query = signal('');

  /** Whether case sensitivity is enabled */
  readonly caseSensitive = signal(false);

  /** Total number of matches */
  readonly matchCount = signal(0);

  /** Current match index (1-based for display, 0 if no matches) */
  readonly currentMatchNumber = signal(0);

  /** Whether replace mode is enabled (shows replace input) */
  readonly isReplaceMode = signal(false);

  /** Current replacement text */
  readonly replacementText = signal('');

  /** Whether the document can be edited, so replacing is on offer */
  readonly canReplace = signal(false);

  /** Reference to the current editor */
  private currentEditor: Editor | null = null;

  /**
   * Register the editor instance for find operations.
   * Called when a document is opened, and when zen mode opens or closes.
   */
  setEditor(editor: Editor | null): void {
    // A search ends with the editor it was made in
    if (editor !== this.currentEditor) this.close();
    this.currentEditor = editor;
  }

  /**
   * The editor is about to go, or another one is in front of it. Does nothing
   * when that one is registered already.
   */
  releaseEditor(editor: Editor): void {
    if (editor === this.currentEditor) this.setEditor(null);
  }

  /** Offer replacing or not, after the editor became editable or read-only. */
  refreshEditable(): void {
    this.canReplace.set(!!this.currentEditor?.view?.editable);
  }

  /**
   * Open the find bar and focus the search input.
   */
  open(): void {
    if (!this.currentEditor?.view) {
      this.logger.warn(
        'FindInDocumentService',
        'Cannot open find - no editor available'
      );
      return;
    }

    this.canReplace.set(this.currentEditor.view.editable);
    this.isOpen.set(true);
    this.logger.debug('FindInDocumentService', 'Find bar opened');
  }

  /**
   * Close the find bar and clear highlights.
   */
  close(): void {
    const view = this.currentEditor?.view;
    if (view && !view.isDestroyed) {
      dispatchClose(view);
    }

    this.isOpen.set(false);
    this.query.set('');
    this.matchCount.set(0);
    this.currentMatchNumber.set(0);
    this.isReplaceMode.set(false);
    this.replacementText.set('');
    this.logger.debug('FindInDocumentService', 'Find bar closed');
  }

  /** Put the cursor back in the document, after the find bar is dismissed. */
  focusEditor(): void {
    this.currentEditor?.view?.focus();
  }

  /**
   * Toggle replace mode on/off.
   */
  toggleReplaceMode(): void {
    this.isReplaceMode.update(v => !v);
    this.logger.debug(
      'FindInDocumentService',
      `Replace mode ${this.isReplaceMode() ? 'enabled' : 'disabled'}`
    );
  }

  /**
   * Set the replacement text.
   */
  setReplacementText(text: string): void {
    this.replacementText.set(text);
  }

  /**
   * Replace the current match with the replacement text.
   * Returns true if replacement was made, false otherwise.
   */
  replace(): boolean {
    if (!this.currentEditor?.view) {
      return false;
    }

    const result = dispatchReplace(
      this.currentEditor.view,
      this.replacementText()
    );

    if (result) {
      this.logger.debug('FindInDocumentService', 'Replaced current match');
    }
    // A mention is stepped over, which moves the current match as well
    setTimeout(() => this.updateMatchInfo(), 0);

    return result;
  }

  /**
   * Replace all matches with the replacement text.
   * Returns the number of replacements made.
   */
  replaceAll(): number {
    if (!this.currentEditor?.view) {
      return 0;
    }

    const count = dispatchReplaceAll(
      this.currentEditor.view,
      this.replacementText()
    );

    if (count > 0) {
      this.logger.debug(
        'FindInDocumentService',
        `Replaced all ${count} matches`
      );
      // Update match info after replacement
      setTimeout(() => this.updateMatchInfo(), 0);
    }

    return count;
  }

  /**
   * Perform a search with the given query.
   */
  search(searchQuery: string): void {
    this.query.set(searchQuery);

    if (!this.currentEditor?.view) {
      return;
    }

    dispatchSearch(this.currentEditor.view, searchQuery);
    this.updateMatchInfo();
  }

  /**
   * Navigate to the next match.
   */
  nextMatch(): void {
    if (!this.currentEditor?.view) {
      return;
    }

    dispatchNextMatch(this.currentEditor.view);
    this.updateMatchInfo();
  }

  /**
   * Navigate to the previous match.
   */
  previousMatch(): void {
    if (!this.currentEditor?.view) {
      return;
    }

    dispatchPreviousMatch(this.currentEditor.view);
    this.updateMatchInfo();
  }

  /**
   * Toggle case sensitivity.
   */
  toggleCaseSensitive(): void {
    const newValue = !this.caseSensitive();
    this.caseSensitive.set(newValue);

    if (!this.currentEditor?.view) {
      return;
    }

    dispatchToggleCaseSensitive(this.currentEditor.view, newValue);
    this.updateMatchInfo();
  }

  /**
   * Update match count and current match number from plugin state.
   */
  private updateMatchInfo(): void {
    if (!this.currentEditor?.view) {
      this.matchCount.set(0);
      this.currentMatchNumber.set(0);
      return;
    }
    this.canReplace.set(this.currentEditor.view.editable);

    const state = getFindState(this.currentEditor.view);
    if (state) {
      this.matchCount.set(state.matches.length);
      this.currentMatchNumber.set(
        state.matches.length > 0 ? state.currentMatchIndex + 1 : 0
      );
    }
  }

  /**
   * Get the current plugin state (for testing/debugging).
   */
  getPluginState(): FindPluginState | undefined {
    if (!this.currentEditor?.view) {
      return undefined;
    }
    return findPluginKey.getState(this.currentEditor.view.state);
  }
}
