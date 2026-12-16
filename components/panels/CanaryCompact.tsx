'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { useCanary } from '@/hooks/useCanary';
import { cn } from '@/lib/utils';

interface CanaryCompactProps {
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  onCompositeChange?: (composite: CanaryCompositeSummary) => void;
}

export interface CanaryCompositeSummary {
  score: number;
  status: 'green' | 'yellow' | 'orange' | 'red';
  summary: string;
}

const statusToClass = {
  green: 'nominal',
  yellow: 'elevated',
  orange: 'orange',
  red: 'critical',
} as const;

export function CanaryCompact({ expanded, onExpandedChange, onCompositeChange }: CanaryCompactProps) {
  const { data } = useCanary(45_000);
  const [localExpanded, setLocalExpanded] = useState(false);
  const controlled = typeof expanded === 'boolean';
  const isExpanded = controlled ? expanded : localExpanded;
  const previousStatus = useRef<string | null>(null);

  const composite = useMemo<CanaryCompositeSummary>(
    () =>
      data?.composite ?? {
        score: 0,
        status: 'green' as const,
        summary: 'All quiet across canary indicators. Baseline conditions hold.',
      },
    [data?.composite],
  );

  useEffect(() => {
    onCompositeChange?.(composite);
  }, [composite.score, composite.status, composite.summary, onCompositeChange]);

  useEffect(() => {
    if (previousStatus.current === null) {
      previousStatus.current = composite.status;
      return;
    }

    if (previousStatus.current !== composite.status && composite.status === 'red') {
      if (!controlled) setLocalExpanded(true);
      onExpandedChange?.(true);
    }

    previousStatus.current = composite.status;
  }, [composite.status, controlled, onExpandedChange]);

  const toggle = () => {
    const next = !isExpanded;
    if (!controlled) setLocalExpanded(next);
    onExpandedChange?.(next);
  };

  const signals = useMemo(() => data?.signals ?? [], [data?.signals]);

  if (!isExpanded) {
    const statusClass = statusToClass[composite.status];
    return (
      <button type="button" className="canary-compact" onClick={toggle}>
        <span className={cn('canary-dot', statusClass)} />
        <span className={cn('canary-label', statusClass)}>{composite.status.toUpperCase()}</span>
        <span className="canary-score">{composite.score}/27</span>
      </button>
    );
  }

  const statusClass = statusToClass[composite.status];
  return (
    <aside className={cn('canary-expanded', composite.status === 'red' && 'critical')}>
      <button type="button" className="canary-compact w-full justify-start rounded-b-none border-none" onClick={toggle}>
        <span className={cn('canary-dot', statusClass)} />
        <span className={cn('canary-label', statusClass)}>CANARY GRID</span>
        <span className="canary-score">{composite.status.toUpperCase()} {composite.score}/27</span>
      </button>

      <div className="border-t border-white/10 p-2">
        <div className="mb-2 text-xs text-text-secondary">{composite.summary}</div>
        <div className="space-y-1">
          {signals.map((signal) => (
            <div key={signal.id} className="flex items-center justify-between border border-white/10 bg-black/20 px-2 py-1 text-[11px]">
              <span className="data-font text-[10px] uppercase tracking-wider text-text-primary">{signal.name}</span>
              <span className="text-text-secondary">{signal.status}</span>
            </div>
          ))}
        </div>
      </div>
    </aside>
  );
}
