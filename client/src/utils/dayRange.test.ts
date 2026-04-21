import { describe, it, expect } from 'vitest';
import {
  dateToDayNumber,
  dayNumberToDate,
  expandRange,
  formatDayList,
  clampEventDay,
  formatDayOptionLabel,
  DEPARTURE_DATE,
  RETURN_DATE,
  TRIP_FIRST_DAY,
  TRIP_LAST_DAY,
} from './dayRange';

describe('constants', () => {
  it('trip anchors', () => {
    expect(DEPARTURE_DATE).toBe('2026-11-20');
    expect(RETURN_DATE).toBe('2026-12-15');
    expect(TRIP_FIRST_DAY).toBe(1);
    expect(TRIP_LAST_DAY).toBe(26);
  });
  it('TRIP_LAST_DAY matches RETURN_DATE', () => {
    expect(dateToDayNumber(RETURN_DATE)).toBe(TRIP_LAST_DAY);
  });
  it('TRIP_FIRST_DAY matches DEPARTURE_DATE', () => {
    expect(dateToDayNumber(DEPARTURE_DATE)).toBe(TRIP_FIRST_DAY);
  });
});

describe('dateToDayNumber', () => {
  it('departure → 1', () => {
    expect(dateToDayNumber('2026-11-20')).toBe(1);
  });
  it('return → 26', () => {
    expect(dateToDayNumber('2026-12-15')).toBe(26);
  });
  it('Dec 10 → 21', () => {
    expect(dateToDayNumber('2026-12-10')).toBe(21);
  });
  it('before departure throws', () => {
    expect(() => dateToDayNumber('2026-11-19')).toThrow(/before trip/i);
  });
  it('after return throws', () => {
    expect(() => dateToDayNumber('2026-12-16')).toThrow(/after trip/i);
  });
  it('invalid date string throws', () => {
    expect(() => dateToDayNumber('not-a-date')).toThrow(/invalid date/i);
  });
  it('invalid calendar date (Feb 30) throws', () => {
    expect(() => dateToDayNumber('2026-02-30')).toThrow(/invalid date/i);
  });
  it('invalid calendar date (Nov 31 would wrap to Dec 1) throws', () => {
    expect(() => dateToDayNumber('2026-11-31')).toThrow(/invalid date/i);
  });
  it('invalid calendar date (month 13) throws', () => {
    expect(() => dateToDayNumber('2026-13-01')).toThrow(/invalid date/i);
  });
});

describe('dayNumberToDate', () => {
  it('1 → departure', () => {
    expect(dayNumberToDate(1)).toBe('2026-11-20');
  });
  it('21 → 2026-12-10', () => {
    expect(dayNumberToDate(21)).toBe('2026-12-10');
  });
  it('26 → return', () => {
    expect(dayNumberToDate(26)).toBe('2026-12-15');
  });
  it('0 throws', () => {
    expect(() => dayNumberToDate(0)).toThrow(/out of range/i);
  });
  it('27 throws', () => {
    expect(() => dayNumberToDate(27)).toThrow(/out of range/i);
  });
});

describe('dateToDayNumber ↔ dayNumberToDate round-trip', () => {
  it('every day in the trip round-trips', () => {
    for (let d = 1; d <= 26; d++) {
      expect(dateToDayNumber(dayNumberToDate(d))).toBe(d);
    }
  });
});

describe('expandRange', () => {
  it('single day', () => {
    expect(expandRange('2026-12-10', '2026-12-10')).toEqual([21]);
  });
  it('three days', () => {
    expect(expandRange('2026-12-10', '2026-12-12')).toEqual([21, 22, 23]);
  });
  it('full trip', () => {
    const full = expandRange('2026-11-20', '2026-12-15');
    expect(full).toHaveLength(26);
    expect(full[0]).toBe(1);
    expect(full[25]).toBe(26);
  });
  it('inverted throws', () => {
    expect(() => expandRange('2026-12-12', '2026-12-10')).toThrow(/before start/i);
  });
  it('start before trip throws', () => {
    expect(() => expandRange('2026-11-19', '2026-12-10')).toThrow(/before trip/i);
  });
  it('end after trip throws', () => {
    expect(() => expandRange('2026-12-10', '2026-12-16')).toThrow(/after trip/i);
  });
});

describe('formatDayList', () => {
  it('empty', () => {
    expect(formatDayList([])).toBe('');
  });
  it('single', () => {
    expect(formatDayList([21])).toBe('Day 21');
  });
  it('contiguous', () => {
    expect(formatDayList([21, 22, 23])).toBe('Day 21 → Day 23');
  });
  it('two contiguous', () => {
    expect(formatDayList([21, 22])).toBe('Day 21 → Day 22');
  });
  it('non-contiguous pair', () => {
    expect(formatDayList([21, 23])).toBe('Day 21, Day 23');
  });
  it('mixed runs', () => {
    expect(formatDayList([21, 22, 25])).toBe('Day 21 → Day 22, Day 25');
  });
  it('input is sorted and deduped', () => {
    expect(formatDayList([23, 21, 22, 21])).toBe('Day 21 → Day 23');
  });
});

describe('clampEventDay', () => {
  it('inside range stays', () => {
    expect(clampEventDay(22, [21, 22, 23])).toBe(22);
  });
  it('below range clamps to min', () => {
    expect(clampEventDay(19, [21, 22, 23])).toBe(21);
  });
  it('above range clamps to max', () => {
    expect(clampEventDay(30, [21, 22, 23])).toBe(23);
  });
  it('empty range throws', () => {
    expect(() => clampEventDay(22, [])).toThrow(/empty/i);
  });
});

describe('formatDayOptionLabel', () => {
  it('renders "Day 21 · Dec 10"', () => {
    expect(formatDayOptionLabel(21)).toBe('Day 21 · Dec 10');
  });
  it('renders "Day 1 · Nov 20" (departure)', () => {
    expect(formatDayOptionLabel(1)).toBe('Day 1 · Nov 20');
  });
  it('renders "Day 26 · Dec 15" (return)', () => {
    expect(formatDayOptionLabel(26)).toBe('Day 26 · Dec 15');
  });
  it('throws on day out of range', () => {
    expect(() => formatDayOptionLabel(0)).toThrow(/out of range/i);
  });
});
