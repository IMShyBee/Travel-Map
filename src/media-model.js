export const mediaIdValid = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id);

export function localMediaOperation(photo, remote, owner, tripFor) {
  if (!photo || !mediaIdValid(photo.id) || (photo.owner && photo.owner !== owner)) return null;
  const tripId = photo.tripId || tripFor(photo);
  if (!tripId) return null;
  if (remote?.deleted) return 'cleanup';
  if (photo.deleted) return 'delete';
  if (!remote && !photo.synced && photo.blob) return 'upload';
  return null;
}

export const mediaPath = (owner, id) => `${owner}/${id}`;
