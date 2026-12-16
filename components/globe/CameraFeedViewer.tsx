'use client';

import { useEffect, useMemo, useState } from 'react';

interface CameraFeedViewerProps {
  open: boolean;
  opacity?: number;
  cameraId: string;
  title: string;
  lat: number;
  lng: number;
  source: string;
  feedUrl?: string;
  feedType?: 'image' | 'stream' | 'iframe';
  onClose: () => void;
  onOpenInMap?: () => void;
  // Optional browsing context: where this camera sits in a list, and how to step through it.
  subtitle?: string;
  position?: { index: number; total: number };
  onPrev?: () => void;
  onNext?: () => void;
  openInMapLabel?: string;
}

export function CameraFeedViewer({
  open,
  opacity = 1,
  cameraId,
  title,
  lat,
  lng,
  source,
  feedUrl,
  feedType = 'image',
  onClose,
  onOpenInMap,
  subtitle,
  position,
  onPrev,
  onNext,
  openInMapLabel = 'OPEN IN MAP',
}: CameraFeedViewerProps) {
  const [tick, setTick] = useState(0);
  const [paused, setPaused] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    if (!open) return;

    const run = () => {
      setTick((value) => value + 1);
      setLastUpdated(new Date());
    };

    run();

    if (feedType === 'iframe' || paused) return;
    let timer: number | null = null;
    let cancelled = false;

    const loop = () => {
      if (cancelled) return;
      run();
      timer = window.setTimeout(loop, 30000);
    };

    timer = window.setTimeout(loop, 30000);

    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [open, feedType, cameraId, paused]);

  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      } else if (event.key === 'ArrowLeft' && onPrev) {
        event.preventDefault();
        onPrev();
      } else if (event.key === 'ArrowRight' && onNext) {
        event.preventDefault();
        onNext();
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose, onPrev, onNext]);

  const effectiveImage = useMemo(() => {
    if (feedUrl && feedType !== 'image') {
      return `${feedUrl}${feedUrl.includes('?') ? '&' : '?'}t=${Date.now()}-${tick}`;
    }

    if (feedUrl) {
      const freshUrl = `${feedUrl}${feedUrl.includes('?') ? '&' : '?'}t=${Date.now()}-${tick}`;
      if (freshUrl.startsWith('/')) {
        return freshUrl;
      }
      return `/api/cameras/image?url=${encodeURIComponent(freshUrl)}`;
    }

    return `/api/cameras/frame?id=${encodeURIComponent(cameraId)}&t=${Date.now()}-${tick}`;
  }, [cameraId, feedType, feedUrl, tick]);

  useEffect(() => {
    setImageFailed(false);
  }, [effectiveImage]);

  if (!open) return null;

  return (
    <div className="camera-feed-viewer" role="dialog" aria-modal="true" style={{ opacity }}>
      <div className="feed-header">
        <div className="feed-live-indicator">
          <span className="feed-live-dot" />
          <span>LIVE</span>
          <span className="opacity-70">{cameraId}</span>
        </div>
        <div className="feed-title">
          <div className="feed-title-main">{title}</div>
          {subtitle ? <div className="feed-title-sub">{subtitle}</div> : null}
        </div>
        <div className="flex items-center gap-2">
          {onOpenInMap ? (
            <button
              type="button"
              className="border border-emerald-500/25 px-2 py-1 text-[10px] uppercase tracking-wide text-emerald-300/80 hover:border-emerald-400/40 hover:text-emerald-200"
              onClick={onOpenInMap}
            >
              {openInMapLabel}
            </button>
          ) : null}
          <button
            type="button"
            className="border border-white/15 px-2 py-1 text-[10px] uppercase tracking-wide text-white/70"
            onClick={onClose}
          >
            ✕ ESC
          </button>
        </div>
      </div>

      <div className="feed-image-container">
        {feedType === 'iframe' && feedUrl ? (
          <iframe
            title={title}
            src={feedUrl}
            className="h-full w-full border-0"
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            referrerPolicy="strict-origin-when-cross-origin"
          />
        ) : (
          <img
            src={imageFailed ? '/camera-offline.svg' : effectiveImage}
            alt={title}
            className="feed-image"
            onError={() => setImageFailed(true)}
          />
        )}
        <div className="feed-static-overlay" />
        {onPrev ? (
          <button type="button" className="feed-nav feed-nav-prev" onClick={onPrev} aria-label="Previous camera">
            ‹
          </button>
        ) : null}
        {onNext ? (
          <button type="button" className="feed-nav feed-nav-next" onClick={onNext} aria-label="Next camera">
            ›
          </button>
        ) : null}
      </div>

      <div className="feed-footer">
        {feedType !== 'iframe' ? (
          <span>
          LAT {lat.toFixed(4)} LNG {lng.toFixed(4)}
        </span>
        ) : null}
        <span>SOURCE: {source}</span>
        {position ? (
          <span>
            {position.index + 1} / {position.total} · ← → to step
          </span>
        ) : null}
        {feedType !== 'iframe' ? (
          <button type="button" className="feed-pause" onClick={() => setPaused((current) => !current)}>
            {paused ? '▶ RESUME' : '❚❚ PAUSE'}
          </button>
        ) : null}
        {feedType !== 'iframe' ? <span>UPDATED: {lastUpdated ? `${Math.floor((Date.now() - lastUpdated.getTime()) / 1000)}s ago` : '...'} </span> : null}
      </div>
    </div>
  );
}
