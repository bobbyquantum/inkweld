import {
  Component,
  input,
  provideZonelessChangeDetection,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TreeNodeIconComponent } from '@components/project-tree/components/tree-node-icon/tree-node-icon.component';
import { type Element, ElementType } from '@inkweld/index';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { describe, expect, it, vi } from 'vitest';

import { HomeElementListComponent } from './home-element-list.component';

@Component({ selector: 'app-tree-node-icon', template: '' })
class IconStubComponent {
  readonly type = input<ElementType>();
  readonly schemaId = input<string>();
  readonly isExpandable = input<boolean>();
  readonly metadata = input<Record<string, string>>();
}

describe('HomeElementListComponent', () => {
  it('lists the elements and opens the one clicked', () => {
    const openElement = vi.fn();
    TestBed.configureTestingModule({
      imports: [HomeElementListComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ElementNavigationService, useValue: { openElement } },
      ],
    }).overrideComponent(HomeElementListComponent, {
      remove: { imports: [TreeNodeIconComponent] },
      add: { imports: [IconStubComponent] },
    });
    const elements = [
      { id: 'a', name: 'Ann', type: ElementType.Worldbuilding, metadata: {} },
      { id: 'b', name: 'Places', type: ElementType.Folder, metadata: {} },
    ] as Element[];
    const fixture = TestBed.createComponent(HomeElementListComponent);
    fixture.componentRef.setInput('elements', elements);
    fixture.detectChanges();

    const buttons = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll('button'),
    ];
    expect(buttons.map(button => button.textContent?.trim())).toEqual([
      'Ann',
      'Places',
    ]);
    buttons[1].click();
    expect(openElement).toHaveBeenCalledWith(elements[1]);
  });
});
