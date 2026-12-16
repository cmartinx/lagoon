export type ViewMode = 'normal' | 'nvg' | 'thermal';

export function cycleViewMode(current: ViewMode): ViewMode {
  if (current === 'normal') return 'nvg';
  if (current === 'nvg') return 'thermal';
  return 'normal';
}
