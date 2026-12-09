import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMediaSync } from '../src/media-sync.js';

function setup() {
  const rows = new Map(), objects = new Map();
  let online = true;
  const client = {
    storage: { from: () => ({
      upload: async (path, blob) => { objects.set(path, blob); return {}; },
      download: async path => ({ data: objects.get(path) }),
      remove: async paths => { for (const path of paths) objects.delete(path); return {}; },
    }) },
    from: () => ({
      select: () => ({ eq: (_, user) => ({ order: () => ({ range: async (from, to) => online ? { data: [...rows.values()].filter(r => r.user_id === user).slice(from, to + 1).map(r => ({ ...r })) } : { error: Error('offline') } }) }) }),
      upsert: async row => { const key = `${row.user_id}/${row.id}`; if (!rows.has(key)) rows.set(key, row); return {}; },
      update: patch => ({ eq: (_, user) => ({ eq: async (_, id) => { Object.assign(rows.get(`${user}/${id}`), patch); return {}; } }) }),
    }),
  };
  const device = (user = 'alice', canDeleteTrip = () => true) => {
    const data = new Map();
    let status;
    const sync = createMediaSync({ client, canDeleteTrip, getOwner: async () => user, tripFor: p => p.pointId === 'place' ? 'trip' : null, onChange: async () => {}, onStatus: s => { status = s; }, cache: {
      readPhotos: async () => [...data.values()], writePhoto: async p => { data.set(p.id, p); }, removePhoto: async id => { data.delete(id); },
    } });
    return { sync, data, status: () => status };
  };
  return { device, rows, objects, network: value => { online = value; } };
}

const photo = { id: 'photo-1', name: '景点.jpg', pointId: 'place', blob: new Blob(['image'], { type: 'image/jpeg' }) };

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
  assert.equal((await b.sync.cached())[0].blob, photo.blob);
  assert.deepEqual(await other.sync.cached(), []);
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
