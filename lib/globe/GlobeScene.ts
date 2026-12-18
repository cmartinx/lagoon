import * as THREE from 'three';

import {
  createSurfaceRing,
  type GlobeDotHit,
  type GlobeDot,
  GlobeDotSystem,
  type SurfaceRingInstance,
} from '@/lib/globe/GlobeDots';
import type { FlyToFrame, FlyToTarget } from '@/lib/globe/GlobeFlyTo';
import { FlyToController } from '@/lib/globe/GlobeFlyTo';
import { createAtmosphere } from '@/lib/globe/GlobeAtmosphere';
import { createGlobeEarth } from '@/lib/globe/GlobeEarth';
import { createGlobeGrid } from '@/lib/globe/GlobeGrid';
import { createStarfield } from '@/lib/globe/GlobeStarfield';
import { GlobeTradeRoutes } from '@/lib/globe/GlobeTradeRoutes';
import { latLngToSpherical, sphericalToLatLng, type SphericalView } from '@/lib/globe/GlobeTransition';
import { clamp, latLngToVector3 } from '@/lib/globe/utils';
import { subsolarPoint } from '@/lib/geo/sun';

interface GlobeSceneOptions {
  mobile: boolean;
  reducedMotion: boolean;
  onLoadProgress?: (progress: number) => void;
  onLoaded?: () => void;
  onDotClick?: (dot: GlobeDot) => void;
  onDotHover?: (payload: { dot: GlobeDot; x: number; y: number } | null) => void;
  onFlyFrame?: (frame: FlyToFrame | null) => void;
}

interface RingAnimation {
  ring: SurfaceRingInstance;
  startedAt: number;
  durationMs: number;
}

const DEFAULT_SPHERICAL: SphericalView = {
  phi: Math.PI / 2 - 0.22,
  theta: 0,
  radius: 3.5,
};

export class GlobeScene {
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;

  private canvas: HTMLCanvasElement;
  private options: GlobeSceneOptions;
  private clock = new THREE.Clock();
  private animationId: number | null = null;

  private earth: THREE.Mesh | null = null;
  private atmosphere: THREE.Mesh | null = null;
  private starfield: THREE.Points;
  private grid = createGlobeGrid();
  private tradeRoutes = new GlobeTradeRoutes();
  private dots: GlobeDotSystem;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private flyTo = new FlyToController();

  private rings = new Set<RingAnimation>();

  private isDragging = false;
  private dragged = false;
  private lastPointer = { x: 0, y: 0 };
  private resumeRotateTimer: number | null = null;
  private hoveredHit: GlobeDotHit | null = null;
  private hoverRaf: number | null = null;
  private pendingHoverClient: { x: number; y: number } | null = null;
  private diveAnimationId: number | null = null;

  private spherical = {
    phi: DEFAULT_SPHERICAL.phi,
    theta: DEFAULT_SPHERICAL.theta,
    radius: DEFAULT_SPHERICAL.radius,
    targetRadius: DEFAULT_SPHERICAL.radius,
  };

  private autoRotate = true;
  private autoRotateSpeed = 0.0003;
  private homeRadius = DEFAULT_SPHERICAL.radius;
  private sun: THREE.DirectionalLight | null = null;
  private lastSunUpdate = 0;
  private disposed = false;
  private paused = false;
  private started = false;

  constructor(canvas: HTMLCanvasElement, options: GlobeSceneOptions) {
    this.canvas = canvas;
    this.options = options;
    this.dots = new GlobeDotSystem({ reducedMotion: options.reducedMotion });

    this.scene.background = new THREE.Color(0x050505);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 1000);
    this.camera.position.set(0, 0, this.spherical.radius);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, options.mobile ? 1.5 : 2));
    const rect = canvas.getBoundingClientRect();
    this.setSize(rect.width || window.innerWidth, rect.height || window.innerHeight);

    this.setupLighting();
    this.starfield = createStarfield(options.mobile);
    this.scene.add(this.starfield);
    this.scene.add(this.grid);
    this.scene.add(this.tradeRoutes.group);
    this.scene.add(this.dots.getGroup());

    this.setupInteraction();
    void this.loadTexturesAndStart();
  }

  private setupLighting() {
    const ambient = new THREE.AmbientLight(0x5c6862, 1.05);
    this.scene.add(ambient);

    // The sun must stay the first directional light: the Earth shader reads it for the day/night line.
    const sun = new THREE.DirectionalLight(0xffffff, 1.2);
    this.scene.add(sun);
    this.sun = sun;
    this.updateSun();

    const fill = new THREE.DirectionalLight(0x2a3a34, 0.15);
    fill.position.set(-2, -3, -1);
    this.scene.add(fill);
  }

  // Put the light where the sun really is, so daylight and city lights match the actual time.
  private updateSun() {
    if (!this.sun) return;
    const { lat, lng } = subsolarPoint();
    this.sun.position.copy(latLngToVector3(lat, lng, 0).multiplyScalar(10));
    this.lastSunUpdate = performance.now();
  }

  private configureTexture(texture: THREE.Texture, options?: { isColor?: boolean; highRes?: boolean }) {
    const anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const isColor = options?.isColor ?? false;
    const highRes = options?.highRes ?? false;

    texture.anisotropy = anisotropy;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = highRes ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    texture.generateMipmaps = highRes;
    if (isColor) {
      texture.encoding = THREE.sRGBEncoding;
    }
    texture.needsUpdate = true;
  }

  private loadTextureWithFallback(loader: THREE.TextureLoader, urls: string[]): Promise<THREE.Texture> {
    const attempt = (index: number): Promise<THREE.Texture> =>
      new Promise<THREE.Texture>((resolve, reject) => {
        if (index >= urls.length) {
          reject(new Error('No texture candidates resolved'));
          return;
        }

        loader.load(
          urls[index]!,
          (texture) => resolve(texture),
          undefined,
          () => {
            void attempt(index + 1).then(resolve).catch(reject);
          },
        );
      });

    return attempt(0);
  }

  private async applyHighResEarthTextures(loader: THREE.TextureLoader) {
    if (!this.earth) return;
    const material = this.earth.material;
    if (!(material instanceof THREE.MeshStandardMaterial)) return;

    // Only the 4k set ships in /public/textures; the 8k files never existed and each load 404'd three times.
    const dayCandidates = ['/textures/earth-day-4k.jpg'];
    const nightCandidates = ['/textures/earth-night-4k.jpg'];
    const bumpCandidates = ['/textures/earth-bump-4k.jpg'];

    const [dayResult, nightResult, bumpResult] = await Promise.allSettled([
      this.loadTextureWithFallback(loader, dayCandidates),
      this.loadTextureWithFallback(loader, nightCandidates),
      this.loadTextureWithFallback(loader, bumpCandidates),
    ]);

    if (this.disposed) {
      for (const result of [dayResult, nightResult, bumpResult]) {
        if (result.status === 'fulfilled') result.value.dispose();
      }
      return;
    }

    let changed = false;

    if (dayResult.status === 'fulfilled') {
      this.configureTexture(dayResult.value, { isColor: true, highRes: true });
      material.map?.dispose();
      material.map = dayResult.value;
      changed = true;
    }
    if (nightResult.status === 'fulfilled') {
      this.configureTexture(nightResult.value, { isColor: true, highRes: true });
      material.emissiveMap?.dispose();
      material.emissiveMap = nightResult.value;
      changed = true;
    }
    if (bumpResult.status === 'fulfilled') {
      this.configureTexture(bumpResult.value, { highRes: true });
      material.bumpMap?.dispose();
      material.bumpMap = bumpResult.value;
      changed = true;
    }

    if (changed) {
      material.needsUpdate = true;
      this.renderer.render(this.scene, this.camera);
    } else {
      console.warn('[LAGOON] globe: high-res textures not found; using 2k fallback textures');
    }
  }

  private async loadTexturesAndStart() {
    const manager = new THREE.LoadingManager();
    const loader = new THREE.TextureLoader(manager);

    manager.onProgress = (_url, loaded, total) => {
      this.options.onLoadProgress?.(total === 0 ? 0 : loaded / total);
    };

    try {
      // Progressive texture strategy:
      // 1) render immediately with local 2k assets
      // 2) swap to 4k/8k assets when available
      const [day, night, bump] = await Promise.all([
        this.loadTextureWithFallback(loader, ['/textures/earth-day-2k.jpg', '/textures/earth-blue-marble.jpg']),
        this.loadTextureWithFallback(loader, ['/textures/earth-night-2k.jpg', '/textures/earth-night-lights.jpg']),
        this.loadTextureWithFallback(loader, ['/textures/earth-bump-2k.jpg', '/textures/earth-bump.jpg']),
      ]);

      if (this.disposed) return;

      this.configureTexture(day, { isColor: true, highRes: false });
      this.configureTexture(night, { isColor: true, highRes: false });
      this.configureTexture(bump, { highRes: false });

      this.earth = createGlobeEarth({ day, night, bump });
      this.atmosphere = createAtmosphere();

      this.scene.add(this.earth);
      this.scene.add(this.atmosphere);

      this.options.onLoadProgress?.(1);
      this.options.onLoaded?.();
      this.animate();
      void this.applyHighResEarthTextures(new THREE.TextureLoader());
    } catch {
      if (this.disposed) return;
      this.options.onLoadProgress?.(1);
      this.options.onLoaded?.();
      this.animate();
    }
  }

  private scheduleAutoRotateResume() {
    if (this.resumeRotateTimer) {
      window.clearTimeout(this.resumeRotateTimer);
      this.resumeRotateTimer = null;
    }

    this.resumeRotateTimer = window.setTimeout(() => {
      if (!this.isDragging && this.flyTo.getState().phase === 'idle') {
        this.autoRotate = true;
      }
    }, 3000);
  }

  private setupInteraction() {
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('pointerleave', this.handlePointerLeave);
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
  }

  private setPointerFromClient(clientX: number, clientY: number) {
    const rect = this.canvas.getBoundingClientRect();
    const x = (clientX - rect.left) / Math.max(rect.width, 1);
    const y = (clientY - rect.top) / Math.max(rect.height, 1);
    this.pointer.set(x * 2 - 1, -(y * 2 - 1));
  }

  private clearHover() {
    this.hoveredHit = null;
    this.dots.setHovered(null);
    this.canvas.style.cursor = '';
    this.options.onDotHover?.(null);
  }

  private emitHoverPosition() {
    if (!this.hoveredHit) return;

    const rect = this.canvas.getBoundingClientRect();
    const world = new THREE.Vector3();
    this.hoveredHit.anchor.getWorldPosition(world);
    const projected = world.project(this.camera);

    const x = ((projected.x + 1) / 2) * rect.width;
    const y = ((-projected.y + 1) / 2) * rect.height;

    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      this.clearHover();
      return;
    }

    this.options.onDotHover?.({
      dot: this.hoveredHit.dot,
      x,
      y,
    });
  }

  private updateHoverFromClient(clientX: number, clientY: number) {
    this.setPointerFromClient(clientX, clientY);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.dots.hitTest(this.raycaster);
    if (!hit) {
      this.clearHover();
      return;
    }

    this.hoveredHit = hit;
    this.dots.setHovered(hit.dot.id);
    this.canvas.style.cursor = 'crosshair';
    this.emitHoverPosition();
  }

  private scheduleHoverUpdate(clientX: number, clientY: number) {
    this.pendingHoverClient = { x: clientX, y: clientY };
    if (this.hoverRaf) return;

    this.hoverRaf = window.requestAnimationFrame(() => {
      this.hoverRaf = null;
      const pending = this.pendingHoverClient;
      this.pendingHoverClient = null;
      if (!pending) return;
      this.updateHoverFromClient(pending.x, pending.y);
    });
  }

  private handlePointerDown = (event: PointerEvent) => {
    this.isDragging = true;
    this.dragged = false;
    this.autoRotate = false;
    this.lastPointer = { x: event.clientX, y: event.clientY };
    this.clearHover();
  };

  private handlePointerMove = (event: PointerEvent) => {
    if (!this.isDragging) {
      if (event.pointerType === 'mouse') {
        this.scheduleHoverUpdate(event.clientX, event.clientY);
      }
      return;
    }

    const dx = event.clientX - this.lastPointer.x;
    const dy = event.clientY - this.lastPointer.y;

    if (Math.abs(dx) + Math.abs(dy) > 2) {
      this.dragged = true;
    }

    this.spherical.theta -= dx * 0.005;
    this.spherical.phi = clamp(this.spherical.phi - dy * 0.005, 0.1, Math.PI - 0.1);

    this.lastPointer = { x: event.clientX, y: event.clientY };
  };

  private handlePointerUp = (event: PointerEvent) => {
    if (!this.isDragging) return;

    this.isDragging = false;

    if (!this.dragged) {
      this.setPointerFromClient(event.clientX, event.clientY);
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hit = this.dots.hitTest(this.raycaster);
      if (hit) {
        this.options.onDotClick?.(hit.dot);
      }
    }

    this.scheduleAutoRotateResume();
  };

  private handleWheel = (event: WheelEvent) => {
    event.preventDefault();
    this.autoRotate = false;
    this.spherical.targetRadius = clamp(this.spherical.targetRadius + event.deltaY * 0.001, 1.02, 8);
    this.scheduleAutoRotateResume();
  };

  private handlePointerLeave = () => {
    if (this.isDragging) {
      this.isDragging = false;
      this.scheduleAutoRotateResume();
    }
    this.clearHover();
  };

  private normalizeTheta(target: number, current: number) {
    const twoPi = Math.PI * 2;
    let delta = (target - current) % twoPi;
    if (delta > Math.PI) delta -= twoPi;
    if (delta < -Math.PI) delta += twoPi;
    return current + delta;
  }

  private updateCameraFromSpherical(phi: number, theta: number, radius: number) {
    this.camera.position.set(
      radius * Math.sin(phi) * Math.sin(theta),
      radius * Math.cos(phi),
      radius * Math.sin(phi) * Math.cos(theta),
    );
    this.camera.lookAt(0, 0, 0);
  }

  private animateRings(now: number) {
    for (const entry of [...this.rings]) {
      const progress = clamp((now - entry.startedAt) / entry.durationMs, 0, 1);
      entry.ring.animate(progress);
      if (progress >= 1) {
        this.scene.remove(entry.ring.mesh);
        entry.ring.dispose();
        this.rings.delete(entry);
      }
    }
  }

  // Stop drawing while the dashboard covers the globe; the GPU and battery go to the map instead.
  setPaused(paused: boolean) {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      if (this.animationId) window.cancelAnimationFrame(this.animationId);
      this.animationId = null;
      this.clearHover();
      return;
    }
    if (this.started && !this.disposed && this.animationId === null) {
      this.clock.getDelta();
      this.animate();
    }
  }

  private animate = () => {
    if (this.disposed) return;
    this.started = true;
    if (this.paused) {
      this.animationId = null;
      return;
    }

    this.animationId = window.requestAnimationFrame(this.animate);
    const delta = this.clock.getDelta();

    let flyFrame: FlyToFrame | null = null;

    if (this.flyTo.getState().active && this.flyTo.getState().target) {
      const target = this.flyTo.getState().target as FlyToTarget;
      const targetAngles = latLngToSpherical(target.lat, target.lng, 1.05);
      flyFrame = this.flyTo.update(delta, {
        phi: targetAngles.phi,
        theta: targetAngles.theta,
      });
    }

    if (flyFrame) {
      this.spherical.phi = flyFrame.phi;
      this.spherical.theta = flyFrame.theta;
      this.spherical.radius = flyFrame.radius;
      this.spherical.targetRadius = flyFrame.radius;
      this.dots.setEmphasis(flyFrame.target.id, flyFrame.dotOpacity);
    } else {
      this.dots.setEmphasis(null, 1);
      if (this.autoRotate && !this.options.reducedMotion) {
        this.spherical.theta += this.autoRotateSpeed;
      }
      this.spherical.radius += (this.spherical.targetRadius - this.spherical.radius) * 0.05;
    }

    this.updateCameraFromSpherical(this.spherical.phi, this.spherical.theta, this.spherical.radius);
    this.animateRings(performance.now());
    this.dots.animate(delta, this.camera, this.canvas.clientHeight || window.innerHeight);
    if (!this.options.reducedMotion) this.tradeRoutes.animate(delta);
    if (performance.now() - this.lastSunUpdate > 60_000) this.updateSun();
    this.emitHoverPosition();

    this.options.onFlyFrame?.(flyFrame);

    this.renderer.render(this.scene, this.camera);
  };

  // Distance at which the whole globe plus its glow fits the viewport, whatever the window shape.
  private fitRadius(aspect: number) {
    const halfVertical = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const halfHorizontal = Math.atan(Math.tan(halfVertical) * aspect);
    return clamp(1.25 / Math.sin(Math.min(halfVertical, halfHorizontal)), 2.6, 8);
  }

  setSize(width: number, height: number) {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    const nextHome = this.fitRadius(this.camera.aspect);
    // Only re-frame if the user is still at the home distance; never yank the camera mid-zoom or mid-flight.
    if (Math.abs(this.spherical.targetRadius - this.homeRadius) < 0.001) {
      this.spherical.radius = nextHome;
      this.spherical.targetRadius = nextHome;
    }
    this.homeRadius = nextHome;
    this.renderer.setSize(width, height, false);
  }

  setDots(dots: GlobeDot[]) {
    this.dots.updateDots(dots);
  }

  triggerSurfaceRing(lat: number, lng: number, color = 0x34d399) {
    if (this.options.reducedMotion) return;
    const ring = createSurfaceRing(lat, lng, color);
    this.scene.add(ring.mesh);
    this.rings.add({
      ring,
      startedAt: performance.now(),
      durationMs: 1800,
    });
  }

  flyToTarget(target: FlyToTarget) {
    const state = this.spherical;
    const targetAngles = latLngToSpherical(target.lat, target.lng, state.radius);
    this.autoRotate = false;
    this.flyTo.flyTo(
      target,
      {
        phi: state.phi,
        theta: state.theta,
        radius: state.radius,
      },
      {
        phi: targetAngles.phi,
        theta: targetAngles.theta,
      },
    );
  }

  diveTo(lat: number, lng: number, durationMs = 600, targetRadius = 1.08): Promise<void> {
    this.flyTo.cancel();
    this.autoRotate = false;
    this.clearHover();

    if (this.diveAnimationId) {
      window.cancelAnimationFrame(this.diveAnimationId);
      this.diveAnimationId = null;
    }

    const start = {
      phi: this.spherical.phi,
      theta: this.spherical.theta,
      radius: this.spherical.radius,
    };

    const targetAngles = latLngToSpherical(lat, lng, targetRadius);
    const end = {
      phi: targetAngles.phi,
      theta: this.normalizeTheta(targetAngles.theta, start.theta),
      radius: targetRadius,
    };

    const startTime = performance.now();

    return new Promise((resolve) => {
      const step = (now: number) => {
        const t = clamp((now - startTime) / Math.max(durationMs, 1), 0, 1);
        const ease = t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2;

        this.spherical.phi = start.phi + (end.phi - start.phi) * ease;
        this.spherical.theta = start.theta + (end.theta - start.theta) * ease;
        this.spherical.radius = start.radius + (end.radius - start.radius) * ease;
        this.spherical.targetRadius = this.spherical.radius;

        if (t >= 1) {
          this.spherical.targetRadius = end.radius;
          this.diveAnimationId = null;
          resolve();
          return;
        }

        this.diveAnimationId = window.requestAnimationFrame(step);
      };

      this.diveAnimationId = window.requestAnimationFrame(step);
    });
  }

  flyOut() {
    this.flyTo.flyOut();
  }

  resetOrbit() {
    this.flyTo.cancel();
    this.spherical = {
      phi: DEFAULT_SPHERICAL.phi,
      theta: DEFAULT_SPHERICAL.theta,
      radius: this.homeRadius,
      targetRadius: this.homeRadius,
    };
    this.autoRotate = true;
  }

  setView(view: SphericalView) {
    this.flyTo.cancel();
    this.spherical.phi = view.phi;
    this.spherical.theta = view.theta;
    this.spherical.radius = view.radius;
    this.spherical.targetRadius = view.radius;
    this.autoRotate = false;
    this.scheduleAutoRotateResume();
  }

  getSphericalView(): SphericalView {
    return {
      phi: this.spherical.phi,
      theta: this.spherical.theta,
      radius: this.spherical.radius,
    };
  }

  getCenterLatLng() {
    return sphericalToLatLng(this.spherical.phi, this.spherical.theta);
  }

  setTradeRoutesVisible(visible: boolean) {
    this.tradeRoutes.setVisible(visible);
  }

  dispose() {
    this.disposed = true;
    this.tradeRoutes.dispose();

    if (this.animationId) {
      window.cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }

    if (this.resumeRotateTimer) {
      window.clearTimeout(this.resumeRotateTimer);
      this.resumeRotateTimer = null;
    }
    if (this.hoverRaf) {
      window.cancelAnimationFrame(this.hoverRaf);
      this.hoverRaf = null;
    }
    if (this.diveAnimationId) {
      window.cancelAnimationFrame(this.diveAnimationId);
      this.diveAnimationId = null;
    }

    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('pointerleave', this.handlePointerLeave);
    this.canvas.removeEventListener('wheel', this.handleWheel);
    this.clearHover();

    this.dots.dispose();

    for (const ring of this.rings) {
      this.scene.remove(ring.ring.mesh);
      ring.ring.dispose();
    }
    this.rings.clear();

    this.scene.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry?.dispose();
        const material = object.material;
        if (Array.isArray(material)) {
          material.forEach((item) => item.dispose());
        } else {
          material?.dispose();
        }
      }
    });

    this.renderer.dispose();
  }
}
