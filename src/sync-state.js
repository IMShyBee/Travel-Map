export const syncMetaKey = 'trip-starmap-sync-v1';
export const recoveryKey = 'trip-starmap-recovery-v1';

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function readSyncMeta(storage) {
  try {
    const saved = JSON.parse(storage.getItem(syncMetaKey));
    return saved && typeof saved.userId === 'string' && Number.isInteger(saved.revision) && saved.revision >= 0
      ? { userId: saved.userId, revision: saved.revision, dirty: saved.dirty === true }
      : null;
  } catch {
    return null;
  }
}

export function writeSyncMeta(storage, { userId, revision, dirty }) {
  const meta = { userId, revision, dirty: dirty === true };
  storage.setItem(syncMetaKey, JSON.stringify(meta));
  return meta;
}

export function backupTripState(storage, state, reason) {
  storage.setItem(recoveryKey, JSON.stringify({
    createdAt: new Date().toISOString(),
    reason,
    state,
  }));
}

export function readRecoveryState(storage) {
  try {
    const recovery = JSON.parse(storage.getItem(recoveryKey));
    return recovery?.state?.schemaVersion === 1
      ? { createdAt: recovery.createdAt, reason: recovery.reason, state: recovery.state }
      : null;
  } catch {
    return null;
  }
}

export function startupAction(localMeta, remoteRevision) {
  if (!Number.isInteger(remoteRevision)) return { action: 'upload', revision: 1 };
  if (localMeta?.dirty) {
    return localMeta.revision === remoteRevision
      ? { action: 'upload', revision: remoteRevision + 1 }
      : { action: 'conflict' };
  }
  return { action: 'cloud' };
}

export function hasTripData(state) {
  return Boolean(
    Object.keys(state?.customTrips || {}).length
    || state?.removedSamples?.length
    || Object.keys(state?.sampleStates || {}).length
  );
}
