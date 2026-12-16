import type { CanarySignal } from '@/lib/canary/signals';

export type CanaryOverallStatus = 'green' | 'yellow' | 'orange' | 'red';

export interface CanaryComposite {
  score: number;
  status: CanaryOverallStatus;
  summary: string;
}

export function computeCanaryComposite(signals: CanarySignal[]): CanaryComposite {
  const score = signals.reduce((acc, signal) => acc + signal.score, 0);

  if (score >= 11) {
    return {
      score,
      status: 'red',
      summary: 'Multiple critical canary signals active. High alert posture advised.',
    };
  }

  if (score >= 7) {
    return {
      score,
      status: 'orange',
      summary: 'Significant cross-domain anomalies detected. Sustain elevated monitoring.',
    };
  }

  if (score >= 4) {
    return {
      score,
      status: 'yellow',
      summary: 'Elevated activity above baseline. Track for trend persistence.',
    };
  }

  return {
    score,
    status: 'green',
    summary: 'All quiet across canary indicators. Baseline conditions hold.',
  };
}
