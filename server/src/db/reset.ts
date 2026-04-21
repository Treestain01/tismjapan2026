/**
 * Destructive: wipes all itinerary/location/trip rows from Postgres, then
 * re-inserts from `*.prod.json` (falling back to the base `*.json` per resource).
 *
 * Usage:
 *   DATABASE_URL="postgresql://..." CONFIRM_RESET=yes \
 *     pnpm --filter tism-japan-server db:reset
 *
 * Both env vars are required. Without CONFIRM_RESET=yes the script refuses
 * to touch the database.
 */
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { neon } from '@neondatabase/serverless';
import type { Location, ItineraryDay, TripInfo } from '../types';

const DATABASE_URL = process.env.DATABASE_URL;
const CONFIRM = process.env.CONFIRM_RESET;

if (!DATABASE_URL) {
  console.error('DATABASE_URL is required. Aborting.');
  process.exit(1);
}
if (CONFIRM !== 'yes') {
  console.error(
    'Refusing to reset without CONFIRM_RESET=yes.\n' +
    'This script will TRUNCATE locations, itinerary_days, itinerary_events,\n' +
    'and trip_info, then re-seed from `*.prod.json` (with `*.json` fallback).\n' +
    '\n' +
    'Re-run with:  DATABASE_URL="..." CONFIRM_RESET=yes pnpm --filter tism-japan-server db:reset',
  );
  process.exit(1);
}

const DATA_DIR = join(__dirname, '../data');
const SCHEMA_PATH = join(__dirname, 'schema.sql');
const sql = neon(DATABASE_URL);

function loadJson<T>(baseFile: string, prodFile: string): T {
  const prodPath = join(DATA_DIR, prodFile);
  const basePath = join(DATA_DIR, baseFile);
  if (existsSync(prodPath)) {
    console.log(`  using ${prodFile}`);
    return JSON.parse(readFileSync(prodPath, 'utf-8')) as T;
  }
  console.log(`  using ${baseFile} (no prod override)`);
  return JSON.parse(readFileSync(basePath, 'utf-8')) as T;
}

async function run(): Promise<void> {
  console.log('--- DATABASE RESET ---');
  console.log(`target: ${DATABASE_URL!.replace(/:[^:@/]+@/, ':***@')}`);
  console.log();

  console.log('1. Ensuring schema exists…');
  const schema = readFileSync(SCHEMA_PATH, 'utf-8');
  // schema.sql contains CREATE TABLE IF NOT EXISTS statements separated by
  // blank lines; run each one individually because neon's template client
  // doesn't support multi-statement strings.
  const statements = schema
    .split(/;\s*\n/)
    .map(s => s.trim())
    .filter(s => s.length > 0);
  for (const stmt of statements) {
    await sql.query(stmt);
  }
  console.log('   schema ready');

  console.log('2. Truncating tables (RESTART IDENTITY CASCADE)…');
  await sql`TRUNCATE trip_info, itinerary_events, itinerary_days, locations RESTART IDENTITY CASCADE`;
  console.log('   tables cleared');

  console.log('3. Loading source data…');
  const locations = loadJson<Location[]>('locations.json', 'locations.prod.json');
  const itinerary = loadJson<ItineraryDay[]>('itinerary.json', 'itinerary.prod.json');
  const trip = loadJson<TripInfo>('trip.json', 'trip.prod.json');

  console.log(`4. Inserting ${locations.length} locations…`);
  for (const loc of locations) {
    await sql`
      INSERT INTO locations (
        id, name, category, lng, lat, city, summary, description, address,
        opening_hours, estimated_cost, itinerary_days, image_urls, external_links
      ) VALUES (
        ${loc.id}, ${loc.name}, ${loc.category},
        ${loc.coordinates.lng}, ${loc.coordinates.lat},
        ${loc.city}, ${loc.summary}, ${loc.description}, ${loc.address},
        ${loc.openingHours}, ${loc.estimatedCost},
        ${loc.itineraryDays}, ${loc.imageUrls},
        ${JSON.stringify(loc.externalLinks)}
      )
    `;
  }

  console.log(`5. Inserting ${itinerary.length} itinerary days + events…`);
  for (const day of itinerary) {
    await sql`
      INSERT INTO itinerary_days (day, date, city, title, location_ids)
      VALUES (${day.day}, ${day.date}, ${day.city}, ${day.title}, ${day.locationIds})
    `;
    const events = day.events ?? [];
    for (let i = 0; i < events.length; i++) {
      const evt = events[i];
      await sql`
        INSERT INTO itinerary_events (day, time, label, sort_order)
        VALUES (${day.day}, ${evt.time}, ${evt.label}, ${i})
      `;
    }
  }

  console.log('6. Inserting trip info…');
  await sql`
    INSERT INTO trip_info (id, title, departure_date, return_date, description, cities)
    VALUES (1, ${trip.title}, ${trip.departureDate}, ${trip.returnDate},
            ${trip.description}, ${trip.cities})
  `;

  console.log();
  console.log('Reset complete.');
}

run().catch(err => {
  console.error('Reset failed:', err);
  process.exit(1);
});
