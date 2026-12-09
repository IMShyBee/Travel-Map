export const tripStateKey = 'trip-starmap-state-v1';
export const tripStateSchemaVersion = 1;
export const legacyTripStateKeys = {
  customTrips: 'trip-starmap-plans-v1',
  removedSamples: 'trip-starmap-removed-samples-v1',
};

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function readStorage(storage, key) {
  try { return storage.getItem(key); } catch { return null; }
}

function parseJson(value) {
  if (!value) return null;
  try { return JSON.parse(value); } catch { return null; }
}

function normalizeSampleState(saved) {
  if (Array.isArray(saved)) return { days: saved, anchors: [], presentation: {} };
  if (!isRecord(saved)) return null;
  return {
    ...(Array.isArray(saved.days) ? { days: saved.days } : {}),
    anchors: Array.isArray(saved.anchors) ? saved.anchors : [],
    presentation: isRecord(saved.presentation) ? saved.presentation : {},
  };
}

export function normalizeTripState(state) {
  return {
    schemaVersion: tripStateSchemaVersion,
    customTrips: isRecord(state?.customTrips) ? state.customTrips : {},
    removedSamples: [...new Set(Array.isArray(state?.removedSamples) ? state.removedSamples.filter((id) => typeof id === 'string') : [])],
    sampleStates: Object.fromEntries(Object.entries(isRecord(state?.sampleStates) ? state.sampleStates : {})
      .flatMap(([id, saved]) => {
        const normalized = normalizeSampleState(saved);
        return normalized ? [[id, normalized]] : [];
      })),
  };
}

function clearLegacyState(storage, sampleTrips) {
  const keys = [legacyTripStateKeys.customTrips, legacyTripStateKeys.removedSamples,
    ...Object.values(sampleTrips).map((trip) => trip.storageKey).filter(Boolean)];
  for (const key of keys) {
    try { storage.removeItem(key); } catch { /* keep legacy data if cleanup fails */ }
  }
}

export function migrateLegacyTripState(storage, sampleTrips) {
  const customTrips = parseJson(readStorage(storage, legacyTripStateKeys.customTrips));
  const removedSamples = parseJson(readStorage(storage, legacyTripStateKeys.removedSamples));
  const sampleStates = {};
  for (const [id, trip] of Object.entries(sampleTrips)) {
    if (!trip.storageKey) continue;
    const normalized = normalizeSampleState(parseJson(readStorage(storage, trip.storageKey)));
    if (normalized) sampleStates[id] = normalized;
  }
  return normalizeTripState({ customTrips, removedSamples, sampleStates });
}

export function loadTripState(storage, sampleTrips) {
  const saved = parseJson(readStorage(storage, tripStateKey));
  if (saved?.schemaVersion === tripStateSchemaVersion) {
    clearLegacyState(storage, sampleTrips);
    return normalizeTripState(saved);
  }
  const migrated = migrateLegacyTripState(storage, sampleTrips);
  try {
    storage.setItem(tripStateKey, JSON.stringify(migrated));
    clearLegacyState(storage, sampleTrips);
  } catch { /* the legacy values remain available for the next attempt */ }
  return migrated;
}

export function saveTripState(storage, state) {
  const normalized = normalizeTripState(state);
  storage.setItem(tripStateKey, JSON.stringify(normalized));
  return normalized;
}
