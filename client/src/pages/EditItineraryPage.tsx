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
  formatDayOptionLabel,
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
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navigateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (reassignTimerRef.current) clearTimeout(reassignTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (navigateTimerRef.current) clearTimeout(navigateTimerRef.current);
    };
  }, []);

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
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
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
        const msg = err instanceof Error ? err.message : String(err);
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
    //
    // Events are NOT deduped server-side. If a previous submit partially
    // succeeded (wrote events to some days), a re-submit will duplicate
    // those events on already-written days. For this single-user personal
    // app we accept this — see useCreateItinerary's note on the same
    // limitation and future fix.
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
        // Strip-only day: remove the location IDs, preserve existing
        // date/city/title AND events. Events come from the form-load
        // snapshot (snap.existing.events); a concurrent write between
        // load and submit would be silently overwritten here — accepted
        // trade-off for a single-user personal app.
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
      if (navigateTimerRef.current) clearTimeout(navigateTimerRef.current);
      navigateTimerRef.current = setTimeout(() => navigate('/itinerary'), REDIRECT_DELAY_MS);
    } catch (err) {
      const msg = err instanceof Error ? err.message : editMessages.errorToast;
      showToast(msg, 'error');
    }
  };

  // ── Derived state ─────────────────────────────────────────────────────────

  const isDataLoading = daysLoading || locationsLoading;
  const isNotFound = isValidDay && !daysLoading && dayData === null;
  const isInvalidParam = !isValidDay;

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
        {(isNotFound || isInvalidParam) && (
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
                        addDisabled={dayOptions.length === 0}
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
