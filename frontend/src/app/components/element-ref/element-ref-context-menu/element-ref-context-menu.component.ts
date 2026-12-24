/**
 * Element Reference Context Menu Component
 *
 * A popup menu shown when right-clicking or long-pressing an element reference.
 * Provides actions like:
 * - Go to element (navigate to the referenced element)
 * - Edit display text
 * - Delete reference
 */

import { CommonModule } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  EventEmitter,
  HostListener,
  Input,
  Output,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { TranslocoModule } from '@jsverse/transloco';

import { type ElementType } from '../../../../api-client';

/**
 * Data about the element reference being acted upon
 */
export interface ElementRefContextData {
  /** Element ID being referenced */
  elementId: string;
  /** Element type */
  elementType: ElementType;
  /** Current display text */
  displayText: string;
  /** Original element name */
  originalName: string;
  /** Position in the document (for editing) */
  nodePos: number;
  /** Screen position for menu */
  position: { x: number; y: number };
}

/**
 * Actions that can be performed on an element reference
 */
export type ElementRefAction =
  | { type: 'navigate'; elementId: string; elementType: ElementType }
  | { type: 'edit-text'; nodePos: number; newText: string }
  | { type: 'delete'; nodePos: number; elementId: string }
  | { type: 'close' };

@Component({
  selector: 'app-element-ref-context-menu',
  imports: [
    CommonModule,
    MatButtonModule,
    MatDividerModule,
    MatIconModule,
    MatInputModule,
    MatMenuModule,
    TranslocoModule,
  ],
  templateUrl: './element-ref-context-menu.component.html',
  styleUrls: ['./element-ref-context-menu.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ElementRefContextMenuComponent {
  /** The element reference data */
  @Input() set contextData(value: ElementRefContextData | null) {
    if (value && !this._data()) this.returnFocus = document.activeElement;
    this._data.set(value);
    if (value) {
      this.editText.set(value.displayText);
      this._isEditing.set(false);
    }
  }

  /** Offer only "Go to element", for someone who can't edit the document */
  @Input() readOnly = false;

  /** Emitted when an action is selected */
  @Output() action = new EventEmitter<ElementRefAction>();

  // Internal state
  private readonly _data = signal<ElementRefContextData | null>(null);
  private readonly _isEditing = signal(false);

  /** Text being edited */
  editText = signal('');

  /** Computed data accessor */
  data = this._data.asReadonly();

  /** Whether menu is open */
  isOpen = computed(() => this._data() !== null);

  /** Whether in editing mode */
  isEditing = this._isEditing.asReadonly();

  /** Menu position with viewport boundary checks */
  menuPosition = computed(() => {
    const data = this._data();
    if (!data) return { x: 0, y: 0 };

    const menuWidth = 280;
    const menuHeight = 200;
    const padding = 8;

    let x = data.position.x;
    let y = data.position.y;

    // Keep within viewport
    if (x + menuWidth > globalThis.innerWidth - padding) {
      x = globalThis.innerWidth - menuWidth - padding;
    }
    if (y + menuHeight > globalThis.innerHeight - padding) {
      y = globalThis.innerHeight - menuHeight - padding;
    }
    if (x < padding) x = padding;
    if (y < padding) y = padding;

    return { x, y };
  });

  /** What had the focus before the menu took it */
  private returnFocus: Element | null = null;

  private readonly menu = viewChild<ElementRef<HTMLElement>>('menu');

  constructor() {
    // The arrow keys work from the first item on, as in any menu
    afterRenderEffect(() => {
      if (this.data() && !this.isEditing()) {
        this.menuItems()[0]?.focus({ preventScroll: true });
      }
    });
  }

  private menuItems(): HTMLElement[] {
    const menu = this.menu()?.nativeElement;
    return Array.from(
      menu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []
    );
  }

  /** Move between the items with the arrow keys, Home and End */
  onMenuKeydown(event: KeyboardEvent): void {
    const items = this.menuItems();
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement as HTMLElement);
    const targets: Record<string, number> = {
      ArrowDown: (current + 1) % items.length,
      ArrowUp: (Math.max(current, 0) - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    };
    const target = targets[event.key];
    if (target === undefined) return;
    event.preventDefault();
    items[target].focus();
  }

  /** Close the menu and go back to where the focus was, usually the text */
  close(): void {
    const target = this.returnFocus;
    this.dismiss();
    if (target instanceof HTMLElement) target.focus({ preventScroll: true });
  }

  private dismiss(): void {
    this.returnFocus = null;
    this._data.set(null);
    this._isEditing.set(false);
    this.action.emit({ type: 'close' });
  }

  /** Navigate to the referenced element */
  navigateToElement(): void {
    const data = this._data();
    if (data) {
      this.action.emit({
        type: 'navigate',
        elementId: data.elementId,
        elementType: data.elementType,
      });
    }
    // The element that opens takes the focus
    this.dismiss();
  }

  /** Start editing the display text */
  startEditing(): void {
    if (this.readOnly) return;
    this._isEditing.set(true);
    // Focus input after a tick
    setTimeout(() => {
      const input = document.querySelector(
        '[data-testid="context-menu-edit-input"]'
      ) as HTMLInputElement;
      input?.focus();
      input?.select();
    }, 0);
  }

  /** Cancel editing */
  cancelEditing(): void {
    const data = this._data();
    if (data) {
      this.editText.set(data.displayText);
    }
    this._isEditing.set(false);
  }

  /** Reset text to original element name */
  resetToOriginal(): void {
    const data = this._data();
    if (data) {
      this.editText.set(data.originalName);
    }
  }

  /** Save the edited text */
  saveEdit(): void {
    const data = this._data();
    const text = this.editText().trim();
    if (data && text && !this.readOnly) {
      this.action.emit({
        type: 'edit-text',
        nodePos: data.nodePos,
        newText: text,
      });
    }
    this.close();
  }

  /** Delete the reference */
  deleteReference(): void {
    const data = this._data();
    if (data && !this.readOnly) {
      this.action.emit({
        type: 'delete',
        nodePos: data.nodePos,
        elementId: data.elementId,
      });
    }
    this.close();
  }

  /** Handle Escape key to close */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.isOpen()) {
      this.close();
    }
  }
}
