export type PillarIntensity = 'critical' | 'high' | 'medium';

export interface PillarConfig {
  intensity: PillarIntensity;
  color: string;
  type: string;
  score: number;
}

function toNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

export function shouldShowPillar(event: Record<string, unknown>, type: string): PillarConfig | null {
  switch (type) {
    case 'earthquake': {
      const magnitude = toNumber(event.magnitude ?? event.mag, 0);
      if (magnitude >= 6) {
        return { intensity: 'critical', color: '#f59e0b', type, score: 300 + magnitude * 10 };
      }
      if (magnitude >= 5) {
        return { intensity: 'high', color: '#f59e0b', type, score: 200 + magnitude * 10 };
      }
      return null;
    }
    case 'conflict': {
      const fatalities = toNumber(event.fatalities, 0);
      if (fatalities >= 10) {
        return { intensity: 'critical', color: '#ef4444', type, score: 320 + fatalities };
      }
      if (fatalities >= 3) {
        return { intensity: 'high', color: '#ef4444', type, score: 220 + fatalities };
      }
      return null;
    }
    case 'fire': {
      const frp = toNumber(event.frp, 0);
      if (frp >= 100) {
        return { intensity: 'critical', color: '#f97316', type, score: 310 + frp / 2 };
      }
      if (frp >= 50) {
        return { intensity: 'high', color: '#f97316', type, score: 210 + frp / 2 };
      }
      return null;
    }
    case 'volcano': {
      const levelRaw = String(event.alertLevel ?? event.status ?? '').toUpperCase();
      if (levelRaw === 'RED' || levelRaw === 'WARNING') {
        return { intensity: 'critical', color: '#ef4444', type, score: 305 };
      }
      if (levelRaw === 'ORANGE' || levelRaw === 'WATCH') {
        return { intensity: 'high', color: '#f59e0b', type, score: 205 };
      }
      return null;
    }
    case 'outbreak':
      return { intensity: 'high', color: '#a855f7', type, score: 215 };
    case 'internet-outage': {
      const drop = toNumber(event.dropPercent, 0);
      return { intensity: 'medium', color: '#ef4444', type, score: 120 + drop };
    }
    case 'nuclear':
      return { intensity: 'medium', color: '#6ee7b7', type, score: 125 };
    default:
      return null;
  }
}
