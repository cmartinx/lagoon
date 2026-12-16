// Client-side helpers for browsing the camera catalogue that is already loaded into the data store.

export interface BrowsableCamera {
  id: string;
  title: string;
  lat: number;
  lng: number;
  source: string;
  imageUrl?: string;
  city?: string;
  route?: string;
  region?: string;
}

export function camerasFromGeo(geo: GeoJSON.FeatureCollection): BrowsableCamera[] {
  const cameras: BrowsableCamera[] = [];

  for (const feature of geo.features) {
    if (feature.geometry.type !== 'Point') continue;
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    const [lng, lat] = feature.geometry.coordinates;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
    cameras.push({
      id: String(props.id ?? feature.id ?? `${lat},${lng}`),
      title: text(props.title) ?? 'Live camera',
      lat,
      lng,
      source: text(props.source) ?? 'Traffic camera',
      imageUrl: text(props.imageUrl),
      city: text(props.city),
      route: text(props.route),
      region: text(props.region) ?? text(props.state),
    });
  }

  return cameras;
}

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function nearestCameras<T extends { lat: number; lng: number }>(cameras: T[], origin: { lat: number; lng: number }, limit: number): T[] {
  return cameras
    .map((camera) => ({ camera, km: distanceKm(origin, camera) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, limit)
    .map((entry) => entry.camera);
}

export function cameraSnapshotUrl(camera: { id: string; imageUrl?: string }, cacheKey?: string | number): string {
  const suffix = cacheKey === undefined ? '' : `&t=${cacheKey}`;
  if (camera.imageUrl) return `/api/cameras/image?url=${encodeURIComponent(camera.imageUrl)}${suffix}`;
  return `/api/cameras/frame?id=${encodeURIComponent(camera.id)}${suffix}`;
}

export function formatDistance(km: number): string {
  if (km < 1) return `${Math.round(km * 1000)} m`;
  if (km < 100) return `${km.toFixed(1)} km`;
  return `${Math.round(km).toLocaleString()} km`;
}
