export type LocationCategory =
  | 'attraction'
  | 'restaurant'
  | 'accommodation'
  | 'shopping'
  | 'transport';

export interface Location {
  id: string;
  name: string;
  category: LocationCategory;
  coordinates: { lng: number; lat: number };
  city: 'Fukuoka' | 'Nagasaki' | 'Kagoshima' | 'Yufuin';
  summary: string;
  description: string;
  address: string;
  openingHours: string | null;
  estimatedCost: string | null;
  itineraryDays: number[];
  imageUrls: string[];
  externalLinks: { label: string; url: string }[];
}

export interface ItineraryEvent {
  time: string;
  label: string;
}

export interface ItineraryDay {
  day: number;
  date: string;
  city: string;
  title: string;
  locationIds: string[];
  events?: ItineraryEvent[];
}

export interface GalleryImage {
  id: string;
  url: string;
  caption: string;
  locationId: string | null;
}

export interface BudgetSummary {
  totalEstimatedJPY: number;
  breakdown: { category: LocationCategory; totalJPY: number }[];
}

export interface TripInfo {
  title: string;
  departureDate: string;
  returnDate: string;
  description: string;
  cities: string[];
}

export interface CreateLocationBody {
  id: string;
  name: string;
  category: LocationCategory;
  coordinates: { lng: number; lat: number };
  city: string;
  summary: string;
  description: string;
  address: string;
  openingHours?: string | null;
  estimatedCost?: string | null;
  itineraryDays: number[];
  imageUrls: string[];
  externalLinks: { label: string; url: string }[];
}

export interface CreateItineraryDayBody {
  day: number;
  date: string;
  city: string;
  title: string;
  locationIds: string[];
  events?: { time: string; label: string }[];
}

export interface ExtractedLocation {
  name: string;
  coordinates: { lng: number; lat: number };
  mapsUrl: string;
  address: string;
}

export interface AddItineraryPayload {
  location: CreateLocationBody;
  days: CreateItineraryDayBody[]; // one per day in the range
}

export interface UpdateLocationBody {
  name: string;
  category: LocationCategory;
  coordinates: { lng: number; lat: number };
  city: string;
  summary: string;
  description: string;
  address: string;
  openingHours?: string | null;
  estimatedCost?: string | null;
  itineraryDays: number[];
  imageUrls: string[];
  externalLinks: { label: string; url: string }[];
}

export interface UpdateItineraryDayBody {
  date: string;
  city: string;
  title: string;
  locationIds: string[];
  events?: { time: string; label: string }[];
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
