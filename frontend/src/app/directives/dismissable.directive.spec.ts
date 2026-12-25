import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DismissableDirective } from './dismissable.directive';

@Component({
  imports: [DismissableDirective],
  template: `<div
      appDismissable
      [keepOpen]="keepOpen()"
      (dismissed)="dismissed()">
      <input />
    </div>
    <p>outside</p>`,
})
class HostComponent {
  readonly keepOpen = signal(false);
  readonly dismissed = vi.fn();
}

describe('DismissableDirective', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;
  const at = (selector: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      selector
    )!;
  const send = (selector: string, event: Event) =>
    at(selector).dispatchEvent(event);
  const press = () => new MouseEvent('mousedown', { bubbles: true });
  const escape = () =>
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });

  beforeEach(async () => {
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    document.body.appendChild(fixture.nativeElement as HTMLElement);
    await fixture.whenStable();
  });

  it('is dismissed by a press outside, not inside', () => {
    send('input', press());
    expect(host.dismissed).not.toHaveBeenCalled();
    send('p', press());
    expect(host.dismissed).toHaveBeenCalledOnce();
  });

  it('is dismissed when the text scrolls, unless it is being typed in', () => {
    at('input').focus();
    send('p', new Event('scroll'));
    expect(host.dismissed).not.toHaveBeenCalled();
    at('input').blur();
    send('p', new Event('scroll'));
    expect(host.dismissed).toHaveBeenCalledOnce();
  });

  it('keeps Escape to itself', () => {
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    send('input', escape());
    document.removeEventListener('keydown', outer);
    expect(host.dismissed).toHaveBeenCalledOnce();
    expect(outer).not.toHaveBeenCalled();
  });

  it('holds on to unsaved text until Escape', async () => {
    host.keepOpen.set(true);
    await fixture.whenStable();
    send('p', press());
    expect(host.dismissed).not.toHaveBeenCalled();
    send('p', escape());
    expect(host.dismissed).toHaveBeenCalledOnce();
  });

  it('stops listening when it goes away', () => {
    fixture.destroy();
    document.dispatchEvent(escape());
    expect(host.dismissed).not.toHaveBeenCalled();
  });
});
