// Display names for recorded event types, shared by the research tabs.
export const LAYER_LABELS: Record<string, string> = {
  earthquakes: 'Earthquakes',
  conflicts: 'Conflict events',
  'gdelt-conflict': 'Conflict reports (news)',
  'gdelt-unrest': 'Unrest reports (news)',
  'gdelt-disaster': 'Disaster reports (news)',
  'gdelt-breaking': 'Breaking reports (news)',
  volcanoes: 'Volcano alerts',
  'volcano-catalogue': 'Volcano catalogue (not events)',
  'gdacs-disasters': 'Disaster alerts',
  outbreaks: 'Disease outbreaks',
  'internet-outages': 'Internet outages',
  'chokepoint-watch': 'Chokepoint moved to watch',
  'chokepoint-disrupted': 'Chokepoint moved to disrupted',
  'chokepoint-calm': 'Chokepoint returned to calm',
};

// Findings promoted from discovery get an event type of their own, named by a hash.
export function layerLabel(layer: string): string {
  return LAYER_LABELS[layer] ?? (layer.startsWith('pattern-') ? `Discovered pattern ${layer.slice(8, 14)}` : layer);
}
