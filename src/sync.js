import { supabase } from './auth.js';
import {
  backupTripState,
  hasTripData,
  readSyncMeta,
  startupAction,
  writeSyncMeta,
} from './sync-state.js';
import { normalizeTripState, saveTripState, tripStateSchemaVersion } from './state.js';

const listeners = new Set();
let storageRef;
let activeUserId = null;
let revision = 0;
let dirty = false;
let conflict = false;
let status = 'checking';
let notice = '';
let lastState = null;
let pendingState = null;
let saveTimer;
let flushing = false;
const requestTimeout = 12_000;

function withTimeout(request, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const error = new Error(message);
      error.name = 'SyncTimeoutError';
      reject(error);
    }, requestTimeout);
    Promise.resolve(request).then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

function currentView() {
  return { status, dirty, conflict, revision, notice };
}

function publish(patch = {}) {
  if ('status' in patch) status = patch.status;
  if ('dirty' in patch) dirty = patch.dirty;
  if ('conflict' in patch) conflict = patch.conflict;
  if ('revision' in patch) revision = patch.revision;
  if ('notice' in patch) notice = patch.notice;
  const view = currentView();
  for (const listener of listeners) listener(view);
  return view;
}

function saveMeta() {
  if (!storageRef || !activeUserId) return;
  try {
    writeSyncMeta(storageRef, { userId: activeUserId, revision, dirty });
  } catch { /* local state remains authoritative */ }
}

function backupLocal(state, reason) {
  if (!storageRef || !hasTripData(state)) return true;
  try {
    backupTripState(storageRef, state, reason);
    return true;
  } catch {
    return false;
  }
}

function isNetworkError(error) {
  return error?.name === 'TypeError'
    || error?.name === 'AuthRetryableFetchError'
    || error?.name === 'SyncTimeoutError'
    || /failed to fetch|network|fetch/i.test(error?.message || '');
}

async function fetchRemote(userId) {
  const { data, error } = await withTimeout(supabase
    .from('trip_state')
    .select('payload,schema_version,revision,updated_at')
    .eq('user_id', userId)
    .maybeSingle(), '读取云端数据超时');
  if (error) throw error;
  if (!data) return null;
  if (data.schema_version !== tripStateSchemaVersion || data.payload?.schemaVersion !== tripStateSchemaVersion) {
    throw new Error('云端数据版本不受支持');
  }
  return { ...data, state: normalizeTripState(data.payload) };
}

async function insertRemote(userId, state) {
  const { data, error } = await withTimeout(supabase
    .from('trip_state')
    .insert({
      user_id: userId,
      payload: state,
      schema_version: tripStateSchemaVersion,
      revision: 1,
      updated_at: new Date().toISOString(),
    })
    .select('revision')
    .single(), '上传云端数据超时');
  if (error) throw error;
  return data.revision;
}

async function updateRemote(userId, state, expectedRevision) {
  const { data, error } = await withTimeout(supabase
    .from('trip_state')
    .update({
      payload: state,
      schema_version: tripStateSchemaVersion,
      revision: expectedRevision + 1,
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', userId)
    .eq('revision', expectedRevision)
    .select('revision')
    .maybeSingle(), '更新云端数据超时');
  if (error) throw error;
  return data?.revision ?? null;
}

function acceptCloud(remote, message = '', preserveLocal = false) {
  if (preserveLocal && hasTripData(lastState) && !backupLocal(lastState, 'cloud-selected')) {
    return publish({
      status: 'error',
      notice: '无法保存本地恢复副本，已保留当前本地数据。请先导出备份。',
    });
  }
  saveTripState(storageRef, remote.state);
  revision = remote.revision;
  dirty = false;
  conflict = false;
  lastState = remote.state;
  pendingState = null;
  saveMeta();
  return publish({ status: 'synced', notice: message });
}

function acceptConflict(remote) {
  const local = pendingState || lastState;
  if (hasTripData(local) && !backupLocal(local, 'conflict')) {
    dirty = true;
    conflict = true;
    pendingState = local;
    saveMeta();
    return publish({
      status: 'conflict',
      notice: '检测到同步冲突，但本地恢复副本保存失败。请先导出备份再刷新。',
    });
  }
  saveTripState(storageRef, remote.state);
  revision = remote.revision;
  dirty = false;
  conflict = true;
  lastState = remote.state;
  pendingState = null;
  saveMeta();
  return publish({
    status: 'conflict',
    notice: '数据已在其他设备更新。本地修改已保留为恢复副本，请刷新后继续。',
  });
}

export function getSyncView() {
  return currentView();
}

export function subscribeSync(listener) {
  listeners.add(listener);
  listener(currentView());
  return () => listeners.delete(listener);
}

export async function initializeTripSync({ userId, state, storage = localStorage }) {
  storageRef = storage;
  activeUserId = userId;
  const localState = normalizeTripState(state);
  lastState = localState;
  pendingState = null;
  conflict = false;
  const meta = readSyncMeta(storage);
  const localMeta = meta?.userId === userId ? meta : null;
  revision = localMeta?.revision ?? 0;
  dirty = localMeta?.dirty ?? false;
  publish({ status: 'checking', notice: '' });

  let remote;
  try {
    remote = await fetchRemote(userId);
  } catch (error) {
    dirty = true;
    pendingState = localState;
    saveMeta();
    return publish({
      status: isNetworkError(error) ? 'offline' : 'error',
      notice: isNetworkError(error) ? '云端暂不可用，正在使用本地数据。' : '云端同步失败，请检查数据库配置。',
    });
  }

  if (!remote) {
    try {
      revision = await insertRemote(userId, localState);
      dirty = false;
      saveMeta();
      return publish({ status: 'synced', notice: '本地数据已上传到云端。' });
    } catch (error) {
      try {
        remote = await fetchRemote(userId);
      } catch {
        remote = null;
      }
      if (!remote) {
        dirty = true;
        pendingState = localState;
        saveMeta();
        return publish({
          status: isNetworkError(error) ? 'offline' : 'error',
          notice: isNetworkError(error) ? '云端暂不可用，正在使用本地数据。' : '首次云端同步失败，请检查数据库权限。',
        });
      }
    }
  }

  const decision = startupAction(localMeta, remote.revision);
  if (decision.action === 'cloud') return acceptCloud(remote, '', !localMeta);
  if (decision.action === 'conflict') return acceptConflict(remote);

  try {
    const nextRevision = await updateRemote(userId, localState, remote.revision);
    if (nextRevision === null) {
      const latest = await fetchRemote(userId);
      return latest ? acceptConflict(latest) : publish({ status: 'error', notice: '无法确认云端同步版本。' });
    }
    revision = nextRevision;
    dirty = false;
    saveMeta();
    return publish({ status: 'synced', notice: '本地修改已同步到云端。' });
  } catch (error) {
    dirty = true;
    pendingState = localState;
    saveMeta();
    return publish({
      status: isNetworkError(error) ? 'offline' : 'error',
      notice: isNetworkError(error) ? '云端暂不可用，修改已保存在本地。' : '云端同步失败，修改已保存在本地。',
    });
  }
}

async function flushSync() {
  if (flushing || conflict || !activeUserId || !pendingState) return;
  const snapshot = pendingState;
  pendingState = null;
  flushing = true;
  let requestFailed = false;
  publish({ status: 'saving', dirty: true, notice: '' });
  try {
    let nextRevision;
    if (revision === 0) {
      try {
        nextRevision = await insertRemote(activeUserId, snapshot);
      } catch (error) {
        const remote = await fetchRemote(activeUserId).catch(() => null);
        if (remote) return acceptConflict(remote);
        throw error;
      }
    } else {
      nextRevision = await updateRemote(activeUserId, snapshot, revision);
      if (nextRevision === null) {
        const remote = await fetchRemote(activeUserId);
        return remote ? acceptConflict(remote) : publish({ status: 'error', notice: '无法确认云端同步版本。' });
      }
    }
    revision = nextRevision;
    dirty = false;
    lastState = snapshot;
    saveMeta();
    publish({ status: 'synced', notice: '' });
  } catch (error) {
    requestFailed = true;
    dirty = true;
    if (!pendingState) pendingState = snapshot;
    saveMeta();
    publish({
      status: isNetworkError(error) ? 'offline' : 'error',
      notice: isNetworkError(error) ? '云端暂不可用，修改已保存在本地。' : '云端同步失败，修改已保存在本地。',
    });
  } finally {
    flushing = false;
    if (!requestFailed && pendingState && !conflict && saveTimer === undefined) {
      saveTimer = setTimeout(() => { saveTimer = undefined; flushSync(); }, 100);
    }
  }
}

export function queueTripStateSync(state) {
  const snapshot = normalizeTripState(state);
  lastState = snapshot;
  pendingState = snapshot;
  dirty = true;
  saveMeta();
  if (conflict) {
    publish({ status: 'conflict', dirty: true });
    return currentView();
  }
  publish({ status: 'pending', dirty: true, notice: '' });
  clearTimeout(saveTimer);
  saveTimer = undefined;
  if (!flushing) saveTimer = setTimeout(() => { saveTimer = undefined; flushSync(); }, 350);
  return currentView();
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (activeUserId && !conflict && pendingState && !flushing) {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => { saveTimer = undefined; flushSync(); }, 300);
    }
  });
}
