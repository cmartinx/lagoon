'use client';

interface FlyInHUDProps {
  visible: boolean;
  altitudeKm: number;
  lat: number;
  lng: number;
  text: string;
}

export function FlyInHUD({ visible, altitudeKm, lat, lng, text }: FlyInHUDProps) {
  if (!visible) return null;

  return (
    <div className="flyin-hud">
      <div className="hud-status">
        <span className="hud-label">{text}</span>
      </div>

      <div className="hud-altitude">
        <span className="hud-label">ALT</span>
        <span className="hud-value">{altitudeKm > 1 ? `${altitudeKm.toFixed(0)} km` : `${(altitudeKm * 1000).toFixed(0)} m`}</span>
      </div>

      <div className="hud-coords">
        <span>{Math.abs(lat).toFixed(4)}°{lat >= 0 ? 'N' : 'S'}</span>
        <span className="hud-sep">|</span>
        <span>{Math.abs(lng).toFixed(4)}°{lng >= 0 ? 'E' : 'W'}</span>
      </div>

      <div className="hud-bracket tl" />
      <div className="hud-bracket tr" />
      <div className="hud-bracket bl" />
      <div className="hud-bracket br" />
    </div>
  );
}
