'use client';

import type { ViewMode } from '@/lib/view-mode';

interface TacticalOverlaysProps {
  viewMode: ViewMode;
  isMapMode: boolean;
}

export function TacticalOverlays({ viewMode, isMapMode }: TacticalOverlaysProps) {
  const showAnimatedHud = isMapMode && viewMode !== 'normal';

  return (
    <>
      {isMapMode ? (
        <>
          <div className="viewport-frame" />
          <div className="viewport-frame-bottom" />
        </>
      ) : null}

      {showAnimatedHud ? (
        <>
          <div className="scan-line" />
          <div className="crt-vignette" />
          <div className="crt-lines" />
          <div className="nvg-grain" />
        </>
      ) : null}

      {isMapMode ? (
        <div className="map-crosshair">
          <span className="ch-bottom" />
          <span className="ch-right" />
        </div>
      ) : null}

      {viewMode === 'thermal' ? (
        <>
          <div className="thermal-vignette" />
          <div className="thermal-crosshair">
            <svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
              <circle cx="50" cy="50" r="40" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="0.5" />
              <circle cx="50" cy="50" r="15" fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth="0.5" />
              <line x1="50" y1="5" x2="50" y2="35" stroke="rgba(255,255,255,0.3)" strokeWidth="0.5" />
              <line x1="50" y1="65" x2="50" y2="95" stroke="rgba(255,255,255,0.3)" strokeWidth="0.5" />
              <line x1="5" y1="50" x2="35" y2="50" stroke="rgba(255,255,255,0.3)" strokeWidth="0.5" />
              <line x1="65" y1="50" x2="95" y2="50" stroke="rgba(255,255,255,0.3)" strokeWidth="0.5" />
              <circle cx="50" cy="50" r="1.5" fill="rgba(255,255,255,0.5)" />
            </svg>
          </div>
        </>
      ) : null}
    </>
  );
}
