import { computed, inject, Injectable, signal } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import {
  SHORTCUT_GROUPS,
  type ShortcutGroupId,
} from '@models/keyboard-shortcuts';
import { fuzzyMatch } from '@utils/fuzzy-match';
import { formatShortcut, isMacPlatform } from '@utils/keyboard-shortcut';

/**
 * A command the user can run from the command palette, and by keyboard
 * shortcut when it has one.
 *
 * Register commands with {@link CommandRegistryService.register}. A command
 * that only makes sense on one page is registered by that page while it is
 * mounted and unregistered when it is destroyed.
 */
export interface AppCommand {
  /** Unique id, e.g. `project.toggleZenMode`. */
  id: string;
  /** Translation key of the label shown in the palette and shortcut sheet. */
  labelKey: string;
  /** Material icon name. */
  icon?: string;
  /**
   * Translation key of extra words to match in the palette (synonyms,
   * separated by spaces), e.g. "fullscreen focus distraction" for zen mode.
   */
  keywordsKey?: string;
  /** Category shown in the palette; also the shortcut sheet section. */
  category: ShortcutGroupId;
  /**
   * Keyboard shortcuts in `prosemirror-keymap` notation (`'Mod-Shift-p'`,
   * `'?'`). The first is the one shown in the palette.
   */
  shortcuts?: readonly string[];
  /**
   * Who handles the shortcut. `'global'` (the default): the global shortcut
   * handler runs the command. `'display'`: another handler binds it (e.g. the
   * editor keymap binds Mod-f), so it is only shown.
   */
  shortcutBinding?: 'global' | 'display';
  /**
   * Whether the command exists in the current context (a project is open,
   * server mode, a document tab is selected…). Hidden from the palette and
   * not run by its shortcut when false.
   */
  visible?: () => boolean;
  /**
   * Whether the command can run right now (e.g. needs write access). Shown
   * greyed out in the palette, and not run, when false.
   */
  enabled?: () => boolean;
  /** Whether to list it in the palette; false for e.g. "open the palette". */
  showInPalette?: boolean;
  /** Runs the command. */
  run: () => void | Promise<void>;
}

/** A command matched by {@link CommandRegistryService.search}. */
export interface CommandMatch {
  command: AppCommand;
  /** Translated label. */
  label: string;
  /** Matched character positions in the label, for highlighting. */
  matchPositions: number[];
  score: number;
  enabled: boolean;
  isRecent: boolean;
  /** Key caps of the primary shortcut, empty when there is none. */
  shortcutKeys: string[];
}

const RECENT_STORAGE_KEY = 'inkweld-recent-commands';
const MAX_RECENT = 8;
const RECENT_BOOST = 50;

/**
 * The single place commands are registered. The command palette lists them,
 * `GlobalShortcutService` runs their shortcuts and the keyboard shortcut sheet
 * documents them.
 */
@Injectable({ providedIn: 'root' })
export class CommandRegistryService {
  private readonly transloco = inject(TranslocoService);

  /** Whether shortcuts are shown with Mac key caps. */
  readonly isMac = isMacPlatform();

  private readonly registered = signal<ReadonlyMap<string, AppCommand>>(
    new Map()
  );

  private readonly recentIds = signal<string[]>(this.loadRecent());

  /** Active contexts (e.g. `project`), counted so nested entries balance. */
  private readonly contexts = signal<ReadonlyMap<string, number>>(new Map());

  /** Every registered command, in registration order. */
  readonly commands = computed(() => [...this.registered().values()]);

  /** Ids of recently run palette commands, most recent first. */
  readonly recentCommandIds = this.recentIds.asReadonly();

  /**
   * Register one or more commands. A command with the id of one already
   * registered replaces it (a page can override a global command).
   *
   * @returns A function that unregisters exactly these commands
   */
  register(commands: AppCommand | readonly AppCommand[]): () => void {
    const list: readonly AppCommand[] = Array.isArray(commands)
      ? commands
      : [commands as AppCommand];
    this.registered.update(current => {
      const next = new Map(current);
      for (const command of list) {
        next.set(command.id, command);
      }
      return next;
    });
    return () => this.unregisterExact(list);
  }

  /** Unregister commands by id. */
  unregister(...ids: string[]): void {
    this.registered.update(current => {
      const next = new Map(current);
      for (const id of ids) next.delete(id);
      return next;
    });
  }

  /**
   * Mark a context (e.g. `project` while the project page is mounted) as
   * active, for `visible` predicates of commands registered elsewhere.
   *
   * @returns A function that leaves the context again
   */
  enterContext(name: string): () => void {
    this.changeContext(name, 1);
    let left = false;
    return () => {
      if (left) return;
      left = true;
      this.changeContext(name, -1);
    };
  }

  /** Whether a context is active. */
  isInContext(name: string): boolean {
    return (this.contexts().get(name) ?? 0) > 0;
  }

  private changeContext(name: string, delta: number): void {
    this.contexts.update(current => {
      const next = new Map(current);
      const count = (next.get(name) ?? 0) + delta;
      if (count > 0) next.set(name, count);
      else next.delete(name);
      return next;
    });
  }

  /** Look up a registered command. */
  get(id: string): AppCommand | undefined {
    return this.registered().get(id);
  }

  /** Whether the command exists in the current context. */
  isVisible(command: AppCommand): boolean {
    return command.visible?.() ?? true;
  }

  /** Whether the command is visible and can run now. */
  isEnabled(command: AppCommand): boolean {
    return this.isVisible(command) && (command.enabled?.() ?? true);
  }

  /**
   * Run a command if it is visible and enabled.
   *
   * @param options.recordRecent remember it as recently used (palette runs)
   * @returns whether it ran
   */
  run(id: string, options: { recordRecent?: boolean } = {}): boolean {
    const command = this.get(id);
    if (!command || !this.isEnabled(command)) return false;
    if (options.recordRecent) this.recordRecent(id);
    void Promise.resolve(command.run()).catch((error: unknown) => {
      console.error(`Command ${id} failed:`, error);
    });
    return true;
  }

  /** The translated label of a command. */
  label(command: AppCommand): string {
    return this.transloco.translate(command.labelKey);
  }

  /** Key caps of a shortcut on this platform. */
  formatShortcut(spec: string): string[] {
    return formatShortcut(spec, this.isMac);
  }

  /**
   * Commands for the palette matching a query.
   *
   * Hidden commands and those not shown in the palette are left out; greyed
   * (disabled) ones are kept but listed after the enabled ones. With no
   * query, recently used commands come first, then the rest by category and
   * label. With a query, label and keywords are fuzzy-matched and recent
   * commands get a boost.
   */
  search(query: string): CommandMatch[] {
    const normalized = query.trim().toLowerCase();
    const recent = this.recentIds();
    const recentRank = new Map(recent.map((id, index) => [id, index]));
    const matches: CommandMatch[] = [];

    for (const command of this.commands()) {
      if (command.showInPalette === false || !this.isVisible(command)) {
        continue;
      }
      const match = this.matchCommand(command, normalized, recentRank);
      if (match) matches.push(match);
    }

    return matches.sort((a, b) => this.compareMatches(a, b, normalized));
  }

  private matchCommand(
    command: AppCommand,
    query: string,
    recentRank: Map<string, number>
  ): CommandMatch | null {
    const label = this.label(command);
    const isRecent = recentRank.has(command.id);
    let positions: number[] = [];
    let score = 0;

    if (query) {
      const labelMatch = fuzzyMatch(label, query);
      const keywordScore = this.keywordScore(command, query);
      if (!labelMatch && keywordScore === null) return null;
      positions = labelMatch?.positions ?? [];
      score = Math.max(labelMatch?.score ?? 0, keywordScore ?? 0);
      if (isRecent) score += RECENT_BOOST;
    } else if (isRecent) {
      score = 1000 - (recentRank.get(command.id) ?? 0);
    }

    const primary = command.shortcuts?.[0];
    return {
      command,
      label,
      matchPositions: positions,
      score,
      enabled: this.isEnabled(command),
      isRecent,
      shortcutKeys: primary ? this.formatShortcut(primary) : [],
    };
  }

  /** Best fuzzy score of the query against any keyword, or null. */
  private keywordScore(command: AppCommand, query: string): number | null {
    if (!command.keywordsKey) return null;
    const keywords = this.transloco
      .translate(command.keywordsKey)
      .split(/\s+/)
      .filter(Boolean);
    let best: number | null = null;
    for (const keyword of keywords) {
      const match = fuzzyMatch(keyword, query);
      // Keyword hits rank just below an equally good label hit.
      if (match) best = Math.max(best ?? 0, match.score - 1);
    }
    return best;
  }

  private compareMatches(
    a: CommandMatch,
    b: CommandMatch,
    query: string
  ): number {
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    if (a.score !== b.score) return b.score - a.score;
    if (!query && a.command.category !== b.command.category) {
      return (
        SHORTCUT_GROUPS.indexOf(a.command.category) -
        SHORTCUT_GROUPS.indexOf(b.command.category)
      );
    }
    return a.label.localeCompare(b.label);
  }

  private unregisterExact(commands: readonly AppCommand[]): void {
    this.registered.update(current => {
      const next = new Map(current);
      for (const command of commands) {
        // Leave a command that has since been replaced by another registration.
        if (next.get(command.id) === command) next.delete(command.id);
      }
      return next;
    });
  }

  private recordRecent(id: string): void {
    const next = [id, ...this.recentIds().filter(r => r !== id)].slice(
      0,
      MAX_RECENT
    );
    this.recentIds.set(next);
    try {
      localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage full or unavailable: recents stay for this session only.
    }
  }

  private loadRecent(): string[] {
    try {
      const raw = localStorage.getItem(RECENT_STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? parsed.filter((v): v is string => typeof v === 'string')
        : [];
    } catch {
      return [];
    }
  }
}
