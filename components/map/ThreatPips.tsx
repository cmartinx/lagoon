'use client';

import { useEffect, useState } from 'react';

import type { Map as MapBoxMap } from 'mapbox-gl';

interface CriticalEvent {
  id: string;
  lat: number;
  lng: number;
  alertLevel: 'critical' | 'warning';
  shortLabel: string;
}

interface Pip {
  id: string;
  x: number;
  y: number;
  rotation: number;
  level: 'critical' | 'warning';
  label: string;
}

interface ThreatPipsProps {
  map: MapBoxMap | null;
  criticalEvents: CriticalEvent[];
}

export function ThreatPips({ map, criticalEvents }: ThreatPipsProps) {
  const [pips, setPips] = useState<Pip[]>([]);

  useEffect(() => {
    if (!map) return;

    const updatePips = () => {
      const bounds = map.getBounds();
      if (!bounds) {
        setPips([]);
        return;
      }
      const center = map.getCenter();
      const { width, height } = map.getContainer().getBoundingClientRect();

      const offscreen = criticalEvents.filter((event) => !bounds.contains([event.lng, event.lat]));

      const calculated = offscreen.map((event) => {
        const angle = Math.atan2(event.lat - center.lat, event.lng - center.lng);

        const margin = 20;
        const cx = width / 2;
        const cy = height / 2;
        const x = Math.cos(angle);
        const y = -Math.sin(angle);

        const scaleX = x !== 0 ? (cx - margin) / Math.abs(x) : Number.POSITIVE_INFINITY;
        const scaleY = y !== 0 ? (cy - margin) / Math.abs(y) : Number.POSITIVE_INFINITY;
        const scale = Math.min(scaleX, scaleY);

        return {
          id: event.id,
          x: cx + x * scale,
          y: cy + y * scale,
          rotation: (-angle * 180) / Math.PI + 90,
          level: event.alertLevel,
          label: event.shortLabel,
        } satisfies Pip;
      });

      setPips(calculated.slice(0, 12));
    };

    map.on('move', updatePips);
    map.on('resize', updatePips);
    updatePips();

    return () => {
      map.off('move', updatePips);
      map.off('resize', updatePips);
    };
  }, [map, criticalEvents]);

  return (
    <div className="threat-pips-container tactical-desktop-only">
      {pips.map((pip) => (
        <div
          key={pip.id}
          className={`threat-pip ${pip.level}`}
          style={{
            left: pip.x,
            top: pip.y,
            transform: `translate(-50%, -50%) rotate(${pip.rotation}deg)`,
          }}
        >
          <div className="pip-arrow">▲</div>
          <div className="pip-label" style={{ transform: `rotate(${-pip.rotation}deg)` }}>
            {pip.label}
          </div>
        </div>
      ))}
    </div>
  );
}
