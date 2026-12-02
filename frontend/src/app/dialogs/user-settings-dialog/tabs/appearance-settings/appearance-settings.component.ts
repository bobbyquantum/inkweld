import { DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatRadioModule } from '@angular/material/radio';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSliderModule } from '@angular/material/slider';
import { BackgroundPickerComponent } from '@components/background-picker/background-picker.component';
import { TranslocoModule } from '@jsverse/transloco';
import {
  EDITOR_COLUMN_WIDTHS,
  EDITOR_FONT_SIZE_MAX,
  EDITOR_FONT_SIZE_MIN,
  EDITOR_FONT_STACKS,
  EDITOR_FONTS,
  EDITOR_LINE_HEIGHT_MAX,
  EDITOR_LINE_HEIGHT_MIN,
  EDITOR_PARAGRAPH_SPACINGS,
  type EditorAppearance,
  editorAppearanceStyles,
  isDefaultEditorAppearance,
} from '@models/editor-appearance';
import { SettingsService } from '@services/core/settings.service';
import { type ThemeOption, ThemeService } from '@themes/theme.service';

/** Geometry for one density option's miniature preview. */
interface DensityPreview {
  /** Height of the mock tab bar / sidebar header. */
  barHeight: number;
  /** Y position of each mock sidebar row. */
  rows: number[];
  /** Y position of each mock line of content. */
  lines: number[];
}

interface DensityOption {
  value: 'comfortable' | 'compact';
  /** What `SettingsService.denseLayout` holds for this option. */
  dense: boolean;
  preview: DensityPreview;
}

/** The preview viewBox. Both options are drawn at the same size. */
const PREVIEW_WIDTH = 160;
const PREVIEW_HEIGHT = 104;
const ROW_HEIGHT = 5;
const LINE_HEIGHT = 4;

/**
 * Fills the preview with as many rows as its spacing allows, which is the
 * whole point of the picture: the compact option fits more of them in the
 * same box.
 */
function stack(barHeight: number, gap: number, height: number): number[] {
  const rows: number[] = [];
  for (let y = barHeight + gap; y + height <= PREVIEW_HEIGHT - gap; y += gap) {
    rows.push(y);
  }
  return rows;
}

function preview(barHeight: number, gap: number): DensityPreview {
  return {
    barHeight,
    rows: stack(barHeight, gap, ROW_HEIGHT),
    lines: stack(barHeight, gap + 3, LINE_HEIGHT),
  };
}

interface ThemeChoice {
  value: ThemeOption;
  icon: string;
  /** Translation key of the label. */
  label: string;
}

/**
 * Appearance preferences in one place: the colour theme (also in the user
 * menu), how writing looks in the editor, how tightly the app's chrome is
 * packed, and the background behind the signed-in surfaces.
 */
@Component({
  selector: 'app-appearance-settings',
  imports: [
    BackgroundPickerComponent,
    DecimalPipe,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatRadioModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatSliderModule,
    TranslocoModule,
  ],
  templateUrl: './appearance-settings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './appearance-settings.component.scss',
})
export class AppearanceSettingsComponent {
  private readonly settingsService = inject(SettingsService);
  private readonly themeService = inject(ThemeService);

  protected readonly themeChoices: readonly ThemeChoice[] = [
    { value: 'light-theme', icon: 'light_mode', label: 'settings.light' },
    { value: 'dark-theme', icon: 'dark_mode', label: 'settings.dark' },
    {
      value: 'system',
      icon: 'brightness_auto',
      label: 'settings.followSystem',
    },
  ];

  /** The chosen theme, kept in step with the user menu's theme buttons. */
  protected readonly theme = toSignal(this.themeService.getCurrentTheme(), {
    initialValue: 'system',
  });

  protected readonly fonts = EDITOR_FONTS.map(value => ({
    value,
    family: EDITOR_FONT_STACKS[value],
  }));
  protected readonly columnWidths = EDITOR_COLUMN_WIDTHS;
  protected readonly paragraphSpacings = EDITOR_PARAGRAPH_SPACINGS;
  protected readonly fontSizeMin = EDITOR_FONT_SIZE_MIN;
  protected readonly fontSizeMax = EDITOR_FONT_SIZE_MAX;
  protected readonly lineHeightMin = EDITOR_LINE_HEIGHT_MIN;
  protected readonly lineHeightMax = EDITOR_LINE_HEIGHT_MAX;

  protected readonly appearance = this.settingsService.editorAppearance;

  /** The editor's custom properties, applied to the preview paragraph. */
  protected readonly previewStyles = computed(() =>
    editorAppearanceStyles(this.appearance())
  );

  protected readonly isDefaultAppearance = computed(() =>
    isDefaultEditorAppearance(this.appearance())
  );

  setTheme(theme: ThemeOption): void {
    if (this.themeChoices.some(choice => choice.value === theme)) {
      this.themeService.update(theme);
    }
  }

  setEditorAppearance(changes: Partial<EditorAppearance>): void {
    this.settingsService.setEditorAppearance(changes);
  }

  resetEditorAppearance(): void {
    this.settingsService.resetEditorAppearance();
  }

  protected readonly previewWidth = PREVIEW_WIDTH;
  protected readonly previewHeight = PREVIEW_HEIGHT;
  protected readonly rowHeight = ROW_HEIGHT;
  protected readonly lineHeight = LINE_HEIGHT;

  protected readonly densityOptions: readonly DensityOption[] = [
    { value: 'comfortable', dense: false, preview: preview(14, 12) },
    { value: 'compact', dense: true, preview: preview(10, 9) },
  ];

  /** The selected option's `value`, so the radio group can bind to a string. */
  get density(): DensityOption['value'] {
    return this.settingsService.denseLayout() ? 'compact' : 'comfortable';
  }

  setDensity(value: DensityOption['value']): void {
    this.settingsService.setDenseLayout(value === 'compact');
  }
}
