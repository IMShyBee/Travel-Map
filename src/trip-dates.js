export function validTripDate(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : '';
}

export function tripDayDate(value, index) {
  if (!validTripDate(value)) return '';
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + index);
  return date.toISOString().split('T')[0];
}

export function sortedTrips(trips) {
  return Object.entries(trips).sort(([, a], [, b]) => validTripDate(b.startDate).localeCompare(validTripDate(a.startDate)));
}
