'use client';

interface CoordinateDisplayProps {
  lat: number;
  lng: number;
  zoom: number;
}

export function CoordinateDisplay({ lat, lng, zoom }: CoordinateDisplayProps) {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lngDir = lng >= 0 ? 'E' : 'W';

  return (
    <div className="coord-display">
      <span>{Math.abs(lat).toFixed(4)}°{latDir}</span>
      <span className="coord-sep">|</span>
      <span>{Math.abs(lng).toFixed(4)}°{lngDir}</span>
      <span className="coord-sep">|</span>
      <span>Z{zoom.toFixed(1)}</span>
    </div>
  );
}
