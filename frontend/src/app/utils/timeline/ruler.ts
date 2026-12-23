/**
 * The timeline ruler: which units to label at a zoom level, where their marks
 * go, and how dragged dates snap to them.
 *
 * Works for any calendar. Positions come from {@link unitStartTick}, so they
 * follow units of irregular length.
 */
import {
  absoluteToTimePoint,
  type TimeSystem,
  unitLengthInTicks,
  unitMaxValueFor,
  unitMinValue,
  unitStartTick,
} from '@models/time-system';

import {
  firstTick,
  type TickRange,
  tickToX,
  type TimelineViewport,
  visibleRange,
} from './viewport';

/** Marks every `stride`-th value of unit `level`. */
export interface RulerStep {
  readonly level: number;
  readonly stride: number;
}

export interface RulerMark {
  readonly tick: bigint;
  readonly x: number;
  /** Empty for a tick line with no label. */
  readonly label: string;
}

/** One unit above the labelled ones (the year over a row of months). */
export interface RulerSpan {
  readonly tick: bigint;
  readonly x: number;
  readonly width: number;
  readonly label: string;
}

export interface TimelineRuler {
  readonly marks: readonly RulerMark[];
  /** Unlabelled ticks between the marks. */
  readonly minor: readonly RulerMark[];
  /** The enclosing units; empty when the marks are already the top unit. */
  readonly spans: readonly RulerSpan[];
}

/** Narrowest gap between two labelled marks, in pixels. */
const MIN_LABEL_PX = 72;
/** Narrowest gap between two tick lines, in pixels. */
const MIN_TICK_PX = 9;
/** Most marks one pass produces (a guard against a degenerate calendar). */
const MAX_MARKS = 600;

const ROUND_STRIDES = [5, 10, 20, 25, 50, 100, 200, 250, 500];
/** Divisors are looked for up to here (and their counterparts above it). */
const MAX_DIVISOR = 1000;

/**
 * The finest step whose marks are at least `minPx` apart at `scale` pixels
 * per tick.
 */
export function chooseStep(
  system: TimeSystem,
  scale: number,
  minPx: number
): RulerStep {
  for (let level = system.unitLabels.length - 1; level > 0; level--) {
    const unitPx = Number(unitLengthInTicks(system, level)) * scale;
    const stride = strides(system.subdivisions[level - 1]).find(
      candidate => unitPx * candidate >= minPx
    );
    if (stride !== undefined) return { level, stride };
  }
  const topPx = Number(unitLengthInTicks(system, 0)) * scale;
  return { level: 0, stride: niceCeil(minPx / topPx) };
}

/**
 * Steps that divide `count` evenly or land on round numbers, ascending, up to
 * half of it. A calendar can put any number of units in one, so this must not
 * try them all.
 */
function strides(count: number): number[] {
  const found = new Set([1, ...ROUND_STRIDES]);
  for (let i = 2; i <= MAX_DIVISOR && i * i <= count; i++) {
    if (count % i === 0) found.add(i).add(count / i);
  }
  return [...found]
    .filter(stride => stride === 1 || stride <= count / 2)
    .sort((a, b) => a - b);
}

/** The step dragged dates snap to: the smallest one that is easy to hit. */
export function snapStep(system: TimeSystem, scale: number): RulerStep {
  return chooseStep(system, scale, MIN_TICK_PX);
}

/** Build the ruler for what is visible in `width` pixels. */
export function buildRuler(
  view: TimelineViewport,
  width: number,
  system: TimeSystem
): TimelineRuler {
  if (width <= 0) return { marks: [], minor: [], spans: [] };
  const labelStep = chooseStep(system, view.scale, MIN_LABEL_PX);
  const tickStep = chooseStep(system, view.scale, MIN_TICK_PX);
  const marks = stepTicks(view, width, system, labelStep).map(tick => ({
    tick,
    x: tickToX(tick, view),
    label: unitLabelAt(tick, system, labelStep.level),
  }));
  const labelled = new Set(marks.map(mark => mark.tick));
  const minor = stepTicks(view, width, system, tickStep)
    .filter(tick => !labelled.has(tick))
    .map(tick => ({ tick, x: tickToX(tick, view), label: '' }));
  const spans =
    labelStep.level > 0
      ? enclosingSpans(view, width, system, labelStep.level - 1)
      : [];
  return { marks, minor, spans };
}

/** The visible ticks that are dates: from the calendar's first one on. */
function visibleDates(
  view: TimelineViewport,
  width: number,
  system: TimeSystem
): TickRange {
  const { start, end } = visibleRange(view, width);
  const first = firstTick(system);
  return { start: start < first ? first : start, end };
}

function enclosingSpans(
  view: TimelineViewport,
  width: number,
  system: TimeSystem,
  level: number
): RulerSpan[] {
  const range = visibleDates(view, width, system);
  const spans: RulerSpan[] = [];
  let prefix = prefixAt(range.start, system, level);
  let start = unitStartTick(system, prefix);
  while (start < range.end && spans.length < MAX_MARKS) {
    const next = nextPrefix(prefix, system);
    const end = unitStartTick(system, next);
    const x = tickToX(start, view);
    spans.push({
      tick: start,
      x,
      width: tickToX(end, view) - x,
      label: prefix
        .map((value, i) => unitValueLabel(system, i, value))
        .join(' · '),
    });
    prefix = next;
    start = end;
  }
  return spans;
}

/** Ticks of the marks of `step` that are visible, ascending. */
function stepTicks(
  view: TimelineViewport,
  width: number,
  system: TimeSystem,
  step: RulerStep
): bigint[] {
  const range = visibleDates(view, width, system);
  return step.level === 0
    ? topUnitTicks(range, system, BigInt(step.stride))
    : smallerUnitTicks(range, system, step);
}

/** Marks on every `stride`th value of the calendar's biggest unit. */
function topUnitTicks(
  range: TickRange,
  system: TimeSystem,
  stride: bigint
): bigint[] {
  const ticks: bigint[] = [];
  let value = topValueAt(range.start, system);
  value -= ((value % stride) + stride) % stride;
  while (ticks.length < MAX_MARKS) {
    const tick = unitStartTick(system, [value.toString()]);
    if (tick >= range.end) break;
    if (tick >= firstTick(system)) ticks.push(tick);
    value += stride;
  }
  return ticks;
}

/** Marks on a smaller unit, which starts again inside each bigger one. */
function smallerUnitTicks(
  range: TickRange,
  system: TimeSystem,
  step: RulerStep
): bigint[] {
  const ticks: bigint[] = [];
  let parent = prefixAt(range.start, system, step.level - 1);
  let from = valueAt(range.start, system, step.level);
  while (ticks.length < MAX_MARKS) {
    if (unitStartTick(system, parent) >= range.end) break;
    const to = from + step.stride * MAX_MARKS;
    for (const value of stepValues(system, step, parent, from, to)) {
      const tick = unitStartTick(system, [...parent, String(value)]);
      if (tick >= range.start && tick < range.end) ticks.push(tick);
    }
    parent = nextPrefix(parent, system);
    from = unitMinValue(system, step.level);
  }
  return ticks;
}

/**
 * Values of unit `step.level` inside `parent` that get a mark. Strides of 5
 * and 10 land on round numbers (1, 5, 10, 15…); others count on from the
 * first value (months 1, 4, 7, 10). Only the first value and those between
 * `from` and `to` are listed: a unit can hold a billion.
 */
function stepValues(
  system: TimeSystem,
  step: RulerStep,
  parent: readonly string[],
  from: number,
  to: number
): number[] {
  const { level, stride } = step;
  const min = unitMinValue(system, level);
  const max = unitMaxValueFor(system, level, parent[level - 1]) ?? min;
  const round = stride % 5 === 0;
  const values = [min];
  const first = round ? (Math.floor(min / stride) + 1) * stride : min + stride;
  const skipped = Math.max(0, Math.floor((from - first) / stride));
  const last = Math.min(max, to);
  // Counted, because adding a stride to a huge number can leave it unchanged.
  const count = Math.floor((last - first) / stride) - skipped + 1;
  for (let i = 0; i < count; i++) {
    const value = first + (skipped + i) * stride;
    // Leave out a mark that would crowd its neighbours.
    if (value - min < stride * 0.6 || max + 1 - value < stride * 0.6) continue;
    values.push(value);
  }
  return values;
}

/**
 * The start of the `step` interval that contains `tick`, or the calendar's
 * first date for a tick before it.
 */
export function floorToStep(
  tick: bigint,
  system: TimeSystem,
  step: RulerStep
): bigint {
  return intervalAt(tick, system, step).start;
}

/** The start of the `step` interval after the one that contains `tick`. */
export function nextStep(
  tick: bigint,
  system: TimeSystem,
  step: RulerStep
): bigint {
  return intervalAt(tick, system, step).end;
}

/** The `step` boundary closest to `tick`. */
export function roundToStep(
  tick: bigint,
  system: TimeSystem,
  step: RulerStep
): bigint {
  const { start, end } = intervalAt(tick, system, step);
  return tick - start < end - tick ? start : end;
}

function intervalAt(
  at: bigint,
  system: TimeSystem,
  step: RulerStep
): TickRange {
  const earliest = firstTick(system);
  const tick = at < earliest ? earliest : at;
  if (step.level === 0) {
    const stride = BigInt(step.stride);
    let value = topValueAt(tick, system);
    value -= ((value % stride) + stride) % stride;
    const start = unitStartTick(system, [value.toString()]);
    return {
      start: start < earliest ? earliest : start,
      end: unitStartTick(system, [(value + stride).toString()]),
    };
  }
  const parent = prefixAt(tick, system, step.level - 1);
  const value = valueAt(tick, system, step.level);
  const reach = step.stride * 3;
  const starts = stepValues(
    system,
    step,
    parent,
    value - reach,
    value + reach
  ).map(v => unitStartTick(system, [...parent, String(v)]));
  const index = starts.filter(start => start <= tick).length - 1;
  return {
    start: starts[Math.max(0, index)],
    end: starts[index + 1] ?? unitStartTick(system, nextPrefix(parent, system)),
  };
}

/** Values of units 0 to `level` at `tick`. */
export function prefixAt(
  tick: bigint,
  system: TimeSystem,
  level: number
): string[] {
  return absoluteToTimePoint(tick, system).units.slice(0, level + 1);
}

/** The unit after the one `prefix` names, carrying into its parents. */
export function nextPrefix(
  prefix: readonly string[],
  system: TimeSystem
): string[] {
  return stepPrefix(prefix, system, 1);
}

/** The unit before the one `prefix` names, borrowing from its parents. */
export function previousPrefix(
  prefix: readonly string[],
  system: TimeSystem
): string[] {
  return stepPrefix(prefix, system, -1);
}

function stepPrefix(
  prefix: readonly string[],
  system: TimeSystem,
  delta: 1 | -1
): string[] {
  const level = prefix.length - 1;
  if (level === 0) return [(BigInt(prefix[0]) + BigInt(delta)).toString()];
  const parent = prefix.slice(0, level);
  const value = Number(prefix[level]) + delta;
  const min = unitMinValue(system, level);
  if (value < min) {
    const before = stepPrefix(parent, system, -1);
    const last = unitMaxValueFor(system, level, before[level - 1]) ?? min;
    return [...before, String(last)];
  }
  const max = unitMaxValueFor(system, level, parent[level - 1]);
  if (max !== null && value > max) {
    return [...stepPrefix(parent, system, 1), String(min)];
  }
  return [...parent, String(value)];
}

function valueAt(tick: bigint, system: TimeSystem, level: number): number {
  return Number(absoluteToTimePoint(tick, system).units[level]);
}

function topValueAt(tick: bigint, system: TimeSystem): bigint {
  return BigInt(absoluteToTimePoint(tick, system).units[0]);
}

function unitLabelAt(tick: bigint, system: TimeSystem, level: number): string {
  return unitValueLabel(
    system,
    level,
    absoluteToTimePoint(tick, system).units[level]
  );
}

/**
 * Short label for one value of a unit: its alias (`Mar`), else the value as
 * the calendar's own format writes it (`C1198` for `C{u0} M{u1}`), else the
 * bare value for years and the smallest unit, or `Moon 5`.
 */
export function unitValueLabel(
  system: TimeSystem,
  level: number,
  value: string
): string {
  const alias = system.unitAliases?.[level]?.[value];
  if (alias) return alias;
  const prefix = formatPrefix(system, level);
  if (prefix) return `${prefix}${value}`;
  if (level === 0 || level === system.unitLabels.length - 1) return value;
  return `${system.unitLabels[level]} ${value}`;
}

/** Letters the display format puts right before unit `level`. */
function formatPrefix(system: TimeSystem, level: number): string {
  const at = system.format.search(new RegExp(String.raw`\{[ua]${level}\}`));
  if (at <= 0) return '';
  return (
    system.format
      .slice(0, at)
      .split(/[^\p{L}+#]/u)
      .at(-1) ?? ''
  );
}

function niceCeil(value: number): number {
  if (!Number.isFinite(value) || value <= 1) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(value)));
  for (const multiplier of [1, 2, 5]) {
    if (multiplier * pow >= value) return multiplier * pow;
  }
  return 10 * pow;
}
