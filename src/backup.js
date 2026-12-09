import { normalizeTripState, tripStateSchemaVersion } from './state.js';

export const backupFormat = 'trip-starmap-backup-v1';

export function createTripBackup(state, exportedAt = new Date().toISOString()) {
  return {
    format: backupFormat,
    schemaVersion: tripStateSchemaVersion,
    exportedAt,
    photosIncluded: false,
    state: normalizeTripState(state),
  };
}

export function parseTripBackup(text) {
  let backup;
  try { backup = JSON.parse(text); } catch { throw new Error('备份文件不是有效的 JSON。'); }
  if (backup?.format !== backupFormat
    || backup.schemaVersion !== tripStateSchemaVersion
    || backup.state?.schemaVersion !== tripStateSchemaVersion) {
    throw new Error('备份文件格式或版本不受支持。');
  }
  return normalizeTripState(backup.state);
}
