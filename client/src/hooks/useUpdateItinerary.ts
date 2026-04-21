import { useRef, useState, useEffect } from 'react';
import { updateLocation } from '../api/locations.api';
import {
  updateItineraryDay,
  createItineraryDay,
  fetchItinerary,
} from '../api/itinerary.api';
import type { UpdateItineraryPayload } from '../types';

export function useUpdateItinerary() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Guard against state updates after unmount (user navigates away during
  // in-flight submit).
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const safeSetIsLoading = (v: boolean) => {
    if (mountedRef.current) setIsLoading(v);
  };
  const safeSetError = (v: string | null) => {
    if (mountedRef.current) setError(v);
  };

  const submit = async (payload: UpdateItineraryPayload): Promise<void> => {
    safeSetIsLoading(true);
    safeSetError(null);
    try {
      // 1. Strip edited locations from days that no longer contain them.
      //    Sequential to keep ordering predictable in case a day appears
      //    in both daysToStrip and daysToPersist (pathological but safe).
      for (const { day, body } of payload.daysToStrip) {
        await updateItineraryDay(day, body);
      }

      // 2. Reconcile each target day. Fetch existing itinerary once as
      //    source of truth for create-vs-update decision. A concurrent
      //    mutation between this fetch and the subsequent write would
      //    surface as an update/create mismatch (404 or "already exists")
      //    and bubble up as an error toast — acceptable for this
      //    single-user personal app; retry converges.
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

      // 3. Update each location's own itineraryDays LAST. If a day write
      //    failed above, the location's stored range still matches
      //    pre-edit truth, so a retry can converge.
      await Promise.all(
        payload.locationUpdates.map(({ id, body }) => updateLocation(id, body)),
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      safeSetError(msg);
      throw e;
    } finally {
      safeSetIsLoading(false);
    }
  };

  return { submit, isLoading, error };
}
