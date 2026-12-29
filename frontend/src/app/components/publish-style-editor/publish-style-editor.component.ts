import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  EventEmitter,
  inject,
  Input,
  Output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  createDefaultPublishStyles,
  DEFAULT_COLUMN_GAP,
  type DocNodeKey,
  type DocNodeStyles,
  type FontStyle,
  type FontWeight,
  type PageColumns,
  type PageSize,
  type PageStyle,
  PUBLISH_FONT_TOKENS,
  type PublishFontToken,
  type PublishStyles,
  type TextAlign,
  type TextStyle,
  type WorldbuildingLayout,
} from '@models/publish-style';
import {
  getPublishStylePreset,
  PUBLISH_STYLE_PRESETS,
  type PublishStylePreset,
  reflowablePresets,
} from '@models/publish-style-presets';

interface NodeSection {
  key: DocNodeKey;
  label: string;
}

/**
 * Publish style editor.
 *
 * Edits a {@link PublishStyles} value via preset picker plus collapsible
 * sections for page layout, base text, headings, blockquote, chapter title,
 * scene break, and worldbuilding. Emits a new immutable styles object on
 * every change so parent components can persist via Yjs.
 */
@Component({
  selector: 'app-publish-style-editor',
  templateUrl: './publish-style-editor.component.html',
  styleUrls: ['./publish-style-editor.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule,
    MatButtonModule,
    MatCheckboxModule,
    MatExpansionModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    TranslocoModule,
  ],
})
export class PublishStyleEditorComponent {
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);

  @Input({ required: true }) styles!: PublishStyles;
  /**
   * The output reflows on the reader's device (EPUB), so page size, margins
   * and page numbers mean nothing: the page-setup panel is hidden and the
   * preset list offers e-book presets instead of print ones.
   */
  @Input() reflowable = false;
  /** Show the current style while preventing changes. */
  @Input() readOnly = false;
  @Output() readonly stylesChange = new EventEmitter<PublishStyles>();

  /** Presets for the current output kind, plus the one already applied. */
  protected get visiblePresets(): PublishStylePreset[] {
    const list = this.reflowable ? reflowablePresets() : PUBLISH_STYLE_PRESETS;
    const current = this.styles?.preset
      ? getPublishStylePreset(this.styles.preset)
      : undefined;
    return current && !list.includes(current) ? [...list, current] : list;
  }

  /** True when the applied preset is a print one shown for an e-book. */
  protected get printPresetInEbook(): boolean {
    if (!this.reflowable || !this.styles?.preset) return false;
    return getPublishStylePreset(this.styles.preset)?.medium === 'print';
  }
  protected readonly fontTokens = Object.entries(PUBLISH_FONT_TOKENS).map(
    ([id, mapping]) => ({
      id: id as PublishFontToken,
      label: mapping.label,
      css: mapping.css,
    })
  );
  protected readonly weights: FontWeight[] = [
    'light',
    'normal',
    'medium',
    'semibold',
    'bold',
  ];
  protected readonly fontStyles: FontStyle[] = ['normal', 'italic'];
  protected readonly aligns: TextAlign[] = [
    'left',
    'right',
    'center',
    'justify',
  ];
  protected readonly pageSizes: { id: PageSize; label: string }[] = [
    { id: 'us-letter', label: 'US Letter (8.5 x 11 in)' },
    { id: 'us-trade', label: 'US Trade (6 x 9 in)' },
    { id: 'a4', label: 'A4' },
    { id: 'a5', label: 'A5' },
    { id: 'b5', label: 'B5' },
    { id: 'pocket', label: 'Pocket (4.25 x 6.87 in)' },
  ];
  protected readonly pageNumberFormats = [
    { id: 'none', label: 'None' },
    { id: 'numeric', label: 'Numeric (1, 2, 3)' },
    { id: 'roman', label: 'Roman (i, ii, iii)' },
  ] as const;
  protected readonly worldbuildingLayouts: {
    id: WorldbuildingLayout;
    label: string;
  }[] = [
    { id: 'card', label: 'Card' },
    { id: 'compact', label: 'Compact' },
    { id: 'detail', label: 'Detail' },
    { id: 'appendix', label: 'Appendix' },
  ];

  protected readonly nodeSections: NodeSection[] = [
    { key: 'heading1', label: 'Heading 1' },
    { key: 'heading2', label: 'Heading 2' },
    { key: 'heading3', label: 'Heading 3' },
    { key: 'blockquote', label: 'Blockquote' },
  ];

  protected readonly currentPresetLabel = (): string => {
    const id = this.styles?.preset;
    if (!id) return 'Custom';
    const p = getPublishStylePreset(id);
    return p?.label ?? 'Custom';
  };

  /**
   * Apply a preset by id, replacing the entire styles object.
   */
  selectPreset(id: string): void {
    const preset = getPublishStylePreset(id);
    if (!preset) return;
    const next = preset.build();
    next.preset = id;
    this.emit(next);
    this.snackBar.open(
      this.transloco.translate('publish.styleEditor.preset') +
        ': ' +
        preset.label,
      this.transloco.translate('snackbar.ok'),
      { duration: 2000 }
    );
  }

  /** Reset to the default styles. */
  resetToDefaults(): void {
    this.emit(
      this.reflowable
        ? getPublishStylePreset('ebook')!.build()
        : createDefaultPublishStyles()
    );
  }

  // ---- Page ----

  /** Column count for the page; plans saved before columns existed have none. */
  protected get pageColumns(): PageColumns {
    return this.styles.page.columns === 2 ? 2 : 1;
  }

  protected get pageColumnGap(): number {
    return this.styles.page.columnGap ?? DEFAULT_COLUMN_GAP;
  }

  updatePage<K extends keyof PageStyle>(key: K, value: PageStyle[K]): void {
    this.emit({
      ...this.styles,
      preset: undefined,
      page: { ...this.styles.page, [key]: value },
    });
  }

  // ---- Base text ----

  /**
   * The body text as it is published. Plans made by an older version hold a
   * first-line indent of the paragraphs too, which counts more than this one.
   */
  get bodyText(): TextStyle {
    const { baseText, nodes } = this.styles;
    const ownIndent = nodes.paragraph?.text?.firstLineIndent;
    return ownIndent === undefined
      ? baseText
      : { ...baseText, firstLineIndent: ownIndent };
  }

  updateBaseText<K extends keyof TextStyle>(key: K, value: TextStyle[K]): void {
    const { baseText, nodes } = this.styles;
    const text = { ...nodes.paragraph?.text, [key]: undefined };
    this.emit({
      ...this.styles,
      preset: undefined,
      baseText: { ...baseText, [key]: value },
      nodes: { ...nodes, paragraph: { ...nodes.paragraph, text } },
    });
  }

  // ---- Per-node text ----

  getNodeText(key: DocNodeKey): TextStyle {
    return this.styles.nodes[key]?.text ?? {};
  }

  updateNodeText<K extends keyof TextStyle>(
    nodeKey: DocNodeKey,
    key: K,
    value: TextStyle[K]
  ): void {
    const nodes: DocNodeStyles = { ...this.styles.nodes };
    const existing = nodes[nodeKey] ?? {};
    nodes[nodeKey] = {
      ...existing,
      text: { ...existing.text, [key]: value },
    };
    this.emit({ ...this.styles, preset: undefined, nodes });
  }

  // ---- Chapter title ----

  updateChapterText<K extends keyof TextStyle>(
    key: K,
    value: TextStyle[K]
  ): void {
    this.emit({
      ...this.styles,
      preset: undefined,
      structure: {
        ...this.styles.structure,
        chapterTitle: {
          ...this.styles.structure.chapterTitle,
          text: { ...this.styles.structure.chapterTitle.text, [key]: value },
        },
      },
    });
  }

  updateChapterPageBreak(value: boolean): void {
    this.emit({
      ...this.styles,
      preset: undefined,
      structure: {
        ...this.styles.structure,
        chapterTitle: {
          ...this.styles.structure.chapterTitle,
          pageBreakBefore: value,
        },
      },
    });
  }

  // ---- Scene break ----

  updateSceneBreakText<K extends keyof TextStyle>(
    key: K,
    value: TextStyle[K]
  ): void {
    this.emit({
      ...this.styles,
      preset: undefined,
      structure: {
        ...this.styles.structure,
        sceneBreak: {
          ...this.styles.structure.sceneBreak,
          text: { ...this.styles.structure.sceneBreak.text, [key]: value },
        },
      },
    });
  }

  // ---- Worldbuilding ----

  updateWorldbuildingLayout(value: WorldbuildingLayout): void {
    this.emit({
      ...this.styles,
      preset: undefined,
      worldbuilding: { ...this.styles.worldbuilding, defaultLayout: value },
    });
  }

  updateWorldbuildingEntryTitle<K extends keyof TextStyle>(
    key: K,
    value: TextStyle[K]
  ): void {
    this.emit({
      ...this.styles,
      preset: undefined,
      worldbuilding: {
        ...this.styles.worldbuilding,
        entryTitle: { ...this.styles.worldbuilding.entryTitle, [key]: value },
      },
    });
  }

  // ---- Helpers ----

  /** Bound callbacks for ngTemplateOutlet (preserves `this`). */
  protected readonly updateBaseTextBound = <K extends keyof TextStyle>(
    key: K,
    value: TextStyle[K]
  ): void => this.updateBaseText(key, value);

  protected readonly updateChapterTextBound = <K extends keyof TextStyle>(
    key: K,
    value: TextStyle[K]
  ): void => this.updateChapterText(key, value);

  protected readonly updateSceneBreakTextBound = <K extends keyof TextStyle>(
    key: K,
    value: TextStyle[K]
  ): void => this.updateSceneBreakText(key, value);

  protected readonly updateWorldbuildingEntryTitleBound = <
    K extends keyof TextStyle,
  >(
    key: K,
    value: TextStyle[K]
  ): void => this.updateWorldbuildingEntryTitle(key, value);

  /** Build a per-node text updater bound for a specific node key. */
  makeNodeUpdater(nodeKey: DocNodeKey) {
    return <K extends keyof TextStyle>(key: K, value: TextStyle[K]): void =>
      this.updateNodeText(nodeKey, key, value);
  }

  /**
   * Coerce an `<input type="number">` value to a finite number, or
   * `undefined` for blank. An entry that isn't a number or is below the
   * input's `min` is refused: the field goes back to `previous`.
   */
  parseNumber(event: Event, previous?: number): number | undefined {
    const input = event.target as HTMLInputElement;
    if (!input.value && !input.validity?.badInput) return undefined;
    const n = input.value ? Number(input.value) : Number.NaN;
    const min = input.min ? Number(input.min) : -Infinity;
    if (Number.isFinite(n) && n >= min) return n;
    input.value = previous?.toString() ?? '';
    return previous;
  }

  /** As {@link parseNumber}, for page sizes, which can't be left blank. */
  parsePositiveNumber(event: Event, previous: number): number {
    const n = this.parseNumber(event, previous);
    if (n !== undefined && n >= 0) return n;
    (event.target as HTMLInputElement).value = previous.toString();
    return previous;
  }

  /**
   * Coerce a colour field to a string, or `undefined` for blank. Text that
   * isn't a CSS colour is refused: the field goes back to `previous`.
   */
  parseColor(event: Event, previous?: string): string | undefined {
    const input = event.target as HTMLInputElement;
    const raw = input.value.trim();
    if (!raw) return undefined;
    if (globalThis.CSS?.supports?.('color', raw) ?? true) return raw;
    input.value = previous ?? '';
    return previous;
  }

  private emit(next: PublishStyles): void {
    this.stylesChange.emit(next);
  }
}
