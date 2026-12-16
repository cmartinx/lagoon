'use client';

import { useMemo, useState } from 'react';

import { cameraSnapshotUrl, distanceKm, formatDistance, type BrowsableCamera } from '@/lib/cameras/browse';

interface CameraPanelContentProps {
  cameras: BrowsableCamera[];
  mapCenter: { lat: number; lng: number };
  activeCameraId?: string | null;
  onSelect: (camera: BrowsableCamera, list: BrowsableCamera[]) => void;
}

type SortMode = 'nearest' | 'name';

const RESULT_LIMIT = 60;
const REGION_CHIP_LIMIT = 10;

export function CameraPanelContent({ cameras, mapCenter, activeCameraId, onSelect }: CameraPanelContentProps) {
  const [query, setQuery] = useState('');
  const [region, setRegion] = useState<string | null>(null);
  const [sort, setSort] = useState<SortMode>('nearest');

  const regions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const camera of cameras) {
      const key = camera.region ?? 'Other';
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [cameras]);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();

    const matches = cameras.filter((camera) => {
      if (region && (camera.region ?? 'Other') !== region) return false;
      if (!needle) return true;
      return [camera.title, camera.city, camera.route, camera.region, camera.source]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle));
    });

    const withDistance = matches.map((camera) => ({ camera, km: distanceKm(mapCenter, camera) }));
    withDistance.sort((a, b) => (sort === 'nearest' ? a.km - b.km : a.camera.title.localeCompare(b.camera.title)));
    return withDistance;
  }, [cameras, mapCenter, query, region, sort]);

  const visible = results.slice(0, RESULT_LIMIT);
  const visibleCameras = visible.map((entry) => entry.camera);

  if (cameras.length === 0) {
    return (
      <div className="camera-browser-empty">
        <div className="camera-browser-empty-title">No cameras loaded yet</div>
        <p>
          The camera catalogue comes from public traffic-camera feeds. It can take a few seconds on first load, and
          stays empty if those feeds are unreachable from this network.
        </p>
      </div>
    );
  }

  return (
    <div className="camera-browser">
      <div className="camera-browser-controls">
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search by road, city or name"
          className="camera-browser-search"
          aria-label="Search cameras"
        />

        <div className="camera-browser-row">
          <div className="camera-browser-count">
            {results.length.toLocaleString()} of {cameras.length.toLocaleString()}
          </div>
          <div className="camera-browser-sort" role="group" aria-label="Sort cameras">
            <button type="button" className={sort === 'nearest' ? 'is-active' : ''} onClick={() => setSort('nearest')}>
              Nearest to view
            </button>
            <button type="button" className={sort === 'name' ? 'is-active' : ''} onClick={() => setSort('name')}>
              A–Z
            </button>
          </div>
        </div>

        <div className="camera-browser-chips">
          <button type="button" className={region === null ? 'is-active' : ''} onClick={() => setRegion(null)}>
            All
          </button>
          {regions.slice(0, REGION_CHIP_LIMIT).map(([name, count]) => (
            <button
              key={name}
              type="button"
              className={region === name ? 'is-active' : ''}
              onClick={() => setRegion(region === name ? null : name)}
            >
              {name} <span>{count.toLocaleString()}</span>
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="camera-browser-empty">
          <div className="camera-browser-empty-title">No matches</div>
          <p>Try a road number, a city, or clear the region filter.</p>
        </div>
      ) : (
        <ul className="camera-browser-list">
          {visible.map(({ camera, km }) => (
            <li key={camera.id}>
              <button
                type="button"
                className={camera.id === activeCameraId ? 'camera-card is-active' : 'camera-card'}
                onClick={() => onSelect(camera, visibleCameras)}
              >
                <span className="camera-card-thumb">
                  <img
                    src={cameraSnapshotUrl(camera)}
                    alt=""
                    loading="lazy"
                    onError={(event) => {
                      event.currentTarget.src = '/camera-offline.svg';
                    }}
                  />
                </span>
                <span className="camera-card-body">
                  <span className="camera-card-title">{camera.title}</span>
                  <span className="camera-card-meta">
                    {[camera.route, camera.city, camera.region].filter(Boolean).join(' · ') || camera.source}
                  </span>
                  <span className="camera-card-distance">{formatDistance(km)} from view centre</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {results.length > RESULT_LIMIT ? (
        <div className="camera-browser-more">
          Showing the first {RESULT_LIMIT}. Search or pick a region to narrow down.
        </div>
      ) : null}
    </div>
  );
}
