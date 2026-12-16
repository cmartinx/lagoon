'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { GlobeView } from '@/components/globe/GlobeView';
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

const TRANSITION_MS = 800;
const ONBOARDING_STORAGE_KEY = 'lagoon-onboarding';
const SHARE_RESET_MS = 3_000;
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
  const [globeSeedView, setGlobeSeedView] = useState<MapViewState | null>(null);

  const [intelData, setIntelData] = useState<IntelData | null>(null);
  const [opsTarget, setOpsTarget] = useState<{ lat: number; lng: number; radiusKm: number; label?: string } | null>(
    null,
  );

  const { activePanel, openPanel, closePanel } = usePanelManager();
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
        setGlobeSeedView(restoredMapView);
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

  const mapVisible =
    surfaceState === 'map' || surfaceState === 'transition-to-map' || surfaceState === 'transition-to-globe';
  const mapInteractive = surfaceState === 'map';
  const globeVisible =
    surfaceState === 'globe' || surfaceState === 'transition-to-map' || surfaceState === 'transition-to-globe';

  const startTransition = (next: SurfaceState) => {
    setSurfaceState(next);
    window.setTimeout(() => {
      setSurfaceState(next === 'transition-to-map' ? 'map' : 'globe');
    }, TRANSITION_MS);
  };

  const transitionToMap = (nextView: MapViewState) => {
    abortFetches(['scanners', 'aqi', 'radiation', 'power', 'camera-catalog', 'flood']);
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
    abortFetches(['scanners', 'aqi', 'radiation', 'power', 'camera-catalog', 'flood']);
    setHelpOpen(false);
    closePanel();
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, 'globe');
    } catch {
      // Ignore storage failures.
    }

    if (surfaceState === 'globe' || surfaceState === 'transition-to-globe') return;
    setGlobeSeedView(mapView);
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
    onToggleCanary: () => setCanaryExpanded((current) => !current),
    onCycleViewMode: () => setViewMode((current) => cycleViewMode(current)),
    onResetViewMode: () => setViewMode('normal'),
    onToggleGlobe: () => transitionToGlobe(),
    onScreenshot: () => {
      void handleShare();
    },
    onEscape: () => {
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

  const mapShellClass = useMemo(() => {
    if (surfaceState === 'map') return 'opacity-100 pointer-events-auto';
    if (surfaceState === 'transition-to-map') return 'opacity-100 pointer-events-none';
    return 'opacity-0 pointer-events-none';
  }, [surfaceState]);

  const globeShellClass = useMemo(() => {
    if (surfaceState === 'globe') return 'opacity-100 pointer-events-auto';
    if (surfaceState === 'transition-to-globe') return 'opacity-100 pointer-events-none';
    return 'opacity-0 pointer-events-none';
  }, [surfaceState]);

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

      <div className={`absolute inset-0 z-20 transition-opacity duration-700 ${globeShellClass}`}>
        <GlobeView
          visible={globeVisible}
          initialMapView={globeSeedView}
          onEnterDashboard={(view) => transitionToMap(view)}
          onFocusLocation={(location) => {
            setOpsTarget(location);
          }}
        />
      </div>

      <div className={`absolute inset-0 z-10 transition-opacity duration-700 ${mapShellClass}`}>
        <div className="flex h-full flex-col">
          <Header
            coords={{ lat: mapView.lat, lng: mapView.lng }}
            zoom={mapView.zoom}
            onOpenSearch={() => openPanel('search')}
            onShare={() => {
              void handleShare();
            }}
            shareState={shareState}
            viewMode={viewMode}
            onToggleGlobe={() => transitionToGlobe()}
          />

          <section className="relative min-h-0 flex-1 pt-9">
            <MapCanvas
              viewMode={viewMode}
              interactive={mapInteractive}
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
            />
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

      <TacticalOverlays viewMode={viewMode} isMapMode={mapVisible} />
      <OnboardingHints step={mapReady ? onboardingStep : null} onDismiss={dismissOnboarding} />
      <KeyboardHelpOverlay open={helpOpen && mapVisible} onClose={() => setHelpOpen(false)} />
    </main>
  );
}
