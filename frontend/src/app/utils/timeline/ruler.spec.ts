import {
  FANTASY_LUNAR_SYSTEM,
  GREGORIAN_SYSTEM,
  ISO_YEAR_SYSTEM,
  RELATIVE_YEARS_SYSTEM,
  STARDATE_SYSTEM,
  timePointToAbsolute,
  type TimeSystem,
  unitStartTick,
} from '@models/time-system';
import { describe, expect, it } from 'vitest';

import {
  buildRuler,
  chooseStep,
  floorToStep,
  nextPrefix,
  nextStep,
  previousPrefix,
  roundToStep,
  unitValueLabel,
} from './ruler';
import { fitRange } from './viewport';

const day = (y: number, m: number, d: number): bigint =>
  timePointToAbsolute(
    { systemId: 'gregorian', units: [y, m, d].map(String) },
    GREGORIAN_SYSTEM
  );

/** Months of 30 days, except February (28) and October (40). */
const IRREGULAR: TimeSystem = {
  ...GREGORIAN_SYSTEM,
  unitSubdivisionOverrides: [undefined, { '2': 28, '10': 40 }, undefined],
};

function rulerFor(start: bigint, end: bigint, system = GREGORIAN_SYSTEM) {
  return buildRuler(fitRange({ start, end }, 1000), 1000, system);
}

describe('timeline ruler', () => {
  it('labels round years when zoomed far out, with no enclosing units', () => {
    const ruler = rulerFor(day(1000, 1, 1), day(1100, 1, 1));
    expect(ruler.marks.slice(0, 3).map(m => m.label)).toEqual([
      '1000',
      '1010',
      '1020',
    ]);
    expect(ruler.spans).toEqual([]);
    expect(ruler.minor.length).toBeGreaterThan(50);
  });

  it('labels months under their year at a middle zoom', () => {
    const ruler = rulerFor(day(1998, 1, 1), day(1999, 1, 1));
    expect(ruler.marks.slice(0, 3).map(m => m.label)).toEqual([
      'Jan',
      'Feb',
      'Mar',
    ]);
    expect(ruler.spans[0].label).toBe('1998');
  });

  it('labels days under their month when zoomed in', () => {
    const ruler = rulerFor(day(1998, 3, 1), day(1998, 3, 11));
    expect(ruler.marks.slice(0, 3).map(m => m.label)).toEqual(['1', '2', '3']);
    expect(ruler.spans[0].label).toBe('1998 · Mar');
  });

  it('uses round day numbers when every day does not fit', () => {
    const ruler = rulerFor(day(1998, 3, 1), day(1998, 5, 1));
    expect(ruler.marks.slice(0, 5).map(m => m.label)).toEqual([
      '1',
      '5',
      '10',
      '15',
      '20',
    ]);
  });

  it('keeps labelled marks at least 40 px apart at every zoom', () => {
    for (const system of [
      GREGORIAN_SYSTEM,
      IRREGULAR,
      FANTASY_LUNAR_SYSTEM,
      STARDATE_SYSTEM,
      ISO_YEAR_SYSTEM,
    ]) {
      for (let span = 8n; span < 10_000_000n; span *= 3n) {
        const { marks } = rulerFor(5000n, 5000n + span, system);
        expect(marks.length).toBeGreaterThan(0);
        for (let i = 1; i < marks.length; i++) {
          expect(marks[i].x - marks[i - 1].x).toBeGreaterThan(40);
        }
      }
    }
  });

  it('puts months of irregular length where they start', () => {
    const start = unitStartTick(IRREGULAR, ['5']);
    const ruler = rulerFor(start, unitStartTick(IRREGULAR, ['6']), IRREGULAR);
    const november = ruler.marks.find(m => m.label === 'Nov');
    expect(november?.tick).toBe(unitStartTick(IRREGULAR, ['5', '11']));
  });

  it("starts at the calendar's first date", () => {
    const ruler = rulerFor(-100n, 100n, RELATIVE_YEARS_SYSTEM);
    expect(ruler.marks[0].label).toBe('20');
    expect([...ruler.marks, ...ruler.minor].every(m => m.tick >= 1n)).toBe(
      true
    );
    const step = { level: 0, stride: 10 };
    expect(floorToStep(-40n, RELATIVE_YEARS_SYSTEM, step)).toBe(1n);
    expect(floorToStep(7n, RELATIVE_YEARS_SYSTEM, step)).toBe(1n);
    expect(roundToStep(7n, RELATIVE_YEARS_SYSTEM, step)).toBe(10n);
  });

  it('copes with a unit that holds a billion others', () => {
    const huge: TimeSystem = {
      ...FANTASY_LUNAR_SYSTEM,
      id: 'huge',
      unitLabels: ['Age', 'Beat'],
      subdivisions: [1_000_000_000],
      unitAliases: undefined,
      unitAllowZero: undefined,
      unitInputMode: undefined,
      unitSubdivisionOverrides: undefined,
      format: '{u0}-{u1}',
    };
    const start = unitStartTick(huge, ['5', '700000000']);
    const near = rulerFor(start, start + 20n, huge);
    expect(near.marks.length).toBeGreaterThan(3);
    expect(near.marks.length + near.minor.length).toBeLessThan(40);
    expect(floorToStep(start + 7n, huge, { level: 1, stride: 5 })).toBe(
      start + 5n
    );
    const far = rulerFor(
      unitStartTick(huge, ['1']),
      unitStartTick(huge, ['11']),
      huge
    );
    expect(far.marks.map(m => m.label)).toContain('5');
  });

  it('returns nothing without a width', () => {
    expect(
      buildRuler({ anchor: 0n, offset: 0, scale: 1 }, 0, GREGORIAN_SYSTEM).marks
    ).toEqual([]);
  });

  it('picks the finest step that has room', () => {
    expect(chooseStep(GREGORIAN_SYSTEM, 100, 72)).toEqual({
      level: 2,
      stride: 1,
    });
    expect(chooseStep(GREGORIAN_SYSTEM, 1, 72)).toEqual({
      level: 1,
      stride: 3,
    });
    expect(chooseStep(GREGORIAN_SYSTEM, 0.01, 72)).toEqual({
      level: 0,
      stride: 20,
    });
  });

  it('snaps down and to the closest boundary', () => {
    const month = { level: 1, stride: 1 };
    expect(floorToStep(day(1998, 3, 20), GREGORIAN_SYSTEM, month)).toBe(
      day(1998, 3, 1)
    );
    expect(roundToStep(day(1998, 3, 20), GREGORIAN_SYSTEM, month)).toBe(
      day(1998, 4, 1)
    );
    expect(roundToStep(day(1998, 12, 20), GREGORIAN_SYSTEM, month)).toBe(
      day(1999, 1, 1)
    );
    const decade = { level: 0, stride: 10 };
    expect(floorToStep(day(1998, 3, 20), GREGORIAN_SYSTEM, decade)).toBe(
      day(1990, 1, 1)
    );
  });

  it('steps through units and carries into parents', () => {
    expect(nextPrefix(['1998', '12', '30'], GREGORIAN_SYSTEM)).toEqual([
      '1999',
      '1',
      '1',
    ]);
    expect(previousPrefix(['5', '3', '1'], IRREGULAR)).toEqual([
      '5',
      '2',
      '28',
    ]);
    expect(previousPrefix(['0'], ISO_YEAR_SYSTEM)).toEqual(['-1']);
  });

  it('finds the next step past a huge month', () => {
    const huge: TimeSystem = {
      ...GREGORIAN_SYSTEM,
      id: 'huge',
      subdivisions: [12, 1],
      unitSubdivisionOverrides: [undefined, { '2': 1_000_000_000 }, undefined],
    };
    const start = unitStartTick(huge, ['1', '1']);
    const step = { level: 1, stride: 2 };
    expect(nextStep(start, huge, step)).toBe(unitStartTick(huge, ['1', '3']));
  });

  it('ends where values are too large to count up exactly', () => {
    const vast: TimeSystem = {
      ...RELATIVE_YEARS_SYSTEM,
      id: 'vast',
      unitLabels: ['Age', 'Moment'],
      subdivisions: [10 ** 18],
      format: '{u0} {u1}',
    };
    const start = unitStartTick(vast, ['1', '100000000000000000']);
    const view = fitRange({ start, end: start + 100n }, 800);
    expect(buildRuler(view, 800, vast)).toBeDefined();
  });

  it('labels values the way the calendar writes them', () => {
    const moonveil: TimeSystem = {
      ...FANTASY_LUNAR_SYSTEM,
      format: 'C{u0} M{u1} N{u2}',
    };
    expect(unitValueLabel(moonveil, 1, '5')).toBe('M5');
    expect(unitValueLabel(FANTASY_LUNAR_SYSTEM, 1, '5')).toBe('Moon 5');
    expect(unitValueLabel(GREGORIAN_SYSTEM, 1, '3')).toBe('Mar');
    expect(unitValueLabel(GREGORIAN_SYSTEM, 2, '9')).toBe('9');
  });
});
