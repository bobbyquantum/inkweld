import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  ViewEncapsulation,
} from '@angular/core';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';

/**
 * Rendered text on the project home page. The HTML goes through Angular's
 * sanitizer, so nothing a collaborator wrote can run script.
 */
@Component({
  selector: 'app-home-rich-text',
  template: '',
  styleUrl: './home-rich-text.component.scss',
  // The content is set as HTML, which emulated encapsulation can't style.
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'home-rich-text',
    '[innerHTML]': 'html()',
    '(click)': 'onClick($event)',
  },
})
export class HomeRichTextComponent {
  private readonly projectState = inject(ProjectStateService);
  private readonly elementNavigation = inject(ElementNavigationService);

  readonly html = input.required<string>();

  /** Element each link to the project itself opens, by the link's `href`. */
  readonly elementLinks = input<ReadonlyMap<string, string>>(new Map());

  protected onClick(event: MouseEvent): void {
    const link = (event.target as Element | null)?.closest('a');
    const href = link?.getAttribute('href');
    if (!href) return;

    const elementId = this.elementLinks().get(href);
    if (elementId === undefined) {
      // A document can also hold in-page and relative links, which lead
      // nowhere from here.
      if (!/^(?:https?|mailto|tel):/i.test(href)) event.preventDefault();
      return;
    }
    // Leave "open in a new tab" clicks to the browser.
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    const element = this.projectState.elements().find(e => e.id === elementId);
    if (element) this.elementNavigation.openElement(element);
  }
}
