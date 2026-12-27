import { withTransaction, type Database, type Queryable } from '../db/pool.js';
import { todayInDhaka } from '../utils/dhaka-month.js';
import { conflict, notFound } from '../utils/errors.js';
import { isUniqueViolation } from '../utils/pg-errors.js';
import { writeAudit } from '../models/audit.model.js';
import * as locations from '../models/location.model.js';
import type { LocationRow } from '../models/location.model.js';

/**
 * Food-location rules.
 *
 * Locations are never permanently deleted because historical orders may
 * reference them. Deactivation is refused while orders for today or later still
 * have to be delivered from there.
 */

export interface LocationDeps {
  db: Database;
}

export interface CreateLocationInput {
  name: string;
  nameBn: string | null;
  description: string | null;
}

export interface UpdateLocationInput {
  name?: string;
  nameBn?: string | null;
  description?: string | null;
  isActive?: boolean;
}

export async function listLocations(deps: LocationDeps): Promise<LocationRow[]> {
  return locations.listActiveLocations(deps.db);
}

/** A single active location. An inactive one is reported as not found. */
export async function getLocation(deps: LocationDeps, id: number): Promise<LocationRow> {
  const row = await locations.findActiveLocationById(deps.db, id);

  if (!row) {
    throw notFound('No active location with that id.');
  }

  return row;
}

export async function createLocation(
  deps: LocationDeps,
  input: CreateLocationInput,
  actorUserId: number,
): Promise<LocationRow> {
  try {
    return await withTransaction(deps.db, async (tx) => {
      const row = await locations.insertLocation(tx, input);
      await writeAudit(tx, {
        actorUserId,
        action: 'location.created',
        entityType: 'food_location',
        entityId: row.id,
        metadata: { name: row.name },
      });
      return row;
    });
  } catch (error) {
    // Translate only the location-name constraint.
    // Primary-key collisions must not be reported as duplicate names.
    if (isUniqueViolation(error, 'food_locations_name_unique')) {
      throw conflict('LOCATION_ALREADY_EXISTS', 'A location with that name already exists.');
    }

    throw error;
  }
}

export async function updateLocation(
  deps: LocationDeps,
  id: number,
  patch: UpdateLocationInput,
  actorUserId: number,
): Promise<LocationRow> {
  try {
    return await withTransaction(deps.db, async (tx) => {
      // Whatever its state, so administrators can edit or reactivate locations
      // that normal reads hide.
      const existing = await locations.lockLocation(tx, id);
      if (!existing) throw notFound('No location with that id.');

      const closing = patch.isActive === false && existing.is_active;
      if (closing) await assertNoOpenOrders(tx, id);

      const updated = (await locations.updateLocation(tx, id, patch))!;
      await writeAudit(tx, {
        actorUserId,
        action: closing ? 'location.deactivated' : 'location.updated',
        entityType: 'food_location',
        entityId: id,
        metadata: { name: updated.name, fields: Object.keys(patch).sort() },
      });
      return updated;
    });
  } catch (error) {
    if (isUniqueViolation(error, 'food_locations_name_unique')) {
      throw conflict('LOCATION_ALREADY_EXISTS', 'A location with that name already exists.');
    }
    throw error;
  }
}

/**
 * Deactivate a location.
 *
 * Idempotent: deactivating an already-inactive location returns it unchanged.
 */
export async function deactivateLocation(
  deps: LocationDeps,
  id: number,
  actorUserId: number,
): Promise<LocationRow> {
  const existing = await locations.findLocationById(deps.db, id);
  if (existing && !existing.is_active) return existing;
  return updateLocation(deps, id, { isActive: false }, actorUserId);
}

async function assertNoOpenOrders(tx: Queryable, locationId: number): Promise<void> {
  const count = await locations.countOpenOrders(tx, locationId, todayInDhaka());
  if (count > 0) {
    throw conflict(
      'LOCATION_HAS_ACTIVE_ORDERS',
      `This location still has ${count} order(s) to deliver. Deliver or cancel them first.`,
    );
  }
}
