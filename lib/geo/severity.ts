// One severity scale for every surface (globe columns, map columns, rings), kept apart from the interface green.

export const SEVERITY_STOPS: Array<[number, string]> = [
  [0, '#d8c27a'],
  [0.35, '#f2a93b'],
  [0.65, '#f06a2f'],
  [1, '#f0384a'],
];

export const SEVERITY_RAMP_CSS = SEVERITY_STOPS.map(([stop, color]) => `${color} ${Math.round(stop * 100)}%`).join(', ');

// Built-in fallback data must never pass for live events.
export const SAMPLE_COLOR = '#6b7378';

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function num(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function severityHex(severity: number): string {
  const s = clamp(severity, 0, 1);
  for (let i = 1; i < SEVERITY_STOPS.length; i += 1) {
    const [stop, color] = SEVERITY_STOPS[i]!;
    if (s <= stop) {
      const [prevStop, prevColor] = SEVERITY_STOPS[i - 1]!;
      const t = (s - prevStop) / (stop - prevStop);
      const a = hexToRgb(prevColor);
      const b = hexToRgb(color);
      const mixed = a.map((channel, index) => Math.round(channel + (b[index]! - channel) * t));
      return `#${mixed.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
    }
  }
  return SEVERITY_STOPS[SEVERITY_STOPS.length - 1]![1];
}

export function isSampleFeature(props: Record<string, unknown>): boolean {
  return props.sourceId === 'conflicts-static' || Boolean(props.sample);
}

// Layers that are discrete events and so rise as columns. Dense layers (cameras, fires, news) stay flat.
export const COLUMN_LAYERS = new Set([
  'earthquakes',
  'conflicts',
  'gdelt-conflict',
  'weather-alerts',
  'volcanoes',
  'outbreaks',
  'gdacs-disasters',
]);

// 0..1 from whatever each feed reports; null means "not an event worth a column".
export function featureSeverity(layerId: string, props: Record<string, unknown>): number | null {
  switch (layerId) {
    case 'earthquakes':
      return clamp((num(props.magnitude ?? props.mag) - 2.5) / 4.5, 0.05, 1);
    case 'conflicts':
    case 'gdelt-conflict':
      return clamp(0.3 + 0.7 * (Math.log10(1 + num(props.fatalities)) / 2), 0.3, 1);
    case 'weather-alerts': {
      const severity = String(props.severity ?? '').toLowerCase();
      return severity === 'extreme' ? 0.85 : severity === 'severe' ? 0.6 : 0.4;
    }
    case 'volcanoes': {
      // The feed carries the whole Smithsonian catalogue; only raised alert levels are events.
      const level = String(props.alertLevel ?? '').toUpperCase();
      return level === 'WARNING' ? 0.9 : level === 'WATCH' ? 0.65 : level === 'ADVISORY' ? 0.4 : null;
    }
    case 'outbreaks':
      return 0.5;
    case 'gdacs-disasters': {
      const level = String(props.alertLevel ?? props.alertlevel ?? '').toLowerCase();
      return level === 'red' ? 0.9 : level === 'orange' ? 0.65 : 0.4;
    }
    default:
      return null;
  }
}
