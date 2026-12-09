import { localMediaOperation, mediaPath } from './media-model.js';

export function createMediaSync({ onChange, onStatus, tripFor, canDeleteTrip, getOwner, client, cache }) {
  const { readPhotos, removePhoto, writePhoto } = cache;
  let sequence = Promise.resolve();
  const enqueue = fn => {
    const next = sequence.then(fn);
    sequence = next.catch(() => {});
    return next;
  };
  const owner = getOwner;
  const files = client.storage.from('trip-media');
  const request = async operation => {
    let timer;
    try {
      return await Promise.race([operation, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('图片同步请求超时')), 12_000);
      })]);
    } finally { clearTimeout(timer); }
  };

  async function list(userId) {
    const rows = [];
    for (let offset = 0; ; offset += 200) {
      const { data, error } = await request(client.from('trip_media').select('id,trip_id,point_id,place_id,name,kind,deleted').eq('user_id', userId).order('id').range(offset, offset + 199));
      if (error) throw error;
      rows.push(...data);
      if (data.length < 200) return new Map(rows.map(row => [row.id, row]));
    }
  }

  async function record(userId, photo, deleted = false) {
    const { error } = await request(client.from('trip_media').upsert({ user_id: userId, id: photo.id, trip_id: photo.tripId, point_id: photo.pointId || null, place_id: photo.placeId || null, name: photo.name, kind: photo.kind || 'photo', deleted }, { onConflict: 'user_id,id', ignoreDuplicates: true }));
    if (error) throw error;
  }

  async function clean(userId, photo) {
    const { error } = await request(files.remove([mediaPath(userId, photo.id)]));
    if (error) throw error;
    await removePhoto(photo.id);
  }

  async function tombstone(userId, photo) {
    await record(userId, photo, true);
    const { error } = await request(client.from('trip_media').update({ deleted: true }).eq('user_id', userId).eq('id', photo.id));
    if (error) throw error;
    await clean(userId, photo);
  }

  async function reconcile() {
    const userId = await owner();
    if (!userId) return;
    onStatus('正在同步照片…');
    let failed = false;
    try {
      const cached = await readPhotos();
      const remote = await list(userId);
      const deletingTrips = new Set(cached.filter(p => p.kind === 'delete-trip' && p.owner === userId).map(p => p.tripId));
      for (const job of cached.filter(p => p.kind === 'delete-trip' && p.owner === userId)) {
        if (!canDeleteTrip(job.tripId)) { failed = true; continue; }
        let retryJob = false;
        for (const row of remote.values()) {
          if (row.trip_id !== job.tripId) continue;
          try {
            await tombstone(userId, { id: row.id, tripId: row.trip_id, name: row.name, kind: row.kind });
            row.deleted = true;
          } catch { retryJob = failed = true; }
        }
        if (!retryJob) await removePhoto(job.id);
      }
      for (const item of cached) {
        if (item.kind === 'delete-trip') continue;
        const tripId = item.tripId || tripFor(item);
        if (deletingTrips.has(tripId) && !canDeleteTrip(tripId)) continue;
        const action = localMediaOperation(item, remote.get(item.id), userId, () => tripId);
        if (!action || (!item.owner && !tripFor(item))) continue;
        const photo = { ...item, tripId, owner: userId };
        try {
          if (action === 'cleanup') {
            await clean(userId, photo);
          } else if (action === 'delete') {
            await tombstone(userId, photo);
          } else {
            await writePhoto(photo);
            const { error } = await request(files.upload(mediaPath(userId, photo.id), photo.blob, { upsert: true, contentType: photo.blob.type }));
            if (error) throw error;
            await record(userId, photo);
            await writePhoto({ ...photo, synced: true });
          }
        } catch { failed = true; }
      }
      const latest = await list(userId);
      const local = new Map((await readPhotos()).filter(p => p.owner === userId).map(p => [p.id, p]));
      for (const row of latest.values()) {
        const item = local.get(row.id);
        try {
          if (deletingTrips.has(row.trip_id) && !row.deleted) continue;
          if (row.deleted) { if (item) await clean(userId, item); continue; }
          if (item?.deleted || item?.synced) continue;
          let blob = item?.blob;
          if (!blob) {
            const result = await request(files.download(mediaPath(userId, row.id)));
            if (result.error) throw result.error;
            blob = result.data;
          }
          await writePhoto({ id: row.id, owner: userId, tripId: row.trip_id, pointId: row.point_id, placeId: row.place_id, name: row.name, kind: row.kind, blob, synced: true });
        } catch { failed = true; }
      }
    } catch { failed = true; }
    await onChange();
    onStatus(failed ? '照片待同步 · 点击重试' : '照片已同步');
  }

  return {
    retry: () => enqueue(reconcile).catch(() => onStatus('照片待同步 · 点击重试')),
    async add(photo) {
      const userId = await owner();
      if (!userId) throw new Error('需要登录');
      return enqueue(async () => {
        if (photo.kind === 'cover' && (await readPhotos()).some(p => p.id === photo.id && p.owner === userId)) return;
        await writePhoto({ ...photo, owner: userId });
      });
    },
    async remove(matches, tripId) {
      const userId = await owner();
      if (!userId) throw new Error('需要登录');
      return enqueue(async () => {
        for (const photo of await readPhotos()) {
          if ((photo.owner === userId || (!photo.owner && tripFor(photo))) && matches(photo)) {
            await writePhoto({ ...photo, owner: userId, tripId: photo.tripId || tripId || tripFor(photo), deleted: true });
          }
        }
        if (tripId) await writePhoto({ id: `delete-trip:${userId}:${tripId}`, owner: userId, tripId, kind: 'delete-trip', deleted: true });
      });
    },
    async cached() {
      const userId = await owner();
      if (!userId) return [];
      return (await readPhotos()).filter(photo => !photo.deleted && (photo.owner === userId || (!photo.owner && tripFor(photo))));
    },
  };
}
