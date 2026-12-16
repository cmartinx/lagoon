import type { PillarIntensity } from '@/lib/data/pillar-filter';

interface LightPillarElementOptions {
  color: string;
  intensity: PillarIntensity;
  includeThreatRadius: boolean;
  includeFireParticles: boolean;
  reducedMotion: boolean;
}

function randomBetween(min: number, max: number) {
  return min + Math.random() * (max - min);
}

export function createLightPillarElement({
  color,
  intensity,
  includeThreatRadius,
  includeFireParticles,
  reducedMotion,
}: LightPillarElementOptions): HTMLDivElement {
  const root = document.createElement('div');
  root.className = `light-pillar pillar-${intensity}`;
  root.style.setProperty('--pillar-color', color);
  if (reducedMotion) {
    root.classList.add('reduced-motion');
  }

  const base = document.createElement('span');
  base.className = 'pillar-base';
  root.appendChild(base);

  if (includeThreatRadius && !reducedMotion) {
    const radiusStack = document.createElement('span');
    radiusStack.className = 'threat-radius-stack';
    for (let idx = 0; idx < 3; idx += 1) {
      const ring = document.createElement('span');
      ring.className = 'threat-radius';
      ring.style.animationDelay = `${(idx * 1.3).toFixed(1)}s`;
      ring.style.borderColor = idx === 0 ? color : `color-mix(in srgb, ${color} 45%, transparent)`;
      radiusStack.appendChild(ring);
    }
    root.appendChild(radiusStack);
  }

  if (includeFireParticles && !reducedMotion) {
    const particleContainer = document.createElement('span');
    particleContainer.className = 'fire-particle-container';
    const particleCount = Math.floor(randomBetween(3, 6));
    for (let idx = 0; idx < particleCount; idx += 1) {
      const particle = document.createElement('span');
      particle.className = 'fire-particle';
      particle.style.left = `${randomBetween(2, 18).toFixed(1)}px`;
      particle.style.animationDelay = `${randomBetween(0, 2).toFixed(2)}s`;
      particle.style.animationDuration = `${randomBetween(1.5, 2.5).toFixed(2)}s`;
      particle.style.setProperty('--drift', `${randomBetween(-8, 8).toFixed(1)}px`);
      particleContainer.appendChild(particle);
    }
    root.appendChild(particleContainer);
  }

  return root;
}
