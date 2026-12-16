'use client';

interface GlobeTooltipData {
  source: string;
  primary: string;
  secondary?: string;
  meta?: string;
}

interface GlobeTooltipProps {
  x: number;
  y: number;
  visible: boolean;
  data: GlobeTooltipData;
}

export function GlobeTooltip({ x, y, visible, data }: GlobeTooltipProps) {
  return (
    <div
      className="globe-tooltip"
      style={{
        position: 'fixed',
        left: `${x + 16}px`,
        top: `${y - 12}px`,
        opacity: visible ? 1 : 0,
        transform: visible ? 'translateY(0)' : 'translateY(4px)',
        transition: 'opacity 150ms ease, transform 150ms ease',
        pointerEvents: 'none',
        zIndex: 9000,
      }}
    >
      <div className="tooltip-source">{data.source}</div>
      <div className="tooltip-primary">{data.primary}</div>
      {data.secondary ? <div className="tooltip-secondary">{data.secondary}</div> : null}
      {data.meta ? <div className="tooltip-meta">{data.meta}</div> : null}
    </div>
  );
}
