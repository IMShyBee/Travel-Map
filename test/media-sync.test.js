import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMediaSync } from '../src/media-sync.js';

function setup({ missingIsError = false } = {}) {
  const rows = new Map(), objects = new Map();
  let online = true;
  let uploadError, recordError;
  const client = {
    storage: { from: () => ({
      upload: async (path, bytes, options) => {
        if (uploadError) return { error: uploadError };
        assert.ok(bytes instanceof ArrayBuffer);
        objects.set(path, new Blob([bytes], { type: options.contentType })); return {};
      },
      download: async path => ({ data: objects.get(path)?.slice(0, undefined, 'application/octet-stream') }),
      remove: async paths => {
        for (const path of paths) if (!objects.delete(path) && missingIsError) return { error: { statusCode: '404' } };
        return {};
      },
    }) },
    from: () => ({
      select: () => ({ eq: (_, user) => ({ order: () => ({ range: async (from, to) => online ? { data: [...rows.values()].filter(r => r.user_id === user).slice(from, to + 1).map(r => ({ ...r })) } : { error: Error('offline') } }) }) }),
      upsert: async row => { if (recordError) return { error: recordError }; const key = `${row.user_id}/${row.id}`; if (!rows.has(key)) rows.set(key, row); return {}; },
      update: patch => ({ eq: (_, user) => ({ eq: async (_, id) => { Object.assign(rows.get(`${user}/${id}`), patch); return {}; } }) }),
    }),
  };
  const device = (user = 'alice', canDeleteTrip = () => true) => {
    const data = new Map();
    let status, detail;
    const sync = createMediaSync({ client, canDeleteTrip, getOwner: async () => user, tripFor: p => p.pointId === 'place' ? 'trip' : null, onChange: async () => {}, onStatus: (s, d) => { status = s; detail = d; }, cache: {
      readPhotos: async () => [...data.values()], writePhoto: async p => { data.set(p.id, p); }, removePhoto: async id => { data.delete(id); },
    } });
    return { sync, data, status: () => status, detail: () => detail };
  };
  return { device, rows, objects, network: value => { online = value; }, failUpload: error => { uploadError = error; }, failRecord: error => { recordError = error; } };
}

const photo = { id: 'photo-1', name: '景点.jpg', pointId: 'place', blob: new Blob([Uint8Array.of(255, 216, 255, 217)], { type: 'image/jpeg' }) };

test('upload diagnostics distinguish file transfer from cloud record errors and preserve the local photo', async () => {
  const server = setup(), a = server.device();
  await a.sync.add({ ...photo, tripId: 'trip' });
  server.failUpload({ statusCode: '413' });
  await a.sync.retry();
  assert.equal(a.detail(), '上传图片文件失败 (413)：景点.jpg');
  server.failUpload(null);
  server.failRecord({ code: '42501' });
  await a.sync.retry();
  assert.equal(a.detail(), '保存云端照片记录失败 (42501)：景点.jpg');
  assert.equal((await a.sync.cached())[0].blob, photo.blob);
  server.failRecord(null);
  await a.sync.retry();
  assert.equal(a.status(), '照片已同步');
  assert.equal(server.objects.size, 1);
});

test('legacy photos survive offline and sync once to a second device without sharing with another account', async () => {
  const server = setup(), a = server.device(), b = server.device(), other = server.device('bob');
  a.data.set(photo.id, photo);
  server.network(false);
  await a.sync.retry();
  assert.match(a.status(), /待同步/);
  assert.equal((await a.sync.cached())[0].blob, photo.blob);
  server.network(true);
  await a.sync.retry();
  await a.sync.retry();
  await b.sync.retry();
  await other.sync.retry();
  assert.equal(server.objects.size, 1);
  const downloaded = (await b.sync.cached())[0].blob;
  assert.equal(downloaded.type, 'image/jpeg');
  assert.deepEqual(await downloaded.arrayBuffer(), await photo.blob.arrayBuffer());
  assert.deepEqual(await other.sync.cached(), []);
});

test('broken local cache is repaired and invalid cloud responses are not marked synced', async () => {
  const server = setup(), a = server.device(), b = server.device();
  await a.sync.add({ ...photo, tripId: 'trip', blob: photo.blob.slice() });
  await a.sync.retry();
  await b.sync.retry();
  const original = b.data.get(photo.id);
  const bad = new Blob(['not an image'], { type: 'image/jpeg' });
  b.data.set(photo.id, { ...original, blob: bad });
  await b.sync.retry();
  assert.equal(b.data.get(photo.id).blob.size, photo.blob.size);
  server.objects.set('alice/photo-1', bad);
  await b.sync.retryImages(new Set([photo.id]));
  await b.sync.retry();
  assert.equal(b.status(), '部分照片不可用');
  assert.match(b.detail(), /未删除本机原件/);
  assert.equal(b.data.get(photo.id).redownload, true);
  assert.equal(b.data.get(photo.id).blob.size, photo.blob.size);
});

test('an invalid legacy photo does not keep successful syncs in pending state', async () => {
  const server = setup(), a = server.device(), b = server.device();
  const bad = { ...photo, id: 'legacy-bad', blob: new Blob(['old broken photo']) };
  a.data.set(bad.id, bad);
  await a.sync.add({ ...photo, tripId: 'trip' });
  await a.sync.retry();
  assert.equal(a.status(), '部分照片不可用');
  assert.equal(a.data.get(bad.id).blob, bad.blob);
  await b.sync.retry();
  assert.deepEqual((await b.sync.cached()).map(p => p.id), [photo.id]);
});

test('offline deletion is propagated without reuploading a stale copy', async () => {
  const server = setup(), a = server.device(), b = server.device();
  await a.sync.add({ ...photo, tripId: 'trip' });
  await a.sync.retry();
  await b.sync.retry();
  server.network(false);
  await a.sync.remove(p => p.id === photo.id);
  await a.sync.retry();
  assert.deepEqual(await a.sync.cached(), []);
  server.network(true);
  await a.sync.retry();
  await b.sync.retry();
  assert.deepEqual(await b.sync.cached(), []);
  assert.equal(server.objects.size, 0);
  assert.equal(server.rows.get('alice/photo-1').deleted, true);
});

test('deleting a trip waits for trip sync and then cleans remote-only media', async () => {
  const server = setup(), a = server.device();
  let committed = false;
  const b = server.device('alice', () => committed);
  await a.sync.add({ ...photo, tripId: 'trip', kind: 'cover' });
  await a.sync.retry();
  await b.sync.remove(() => false, 'trip');
  await b.sync.retry();
  assert.equal(server.objects.size, 1);
  committed = true;
  await b.sync.retry();
  assert.equal(server.objects.size, 0);
});

test('cleanup of a previously removed file is successful and keeps its deletion record', async () => {
  const server = setup({ missingIsError: true }), a = server.device(), b = server.device();
  await a.sync.add({ ...photo, tripId: 'trip' });
  await a.sync.retry();
  await b.sync.retry();
  await a.sync.remove(p => p.id === photo.id);
  await a.sync.retry();
  await b.sync.retry();
  assert.equal(b.status(), '照片已同步');
  assert.deepEqual(await b.sync.cached(), []);
  assert.equal(server.rows.get('alice/photo-1').deleted, true);
});
