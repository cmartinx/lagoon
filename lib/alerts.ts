import type { Alert, DataSourceResult } from '@/lib/data-sources/types';
import { checkInfrastructureProximity } from '@/lib/infrastructure/proximity';
import { nowIso, toNumber } from '@/lib/utils';

const severityOrder: Record<Alert['severity'], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export function dedupeAndSortAlerts(alerts: Alert[]): Alert[] {
  const byId = new Map<string, Alert>();

  for (const alert of alerts) {
    const existing = byId.get(alert.id);
    if (!existing || Date.parse(alert.timestamp) > Date.parse(existing.timestamp)) {
      byId.set(alert.id, alert);
    }
  }

  return [...byId.values()].sort((a, b) => {
    const severityDiff = severityOrder[a.severity] - severityOrder[b.severity];
    if (severityDiff !== 0) return severityDiff;
    return Date.parse(b.timestamp) - Date.parse(a.timestamp);
  });
}

export function aggregateAlerts(results: Array<DataSourceResult | null>): Alert[] {
  const alerts: Alert[] = [];
  for (const result of results) {
    if (!result?.alerts?.length) continue;
    alerts.push(...result.alerts);
  }

  const geoFeatures = results.flatMap((result) => result?.geoFeatures?.features ?? []);
  const proximityAlerts = geoFeatures
    .filter((feature) => feature.geometry.type === 'Point')
    .flatMap((feature) => {
      const properties = feature.properties ?? {};
      const layerId = String(properties.layerId ?? '');

      if (!['earthquakes', 'fires', 'conflicts', 'gdacs-disasters'].includes(layerId)) {
        return [];
      }

      const [lng, lat] = (feature.geometry as GeoJSON.Point).coordinates;
      const hits = checkInfrastructureProximity({ lat, lng }).slice(0, 2);
      if (!hits.length) return [];

      return hits.map((hit, idx) => ({
        id: `proximity-${feature.id ?? `${lat}-${lng}`}-${hit.asset.id}-${idx}`,
        severity:
          hit.alertLevel === 'critical'
            ? 'critical'
            : layerId === 'earthquakes' && toNumber(properties.magnitude, 0) >= 5
              ? 'high'
              : 'medium',
        title: 'Infrastructure proximity alert',
        description: `${String(properties.title ?? properties.place ?? properties.eventType ?? 'Event')} near ${hit.asset.name} (${hit.distanceKm.toFixed(1)}km)`,
        source: 'Proximity Engine',
        timestamp: nowIso(),
        location: { lat, lng },
      } satisfies Alert));
    });

  alerts.push(...proximityAlerts);

  return dedupeAndSortAlerts(alerts);
}
