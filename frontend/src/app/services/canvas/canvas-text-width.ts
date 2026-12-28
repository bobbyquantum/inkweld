import {
  type CanvasTextLayoutInput,
  charactersOf,
  estimateTextSize,
  layoutCanvasText,
  widestWord,
} from '@inkweld/canvas';
import Konva from 'konva';

import { browserTextMeasurer } from '../../pages/project/tabs/canvas/canvas-svg-export';

/** How long the lines of a new text get, in letter heights: about 50 letters. */
const LINE_LENGTH = 25;

/** The handles in the middle of a selection's left and right side. */
const SIDE_HANDLES = new Set(['middle-left', 'middle-right']);

/**
 * The width of a new text's box. It has none, so that it takes the room it
 * needs, unless a line would be wider than the page or too long to read.
 */
export function newTextWidth(
  text: CanvasTextLayoutInput,
  pageWidth = Infinity
): number {
  const measure = browserTextMeasurer() ?? estimateTextSize;
  const room = Math.min(LINE_LENGTH * text.fontSize, pageWidth);
  if (layoutCanvasText({ ...text, width: 0 }, measure).width <= room) return 0;
  return Math.ceil(Math.max(room, widestWord(text, measure)));
}

/**
 * The width of a text's box after an edit in a window, where nobody sees the
 * lines. A box in which every word was whole grows until they are again.
 */
export function editedTextWidth(
  before: CanvasTextLayoutInput,
  after: CanvasTextLayoutInput
): number {
  const { width } = before;
  if (!width) return width;
  const measure = browserTextMeasurer() ?? estimateTextSize;
  if (widestWord(before, measure) > width) return width;
  return Math.max(width, Math.ceil(widestWord(after, measure)));
}

/** The text of which the user is moving a side with the handle there, if any. */
export function textBeingWidened(
  transformer: Konva.Transformer | null
): Konva.Text | null {
  const nodes = transformer?.nodes() ?? [];
  const [node] = nodes;
  if (nodes.length !== 1 || !(node instanceof Konva.Text)) return null;
  const handle = transformer?.getActiveAnchor() ?? '';
  return SIDE_HANDLES.has(handle) ? node : null;
}

/** The narrowest box with room for each letter. Konva drops text without it. */
function widestLetter(text: Konva.Text): number {
  const letters = [...new Set(charactersOf(text.text()))];
  return (
    text.letterSpacing() +
    letters.reduce((w, one) => Math.max(w, text.measureSize(one).width), 0)
  );
}

/**
 * Let the handles at the sides of a text move the edges between which its lines
 * break. Konva would stretch the letters, as it scales whatever a handle pulls.
 */
export function widenTextsAtTheirSides(transformer: Konva.Transformer): void {
  let letterScale = 1;
  let narrowest = 0;

  transformer.on('transformstart', () => {
    const text = textBeingWidened(transformer);
    if (!text) return;
    letterScale = Math.abs(text.scaleX());
    narrowest = widestLetter(text);
  });

  transformer.boundBoxFunc((shown, next) => {
    const text = textBeingWidened(transformer);
    if (!text) return next;
    // Past the other side, the width is less than nothing.
    const onScreen = narrowest * Math.abs(text.getAbsoluteScale().x);
    return next.width < onScreen ? shown : next;
  });

  transformer.on('transform', () => {
    const text = textBeingWidened(transformer);
    text?.setAttrs({
      width: (text.width() * text.scaleX()) / letterScale,
      scaleX: letterScale,
    });
  });
}
