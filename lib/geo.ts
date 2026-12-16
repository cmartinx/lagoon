import { haversineDistanceKm } from '@/lib/infrastructure/proximity';

export function boundingBoxFromPoint(lat: number, lng: number, radiusKm: number) {
  const latDelta = radiusKm / 111;
  const lngDelta = radiusKm / (111 * Math.max(Math.cos((lat * Math.PI) / 180), 0.1));
  return {
    south: lat - latDelta,
    west: lng - lngDelta,
    north: lat + latDelta,
    east: lng + lngDelta,
  };
}

export function inBoundingBox(
  point: { lat: number; lng: number },
  bbox: { south: number; west: number; north: number; east: number },
): boolean {
  return point.lat >= bbox.south && point.lat <= bbox.north && point.lng >= bbox.west && point.lng <= bbox.east;
}

export function withinRadiusKm(
  first: { lat: number; lng: number },
  second: { lat: number; lng: number },
  radiusKm: number,
): boolean {
  return haversineDistanceKm(first, second) <= radiusKm;
}
