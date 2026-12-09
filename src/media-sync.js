import { localMediaOperation, mediaPath } from './media-model.js';
import { InvalidImageError, normalizeImage, readImageBytes } from './media-image.js';

const missingFile = error => [error?.status, error?.statusCode].some(code => String(code) === '404') || error?.code === 'NoSuchKey';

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
  const request = async (operation, timeout = 12_000) => {
    let timer;
    try {
      return await Promise.race([operation, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('图片同步请求超时')), timeout);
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
    if (error && !missingFile(error)) throw error;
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
    const failures = new Map();
    const unavailable = new Set();
    const fail = (stage, error, name) => {
      const code = String(error?.statusCode || error?.status || error?.code || '');
      const message = String(error?.message || '');
      const detail = /^(?:\d{3}|[a-zA-Z0-9_]{4,40})$/.test(code) ? ` (${code})` : /超时/.test(message) ? '（请求超时）' : /fetch|network|load failed/i.test(message) ? '（网络请求未完成）' : '';
      failures.set(stage, `${stage}${detail}${name ? `：${String(name).slice(0, 80)}` : ''}`);
    };
    try {
      const cached = await readPhotos();
      const remote = await list(userId);
      const deletingTrips = new Set(cached.filter(p => p.kind === 'delete-trip' && p.owner === userId).map(p => p.tripId));
      const cleaned = new Set();
      for (const job of cached.filter(p => p.kind === 'delete-trip' && p.owner === userId)) {
        if (!canDeleteTrip(job.tripId)) { fail('等待行程删除同步'); continue; }
        let retryJob = false;
        for (const row of remote.values()) {
          if (row.trip_id !== job.tripId) continue;
          try {
            await tombstone(userId, { id: row.id, tripId: row.trip_id, name: row.name, kind: row.kind });
            cleaned.add(row.id);
            row.deleted = true;
          } catch (error) { retryJob = true; fail('清理旅行图片失败', error); }
        }
        if (!retryJob) await removePhoto(job.id);
      }
      for (const item of cached) {
        if (item.kind === 'delete-trip' || cleaned.has(item.id)) continue;
        const tripId = item.tripId || tripFor(item);
        if (deletingTrips.has(tripId) && !canDeleteTrip(tripId)) continue;
        const action = localMediaOperation(item, remote.get(item.id), userId, () => tripId);
        if (!action || (!item.owner && !tripFor(item))) continue;
        const photo = { ...item, tripId, owner: userId };
        let stage = '删除照片失败';
        try {
          if (action === 'cleanup') {
            await clean(userId, photo);
          } else if (action === 'delete') {
            await tombstone(userId, photo);
          } else {
            stage = '读取本机照片失败';
            photo.blob = await normalizeImage(photo.blob);
            if (photo.blob.size > 15 * 1024 * 1024) throw new InvalidImageError('图片超过单张 15 MB 限制');
            const bytes = await readImageBytes(photo.blob);
            stage = '写入本机照片缓存失败';
            await writePhoto(photo);
            stage = '上传图片文件失败';
            const { error } = await request(files.upload(mediaPath(userId, photo.id), bytes, { upsert: true, contentType: photo.blob.type }), 90_000);
            if (error) throw error;
            stage = '保存云端照片记录失败';
            await record(userId, photo);
            stage = '写入本机照片缓存失败';
            await writePhoto({ ...photo, synced: true });
          }
        } catch (error) {
          if (action === 'upload' && error instanceof InvalidImageError) unavailable.add(photo.id);
          else fail(stage, error, photo.name);
        }
      }
      const latest = await list(userId);
      const local = new Map((await readPhotos()).filter(p => p.owner === userId).map(p => [p.id, p]));
      for (const row of latest.values()) {
        const item = local.get(row.id);
        try {
          if (deletingTrips.has(row.trip_id) && !row.deleted) continue;
          if (row.deleted) { if (item) await clean(userId, item); continue; }
          if (item?.deleted) continue;
          let blob = item?.redownload ? null : await normalizeImage(item?.blob).catch(() => null);
          if (item?.synced && blob === item.blob) continue;
          if (!blob) {
            const result = await request(files.download(mediaPath(userId, row.id), {}, { cache: 'no-store' }));
            if (result.error) throw result.error;
            blob = await normalizeImage(result.data);
          }
          await writePhoto({ id: row.id, owner: userId, tripId: row.trip_id, pointId: row.point_id, placeId: row.place_id, name: row.name, kind: row.kind, blob, synced: true, cacheVersion: Date.now() });
        } catch (error) {
          if (error instanceof InvalidImageError || missingFile(error)) unavailable.add(row.id);
          else fail('下载照片失败', error);
        }
      }
    } catch (error) { fail('读取照片列表失败', error); }
    await onChange();
    const unavailableDetail = unavailable.size ? `${unavailable.size} 张照片格式不支持、内容损坏或云端原图不存在。未删除本机原件；如有原图，请用 JPG 或 PNG 重新添加。` : '';
    onStatus(failures.size ? '照片待同步 · 点击重试' : unavailable.size ? '部分照片不可用' : '照片已同步', [...failures.values(), unavailableDetail].filter(Boolean).join('；'));
  }

  return {
    async exportItems(tripId, matches, coverId) {
      const userId = await owner();
      if (!userId) throw new Error('需要登录');
      return enqueue(async () => {
        let remote;
        try { remote = await list(userId); }
        catch { throw new Error('暂时无法核对云端照片。请联网后再导出完整备份。'); }
        const include = p => (!p.tripId || p.tripId === tripId) && (p.kind === 'cover' ? p.id === coverId : matches(p));
        const items = new Map();
        const removed = new Set();
        for (const p of await readPhotos()) {
          if ((p.owner && p.owner !== userId) || !include(p)) continue;
          if (p.deleted) removed.add(p.id);
          else if (!remote.get(p.id)?.deleted) items.set(p.id, p);
        }
        for (const row of remote.values()) {
          const p = { id: row.id, tripId: row.trip_id, pointId: row.point_id, placeId: row.place_id, name: row.name, kind: row.kind };
          if (row.deleted || removed.has(row.id) || !include(p)) continue;
          if (await normalizeImage(items.get(row.id)?.blob).catch(() => null)) continue;
          const result = await request(files.download(mediaPath(userId, row.id), {}, { cache: 'no-store' }), 90_000);
          if (result.error) throw new Error(`无法下载「${p.name}」，未生成不完整的备份。`);
          items.set(row.id, { ...p, blob: result.data });
        }
        return [...items.values()];
      });
    },
    async retryImages(ids) {
      const userId = await owner();
      if (!userId || !ids.size) return;
      await enqueue(async () => {
        for (const p of await readPhotos()) if (p.owner === userId && p.synced && !p.deleted && ids.has(p.id)) await writePhoto({ ...p, redownload: true });
      });
    },
    retry: () => enqueue(reconcile).catch(() => onStatus('照片待同步 · 点击重试')),
    async importBatch(photos, commit) {
      const userId = await owner();
      if (!userId) throw new Error('需要登录');
      return enqueue(async () => {
        await cache.writePhotos(photos.map(photo => ({ ...photo, owner: userId })));
        try { commit(); }
        catch (error) { await cache.removePhotos(photos.map(photo => photo.id)); throw error; }
      });
    },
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
