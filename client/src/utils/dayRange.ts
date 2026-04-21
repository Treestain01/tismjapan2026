export const DEPARTURE_DATE = '2026-11-20';
export const RETURN_DATE = '2026-12-15';
export const TRIP_FIRST_DAY = 1;
export const TRIP_LAST_DAY = 26;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// Build a UTC-noon Date from YYYY-MM-DD. Throws if the string is malformed.
// UTC avoids daylight-savings and local-TZ drift across ±12h boundaries.
function parseDateUTC(dateStr: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) throw new Error(`Invalid date: ${dateStr}`);
  const [, y, m, d] = match;
  const iso = `${y}-${m}-${d}T12:00:00Z`;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid date: ${dateStr}`);
  if (
    date.getUTCFullYear() !== Number(y) ||
    date.getUTCMonth() + 1 !== Number(m) ||
    date.getUTCDate() !== Number(d)
  ) {
    throw new Error(`Invalid date: ${dateStr}`);
  }
  return date;
}

function diffDaysUTC(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / MS_PER_DAY);
}

export function dateToDayNumber(dateStr: string): number {
  const date = parseDateUTC(dateStr);
  const departure = parseDateUTC(DEPARTURE_DATE);
  const returnDate = parseDateUTC(RETURN_DATE);
  if (date.getTime() < departure.getTime()) {
    throw new Error(`Date ${dateStr} is before trip start (${DEPARTURE_DATE})`);
  }
  if (date.getTime() > returnDate.getTime()) {
    throw new Error(`Date ${dateStr} is after trip end (${RETURN_DATE})`);
  }
  return diffDaysUTC(departure, date) + 1;
}

export function dayNumberToDate(day: number): string {
  if (day < TRIP_FIRST_DAY || day > TRIP_LAST_DAY) {
    throw new Error(`Day ${day} is out of range [${TRIP_FIRST_DAY}, ${TRIP_LAST_DAY}]`);
  }
  const departure = parseDateUTC(DEPARTURE_DATE);
  const target = new Date(departure.getTime() + (day - 1) * MS_PER_DAY);
  const y = target.getUTCFullYear();
  const m = String(target.getUTCMonth() + 1).padStart(2, '0');
  const d = String(target.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function expandRange(startDate: string, endDate: string): number[] {
  const start = dateToDayNumber(startDate);
  const end = dateToDayNumber(endDate);
  if (end < start) {
    throw new Error(`End date ${endDate} is before start date ${startDate}`);
  }
  const days: number[] = [];
  for (let d = start; d <= end; d++) days.push(d);
  return days;
}

export function formatDayList(days: number[]): string {
  if (days.length === 0) return '';
  const sorted = Array.from(new Set(days)).sort((a, b) => a - b);
  const runs: [number, number][] = [];
  let runStart = sorted[0];
  let runEnd = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === runEnd + 1) {
      runEnd = sorted[i];
    } else {
      runs.push([runStart, runEnd]);
      runStart = sorted[i];
      runEnd = sorted[i];
    }
  }
  runs.push([runStart, runEnd]);
  return runs
    .map(([a, b]) => (a === b ? `Day ${a}` : `Day ${a} → Day ${b}`))
    .join(', ');
}

/**
 * Clamps `eventDay` into the closed interval [min(range), max(range)].
 *
 * Note: this clamps to the RANGE BOUNDS, not to membership. Given a
 * non-contiguous range like [21, 23], an input of 22 returns 22 even though
 * 22 is not in the input array. In this codebase, callers always pass
 * contiguous ranges produced by `expandRange`, so bounds == membership.
 *
 * Throws if `range` is empty.
 */
export function clampEventDay(eventDay: number, range: number[]): number {
  if (range.length === 0) throw new Error('Cannot clamp against an empty range');
  const min = Math.min(...range);
  const max = Math.max(...range);
  if (eventDay < min) return min;
  if (eventDay > max) return max;
  return eventDay;
}

/**
 * Renders a day option label for the event-day dropdown.
 * Format: "Day 21 · Dec 10"
 *
 * Uses UTC formatting with en-AU locale to match the trip's South-East Asia
 * context; month is three-letter short form.
 */
export function formatDayOptionLabel(day: number): string {
  const iso = dayNumberToDate(day);
  const date = new Date(iso + 'T12:00:00Z');
  const month = date.toLocaleDateString('en-AU', { month: 'short', timeZone: 'UTC' });
  const d = date.getUTCDate();
  return `Day ${day} · ${month} ${d}`;
}
