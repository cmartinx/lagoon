import bases from '@/lib/infrastructure/military-bases.json';
import cables from '@/lib/infrastructure/undersea-cables.json';
import nuclear from '@/lib/infrastructure/nuclear-facilities.json';
import pipelines from '@/lib/infrastructure/pipelines.json';

type AssetKind = 'base' | 'cable' | 'nuclear' | 'pipeline';

export interface InfrastructureAsset {
  id: string;
  kind: AssetKind;
  name: string;
  coordinates: [number, number];
  alertRadiusKm: number;
  criticalRadiusKm: number;
}

export interface ProximityAlert {
  asset: InfrastructureAsset;
  distanceKm: number;
  alertLevel: 'info' | 'warning' | 'critical';
}

function toPointAssets(
  collection: GeoJSON.FeatureCollection,
  kind: AssetKind,
): InfrastructureAsset[] {
  return collection.features
    .filter((feature): feature is GeoJSON.Feature<GeoJSON.Point> => feature.geometry?.type === 'Point')
    .map((feature) => {
      const props = (feature.properties ?? {}) as Record<string, unknown>;
      return {
        id: String(feature.id ?? props.name ?? `${kind}-asset`),
        kind,
        name: String(props.name ?? 'Unknown asset'),
        coordinates: [feature.geometry.coordinates[0], feature.geometry.coordinates[1]],
        alertRadiusKm: Number(props.alertRadiusKm ?? (kind === 'nuclear' ? 200 : kind === 'base' ? 100 : 50)),
        criticalRadiusKm: Number(props.criticalRadiusKm ?? (kind === 'nuclear' ? 60 : kind === 'base' ? 30 : 15)),
      };
    });
}

function linesToPointAssets(
  collection: GeoJSON.FeatureCollection,
  kind: AssetKind,
): InfrastructureAsset[] {
  return collection.features
    .filter((feature): feature is GeoJSON.Feature<GeoJSON.LineString> =>
      feature.geometry?.type === 'LineString' && feature.geometry.coordinates.length > 0,
    )
    .map((feature) => {
      const props = (feature.properties ?? {}) as Record<string, unknown>;
      const midpoint = feature.geometry.coordinates[Math.floor(feature.geometry.coordinates.length / 2)];
      return {
        id: String(feature.id ?? props.name ?? `${kind}-line-asset`),
        kind,
        name: String(props.name ?? 'Unknown line asset'),
        coordinates: [midpoint[0], midpoint[1]],
        alertRadiusKm: Number(props.alertRadiusKm ?? 25),
        criticalRadiusKm: Number(props.criticalRadiusKm ?? 8),
      };
    });
}

export const infrastructureAssets: InfrastructureAsset[] = [
  ...toPointAssets(bases as GeoJSON.FeatureCollection, 'base'),
  ...toPointAssets(nuclear as GeoJSON.FeatureCollection, 'nuclear'),
  ...toPointAssets(cables as GeoJSON.FeatureCollection, 'cable'),
  ...toPointAssets(pipelines as GeoJSON.FeatureCollection, 'pipeline'),
  ...linesToPointAssets(cables as GeoJSON.FeatureCollection, 'cable'),
  ...linesToPointAssets(pipelines as GeoJSON.FeatureCollection, 'pipeline'),
];

export function haversineDistanceKm(
  first: { lat: number; lng: number },
  second: { lat: number; lng: number },
): number {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const radius = 6371;

  const dLat = toRad(second.lat - first.lat);
  const dLng = toRad(second.lng - first.lng);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(first.lat)) * Math.cos(toRad(second.lat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return radius * c;
}

export function checkInfrastructureProximity(event: {
  lat: number;
  lng: number;
}): ProximityAlert[] {
  const alerts: ProximityAlert[] = [];

  for (const asset of infrastructureAssets) {
    const distanceKm = haversineDistanceKm(event, {
      lat: asset.coordinates[1],
      lng: asset.coordinates[0],
    });

    if (distanceKm > asset.alertRadiusKm) continue;

    alerts.push({
      asset,
      distanceKm,
      alertLevel: distanceKm <= asset.criticalRadiusKm ? 'critical' : 'warning',
    });
  }

  return alerts.sort((a, b) => a.distanceKm - b.distanceKm);
}
