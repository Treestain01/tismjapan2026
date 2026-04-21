# Multi-Day Location Stays Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Allow any location (especially accommodations) to span a contiguous date range and allow each event to pick which day it belongs to — with bulletproof, retry-safe client orchestration and a single small server change.

**Architecture:** Client-only reshape of `AddItineraryPage`, `EditItineraryPage`, and their hooks, against the existing server endpoints. `Location.itineraryDays: number[]` already supports a range; `ItineraryEvent { time, label }` stays as-is and event "date" is implicit from the `ItineraryDay` it lives on. The client orchestrates a sequence of per-day POSTs/PUTs. One server-repo line change makes `addLocation` dedup `locationIds` so retries are idempotent.

**Tech Stack:** React 18, TypeScript 5 (strict), Vite 5, Tailwind CSS v3, Framer Motion v11, Vitest (new, added in Task 1), Express 4 + `@neondatabase/serverless` (server). pnpm monorepo.

**Reference spec:** `docs/superpowers/specs/2026-04-21-multi-day-location-stays-design.md`.

---

## File map

### Create
| File | Responsibility |
|---|---|
| `client/vitest.config.ts` | Vitest config (jsdom, path resolution). |
| `client/src/utils/dayRange.ts` | Pure date↔day-number math + range expansion + formatting. |
| `client/src/utils/dayRange.test.ts` | Unit tests for `dayRange.ts`. |

### Modify
| File | Why |
|---|---|
| `client/package.json` | Add Vitest + jsdom + `test` / `test:run` scripts. |
| `server/src/repositories/itinerary.repository.ts` | Dedup `locationIds` in `addLocation` (JSON + SQL paths). |
| `client/src/types/index.ts` | Reshape `AddItineraryPayload` and `UpdateItineraryPayload` for multi-day. |
| `client/src/messages/add.messages.ts` | New strings for range labels, day selector, validation. |
| `client/src/messages/edit.messages.ts` | New strings for location-level range. |
| `client/src/components/add/EventsList.tsx` | Add day-selector column. |
| `client/src/hooks/useCreateItinerary.ts` | Multi-day, retry-safe submit sequence. |
| `client/src/hooks/useUpdateItinerary.ts` | Multi-day, per-location orchestration. |
| `client/src/pages/AddItineraryPage.tsx` | Date range inputs; event day dropdown; new payload shape. |
| `client/src/pages/EditItineraryPage.tsx` | Per-location range; remove pre-existing bug; event day dropdown. |
| `client/src/components/map/LocationPanel.tsx` | Use `formatDayList` for "Day 21 → Day 23" compression. |

---

## Tasks

### Task 1: Add Vitest to the client

**Files:**
- Modify: `client/package.json`
- Create: `client/vitest.config.ts`

- [ ] **Step 1: Install Vitest and jsdom**

Run:
```bash
pnpm --filter client add -D vitest@^1.6.0 jsdom@^24.0.0 @types/jsdom@^21.1.6
```
Expected: `package.json` gains three devDependencies; `pnpm-lock.yaml` updates.

- [ ] **Step 2: Add test scripts to `client/package.json`**

Edit the `scripts` block so it reads:
```json
{
  "scripts": {
    "dev": "vite",
    "build": "tsc && vite build",
    "typecheck": "tsc --noEmit",
    "lint": "eslint src --ext ts,tsx --report-unused-disable-directives --max-warnings 0",
    "preview": "vite preview",
    "test": "vitest",
    "test:run": "vitest run"
  }
}
```

- [ ] **Step 3: Create `client/vitest.config.ts`**

```ts
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: false,
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
```

- [ ] **Step 4: Sanity-check with an inline smoke test**

Run:
```bash
pnpm --filter client exec vitest run --reporter=default --passWithNoTests
```
Expected: exits 0 with "No test files found" or similar. Zero errors.

- [ ] **Step 5: Commit**

```bash
git add client/package.json client/pnpm-lock.yaml client/vitest.config.ts
git commit -m "chore(client): add vitest + jsdom for unit tests"
```

---

### Task 2: Create `dayRange.ts` utility (TDD)

**Files:**
- Create: `client/src/utils/dayRange.test.ts`
- Create: `client/src/utils/dayRange.ts`

All functions operate on `YYYY-MM-DD` strings, no `Date` objects on the public API — avoids TZ bugs. Internally we construct a UTC `Date` to do day arithmetic.

Anchors (constants inside the module):
- Departure: `2026-11-20` = Day 1.
- Return: `2026-12-15` = Day 26.

- [ ] **Step 1: Write failing tests**

Create `client/src/utils/dayRange.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import {
  dateToDayNumber,
  dayNumberToDate,
  expandRange,
  formatDayList,
  clampEventDay,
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run:
```bash
pnpm --filter client exec vitest run src/utils/dayRange.test.ts
```
Expected: FAIL — "Cannot find module './dayRange'".

- [ ] **Step 3: Implement `client/src/utils/dayRange.ts`**

```ts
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

export function clampEventDay(eventDay: number, range: number[]): number {
  if (range.length === 0) throw new Error('Cannot clamp against an empty range');
  const min = Math.min(...range);
  const max = Math.max(...range);
  if (eventDay < min) return min;
  if (eventDay > max) return max;
  return eventDay;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run:
```bash
pnpm --filter client exec vitest run src/utils/dayRange.test.ts
```
Expected: PASS — all specs green.

- [ ] **Step 5: Typecheck**

Run:
```bash
pnpm --filter client run typecheck
```
Expected: 0 errors.

- [ ] **Step 6: Commit**

```bash
git add client/src/utils/dayRange.ts client/src/utils/dayRange.test.ts
git commit -m "feat(client): dayRange utils for multi-day ranges + tests"
```

---

### Task 3: Server-side `addLocation` dedup

**Files:**
- Modify: `server/src/repositories/itinerary.repository.ts`

This single change is the foundation for retry-safe client orchestration.

- [ ] **Step 1: Patch JSON path**

Find `jsonAddLocation` (near line 74 of current file) and replace its body's `locationIds` and `events` lines:

Current:
```ts
all[idx] = {
  ...all[idx],
  locationIds: [...all[idx].locationIds, ...locationIds],
  events: [...(all[idx].events ?? []), ...events],
};
```

New (dedup locationIds, events stay append-only because server has no event identity):
```ts
const mergedLocationIds = Array.from(
  new Set([...all[idx].locationIds, ...locationIds]),
);
all[idx] = {
  ...all[idx],
  locationIds: mergedLocationIds,
  events: [...(all[idx].events ?? []), ...events],
};
```

- [ ] **Step 2: Patch SQL path**

Find the SQL `UPDATE itinerary_days SET location_ids = array_cat(...)` block in the `addLocation` export (near line 137) and replace with a dedup'd version:

Current:
```ts
await sql`
  UPDATE itinerary_days
  SET location_ids = array_cat(location_ids, ${locationIds}::text[])
  WHERE day = ${day}
`;
```

New:
```ts
await sql`
  UPDATE itinerary_days
  SET location_ids = (
    SELECT ARRAY(
      SELECT DISTINCT unnest(location_ids || ${locationIds}::text[])
    )
  )
  WHERE day = ${day}
`;
```

`ARRAY(SELECT DISTINCT unnest(...))` produces an unordered set; order doesn't matter for `locationIds` since consumers always look up by membership (`includes`).

- [ ] **Step 3: Typecheck server**

Run:
```bash
pnpm --filter server run typecheck
```
Expected: 0 errors.

- [ ] **Step 4: Manual sanity check (JSON path only, no DB required)**

Start the server in dev mode:
```bash
pnpm --filter server dev
```

In another terminal, fire two identical POSTs that target the same existing day with the same locationId. (Pick any existing day from `server/src/data/itinerary.json`.)
```bash
curl -X POST http://localhost:3001/api/itinerary -H 'Content-Type: application/json' -d '{"day":9,"date":"2026-11-28","city":"Fukuoka","title":"TEST","locationIds":["test-loc-001"],"events":[]}'
curl -X POST http://localhost:3001/api/itinerary -H 'Content-Type: application/json' -d '{"day":9,"date":"2026-11-28","city":"Fukuoka","title":"TEST","locationIds":["test-loc-001"],"events":[]}'
```

Check `server/src/data/itinerary.json` for day 9: `location_ids` should contain `test-loc-001` **once** (not twice). Revert the file afterwards (`git restore server/src/data/itinerary.json`).

Stop the server.

- [ ] **Step 5: Commit**

```bash
git add server/src/repositories/itinerary.repository.ts
git commit -m "fix(server): dedup locationIds in addLocation for idempotent retries"
```

---

### Task 4: Extend `EventsList` with day selector

**Files:**
- Modify: `client/src/components/add/EventsList.tsx`

Adds an optional `day` field + day selector column. Backwards-compatible: if `dayOptions` is not provided, the selector renders nothing (behaviour unchanged for callers that haven't migrated yet — though in practice both callers will migrate in later tasks).

- [ ] **Step 1: Replace `EventsList.tsx` with the extended version**

Full file contents:
```tsx
import { AnimatePresence, motion } from 'framer-motion';
import { X, Plus } from 'lucide-react';

interface EventItem {
  id: string;
  time: string;
  label: string;
  day?: number;
}

export interface DayOption {
  day: number;
  label: string; // e.g. "Day 21 · Dec 10"
}

interface EventsListProps {
  events: EventItem[];
  onAdd: () => void;
  onRemove: (id: string) => void;
  onChange: (id: string, field: 'time' | 'label', value: string) => void;
  onChangeDay?: (id: string, day: number) => void;
  addButtonLabel: string;
  timePlaceholder: string;
  labelPlaceholder: string;
  removeAriaLabel: string;
  timeAriaLabel: string;
  descriptionAriaLabel: string;
  dayOptions?: DayOption[];
  dayAriaLabel?: string;
  dayDisabledHint?: string;
  reassignedEventIds?: ReadonlySet<string>;
  reassignedPillLabel?: string;
}

export function EventsList({
  events,
  onAdd,
  onRemove,
  onChange,
  onChangeDay,
  addButtonLabel,
  timePlaceholder,
  labelPlaceholder,
  removeAriaLabel,
  timeAriaLabel,
  descriptionAriaLabel,
  dayOptions,
  dayAriaLabel,
  dayDisabledHint,
  reassignedEventIds,
  reassignedPillLabel,
}: EventsListProps) {
  const showDaySelector = Boolean(dayOptions);
  const daySelectorDisabled = showDaySelector && (dayOptions?.length ?? 0) === 0;

  return (
    <div className="space-y-2">
      <AnimatePresence initial={false}>
        {events.map(event => {
          const isReassigned = reassignedEventIds?.has(event.id) ?? false;
          return (
            <motion.div
              key={event.id}
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 12 }}
              transition={{ duration: 0.2 }}
              className="flex flex-wrap items-center gap-2"
            >
              {showDaySelector && (
                <select
                  value={event.day ?? (dayOptions?.[0]?.day ?? 0)}
                  onChange={e =>
                    onChangeDay?.(event.id, parseInt(e.target.value, 10))
                  }
                  aria-label={dayAriaLabel}
                  aria-disabled={daySelectorDisabled}
                  disabled={daySelectorDisabled}
                  title={daySelectorDisabled ? dayDisabledHint : undefined}
                  className="w-40 flex-shrink-0 bg-surface border border-bg rounded-lg px-3 py-2 text-sm text-text-base outline-none focus:ring-2 focus:ring-primary/50 transition-all disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {dayOptions?.map(opt => (
                    <option key={opt.day} value={opt.day}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                value={event.time}
                onChange={e => onChange(event.id, 'time', e.target.value)}
                placeholder={timePlaceholder}
                aria-label={timeAriaLabel}
                className="w-24 flex-shrink-0 bg-surface border border-bg rounded-lg px-3 py-2 text-sm text-text-base placeholder:text-muted outline-none focus:ring-2 focus:ring-primary/50 transition-all"
              />
              <input
                type="text"
                value={event.label}
                onChange={e => onChange(event.id, 'label', e.target.value)}
                placeholder={labelPlaceholder}
                aria-label={descriptionAriaLabel}
                className="flex-1 min-w-[120px] bg-surface border border-bg rounded-lg px-3 py-2 text-sm text-text-base placeholder:text-muted outline-none focus:ring-2 focus:ring-primary/50 transition-all"
              />
              {isReassigned && reassignedPillLabel && (
                <span
                  role="status"
                  aria-live="polite"
                  className="flex-shrink-0 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider text-amber-900 bg-amber-300/80"
                >
                  {reassignedPillLabel}
                </span>
              )}
              <button
                type="button"
                onClick={() => onRemove(event.id)}
                aria-label={removeAriaLabel}
                className="p-2 rounded-lg text-muted hover:text-red-500 hover:bg-red-500/10 transition-colors flex-shrink-0 cursor-pointer"
              >
                <X size={16} />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>

      {showDaySelector && daySelectorDisabled && dayDisabledHint && (
        <p className="text-xs text-muted">{dayDisabledHint}</p>
      )}

      <motion.button
        type="button"
        onClick={onAdd}
        whileHover={{ scale: 1.02 }}
        className="flex items-center gap-1.5 text-sm text-muted hover:text-text-base transition-colors cursor-pointer py-1"
      >
        <motion.span whileHover={{ rotate: 90 }} transition={{ duration: 0.2 }}>
          <Plus size={16} />
        </motion.span>
        {addButtonLabel}
      </motion.button>
    </div>
  );
}
```

- [ ] **Step 2: Typecheck**

Run:
```bash
pnpm --filter client run typecheck
```
Expected: 0 errors (existing callers still compile because `day`, `onChangeDay`, `dayOptions` etc. are all optional).

- [ ] **Step 3: Commit**

```bash
git add client/src/components/add/EventsList.tsx
git commit -m "feat(client): EventsList supports optional day selector"
```

---

### Task 5: Update message files

**Files:**
- Modify: `client/src/messages/add.messages.ts`
- Modify: `client/src/messages/edit.messages.ts`

- [ ] **Step 1: Update `add.messages.ts`**

Replace the file contents with:
```ts
export const addMessages = {
  pageTitle: 'Add to Itinerary',
  pageSubtitle: 'Plan your next stop',
  dateFromLabel: 'From',
  dateToLabel: 'To',
  dayBadgePrefix: 'Day',
  rangeBadgeSingleSuffix: '· 1 day',
  rangeBadgeMultiSuffix: 'days',
  titleLabel: 'Location title',
  titlePlaceholder: 'e.g. Hakata Station',
  cityLabel: 'City',
  cityPlaceholder: 'e.g. Fukuoka',
  categoryLabel: 'Category',
  eventsLabel: 'Events & activities',
  eventsAddButton: 'Add event',
  eventsTimePlaceholder: '14:00',
  eventsLabelPlaceholder: 'e.g. Check-in at hotel',
  eventsRemoveAriaLabel: 'Remove event',
  eventsTimeAriaLabel: 'Event time',
  eventsDescriptionAriaLabel: 'Event description',
  eventsDayAriaLabel: 'Event day',
  eventsDayDisabledHint: 'Pick a date range first',
  eventsReassignedPill: 'reassigned',
  mapsUrlLabel: 'Google Maps link',
  mapsUrlPlaceholder: 'Paste a Google Maps link…',
  mapsUrlHint: "We'll extract the location's coordinates and name automatically.",
  mapsUrlExtracting: 'Extracting location data…',
  mapsUrlSuccess: 'Location data extracted',
  mapsUrlError: "Couldn't extract location — check the link or fill in manually.",
  previewTitle: 'Location preview',
  previewNoData: 'Paste a Google Maps link to preview location data.',
  previewNewCity: 'New city — will be added to your trip',
  previewExistingCity: 'Existing city',
  submitButton: 'Add to Itinerary',
  submitting: 'Saving…',
  successToast: 'Added to your itinerary!',
  errorToast: 'Something went wrong. Please try again.',
  navLabel: 'Add',
  navAriaLabel: 'Add to itinerary',
  validationMapsRequired: 'Please paste a valid Google Maps link',
  validationDateRequired: 'From and To dates are required',
  validationRangeInverted: 'To date must be on or after From date',
  validationRangeOutOfTrip: 'Dates must be within the trip (Nov 20 — Dec 15)',
  validationTitleRequired: 'Title is required',
  validationCityRequired: 'City is required',
  previewOpenInMaps: 'Open in Maps',
} as const;
```

Note: `dateLabel: 'Date of visit'` is removed; callers (`AddItineraryPage`, `EditItineraryPage`) migrate to `dateFromLabel`/`dateToLabel` in later tasks.

- [ ] **Step 2: Update `edit.messages.ts`**

Replace the file contents with:
```ts
export const editMessages = {
  // Page
  pageTitle: 'Edit Itinerary',
  pageSubtitle: 'Update the details below.',

  // Edit trigger (on ItineraryPage day cards)
  editButtonLabel: 'Edit',
  editDayAriaLabel: 'Edit this itinerary day',

  // Form mode indicator
  editingBadgePrefix: 'Editing Day',

  // Submit
  submitButton: 'Save Changes',
  submitting: 'Saving…',

  // Toast
  successToast: 'Changes saved!',
  errorToast: 'Something went wrong. Please try again.',

  // Form section labels
  dayInfoLabel: 'Day Information',
  locationsLabel: 'Locations',
  locationLabel: 'Location',
  locationRangeLabel: 'Stay dates',
  editRangeFromLabel: 'From',
  editRangeToLabel: 'To',
  dayDateReadOnlyLabel: 'Date',

  // Not found state
  notFoundTitle: 'Day not found',
  notFoundDescription: 'This itinerary day does not exist.',
  backToItinerary: 'Back to Itinerary',
} as const;
```

- [ ] **Step 3: Typecheck (expected to fail at callers)**

Run:
```bash
pnpm --filter client run typecheck
```
Expected: FAIL — errors like "Property 'dateLabel' does not exist on type ..." in `AddItineraryPage.tsx` and `EditItineraryPage.tsx`. This is expected; later tasks fix the callers.

- [ ] **Step 4: Do NOT commit yet**

Message changes are committed together with the callers in Tasks 9 and 10 to keep the tree typecheck-green per commit. Skip commit here — the changes stay in the working tree.

---

### Task 6: Update types for multi-day payloads

**Files:**
- Modify: `client/src/types/index.ts`

- [ ] **Step 1: Replace `AddItineraryPayload` and `UpdateItineraryPayload`**

Locate these two interfaces (near the bottom of the file). Replace them with:

```ts
export interface AddItineraryPayload {
  location: CreateLocationBody;
  days: CreateItineraryDayBody[]; // one per day in the range
}

export interface UpdateItineraryPayload {
  locationUpdates: { id: string; body: UpdateLocationBody; oldDays: number[] }[];
  // Days to write (create or PUT). Each element is a full day body that includes
  // the edited location IDs that should be on that day plus any pre-existing
  // locations on that day (merged at build time by the caller).
  daysToPersist: CreateItineraryDayBody[];
  // Days to strip edited locations from (the locations' old range minus the
  // new range). Each entry carries the full day body with locationIds already
  // filtered to exclude removed locations, and events preserved.
  daysToStrip: { day: number; body: UpdateItineraryDayBody }[];
}
```

The `oldDays` entry on each location update lets the hook skip re-resolving it from network state during submit (the page loaded that truth already).

- [ ] **Step 2: Typecheck (expected to fail at callers)**

Run:
```bash
pnpm --filter client run typecheck
```
Expected: FAIL — errors in `useCreateItinerary.ts`, `useUpdateItinerary.ts`, `AddItineraryPage.tsx`, `EditItineraryPage.tsx`. All fixed in later tasks.

- [ ] **Step 3: Do NOT commit yet**

Committed together with the hooks in Task 7/8 so each commit is typecheck-green.

---

### Task 7: Refactor `useCreateItinerary` for multi-day

**Files:**
- Modify: `client/src/hooks/useCreateItinerary.ts`

- [ ] **Step 1: Replace the hook**

Full file contents:
```ts
import { useRef, useState } from 'react';
import { createLocation } from '../api/locations.api';
import { createItineraryDay } from '../api/itinerary.api';
import { addCity } from '../api/trip.api';
import type { AddItineraryPayload } from '../types';

export function useCreateItinerary() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Persists across retries while the hook is mounted so events are not
  // re-sent on days that already succeeded (server has no event identity
  // and does not dedup events).
  const completedDaysRef = useRef<Set<number>>(new Set());
  const locationCreatedRef = useRef<boolean>(false);
  const lastLocationIdRef = useRef<string | null>(null);

  const submit = async (payload: AddItineraryPayload): Promise<void> => {
    setIsLoading(true);
    setError(null);

    // If the location id changed between calls (e.g. user edits form then retries),
    // reset retry tracking.
    if (lastLocationIdRef.current && lastLocationIdRef.current !== payload.location.id) {
      completedDaysRef.current = new Set();
      locationCreatedRef.current = false;
    }
    lastLocationIdRef.current = payload.location.id;

    try {
      // addCity is idempotent (server no-ops on duplicates).
      await addCity(payload.location.city);

      // createLocation is NOT idempotent — only call once per submit cycle.
      if (!locationCreatedRef.current) {
        await createLocation(payload.location);
        locationCreatedRef.current = true;
      }

      // Sequential per-day POST so that failures halt predictably.
      // Server dedups locationIds (see itinerary.repository.ts addLocation).
      for (const dayBody of payload.days) {
        if (completedDaysRef.current.has(dayBody.day)) continue;
        await createItineraryDay(dayBody);
        completedDaysRef.current.add(dayBody.day);
      }

      // Full success — reset so a new Add action starts clean.
      completedDaysRef.current = new Set();
      locationCreatedRef.current = false;
      lastLocationIdRef.current = null;
    } catch (e) {
      const msg = (e as Error).message;
      setError(msg);
      throw e;
    } finally {
      setIsLoading(false);
    }
  };

  return { submit, isLoading, error };
}
```

- [ ] **Step 2: Typecheck (still failing at pages, expected)**

Run:
```bash
pnpm --filter client run typecheck
```
Expected: errors remain in `AddItineraryPage.tsx` (old payload shape). That is fixed in Task 9.

- [ ] **Step 3: Do NOT commit yet**

Commit together with `AddItineraryPage` rewrite in Task 9.

---

### Task 8: Refactor `useUpdateItinerary` for multi-day

**Files:**
- Modify: `client/src/hooks/useUpdateItinerary.ts`

- [ ] **Step 1: Replace the hook**

Full file contents:
```ts
import { useState } from 'react';
import { updateLocation } from '../api/locations.api';
import { updateItineraryDay, createItineraryDay } from '../api/itinerary.api';
import { fetchItinerary } from '../api/itinerary.api';
import type { UpdateItineraryPayload } from '../types';

export function useUpdateItinerary() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (payload: UpdateItineraryPayload): Promise<void> => {
    setIsLoading(true);
    setError(null);
    try {
      // 1. Strip edited locations from days that no longer contain them.
      //    Sequential to keep ordering predictable in case a day appears
      //    in both daysToStrip and daysToPersist (pathological but safe).
      for (const { day, body } of payload.daysToStrip) {
        await updateItineraryDay(day, body);
      }

      // 2. Reconcile each target day. For each, we need to know whether
      //    to POST (create) or PUT (update). Fetch the current itinerary
      //    once as the source of truth.
      const existingDays = await fetchItinerary();
      const existingDayNumbers = new Set(existingDays.map(d => d.day));

      for (const dayBody of payload.daysToPersist) {
        if (existingDayNumbers.has(dayBody.day)) {
          await updateItineraryDay(dayBody.day, {
            date: dayBody.date,
            city: dayBody.city,
            title: dayBody.title,
            locationIds: dayBody.locationIds,
            events: dayBody.events,
          });
        } else {
          await createItineraryDay(dayBody);
        }
      }

      // 3. Update each location's own itineraryDays LAST. This means if a
      //    day write failed, the location's stored range still matches
      //    reality (the pre-edit truth), so retry is safe.
      await Promise.all(
        payload.locationUpdates.map(({ id, body }) => updateLocation(id, body)),
      );
    } catch (e) {
      setError((e as Error).message);
      throw e;
    } finally {
      setIsLoading(false);
    }
  };

  return { submit, isLoading, error };
}
```

- [ ] **Step 2: Typecheck (still failing at pages, expected)**

Run:
```bash
pnpm --filter client run typecheck
```
Expected: errors remain in `EditItineraryPage.tsx`. Fixed in Task 10.

- [ ] **Step 3: Do NOT commit yet**

Commit together with `EditItineraryPage` rewrite in Task 10.

---

### Task 9: Refactor `AddItineraryPage` UI

**Files:**
- Modify: `client/src/pages/AddItineraryPage.tsx`

This task re-writes the page from scratch. The result picks up all the earlier changes (messages, types, hook, EventsList). After this task the Add flow is complete and the tree typechecks.

- [ ] **Step 1: Replace `AddItineraryPage.tsx` with the new version**

Full file contents:
```tsx
import { useState, useMemo, useId, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useExtractLocation } from '../hooks/useExtractLocation';
import { useCreateItinerary } from '../hooks/useCreateItinerary';
import { useTrip } from '../hooks/useTrip';
import { MapsUrlInput } from '../components/add/MapsUrlInput';
import { EventsList, type DayOption } from '../components/add/EventsList';
import { ExtractedLocationCard } from '../components/add/ExtractedLocationCard';
import { categoryConfig } from '../utils/categoryConfig';
import {
  DEPARTURE_DATE,
  RETURN_DATE,
  dateToDayNumber,
  dayNumberToDate,
  expandRange,
  clampEventDay,
} from '../utils/dayRange';
import { addMessages } from '../messages/add.messages';
import type { LocationCategory, AddItineraryPayload, CreateItineraryDayBody } from '../types';

interface FormEvent {
  id: string;
  day: number;   // day number within the current range
  time: string;
  label: string;
}

interface FormState {
  startDate: string;
  endDate: string;
  title: string;
  city: string;
  category: LocationCategory;
  mapsUrl: string;
  events: FormEvent[];
}

interface ToastState {
  message: string;
  type: 'success' | 'error';
}

const CATEGORY_OPTIONS = Object.keys(categoryConfig) as LocationCategory[];
const REDIRECT_DELAY_MS = 1200;
const REASSIGNED_CLEAR_MS = 4000;
const labelClass = 'block text-sm font-medium text-text-base mb-1.5';
const inputClass =
  'w-full bg-surface border border-bg rounded-lg px-3 py-2.5 text-sm text-text-base placeholder:text-muted outline-none focus:ring-2 focus:ring-primary/50 transition-all';

function formatDayOptionLabel(day: number): string {
  const iso = dayNumberToDate(day);
  const date = new Date(iso + 'T12:00:00Z');
  const month = date.toLocaleDateString('en-AU', { month: 'short', timeZone: 'UTC' });
  const d = date.getUTCDate();
  return `Day ${day} · ${month} ${d}`;
}

export function AddItineraryPage() {
  const navigate = useNavigate();
  const formId = useId();

  const [form, setForm] = useState<FormState>({
    startDate: '',
    endDate: '',
    title: '',
    city: '',
    category: 'attraction',
    mapsUrl: '',
    events: [],
  });
  const [validationError, setValidationError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [reassignedIds, setReassignedIds] = useState<Set<string>>(new Set());
  const reassignTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const extraction = useExtractLocation();
  const creation = useCreateItinerary();
  const { data: tripData } = useTrip();

  const existingCities = tripData?.cities ?? [];

  const rangeDays = useMemo<number[] | null>(() => {
    if (!form.startDate || !form.endDate) return null;
    try {
      return expandRange(form.startDate, form.endDate);
    } catch {
      return null;
    }
  }, [form.startDate, form.endDate]);

  const dayOptions = useMemo<DayOption[]>(
    () =>
      rangeDays?.map(day => ({ day, label: formatDayOptionLabel(day) })) ?? [],
    [rangeDays],
  );

  const rangeBadgeText = useMemo<string | null>(() => {
    if (!rangeDays || rangeDays.length === 0) return null;
    if (rangeDays.length === 1) {
      return `${addMessages.dayBadgePrefix} ${rangeDays[0]} ${addMessages.rangeBadgeSingleSuffix}`;
    }
    const first = rangeDays[0];
    const last = rangeDays[rangeDays.length - 1];
    return `${addMessages.dayBadgePrefix} ${first} → ${addMessages.dayBadgePrefix} ${last} · ${rangeDays.length} ${addMessages.rangeBadgeMultiSuffix}`;
  }, [rangeDays]);

  const showToast = (message: string, type: 'success' | 'error') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  const flashReassigned = (ids: string[]) => {
    if (ids.length === 0) return;
    setReassignedIds(prev => {
      const next = new Set(prev);
      ids.forEach(id => next.add(id));
      return next;
    });
    if (reassignTimerRef.current) clearTimeout(reassignTimerRef.current);
    reassignTimerRef.current = setTimeout(() => {
      setReassignedIds(new Set());
    }, REASSIGNED_CLEAR_MS);
  };

  const handleFieldChange = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm(prev => ({ ...prev, [key]: value }));
  };

  const handleStartDateChange = (value: string) => {
    setForm(prev => {
      const nextEnd = !prev.endDate || prev.endDate < value ? value : prev.endDate;
      const nextRange = (() => {
        try {
          return value && nextEnd ? expandRange(value, nextEnd) : null;
        } catch {
          return null;
        }
      })();
      if (!nextRange) {
        return { ...prev, startDate: value, endDate: nextEnd };
      }
      const reassignedHere: string[] = [];
      const nextEvents = prev.events.map(e => {
        const clamped = clampEventDay(e.day, nextRange);
        if (clamped !== e.day) reassignedHere.push(e.id);
        return { ...e, day: clamped };
      });
      if (reassignedHere.length) flashReassigned(reassignedHere);
      return { ...prev, startDate: value, endDate: nextEnd, events: nextEvents };
    });
  };

  const handleEndDateChange = (value: string) => {
    setForm(prev => {
      const nextRange = (() => {
        try {
          return prev.startDate && value ? expandRange(prev.startDate, value) : null;
        } catch {
          return null;
        }
      })();
      if (!nextRange) return { ...prev, endDate: value };
      const reassignedHere: string[] = [];
      const nextEvents = prev.events.map(e => {
        const clamped = clampEventDay(e.day, nextRange);
        if (clamped !== e.day) reassignedHere.push(e.id);
        return { ...e, day: clamped };
      });
      if (reassignedHere.length) flashReassigned(reassignedHere);
      return { ...prev, endDate: value, events: nextEvents };
    });
  };

  const handleAddEvent = () => {
    const defaultDay = rangeDays?.[0] ?? 0;
    setForm(prev => ({
      ...prev,
      events: [
        ...prev.events,
        { id: crypto.randomUUID(), day: defaultDay, time: '', label: '' },
      ],
    }));
  };

  const handleRemoveEvent = (id: string) => {
    setForm(prev => ({ ...prev, events: prev.events.filter(e => e.id !== id) }));
  };

  const handleChangeEvent = (id: string, field: 'time' | 'label', value: string) => {
    setForm(prev => ({
      ...prev,
      events: prev.events.map(e => (e.id === id ? { ...e, [field]: value } : e)),
    }));
  };

  const handleChangeEventDay = (id: string, day: number) => {
    setForm(prev => ({
      ...prev,
      events: prev.events.map(e => (e.id === id ? { ...e, day } : e)),
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    if (!form.startDate || !form.endDate) {
      setValidationError(addMessages.validationDateRequired);
      return;
    }
    let days: number[];
    try {
      days = expandRange(form.startDate, form.endDate);
    } catch (err) {
      const msg = (err as Error).message;
      if (/before start/i.test(msg)) {
        setValidationError(addMessages.validationRangeInverted);
      } else {
        setValidationError(addMessages.validationRangeOutOfTrip);
      }
      return;
    }
    if (!form.title.trim()) {
      setValidationError(addMessages.validationTitleRequired);
      return;
    }
    if (!form.city.trim()) {
      setValidationError(addMessages.validationCityRequired);
      return;
    }
    if (extraction.state !== 'success' || !extraction.data) {
      setValidationError(addMessages.validationMapsRequired);
      return;
    }

    const locationId = crypto.randomUUID();
    const title = form.title.trim();
    const city = form.city.trim();

    // Group events by day.
    const eventsByDay = new Map<number, { time: string; label: string }[]>();
    for (const evt of form.events) {
      if (!evt.time && !evt.label) continue;
      const bucket = eventsByDay.get(evt.day) ?? [];
      bucket.push({ time: evt.time, label: evt.label });
      eventsByDay.set(evt.day, bucket);
    }

    const dayBodies: CreateItineraryDayBody[] = days.map(day => ({
      day,
      date: dayNumberToDate(day),
      city,
      title,
      locationIds: [locationId],
      events: eventsByDay.get(day) ?? [],
    }));

    const payload: AddItineraryPayload = {
      location: {
        id: locationId,
        name: title,
        category: form.category,
        coordinates: extraction.data.coordinates,
        city,
        summary: title,
        description: title,
        address: extraction.data.address,
        openingHours: null,
        estimatedCost: null,
        itineraryDays: days,
        imageUrls: [],
        externalLinks: [{ label: 'Google Maps', url: form.mapsUrl }],
      },
      days: dayBodies,
    };

    try {
      await creation.submit(payload);
      showToast(addMessages.successToast, 'success');
      setTimeout(() => navigate('/itinerary'), REDIRECT_DELAY_MS);
    } catch (err) {
      showToast((err as Error).message ?? addMessages.errorToast, 'error');
    }
  };

  return (
    <main className="pt-20 min-h-dvh">
      {/* Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key="toast"
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.25 }}
            role={toast.type === 'error' ? 'alert' : 'status'}
            aria-live={toast.type === 'error' ? 'assertive' : 'polite'}
            className={`fixed top-24 left-1/2 -translate-x-1/2 z-50 px-6 py-3 rounded-full text-sm font-semibold shadow-lg ${
              toast.type === 'success'
                ? 'bg-emerald-500 text-white'
                : 'bg-red-500 text-white'
            }`}
          >
            {toast.message}
          </motion.div>
        )}
      </AnimatePresence>

      <div className="max-w-6xl mx-auto px-4 py-12">
        <motion.h1
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6 }}
          className="font-['Playfair_Display'] text-4xl md:text-5xl font-bold tracking-tight text-text-base"
        >
          {addMessages.pageTitle}
        </motion.h1>
        <motion.p
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.1 }}
          className="text-muted mt-2 mb-10"
        >
          {addMessages.pageSubtitle}
        </motion.p>

        <div className="mt-4 lg:grid lg:grid-cols-2 lg:gap-12">
          {/* Form */}
          <motion.form
            id={formId}
            onSubmit={handleSubmit}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.15 }}
            className="space-y-6 rounded-xl bg-white/10 dark:bg-black/40 backdrop-blur-md border border-white/20 shadow-xl p-6"
          >
            {/* Date range */}
            <div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="date-from" className={labelClass}>
                    {addMessages.dateFromLabel}
                  </label>
                  <input
                    id="date-from"
                    type="date"
                    value={form.startDate}
                    min={DEPARTURE_DATE}
                    max={RETURN_DATE}
                    onChange={e => handleStartDateChange(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="date-to" className={labelClass}>
                    {addMessages.dateToLabel}
                  </label>
                  <input
                    id="date-to"
                    type="date"
                    value={form.endDate}
                    min={form.startDate || DEPARTURE_DATE}
                    max={RETURN_DATE}
                    onChange={e => handleEndDateChange(e.target.value)}
                    className={inputClass}
                  />
                </div>
              </div>
              {rangeBadgeText && (
                <div className="mt-2">
                  <span className="inline-flex items-center px-3 py-1.5 rounded-full text-xs font-semibold text-white bg-primary">
                    {rangeBadgeText}
                  </span>
                </div>
              )}
            </div>

            {/* Title */}
            <div>
              <label htmlFor="title" className={labelClass}>
                {addMessages.titleLabel}
              </label>
              <input
                id="title"
                type="text"
                value={form.title}
                onChange={e => handleFieldChange('title', e.target.value)}
                placeholder={addMessages.titlePlaceholder}
                className={inputClass}
              />
            </div>

            {/* City */}
            <div>
              <label htmlFor="city" className={labelClass}>
                {addMessages.cityLabel}
              </label>
              <input
                id="city"
                type="text"
                value={form.city}
                onChange={e => handleFieldChange('city', e.target.value)}
                placeholder={addMessages.cityPlaceholder}
                className={inputClass}
              />
            </div>

            {/* Category */}
            <div>
              <label htmlFor="category" className={labelClass}>
                {addMessages.categoryLabel}
              </label>
              <select
                id="category"
                value={form.category}
                onChange={e => handleFieldChange('category', e.target.value as LocationCategory)}
                className={inputClass}
              >
                {CATEGORY_OPTIONS.map(cat => (
                  <option key={cat} value={cat}>
                    {categoryConfig[cat].label}
                  </option>
                ))}
              </select>
            </div>

            {/* Google Maps URL */}
            <MapsUrlInput
              value={form.mapsUrl}
              onChange={val => handleFieldChange('mapsUrl', val)}
              onExtract={extraction.extract}
              state={extraction.state}
              error={extraction.error}
              label={addMessages.mapsUrlLabel}
              placeholder={addMessages.mapsUrlPlaceholder}
              hint={addMessages.mapsUrlHint}
            />

            {/* Events */}
            <div>
              <p className={labelClass}>{addMessages.eventsLabel}</p>
              <EventsList
                events={form.events}
                onAdd={handleAddEvent}
                onRemove={handleRemoveEvent}
                onChange={handleChangeEvent}
                onChangeDay={handleChangeEventDay}
                addButtonLabel={addMessages.eventsAddButton}
                timePlaceholder={addMessages.eventsTimePlaceholder}
                labelPlaceholder={addMessages.eventsLabelPlaceholder}
                removeAriaLabel={addMessages.eventsRemoveAriaLabel}
                timeAriaLabel={addMessages.eventsTimeAriaLabel}
                descriptionAriaLabel={addMessages.eventsDescriptionAriaLabel}
                dayAriaLabel={addMessages.eventsDayAriaLabel}
                dayDisabledHint={addMessages.eventsDayDisabledHint}
                dayOptions={dayOptions}
                reassignedEventIds={reassignedIds}
                reassignedPillLabel={addMessages.eventsReassignedPill}
              />
            </div>

            {/* Validation error */}
            {validationError && (
              <p role="alert" className="text-red-500 text-sm">{validationError}</p>
            )}

            {/* Submit */}
            <button
              type="submit"
              disabled={creation.isLoading}
              className="w-full py-3 rounded-lg bg-primary text-white font-semibold text-sm hover:opacity-90 disabled:opacity-60 transition-opacity cursor-pointer"
            >
              {creation.isLoading ? addMessages.submitting : addMessages.submitButton}
            </button>
          </motion.form>

          {/* Preview — desktop */}
          <aside className="hidden lg:block">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.25 }}
            >
              <ExtractedLocationCard
                state={extraction.state}
                data={extraction.data}
                existingCities={existingCities}
                title={addMessages.previewTitle}
                noDataText={addMessages.previewNoData}
                newCityText={addMessages.previewNewCity}
                existingCityText={addMessages.previewExistingCity}
              />
            </motion.div>
          </aside>

          {/* Preview — mobile */}
          <AnimatePresence>
            {extraction.state === 'success' && (
              <motion.div
                key="mobile-preview"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.3 }}
                className="lg:hidden mt-6 overflow-hidden"
              >
                <ExtractedLocationCard
                  state={extraction.state}
                  data={extraction.data}
                  existingCities={existingCities}
                  title={addMessages.previewTitle}
                  noDataText={addMessages.previewNoData}
                  newCityText={addMessages.previewNewCity}
                  existingCityText={addMessages.previewExistingCity}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </main>
  );
}

// Suppress unused-import warning on `dateToDayNumber` if the linter flags it
// (it is exported from dayRange for callers but not used here — remove the
// import if your local lint catches it).
void dateToDayNumber;
```

**Note on the trailing `void dateToDayNumber;`**: If TypeScript `noUnusedLocals` doesn't flag it via the import (it's not an unused import, just re-exported potentially unused), leave the `void` line out. Otherwise, remove the import entirely. Run typecheck to confirm in Step 2.

If typecheck complains about the unused import, replace the imports:
```ts
import {
  DEPARTURE_DATE,
  RETURN_DATE,
  dayNumberToDate,
  expandRange,
  clampEventDay,
} from '../utils/dayRange';
```
(drop `dateToDayNumber` and the trailing `void`).

- [ ] **Step 2: Typecheck**

Run:
```bash
pnpm --filter client run typecheck
```
Expected: 0 errors. If there is an unused-import error for `dateToDayNumber`, apply the adjustment in Step 1.

- [ ] **Step 3: Commit messages + types + useCreateItinerary + AddItineraryPage together**

```bash
git add client/src/messages/add.messages.ts \
        client/src/messages/edit.messages.ts \
        client/src/types/index.ts \
        client/src/hooks/useCreateItinerary.ts \
        client/src/pages/AddItineraryPage.tsx
git commit -m "feat(client): multi-day range + event day selector in Add flow"
```

---

### Task 10: Refactor `EditItineraryPage` UI

**Files:**
- Modify: `client/src/pages/EditItineraryPage.tsx`
- Modify: `client/src/hooks/useUpdateItinerary.ts` (commit alongside)

This is the biggest task. It loads each location's full range, manages per-location range state, and builds a carefully-merged `UpdateItineraryPayload`.

- [ ] **Step 1: Replace `EditItineraryPage.tsx` with the new version**

Full file contents:
```tsx
import { useState, useEffect, useId, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useItinerary } from '../hooks/useItinerary';
import { useLocations } from '../hooks/useLocations';
import { useUpdateItinerary } from '../hooks/useUpdateItinerary';
import { MapsUrlInput } from '../components/add/MapsUrlInput';
import { EventsList, type DayOption } from '../components/add/EventsList';
import { EmptyState } from '../components/ui/EmptyState';
import { SkeletonLoader } from '../components/ui/SkeletonLoader';
import { categoryConfig } from '../utils/categoryConfig';
import { extractLocation } from '../api/extract.api';
import {
  DEPARTURE_DATE,
  RETURN_DATE,
  dayNumberToDate,
  expandRange,
  clampEventDay,
} from '../utils/dayRange';
import { addMessages } from '../messages/add.messages';
import { editMessages } from '../messages/edit.messages';
import type {
  LocationCategory,
  UpdateItineraryPayload,
  UpdateLocationBody,
  CreateItineraryDayBody,
  UpdateItineraryDayBody,
  ItineraryDay,
} from '../types';

type ExtractionState = 'idle' | 'loading' | 'success' | 'error';

interface LocationEntry {
  id: string;
  name: string;
  category: LocationCategory;
  mapsUrl: string;
  originalMapsUrl: string;
  coordinates: { lng: number; lat: number };
  address: string;
  coordsSource: 'existing' | 'extracted';
  extractState: ExtractionState;
  extractError: string | null;
  startDate: string;
  endDate: string;
  originalDays: number[];
}

interface FormEvent {
  id: string;
  day: number;
  time: string;
  label: string;
}

interface FormState {
  dayTitle: string;
  city: string;
  events: FormEvent[];
  locations: LocationEntry[];
}

interface ToastState {
  message: string;
  type: 'success' | 'error';
}

const CATEGORY_OPTIONS = Object.keys(categoryConfig) as LocationCategory[];
const REDIRECT_DELAY_MS = 1200;
const REASSIGNED_CLEAR_MS = 4000;
const labelClass = 'block text-sm font-medium text-text-base mb-1.5';
const inputClass =
  'w-full bg-surface border border-bg rounded-lg px-3 py-2.5 text-sm text-text-base placeholder:text-muted outline-none focus:ring-2 focus:ring-primary/50 transition-all';
const sectionHeadingClass =
  'text-xs font-semibold uppercase tracking-wider text-muted mb-4';

function formatDayOptionLabel(day: number): string {
  const iso = dayNumberToDate(day);
  const date = new Date(iso + 'T12:00:00Z');
  const month = date.toLocaleDateString('en-AU', { month: 'short', timeZone: 'UTC' });
  const d = date.getUTCDate();
  return `Day ${day} · ${month} ${d}`;
}

function tryExpandRange(startDate: string, endDate: string): number[] | null {
  if (!startDate || !endDate) return null;
  try {
    return expandRange(startDate, endDate);
  } catch {
    return null;
  }
}

export function EditItineraryPage() {
  const { day: dayParam } = useParams<{ day: string }>();
  const navigate = useNavigate();
  const formId = useId();

  const dayNumber = dayParam ? parseInt(dayParam, 10) : NaN;
  const isValidDay = !isNaN(dayNumber);

  const { data: allDays, isLoading: daysLoading } = useItinerary();
  const { data: allLocations, isLoading: locationsLoading } = useLocations();

  const dayData = isValidDay ? (allDays?.find(d => d.day === dayNumber) ?? null) : null;

  const [form, setForm] = useState<FormState>({
    dayTitle: '',
    city: '',
    events: [],
    locations: [],
  });
  const [prefilled, setPrefilled] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [reassignedIds, setReassignedIds] = useState<Set<string>>(new Set());
  const reassignTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const update = useUpdateItinerary();

  // Pre-fill form from itinerary + locations data.
  useEffect(() => {
    if (prefilled || !dayData || !allLocations || !allDays) return;

    const dayLocations = dayData.locationIds
      .map(id => allLocations.find(l => l.id === id))
      .filter((l): l is NonNullable<typeof l> => l != null);

    const locationEntries: LocationEntry[] = dayLocations.map(loc => {
      const mapsUrl = loc.externalLinks.find(e => e.label === 'Google Maps')?.url ?? '';
      const sortedDays = [...loc.itineraryDays].sort((a, b) => a - b);
      const startDay = sortedDays[0] ?? dayNumber;
      const endDay = sortedDays[sortedDays.length - 1] ?? dayNumber;
      return {
        id: loc.id,
        name: loc.name,
        category: loc.category,
        mapsUrl,
        originalMapsUrl: mapsUrl,
        coordinates: loc.coordinates,
        address: loc.address,
        coordsSource: 'existing',
        extractState: 'success',
        extractError: null,
        startDate: dayNumberToDate(startDay),
        endDate: dayNumberToDate(endDay),
        originalDays: sortedDays,
      };
    });

    // Build the full event list from all days touched by the loaded locations
    // plus the URL day itself (defence: even if locations' ranges drift out
    // of sync with the URL day, the URL day's events still load).
    const loadedDaySet = new Set<number>([dayNumber]);
    for (const loc of dayLocations) {
      for (const d of loc.itineraryDays) loadedDaySet.add(d);
    }
    const events: FormEvent[] = [];
    for (const d of Array.from(loadedDaySet).sort((a, b) => a - b)) {
      const day = allDays.find(x => x.day === d);
      if (!day?.events) continue;
      for (const evt of day.events) {
        events.push({
          id: crypto.randomUUID(),
          day: d,
          time: evt.time,
          label: evt.label,
        });
      }
    }

    setForm({
      dayTitle: dayData.title,
      city: dayData.city,
      events,
      locations: locationEntries,
    });
    setPrefilled(true);
  }, [dayData, allDays, allLocations, prefilled, dayNumber]);

  const flashReassigned = (ids: string[]) => {
    if (ids.length === 0) return;
    setReassignedIds(prev => {
      const next = new Set(prev);
      ids.forEach(id => next.add(id));
      return next;
    });
    if (reassignTimerRef.current) clearTimeout(reassignTimerRef.current);
    reassignTimerRef.current = setTimeout(() => {
      setReassignedIds(new Set());
    }, REASSIGNED_CLEAR_MS);
  };

  const showToast = (message: string, type: 'success' | 'error') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  // ── Day-level field handlers ──────────────────────────────────────────────

  const handleDayField = <K extends keyof Omit<FormState, 'locations' | 'events'>>(
    key: K,
    value: FormState[K],
  ) => {
    setForm(prev => ({ ...prev, [key]: value }));
  };

  // ── Event handlers ────────────────────────────────────────────────────────

  const dayOptions: DayOption[] = (() => {
    const daySet = new Set<number>([dayNumber]);
    for (const loc of form.locations) {
      const r = tryExpandRange(loc.startDate, loc.endDate);
      if (r) r.forEach(d => daySet.add(d));
    }
    return Array.from(daySet)
      .sort((a, b) => a - b)
      .map(day => ({ day, label: formatDayOptionLabel(day) }));
  })();

  const handleAddEvent = () => {
    const defaultDay = dayOptions[0]?.day ?? dayNumber;
    setForm(prev => ({
      ...prev,
      events: [
        ...prev.events,
        { id: crypto.randomUUID(), day: defaultDay, time: '', label: '' },
      ],
    }));
  };

  const handleRemoveEvent = (id: string) => {
    setForm(prev => ({ ...prev, events: prev.events.filter(e => e.id !== id) }));
  };

  const handleChangeEvent = (id: string, field: 'time' | 'label', value: string) => {
    setForm(prev => ({
      ...prev,
      events: prev.events.map(e => (e.id === id ? { ...e, [field]: value } : e)),
    }));
  };

  const handleChangeEventDay = (id: string, day: number) => {
    setForm(prev => ({
      ...prev,
      events: prev.events.map(e => (e.id === id ? { ...e, day } : e)),
    }));
  };

  // ── Per-location field handlers ───────────────────────────────────────────

  const handleLocationField = (
    locId: string,
    field: 'name' | 'category',
    value: string,
  ) => {
    setForm(prev => ({
      ...prev,
      locations: prev.locations.map(l =>
        l.id !== locId ? l : { ...l, [field]: value },
      ),
    }));
  };

  const handleLocationRangeChange = (
    locId: string,
    field: 'startDate' | 'endDate',
    value: string,
  ) => {
    setForm(prev => {
      const updatedLocations = prev.locations.map(l => {
        if (l.id !== locId) return l;
        const next = { ...l, [field]: value };
        if (field === 'startDate') {
          if (!next.endDate || next.endDate < value) next.endDate = value;
        }
        return next;
      });

      // After the range change, recompute valid day set and clamp events.
      const nextSet = new Set<number>([dayNumber]);
      for (const l of updatedLocations) {
        const r = tryExpandRange(l.startDate, l.endDate);
        if (r) r.forEach(d => nextSet.add(d));
      }
      const nextDays = Array.from(nextSet);
      const reassignedHere: string[] = [];
      const nextEvents = prev.events.map(e => {
        if (nextDays.includes(e.day)) return e;
        const clamped = clampEventDay(e.day, nextDays);
        reassignedHere.push(e.id);
        return { ...e, day: clamped };
      });
      if (reassignedHere.length) flashReassigned(reassignedHere);
      return { ...prev, locations: updatedLocations, events: nextEvents };
    });
  };

  const handleLocationMapsUrlChange = (locId: string, url: string) => {
    setForm(prev => ({
      ...prev,
      locations: prev.locations.map(l => {
        if (l.id !== locId) return l;
        const isOriginal = url === l.originalMapsUrl;
        return {
          ...l,
          mapsUrl: url,
          coordsSource: isOriginal ? 'existing' : 'extracted',
          extractState: isOriginal ? 'success' : 'idle',
          extractError: null,
        };
      }),
    }));
  };

  const handleExtractForLocation = async (locId: string, url: string) => {
    setForm(prev => ({
      ...prev,
      locations: prev.locations.map(l =>
        l.id !== locId ? l : { ...l, extractState: 'loading', extractError: null },
      ),
    }));
    try {
      const result = await extractLocation(url);
      setForm(prev => ({
        ...prev,
        locations: prev.locations.map(l =>
          l.id !== locId
            ? l
            : {
                ...l,
                extractState: 'success',
                coordinates: result.coordinates,
                address: result.address,
                coordsSource: 'extracted',
                extractError: null,
              },
        ),
      }));
    } catch (e) {
      setForm(prev => ({
        ...prev,
        locations: prev.locations.map(l =>
          l.id !== locId
            ? l
            : { ...l, extractState: 'error', extractError: (e as Error).message },
        ),
      }));
    }
  };

  // ── Submit ────────────────────────────────────────────────────────────────

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    if (!form.dayTitle.trim()) {
      setValidationError(addMessages.validationTitleRequired);
      return;
    }
    if (!form.city.trim()) {
      setValidationError(addMessages.validationCityRequired);
      return;
    }
    for (const loc of form.locations) {
      if (!loc.startDate || !loc.endDate) {
        setValidationError(addMessages.validationDateRequired);
        return;
      }
      try {
        expandRange(loc.startDate, loc.endDate);
      } catch (err) {
        const msg = (err as Error).message;
        setValidationError(
          /before start/i.test(msg)
            ? addMessages.validationRangeInverted
            : addMessages.validationRangeOutOfTrip,
        );
        return;
      }
      if (loc.coordsSource === 'extracted' && loc.extractState !== 'success') {
        setValidationError(addMessages.validationMapsRequired);
        return;
      }
    }
    if (!dayData || !allDays) return;

    // For each location: compute new range + diff.
    interface LocationPlan {
      id: string;
      body: UpdateLocationBody;
      oldDays: number[];
      newDays: number[];
    }
    const plans: LocationPlan[] = form.locations.map(loc => {
      const newDays = expandRange(loc.startDate, loc.endDate);
      return {
        id: loc.id,
        body: {
          name: loc.name.trim(),
          category: loc.category,
          coordinates: loc.coordinates,
          city: form.city.trim(),
          summary: loc.name.trim(),
          description: loc.name.trim(),
          address: loc.address,
          openingHours: null,
          estimatedCost: null,
          itineraryDays: newDays,
          imageUrls: [],
          externalLinks: loc.mapsUrl
            ? [{ label: 'Google Maps', url: loc.mapsUrl }]
            : [],
        },
        oldDays: loc.originalDays,
        newDays,
      };
    });

    // Build a map from day → { locIds to add, locIds to remove, events }.
    interface DaySnapshot {
      existing: ItineraryDay | null;
      addLocIds: Set<string>;
      removeLocIds: Set<string>;
      events: { time: string; label: string }[];
    }
    const byDay = new Map<number, DaySnapshot>();
    const ensure = (d: number): DaySnapshot => {
      let snap = byDay.get(d);
      if (!snap) {
        snap = {
          existing: allDays.find(x => x.day === d) ?? null,
          addLocIds: new Set(),
          removeLocIds: new Set(),
          events: [],
        };
        byDay.set(d, snap);
      }
      return snap;
    };

    // Collect add/remove sets per day from each location plan.
    for (const plan of plans) {
      for (const d of plan.newDays) ensure(d).addLocIds.add(plan.id);
      for (const d of plan.oldDays) {
        if (!plan.newDays.includes(d)) ensure(d).removeLocIds.add(plan.id);
      }
    }

    // Place events onto the day they're assigned to. Only days that are in
    // addLocIds (i.e. receiving locations) should receive events from the form —
    // we intentionally drop events targeting days that are being stripped.
    for (const evt of form.events) {
      if (!evt.time && !evt.label) continue;
      const snap = byDay.get(evt.day);
      if (!snap) continue; // defensive; shouldn't happen after clamping
      if (snap.addLocIds.size === 0) continue; // day is a strip-only day
      snap.events.push({ time: evt.time, label: evt.label });
    }

    // Build payloads.
    const daysToPersist: CreateItineraryDayBody[] = [];
    const daysToStrip: { day: number; body: UpdateItineraryDayBody }[] = [];

    for (const [day, snap] of byDay) {
      if (snap.addLocIds.size > 0) {
        const existingLocIds = snap.existing?.locationIds ?? [];
        const mergedLocIds = Array.from(
          new Set(
            [...existingLocIds, ...snap.addLocIds]
              .filter(id => !snap.removeLocIds.has(id)),
          ),
        );
        const dayDate = snap.existing?.date ?? dayNumberToDate(day);
        const dayTitle = day === dayNumber ? form.dayTitle.trim() : (snap.existing?.title ?? form.dayTitle.trim());
        const dayCity = day === dayNumber ? form.city.trim() : (snap.existing?.city ?? form.city.trim());
        daysToPersist.push({
          day,
          date: dayDate,
          city: dayCity,
          title: dayTitle,
          locationIds: mergedLocIds,
          events: snap.events,
        });
      } else if (snap.removeLocIds.size > 0 && snap.existing) {
        // Strip-only day: remove the location IDs, keep existing events and
        // title/city untouched.
        const mergedLocIds = (snap.existing.locationIds ?? []).filter(
          id => !snap.removeLocIds.has(id),
        );
        daysToStrip.push({
          day,
          body: {
            date: snap.existing.date,
            city: snap.existing.city,
            title: snap.existing.title,
            locationIds: mergedLocIds,
            events: snap.existing.events ?? [],
          },
        });
      }
    }

    const payload: UpdateItineraryPayload = {
      locationUpdates: plans.map(p => ({ id: p.id, body: p.body, oldDays: p.oldDays })),
      daysToPersist,
      daysToStrip,
    };

    try {
      await update.submit(payload);
      showToast(editMessages.successToast, 'success');
      setTimeout(() => navigate('/itinerary'), REDIRECT_DELAY_MS);
    } catch (err) {
      showToast((err as Error).message ?? editMessages.errorToast, 'error');
    }
  };

  // ── Derived state ─────────────────────────────────────────────────────────

  const isDataLoading = daysLoading || locationsLoading;
  const isNotFound = isValidDay && !daysLoading && dayData === null;

  return (
    <main className="pt-20 min-h-dvh">
      <AnimatePresence>
        {toast && (
          <motion.div
            key="toast"
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.25 }}
            role={toast.type === 'error' ? 'alert' : 'status'}
            aria-live={toast.type === 'error' ? 'assertive' : 'polite'}
            className={`fixed top-24 left-1/2 -translate-x-1/2 z-50 px-6 py-3 rounded-full text-sm font-semibold shadow-lg ${
              toast.type === 'success' ? 'bg-emerald-500 text-white' : 'bg-red-500 text-white'
            }`}
          >
            {toast.message}
          </motion.div>
        )}
      </AnimatePresence>

      <div className="max-w-3xl mx-auto px-4 py-12">
        {isNotFound && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4 }}
          >
            <EmptyState
              title={editMessages.notFoundTitle}
              description={editMessages.notFoundDescription}
            />
            <div className="mt-6 text-center">
              <Link to="/itinerary" className="text-sm text-primary hover:underline transition-colors">
                {editMessages.backToItinerary}
              </Link>
            </div>
          </motion.div>
        )}

        {isValidDay && !isNotFound && (
          <>
            <motion.h1
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6 }}
              className="font-['Playfair_Display'] text-4xl md:text-5xl font-bold tracking-tight text-text-base"
            >
              {editMessages.pageTitle}
            </motion.h1>
            <motion.p
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.1 }}
              className="text-muted mt-2 mb-10"
            >
              {editMessages.pageSubtitle}
            </motion.p>

            <motion.form
              id={formId}
              onSubmit={handleSubmit}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.15 }}
              className="space-y-8"
            >
              {/* ── Day Information ─────────────────────────────────────── */}
              <div className="rounded-xl bg-white/10 dark:bg-black/40 backdrop-blur-md border-l-4 border-accent border-white/20 shadow-xl p-6 space-y-6">
                <p className={sectionHeadingClass}>{editMessages.dayInfoLabel}</p>

                {isDataLoading ? (
                  <div className="space-y-4">
                    <SkeletonLoader className="w-full h-10" />
                    <SkeletonLoader className="w-full h-10" />
                    <SkeletonLoader className="w-2/3 h-10" />
                  </div>
                ) : (
                  <>
                    {/* Read-only day date + editing badge */}
                    <div>
                      <p className={labelClass}>{editMessages.dayDateReadOnlyLabel}</p>
                      <div className="flex items-center gap-3">
                        <div className="flex-1 bg-surface border border-bg rounded-lg px-3 py-2.5 text-sm text-muted">
                          {dayData?.date}
                        </div>
                        <span className="flex-shrink-0 inline-flex items-center px-3 py-1.5 rounded-full text-xs font-semibold text-white bg-accent">
                          {editMessages.editingBadgePrefix} {dayNumber}
                        </span>
                      </div>
                    </div>

                    {/* Day title */}
                    <div>
                      <label htmlFor="day-title" className={labelClass}>
                        {addMessages.titleLabel}
                      </label>
                      <input
                        id="day-title"
                        type="text"
                        value={form.dayTitle}
                        onChange={e => handleDayField('dayTitle', e.target.value)}
                        placeholder={addMessages.titlePlaceholder}
                        className={inputClass}
                      />
                    </div>

                    {/* City */}
                    <div>
                      <label htmlFor="city" className={labelClass}>
                        {addMessages.cityLabel}
                      </label>
                      <input
                        id="city"
                        type="text"
                        value={form.city}
                        onChange={e => handleDayField('city', e.target.value)}
                        placeholder={addMessages.cityPlaceholder}
                        className={inputClass}
                      />
                    </div>

                    {/* Events */}
                    <div>
                      <p className={labelClass}>{addMessages.eventsLabel}</p>
                      <EventsList
                        events={form.events}
                        onAdd={handleAddEvent}
                        onRemove={handleRemoveEvent}
                        onChange={handleChangeEvent}
                        onChangeDay={handleChangeEventDay}
                        addButtonLabel={addMessages.eventsAddButton}
                        timePlaceholder={addMessages.eventsTimePlaceholder}
                        labelPlaceholder={addMessages.eventsLabelPlaceholder}
                        removeAriaLabel={addMessages.eventsRemoveAriaLabel}
                        timeAriaLabel={addMessages.eventsTimeAriaLabel}
                        descriptionAriaLabel={addMessages.eventsDescriptionAriaLabel}
                        dayAriaLabel={addMessages.eventsDayAriaLabel}
                        dayDisabledHint={addMessages.eventsDayDisabledHint}
                        dayOptions={dayOptions}
                        reassignedEventIds={reassignedIds}
                        reassignedPillLabel={addMessages.eventsReassignedPill}
                      />
                    </div>
                  </>
                )}
              </div>

              {/* ── Locations ───────────────────────────────────────────── */}
              <div className="rounded-xl bg-white/10 dark:bg-black/40 backdrop-blur-md border-l-4 border-accent border-white/20 shadow-xl p-6 space-y-6">
                <p className={sectionHeadingClass}>{editMessages.locationsLabel}</p>

                {isDataLoading ? (
                  <div className="space-y-4">
                    <SkeletonLoader className="w-full h-10" />
                    <SkeletonLoader className="w-full h-10" />
                    <SkeletonLoader className="w-full h-10" />
                  </div>
                ) : form.locations.length === 0 ? (
                  <p className="text-muted text-sm">{editMessages.notFoundDescription}</p>
                ) : (
                  <div className="space-y-8">
                    {form.locations.map((loc, idx) => {
                      const cfg = categoryConfig[loc.category];
                      const mapsInputState =
                        loc.coordsSource === 'existing' ? 'success' : loc.extractState;
                      const mapsInputError =
                        loc.coordsSource === 'extracted' ? loc.extractError : null;

                      return (
                        <div key={loc.id}>
                          {idx > 0 && (
                            <div className="border-t border-white/10 mb-8" />
                          )}

                          {/* Location header */}
                          <div className="flex items-center gap-2 mb-4">
                            <div
                              className="w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0"
                              style={{ backgroundColor: cfg.colour }}
                            >
                              <cfg.Icon size={10} color="white" />
                            </div>
                            <span className="text-xs font-semibold uppercase tracking-wider text-muted">
                              {editMessages.locationLabel} {idx + 1}
                            </span>
                          </div>

                          <div className="space-y-4">
                            {/* Location name */}
                            <div>
                              <label
                                htmlFor={`loc-name-${loc.id}`}
                                className={labelClass}
                              >
                                {addMessages.titleLabel}
                              </label>
                              <input
                                id={`loc-name-${loc.id}`}
                                type="text"
                                value={loc.name}
                                onChange={e =>
                                  handleLocationField(loc.id, 'name', e.target.value)
                                }
                                placeholder={addMessages.titlePlaceholder}
                                className={inputClass}
                              />
                            </div>

                            {/* Category */}
                            <div>
                              <label
                                htmlFor={`loc-category-${loc.id}`}
                                className={labelClass}
                              >
                                {addMessages.categoryLabel}
                              </label>
                              <select
                                id={`loc-category-${loc.id}`}
                                value={loc.category}
                                onChange={e =>
                                  handleLocationField(
                                    loc.id,
                                    'category',
                                    e.target.value as LocationCategory,
                                  )
                                }
                                className={inputClass}
                              >
                                {CATEGORY_OPTIONS.map(cat => (
                                  <option key={cat} value={cat}>
                                    {categoryConfig[cat].label}
                                  </option>
                                ))}
                              </select>
                            </div>

                            {/* Range */}
                            <div>
                              <p className={labelClass}>{editMessages.locationRangeLabel}</p>
                              <div className="grid grid-cols-2 gap-3">
                                <div>
                                  <label
                                    htmlFor={`loc-from-${loc.id}`}
                                    className="block text-xs font-medium text-muted mb-1"
                                  >
                                    {editMessages.editRangeFromLabel}
                                  </label>
                                  <input
                                    id={`loc-from-${loc.id}`}
                                    type="date"
                                    value={loc.startDate}
                                    min={DEPARTURE_DATE}
                                    max={RETURN_DATE}
                                    onChange={e =>
                                      handleLocationRangeChange(loc.id, 'startDate', e.target.value)
                                    }
                                    className={inputClass}
                                  />
                                </div>
                                <div>
                                  <label
                                    htmlFor={`loc-to-${loc.id}`}
                                    className="block text-xs font-medium text-muted mb-1"
                                  >
                                    {editMessages.editRangeToLabel}
                                  </label>
                                  <input
                                    id={`loc-to-${loc.id}`}
                                    type="date"
                                    value={loc.endDate}
                                    min={loc.startDate || DEPARTURE_DATE}
                                    max={RETURN_DATE}
                                    onChange={e =>
                                      handleLocationRangeChange(loc.id, 'endDate', e.target.value)
                                    }
                                    className={inputClass}
                                  />
                                </div>
                              </div>
                            </div>

                            {/* Maps URL */}
                            <MapsUrlInput
                              value={loc.mapsUrl}
                              onChange={url =>
                                handleLocationMapsUrlChange(loc.id, url)
                              }
                              onExtract={url =>
                                handleExtractForLocation(loc.id, url)
                              }
                              state={mapsInputState}
                              error={mapsInputError}
                              label={addMessages.mapsUrlLabel}
                              placeholder={addMessages.mapsUrlPlaceholder}
                              hint={addMessages.mapsUrlHint}
                            />

                            {(loc.coordsSource === 'existing' ||
                              loc.extractState === 'success') && (
                              <p className="text-xs text-muted font-mono">
                                {loc.coordinates.lat.toFixed(6)},{' '}
                                {loc.coordinates.lng.toFixed(6)}
                                {loc.address && (
                                  <span className="not-italic font-sans ml-2 normal-case">
                                    · {loc.address}
                                  </span>
                                )}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Validation error */}
              {validationError && (
                <p role="alert" className="text-red-500 text-sm">
                  {validationError}
                </p>
              )}

              {/* Submit */}
              {!isDataLoading && (
                <button
                  type="submit"
                  disabled={update.isLoading}
                  className="w-full py-3 rounded-lg bg-accent text-white font-semibold text-sm hover:opacity-90 disabled:opacity-60 transition-opacity cursor-pointer"
                >
                  {update.isLoading ? editMessages.submitting : editMessages.submitButton}
                </button>
              )}
            </motion.form>
          </>
        )}
      </div>
    </main>
  );
}
```

- [ ] **Step 2: Typecheck**

Run:
```bash
pnpm --filter client run typecheck
```
Expected: 0 errors.

- [ ] **Step 3: Commit hook + page together**

```bash
git add client/src/hooks/useUpdateItinerary.ts client/src/pages/EditItineraryPage.tsx
git commit -m "feat(client): per-location multi-day range in Edit flow"
```

---

### Task 11: Use `formatDayList` in `LocationPanel`

**Files:**
- Modify: `client/src/components/map/LocationPanel.tsx`

- [ ] **Step 1: Import `formatDayList` and use it**

At the top of the file, add the import:
```tsx
import { formatDayList } from '../../utils/dayRange';
```

Find the block rendering itineraryDays (around line 159-169 in current file):
```tsx
{location.itineraryDays.length > 0 && (
  <div className="flex gap-2.5">
    <Calendar size={14} className="text-muted mt-0.5 flex-shrink-0" />
    <div>
      <p className="text-xs text-muted font-medium">{mapMessages.panelDays}</p>
      <p className="text-text-base text-sm">
        {location.itineraryDays.map(d => `Day ${d}`).join(', ')}
      </p>
    </div>
  </div>
)}
```

Replace the inner `<p>` rendering with:
```tsx
<p className="text-text-base text-sm">
  {formatDayList(location.itineraryDays)}
</p>
```

- [ ] **Step 2: Typecheck**

Run:
```bash
pnpm --filter client run typecheck
```
Expected: 0 errors.

- [ ] **Step 3: Commit**

```bash
git add client/src/components/map/LocationPanel.tsx
git commit -m "feat(client): compress contiguous itineraryDays in LocationPanel"
```

---

### Task 12: Final build, test run, and manual verification

**Files:** (none modified)

- [ ] **Step 1: Full client typecheck + test run**

Run:
```bash
pnpm --filter client run typecheck
pnpm --filter client exec vitest run
```
Expected: typecheck passes; all tests green.

- [ ] **Step 2: Full server typecheck + build**

Run:
```bash
pnpm --filter server run typecheck
pnpm --filter server run build
```
Expected: both exit 0.

- [ ] **Step 3: Client production build**

Run:
```bash
pnpm --filter client run build
```
Expected: exits 0.

- [ ] **Step 4: Start both servers and run the manual checklist**

Terminal 1:
```bash
pnpm --filter server dev
```

Terminal 2:
```bash
pnpm --filter client dev
```

Open http://localhost:5173 and walk through every scenario below. Check the relevant server log / `itinerary.json` for state after each one.

Manual scenarios (from the spec's test plan):

1. **Add single-day location** (e.g. a restaurant on Dec 5). Confirm Itinerary page shows exactly one day card with the location. Pin panel shows `Day 16`.
2. **Add multi-day accommodation** Dec 10 → Dec 12. Confirm 3 day cards on Itinerary each reference the location. Pin panel shows `Day 21 → Day 23`.
3. **Add multi-day location with events** — e.g. Day 21 "15:00 Check-in", Day 22 "08:00 Breakfast", Day 23 "11:00 Check-out". Confirm each event appears only on its assigned day card.
4. **Overlap existing day** — pick a range that includes an existing day with another location. After refetch, both locations appear on that day. No duplicate locationIds in `itinerary.json`.
5. **Retry safety** — with DevTools Network set to "Offline", submit a multi-day range. First POSTs may succeed before the throttle engages; after error toast, flip back to "Online" and click Submit again. Confirm no duplicate locationIds in `itinerary.json` for any day.
6. **Edit, shrink range** — pick an existing multi-day location, shrink endDate by one day. Confirm the now-excluded day loses the locationId; its events remain (as documented).
7. **Edit, extend range** — extend endDate by one day. New day is created (if absent) or appended (if exists) with the location.
8. **Edit, inverted range** — set endDate < startDate. Inline validation blocks submit.
9. **Edit single-day location** — no regression; `itineraryDays` stays length 1.
10. **Dark mode + mobile viewport (375px)** — open Add and Edit pages, verify no horizontal overflow on event rows with day selector.

- [ ] **Step 5: If everything passes, tag the commit for rollback reference**

```bash
git log --oneline -15
```

No separate commit — this task is verification only.

---

## Self-review

**Spec coverage check:**

| Spec requirement | Covered by |
|---|---|
| Date range inputs on Add | Task 9 |
| Date range inputs on Edit (per-location) | Task 10 |
| Event day dropdown `Day N · date` | Task 4 (component) + Tasks 9/10 (wiring) |
| Event clamp on range shrink + reassigned pill | Tasks 9 (Add) + 10 (Edit) |
| Server `addLocation` dedup | Task 3 |
| `dayRange` utilities | Task 2 |
| `LocationPanel` uses `formatDayList` | Task 11 |
| Fix `EditItineraryPage.tsx:263` bug | Task 10 (rewrite replaces the hardcode) |
| New message keys | Task 5 + committed in Tasks 9/10 |
| Retry safety in `useCreateItinerary` | Task 7 |
| Multi-day orchestration in `useUpdateItinerary` | Task 8 |
| All-categories range (not accommodation-only) | Tasks 9/10 (no category gating in the form) |
| Manual test plan | Task 12 |
| Unit tests for `dayRange` | Task 2 |

**Placeholder scan:** no TBD/TODO strings; every step shows code or a concrete command; types and names are used consistently between tasks (`FormEvent`, `DayOption`, `LocationEntry`).

**Type consistency:** `AddItineraryPayload { location, days }` defined in Task 6, consumed in Task 7 and Task 9. `UpdateItineraryPayload { locationUpdates, daysToPersist, daysToStrip }` defined in Task 6, consumed in Task 8 and Task 10. `DayOption` exported from `EventsList.tsx` in Task 4, imported in Task 9 and Task 10.

**Commit hygiene:** each commit leaves the tree typecheck-green. Tasks 5, 6, 7, 8 intentionally defer commits to be bundled with their first typecheck-green consumer task (9 or 10).
