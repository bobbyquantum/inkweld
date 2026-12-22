/** The panel over the story: log, state and settings. */
import { button, el, icon } from './dom';

export interface PanelHandle {
  close(): void;
}

export function openPanel(
  root: HTMLElement,
  labels: { title: string; close: string },
  content: Node[],
  onClose: () => void
): PanelHandle {
  let isOpen = true;
  const close = () => {
    if (!isOpen) return;
    isOpen = false;
    shade.remove();
    onClose();
  };
  const closeButton = button(
    { 'aria-label': labels.close, 'data-testid': 'novel-panel-close' },
    close,
    icon('close')
  );
  const panel = el(
    'section',
    {
      class: 'vn-panel',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': labels.title,
      'data-testid': 'novel-panel',
    },
    el('header', {}, el('h2', {}, labels.title), closeButton),
    el('div', { class: 'vn-panel__body' }, ...content)
  );
  const shade = el('div', { class: 'vn-shade' }, panel);
  shade.addEventListener('click', event => {
    if (event.target === shade) close();
  });
  root.append(shade);
  closeButton.focus({ preventScroll: true });
  return { close };
}

/** A setting with a few options, one of which applies. */
export function choiceOf<T extends string>(
  label: string,
  options: Record<T, string>,
  current: T,
  onPick: (value: T) => void
): HTMLElement {
  const buttons = (Object.entries(options) as [T, string][]).map(
    ([value, text]) => {
      const option = button(
        {
          'aria-pressed': String(value === current),
          'data-testid': `novel-set-${value}`,
        },
        () => {
          for (const other of buttons) {
            other.setAttribute('aria-pressed', String(other === option));
          }
          onPick(value);
        },
        text
      );
      return option;
    }
  );
  return el(
    'fieldset',
    { class: 'vn-setting' },
    el('legend', {}, label),
    el('div', {}, ...buttons)
  );
}
