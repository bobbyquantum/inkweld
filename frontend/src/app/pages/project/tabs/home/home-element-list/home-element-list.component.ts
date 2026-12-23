import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
} from '@angular/core';
import { TreeNodeIconComponent } from '@components/project-tree/components/tree-node-icon/tree-node-icon.component';
import { type Element, ElementType } from '@inkweld/index';
import { ElementNavigationService } from '@services/project/element-navigation.service';

/** Elements as shortcuts, in as many columns as fit. */
@Component({
  selector: 'app-home-element-list',
  imports: [TreeNodeIconComponent],
  templateUrl: './home-element-list.component.html',
  styleUrl: './home-element-list.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomeElementListComponent {
  private readonly elementNavigation = inject(ElementNavigationService);

  readonly elements = input.required<readonly Element[]>();

  protected isFolder(element: Element): boolean {
    return element.type === ElementType.Folder;
  }

  protected open(element: Element): void {
    this.elementNavigation.openElement(element);
  }
}
