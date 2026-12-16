export interface FlyToTarget {
  id: string;
  cameraId?: string;
  lat: number;
  lng: number;
  label?: string;
  feedUrl?: string;
  feedType?: 'image' | 'stream' | 'iframe';
  source?: string;
}

export interface FlyToFrame {
  phi: number;
  theta: number;
  radius: number;
  dotOpacity: number;
  hudAltitude: number;
  hudText: string;
  showFeed: boolean;
  feedOpacity: number;
  globeOpacity: number;
  shakeOffset: { x: number; y: number };
  phase: FlyPhase;
  target: FlyToTarget;
}

export type FlyPhase = 'idle' | 'descending' | 'transition' | 'viewing' | 'ascending';

interface FlyStartState {
  phi: number;
  theta: number;
  radius: number;
}

interface FlyState {
  active: boolean;
  phase: FlyPhase;
  progress: number;
  target: FlyToTarget | null;
  start: FlyStartState | null;
}

const DESCEND_RATE = 0.42;
const TRANSITION_RATE = 1.1;
const ASCEND_RATE = 0.62;

function normalizeAngle(target: number, current: number): number {
  const twoPi = Math.PI * 2;
  let delta = (target - current) % twoPi;
  if (delta > Math.PI) delta -= twoPi;
  if (delta < -Math.PI) delta += twoPi;
  return current + delta;
}

export class FlyToController {
  private state: FlyState = {
    active: false,
    phase: 'idle',
    progress: 0,
    target: null,
    start: null,
  };

  private easeInOutCubic(t: number): number {
    return t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2;
  }

  private easeOutExpo(t: number): number {
    return t === 1 ? 1 : 1 - 2 ** (-10 * t);
  }

  getState() {
    return this.state;
  }

  flyTo(target: FlyToTarget, start: FlyStartState, targetAngles: { phi: number; theta: number }) {
    this.state = {
      active: true,
      phase: 'descending',
      progress: 0,
      target,
      start: {
        phi: start.phi,
        // Keep start angle as-is. Target angle is normalized relative to start during update.
        theta: start.theta,
        radius: start.radius,
      },
    };
  }

  flyOut() {
    if (!this.state.active || this.state.phase !== 'viewing') return;
    this.state.phase = 'ascending';
    this.state.progress = 0;
  }

  cancel() {
    this.state = {
      active: false,
      phase: 'idle',
      progress: 0,
      target: null,
      start: null,
    };
  }

  update(deltaTime: number, targetAngles: { phi: number; theta: number }): FlyToFrame | null {
    if (!this.state.active || !this.state.target || !this.state.start) {
      return null;
    }

    const start = this.state.start;
    const target = this.state.target;
    const targetPhi = targetAngles.phi;
    const targetTheta = normalizeAngle(targetAngles.theta, start.theta);

    if (this.state.phase === 'descending') {
      this.state.progress = Math.min(1, this.state.progress + deltaTime * DESCEND_RATE);
      const p = this.state.progress;
      const eased = this.easeInOutCubic(p);

      const phi = start.phi + (targetPhi - start.phi) * eased;
      const theta = start.theta + (targetTheta - start.theta) * eased;
      const minFlyRadius = 1.14;
      const radius = start.radius + (minFlyRadius - start.radius) * this.easeOutExpo(p);
      const altitude = 400 * (1 - this.easeOutExpo(p)) + 5;

      if (p >= 1) {
        this.state.phase = 'transition';
        this.state.progress = 0;
      }

      return {
        phase: 'descending',
        phi,
        theta,
        radius,
        dotOpacity: 1 - eased * 0.8,
        hudAltitude: altitude,
        hudText: altitude > 100 ? 'ACQUIRING TARGET...' : 'TARGET LOCKED',
        showFeed: false,
        feedOpacity: 0,
        globeOpacity: 1,
        shakeOffset:
          p > 0.85
            ? {
                x: (Math.random() - 0.5) * 2,
                y: (Math.random() - 0.5) * 2,
              }
            : { x: 0, y: 0 },
        target,
      };
    }

    if (this.state.phase === 'transition') {
      this.state.progress = Math.min(1, this.state.progress + deltaTime * TRANSITION_RATE);
      const p = this.state.progress;
      const eased = this.easeInOutCubic(p);

      if (p >= 1) {
        this.state.phase = 'viewing';
        this.state.progress = 0;
      }

      return {
        phase: 'transition',
        phi: targetPhi,
        theta: targetTheta,
        radius: 1.14,
        dotOpacity: 0.2,
        hudAltitude: 5,
        hudText: 'SIGNAL ACQUIRED',
        showFeed: true,
        feedOpacity: eased,
        globeOpacity: 1 - eased,
        shakeOffset: { x: 0, y: 0 },
        target,
      };
    }

    if (this.state.phase === 'viewing') {
      return {
        phase: 'viewing',
        phi: targetPhi,
        theta: targetTheta,
        radius: 1.14,
        dotOpacity: 0.2,
        hudAltitude: 0,
        hudText: '',
        showFeed: true,
        feedOpacity: 1,
        globeOpacity: 0,
        shakeOffset: { x: 0, y: 0 },
        target,
      };
    }

    this.state.progress = Math.min(1, this.state.progress + deltaTime * ASCEND_RATE);
    const p = this.state.progress;
    const eased = this.easeInOutCubic(p);

    const phi = targetPhi + (start.phi - targetPhi) * eased;
    const theta = targetTheta + (start.theta - targetTheta) * eased;
    const radius = 1.14 + (start.radius - 1.14) * eased;

    if (p >= 1) {
      this.cancel();
      return null;
    }

    return {
      phase: 'ascending',
      phi,
      theta,
      radius,
      dotOpacity: 0.2 + eased * 0.8,
      hudAltitude: 5 + 395 * eased,
      hudText: 'DISCONNECTING...',
      showFeed: p < 0.3,
      feedOpacity: Math.max(0, 1 - eased * 3),
      globeOpacity: Math.min(1, eased * 2),
      shakeOffset: { x: 0, y: 0 },
      target,
    };
  }
}
