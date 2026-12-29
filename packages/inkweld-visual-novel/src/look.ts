/**
 * How a novel looks: a theme, and what its author wants different from it.
 *
 * Only the differences are stored, so a novel follows its theme when that is
 * improved. An empty value means "as in the theme". To add a theme, describe
 * it in {@link NOVEL_THEME_DESIGNS} and give the player its style sheet
 * (`frontend/src/vn-player/themes`).
 */
import { inkOn, isHexColor, isReadable } from './color';

export const NOVEL_LAYOUTS = ['stage', 'scroll'] as const;
/** One line at a time over a backdrop, or a page that scrolls. */
export type NovelLayout = (typeof NOVEL_LAYOUTS)[number];

export const NOVEL_BOX_POSITIONS = ['bottom', 'top', 'side'] as const;
/** Where the words stand on the stage; `side` is beside the figures. */
export type NovelBoxPosition = (typeof NOVEL_BOX_POSITIONS)[number];

export const NOVEL_CHOICE_STYLES = ['list', 'row', 'screen'] as const;
/** Below each other or in a row in the text box, or over the picture. */
export type NovelChoiceStyle = (typeof NOVEL_CHOICE_STYLES)[number];

export const NOVEL_WORD_STYLES = ['typed', 'whole'] as const;
/** Letter by letter, or a line at once. Readers can change the speed. */
export type NovelWordStyle = (typeof NOVEL_WORD_STYLES)[number];

/** A typeface that comes with the player, and so inside an exported page. */
export interface NovelFontFace {
  name: string;
  /** What to use for letters that the typeface doesn't have. */
  fallback: 'sans-serif' | 'serif' | 'monospace' | 'cursive';
  weights: readonly (400 | 700)[];
  /** Size next to other typefaces, whose letters are larger or smaller. */
  scale: number;
  /** Has letters such as ő and ł, in a file of their own. */
  extended: boolean;
}

export const NOVEL_FONT_IDS = [
  'nunito',
  'alegreya-sans',
  'chakra-petch',
  'comic-neue',
  'source-serif-4',
  'courier-prime',
  'special-elite',
  'vt323',
  'fredoka',
  'pirata-one',
  'anton',
  'orbitron',
  'bangers',
  'rock-salt',
  'press-start-2p',
] as const;
export type NovelFont = (typeof NOVEL_FONT_IDS)[number];

function face(
  name: string,
  fallback: NovelFontFace['fallback'],
  bold: boolean,
  scale = 1,
  extended = true,
): NovelFontFace {
  return { name, fallback, weights: bold ? [400, 700] : [400], scale, extended };
}

export const NOVEL_FONTS: Record<NovelFont, NovelFontFace> = {
  nunito: face('Nunito', 'sans-serif', true),
  'alegreya-sans': face('Alegreya Sans', 'sans-serif', true, 1.1),
  'chakra-petch': face('Chakra Petch', 'sans-serif', true),
  'comic-neue': face('Comic Neue', 'cursive', true, 1.05, false),
  'source-serif-4': face('Source Serif', 'serif', true),
  'courier-prime': face('Courier Prime', 'monospace', true),
  'special-elite': face('Special Elite', 'monospace', false, 1, false),
  vt323: face('VT323', 'monospace', false, 1.4),
  fredoka: face('Fredoka', 'sans-serif', true),
  'pirata-one': face('Pirata One', 'serif', false, 1.25),
  anton: face('Anton', 'sans-serif', false),
  orbitron: face('Orbitron', 'sans-serif', true, 0.9, false),
  bangers: face('Bangers', 'cursive', false, 1.15),
  'rock-salt': face('Rock Salt', 'cursive', false, 0.72, false),
  'press-start-2p': face('Press Start 2P', 'monospace', false, 0.6),
};

/** Everything that decides how the player looks. */
export interface NovelDesign {
  theme: NovelTheme;
  layout: NovelLayout;
  textFont: NovelFont;
  titleFont: NovelFont;
  /** Buttons and what else stands out. */
  accent: string;
  /** Goes with the accent, for example behind a name. */
  second: string;
  /** Behind the words, and the words themselves. */
  boxColor: string;
  textColor: string;
  /** How much of the box covers what is behind it, in percent. */
  boxOpacity: number;
  boxPosition: NovelBoxPosition;
  /** Behind everything, where there is no picture. */
  pageColor: string;
  choices: NovelChoiceStyle;
  words: NovelWordStyle;
  /** Moving or patterned extras of the theme, such as the lines of a TV. */
  effects: boolean;
}

export const NOVEL_THEMES = [
  'plain',
  'classic',
  'fantasy',
  'horror',
  'cyberpunk',
  'noir',
  'pixel',
  'comic',
  'chat',
] as const;
export type NovelTheme = (typeof NOVEL_THEMES)[number];

export type NovelThemeDesign = Omit<NovelDesign, 'theme'> & {
  /** For assistants, which can't see it. */
  description: string;
};

export const NOVEL_THEME_DESIGNS: Record<NovelTheme, NovelThemeDesign> = {
  plain: {
    description: 'neutral and light, a white card for the words',
    layout: 'stage',
    textFont: 'nunito',
    titleFont: 'nunito',
    accent: '#1f7a8c',
    second: '#e6f3f5',
    boxColor: '#ffffff',
    textColor: '#1d2730',
    boxOpacity: 96,
    boxPosition: 'bottom',
    pageColor: '#e4edf0',
    choices: 'list',
    words: 'typed',
    effects: false,
  },
  classic: {
    description: 'the bright, rounded look of school and romance visual novels',
    layout: 'stage',
    textFont: 'nunito',
    titleFont: 'fredoka',
    accent: '#d92f69',
    second: '#8f6fe0',
    boxColor: '#ffe3ef',
    textColor: '#4a3550',
    boxOpacity: 93,
    boxPosition: 'bottom',
    pageColor: '#ffd0e2',
    choices: 'screen',
    words: 'typed',
    effects: false,
  },
  fantasy: {
    description: 'storybook blue and gold, framed box, ribbons and blackletter titles',
    layout: 'stage',
    textFont: 'alegreya-sans',
    titleFont: 'pirata-one',
    accent: '#ffd45e',
    second: '#9c1f38',
    boxColor: '#1c3685',
    textColor: '#ffffff',
    boxOpacity: 98,
    boxPosition: 'bottom',
    pageColor: '#14265c',
    choices: 'row',
    words: 'typed',
    effects: false,
  },
  horror: {
    description: 'a worn video tape: no box, typewritten words and scratched red names',
    layout: 'stage',
    textFont: 'special-elite',
    titleFont: 'rock-salt',
    accent: '#ff4336',
    second: '#7a0f0a',
    boxColor: '#000000',
    textColor: '#dfe3cf',
    boxOpacity: 88,
    boxPosition: 'bottom',
    pageColor: '#060807',
    choices: 'list',
    words: 'typed',
    effects: true,
  },
  cyberpunk: {
    description: 'a cut-off display panel, neon yellow and cyan, a title that glitches',
    layout: 'stage',
    textFont: 'chakra-petch',
    titleFont: 'orbitron',
    accent: '#ffe600',
    second: '#00f0ff',
    boxColor: '#05031c',
    textColor: '#e9fbff',
    boxOpacity: 93,
    boxPosition: 'bottom',
    pageColor: '#050312',
    choices: 'row',
    words: 'typed',
    effects: true,
  },
  noir: {
    description: 'black, white and one red, a tilted card beside the speaker, huge titles',
    layout: 'stage',
    textFont: 'courier-prime',
    titleFont: 'anton',
    accent: '#d3121f',
    second: '#000000',
    boxColor: '#ffffff',
    textColor: '#000000',
    boxOpacity: 100,
    boxPosition: 'side',
    pageColor: '#0b0b0b',
    choices: 'list',
    words: 'typed',
    effects: true,
  },
  pixel: {
    description: 'an old console game, with pixel letters and double-bordered windows',
    layout: 'stage',
    textFont: 'vt323',
    titleFont: 'press-start-2p',
    accent: '#ffe27a',
    second: '#c42430',
    boxColor: '#1a2f8a',
    textColor: '#ffffff',
    boxOpacity: 100,
    boxPosition: 'bottom',
    pageColor: '#10204f',
    choices: 'screen',
    words: 'typed',
    effects: true,
  },
  comic: {
    description: 'a comic book: speech balloons that point at the speaker, loud lettering',
    layout: 'stage',
    textFont: 'comic-neue',
    titleFont: 'bangers',
    accent: '#ffd21f',
    second: '#e01f1f',
    boxColor: '#ffffff',
    textColor: '#000000',
    boxOpacity: 100,
    boxPosition: 'top',
    pageColor: '#36b6f5',
    choices: 'screen',
    words: 'whole',
    effects: true,
  },
  chat: {
    description: 'messages on a phone, with the reader’s own on the right',
    layout: 'scroll',
    textFont: 'nunito',
    titleFont: 'nunito',
    accent: '#6a48f2',
    second: '#ffc4e1',
    boxColor: '#ececf3',
    textColor: '#17171f',
    boxOpacity: 100,
    boxPosition: 'bottom',
    pageColor: '#cfd6ff',
    choices: 'list',
    words: 'whole',
    effects: false,
  },
};

/** What an author has set; empty or null where the theme decides. */
export interface NovelLook {
  theme: NovelTheme;
  layout: NovelLayout | '';
  textFont: NovelFont | '';
  titleFont: NovelFont | '';
  accent: string;
  second: string;
  boxColor: string;
  textColor: string;
  boxOpacity: number | null;
  boxPosition: NovelBoxPosition | '';
  pageColor: string;
  choices: NovelChoiceStyle | '';
  words: NovelWordStyle | '';
  /** Off for an author, or readers, who find them too much. */
  effects: boolean;
}

export const LOOK_COLORS = ['accent', 'second', 'boxColor', 'textColor', 'pageColor'] as const;
export type LookColor = (typeof LOOK_COLORS)[number];

/** Settings that are one of a few values, and those values. */
export const LOOK_OPTIONS = {
  layout: NOVEL_LAYOUTS,
  textFont: NOVEL_FONT_IDS,
  titleFont: NOVEL_FONT_IDS,
  boxPosition: NOVEL_BOX_POSITIONS,
  choices: NOVEL_CHOICE_STYLES,
  words: NOVEL_WORD_STYLES,
} as const;
export type LookOption = keyof typeof LOOK_OPTIONS;

/** `theme` exactly as it comes. */
export function createNovelLook(theme: NovelTheme = 'plain'): NovelLook {
  return {
    theme,
    layout: '',
    textFont: '',
    titleFont: '',
    accent: '',
    second: '',
    boxColor: '',
    textColor: '',
    boxOpacity: null,
    boxPosition: '',
    pageColor: '',
    choices: '',
    words: '',
    effects: true,
  };
}

function known<T extends string>(value: unknown, options: readonly T[]): T | '' {
  return options.includes(value as T) ? (value as T) : '';
}

export function isPercentage(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value <= 100;
}

/** Read a look from anything, leaving to the theme what is not valid. */
export function readNovelLook(raw: Record<string, unknown>): NovelLook {
  const look = createNovelLook(known(raw['theme'], NOVEL_THEMES) || 'plain');
  const color = (key: LookColor) => (isHexColor(raw[key]) ? raw[key] : '');
  return {
    ...look,
    layout: known(raw['layout'], NOVEL_LAYOUTS),
    textFont: known(raw['textFont'], NOVEL_FONT_IDS),
    titleFont: known(raw['titleFont'], NOVEL_FONT_IDS),
    accent: color('accent'),
    second: color('second'),
    boxColor: color('boxColor'),
    textColor: color('textColor'),
    boxOpacity: isPercentage(raw['boxOpacity']) ? Math.round(raw['boxOpacity']) : null,
    boxPosition: known(raw['boxPosition'], NOVEL_BOX_POSITIONS),
    pageColor: color('pageColor'),
    choices: known(raw['choices'], NOVEL_CHOICE_STYLES),
    words: known(raw['words'], NOVEL_WORD_STYLES),
    effects: raw['effects'] !== false,
  };
}

/** The author's settings where there are any, and else the theme's. */
export function designOf(look: NovelLook): NovelDesign {
  const theme = NOVEL_THEME_DESIGNS[look.theme];
  const boxColor = look.boxColor || theme.boxColor;
  // Words follow a new colour of the box when the theme's would vanish on it.
  const ownInk = isReadable(theme.textColor, boxColor) ? theme.textColor : inkOn(boxColor);
  return {
    theme: look.theme,
    layout: look.layout || theme.layout,
    textFont: look.textFont || theme.textFont,
    titleFont: look.titleFont || theme.titleFont,
    accent: look.accent || theme.accent,
    second: look.second || theme.second,
    boxColor,
    textColor: look.textColor || ownInk,
    boxOpacity: look.boxOpacity ?? theme.boxOpacity,
    boxPosition: look.boxPosition || theme.boxPosition,
    pageColor: look.pageColor || theme.pageColor,
    choices: look.choices || theme.choices,
    words: look.words || theme.words,
    effects: look.effects && theme.effects,
  };
}

/** One file of a typeface: `nunito-latin-400`. */
export interface NovelFontFile {
  font: NovelFont;
  subset: 'latin' | 'latin-ext';
  weight: 400 | 700;
}

/** The typefaces `design` uses, in the files they come in. */
export function fontFilesOf(design: NovelDesign, extended: boolean): NovelFontFile[] {
  const wanted = (font: NovelFont, weights: readonly (400 | 700)[]): NovelFontFile[] => {
    const subsets: NovelFontFile['subset'][] =
      extended && NOVEL_FONTS[font].extended ? ['latin', 'latin-ext'] : ['latin'];
    return subsets.flatMap((subset) => weights.map((weight) => ({ font, subset, weight })));
  };
  const { textFont, titleFont } = design;
  const words = wanted(textFont, NOVEL_FONTS[textFont].weights);
  if (titleFont === textFont) return words;
  // Titles come in the boldest weight only.
  return [...words, ...wanted(titleFont, NOVEL_FONTS[titleFont].weights.slice(-1))];
}
