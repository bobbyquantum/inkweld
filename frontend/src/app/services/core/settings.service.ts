import {
  computed,
  DestroyRef,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import {
  DEFAULT_EDITOR_APPEARANCE,
  type EditorAppearance,
  normalizeEditorAppearance,
} from '@models/editor-appearance';

import { StorageContextService } from './storage-context.service';

/** The writing preferences, as stored for one profile. */
interface WritingSettings {
  /** The profile-scoped settings key they were read from or saved under. */
  key: string;
  appearance: EditorAppearance;
  typewriter: boolean;
  focus: boolean;
}

const SETTINGS_BASE_KEY = 'userSettings';

/**
 * Unprefixed localStorage key for this browser's copy of the user's "No AI /
 * Allow AI" choice: `'allow'`, `'none'`, or absent when nobody has chosen in
 * this browser. It belongs to the browser, not to a profile: /setup offers it
 * before any profile exists, and the browser's own agent (WebMCP) is per
 * browser. With a server account the account's choice is the one that counts
 * (`AiPreferenceSyncService` keeps the two in step).
 */
export const AI_PREFERENCE_KEY = 'inkweld-ai';

/**
 * Set (`'1'`) while a choice made in this browser hasn't reached a server
 * account yet: made on /setup, offline, or in Browser mode. The next server
 * account that signs in here takes it instead of overwriting it, unless it
 * belongs to another account ({@link AI_PREFERENCE_ACCOUNT_KEY}).
 */
export const AI_PREFERENCE_UNSYNCED_KEY = 'inkweld-ai-unsynced';

/**
 * Id of the server account that this browser's choice belongs to. Absent
 * while it is nobody's: made on /setup or in Browser mode, or stored by a
 * version that didn't keep this. People who share a browser each have their
 * own account, and one's "Allow AI" is not the other's.
 */
export const AI_PREFERENCE_ACCOUNT_KEY = 'inkweld-ai-account';

/** This browser's copy of the "No AI / Allow AI" choice. */
interface AiChoice {
  /** `null` while nobody has chosen, which counts as "No AI" */
  value: 'allow' | 'none' | null;
  /** See {@link AI_PREFERENCE_UNSYNCED_KEY} */
  unsynced: boolean;
  /** See {@link AI_PREFERENCE_ACCOUNT_KEY} */
  accountId: string | null;
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable (private mode/quota); keep UI reactive.
  }
}

function readAiChoice(): AiChoice {
  const value = readStorage(AI_PREFERENCE_KEY);
  return {
    value: value === 'allow' || value === 'none' ? value : null,
    unsynced: readStorage(AI_PREFERENCE_UNSYNCED_KEY) === '1',
    accountId: readStorage(AI_PREFERENCE_ACCOUNT_KEY),
  };
}

const AI_PREFERENCE_KEYS: ReadonlySet<string> = new Set([
  AI_PREFERENCE_KEY,
  AI_PREFERENCE_UNSYNCED_KEY,
  AI_PREFERENCE_ACCOUNT_KEY,
]);

@Injectable({
  providedIn: 'root',
})
export class SettingsService {
  private readonly storageContext = inject(StorageContextService);

  private get settingsKey(): string {
    return this.storageContext.prefixKey(SETTINGS_BASE_KEY);
  }

  /**
   * Internal writable signal backing the "show breadcrumbs" preference.
   * Updates must go through {@link setShowBreadcrumbs} so the value is
   * persisted to localStorage.
   */
  private readonly _showBreadcrumbs = signal<boolean>(
    this.getSetting<boolean>('showBreadcrumbs', true)
  );

  /**
   * Read-only reactive signal for the "show breadcrumbs" preference.
   * Components that conditionally render the editor breadcrumb bar should
   * subscribe to this signal so the UI updates immediately when the user
   * toggles it.
   *
   * Defaults to `true` (breadcrumbs visible).
   */
  readonly showBreadcrumbs = this._showBreadcrumbs.asReadonly();

  /**
   * Internal writable signal backing the "dense sidebar" preference.
   * Updates must go through {@link setDenseLayout} so the value is persisted
   * to localStorage.
   */
  private readonly _denseLayout = signal<boolean>(
    this.getSetting<boolean>('denseLayout', true)
  );

  /**
   * Read-only reactive signal for the "dense sidebar" preference. Components
   * that render the project shell should subscribe so the layout updates
   * immediately when the user toggles it.
   *
   * Defaults to `true` (dense) — but the preference only ever tightens the
   * desktop sidebar, so phones keep their larger touch targets regardless.
   * Users can turn it off in Settings → Project Tree.
   */
  readonly denseLayout = this._denseLayout.asReadonly();

  /**
   * Internal writable signal backing the "clicking a folder opens it"
   * preference. Updates must go through {@link setFolderClickOpens}.
   */
  private readonly _folderClickOpens = signal<boolean>(
    this.getSetting<boolean>('folderClickOpens', false)
  );

  /**
   * Whether clicking a folder in the project tree also opens its folder view
   * (corkboard / outline) in a tab, rather than only expanding it. Defaults
   * to `false`: browsing the tree should not replace the open editor.
   */
  readonly folderClickOpens = this._folderClickOpens.asReadonly();

  /**
   * Internal writable signal backing the "Markdown shortcuts while typing"
   * preference. Updates must go through {@link setMarkdownShortcuts}.
   */
  private readonly _markdownShortcuts = signal<boolean>(
    this.getSetting<boolean>('markdownShortcuts', false)
  );

  /**
   * Whether typing Markdown at the start of a paragraph ("# ", "> ", "- ",
   * "1. ", "**bold**", smart quotes…) converts it as you type. Defaults to
   * `false`: prose often starts a line with "#" or "-" and should stay as typed.
   * Read when an editor is created, so a change applies to documents opened
   * afterwards.
   */
  readonly markdownShortcuts = this._markdownShortcuts.asReadonly();

  /**
   * The settings key of the active profile, tracking a profile switch (the
   * storage context's `prefix`) so the writing preferences below follow it.
   */
  private readonly activeSettingsKey = computed(() => {
    // Some test doubles of the storage context have no `prefix` signal.
    const prefix = this.storageContext.prefix as unknown;
    if (typeof prefix === 'function') (prefix as () => string)();
    return this.safeSettingsKey();
  });

  /**
   * The writing preferences last read or set. Updates go through
   * {@link setEditorAppearance}, {@link resetEditorAppearance},
   * {@link setZenTypewriterScrolling} and {@link setZenFocusMode}.
   */
  private readonly _writing = signal<WritingSettings>(
    this.readWritingSettings(this.safeSettingsKey())
  );

  /**
   * The active profile's writing preferences: {@link _writing} while it
   * belongs to that profile, else read afresh after a profile switch, so a
   * change never merges one profile's values into another's.
   */
  private readonly writing = computed<WritingSettings>(() => {
    const key = this.activeSettingsKey();
    const current = this._writing();
    return current.key === key ? current : this.readWritingSettings(key);
  });

  /**
   * How writing looks in the document editor and zen mode. Stored as one
   * object under `editorAppearance`; a field missing from an older save, or
   * no longer valid, reads as its default (`normalizeEditorAppearance`).
   * Applies at once to open editors.
   */
  readonly editorAppearance = computed(() => this.writing().appearance);

  /**
   * Whether zen mode keeps the line being typed in the middle of the screen.
   * Defaults to `false`.
   */
  readonly zenTypewriterScrolling = computed(() => this.writing().typewriter);

  /**
   * Whether zen mode dims every block but the one holding the caret.
   * Defaults to `false`.
   */
  readonly zenFocusMode = computed(() => this.writing().focus);

  /**
   * The "No AI / Allow AI" choice as this tab knows it. Changes go through
   * {@link saveAiChoice}, which stores them too.
   */
  private readonly aiChoice = signal<AiChoice>(readAiChoice());

  /** The server account that is signed in in this tab, once it is known */
  private aiAccountId: string | null = null;

  private readonly _aiChoicesMade = signal(0);

  /**
   * The user's own consent to AI features, on top of the admin's AI kill
   * switch: AI runs only when the server allows it *and* the user has chosen
   * "Allow AI". Defaults to `false` ("No AI"): every AI feature is opt-in.
   * It covers the server's AI features (image generation, Auto-Review, MCP
   * access) through `SystemConfigService`, and the WebMCP tools for the
   * browser's own agent, which need no server. Stored per browser under
   * {@link AI_PREFERENCE_KEY}, shared by every profile, and on the signed-in
   * server account so it follows the user to other devices. Follows a choice
   * made in another tab.
   */
  readonly aiAllowed = computed(() => this.aiChoice().value === 'allow');

  /**
   * True while a choice made in this browser still has to be sent to a
   * server account (see {@link AI_PREFERENCE_UNSYNCED_KEY}).
   */
  readonly aiChoiceUnsynced = computed(() => this.aiChoice().unsynced);

  /** Goes up with every choice made in this tab, not in another one. */
  readonly aiChoicesMade = this._aiChoicesMade.asReadonly();

  constructor() {
    // Another tab changed a preference. Only the others are told.
    const onStorage = ({ key }: StorageEvent): void => {
      if (key === null || AI_PREFERENCE_KEYS.has(key)) this.followAiChoice();
      if (key === null || key === this.safeSettingsKey()) this.readAgain();
    };
    globalThis.addEventListener('storage', onStorage);
    inject(DestroyRef).onDestroy(() =>
      globalThis.removeEventListener('storage', onStorage)
    );
  }

  getSetting<T>(key: string, defaultValue: T): T {
    const settings = this.getSettings();
    const value = settings[key];
    return this.isValidType<T>(value) ? value : defaultValue;
  }

  setSetting<T>(key: string, value: T): void {
    const settings = this.getSettings();
    settings[key] = value;
    localStorage.setItem(this.settingsKey, JSON.stringify(settings));
  }

  /**
   * Update the "show breadcrumbs" preference. Persists to storage and updates
   * the reactive signal so subscribed components re-render.
   */
  setShowBreadcrumbs(value: boolean): void {
    this._showBreadcrumbs.set(value);
    try {
      this.setSetting<boolean>('showBreadcrumbs', value);
    } catch {
      // Storage can be unavailable (private mode/quota); keep UI reactive.
    }
  }

  /**
   * Update the "Markdown shortcuts while typing" preference. Persists to
   * storage and updates the reactive signal.
   */
  setMarkdownShortcuts(value: boolean): void {
    this._markdownShortcuts.set(value);
    try {
      this.setSetting<boolean>('markdownShortcuts', value);
    } catch {
      // Storage can be unavailable (private mode/quota); keep UI reactive.
    }
  }

  /**
   * Change some of the editor appearance. Persists the whole (normalized)
   * appearance and updates the reactive signal.
   */
  setEditorAppearance(changes: Partial<EditorAppearance>): void {
    const current = this.writing();
    const next = normalizeEditorAppearance({
      ...current.appearance,
      ...changes,
    });
    this._writing.set({ ...current, appearance: next });
    try {
      this.setSetting<EditorAppearance>('editorAppearance', next);
    } catch {
      // Storage can be unavailable (private mode/quota); keep UI reactive.
    }
  }

  /** Put the editor appearance back to its defaults. */
  resetEditorAppearance(): void {
    this._writing.set({
      ...this.writing(),
      appearance: { ...DEFAULT_EDITOR_APPEARANCE },
    });
    try {
      const settings = this.getSettings();
      delete settings['editorAppearance'];
      localStorage.setItem(this.settingsKey, JSON.stringify(settings));
    } catch {
      // Storage can be unavailable (private mode/quota); keep UI reactive.
    }
  }

  /** Turn zen mode's typewriter scrolling on or off, and persist it. */
  setZenTypewriterScrolling(value: boolean): void {
    this._writing.set({ ...this.writing(), typewriter: value });
    try {
      this.setSetting<boolean>('zenTypewriterScrolling', value);
    } catch {
      // Storage can be unavailable (private mode/quota); keep UI reactive.
    }
  }

  /** Turn zen mode's focus mode on or off, and persist it. */
  setZenFocusMode(value: boolean): void {
    this._writing.set({ ...this.writing(), focus: value });
    try {
      this.setSetting<boolean>('zenFocusMode', value);
    } catch {
      // Storage can be unavailable (private mode/quota); keep UI reactive.
    }
  }

  /**
   * Record the user's own "No AI / Allow AI" choice. `SystemConfigService`
   * and `WebMcpService` follow the signal; `AiPreferenceSyncService` sends it
   * to the signed-in account, or to the next one that signs in here.
   */
  setAiAllowed(value: boolean): void {
    this.saveAiChoice({
      value: value ? 'allow' : 'none',
      unsynced: true,
      accountId: this.aiAccountId,
    });
    this._aiChoicesMade.update(count => count + 1);
  }

  /**
   * Whether this browser has a choice that `accountId` still has to be told:
   * one of its own, or one made here without an account.
   */
  hasUnsentAiChoice(accountId: string): boolean {
    const { unsynced, accountId: owner } = this.aiChoice();
    return unsynced && (owner === null || owner === accountId);
  }

  /** The choice made in this browser is `accountId`'s from now on. */
  assignAiChoice(accountId: string): void {
    this.aiAccountId = accountId;
    this.saveAiChoice({ ...this.aiChoice(), accountId });
  }

  /** Nobody is signed in in this tab: a choice made now is nobody's. */
  leaveAiAccount(): void {
    this.aiAccountId = null;
  }

  /**
   * Take the choice stored on the signed-in account in place of whatever this
   * browser has. `null`: this person has never chosen, so that somebody
   * else's choice doesn't count for them either.
   */
  applyAccountAiChoice(accountId: string, allowed: boolean | null): void {
    this.aiAccountId = accountId;
    let value: AiChoice['value'] = null;
    if (allowed !== null) value = allowed ? 'allow' : 'none';
    this.saveAiChoice({ value, unsynced: false, accountId });
  }

  /**
   * The account now has `value`. Clears the unsynced flag unless the user
   * changed the choice again while it was being sent.
   */
  markAiChoiceSynced(value: boolean): void {
    if (this.aiAllowed() !== value) return;
    this.saveAiChoice({ ...this.aiChoice(), unsynced: false });
  }

  private saveAiChoice(choice: AiChoice): void {
    this.aiChoice.set(choice);
    writeStorage(AI_PREFERENCE_KEY, choice.value);
    writeStorage(AI_PREFERENCE_UNSYNCED_KEY, choice.unsynced ? '1' : null);
    writeStorage(AI_PREFERENCE_ACCOUNT_KEY, choice.accountId);
  }

  /**
   * Take over what another tab stored: "No AI" has to end what runs here too.
   * Not when it is another account's: two tabs can be signed in to different
   * ones, each in a profile of its own.
   */
  private followAiChoice(): void {
    const stored = readAiChoice();
    const isOfAnotherAccount =
      stored.accountId !== null &&
      this.aiAccountId !== null &&
      stored.accountId !== this.aiAccountId;
    if (!isOfAnotherAccount) this.aiChoice.set(stored);
  }

  /**
   * Update the "dense sidebar" preference. Persists to storage and updates
   * the reactive signal so subscribed components re-render.
   */
  setDenseLayout(value: boolean): void {
    this._denseLayout.set(value);
    try {
      this.setSetting<boolean>('denseLayout', value);
    } catch {
      // Storage can be unavailable (private mode/quota); keep UI reactive.
    }
  }

  /**
   * Update the "clicking a folder opens it" preference. Persists to storage
   * and updates the reactive signal.
   */
  setFolderClickOpens(value: boolean): void {
    this._folderClickOpens.set(value);
    try {
      this.setSetting<boolean>('folderClickOpens', value);
    } catch {
      // Storage can be unavailable (private mode/quota); keep UI reactive.
    }
  }

  /** Read the active profile's settings again, which another tab changed. */
  private readAgain(): void {
    this._showBreadcrumbs.set(this.getSetting('showBreadcrumbs', true));
    this._denseLayout.set(this.getSetting('denseLayout', true));
    this._folderClickOpens.set(this.getSetting('folderClickOpens', false));
    this._markdownShortcuts.set(this.getSetting('markdownShortcuts', false));
    this._writing.set(this.readWritingSettings(this.safeSettingsKey()));
  }

  /**
   * The settings key, or `''` (nothing stored) while the storage context
   * cannot name one, as reads have always tolerated.
   */
  private safeSettingsKey(): string {
    try {
      return this.settingsKey;
    } catch {
      return '';
    }
  }

  /** Read the writing preferences stored under the settings key `key`. */
  private readWritingSettings(key: string): WritingSettings {
    const settings = this.readSettings(key);
    return {
      key,
      appearance: normalizeEditorAppearance(settings['editorAppearance']),
      typewriter: settings['zenTypewriterScrolling'] === true,
      focus: settings['zenFocusMode'] === true,
    };
  }

  private getSettings(): Record<string, unknown> {
    return this.readSettings(this.safeSettingsKey());
  }

  private readSettings(key: string): Record<string, unknown> {
    if (!key) return {};
    try {
      const settings = localStorage.getItem(key);
      if (!settings) return {};

      const parsed = JSON.parse(settings) as unknown;
      if (typeof parsed === 'object' && parsed !== null) {
        return parsed as Record<string, unknown>;
      }
      return {};
    } catch {
      return {};
    }
  }

  private isValidType<T>(value: unknown): value is T {
    return value !== undefined && value !== null;
  }
}
