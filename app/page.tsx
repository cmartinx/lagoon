'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { CameraFeedViewer } from '@/components/globe/CameraFeedViewer';
import { CameraWall } from '@/components/panels/CameraWall';
import { cn } from '@/lib/utils';
import { GlobeOverlayUI } from '@/components/globe/GlobeOverlayUI';
import { camerasFromGeo, nearestCameras, type BrowsableCamera } from '@/lib/cameras/browse';
import { useDataStore } from '@/lib/store/data-store';
import { useLiveVideo, youtubeEmbedUrl } from '@/lib/ui/live-video';
import { Header } from '@/components/layout/Header';
import { PwaRegister } from '@/components/layout/PwaRegister';
import { TacticalOverlays } from '@/components/layout/TacticalOverlays';
import type { CanaryCompositeSummary } from '@/components/panels/CanaryCompact';
import { useAlerts } from '@/hooks/useAlerts';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { usePanelManager } from '@/hooks/usePanelManager';
import { abortFetches } from '@/lib/fetch/dedupe-fetch';
import { captureAndCreateSnapshot } from '@/lib/share/snapshot';
import { loadPreferences, shouldSkipGlobeIntro } from '@/lib/state/layer-preferences';
import { cycleViewMode, type ViewMode } from '@/lib/view-mode';
import type { LayerToggleKey } from '@/components/map/layers/types';

const MapCanvas = dynamic(() => import('@/components/map/MapCanvas').then((mod) => mod.MapCanvas), {
  ssr: false,
});
const ContentPanel = dynamic(() => import('@/components/layout/ContentPanel').then((mod) => mod.ContentPanel), {
  ssr: false,
});
const AlertTicker = dynamic(() => import('@/components/layout/AlertTicker').then((mod) => mod.AlertTicker), {
  ssr: false,
});
const KillFeed = dynamic(() => import('@/components/layout/KillFeed').then((mod) => mod.KillFeed), {
  ssr: false,
});
const OnboardingHints = dynamic(() => import('@/components/layout/OnboardingHints').then((mod) => mod.OnboardingHints), {
  ssr: false,
});
const KeyboardHelpOverlay = dynamic(
  () => import('@/components/layout/KeyboardHelpOverlay').then((mod) => mod.KeyboardHelpOverlay),
  { ssr: false },
);
const CanaryCompact = dynamic(() => import('@/components/panels/CanaryCompact').then((mod) => mod.CanaryCompact), {
  ssr: false,
});
const AudioPlayer = dynamic(() => import('@/components/ui/AudioPlayer').then((mod) => mod.AudioPlayer), {
  ssr: false,
});

interface MapViewState {
  lat: number;
  lng: number;
  zoom: number;
}

interface IntelData {
  id: string;
  title: string;
  source: string;
  timestamp: string;
  description: string;
  layer?: string;
  facts?: Array<{ label: string; value: string }>;
  link?: string;
  lat?: number;
  lng?: number;
}

interface AudioFeedState {
  feedName: string;
  location: string;
  listeners?: number;
  streamUrl: string;
  type: 'scanner' | 'atc';
}

type SurfaceState = 'globe' | 'map' | 'transition-to-map' | 'transition-to-globe';
type OnboardingStep = 'layers' | 'canary' | 'intel' | null;

const TRANSITION_MS = 1150;
const CAMERA_NEIGHBOURS = 24;
const ONBOARDING_STORAGE_KEY = 'lagoon-onboarding';
const SHARE_RESET_MS = 3_000;
const hasMapToken = Boolean(process.env.NEXT_PUBLIC_MAPBOX_TOKEN);
const VIEW_MODE_STORAGE_KEY = 'lagoon-view-mode';
const LAST_VISIT_STORAGE_KEY = 'lagoon-last-visit';

export default function HomePage() {
  const [helpOpen, setHelpOpen] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('normal');
  const [canaryExpanded, setCanaryExpanded] = useState(false);
  const [canaryComposite, setCanaryComposite] = useState<CanaryCompositeSummary>({
    score: 0,
    status: 'green',
    summary: 'All quiet across canary indicators. Baseline conditions hold.',
  });
  const [activeLayers, setActiveLayers] = useState<LayerToggleKey[]>([]);
  const [shareState, setShareState] = useState<'idle' | 'capturing' | 'copied' | 'error'>('idle');
  const [audioFeed, setAudioFeed] = useState<AudioFeedState | null>(null);
  const [mounted, setMounted] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [hasLayerInteraction, setHasLayerInteraction] = useState(false);
  const [hasMarkerInteraction, setHasMarkerInteraction] = useState(false);
  const [onboardingStep, setOnboardingStep] = useState<OnboardingStep>(null);
  const [completedOnboarding, setCompletedOnboarding] = useState<Set<string>>(() => {
    if (typeof window === 'undefined') return new Set();

    try {
      const stored = window.localStorage.getItem(ONBOARDING_STORAGE_KEY);
      if (!stored) return new Set();
      return new Set(JSON.parse(stored) as string[]);
    } catch {
      return new Set();
    }
  });

  const [surfaceState, setSurfaceState] = useState<SurfaceState | 'loading'>('loading');
  const [mapView, setMapView] = useState<MapViewState>({ lat: 22, lng: 10, zoom: 1.55 });
  const [pendingMapView, setPendingMapView] = useState<MapViewState | null>(null);

  const [intelData, setIntelData] = useState<IntelData | null>(null);
  const [opsTarget, setOpsTarget] = useState<{ lat: number; lng: number; radiusKm: number; label?: string } | null>(
    null,
  );

  const { activePanel, openPanel, showPanel, closePanel } = usePanelManager();

  // Camera browsing: the list being stepped through and the position in it.
  const dotCameraGeo = useDataStore((state) => state.dotCameraGeo);
  const cameras = useMemo(() => camerasFromGeo(dotCameraGeo), [dotCameraGeo]);
  const [cameraSession, setCameraSession] = useState<{ list: BrowsableCamera[]; index: number } | null>(null);
  const [requestedLayer, setRequestedLayer] = useState<{ key: 'cameras'; nonce: number } | null>(null);
  const liveVideo = useLiveVideo((state) => state.nowPlaying);
  const closeLiveVideo = useLiveVideo((state) => state.close);
  const [cameraWall, setCameraWall] = useState<{ list: BrowsableCamera[]; title: string } | null>(null);
  const [selectedChokepointId, setSelectedChokepointId] = useState<string | null>(null);
  const activeCamera = cameraSession ? cameraSession.list[cameraSession.index] ?? null : null;

  const openCameraBrowser = useCallback(() => {
    setRequestedLayer({ key: 'cameras', nonce: Date.now() });
    showPanel('cameras');
  }, [showPanel]);

  // The wall shows the feeds closest to wherever the map is centred right now.
  const openCameraWall = useCallback(() => {
    setRequestedLayer({ key: 'cameras', nonce: Date.now() });
    setCameraWall({
      list: nearestCameras(cameras, { lat: mapView.lat, lng: mapView.lng }, 9),
      title: `Nearest to ${Math.abs(mapView.lat).toFixed(2)}°${mapView.lat >= 0 ? 'N' : 'S'} ${Math.abs(mapView.lng).toFixed(2)}°${mapView.lng >= 0 ? 'E' : 'W'}`,
    });
  }, [cameras, mapView.lat, mapView.lng]);

  const stepCamera = useCallback((direction: 1 | -1) => {
    setCameraSession((current) => {
      if (!current || current.list.length < 2) return current;
      const index = (current.index + direction + current.list.length) % current.list.length;
      return { ...current, index };
    });
  }, []);
  const { alerts } = useAlerts(15_000);

  useEffect(() => {
    try {
      const prefs = loadPreferences();
      const restoredMapView = prefs?.lastCenter?.length
        ? {
            lat: prefs.lastCenter[1],
            lng: prefs.lastCenter[0],
            zoom: prefs.lastZoom,
          }
        : null;

      let savedSurface: string | null = null;
      let savedLastVisit = Number.NaN;
      try {
        savedSurface = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
        savedLastVisit = Number(window.localStorage.getItem(LAST_VISIT_STORAGE_KEY) ?? '');
      } catch {
        // Storage can fail in private mode or restricted environments.
      }

      const lastVisit = Number.isFinite(savedLastVisit) ? savedLastVisit : prefs?.lastVisit ?? null;
      const skipGlobe = shouldSkipGlobeIntro(lastVisit);
      const initialSurface: SurfaceState = skipGlobe || savedSurface === 'dashboard' ? 'map' : 'globe';

      if (restoredMapView) {
        setMapView(restoredMapView);
        if (initialSurface === 'map') {
          setPendingMapView(restoredMapView);
        }
      }

      if (prefs?.activeLayers) {
        setActiveLayers(prefs.activeLayers);
      }

      setSurfaceState(initialSurface);
    } catch {
      // Never block startup on state restoration failures.
      setSurfaceState('globe');
    } finally {
      setMounted(true);
    }
  }, []);

  // One globe for both surfaces: the map is always on screen; "globe" is the same map in landing mode.
  const mapVisible = surfaceState === 'map' || surfaceState === 'transition-to-map';
  const mapInteractive = surfaceState === 'map';
  const cinematic = surfaceState === 'globe' || surfaceState === 'transition-to-globe';

  // Landing legend counts, from the same feed the map draws.
  const mapGeo = useDataStore((state) => state.mapGeo);
  const landingCounts = useMemo(() => {
    const count = (layers: string[]) =>
      mapGeo.features.filter((feature) => layers.includes(String(feature.properties?.layerId ?? ''))).length;
    return {
      cameras: dotCameraGeo.features.length,
      earthquakes: count(['earthquakes']),
      conflicts: count(['conflicts', 'gdelt-conflict']),
      fires: count(['fires']),
      conflictsAreSample: mapGeo.features.some((feature) => feature.properties?.sourceId === 'conflicts-static'),
    };
  }, [dotCameraGeo.features.length, mapGeo.features]);

  const startTransition = (next: SurfaceState) => {
    setSurfaceState(next);
    window.setTimeout(() => {
      setSurfaceState(next === 'transition-to-map' ? 'map' : 'globe');
    }, TRANSITION_MS);
  };

  const transitionToMap = (nextView: MapViewState) => {
    // The camera catalogue is deliberately not aborted here: it is slow, refreshes only every six hours,
    // and cancelling it on every surface switch left the dashboard with zero cameras.
    abortFetches(['scanners', 'aqi', 'radiation', 'power', 'flood']);
    setHelpOpen(false);
    setPendingMapView(nextView);
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, 'dashboard');
      window.localStorage.setItem(LAST_VISIT_STORAGE_KEY, Date.now().toString());
    } catch {
      // Ignore storage failures.
    }

    if (surfaceState === 'map' || surfaceState === 'transition-to-map') return;
    startTransition('transition-to-map');
  };

  const transitionToGlobe = () => {
    // The camera catalogue is deliberately not aborted here: it is slow, refreshes only every six hours,
    // and cancelling it on every surface switch left the dashboard with zero cameras.
    abortFetches(['scanners', 'aqi', 'radiation', 'power', 'flood']);
    setHelpOpen(false);
    closePanel();
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, 'globe');
    } catch {
      // Ignore storage failures.
    }

    if (surfaceState === 'globe' || surfaceState === 'transition-to-globe') return;
    startTransition('transition-to-globe');
  };

  const handleShare = useCallback(async () => {
    if (surfaceState !== 'map') {
      setShareState('error');
      window.setTimeout(() => setShareState('idle'), SHARE_RESET_MS);
      return;
    }

    setShareState('capturing');

    try {
      const { url } = await captureAndCreateSnapshot({
        mapCenter: [mapView.lng, mapView.lat],
        mapZoom: mapView.zoom,
        activeLayers,
        canaryStatus: canaryComposite.status,
        canaryScore: canaryComposite.score,
        alerts,
        viewportId: 'lagoon-root',
      });

      try {
        await navigator.clipboard.writeText(url);
      } catch {
        // Keep success state even when clipboard write is blocked by browser policy.
      }

      setShareState('copied');
    } catch {
      setShareState('error');
    } finally {
      window.setTimeout(() => setShareState('idle'), SHARE_RESET_MS);
    }
  }, [activeLayers, alerts, canaryComposite.score, canaryComposite.status, mapView.lat, mapView.lng, mapView.zoom, surfaceState]);

  useKeyboardShortcuts({
    enabled: mounted && mapInteractive,
    onSearch: () => openPanel('search'),
    onHelp: () => setHelpOpen((current) => !current),
    onToggleNews: () => openPanel('news'),
    onToggleCameras: () => (activePanel === 'cameras' ? closePanel() : openCameraBrowser()),
    onOpenCameraWall: openCameraWall,
    onToggleTrade: () => openPanel('trade'),
    onToggleImpact: () => openPanel('impact'),
    onToggleCanary: () => setCanaryExpanded((current) => !current),
    onCycleViewMode: () => setViewMode((current) => cycleViewMode(current)),
    onResetViewMode: () => setViewMode('normal'),
    onToggleGlobe: () => transitionToGlobe(),
    onScreenshot: () => {
      void handleShare();
    },
    onEscape: () => {
      if (cameraWall) {
        setCameraWall(null);
        return;
      }

      if (liveVideo) {
        closeLiveVideo();
        return;
      }

      if (cameraSession) {
        setCameraSession(null);
        return;
      }

      if (activePanel) {
        closePanel();
        return;
      }

      if (helpOpen) {
        setHelpOpen(false);
        return;
      }

      if (canaryExpanded) {
        setCanaryExpanded(false);
      }
    },
  });

  useEffect(() => {
    if (!mounted || !mapReady || !mapVisible) {
      setOnboardingStep(null);
      return;
    }

    if (!completedOnboarding.has('layers')) {
      setOnboardingStep('layers');
      return;
    }

    if (hasLayerInteraction && !completedOnboarding.has('canary')) {
      setOnboardingStep('canary');
      return;
    }

    if (hasMarkerInteraction && !completedOnboarding.has('intel')) {
      setOnboardingStep('intel');
      return;
    }

    setOnboardingStep(null);
  }, [completedOnboarding, hasLayerInteraction, hasMarkerInteraction, mapReady, mapVisible, mounted]);

  const dismissOnboarding = (step: Exclude<OnboardingStep, null>) => {
    setCompletedOnboarding((current) => {
      const next = new Set(current);
      next.add(step);
      window.localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify([...next]));
      return next;
    });
    setOnboardingStep(null);
  };

  // Surface hand-off. The globe dives forward and dissolves while the dashboard opens through an
  // expanding iris and its chrome powers on; the reverse plays when returning to the globe.
  // The landing page is the map now, so say plainly when the map can't load instead of waiting forever.
  const [mapSlow, setMapSlow] = useState(false);
  useEffect(() => {
    if (mapReady) {
      setMapSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setMapSlow(true), 20_000);
    return () => window.clearTimeout(timer);
  }, [mapReady]);

  const shellClass = cn(
    'lagoon-shell absolute inset-0 z-10',
    cinematic && 'is-cinematic',
    surfaceState === 'transition-to-map' && 'is-wrapping',
    mapReady && 'is-map-ready',
  );

  // Landing keys: Enter or G opens the dashboard right where the globe is pointing.
  useEffect(() => {
    if (surfaceState !== 'globe') return;
    const handler = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && ['INPUT', 'TEXTAREA'].includes(event.target.tagName)) return;
      if (event.key === 'Enter' || event.key.toLowerCase() === 'g') {
        event.preventDefault();
        transitionToMap(mapView);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  if (!mounted || surfaceState === 'loading') {
    return (
      <main
        className="fixed inset-0 grid place-items-center bg-[#0a0a0a]"
        style={{
          position: 'fixed',
          inset: 0,
          display: 'grid',
          placeItems: 'center',
          background: '#0a0a0a',
        }}
      >
        <span
          className="data-font animate-pulse text-sm tracking-[0.3em] text-emerald-500"
          style={{
            fontFamily: 'JetBrains Mono, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
            fontSize: 12,
            letterSpacing: '0.3em',
            color: '#34d399',
          }}
        >
          LAGOON
        </span>
      </main>
    );
  }

  return (
    <main id="lagoon-root" className="relative h-screen overflow-hidden bg-bg-primary text-text-primary">
      <PwaRegister />

      <div
        className={cn(
          'landing-overlay',
          surfaceState === 'transition-to-map' && 'is-leaving',
          surfaceState === 'map' && 'is-hidden',
        )}
        aria-hidden={!cinematic}
      >
        <GlobeOverlayUI hintVisible={false} counts={landingCounts} onEnterDashboard={() => transitionToMap(mapView)} />
        {!mapReady ? (
          hasMapToken ? (
            <div className={cn('landing-loading', mapSlow && 'is-stalled')}>
              {mapSlow ? 'The map is not loading. Check your connection and the Mapbox token.' : 'Loading the globe'}
            </div>
          ) : (
            <div className="landing-loading is-stalled">Missing NEXT_PUBLIC_MAPBOX_TOKEN. Add it to .env.local to render the globe.</div>
          )
        ) : null}
      </div>

      <div className={shellClass}>
        <div className="map-column flex h-full flex-col">
          <Header
            coords={{ lat: mapView.lat, lng: mapView.lng }}
            zoom={mapView.zoom}
            onOpenSearch={() => openPanel('search')}
            onOpenCameras={openCameraBrowser}
            onOpenTrade={() => openPanel('trade')}
            onOpenImpact={() => openPanel('impact')}
            onShare={() => {
              void handleShare();
            }}
            shareState={shareState}
            viewMode={viewMode}
            onToggleGlobe={() => transitionToGlobe()}
          />

          <section className="map-stage relative min-h-0 flex-1 pt-9">
            <MapCanvas
              viewMode={viewMode}
              interactive={surfaceState === 'map' || surfaceState === 'globe'}
              cinematic={cinematic}
              panelOpen={Boolean(activePanel)}
              desiredView={pendingMapView}
              onMapReadyChange={setMapReady}
              onViewStateChange={(nextView) => {
                setMapView(nextView);

                if (pendingMapView) {
                  const latClose = Math.abs(nextView.lat - pendingMapView.lat) < 0.001;
                  const lngClose = Math.abs(nextView.lng - pendingMapView.lng) < 0.001;
                  const zoomClose = Math.abs(nextView.zoom - pendingMapView.zoom) < 0.05;
                  if (latClose && lngClose && zoomClose) {
                    setPendingMapView(null);
                  }
                }
              }}
              onActiveLayersChange={setActiveLayers}
              onMapIntelSelect={(data) => {
                setHasMarkerInteraction(true);
                setIntelData(data);
                openPanel('intel-file');
              }}
              onOpenOpsAtCenter={(target) => {
                setOpsTarget(target);
                openPanel('ops-picture');
              }}
              onLayerInteracted={() => setHasLayerInteraction(true)}
              requestedLayer={requestedLayer}
              onChokepointSelect={(id) => {
                setSelectedChokepointId(id);
                showPanel('trade');
              }}
              onCameraSelect={(camera) => {
                setHasMarkerInteraction(true);
                // Step list = the clicked camera followed by its nearest neighbours.
                const others = nearestCameras(
                  cameras.filter((item) => item.id !== camera.id),
                  camera,
                  CAMERA_NEIGHBOURS,
                );
                setCameraSession({ list: [camera, ...others], index: 0 });
              }}
            />

            <CanaryCompact
              expanded={canaryExpanded}
              onExpandedChange={setCanaryExpanded}
              onCompositeChange={setCanaryComposite}
            />

            <ContentPanel
              activePanel={activePanel}
              intelData={intelData}
              opsTarget={opsTarget}
              onClose={closePanel}
              onFlyTo={(view) => {
                setPendingMapView(view);
                closePanel();
              }}
              onOpenIntel={(data) => {
                setIntelData(data);
                openPanel('intel-file');
              }}
              onOpenOpsFromIntel={() => {
                if (!intelData || typeof intelData.lat !== 'number' || typeof intelData.lng !== 'number') return;
                setOpsTarget({ lat: intelData.lat, lng: intelData.lng, radiusKm: 25, label: intelData.title });
                openPanel('ops-picture');
              }}
              onPlayAudio={(audio) => setAudioFeed(audio)}
              cameras={cameras}
              mapCenter={{ lat: mapView.lat, lng: mapView.lng }}
              activeCameraId={activeCamera?.id ?? null}
              onOpenCameraWall={openCameraWall}
              selectedChokepointId={selectedChokepointId}
              onSelectChokepoint={setSelectedChokepointId}
              onLocate={(view) => setPendingMapView(view)}
              onOpenOpsAt={(target) => {
                setOpsTarget(target);
                showPanel('ops-picture');
              }}
              onSelectCamera={(camera, list) => {
                setCameraSession({ list, index: Math.max(0, list.findIndex((item) => item.id === camera.id)) });
                setPendingMapView({ lat: camera.lat, lng: camera.lng, zoom: Math.max(mapView.zoom, 11) });
              }}
            />

            {liveVideo ? (
              <div className="camera-dock is-video">
                <CameraFeedViewer
                  open
                  cameraId={liveVideo.videoId}
                  title={liveVideo.title}
                  subtitle={`${liveVideo.channel} · re: ${liveVideo.context}`}
                  lat={0}
                  lng={0}
                  source={`YouTube · ${liveVideo.channel} · unverified third-party stream`}
                  feedUrl={youtubeEmbedUrl(liveVideo.videoId)}
                  feedType="iframe"
                  onClose={closeLiveVideo}
                />
              </div>
            ) : null}

            {cameraWall ? (
              <CameraWall
                cameras={cameraWall.list}
                title={cameraWall.title}
                onClose={() => setCameraWall(null)}
                onSelect={(camera) => {
                  setCameraSession({ list: cameraWall.list, index: Math.max(0, cameraWall.list.findIndex((item) => item.id === camera.id)) });
                  setCameraWall(null);
                }}
              />
            ) : null}

            {activeCamera && cameraSession ? (
              <div className="camera-dock">
                <CameraFeedViewer
                  open
                  cameraId={activeCamera.id}
                  title={activeCamera.title}
                  subtitle={[activeCamera.route, activeCamera.city, activeCamera.region].filter(Boolean).join(' · ')}
                  lat={activeCamera.lat}
                  lng={activeCamera.lng}
                  source={activeCamera.source}
                  feedUrl={activeCamera.imageUrl}
                  feedType="image"
                  position={{ index: cameraSession.index, total: cameraSession.list.length }}
                  onPrev={cameraSession.list.length > 1 ? () => stepCamera(-1) : undefined}
                  onNext={cameraSession.list.length > 1 ? () => stepCamera(1) : undefined}
                  openInMapLabel="LOCATE"
                  onOpenInMap={() => setPendingMapView({ lat: activeCamera.lat, lng: activeCamera.lng, zoom: 14 })}
                  onClose={() => setCameraSession(null)}
                />
              </div>
            ) : null}
          </section>

          {audioFeed ? (
            <AudioPlayer
              feedName={audioFeed.feedName}
              location={audioFeed.location}
              listeners={audioFeed.listeners}
              streamUrl={audioFeed.streamUrl}
              type={audioFeed.type}
              onClose={() => setAudioFeed(null)}
            />
          ) : null}

          <AlertTicker hidden={activePanel === 'news'} />
          <KillFeed hasAudio={Boolean(audioFeed)} />
        </div>
      </div>

      {surfaceState === 'transition-to-map' || surfaceState === 'transition-to-globe' ? (
        <div className={cn('hud-scan', surfaceState === 'transition-to-map' ? 'is-opening' : 'is-closing')} aria-hidden="true" />
      ) : null}

      <TacticalOverlays viewMode={viewMode} isMapMode={mapVisible} />
      <OnboardingHints step={mapReady ? onboardingStep : null} onDismiss={dismissOnboarding} />
      <KeyboardHelpOverlay open={helpOpen && mapVisible} onClose={() => setHelpOpen(false)} />
    </main>
  );
}
