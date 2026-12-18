'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { CameraFeedViewer } from '@/components/globe/CameraFeedViewer';
import { FlyInHUD } from '@/components/globe/FlyInHUD';
import { GlobeLoadingScreen } from '@/components/globe/GlobeLoadingScreen';
import { GlobeOverlayUI } from '@/components/globe/GlobeOverlayUI';
import { GlobeTooltip } from '@/components/globe/GlobeTooltip';
import { clusterDots, dotColorHex, dotSeverity, type GlobeDot } from '@/lib/globe/GlobeDots';
import type { FlyToFrame } from '@/lib/globe/GlobeFlyTo';
import { globeToMapView, latLngToSpherical, mapToGlobeView, type GlobeMapView } from '@/lib/globe/GlobeTransition';
import { GlobeScene } from '@/lib/globe/GlobeScene';
import { useDataStore } from '@/lib/store/data-store';
import { cn } from '@/lib/utils';

const INTRO_SESSION_KEY = 'lagoon-globe-intro-seen';

interface HoveredGlobeDot {
  dot: GlobeDot;
  x: number;
  y: number;
}

function getMapZoomForDotType(type: GlobeDot['type']): number {
  switch (type) {
    case 'camera':
      return 14;
    case 'fire':
      return 10;
    case 'earthquake':
      return 8;
    case 'conflict':
      return 7;
    case 'volcano':
      return 9;
    case 'outbreak':
      return 5;
    case 'alert':
      return 8;
    case 'news':
      return 7;
    default:
      return 8;
  }
}

function formatDotLatLng(dot: GlobeDot): string {
  const latLabel = `${Math.abs(dot.lat).toFixed(2)}°${dot.lat >= 0 ? 'N' : 'S'}`;
  const lngLabel = `${Math.abs(dot.lng).toFixed(2)}°${dot.lng >= 0 ? 'E' : 'W'}`;
  return `${latLabel} ${lngLabel}`;
}

function buildGlobeTooltipData(dot: GlobeDot): { source: string; primary: string; secondary?: string; meta?: string } {
  const props = (dot.data ?? {}) as Record<string, unknown>;
  const clusterCount = dot.clusterCount ?? 0;

  if (clusterCount > 1) {
    return {
      source: `${dot.type.toUpperCase()} CLUSTER`,
      primary: `${clusterCount.toLocaleString()} events`,
      secondary: formatDotLatLng(dot),
      meta: 'Click to zoom in',
    };
  }

  switch (dot.type) {
    case 'fire':
      return {
        source: 'NASA FIRMS',
        primary: `FRP ${Math.round(Number(props.frp ?? 0)) || '?'} · ${Number(props.confidence ?? 0) || '?'}% confidence`,
        secondary: formatDotLatLng(dot),
        meta: 'Detected recently',
      };
    case 'earthquake':
      return {
        source: 'USGS',
        primary: `M ${Number(props.magnitude ?? props.mag ?? 0).toFixed(1)} · Depth ${Math.round(Number(props.depth ?? 0)) || '?'}km`,
        secondary: String(props.place ?? 'Unknown location'),
        meta: String(props.timeAgo ?? 'Recent'),
      };
    case 'conflict':
      return {
        source: String(props.sourceId ?? 'ACLED').toUpperCase(),
        primary: String(props.eventType ?? 'Conflict event'),
        secondary: [String(props.location ?? ''), String(props.country ?? '')].filter(Boolean).join(', ') || 'Unknown location',
        meta:
          Number(props.fatalities ?? 0) > 0
            ? `${Math.round(Number(props.fatalities))} fatalities`
            : String(props.date ?? 'Recent'),
      };
    case 'camera':
      return {
        source: String(props.source ?? 'CAMERA').toUpperCase(),
        primary: String(props.title ?? props.name ?? 'Traffic camera'),
        secondary: [String(props.city ?? ''), String(props.state ?? props.region ?? '')].filter(Boolean).join(', ') || formatDotLatLng(dot),
        meta: 'Click to view feed →',
      };
    case 'volcano':
      return {
        source: 'SMITHSONIAN GVP',
        primary: String(props.name ?? 'Volcano'),
        secondary: `Alert level: ${String(props.alertLevel ?? props.status ?? 'Unknown')}`,
        meta: `Last eruption: ${String(props.lastEruption ?? props.lastActivity ?? 'Unknown')}`,
      };
    case 'outbreak':
      return {
        source: 'WHO DON',
        primary: String(props.disease ?? props.title ?? 'Disease outbreak'),
        secondary: String(props.country ?? ''),
        meta: `Published ${String(props.timeAgo ?? 'recently')}`,
      };
    case 'alert':
      return {
        source: 'NWS',
        primary: String(props.event ?? props.headline ?? 'Weather alert'),
        secondary: formatDotLatLng(dot),
      };
    case 'news':
      return {
        source: String(props.sourceId ?? 'GDELT').toUpperCase(),
        primary: String(props.title ?? props.name ?? 'News event'),
        secondary: String(props.locationName ?? props.country ?? formatDotLatLng(dot)),
        meta: String(props.timestamp ?? 'Recent'),
      };
    default:
      return {
        source: 'LAGOON',
        primary: dot.label ?? dot.type,
        secondary: formatDotLatLng(dot),
      };
  }
}

function geometryToLatLng(geometry: GeoJSON.Geometry): { lat: number; lng: number } | null {
  if (geometry.type === 'Point') {
    const [lng, lat] = geometry.coordinates;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng };
  }

  const collect = (coords: number[][]) => {
    let latSum = 0;
    let lngSum = 0;
    let count = 0;

    for (const pair of coords) {
      const [lng, lat] = pair;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      latSum += lat;
      lngSum += lng;
      count += 1;
    }

    if (count === 0) return null;
    return { lat: latSum / count, lng: lngSum / count };
  };

  if (geometry.type === 'MultiPoint' || geometry.type === 'LineString') {
    return collect(geometry.coordinates as number[][]);
  }

  if (geometry.type === 'Polygon') {
    const ring = geometry.coordinates[0] as number[][];
    return collect(ring);
  }

  if (geometry.type === 'MultiPolygon') {
    const ring = geometry.coordinates[0]?.[0] as number[][] | undefined;
    if (!ring) return null;
    return collect(ring);
  }

  return null;
}

interface GlobeViewProps {
  visible: boolean;
  initialMapView?: GlobeMapView | null;
  onEnterDashboard: (mapView: GlobeMapView) => void;
  onFocusLocation?: (location: { lat: number; lng: number; radiusKm: number; label?: string }) => void;
}

export function GlobeView({ visible, initialMapView, onEnterDashboard, onFocusLocation }: GlobeViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<GlobeScene | null>(null);
  const containerRef = useRef<HTMLElement | null>(null);
  const seenCriticalRef = useRef<Set<string>>(new Set());

  const [loadingProgress, setLoadingProgress] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [hintsVisible, setHintsVisible] = useState(false);
  const [flyFrame, setFlyFrame] = useState<FlyToFrame | null>(null);
  const [emittedTargetId, setEmittedTargetId] = useState<string | null>(null);
  const [hoveredDot, setHoveredDot] = useState<HoveredGlobeDot | null>(null);
  const globeTransitionLockRef = useRef(false);
  const mapGeo = useDataStore((state) => state.mapGeo);
  const dotCameraGeo = useDataStore((state) => state.dotCameraGeo);

  const reducedMotion = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, []);

  const allDots = useMemo<GlobeDot[]>(() => {
    const dots: GlobeDot[] = [];

    const features = [...mapGeo.features, ...dotCameraGeo.features];
    const seen = new Set<string>();

    for (const feature of features) {
      if (!feature.geometry) continue;

      const props = (feature.properties ?? {}) as Record<string, unknown>;
      const layerId = String(props.layerId ?? '');
      const sourceId = String(props.sourceId ?? '');
      const point = geometryToLatLng(feature.geometry);
      if (!point) continue;
      const { lat, lng } = point;

      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      if (layerId === 'cameras') {
        // Prefer dedicated DOT catalog camera data, but keep map-geo fallback when catalog is empty.
        if (sourceId === 'cameras' && dotCameraGeo.features.length > 0) continue;
        const id = `cam-${String(feature.id ?? `${lat}-${lng}`)}`;
        if (seen.has(id)) continue;
        seen.add(id);
        dots.push({
          id,
          lat,
          lng,
          type: 'camera',
          label: String(props.title ?? 'Camera'),
          data: props,
        });
        continue;
      }

      if (layerId === 'earthquakes') {
        dots.push({
          id: `quake-${String(feature.id ?? `${lat}-${lng}`)}`,
          lat,
          lng,
          type: 'earthquake',
          label: props.magnitude ? `M${Number(props.magnitude).toFixed(1)}` : 'Quake',
          data: props,
        });
        continue;
      }

      if (layerId === 'conflicts') {
        dots.push({
          id: `conflict-${String(feature.id ?? `${lat}-${lng}`)}`,
          lat,
          lng,
          type: 'conflict',
          // Built-in hotspots shown when no live conflict feed is reachable must not read as live events.
          label: props.sourceId === 'conflicts-static' ? `Sample · ${String(props.eventType ?? 'Conflict')}` : String(props.eventType ?? 'Conflict'),
          data: props,
        });
        continue;
      }

      if (layerId === 'fires') {
        dots.push({
          id: `fire-${String(feature.id ?? `${lat}-${lng}`)}`,
          lat,
          lng,
          type: 'fire',
          label: props.confidence ? `${Number(props.confidence)}% conf` : 'Fire',
          data: props,
        });
        continue;
      }

      if (layerId === 'weather-alerts') {
        dots.push({
          id: `wx-${String(feature.id ?? `${lat}-${lng}`)}`,
          lat,
          lng,
          type: 'alert',
          label: String(props.event ?? props.headline ?? 'Weather alert'),
          data: props,
        });
        continue;
      }

      if (layerId === 'volcanoes') {
        // The volcano feed also carries the whole Smithsonian catalogue (~1,200 quiet volcanoes).
        // Only volcanoes with a raised alert level are events; the rest turned the globe into amber confetti.
        const alertLevel = String(props.alertLevel ?? '').toUpperCase();
        if (!['ADVISORY', 'WATCH', 'WARNING'].includes(alertLevel)) continue;
        dots.push({
          id: `volcano-${String(feature.id ?? `${lat}-${lng}`)}`,
          lat,
          lng,
          type: 'volcano',
          label: String(props.name ?? props.title ?? 'Volcano'),
          data: props,
        });
        continue;
      }

      if (layerId === 'outbreaks') {
        dots.push({
          id: `outbreak-${String(feature.id ?? `${lat}-${lng}`)}`,
          lat,
          lng,
          type: 'outbreak',
          label: String(props.disease ?? props.title ?? 'Outbreak'),
          data: props,
        });
        continue;
      }

      if (layerId === 'gdelt-conflict') {
        dots.push({
          id: `gdelt-conflict-${String(feature.id ?? `${lat}-${lng}`)}`,
          lat,
          lng,
          type: 'conflict',
          label: String(props.title ?? 'GDELT conflict'),
          data: props,
        });
        continue;
      }

      if (
        layerId === 'news-events' ||
        layerId === 'gdelt-unrest' ||
        layerId === 'gdelt-disaster' ||
        layerId === 'gdelt-breaking'
      ) {
        dots.push({
          id: `news-${layerId}-${String(feature.id ?? `${lat}-${lng}`)}`,
          lat,
          lng,
          type: 'news',
          label: String(props.title ?? props.name ?? 'News event'),
          data: props,
        });
      }
    }

    return dots.slice(0, 2000);
  }, [dotCameraGeo.features, mapGeo.features]);

  const dotCounts = useMemo(
    () => ({
      cameras: allDots.filter((dot) => dot.type === 'camera').length,
      earthquakes: allDots.filter((dot) => dot.type === 'earthquake').length,
      conflicts: allDots.filter((dot) => dot.type === 'conflict').length,
      fires: allDots.filter((dot) => dot.type === 'fire').length,
      conflictsAreSample: allDots.some((dot) => dot.type === 'conflict' && dot.data?.sourceId === 'conflicts-static'),
    }),
    [allDots],
  );

  useEffect(() => {
    if (!canvasRef.current || sceneRef.current) return;

    const canvas = canvasRef.current;
    const scene = new GlobeScene(canvas, {
      mobile: window.innerWidth < 768,
      reducedMotion,
      onLoadProgress: setLoadingProgress,
      onLoaded: () => {
        setLoaded(true);
      },
      onDotClick: (dot) => {
        if ((dot.clusterCount ?? 0) > 1) {
          const current = scene.getSphericalView();
          const closerRadius = Math.max(1.3, current.radius * 0.72);
          scene.setView(latLngToSpherical(dot.lat, dot.lng, closerRadius));
          return;
        }

        scene.triggerSurfaceRing(dot.lat, dot.lng, dotColorHex(dot));

        if (dot.type === 'camera') {
          scene.flyToTarget({
            id: dot.id,
            cameraId: String(dot.data?.id ?? dot.id),
            lat: dot.lat,
            lng: dot.lng,
            label: dot.label,
            feedUrl: String(dot.data?.embed ?? dot.data?.snapshot ?? ''),
            feedType: dot.data?.embed ? 'iframe' : 'image',
            source: String(dot.data?.source ?? 'LAGOON'),
          });
          return;
        }

        if (globeTransitionLockRef.current) return;
        globeTransitionLockRef.current = true;

        void scene
          .diveTo(dot.lat, dot.lng, 600, 1.08)
          .then(() => {
            onEnterDashboard({
              lat: dot.lat,
              lng: dot.lng,
              zoom: getMapZoomForDotType(dot.type),
            });
          })
          .finally(() => {
            globeTransitionLockRef.current = false;
          });
      },
      onDotHover: (payload) => {
        setHoveredDot(payload);
      },
      onFlyFrame: (frame) => {
        setFlyFrame(frame);
      },
    });

    sceneRef.current = scene;
    containerRef.current = canvas.closest('.globe-view');

    const resize = () => {
      const containerRect = containerRef.current?.getBoundingClientRect();
      const rect = canvas.getBoundingClientRect();
      const width = containerRect?.width || rect.width || window.innerWidth;
      const height = containerRect?.height || rect.height || window.innerHeight;
      scene.setSize(width, height);
    };
    resize();

    const observer = new ResizeObserver(() => resize());
    if (containerRef.current) {
      observer.observe(containerRef.current);
    } else {
      observer.observe(canvas);
    }
    window.addEventListener('resize', resize);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resize);
      scene.dispose();
      sceneRef.current = null;
      containerRef.current = null;
    };
  }, [reducedMotion]);

  useEffect(() => {
    if (!loaded) return;

    const seen = sessionStorage.getItem(INTRO_SESSION_KEY);
    if (!seen) {
      setHintsVisible(true);
      sessionStorage.setItem(INTRO_SESSION_KEY, 'true');
      const timer = window.setTimeout(() => setHintsVisible(false), 5_000);
      return () => window.clearTimeout(timer);
    }

    setHintsVisible(false);
    return;
  }, [loaded]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !allDots.length) return;

    const radius = scene.getSphericalView().radius;
    scene.setDots(clusterDots(allDots, radius));

    // New serious events announce themselves once with a ripple across the surface.
    const criticalDots = allDots.filter(
      (dot) => dot.type !== 'camera' && dot.type !== 'news' && dot.data?.sourceId !== 'conflicts-static' && dotSeverity(dot) >= 0.6,
    );

    for (const dot of criticalDots.slice(0, 20)) {
      if (seenCriticalRef.current.has(dot.id)) continue;
      seenCriticalRef.current.add(dot.id);
      scene.triggerSurfaceRing(dot.lat, dot.lng, dotColorHex(dot));
    }
  }, [allDots]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !visible || !initialMapView) return;

    scene.setView(mapToGlobeView(initialMapView));
  }, [initialMapView, visible]);

  useEffect(() => {
    sceneRef.current?.setPaused(!visible);
    if (visible) return;
    setHoveredDot(null);
  }, [visible, loaded]);

  useEffect(() => {
    if (!visible) return;

    const handler = (event: KeyboardEvent) => {
      const scene = sceneRef.current;
      if (!scene) return;

      if (event.key === 'Escape') {
        if (flyFrame?.phase === 'viewing' || flyFrame?.phase === 'transition') {
          scene.flyOut();
        }
        return;
      }

      if (event.key.toLowerCase() === 'r') {
        scene.resetOrbit();
        return;
      }

      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        const mapView = globeToMapView(scene.getSphericalView());
        onEnterDashboard(mapView);
        return;
      }

      if (event.key.toLowerCase() === 'g') {
        const mapView = globeToMapView(scene.getSphericalView());
        onEnterDashboard(mapView);
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [flyFrame?.phase, onEnterDashboard, visible]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !allDots.length || !visible) return;

    let frameId = 0;
    let lastTick = 0;
    let cancelled = false;

    const tick = (timestamp: number) => {
      if (cancelled) return;
      if (timestamp - lastTick >= 800) {
        const radius = scene.getSphericalView().radius;
        scene.setDots(clusterDots(allDots, radius));
        lastTick = timestamp;
      }
      frameId = window.requestAnimationFrame(tick);
    };

    frameId = window.requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frameId);
    };
  }, [allDots, visible]);

  const handleEnterDashboard = () => {
    const scene = sceneRef.current;
    if (!scene) return;
    onEnterDashboard(globeToMapView(scene.getSphericalView()));
  };

  const activeCamera = flyFrame?.target && flyFrame.target.id.startsWith('cam-') ? flyFrame.target : null;
  const shake = flyFrame?.shakeOffset ?? { x: 0, y: 0 };

  useEffect(() => {
    if (!onFocusLocation || !flyFrame || flyFrame.phase !== 'viewing') return;
    if (emittedTargetId === flyFrame.target.id) return;

    setEmittedTargetId(flyFrame.target.id);
    onFocusLocation({
      lat: flyFrame.target.lat,
      lng: flyFrame.target.lng,
      radiusKm: 25,
      label: flyFrame.target.label,
    });
  }, [emittedTargetId, flyFrame, onFocusLocation]);

  useEffect(() => {
    if (!flyFrame || flyFrame.phase === 'viewing') return;
    setEmittedTargetId(null);
  }, [flyFrame]);

  return (
    <section className={cn('globe-view', visible ? 'is-visible' : 'is-hidden')} aria-hidden={!visible}>
      <canvas
        ref={canvasRef}
        className="globe-canvas"
        style={{
          opacity: flyFrame?.globeOpacity ?? 1,
          transform: `translate(${shake.x}px, ${shake.y}px)`,
        }}
      />

      <GlobeLoadingScreen progress={loadingProgress} loaded={loaded} visible={!loaded} />

      <GlobeOverlayUI hintVisible={hintsVisible} counts={dotCounts} onEnterDashboard={handleEnterDashboard} />

      <FlyInHUD
        visible={Boolean(flyFrame && flyFrame.phase !== 'viewing' && flyFrame.phase !== 'idle')}
        altitudeKm={flyFrame?.hudAltitude ?? 0}
        lat={flyFrame?.target.lat ?? 0}
        lng={flyFrame?.target.lng ?? 0}
        text={flyFrame?.hudText ?? ''}
      />

      <CameraFeedViewer
        open={Boolean(activeCamera && flyFrame?.showFeed)}
        opacity={flyFrame?.feedOpacity ?? 1}
        cameraId={activeCamera?.cameraId ?? activeCamera?.id ?? ''}
        title={activeCamera?.label ?? 'Live Camera'}
        lat={activeCamera?.lat ?? 0}
        lng={activeCamera?.lng ?? 0}
        source={activeCamera?.source ?? 'LAGOON'}
        feedUrl={activeCamera?.feedUrl}
        feedType={activeCamera?.feedType ?? 'image'}
        onClose={() => {
          sceneRef.current?.flyOut();
        }}
        onOpenInMap={() => {
          if (!activeCamera) return;
          onEnterDashboard({
            lat: activeCamera.lat,
            lng: activeCamera.lng,
            zoom: 14,
          });
        }}
      />

      {hoveredDot && !activeCamera ? (
        <GlobeTooltip
          x={hoveredDot.x}
          y={hoveredDot.y}
          visible
          data={buildGlobeTooltipData(hoveredDot.dot)}
        />
      ) : null}
    </section>
  );
}
