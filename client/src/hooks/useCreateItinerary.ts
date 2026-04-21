import { useRef, useState } from 'react';
import { createLocation } from '../api/locations.api';
import { createItineraryDay } from '../api/itinerary.api';
import { addCity } from '../api/trip.api';
import type { AddItineraryPayload } from '../types';

export function useCreateItinerary() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Stable id for the location being created; regenerated only on full success
  // so in-session retries converge onto the same server row (server dedups
  // locationIds on append, and createLocation is only called when
  // locationCreatedRef.current is false).
  //
  // Known limitation (explicit, not silent): a cross-session retry (user
  // reloads the tab before completion) bypasses completedDaysRef and
  // would duplicate events on days that had already succeeded — the
  // server has no event identity and does not dedup events. For this
  // single-user personal app the cost is a few duplicate event rows on
  // affected days, which can be cleaned up by editing that day. If this
  // ever becomes important, add locationId to ItineraryEvent and dedup
  // server-side.
  const locationIdRef = useRef<string>(crypto.randomUUID());
  const completedDaysRef = useRef<Set<number>>(new Set());
  const locationCreatedRef = useRef<boolean>(false);

  const submit = async (payload: AddItineraryPayload): Promise<void> => {
    setIsLoading(true);
    setError(null);

    try {
      // addCity is idempotent (server no-ops on duplicates).
      await addCity(payload.location.city);

      // createLocation is NOT idempotent — only call once per submit cycle.
      if (!locationCreatedRef.current) {
        await createLocation(payload.location);
        locationCreatedRef.current = true;
      }

      // Sequential per-day POST so failures halt predictably.
      // Server dedups locationIds (see itinerary.repository.ts addLocation).
      for (const dayBody of payload.days) {
        if (completedDaysRef.current.has(dayBody.day)) continue;
        await createItineraryDay(dayBody);
        completedDaysRef.current.add(dayBody.day);
      }

      // Full success — regenerate id and reset refs so a new Add action
      // starts from a clean slate.
      locationIdRef.current = crypto.randomUUID();
      completedDaysRef.current = new Set();
      locationCreatedRef.current = false;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      throw e;
    } finally {
      setIsLoading(false);
    }
  };

  return { submit, isLoading, error, locationId: locationIdRef.current };
}
