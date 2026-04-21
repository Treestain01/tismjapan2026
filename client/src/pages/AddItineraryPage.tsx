import { useState, useMemo, useId, useRef, useEffect } from 'react';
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
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navigateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (reassignTimerRef.current) clearTimeout(reassignTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (navigateTimerRef.current) clearTimeout(navigateTimerRef.current);
    };
  }, []);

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
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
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

    const locationId = creation.locationId;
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
      if (navigateTimerRef.current) clearTimeout(navigateTimerRef.current);
      navigateTimerRef.current = setTimeout(() => navigate('/itinerary'), REDIRECT_DELAY_MS);
    } catch (err) {
      const msg = err instanceof Error ? err.message : addMessages.errorToast;
      showToast(msg, 'error');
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
                addDisabled={dayOptions.length === 0}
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
