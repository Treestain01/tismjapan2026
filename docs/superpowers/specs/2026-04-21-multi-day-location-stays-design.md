# Multi-Day Location Stays — Design

**Status:** Approved · **Date:** 2026-04-21 · **Scope:** `AddItineraryPage`, `EditItineraryPage`, `useCreateItinerary`, `useUpdateItinerary`, `EventsList`, `LocationPanel`, one server repository method.

## Problem

Today, adding a location to the itinerary ties it to exactly one day (`AddItineraryPage.tsx:127` hardcodes `itineraryDays: [day]`). A hotel stay that spans multiple nights cannot be represented. Events live on an `ItineraryDay` and have no user-facing date — they are implicitly the day's date.

Users need to:
1. Assign a location to a range of consecutive days (especially accommodations, but allowed for every category).
2. Pick the specific day each event belongs to when a location spans multiple days.

## Non-goals

- Adding a `locationId` field to `ItineraryEvent` (proper event-to-location attribution).
- DELETE endpoints for locations or days.
- Concurrent-edit conflict resolution (single-user app).
- Non-contiguous day ranges (e.g., "stay Day 21 and Day 25 but not Day 22–24"). Ranges are always contiguous.

## Decisions (locked during brainstorm)

| # | Decision |
|---|---|
| 1 | Date range expressed as `startDate` + `endDate` (From → To). When `startDate` is picked, `endDate` auto-mirrors it. |
| 2 | All categories support multi-day range, not just `accommodation`. |
| 3 | Event day selector is a dropdown constrained to `[startDate..endDate]`, showing `Day N · <date>` options. |
| 4 | Events render as a flat list with a per-event day selector column (no grouping by day). |

## Data model — server

**Unchanged.** `Location.itineraryDays: number[]` already supports a range. `ItineraryEvent { time, label }` stays as-is; event "date" is implicit from the `ItineraryDay` the event lives on. `CreateItineraryDayBody` and `UpdateItineraryDayBody` unchanged.

## Data model — client

- `AddItineraryPayload` / `UpdateItineraryPayload` reshape to carry multiple days in one submit. The client orchestrates a sequence of per-day POSTs/PUTs against the existing endpoints.
- A transient client-only field `day: number` is added to each event row in component state for the selector. It is **not** persisted to the server — it determines which day's payload the event lands in.

```ts
// Client-only form event shape
interface FormEvent {
  id: string;        // client UUID for React keys
  day: number;       // transient — picks which ItineraryDay to attach to
  time: string;
  label: string;
}
```

## Server change — one line of robustness

`server/src/repositories/itinerary.repository.ts` → `addLocation` currently blindly concatenates `locationIds` via `array_cat` (SQL path) and `[...existing, ...new]` (JSON path). This is not idempotent: a retry after a partial-write failure duplicates IDs.

**Fix:** deduplicate before writing.

- SQL path: replace `array_cat(location_ids, ${locationIds}::text[])` with a dedup'd set — `(SELECT array_agg(DISTINCT id) FROM unnest(location_ids || ${locationIds}::text[]) AS t(id))` or equivalent.
- JSON path: `Array.from(new Set([...existing, ...new]))`.

This makes every `POST /api/itinerary` idempotent on the `locationIds` dimension, which is the foundation for retry-safe client orchestration below.

Events are still appended (not dedup'd) — the server has no identity for events, so dedup would risk false positives. The client avoids duplicate-event writes by only sending events on the first successful pass (see failure model).

## UX — AddItineraryPage

### Layout

1. **Date range** (replaces single date input):
   - Two date inputs side-by-side: `startDate` (label: "From") and `endDate` (label: "To").
   - Both bounded by `min="2026-11-20"` and `max="2026-12-15"` (trip window).
   - Picking `startDate` auto-sets `endDate = startDate` if empty or if `endDate < startDate`.
   - The existing Day badge becomes a range indicator next to the inputs:
     - Single day: `Day 21 · Dec 10`
     - Range: `Day 21 → Day 23 · 3 days`
2. **Title, City, Category** — unchanged.
3. **Maps URL** — unchanged.
4. **Events** — each row gains a Day selector:
   ```
   [Day 21 · Dec 10 ▼]  [15:00]  [Check-in to ryokan]  [×]
   ```
   - Dropdown options come from the current `[startDate..endDate]` range.
   - New events default `day = startDay`.
   - When range is not yet valid, selector is disabled with inline hint: "Pick a date range first".

### Validation (inline, blocks submit)

- `startDate` required.
- `endDate` required; must be ≥ `startDate`; must be ≤ return date.
- `startDate` ≥ departure date.
- Every event's `day` must be within the current range. (Enforced by clamping on range change — see below.)

### Dynamic reactions

- When the range shrinks such that an event's `day` falls outside the new range, the event's `day` is clamped to the nearest valid day and the row shows an amber pill `reassigned` for 4 seconds. No silent data drift.
- Category change does not affect the range.

## UX — EditItineraryPage

### Conceptual shift

The range moves from **day-level** to **location-level**. The form still loads from a specific day (`/edit/:day`), but each location card now owns its own `startDate`/`endDate`, read from `location.itineraryDays`.

### Loading

1. Fetch all itinerary days and all locations (already done).
2. For each location referenced by the URL's day, read its `itineraryDays`. That determines each location card's range.
3. Build `loadedDays = ({ URL day } ∪ every edited location's `itineraryDays`)`. For every day in that set, collect its events into the form's flat list, each tagged with `day = <source day>`. This guarantees the URL day's events always load even in the (defensive) case that no location's range currently contains it.
4. The day-level heading becomes a label only — no editable date.

### Submit algorithm

For each edited location:

```
oldDays = location.itineraryDays    (from pre-fill)
newDays = expandRange(form.startDate, form.endDate)

toRemove  = oldDays \ newDays
toPersist = newDays
```

Sequence (strictly sequential across days; locations in parallel are fine only for the `updateLocation` call):

1. For each day in `toRemove`: PUT `/api/itinerary/:day` with `locationIds` minus this location (events untouched — they remain on the day even if orphaned from this location).
2. For each day in `toPersist`:
   - If the day exists on the server: PUT with `locationIds` ∪ {this location}, events = form events whose `day === thisDay`.
   - If not: POST with the same payload; server creates it.
3. After all day writes succeed: `updateLocation(id, { ..., itineraryDays: newDays })`.

Location update is **last** so that if day writes fail, the location's `itineraryDays` still matches reality (retry can progress from truth).

### Pre-existing bug this fix removes

`EditItineraryPage.tsx:263` hardcodes `itineraryDays: [newDay]`. Editing a multi-day location via the per-day pencil silently shrinks it back to one day. The new flow reads `oldDays` from `location.itineraryDays` and writes the computed `newDays`.

## Orchestration — useCreateItinerary

```
1. addCity(city)                          // already idempotent
2. createLocation({..., itineraryDays: newDays})
3. for each day in newDays (sequential):
     POST /api/itinerary {day, date, city, title, locationIds:[locId], events: eventsForDay}
```

**Why sequential, not parallel:** the server's `addLocation` path writes with transactions per day, but running N parallel POSTs against `itinerary_days` could race on the same day if the user picks a range covering an already-existing day. Sequential is simpler to reason about and the range is always ≤ 26 days.

**Failure model:** any throw rethrows out of `submit`. Form state is preserved. Because `addLocation` is now idempotent on `locationIds` (server change above), retrying the submit converges to the correct `locationIds` state without duplicates.

Events are a weaker story — the server has no event identity and we do not dedup them. To avoid duplicate event writes on in-session retry, `useCreateItinerary` tracks `completedDays: Set<number>` local to the hook across retries within a single mount; days already persisted are skipped on retry.

**Known limitation (explicit, not silent):** a cross-session retry (reload → resubmit) bypasses `completedDays` and would duplicate events on days that succeeded before reload. This is an accepted trade-off for a single-user personal app; the user-visible effect is duplicate event rows on the affected day, which can be cleaned up by editing that day. Documenting here so it is not mistaken for a bug.

## Rendering — verified, one polish change

- **ItineraryPage.tsx:87** — filter `day.locationIds.includes(l.id)` already correctly includes a multi-day location on every day it belongs to. ✓
- **LocationPanel.tsx:165** — renders `Day 10, Day 11, Day 12`. Polish: compress contiguous runs into `Day 10 → Day 12`, keep non-contiguous as comma list. Utility: `formatDayList(days: number[]) → string`.
- **MapView, LocationPin, BudgetPage** — no changes.

## New pure-functional utilities (unit-testable)

File: `client/src/utils/dayRange.ts`

```ts
// Nov 20, 2026 = Day 1. No timezone math — use UTC or fixed local.
export function dateToDayNumber(dateStr: string): number;
export function dayNumberToDate(day: number): string;

// Returns contiguous day numbers from startDate → endDate inclusive.
// Throws if endDate < startDate, or if either falls outside the trip window.
export function expandRange(startDate: string, endDate: string): number[];

// e.g., [21, 22, 23] → "Day 21 → Day 23"
//       [21, 23]     → "Day 21, Day 23"
//       [21, 22, 25] → "Day 21 → Day 22, Day 25"
export function formatDayList(days: number[]): string;

// Clamp eventDay to [min(range), max(range)] when outside.
export function clampEventDay(eventDay: number, range: number[]): number;
```

These are the single source of truth for date/day math — `AddItineraryPage` and `EditItineraryPage` both import them instead of each re-implementing `dateToDayNumber`.

## Accessibility

- Event Day dropdown has `aria-label` sourced from messages.
- Amber "reassigned" pill uses `role="status"` `aria-live="polite"`.
- Date range inputs retain current `id`/`label` pairing; "From" and "To" labels live in `add.messages.ts` and `edit.messages.ts`.
- Disabled event-day selector has `aria-disabled="true"` and the hint text carries `aria-describedby`.

## Messages to add (i18n rule — no hardcoded strings)

- `add.messages.ts`: `dateFromLabel`, `dateToLabel`, `rangeBadgeSingle` (template), `rangeBadgeMulti` (template), `eventDayLabel`, `eventDayAriaLabel`, `eventDayDisabledHint`, `eventReassignedPill`, `validationRangeInverted`, `validationRangeOutOfTrip`.
- `edit.messages.ts`: `locationRangeLabel`, `editRangeFromLabel`, `editRangeToLabel`.

## Test plan

### Automated (Vitest — pure utils)

- `dateToDayNumber` / `dayNumberToDate` round-trip for trip window.
- `expandRange` — single day, multi-day, inverted (throws), out-of-window (throws).
- `formatDayList` — contiguous, non-contiguous, single, empty.
- `clampEventDay` — inside range, below range, above range.

### Manual (browser, dark + light, mobile + desktop)

1. Add single-day location — identical to pre-change behaviour (regression guard).
2. Add multi-day accommodation Dec 10 → 12 — appears on 3 day cards; pin panel shows `Day 21 → Day 23`.
3. Events split across 2 of 3 days — appear only on the correct day cards.
4. Add range overlapping an existing day with another location — both locations render on that day after refetch; no duplicate IDs.
5. Simulate second-POST failure (DevTools throttle / block), refetch, resubmit — idempotent convergence.
6. Edit, shrink range 3 → 2 — removed day loses the locationId; orphan events remain (documented).
7. Edit, extend range — new day(s) created with empty events; existing days' events preserved.
8. Edit, `endDate < startDate` — inline block.
9. Edit single-day location — no regression.
10. Dark mode + 375px viewport — no overflow on the 3-column event row (Day / Time / Label).

## Rollout

Single PR covering:
- `dayRange.ts` utility + unit tests.
- Server dedup patch to `addLocation` (JSON + SQL paths).
- `EventsList` component accepts `dayOptions` and `onChangeDay`.
- `AddItineraryPage` date range + event day selector.
- `EditItineraryPage` location-level range + refactored submit.
- `useCreateItinerary` / `useUpdateItinerary` multi-day orchestration with retry safety.
- `LocationPanel` uses `formatDayList`.
- New messages.

All commits must pass `pnpm --filter client run typecheck` and `pnpm --filter server run typecheck`.
