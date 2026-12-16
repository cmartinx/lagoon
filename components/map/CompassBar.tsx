'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

interface CompassBarProps {
  bearing: number;
}

const DIRECTIONS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
const SLOT_WIDTH_PX = 90;
const CYCLES = 2;

export function CompassBar({ bearing }: CompassBarProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(360);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;

    const update = () => {
      setContainerWidth(element.getBoundingClientRect().width || 400);
    };

    update();

    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const repeatedDirections = useMemo(
    () => Array.from({ length: DIRECTIONS.length * CYCLES }, (_, index) => DIRECTIONS[index % DIRECTIONS.length]),
    [],
  );

  const activeDirection = DIRECTIONS[Math.round((((bearing % 360) + 360) % 360) / 45) % DIRECTIONS.length];
  const centerCycleStartIndex = DIRECTIONS.length;
  const baseOffset = containerWidth / 2 - (centerCycleStartIndex * SLOT_WIDTH_PX + SLOT_WIDTH_PX / 2);
  const translateX = baseOffset - bearing * (SLOT_WIDTH_PX / 45);

  return (
    <div ref={containerRef} className="compass-bar tactical-desktop-only">
      <div className="compass-strip" style={{ transform: `translateX(${translateX}px)` }}>
        {repeatedDirections.map((direction, index) => (
          <div key={`${index}-${direction}`} className="compass-slot">
            <span className={`compass-label ${direction === activeDirection ? 'active' : ''}`}>{direction}</span>
            {index < repeatedDirections.length - 1 ? <span className="compass-sep">·</span> : null}
          </div>
        ))}
      </div>
      <div className="compass-center-mark">▼</div>
    </div>
  );
}
