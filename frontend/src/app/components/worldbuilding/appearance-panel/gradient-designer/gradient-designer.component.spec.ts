import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { forEachSequential } from '@inkweld/async';
import { NgxInputGradientComponent } from 'ngx-input-color/gradient-picker';
import { describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import { GradientDesignerComponent } from './gradient-designer.component';

describe('GradientDesignerComponent', () => {
  let component: GradientDesignerComponent;
  let fixture: ComponentFixture<GradientDesignerComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [GradientDesignerComponent, translocoTestProvider()],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    fixture = TestBed.createComponent(GradientDesignerComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('value', '');
  });

  /**
   * Mount the designer and hand back the wrapped library component. The mount
   * is held back until the wrapper has layout, with a short timer as the
   * fallback that actually fires in tests, so run the clock on first.
   */
  async function mountDesigner(): Promise<NgxInputGradientComponent> {
    vi.useFakeTimers();
    try {
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(200);
      fixture.detectChanges();
    } finally {
      vi.useRealTimers();
    }
    return fixture.debugElement.query(By.directive(NgxInputGradientComponent))
      .componentInstance as NgxInputGradientComponent;
  }

  it('should emit the gradient string on change', () => {
    fixture.detectChanges();
    const emit = vi.fn();
    component.valueChange.subscribe(emit);
    component['onGradientChange'](
      'linear-gradient(135deg, #000 0%, #fff 100%)'
    );
    expect(emit).toHaveBeenCalledWith(
      'linear-gradient(135deg, #000 0%, #fff 100%)'
    );
  });

  it('should not emit empty gradient strings', () => {
    fixture.detectChanges();
    const emit = vi.fn();
    component.valueChange.subscribe(emit);
    component['onGradientChange']('');
    expect(emit).not.toHaveBeenCalled();
  });

  it('should add a disabled class when disabled', () => {
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    expect(fixture.nativeElement.classList).toContain('disabled');
  });

  it('should not emit a change while disabled', () => {
    fixture.componentRef.setInput('disabled', true);
    const emit = vi.fn();
    component.valueChange.subscribe(emit);
    component['onGradientChange'](
      'linear-gradient(135deg, #000 0%, #fff 100%)'
    );
    expect(emit).not.toHaveBeenCalled();
  });

  it('should write the value into the ngx designer', async () => {
    fixture.componentRef.setInput(
      'value',
      'linear-gradient(135deg, #000000 0%, #ffffff 100%)'
    );
    const designer = await mountDesigner();
    expect(designer.type).toBe('linear');
    expect(designer.rotation).toBe(135);
    expect(designer.rangeValues).toHaveLength(2);
  });

  it('should emit when the ngx designer reports a new gradient', async () => {
    fixture.componentRef.setInput(
      'value',
      'linear-gradient(135deg, #000000 0%, #ffffff 100%)'
    );
    const designer = await mountDesigner();
    const emit = vi.fn();
    component.valueChange.subscribe(emit);
    designer.rotation = 45;
    designer.generateGradient();
    expect(emit).toHaveBeenCalledWith(
      expect.stringContaining('linear-gradient(45deg')
    );
  });

  it('should not rewrite a gradient the designer itself reported', async () => {
    fixture.componentRef.setInput(
      'value',
      'linear-gradient(135deg, #000000 0%, #ffffff 100%)'
    );
    const designer = await mountDesigner();
    const emit = vi.fn();
    component.valueChange.subscribe(emit);
    const stops = designer.rangeValues;
    // Round-trip: the designer reports, the parent stores it and feeds it back.
    designer.generateGradient();
    fixture.componentRef.setInput('value', emit.mock.calls[0][0]);
    fixture.detectChanges();
    // New stops here would pull the old one out of a drag in progress.
    expect(designer.rangeValues).toBe(stops);
  });

  it.each([
    [
      'a colour that is not in the middle',
      'linear-gradient(90deg, #ff0000 0%, #00ff00 20%, #0000ff 100%)',
      90,
      '#ff0000 0, #00ff00 20, #0000ff 100',
    ],
    [
      'the stripes of a flag',
      'linear-gradient(to right, #002395 0% 33%, #ffffff 33% 66%, #ed2939 66% 100%)',
      90,
      '#002395 0, #002395 33, #ffffff 33, #ffffff 66, #ed2939 66, #ed2939 100',
    ],
    [
      'a turn',
      'linear-gradient(-0.125turn, red, blue)',
      315,
      'red 0, blue 100',
    ],
    [
      'a newer notation',
      'linear-gradient(22.4deg, rgb(255 0 0 / 50%), blue)',
      22.4,
      'rgba(255, 0, 0, 0.5) 0, blue 100',
    ],
  ])('shows %s as it is drawn', async (_, value, rotation, stops) => {
    fixture.componentRef.setInput('value', value);
    const designer = await mountDesigner();
    expect(designer.rotation).toBe(rotation);
    expect(
      designer.rangeValues.map(stop => `${stop.color} ${stop.value}`).join(', ')
    ).toBe(stops);
  });

  it('should not report a gradient with something that is not one', async () => {
    fixture.componentRef.setInput(
      'value',
      'linear-gradient(135deg, #000000 0%, #ffffff 100%)'
    );
    const designer = await mountDesigner();
    const emit = vi.fn();
    component.valueChange.subscribe(emit);
    // An angle that is still being typed
    designer.rotation = Number.NaN;
    designer.generateGradient();
    expect(emit).not.toHaveBeenCalled();
  });

  describe('typing a colour', () => {
    let designer: NgxInputGradientComponent;
    let field: HTMLInputElement;
    let emitted: string[];

    beforeEach(async () => {
      fixture.componentRef.setInput(
        'value',
        'linear-gradient(90deg, #111111 0%, #222222 100%)'
      );
      designer = await mountDesigner();
      const nativeEl = fixture.nativeElement as HTMLElement;
      field = nativeEl.querySelector<HTMLInputElement>('input[name=color]')!;
      emitted = [];
      component.valueChange.subscribe(gradient => {
        emitted.push(gradient);
        // As every parent does
        fixture.componentRef.setInput('value', gradient);
      });
    });

    const send = async (target: Element, type: string): Promise<void> => {
      target.dispatchEvent(new Event(type, { bubbles: true }));
      fixture.detectChanges();
      await fixture.whenStable();
    };

    /** The field after each key. */
    const type = async (text: string): Promise<string[]> => {
      const seen: string[] = [];
      field.value = '';
      await forEachSequential([...text], async key => {
        field.value += key;
        await send(field, 'input');
        seen.push(field.value);
      });
      return seen;
    };

    it('leaves the field to whoever types, and reports the whole code', async () => {
      expect(await type('#ff0000')).toEqual([
        '#',
        '#f',
        '#ff',
        '#ff0',
        '#ff00',
        '#ff000',
        '#ff0000',
      ]);
      expect(emitted).toEqual([
        'linear-gradient(90deg, #ff0000 0%, #222222 100%)',
      ]);
    });

    it.each([
      ['#ff0', '#ff0'],
      ['tan', 'tan'],
      ['rgb(255 0 0 / 50%)', 'rgba(255, 0, 0, 0.5)'],
    ])('reports %s once the field is left', async (text, color) => {
      await type(text);
      expect(emitted).toEqual([]);
      await send(field, 'change');
      expect(emitted).toEqual([
        `linear-gradient(90deg, ${color} 0%, #222222 100%)`,
      ]);
    });

    it('goes back to the last colour from what is none', async () => {
      await type('#ff0000');
      await type('#ff00000');
      await send(field, 'change');
      expect(field.value).toBe('#ff0000');
      expect(emitted.at(-1)).toBe(
        'linear-gradient(90deg, #ff0000 0%, #222222 100%)'
      );
    });

    it('gives the colour to its own stop when another one is pressed', async () => {
      await type('#ff0');
      await send(field, 'pointerdown');
      expect(emitted).toEqual([]);
      await send(
        (fixture.nativeElement as HTMLElement).querySelector('range-slider')!,
        'pointerdown'
      );
      expect(emitted).toEqual([
        'linear-gradient(90deg, #ff0 0%, #222222 100%)',
      ]);
      expect(designer.rangeValues[1].color).toBe('#222222');
    });
  });

  it('should not report a value it cannot show as a gradient', async () => {
    // The mirror of the colour picker case: handed a bare hex, the library
    // builds a *random* gradient and reports it straight back, which the panel
    // persisted over the user's colour.
    fixture.componentRef.setInput('value', '#b32d2d');
    const emit = vi.fn();
    component.valueChange.subscribe(emit);
    await mountDesigner();
    expect(emit).not.toHaveBeenCalled();
  });

  it('should not report a random gradient for an empty value', async () => {
    fixture.componentRef.setInput('value', '');
    const emit = vi.fn();
    component.valueChange.subscribe(emit);
    await mountDesigner();
    expect(emit).not.toHaveBeenCalled();
  });
});
