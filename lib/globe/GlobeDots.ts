import * as THREE from 'three';

import { clamp, latLngToVector3 } from '@/lib/globe/utils';

export type GlobeDotType =
  | 'camera'
  | 'earthquake'
  | 'conflict'
  | 'fire'
  | 'alert'
  | 'volcano'
  | 'outbreak'
  | 'news';

export interface GlobeDot {
  id: string;
  lat: number;
  lng: number;
  type: GlobeDotType;
  label?: string;
  data?: Record<string, unknown>;
  clusterCount?: number;
  clusterTypeCounts?: Partial<Record<GlobeDotType, number>>;
}

export interface GlobeDotHit {
  dot: GlobeDot;
  anchor: THREE.Object3D;
  object: THREE.Object3D;
}

interface DotCell {
  latSum: number;
  lngSum: number;
  count: number;
  dominant: GlobeDot;
  dominantPriority: number;
  typeCounts: Partial<Record<GlobeDotType, number>>;
}

type MarkerShape = 'circle' | 'diamond' | 'triangle' | 'square' | 'cluster';

interface DotStyle {
  color: number;
  shape: MarkerShape;
  sizeMultiplier: number;
  pulse: 'none' | 'camera' | 'critical';
}

interface DotEntry {
  dot: GlobeDot;
  anchor: THREE.Group;
  main: THREE.Sprite;
  glow: THREE.Sprite;
  mainMaterial: THREE.SpriteMaterial;
  glowMaterial: THREE.SpriteMaterial;
  style: DotStyle;
}

const DOT_PRIORITY: Record<GlobeDotType, number> = {
  camera: 1,
  fire: 2,
  earthquake: 3,
  conflict: 4,
  alert: 5,
  volcano: 4,
  outbreak: 4,
  news: 2,
};

const DOT_STYLES: Record<GlobeDotType, DotStyle> = {
  camera: {
    color: 0x34d399,
    shape: 'triangle',
    sizeMultiplier: 1.05,
    pulse: 'camera',
  },
  earthquake: {
    color: 0xf59e0b,
    shape: 'diamond',
    sizeMultiplier: 1,
    pulse: 'none',
  },
  conflict: {
    color: 0xef4444,
    shape: 'circle',
    sizeMultiplier: 1,
    pulse: 'critical',
  },
  fire: {
    color: 0xff6b35,
    shape: 'circle',
    sizeMultiplier: 0.95,
    pulse: 'none',
  },
  alert: {
    color: 0xfacc15,
    shape: 'square',
    sizeMultiplier: 1,
    pulse: 'critical',
  },
  volcano: {
    color: 0xf59e0b,
    shape: 'diamond',
    sizeMultiplier: 1.05,
    pulse: 'none',
  },
  outbreak: {
    color: 0xa855f7,
    shape: 'diamond',
    sizeMultiplier: 1.05,
    pulse: 'critical',
  },
  news: {
    color: 0x34d399,
    shape: 'square',
    sizeMultiplier: 0.95,
    pulse: 'none',
  },
};

function createShapeTexture(shape: MarkerShape, fillColor: string, text?: string): THREE.CanvasTexture {
  const label = text ?? '';
  const numericChars = label.replace(/\D/g, '');
  const digitCount = Math.max(1, (numericChars || label).length);
  const baseClusterRadius = digitCount === 1 ? 16 : digitCount === 2 ? 20 : digitCount === 3 ? 24 : 28;
  const clusterFontSize = digitCount === 1 ? 11 : digitCount === 2 ? 10 : digitCount === 3 ? 9 : 8;

  let size = 128;
  let clusterRadius = baseClusterRadius;
  if (shape === 'cluster') {
    const measureCanvas = document.createElement('canvas');
    const measureCtx = measureCanvas.getContext('2d');
    if (measureCtx) {
      measureCtx.font = `700 ${clusterFontSize}px monospace`;
      const measured = Math.ceil(measureCtx.measureText(label).width);
      // Keep a minimum visual radius by digit count, then expand if text needs more room.
      clusterRadius = Math.max(baseClusterRadius, Math.ceil(measured / 2) + 6);
    }

    size = clusterRadius <= 20 ? 64 : 128; // power-of-two sprite canvases
    clusterRadius = Math.min(clusterRadius, size / 2 - 4);
  }

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return new THREE.CanvasTexture(canvas);
  }

  const center = size / 2;
  const radius = shape === 'cluster' ? clusterRadius : 34;

  ctx.clearRect(0, 0, size, size);

  if (shape === 'cluster') {
    ctx.beginPath();
    ctx.arc(center, center, radius, 0, Math.PI * 2);
    ctx.fillStyle = fillColor;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.4)';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 1;
    ctx.fill();

    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;

    ctx.strokeStyle = 'rgba(0, 0, 0, 0.3)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#0a0a0a';
    ctx.font = `700 ${clusterFontSize}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, center, center);
  } else if (shape === 'circle') {
    ctx.beginPath();
    ctx.arc(center, center, radius, 0, Math.PI * 2);
    ctx.fillStyle = fillColor;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 3;
    ctx.stroke();
  } else if (shape === 'diamond') {
    ctx.beginPath();
    ctx.moveTo(center, center - radius);
    ctx.lineTo(center + radius, center);
    ctx.lineTo(center, center + radius);
    ctx.lineTo(center - radius, center);
    ctx.closePath();
    ctx.fillStyle = fillColor;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 3;
    ctx.stroke();
  } else if (shape === 'triangle') {
    ctx.beginPath();
    ctx.moveTo(center, center - (radius + 6));
    ctx.lineTo(center + radius, center + radius);
    ctx.lineTo(center - radius, center + radius);
    ctx.closePath();
    ctx.fillStyle = fillColor;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.lineWidth = 3;
    ctx.stroke();
  } else {
    const side = radius * 1.8;
    ctx.fillStyle = fillColor;
    ctx.fillRect(center - side / 2, center - side / 2, side, side);
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 3;
    ctx.strokeRect(center - side / 2, center - side / 2, side, side);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

function createGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return new THREE.CanvasTexture(canvas);
  }

  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255,255,255,0.85)');
  gradient.addColorStop(0.45, 'rgba(255,255,255,0.35)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');

  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

function colorHex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

function orbitMarkerPixels(radius: number): number {
  const t = clamp((2.8 - radius) / (2.8 - 1.1), 0, 1);
  // Sprite size in pixels (not visual radius).
  // The texture fill maps this to ~6px radius at orbit and ~10px when zoomed in.
  const minDiameterPx = 24;
  const maxDiameterPx = 40;
  return minDiameterPx + t * (maxDiameterPx - minDiameterPx);
}

function pixelsToWorldSize(
  camera: THREE.PerspectiveCamera,
  viewportHeight: number,
  position: THREE.Vector3,
  pixelSize: number,
): number {
  const distance = camera.position.distanceTo(position);
  const verticalFov = (camera.fov * Math.PI) / 180;
  const worldHeight = 2 * Math.tan(verticalFov / 2) * distance;
  const worldPerPixel = worldHeight / Math.max(viewportHeight, 1);
  return pixelSize * worldPerPixel;
}

export function clusterDots(dots: GlobeDot[], cameraRadius: number): GlobeDot[] {
  if (cameraRadius <= 1.35) {
    return dots;
  }

  const cellSize = cameraRadius > 2.4 ? 10 : cameraRadius > 1.7 ? 4 : 2;
  const cells = new Map<string, DotCell>();

  for (const dot of dots) {
    // Cluster per cell and type so lower-priority classes (like cameras) remain visible at orbit.
    const cellKey = `${Math.floor(dot.lat / cellSize)},${Math.floor(dot.lng / cellSize)},${dot.type}`;
    const existing = cells.get(cellKey);
    const priority = DOT_PRIORITY[dot.type] ?? 0;

    if (!existing) {
      cells.set(cellKey, {
        latSum: dot.lat,
        lngSum: dot.lng,
        count: 1,
        dominant: dot,
        dominantPriority: priority,
        typeCounts: { [dot.type]: 1 },
      });
      continue;
    }

    existing.latSum += dot.lat;
    existing.lngSum += dot.lng;
    existing.count += 1;
    existing.typeCounts[dot.type] = (existing.typeCounts[dot.type] ?? 0) + 1;

    if (priority > existing.dominantPriority) {
      existing.dominant = dot;
      existing.dominantPriority = priority;
    }
  }

  const clustered: GlobeDot[] = [];

  for (const [cellKey, cell] of cells.entries()) {
    if (cell.count <= 1) {
      clustered.push(cell.dominant);
      continue;
    }

    clustered.push({
      id: `cluster-${cellKey}`,
      lat: cell.latSum / cell.count,
      lng: cell.lngSum / cell.count,
      type: cell.dominant.type,
      label: `${cell.count} events`,
      data: {
        representative: cell.dominant.data,
      },
      clusterCount: cell.count,
      clusterTypeCounts: cell.typeCounts,
    });
  }

  return clustered;
}

export interface SurfaceRingInstance {
  mesh: THREE.Mesh;
  animate: (progress: number) => void;
  dispose: () => void;
}

export function createSurfaceRing(lat: number, lng: number, color = 0x34d399): SurfaceRingInstance {
  const center = latLngToVector3(lat, lng, 0.002);
  const material = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.8,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(new THREE.RingGeometry(0.001, 0.002, 64), material);
  mesh.position.copy(center);
  mesh.lookAt(center.clone().multiplyScalar(2));

  return {
    mesh,
    animate(progress: number) {
      const maxRadius = 0.08;
      const inner = maxRadius * progress;
      const outer = inner + 0.003;
      mesh.geometry.dispose();
      mesh.geometry = new THREE.RingGeometry(inner, outer, 64);
      material.opacity = 0.8 * (1 - progress);
    },
    dispose() {
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}

export class GlobeDotSystem {
  private group = new THREE.Group();
  private dots = new Map<string, DotEntry>();
  private pickables: THREE.Object3D[] = [];
  private pickableLookup = new Map<number, DotEntry>();
  private pulsePhase = 0;
  private mutedOpacity = 1;
  private selectedId: string | null = null;
  private hoveredId: string | null = null;
  private textureCache = new Map<string, THREE.Texture>();
  private glowTexture: THREE.Texture;

  constructor() {
    this.glowTexture = createGlowTexture();
  }

  getGroup(): THREE.Group {
    return this.group;
  }

  setEmphasis(selectedId: string | null, mutedOpacity = 1) {
    this.selectedId = selectedId;
    this.mutedOpacity = mutedOpacity;
  }

  setHovered(hoveredId: string | null) {
    this.hoveredId = hoveredId;
  }

  private getTexture(key: string, create: () => THREE.Texture): THREE.Texture {
    const cached = this.textureCache.get(key);
    if (cached) return cached;
    const next = create();
    this.textureCache.set(key, next);
    return next;
  }

  private createEntry(dot: GlobeDot): DotEntry {
    const style = DOT_STYLES[dot.type] ?? DOT_STYLES.camera;
    const isCluster = (dot.clusterCount ?? 0) > 1;
    const clusterCount = dot.clusterCount ?? 0;
    const clusterLabel = isCluster ? (clusterCount > 9999 ? '9999+' : String(clusterCount)) : undefined;

    const textureKey = isCluster
      ? `cluster-${style.color}-${clusterLabel}`
      : `${style.shape}-${style.color}`;

    const texture = this.getTexture(textureKey, () =>
      createShapeTexture(isCluster ? 'cluster' : style.shape, colorHex(style.color), clusterLabel),
    );

    const mainMaterial = new THREE.SpriteMaterial({
      map: texture,
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      opacity: 0.9,
    });

    const glowMaterial = new THREE.SpriteMaterial({
      map: this.glowTexture,
      color: style.color,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.45,
    });

    const anchor = new THREE.Group();
    anchor.position.copy(latLngToVector3(dot.lat, dot.lng, 0.0015));

    const glow = new THREE.Sprite(glowMaterial);
    const main = new THREE.Sprite(mainMaterial);

    main.userData = dot;

    anchor.add(glow);
    anchor.add(main);

    this.group.add(anchor);

    return {
      dot,
      anchor,
      main,
      glow,
      mainMaterial,
      glowMaterial,
      style,
    };
  }

  updateDots(nextDots: GlobeDot[]) {
    const nextIds = new Set(nextDots.map((dot) => dot.id));

    for (const [id, entry] of this.dots) {
      if (nextIds.has(id)) continue;

      this.group.remove(entry.anchor);
      entry.mainMaterial.dispose();
      entry.glowMaterial.dispose();
      this.dots.delete(id);
    }

    for (const dot of nextDots) {
      const existing = this.dots.get(dot.id);
      if (existing) {
        existing.dot = dot;
        existing.main.userData = dot;
        existing.anchor.position.copy(latLngToVector3(dot.lat, dot.lng, 0.0015));
        continue;
      }

      const entry = this.createEntry(dot);
      this.dots.set(dot.id, entry);
    }

    this.pickables = [];
    this.pickableLookup.clear();
    for (const entry of this.dots.values()) {
      this.pickables.push(entry.main);
      this.pickableLookup.set(entry.main.id, entry);
    }
  }

  animate(delta: number, camera: THREE.PerspectiveCamera, viewportHeight: number) {
    this.pulsePhase += delta * 2;

    const radius = camera.position.length();
    const orbitPx = orbitMarkerPixels(radius);

    for (const entry of this.dots.values()) {
      const { dot, main, glow, mainMaterial, glowMaterial, style, anchor } = entry;
      const clusterCount = dot.clusterCount ?? 1;
      const isCluster = clusterCount > 1;

      let opacityBase = this.selectedId && dot.id !== this.selectedId ? this.mutedOpacity : 0.9;
      let pulseScale = 1;

      if (style.pulse === 'critical') {
        const pulse = 0.62 + 0.38 * Math.sin(this.pulsePhase * 3 + anchor.position.x * 9);
        opacityBase *= pulse;
        pulseScale = 1 + 0.14 * Math.sin(this.pulsePhase * 2.2 + anchor.position.z * 7);
      } else if (style.pulse === 'camera') {
        const pulse = 0.7 + 0.22 * Math.sin(this.pulsePhase * 1.3 + anchor.position.y * 14);
        opacityBase *= pulse;
      }

      const clusterBoost = isCluster ? Math.min(6, Math.log2(clusterCount + 1) * 1.8) : 0;
      const hoverBoost = this.hoveredId === dot.id ? 1.4 : 1;
      const targetPixels = (orbitPx * style.sizeMultiplier + clusterBoost) * pulseScale * hoverBoost;

      const worldSize = pixelsToWorldSize(camera, viewportHeight, anchor.position, targetPixels);
      main.scale.setScalar(worldSize);
      glow.scale.setScalar(worldSize * (isCluster ? 2.4 : this.hoveredId === dot.id ? 2.7 : 2.05));

      mainMaterial.opacity = clamp(opacityBase, 0.12, 1);
      glowMaterial.opacity = clamp(opacityBase * (this.hoveredId === dot.id ? 0.62 : 0.42), 0.07, 0.75);
    }
  }

  hitTest(raycaster: THREE.Raycaster): GlobeDotHit | null {
    const intersections = raycaster.intersectObjects(this.pickables, false);
    if (!intersections.length) return null;

    const hitObject = intersections[0].object;
    const entry = this.pickableLookup.get(hitObject.id);
    if (!entry) return null;

    return {
      dot: entry.dot,
      anchor: entry.anchor,
      object: hitObject,
    };
  }

  dispose() {
    for (const entry of this.dots.values()) {
      entry.mainMaterial.dispose();
      entry.glowMaterial.dispose();
    }

    for (const texture of this.textureCache.values()) {
      texture.dispose();
    }
    this.textureCache.clear();

    this.glowTexture.dispose();

    this.group.clear();
    this.dots.clear();
    this.pickables = [];
    this.pickableLookup.clear();
  }
}
