/**
 * Element Reference Context Menu Component Tests
 *
 * Tests for the context menu that appears when right-clicking
 * or long-pressing an element reference in the editor.
 */

import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';

import { ElementType } from '../../../../api-client';
import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import { phonePage, placeOf } from '../../../../testing/visible-area';
import {
  type ElementRefContextData,
  ElementRefContextMenuComponent,
} from './element-ref-context-menu.component';

describe('ElementRefContextMenuComponent', () => {
  let component: ElementRefContextMenuComponent;
  let fixture: ComponentFixture<ElementRefContextMenuComponent>;

  const mockContextData: ElementRefContextData = {
    elementId: 'elem-123',
    elementType: ElementType.Worldbuilding,
    displayText: 'John Smith',
    originalName: 'John Smith',
    nodePos: 42,
    position: { x: 150, y: 200 },
  };

  let page: ReturnType<typeof phonePage>;

  beforeEach(async () => {
    page = phonePage();
    await TestBed.configureTestingModule({
      imports: [
        translocoTestProvider(),
        ElementRefContextMenuComponent,
        MatButtonModule,
        MatDividerModule,
        MatIconModule,
        MatInputModule,
        MatMenuModule,
      ],
      providers: [page.provider],
    }).compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(ElementRefContextMenuComponent);
    component = fixture.componentInstance;
  });

  describe('Component Initialization', () => {
    it('should not show menu when no context data', () => {
      fixture.detectChanges();
      const menu = fixture.nativeElement.querySelector(
        '[data-testid="element-ref-context-menu"]'
      );
      expect(menu).toBeNull();
    });
  });

  describe('Menu Opening', () => {
    it('should open menu when context data is set', () => {
      component.contextData = mockContextData;
      fixture.detectChanges();

      expect(component.isOpen()).toBe(true);
      const menu = fixture.nativeElement.querySelector(
        '[data-testid="element-ref-context-menu"]'
      );
      expect(menu).toBeTruthy();
    });

    it('should set edit text from display text', () => {
      component.contextData = mockContextData;
      fixture.detectChanges();

      expect(component.editText()).toBe('John Smith');
    });

    it('should reset editing state when context data changes', () => {
      component.contextData = mockContextData;
      component['_isEditing'].set(true);
      fixture.detectChanges();

      // Setting new data should reset editing
      component.contextData = { ...mockContextData, displayText: 'Jane Doe' };
      fixture.detectChanges();

      expect(component.isEditing()).toBe(false);
    });
  });

  it('stays above the keyboard', () => {
    const place = () =>
      placeOf(
        (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
          '[data-testid="element-ref-context-menu"]'
        )!
      );
    component.contextData = {
      ...mockContextData,
      position: { x: 300, y: 400 },
    };
    fixture.detectChanges();
    expect(place()).toEqual({ above: false, left: 124, edge: 400, room: 200 });

    page.openKeyboard();
    fixture.detectChanges();
    expect(place()).toEqual({ above: true, left: 124, edge: 400, room: 200 });
  });

  describe('Normal Menu Mode', () => {
    beforeEach(() => {
      component.contextData = mockContextData;
      fixture.detectChanges();
    });

    it('should not show editing mode elements', () => {
      const editInput = fixture.nativeElement.querySelector(
        '[data-testid="context-menu-edit-input"]'
      );
      expect(editInput).toBeNull();
    });
  });

  describe('Navigate Action', () => {
    beforeEach(() => {
      component.contextData = mockContextData;
      fixture.detectChanges();
    });

    it('should emit navigate action when navigate button clicked', () => {
      const actionSpy = vi.spyOn(component.action, 'emit');

      const navigateBtn = fixture.nativeElement.querySelector(
        '[data-testid="context-menu-navigate"]'
      );
      navigateBtn.click();

      expect(actionSpy).toHaveBeenCalledWith({
        type: 'navigate',
        elementId: 'elem-123',
        elementType: ElementType.Worldbuilding,
      });
    });

    it('should close menu after navigate', () => {
      const navigateBtn = fixture.nativeElement.querySelector(
        '[data-testid="context-menu-navigate"]'
      );
      navigateBtn.click();

      expect(component.isOpen()).toBe(false);
    });
  });

  describe('Delete Action', () => {
    beforeEach(() => {
      component.contextData = mockContextData;
      fixture.detectChanges();
    });

    it('should emit delete action when delete button clicked', () => {
      const actionSpy = vi.spyOn(component.action, 'emit');

      const deleteBtn = fixture.nativeElement.querySelector(
        '[data-testid="context-menu-delete"]'
      );
      deleteBtn.click();

      expect(actionSpy).toHaveBeenCalledWith({
        type: 'delete',
        nodePos: 42,
        elementId: 'elem-123',
      });
    });

    it('should close menu after delete', () => {
      const deleteBtn = fixture.nativeElement.querySelector(
        '[data-testid="context-menu-delete"]'
      );
      deleteBtn.click();

      expect(component.isOpen()).toBe(false);
    });
  });

  describe('Edit Mode', () => {
    beforeEach(() => {
      component.contextData = mockContextData;
      fixture.detectChanges();
    });

    it('should enter edit mode when edit button clicked', () => {
      const editBtn = fixture.nativeElement.querySelector(
        '[data-testid="context-menu-edit"]'
      );
      editBtn.click();
      fixture.detectChanges();

      expect(component.isEditing()).toBe(true);
    });

    it('should hide normal menu items in edit mode', () => {
      component['_isEditing'].set(true);
      fixture.detectChanges();

      const navigateBtn = fixture.nativeElement.querySelector(
        '[data-testid="context-menu-navigate"]'
      );
      expect(navigateBtn).toBeNull();
    });

    it('should update editText when input changes', () => {
      component['_isEditing'].set(true);
      fixture.detectChanges();

      const editInput = fixture.nativeElement.querySelector(
        '[data-testid="context-menu-edit-input"]'
      ) as HTMLInputElement;
      editInput.value = 'New Name';
      editInput.dispatchEvent(new Event('input'));
      fixture.detectChanges();

      expect(component.editText()).toBe('New Name');
    });

    it('should save when Enter is pressed in edit input', () => {
      component['_isEditing'].set(true);
      component.editText.set('Entered Name');
      fixture.detectChanges();

      const actionSpy = vi.spyOn(component.action, 'emit');
      const editInput = fixture.nativeElement.querySelector(
        '[data-testid="context-menu-edit-input"]'
      ) as HTMLInputElement;
      const enterEvent = new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
      });
      editInput.dispatchEvent(enterEvent);

      expect(actionSpy).toHaveBeenCalledWith({
        type: 'edit-text',
        nodePos: 42,
        newText: 'Entered Name',
      });
    });

    it('should cancel editing when Escape is pressed in edit input', () => {
      component['_isEditing'].set(true);
      component.editText.set('Cancelled Name');
      fixture.detectChanges();

      const editInput = fixture.nativeElement.querySelector(
        '[data-testid="context-menu-edit-input"]'
      ) as HTMLInputElement;
      const escapeEvent = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
      });
      editInput.dispatchEvent(escapeEvent);

      expect(component.isEditing()).toBe(false);
      expect(component.editText()).toBe('John Smith'); // Reset to display text
    });
  });

  describe('Save Edit', () => {
    beforeEach(() => {
      component.contextData = mockContextData;
      component['_isEditing'].set(true);
      fixture.detectChanges();
    });

    it('should emit edit-text action when save clicked', () => {
      const actionSpy = vi.spyOn(component.action, 'emit');
      component.editText.set('Modified Name');

      const saveBtn = fixture.nativeElement.querySelector(
        '[data-testid="context-menu-save"]'
      );
      saveBtn.click();

      expect(actionSpy).toHaveBeenCalledWith({
        type: 'edit-text',
        nodePos: 42,
        newText: 'Modified Name',
      });
    });

    it('should close menu after save', () => {
      component.editText.set('Modified Name');

      const saveBtn = fixture.nativeElement.querySelector(
        '[data-testid="context-menu-save"]'
      );
      saveBtn.click();

      expect(component.isOpen()).toBe(false);
    });

    it('should not save when edit text is empty', () => {
      const actionSpy = vi.spyOn(component.action, 'emit');
      component.editText.set('   ');

      component.saveEdit();

      // Should emit close but not edit-text
      expect(actionSpy).toHaveBeenCalledWith({
        type: 'close',
        backToText: true,
      });
      expect(actionSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'edit-text' })
      );
    });
  });

  describe('Reset to Original', () => {
    beforeEach(() => {
      const customDisplayData: ElementRefContextData = {
        ...mockContextData,
        displayText: 'Custom Display',
        originalName: 'Original Name',
      };
      component.contextData = customDisplayData;
      component['_isEditing'].set(true);
      fixture.detectChanges();
    });

    it('should reset text when reset button is clicked', () => {
      // Set a different edit text
      component.editText.set('Something Different');
      fixture.detectChanges();

      // Find and click the reset button
      const resetButton = fixture.nativeElement.querySelector(
        'button.menu-item.small'
      );
      expect(resetButton).toBeTruthy();
      resetButton.click();
      fixture.detectChanges();

      expect(component.editText()).toBe('Original Name');
    });

    it('should disable reset button when editText equals originalName', () => {
      // Set text to original name
      component.editText.set('Original Name');
      fixture.detectChanges();

      const resetButton = fixture.nativeElement.querySelector(
        'button.menu-item.small'
      );
      expect(resetButton.disabled).toBe(true);
    });
  });

  describe('Close Menu', () => {
    beforeEach(() => {
      component.contextData = mockContextData;
      fixture.detectChanges();
    });

    it('should close menu and emit close action', () => {
      const actionSpy = vi.spyOn(component.action, 'emit');

      component.close();

      expect(component.isOpen()).toBe(false);
      expect(actionSpy).toHaveBeenCalledWith({
        type: 'close',
        backToText: true,
      });
    });

    it('should reset editing state when closed', () => {
      component['_isEditing'].set(true);
      component.close();

      expect(component.isEditing()).toBe(false);
    });

    it('should close when backdrop clicked', () => {
      const backdrop = fixture.nativeElement.querySelector(
        '.context-menu-backdrop'
      );
      backdrop.click();

      expect(component.isOpen()).toBe(false);
    });

    it('should close when Escape is pressed on backdrop', () => {
      const backdrop = fixture.nativeElement.querySelector(
        '.context-menu-backdrop'
      );
      const escapeEvent = new KeyboardEvent('keydown', { key: 'Escape' });
      backdrop.dispatchEvent(escapeEvent);

      expect(component.isOpen()).toBe(false);
    });

    it('should close and prevent context menu on backdrop right-click', () => {
      const backdrop = fixture.nativeElement.querySelector(
        '.context-menu-backdrop'
      );
      const contextMenuEvent = new Event('contextmenu', {
        bubbles: true,
        cancelable: true,
      });
      const preventDefaultSpy = vi.spyOn(contextMenuEvent, 'preventDefault');

      backdrop.dispatchEvent(contextMenuEvent);

      expect(preventDefaultSpy).toHaveBeenCalled();
      expect(component.isOpen()).toBe(false);
    });
  });

  describe('Going back to the text', () => {
    beforeEach(() => {
      component.contextData = mockContextData;
      fixture.detectChanges();
    });

    it('is left out when an element opens', () => {
      const actionSpy = vi.spyOn(component.action, 'emit');

      component.navigateToElement();

      expect(actionSpy).toHaveBeenLastCalledWith({
        type: 'close',
        backToText: false,
      });
    });

    it('does not pass the Enter that saves on to the text', () => {
      component.startEditing();
      fixture.detectChanges();
      const enter = new KeyboardEvent('keydown', {
        key: 'Enter',
        cancelable: true,
      });

      (fixture.nativeElement as HTMLElement)
        .querySelector('[data-testid="context-menu-edit-input"]')!
        .dispatchEvent(enter);

      expect(enter.defaultPrevented).toBe(true);
      expect(component.isOpen()).toBe(false);
    });
  });

  describe('Escape Key Handler', () => {
    it('should close menu on Escape key when open', () => {
      component.contextData = mockContextData;
      fixture.detectChanges();

      component.onEscape();

      expect(component.isOpen()).toBe(false);
    });

    it('should do nothing on Escape when menu is closed', () => {
      fixture.detectChanges();
      const actionSpy = vi.spyOn(component.action, 'emit');

      component.onEscape();

      expect(actionSpy).not.toHaveBeenCalled();
    });
  });

  describe('Accessibility', () => {
    beforeEach(() => {
      component.contextData = mockContextData;
      fixture.detectChanges();
    });

    it('should have correct role on menu', () => {
      const menu = fixture.nativeElement.querySelector(
        '[data-testid="element-ref-context-menu"]'
      );
      expect(menu.getAttribute('role')).toBe('menu');
    });

    it('should focus the first item and move with the arrow keys', () => {
      document.body.appendChild(fixture.nativeElement);
      component.contextData = { ...mockContextData };
      fixture.detectChanges();
      TestBed.tick();
      const focused = () => document.activeElement?.getAttribute('data-testid');
      const press = (key: string) =>
        document.activeElement!.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true })
        );

      expect(focused()).toBe('context-menu-navigate');
      press('ArrowDown');
      expect(focused()).toBe('context-menu-edit');
      press('End');
      expect(focused()).toBe('context-menu-delete');
      press('ArrowDown');
      expect(focused()).toBe('context-menu-navigate');
      press('ArrowUp');
      expect(focused()).toBe('context-menu-delete');
      press('Home');
      expect(focused()).toBe('context-menu-navigate');
      press('a');
      expect(focused()).toBe('context-menu-navigate');
    });

    it('should have aria-label on menu', () => {
      const menu = fixture.nativeElement.querySelector(
        '[data-testid="element-ref-context-menu"]'
      );
      expect(menu.getAttribute('aria-label')).toBe('Element reference actions');
    });
  });

  describe('Edge Cases', () => {
    it('should handle navigate when data is null', () => {
      fixture.detectChanges();
      const actionSpy = vi.spyOn(component.action, 'emit');

      component.navigateToElement();

      // Should only emit close, not navigate
      expect(actionSpy).toHaveBeenCalledWith({
        type: 'close',
        backToText: false,
      });
    });

    it('should handle delete when data is null', () => {
      fixture.detectChanges();
      const actionSpy = vi.spyOn(component.action, 'emit');

      component.deleteReference();

      // Should only emit close
      expect(actionSpy).toHaveBeenCalledWith({
        type: 'close',
        backToText: true,
      });
    });

    it('should handle cancelEditing when data is null', () => {
      fixture.detectChanges();
      component.editText.set('something');

      expect(() => component.cancelEditing()).not.toThrow();
      expect(component.editText()).toBe('something');
    });

    it('should handle resetToOriginal when data is null', () => {
      fixture.detectChanges();
      component.editText.set('something');

      expect(() => component.resetToOriginal()).not.toThrow();
      expect(component.editText()).toBe('something');
    });

    it('should handle saveEdit when data is null', () => {
      fixture.detectChanges();
      const actionSpy = vi.spyOn(component.action, 'emit');
      component.editText.set('test');

      component.saveEdit();

      // Should only emit close
      expect(actionSpy).toHaveBeenCalledWith({
        type: 'close',
        backToText: true,
      });
    });
  });

  describe('Read Only', () => {
    beforeEach(() => {
      component.readOnly = true;
      component.contextData = mockContextData;
      fixture.detectChanges();
    });

    it('offers only going to the element', () => {
      const menu: HTMLElement = fixture.nativeElement;
      expect(
        menu.querySelector('[data-testid="context-menu-navigate"]')
      ).not.toBeNull();
      expect(
        menu.querySelector('[data-testid="context-menu-edit"]')
      ).toBeNull();
      expect(
        menu.querySelector('[data-testid="context-menu-delete"]')
      ).toBeNull();
    });

    it('neither edits nor deletes the reference', () => {
      const actionSpy = vi.spyOn(component.action, 'emit');

      component.startEditing();
      expect(component.isEditing()).toBe(false);
      component.saveEdit();
      component.contextData = mockContextData;
      component.deleteReference();

      expect(actionSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'edit-text' })
      );
      expect(actionSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'delete' })
      );
    });
  });
});
