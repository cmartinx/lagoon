'use client';

type OnboardingStep = 'layers' | 'canary' | 'intel' | null;

interface OnboardingHintsProps {
  step: OnboardingStep;
  onDismiss: (step: Exclude<OnboardingStep, null>) => void;
}

const STEP_COPY: Record<Exclude<OnboardingStep, null>, string> = {
  layers: 'Toggle data layers here. Start with THREATS.',
  canary: 'Real-time threat composite. Click to expand.',
  intel: 'Click any event for details. Right-click for full operational picture.',
};

const STEP_POSITION: Record<Exclude<OnboardingStep, null>, string> = {
  layers: 'onboarding-tooltip-layers',
  canary: 'onboarding-tooltip-canary',
  intel: 'onboarding-tooltip-intel',
};

export function OnboardingHints({ step, onDismiss }: OnboardingHintsProps) {
  if (!step) return null;

  return (
    <div className={`onboarding-tooltip ${STEP_POSITION[step]}`}>
      <div>{STEP_COPY[step]}</div>
      <button type="button" className="onboarding-tooltip-dismiss" onClick={() => onDismiss(step)}>
        Got it
      </button>
    </div>
  );
}
