'use client';

import { useEffect, useState } from 'react';

import { cameraSnapshotUrl, type BrowsableCamera } from '@/lib/cameras/browse';

interface CameraWallProps {
  cameras: BrowsableCamera[];
  title: string;
  onSelect: (camera: BrowsableCamera) => void;
  onClose: () => void;
}

const WALL_SIZE = 9;
const REFRESH_MS = 30_000;

// A grid of feeds from one area, all refreshing together.
export function CameraWall({ cameras, title, onSelect, onClose }: CameraWallProps) {
  const [tick, setTick] = useState(0);
  const tiles = cameras.slice(0, WALL_SIZE);

  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [onClose]);

  return (
    <div className="camera-wall" role="dialog" aria-modal="true" aria-label="Camera wall">
      <div className="camera-wall-header">
        <div className="feed-live-indicator">
          <span className="feed-live-dot" />
          <span>CAMERA WALL</span>
        </div>
        <div className="camera-wall-title">{title}</div>
        <div className="camera-wall-meta">
          {tiles.length} feeds · refresh {REFRESH_MS / 1000}s
          <button type="button" onClick={() => setTick((value) => value + 1)}>
            REFRESH
          </button>
          <button type="button" onClick={onClose}>
            ✕ ESC
          </button>
        </div>
      </div>

      {tiles.length === 0 ? (
        <div className="camera-browser-empty">
          <div className="camera-browser-empty-title">No cameras in this area</div>
          <p>Move the map toward a covered city, or pick a region in the camera browser.</p>
        </div>
      ) : (
        <div className={`camera-wall-grid count-${Math.min(tiles.length, WALL_SIZE)}`}>
          {tiles.map((camera) => (
            <button key={camera.id} type="button" className="camera-wall-tile" onClick={() => onSelect(camera)}>
              <img
                src={cameraSnapshotUrl(camera, tick)}
                alt={camera.title}
                onError={(event) => {
                  event.currentTarget.src = '/camera-offline.svg';
                }}
              />
              <span className="camera-wall-caption">
                <strong>{camera.title}</strong>
                <small>{[camera.route, camera.city, camera.region].filter(Boolean).join(' · ')}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
