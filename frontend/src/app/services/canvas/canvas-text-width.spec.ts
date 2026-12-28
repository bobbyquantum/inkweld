import type { CanvasTextLayoutInput } from '@inkweld/canvas';
import Konva from 'konva';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeCanvas2dStub } from '../../../testing/canvas-2d-stub';
import {
  editedTextWidth,
  newTextWidth,
  textBeingWidened,
  widenTextsAtTheirSides,
} from './canvas-text-width';

const text = (
  overrides: Partial<CanvasTextLayoutInput> = {}
): CanvasTextLayoutInput => ({
  text: 'The Long Road',
  fontSize: 20,
  fontFamily: 'Arial',
  fontStyle: 'normal',
  width: 0,
  ...overrides,
});

describe('canvas-text-width', () => {
  beforeEach(() => {
    // Every letter is half as wide as its font is high.
    const context = makeCanvas2dStub();
    context.measureText.mockImplementation(((words: string) => ({
      width:
        (words.length * parseFloat(/[\d.]+(?=px)/.exec(context.font)![0])) / 2,
    })) as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as never
    );
    // Konva keeps the context it measures with until this function changes
    vi.spyOn(Konva.Util, 'createCanvasElement').mockImplementation(() =>
      document.createElement('canvas')
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('newTextWidth', () => {
    const verse = 'In a hole in the ground there lived a hobbit. '.repeat(3);

    it('gives a title no box, however large it is', () => {
      expect(newTextWidth(text())).toBe(0);
      expect(newTextWidth(text({ fontSize: 400 }))).toBe(0);
    });

    it('ends the lines of a longer text after about 50 letters', () => {
      expect(newTextWidth(text({ text: verse }))).toBe(500);
      expect(newTextWidth(text({ text: verse, fontSize: 32 }))).toBe(800);
    });

    it('looks at each line that somebody typed by itself', () => {
      expect(newTextWidth(text({ text: verse.replaceAll('. ', '.\n') }))).toBe(
        0
      );
    });

    it('keeps a text no wider than the page', () => {
      expect(newTextWidth(text({ fontSize: 160 }), 1000)).toBe(1000);
      expect(newTextWidth(text(), 1000)).toBe(0);
      expect(newTextWidth(text({ text: verse }), 1000)).toBe(500);
    });

    it('has room for the longest word', () => {
      expect(
        newTextWidth(text({ text: 'Kings of Numenoreans', fontSize: 25 }), 100)
      ).toBe(138);
    });

    it('guesses in a browser that has nothing to measure with', () => {
      vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
      expect(newTextWidth(text())).toBe(0);
      expect(newTextWidth(text({ text: verse }))).toBe(500);
    });
  });

  describe('editedTextWidth', () => {
    const before = text({ width: 200 });

    it('grows the box when a word of a larger font would be broken', () => {
      expect(editedTextWidth(before, { ...before, fontSize: 115 })).toBe(230);
    });

    it('grows the box for a longer word', () => {
      const after = { ...before, text: 'The Kinslaying of Alqualonde' };
      expect(editedTextWidth(before, { ...after, fontSize: 41 })).toBe(205);
    });

    it('leaves a box alone in which every word has room', () => {
      expect(editedTextWidth(before, { ...before, fontSize: 100 })).toBe(200);
      expect(editedTextWidth(before, { ...before, text: 'The' })).toBe(200);
    });

    it('leaves a box alone in which words were broken already', () => {
      const narrow = text({ width: 15 });
      expect(editedTextWidth(narrow, { ...narrow, fontSize: 40 })).toBe(15);
    });

    it('gives a text no box that had none', () => {
      expect(editedTextWidth(text(), text({ fontSize: 900 }))).toBe(0);
    });
  });

  describe('widenTextsAtTheirSides', () => {
    let stage: Konva.Stage;
    let transformer: Konva.Transformer;

    beforeEach(() => {
      stage = new Konva.Stage({
        container: document.createElement('div'),
        width: 800,
        height: 600,
      });
      const layer = new Konva.Layer();
      stage.add(layer);
      transformer = new Konva.Transformer();
      layer.add(transformer);
      widenTextsAtTheirSides(transformer);
    });

    afterEach(() => {
      stage.destroy();
    });

    /** Three words of 30, 40 and 40, each on a line of its own. */
    function show(attrs: Konva.TextConfig = {}): Konva.Text {
      const node = new Konva.Text({
        x: 100,
        y: 100,
        text: 'The Long Road',
        fontSize: 20,
        width: 40,
        ...attrs,
      });
      transformer.getLayer()!.add(node);
      transformer.nodes([node]);
      return node;
    }

    /** Pull a handle with the mouse, in steps of 5 pixels. */
    function pull(handle: string, x: number, y = 0, altKey = false): void {
      const anchor = transformer.findOne<Konva.Rect>(`.${handle}`)!;
      const from = anchor.getAbsolutePosition();
      const mouse = (type: string, share: number) =>
        new MouseEvent(type, {
          clientX: from.x + x * share,
          clientY: from.y + y * share,
          altKey,
        });
      const down = mouse('mousedown', 0);
      stage.setPointersPositions(down);
      anchor.fire('mousedown', { evt: down });
      const steps = Math.ceil(Math.hypot(x, y) / 5);
      for (let i = 1; i <= steps; i++) {
        globalThis.dispatchEvent(mouse('mousemove', i / steps));
      }
      globalThis.dispatchEvent(mouse('mouseup', 1));
    }

    const lines = (node: Konva.Text) => node.textArr.map(line => line.text);

    it('moves the edge at which the lines end, and leaves the letters alone', () => {
      const node = show();
      expect(lines(node)).toEqual(['The', 'Long', 'Road']);

      pull('middle-right', 50);
      expect(node.width()).toBeCloseTo(90);
      expect(lines(node)).toEqual(['The Long', 'Road']);
      expect(node.x()).toBeCloseTo(100);
      expect(node.scaleX()).toBe(1);
      expect(node.scaleY()).toBeCloseTo(1);
    });

    it('moves the left edge without the right one', () => {
      const node = show();
      pull('middle-left', -50);
      expect(node.x()).toBeCloseTo(50);
      expect(node.width()).toBeCloseTo(90);
      expect(node.scaleX()).toBe(1);
    });

    it('moves both edges with Alt', () => {
      const node = show();
      pull('middle-right', 50, 0, true);
      expect(node.x()).toBeCloseTo(50);
      expect(node.width()).toBeCloseTo(140);
      expect(node.scaleX()).toBe(1);
    });

    it('gives a text a box that had none', () => {
      const node = show({ width: undefined });
      expect(node.width()).toBe(130);
      pull('middle-right', -40);
      expect(node.width()).toBeCloseTo(90);
      expect(lines(node)).toEqual(['The Long', 'Road']);
    });

    it('follows the pointer where the letters or the view are scaled', () => {
      const node = show({ scaleX: 2, scaleY: 3 });
      stage.scale({ x: 0.5, y: 0.5 });
      pull('middle-right', 50);
      // 50 pixels are 100 units of the canvas, and 50 of the letters' own
      expect(node.width()).toBeCloseTo(90);
      expect(node.scaleX()).toBe(2);
      expect(node.scaleY()).toBeCloseTo(3);
    });

    it('works along the lines of a text that is turned', () => {
      const node = show({ rotation: 90 });
      pull('middle-right', 0, 50);
      expect(node.width()).toBeCloseTo(90);
      expect(node.rotation()).toBeCloseTo(90);
    });

    it('works on a text that is mirrored', () => {
      const node = show({ scaleX: -1 });
      // What was its right side is on the left
      pull('middle-right', -50);
      expect(node.width()).toBeCloseTo(90);
      const { x, width } = node.getClientRect();
      expect([x, x + width]).toEqual([expect.closeTo(10), expect.closeTo(100)]);
    });

    it.each([
      ['a letter', 0, 1, 10],
      ['a letter and the space after it', 6, 1, 16],
      ['a letter from close by', 0, 4, 10],
      ['a letter from far away', 0, 0.5, 10],
    ])(
      'stops where there is no room for %s, or the text would vanish',
      (_, letterSpacing, zoom, narrowest) => {
        const node = show({ letterSpacing, width: 100 });
        stage.scale({ x: zoom, y: zoom });
        pull('middle-right', -400 * zoom);
        expect(node.width()).toBeGreaterThanOrEqual(narrowest);
        expect(node.width()).toBeLessThan(narrowest + 5 / zoom);
        expect(lines(node).join('')).toBe('TheLongRoad');
        // Konva would turn it over once the pointer is past the other side
        expect(node.rotation()).toBeCloseTo(0);
        expect(node.scaleY()).toBeCloseTo(1);
      }
    );

    it('comes back from the narrowest box with the pointer', () => {
      const node = show({ width: 100 });
      pull('middle-right', -400);
      pull('middle-right', 300);
      expect(node.width()).toBeGreaterThanOrEqual(310);
      expect(lines(node)).toEqual(['The Long Road']);
    });

    it('still scales a text at its corners', () => {
      const node = show();
      pull('bottom-right', 40, 60);
      expect(node.width()).toBe(40);
      expect(node.scaleX()).toBeCloseTo(2);
      expect(node.scaleY()).toBeCloseTo(2);
    });

    it('still scales other things, and several at once', () => {
      const node = show();
      const box = new Konva.Rect({ x: 100, y: 300, width: 40, height: 40 });
      transformer.getLayer()!.add(box);
      transformer.nodes([box]);
      pull('middle-right', 40);
      expect(box.width()).toBe(40);
      expect(box.scaleX()).toBeCloseTo(2);

      box.scaleX(1);
      transformer.nodes([node, box]);
      pull('middle-right', 40);
      expect(node.width()).toBe(40);
      expect(node.scaleX()).toBeCloseTo(2);
    });
  });

  it('knows of no text without a stage', () => {
    expect(textBeingWidened(null)).toBeNull();
  });
});
