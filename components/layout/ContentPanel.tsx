'use client';

import { useEffect, useState } from 'react';

import { CameraPanelContent } from '@/components/panels/CameraPanelContent';
import { ImpactPanelContent } from '@/components/panels/ImpactPanelContent';
import { IntelFileContent } from '@/components/panels/IntelFileContent';
import { NewsPanelContent } from '@/components/panels/NewsPanelContent';
import { OpsPictureContent } from '@/components/panels/OpsPictureContent';
import { TradePanelContent } from '@/components/panels/TradePanelContent';
import { SearchPanelContent } from '@/components/panels/SearchPanelContent';
import type { BrowsableCamera } from '@/lib/cameras/browse';
import type { PanelType } from '@/lib/ui/panel-manager';

interface ContentPanelProps {
  activePanel: Exclude<PanelType, null> | null;
  intelData: {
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
  } | null;
  opsTarget: { lat: number; lng: number; radiusKm: number; label?: string } | null;
  onClose: () => void;
  onFlyTo?: (view: { lat: number; lng: number; zoom: number }) => void;
  onOpenIntel: (data: {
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
  }) => void;
  onOpenOpsFromIntel: () => void;
  onPlayAudio: (audio: {
    feedName: string;
    location: string;
    listeners?: number;
    streamUrl: string;
    type: 'scanner' | 'atc';
  }) => void;
  cameras?: BrowsableCamera[];
  mapCenter?: { lat: number; lng: number };
  activeCameraId?: string | null;
  onSelectCamera?: (camera: BrowsableCamera, list: BrowsableCamera[]) => void;
  onOpenCameraWall?: () => void;
  selectedChokepointId?: string | null;
  onSelectChokepoint?: (id: string | null) => void;
  onOpenOpsAt?: (target: { lat: number; lng: number; radiusKm: number; label: string }) => void;
  onLocate?: (view: { lat: number; lng: number; zoom: number }) => void;
}

const PANEL_TITLES: Partial<Record<Exclude<PanelType, null>, string>> = {
  'intel-file': 'DETAIL',
  trade: 'TRADE LANES',
  impact: 'IMPACT',
  cameras: 'CAMERAS',
};

export function ContentPanel({
  activePanel,
  intelData,
  opsTarget,
  onClose,
  onFlyTo,
  onOpenIntel,
  onOpenOpsFromIntel,
  onPlayAudio,
  cameras = [],
  mapCenter = { lat: 0, lng: 0 },
  activeCameraId,
  onSelectCamera,
  onOpenCameraWall,
  selectedChokepointId = null,
  onSelectChokepoint,
  onOpenOpsAt,
  onLocate,
}: ContentPanelProps) {
  const [animatingOut, setAnimatingOut] = useState(false);

  useEffect(() => {
    setAnimatingOut(false);
  }, [activePanel]);

  if (!activePanel) return null;

  return (
    <aside className={`content-panel tactical-frame ${animatingOut ? 'content-panel-exit' : 'content-panel-enter'}`}>
      <div className="panel-header">
        <span className="panel-title">{PANEL_TITLES[activePanel] ?? activePanel.toUpperCase().replace('-', ' ')}</span>
        {activePanel === 'cameras' && onOpenCameraWall ? (
          <button type="button" className="panel-close panel-action" onClick={onOpenCameraWall}>
            WALL ⇧K
          </button>
        ) : null}
        <button
          type="button"
          className="panel-close"
          onClick={() => {
            setAnimatingOut(true);
            window.setTimeout(() => onClose(), 180);
          }}
        >
          CLOSE
        </button>
      </div>

      {activePanel === 'news' ? <NewsPanelContent onOpenIntel={onOpenIntel} /> : null}
      {activePanel === 'intel-file' ? (
        <IntelFileContent
          data={intelData}
          onOpenOps={onOpenOpsFromIntel}
          onLocate={onLocate}
          onOpenCamera={(camera, list) => onSelectCamera?.(camera, list)}
        />
      ) : null}
      {activePanel === 'impact' ? <ImpactPanelContent onFlyTo={(view) => onLocate?.(view)} /> : null}
      {activePanel === 'trade' ? (
        <TradePanelContent
          selectedChokepointId={selectedChokepointId}
          onSelectChokepoint={(id) => onSelectChokepoint?.(id)}
          onFlyTo={(view) => onLocate?.(view)}
          onOpenOps={(target) => onOpenOpsAt?.(target)}
        />
      ) : null}
      {activePanel === 'ops-picture' ? <OpsPictureContent target={opsTarget} onPlayAudio={onPlayAudio} /> : null}
      {activePanel === 'cameras' ? (
        <CameraPanelContent
          cameras={cameras}
          mapCenter={mapCenter}
          activeCameraId={activeCameraId}
          onSelect={(camera, list) => onSelectCamera?.(camera, list)}
        />
      ) : null}
      {activePanel === 'search' ? <SearchPanelContent onFlyTo={onFlyTo} onClose={onClose} /> : null}
    </aside>
  );
}
