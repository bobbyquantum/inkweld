/**
 * Reads CSS colours. The browser stops drawing a layer at a gradient with a
 * colour that is none, and what draws for agents (resvg) takes the newer
 * notations for black. So what counts as a colour is settled here. Pure.
 */

const COLOR_NAMES: ReadonlySet<string> = new Set(
  (
    'transparent aliceblue antiquewhite aqua aquamarine azure beige bisque ' +
    'black blanchedalmond blue blueviolet brown burlywood cadetblue ' +
    'chartreuse chocolate coral cornflowerblue cornsilk crimson cyan ' +
    'darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki ' +
    'darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon ' +
    'darkseagreen darkslateblue darkslategray darkslategrey darkturquoise ' +
    'darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick ' +
    'floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod ' +
    'gray green greenyellow grey honeydew hotpink indianred indigo ivory ' +
    'khaki lavender lavenderblush lawngreen lemonchiffon lightblue ' +
    'lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen ' +
    'lightgrey lightpink lightsalmon lightseagreen lightskyblue ' +
    'lightslategray lightslategrey lightsteelblue lightyellow lime ' +
    'limegreen linen magenta maroon mediumaquamarine mediumblue ' +
    'mediumorchid mediumpurple mediumseagreen mediumslateblue ' +
    'mediumspringgreen mediumturquoise mediumvioletred midnightblue ' +
    'mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab ' +
    'orange orangered orchid palegoldenrod palegreen paleturquoise ' +
    'palevioletred papayawhip peachpuff peru pink plum powderblue purple ' +
    'rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown ' +
    'seagreen seashell sienna silver skyblue slateblue slategray slategrey ' +
    'snow springgreen steelblue tan teal thistle tomato turquoise violet ' +
    'wheat white whitesmoke yellow yellowgreen'
  ).split(' '),
);

/** Degrees in each unit of an angle. A number without one is in degrees too. */
export const DEGREES: Readonly<Record<string, number>> = {
  '': 1,
  deg: 1,
  grad: 0.9,
  rad: 180 / Math.PI,
  turn: 360,
};

/** Read a number in one of these units, or null for anything else. */
export function readCssNumber(
  text: string,
  units: Readonly<Record<string, number>>,
): number | null {
  const match = /^([-+]?[\d.]+)([a-z%]*)$/i.exec(text);
  const unit = match?.[2].toLowerCase() ?? '';
  const value = match && Object.hasOwn(units, unit) ? units[unit] : Number.NaN;
  const read = Number(match?.[1]) * value;
  return Number.isFinite(read) ? read : null;
}

type Channels = [number, number, number];

/**
 * What 100% stands for in each channel of a notation. Null marks a hue, which
 * is an angle instead.
 */
const FULL_CHANNELS: Readonly<Record<string, (number | null)[]>> = {
  rgb: [255, 255, 255],
  hsl: [null, 100, 100],
  hwb: [null, 100, 100],
  lab: [100, 125, 125],
  lch: [100, 150, null],
  oklab: [1, 0.4, 0.4],
  oklch: [1, 0.4, null],
};

function hslToRgb([hue, saturation, lightness]: Channels): Channels {
  const light = lightness / 100;
  const reach = (saturation / 100) * Math.min(light, 1 - light);
  const channel = (n: number): number => {
    const k = (((n + hue / 30) % 12) + 12) % 12;
    return light - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [channel(0), channel(8), channel(4)];
}

function hwbToRgb([hue, whiteness, blackness]: Channels): Channels {
  const sum = Math.max((whiteness + blackness) / 100, 1);
  const white = whiteness / 100 / sum;
  const black = blackness / 100 / sum;
  return hslToRgb([hue, 100, 50]).map(
    (part) => part * (1 - white - black) + white,
  ) as Channels;
}

const times = (rows: Channels[], [a, b, c]: Channels): Channels =>
  rows.map((row) => row[0] * a + row[1] * b + row[2] * c) as Channels;

/** From the light itself to the numbers a screen takes for it. */
const encoded = (light: Channels): Channels =>
  light.map((part) =>
    part <= 0.0031308 ? 12.92 * part : 1.055 * part ** (1 / 2.4) - 0.055,
  ) as Channels;

// The numbers below are those of the CSS Color specification.
const XYZ_TO_LIGHT: Channels[] = [
  [3.1341359569958707, -1.6173863321612538, -0.4906619460083532],
  [-0.978795502912089, 1.916254567259524, 0.03344273116131949],
  [0.07195537988411677, -0.2289768264158322, 1.405386058324125],
];
const WHITE: Channels = [0.9642956764295677, 1, 0.8251046025104602];

function labToRgb([lightness, a, b]: Channels): Channels {
  const y = (lightness + 16) / 116;
  const xyz = [y + a / 500, y, y - b / 200].map((part, i) => {
    const cube = part ** 3;
    const linear = (116 * part - 16) / (24389 / 27);
    return (cube > 216 / 24389 ? cube : linear) * WHITE[i];
  }) as Channels;
  return encoded(times(XYZ_TO_LIGHT, xyz));
}

const OKLAB_TO_CONES: Channels[] = [
  [1, 0.3963377773761749, 0.2158037573099136],
  [1, -0.1055613458156586, -0.0638541728258133],
  [1, -0.0894841775298119, -1.2914855480194092],
];
const CONES_TO_LIGHT: Channels[] = [
  [4.0767416360759574, -3.3077115392580616, 0.2309699031821044],
  [-1.2684379732850317, 2.6097573492876887, -0.3413193760026573],
  [-0.0041960761386756, -0.7034186179359362, 1.7076146940746117],
];

function oklabToRgb(lab: Channels): Channels {
  const cones = times(OKLAB_TO_CONES, lab).map((part) => part ** 3);
  return encoded(times(CONES_TO_LIGHT, cones as Channels));
}

/** From a hue and how far it is from grey to the two axes these span. */
function fromHue([lightness, chroma, hue]: Channels): Channels {
  const angle = (hue * Math.PI) / 180;
  return [lightness, chroma * Math.cos(angle), chroma * Math.sin(angle)];
}

/** Red, green and blue, from 0 to 1. Outside of that a screen can't show it. */
const TO_RGB: Readonly<Record<string, (channels: Channels) => Channels>> = {
  rgb: (channels) => channels.map((part) => part / 255) as Channels,
  hsl: hslToRgb,
  hwb: hwbToRgb,
  lab: labToRgb,
  lch: (channels) => labToRgb(fromHue(channels)),
  oklab: oklabToRgb,
  oklch: (channels) => oklabToRgb(fromHue(channels)),
};

/** How many of its three channels may be percentages, in the old notation. */
const PERCENTAGES: Readonly<Record<string, number[]>> = {
  rgb: [0, 3],
  hsl: [2],
};

/** What stands between the commas of the old notation, which few have. */
function splitOldNotation(name: string, body: string): string[] | null {
  const parts = body.split(',').map((part) => part.trim());
  if (parts.length < 3 || parts.length > 4 || parts.includes('none'))
    return null;
  const percentages = parts.slice(0, 3).filter((part) => part.endsWith('%'));
  return PERCENTAGES[name]?.includes(percentages.length) ? parts : null;
}

/** The channels of the new notation, and the alpha behind its slash. */
function splitNewNotation(body: string): string[] | null {
  const [channels, ...alpha] = body.split('/').map((part) => part.trim());
  const parts = channels.split(/\s+/);
  return parts.length === 3 && alpha.length < 2 ? [...parts, ...alpha] : null;
}

function readChannel(text: string, full: number | null): number {
  if (text === 'none') return 0;
  const units = full === null ? DEGREES : { '': 1, '%': full / 100 };
  return readCssNumber(text, units) ?? Number.NaN;
}

const between = (value: number, max: number): number =>
  Math.min(Math.max(value, 0), max);

/** Red, green, blue (0 to 255) and alpha (0 to 1) of a colour like `rgb(…)`. */
function readColorFunction(text: string): number[] | null {
  const match = /^([a-z]+)\(([^()]*)\)$/.exec(text);
  if (!match) return null;
  const name = match[1].replace(/^(rgb|hsl)a$/, '$1');
  if (!Object.hasOwn(FULL_CHANNELS, name)) return null;
  const parts = match[2].includes(',')
    ? splitOldNotation(name, match[2])
    : splitNewNotation(match[2]);
  if (!parts) return null;

  const full = FULL_CHANNELS[name];
  const [first, second, third, alpha] = parts.map((part, i) =>
    readChannel(part, i < 3 ? full[i] : 1),
  );
  const rgb = TO_RGB[name]([first, second, third]).map((part) =>
    Math.round(between(part, 1) * 255),
  );
  const color = [...rgb, between(alpha ?? 1, 1)];
  return color.every((part) => Number.isFinite(part)) ? color : null;
}

const normalized = (text: string): string => text.trim().toLowerCase();

const isHexColor = (text: string): boolean =>
  /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.test(text);

/**
 * Whether a text is a CSS colour that looks the same wherever it is drawn.
 * Those that depend on the page, such as `currentcolor`, are not.
 */
export function isCssColor(text: string): boolean {
  const color = normalized(text);
  return (
    COLOR_NAMES.has(color) ||
    isHexColor(color) ||
    readColorFunction(color) !== null
  );
}

/** Whether a text is a CSS colour that nothing shows through. */
export function isOpaqueColor(text: string): boolean {
  const color = normalized(text);
  if (isHexColor(color)) {
    const digits = color.length - 1;
    // Four digits or eight, of which the last quarter is the alpha
    const alpha = digits % 4 === 0 ? color.slice(1 + (digits * 3) / 4) : 'f';
    return /^f+$/.test(alpha);
  }
  if (COLOR_NAMES.has(color)) return color !== 'transparent';
  return readColorFunction(color)?.[3] === 1;
}

/**
 * The same colour in a notation that programs know which don't follow every
 * change of CSS. What is no colour stays as it is.
 */
export function plainColor(text: string): string {
  const color = normalized(text);
  // The one name that is younger than SVG
  if (color === 'rebeccapurple') return '#663399';
  const read = readColorFunction(color);
  if (!read) return text;
  if (read[3] < 1) return `rgba(${read.join(', ')})`;
  const digits = read.slice(0, 3).map((part) => part.toString(16));
  return `#${digits.map((pair) => pair.padStart(2, '0')).join('')}`;
}
