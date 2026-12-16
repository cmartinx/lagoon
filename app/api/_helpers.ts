import { NextRequest, NextResponse } from 'next/server';

import { getEdgeCacheHeaderForSource } from '@/lib/cache/edge-ttls';
import { getOrchestrator } from '@/lib/orchestrator';

export const runtime = 'nodejs';

function summarize(sourceId: string, geoFeatures?: GeoJSON.FeatureCollection, data?: unknown) {
  if (!geoFeatures) return [];

  const points = geoFeatures.features.filter((feature) => feature.geometry.type === 'Point');

  switch (sourceId) {
    case 'cameras': {
      return points
        .slice(0, 2000)
        .map((feature) => {
          const props = (feature.properties ?? {}) as Record<string, unknown>;
          const [lng, lat] = (feature.geometry as GeoJSON.Point).coordinates;
          return {
            id: String(feature.id ?? props.id ?? `${lat}-${lng}`),
            lat,
            lng,
            title: String(props.title ?? 'Camera'),
            snapshot: props.snapshot,
            embed: props.embed,
            source: 'Windy Webcams',
          };
        });
    }
    case 'usgs-earthquakes': {
      return points.slice(0, 1200).map((feature) => {
        const props = (feature.properties ?? {}) as Record<string, unknown>;
        const [lng, lat] = (feature.geometry as GeoJSON.Point).coordinates;
        return {
          id: String(feature.id ?? `${lat}-${lng}`),
          lat,
          lng,
          magnitude: Number(props.magnitude ?? 0),
          place: String(props.place ?? props.title ?? 'Earthquake'),
          time: Number(props.time ?? Date.now()),
        };
      });
    }
    case 'acled': {
      return points.slice(0, 1500).map((feature) => {
        const props = (feature.properties ?? {}) as Record<string, unknown>;
        const [lng, lat] = (feature.geometry as GeoJSON.Point).coordinates;
        return {
          id: String(feature.id ?? `${lat}-${lng}`),
          lat,
          lng,
          eventType: String(props.eventType ?? 'Conflict'),
          fatalities: Number(props.fatalities ?? 0),
          country: String(props.country ?? ''),
        };
      });
    }
    case 'nasa-firms': {
      return points.slice(0, 3000).map((feature) => {
        const props = (feature.properties ?? {}) as Record<string, unknown>;
        const [lng, lat] = (feature.geometry as GeoJSON.Point).coordinates;
        return {
          id: String(feature.id ?? `${lat}-${lng}`),
          lat,
          lng,
          frp: Number(props.frp ?? 0),
          confidence: Number(props.confidence ?? 0),
        };
      });
    }
    default: {
      if (Array.isArray(data)) {
        return data;
      }
      return points.map((feature) => {
        const [lng, lat] = (feature.geometry as GeoJSON.Point).coordinates;
        return {
          id: String(feature.id ?? `${lat}-${lng}`),
          lat,
          lng,
        };
      });
    }
  }
}

export async function sourceRoute(sourceId: string, request?: NextRequest) {
  const orchestrator = getOrchestrator();
  if (!orchestrator.getSourceIds().includes(sourceId)) {
    return NextResponse.json({ error: `Unknown source '${sourceId}'` }, { status: 404 });
  }

  await orchestrator.ensureFresh(sourceId);
  const result = orchestrator.getData(sourceId);

  if (request?.nextUrl.searchParams.get('summary') === 'true') {
    return NextResponse.json(summarize(sourceId, result?.geoFeatures, result?.data), {
      headers: {
        'Cache-Control': getEdgeCacheHeaderForSource(sourceId),
      },
    });
  }

  return NextResponse.json(
    {
      sourceId,
      status: orchestrator.getStatus().find((source) => source.id === sourceId),
      result,
    },
    {
      headers: {
        'Cache-Control': getEdgeCacheHeaderForSource(sourceId),
      },
    },
  );
}
