import { anchoredRoute, placeIdOf } from './planner.js';

const palette = ['#285d9a', '#a2492e', '#297054', '#86478d', '#8b6116', '#a63864', '#176f80', '#586c24'];
export const dayColor = index => palette[index] || `hsl(${Math.round(index * 137.508) % 360} 63% ${index % 2 ? 34 : 42}%)`;

export function buildOverview(days, anchors) {
  const places = new Map();
  const endpointIds = new Map(anchors.flatMap(p => [[`${p.id}:start`, p.id], [`${p.id}:end`, p.id]]));
  for (const [index, day] of days.entries()) {
    for (const point of anchoredRoute(day, anchors)) {
      const endpoint = endpointIds.get(point.id);
      const id = endpoint || placeIdOf(point);
      if (!places.has(id)) places.set(id, { point, photoIds: new Set(), notes: new Set(), dayIndices: new Set() });
      const place = places.get(id);
      place.dayIndices.add(index);
      if (!endpoint) {
        place.photoIds.add(point.id);
        if (point.note?.trim()) place.notes.add(point.note);
      }
    }
  }
  return { places };
}

export function photosAtPlace(photos, id, place) {
  return photos.filter(photo => photo.placeId === id || (!photo.placeId && place.photoIds.has(photo.pointId)));
}
