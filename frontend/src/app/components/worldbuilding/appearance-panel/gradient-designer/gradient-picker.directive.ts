import {
  ChangeDetectorRef,
  Directive,
  effect,
  ElementRef,
  inject,
  input,
  output,
  untracked,
} from '@angular/core';
import {
  isCssColor,
  parseCssGradient,
  type ParsedGradient,
  plainColor,
  readCssGradient,
} from '@inkweld/canvas';
import { NgxInputGradientComponent } from 'ngx-input-color/gradient-picker';

/** What stands there without a gradient, as the library needs two colours. */
const UNSET: ParsedGradient = {
  type: 'linear',
  angle: 90,
  stops: [
    { color: '#000000', offset: 0 },
    { color: '#ffffff', offset: 1 },
  ],
};

const oneDecimal = (value: number): number => Math.round(value * 10) / 10;

/** The library's field for the colour of a stop. */
function isColorField(target: EventTarget | null): target is HTMLInputElement {
  return target instanceof HTMLInputElement && target.name === 'color';
}

/**
 * Shows a CSS gradient in `ngx-input-gradient` and reports what a person makes
 * of it.
 *
 * The library has a value accessor for that, but it forgets where each colour
 * stands, reads few notations and no direction such as `to right`, and makes up
 * two random colours for what it can't read. So the gradient is read here, and
 * the library gets its parts.
 *
 * ```html
 * <ngx-input-gradient
 *   [appGradient]="value()"
 *   (appGradientChange)="onGradientChange($event)"></ngx-input-gradient>
 * ```
 */
@Directive({
  selector: '[appGradient]',
})
export class GradientPickerDirective {
  private readonly library = inject(NgxInputGradientComponent, { self: true });

  /** The library's own view, which has to be told when its fields change. */
  private readonly view = inject(ChangeDetectorRef);

  /** A CSS gradient. */
  readonly appGradient = input.required<string>();

  /** Emits the gradient whenever a person changes it. */
  readonly appGradientChange = output<string>();

  /**
   * The gradient the library shows. When it comes back from the parent it isn't
   * written again, which would replace the stop that is just being dragged.
   */
  private shown: string | null = null;

  /** Set while the library is written to, as it reports that as well. */
  private writing = false;

  /** The colour field, while it holds a text the library has not heard of. */
  private typing: HTMLInputElement | null = null;

  /** The event that tells the library what was typed. */
  private typed: Event | null = null;

  constructor() {
    this.library.registerOnChange((gradient: string) => {
      if (!this.writing) this.report(gradient);
    });
    effect(() => {
      const gradient = this.appGradient();
      if (gradient !== this.shown) untracked(() => this.show(gradient));
    });

    // Ahead of the library, which listens at the field itself.
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const early = { capture: true };
    element.addEventListener('input', event => this.onTyping(event), early);
    element.addEventListener('change', event => this.onTyped(event), early);
    element.addEventListener(
      'pointerdown',
      event => this.onTyped(event),
      early
    );
  }

  private show(gradient: string): void {
    const { type, angle, stops } = parseCssGradient(gradient) ?? UNSET;
    this.shown = gradient;
    this.writing = true;
    this.library.type = type;
    this.library.rotation = oneDecimal(((angle % 360) + 360) % 360);
    this.library.rangeValues = stops.map(({ color, offset }, index) => ({
      id: `stop-${index}`,
      color,
      value: oneDecimal(offset * 100),
    }));
    this.library.selectedIndex = Math.min(
      this.library.selectedIndex,
      stops.length - 1
    );
    this.library.generateGradient();
    this.writing = false;
    this.view.markForCheck();
  }

  private report(gradient: string): void {
    this.shown = gradient;
    // An angle that is still being typed, for one, makes no gradient yet.
    const read = readCssGradient(gradient);
    if (read.gradient && read.unread.length === 0) {
      this.appGradientChange.emit(gradient);
    }
  }

  /**
   * The library writes a colour into its field as soon as it can read one,
   * #ffff00 for #ff0, while the rest of the code is still to come. So it hears
   * of a whole code at once, and of anything else when the field is left.
   */
  private onTyping(event: Event): void {
    const field = event.target;
    if (!isColorField(field) || event === this.typed) return;
    const whole = /^#([\da-f]{6}|[\da-f]{8})$/i.test(field.value);
    this.typing = whole ? null : field;
    if (!whole) event.stopPropagation();
  }

  /** Take over what was typed, or go back to the last colour if it is none. */
  private onTyped(event: Event): void {
    const field = this.typing;
    const stop = this.library.rangeValues[this.library.selectedIndex];
    // A press in the field only moves the cursor. One on another stop counts:
    // the library selects that one next and leaves the cursor in the field.
    const stays = event.type === 'pointerdown' && event.target === field;
    if (!field || stays) return;
    this.typing = null;
    if (!isCssColor(field.value)) {
      field.value = stop.color;
      return;
    }
    field.value = plainColor(field.value);
    this.typed = new Event('input', { bubbles: true });
    field.dispatchEvent(this.typed);
  }
}
