import { Component, EventEmitter, Input, Output } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { ColorPickerComponent } from '../worldbuilding/appearance-panel/color-picker/color-picker.component';
import { GradientDesignerComponent } from '../worldbuilding/appearance-panel/gradient-designer/gradient-designer.component';
import { ColorSwatchesComponent } from './color-swatches.component';

// The wrapped ngx pickers measure layout during mount and misbehave in
// jsdom; the chooser's own logic is what this spec covers, so stub them.
@Component({ selector: 'app-color-picker', template: '' })
class ColorPickerStubComponent {
  @Input() value = '';
  @Input() disabled = false;
  @Output() readonly valueChange = new EventEmitter<string>();
}

@Component({ selector: 'app-gradient-designer', template: '' })
class GradientDesignerStubComponent {
  @Input() value = '';
  @Input() disabled = false;
  @Output() readonly valueChange = new EventEmitter<string>();
}

describe('ColorSwatchesComponent', () => {
  let component: ColorSwatchesComponent;
  let fixture: ComponentFixture<ColorSwatchesComponent>;

  beforeEach(async () => {
    TestBed.overrideComponent(ColorSwatchesComponent, {
      remove: { imports: [ColorPickerComponent, GradientDesignerComponent] },
      add: {
        imports: [ColorPickerStubComponent, GradientDesignerStubComponent],
      },
    });
    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), ColorSwatchesComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(ColorSwatchesComponent);
    component = fixture.componentInstance;
    // Set initial color before detectChanges
    component.selectedColor = '#333333';
    fixture.detectChanges();
  });

  it('should emit colorChange when a swatch is selected', () => {
    const spy = vi.spyOn(component.colorChange, 'emit');
    component.selectColor('#E53935');
    expect(spy).toHaveBeenCalledWith('#E53935');
    expect(component.selectedColor).toBe('#E53935');
  });

  it('expands the full picker on the custom-color toggle', () => {
    const nativeEl = fixture.nativeElement as HTMLElement;
    expect(
      nativeEl.querySelector('[data-testid="custom-color-picker"]')
    ).toBeNull();

    nativeEl
      .querySelector<HTMLButtonElement>('[data-testid="custom-color-toggle"]')!
      .click();
    fixture.detectChanges();

    expect(
      nativeEl.querySelector('[data-testid="custom-color-picker"]')
    ).not.toBeNull();
  });

  it('scrolls the full picker into sight, as often as it grows', () => {
    const watched = new Map<Element, () => void>();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly resized: () => void) {}
        observe(element: Element) {
          watched.set(element, this.resized);
        }
        disconnect() {
          watched.clear();
        }
      }
    );
    const nativeEl = fixture.nativeElement as HTMLElement;
    const toggle = nativeEl.querySelector<HTMLButtonElement>(
      '[data-testid="custom-color-toggle"]'
    )!;

    toggle.click();
    fixture.detectChanges();
    const picker = nativeEl.querySelector<HTMLElement>(
      '[data-testid="custom-color-picker"]'
    )!;
    picker.scrollIntoView = vi.fn<Element['scrollIntoView']>();
    expect([...watched.keys()]).toEqual([picker]);
    watched.get(picker)!();
    expect(picker.scrollIntoView).toHaveBeenCalledExactlyOnceWith({
      block: 'nearest',
    });

    toggle.click();
    fixture.detectChanges();
    expect(watched.size).toBe(0);
  });

  it('shows no gradient mode toggle by default', () => {
    const nativeEl = fixture.nativeElement as HTMLElement;
    expect(
      nativeEl.querySelector('[data-testid="color-mode-gradient"]')
    ).toBeNull();
  });

  it('offers gradient mode when allowGradient is set', () => {
    // Fresh fixture: the input must be set before the first change-detection
    // pass, since @if branch creation between passes trips dev-mode NG0100.
    const gradientFixture = TestBed.createComponent(ColorSwatchesComponent);
    gradientFixture.componentInstance.allowGradient = true;
    gradientFixture.detectChanges();

    const nativeEl = gradientFixture.nativeElement as HTMLElement;
    expect(
      nativeEl.querySelector('[data-testid="color-mode-gradient"]')
    ).not.toBeNull();

    gradientFixture.componentInstance['setMode']('gradient');
    expect(gradientFixture.componentInstance['mode']()).toBe('gradient');
  });

  it.each([
    ['#1E88E5', '#000000'],
    ['#1b2a4a', '#ffffff'],
  ])('uses the first gradient it shows, from %s to %s', (color, end) => {
    fixture.componentRef.setInput('allowGradient', true);
    fixture.componentRef.setInput('selectedColor', color);
    fixture.detectChanges();
    const chosen = vi.fn();
    component.colorChange.subscribe(chosen);
    const nativeEl = fixture.nativeElement as HTMLElement;
    nativeEl
      .querySelector<HTMLElement>('[data-testid="color-mode-gradient"]')!
      .click();
    fixture.detectChanges();
    const gradient = `linear-gradient(90deg, ${color} 0%, ${end} 100%)`;
    expect(chosen).toHaveBeenCalledExactlyOnceWith(gradient);
    const designer = fixture.debugElement.query(
      By.directive(GradientDesignerStubComponent)
    ).componentInstance as GradientDesignerStubComponent;
    expect(designer.value).toBe(gradient);
  });

  it('starts in gradient mode when the value is a gradient', () => {
    component.allowGradient = true;
    component.selectedColor =
      'linear-gradient(90deg, #ff0000 0%, #0000ff 100%)';
    component.ngOnChanges();
    expect(component['mode']()).toBe('gradient');
  });

  it.each([
    ['Escape', true],
    ['a', false],
    ['ArrowDown', false],
  ])('lets %s out of a picker: %s', (key, leaves) => {
    fixture.componentRef.setInput('allowGradient', true);
    fixture.componentRef.setInput(
      'selectedColor',
      'linear-gradient(90deg, #000 0%, #fff 100%)'
    );
    fixture.detectChanges();
    const nativeEl = fixture.nativeElement as HTMLElement;
    const pressed = vi.fn();
    nativeEl.addEventListener('keydown', pressed);
    nativeEl
      .querySelector('app-gradient-designer')!
      .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    expect(pressed).toHaveBeenCalledTimes(leaves ? 1 : 0);
  });

  it('switching back to solid re-emits the last solid color', () => {
    component.allowGradient = true;
    component.selectedColor = '#E53935';
    component.ngOnChanges();
    component.selectedColor =
      'linear-gradient(90deg, #ff0000 0%, #0000ff 100%)';
    component.ngOnChanges();

    const spy = vi.spyOn(component.colorChange, 'emit');
    component['setMode']('solid');
    expect(spy).toHaveBeenCalledWith('#E53935');
  });
});
