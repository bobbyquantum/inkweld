import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoModule } from '@jsverse/transloco';
import { TIMELINE_COLOR_PALETTE } from '@models/timeline.model';

import { ColorPickerComponent } from '../worldbuilding/appearance-panel/color-picker/color-picker.component';

/**
 * Colour for a timeline track, event or era: swatches of the timeline
 * palette, which adapts to light and dark, or any other colour.
 */
@Component({
  selector: 'app-timeline-color-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ColorPickerComponent, MatIconModule, TranslocoModule],
  templateUrl: './timeline-color-picker.component.html',
  styleUrl: './timeline-color-picker.component.scss',
})
export class TimelineColorPickerComponent {
  /** A CSS colour, or empty for {@link inherited}. */
  readonly value = input('');
  readonly disabled = input(false);
  /**
   * The colour used when none is chosen (an event takes its track's). When
   * set, a swatch for it comes first and selects the empty value.
   */
  readonly inherited = input('');

  readonly valueChange = output<string>();

  protected readonly palette = TIMELINE_COLOR_PALETTE.map((color, index) => ({
    color,
    number: index + 1,
    key: colorKey(color),
  }));

  protected readonly selectedKey = computed(() => colorKey(this.value()));

  protected readonly isCustom = computed(
    () =>
      this.value() !== '' &&
      !this.palette.some(swatch => swatch.key === this.selectedKey())
  );

  /** The full picker opens for a custom colour, or on request. */
  protected readonly customOpen = linkedSignal(() => this.isCustom());

  protected choose(color: string): void {
    this.customOpen.set(false);
    this.valueChange.emit(color);
  }
}

/** Identify a palette colour whether or not it was stored with a fallback. */
function colorKey(color: string): string {
  return /--timeline-color-\d+/.exec(color)?.[0] ?? color;
}
