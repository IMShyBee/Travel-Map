const db = new Promise((resolve, reject) => {
  if (!window.indexedDB) { reject(new Error('IndexedDB unavailable')); return; }
  const request = indexedDB.open('manyou-photos', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('photos', { keyPath: 'id' });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function run(mode, action) {
  const database = await db;
  return new Promise((resolve, reject) => {
    const tx = database.transaction('photos', mode);
    const request = action(tx.objectStore('photos'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}

export const readPhotos = () => run('readonly', (store) => store.getAll());
export const writePhoto = (photo) => run('readwrite', (store) => store.put(photo));
export const writePhotos = (photos) => run('readwrite', (store) => {
  for (const photo of photos) store.put(photo);
  return {};
});
export const removePhotos = (ids) => run('readwrite', (store) => {
  for (const id of ids) store.delete(id);
  return {};
});
export const removePhoto = (id) => run('readwrite', (store) => store.delete(id));

export const removeTripPhotos = (tripId, pointIds) => run('readwrite', (store) => {
  const request = store.openCursor();
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return;
    if (cursor.value.tripId === tripId || (!cursor.value.tripId && pointIds.has(cursor.value.pointId))) cursor.delete();
    cursor.continue();
  };
  return request;
});
