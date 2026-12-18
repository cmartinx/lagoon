import { COLUMN_LAYERS, SAMPLE_COLOR, featureSeverity, isSampleFeature, severityHex } from '@/lib/geo/severity';

// Severity columns drawn natively by Mapbox (fill-extrusion), so they stand on the terrain, tilt with the
// camera and hide behind the globe, instead of floating DOM stickers.

const EARTH_CIRCUMFERENCE_M = 40_075_016.7;
const COLUMN_SIDES = 12;

// Mapbox renders 512 px tiles.
function metersPerPixel(zoom: number, lat: number): number {
  return (EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
}

function ring(lng: number, lat: number, radiusM: number): Array<[number, number]> {
  const latRad = (lat * Math.PI) / 180;
  const dLat = radiusM / 111_320;
  const dLng = radiusM / (111_320 * Math.max(Math.cos(latRad), 0.05));
  const points: Array<[number, number]> = [];
  for (let i = 0; i <= COLUMN_SIDES; i += 1) {
    const angle = (i / COLUMN_SIDES) * Math.PI * 2;
    points.push([lng + dLng * Math.cos(angle), lat + dLat * Math.sin(angle)]);
  }
  return points;
}

function hash(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i += 1) h = (h * 31 + value.charCodeAt(i)) | 0;
  return (Math.abs(h) % 1000) / 1000;
}

export interface EventColumnSets {
  columns: GeoJSON.FeatureCollection;
  // Surface points for the ripple rings: only serious, live events.
  rings: GeoJSON.FeatureCollection;
}

// Sizes are set in screen pixels at the current zoom, so a column reads the same at orbit and up close.
export function buildEventColumns(
  features: GeoJSON.Feature[],
  enabledLayers: Set<string>,
  zoom: number,
): EventColumnSets {
  const columns: GeoJSON.Feature[] = [];
  const rings: GeoJSON.Feature[] = [];

  for (const feature of features) {
    if (feature.geometry?.type !== 'Point') continue;
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    const layerId = String(props.layerId ?? '');
    if (!COLUMN_LAYERS.has(layerId) || !enabledLayers.has(layerId)) continue;

    const severity = featureSeverity(layerId, props);
    if (severity === null) continue;

    const [lng, lat] = feature.geometry.coordinates as [number, number];
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const sample = isSampleFeature(props);
    const mpp = metersPerPixel(zoom, lat);
    // Thin light columns, not pipes. Height stays under ~1,800 km so columns at the limb don't jut into space.
    const heightM = Math.min((10 + 70 * severity ** 1.2) * mpp, 1_800_000);
    const radiusM = (1.3 + 1.2 * severity) * mpp;
    const color = sample ? SAMPLE_COLOR : severityHex(severity);
    const id = String(feature.id ?? `${layerId}-${lat}-${lng}`);

    columns.push({
      type: 'Feature',
      properties: { color, height: heightM, severity, sample, layerId },
      geometry: { type: 'Polygon', coordinates: [ring(lng, lat, radiusM)] },
    });

    if (!sample && severity >= 0.7) {
      rings.push({
        type: 'Feature',
        properties: { color, severity, offset: hash(id) },
        geometry: { type: 'Point', coordinates: [lng, lat] },
      });
    }
  }

  return {
    columns: { type: 'FeatureCollection', features: columns },
    rings: { type: 'FeatureCollection', features: rings },
  };
}
