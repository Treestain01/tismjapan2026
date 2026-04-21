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
