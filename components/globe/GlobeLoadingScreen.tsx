'use client';

import { cn } from '@/lib/utils';

interface GlobeLoadingScreenProps {
  progress: number;
  loaded: boolean;
  visible: boolean;
}

export function GlobeLoadingScreen({ progress, loaded, visible }: GlobeLoadingScreenProps) {
  if (!visible) return null;

  return (
    <div className={cn('globe-loader', loaded && 'loaded')}>
      <div className="loader-title">LAGOON</div>
      <div className="loader-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
        <div className="loader-bar-fill" style={{ width: `${Math.max(4, progress * 100)}%` }} />
      </div>
    </div>
  );
}
