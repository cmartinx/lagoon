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
  // Highest member severity, set on clusters only.
  clusterSeverity?: number;
}

export interface GlobeDotHit {
  dot: GlobeDot;
  anchor: THREE.Object3D;
  object: THREE.Object3D;
}

// Two marker families only:
// - column: discrete events. A light column rises from the surface; height and colour both mean severity.
// - point: dense layers (cameras, news, fires). Small flat glowing points that cluster, so the globe never turns into a pincushion.
type MarkerKind = 'column' | 'point';

const MARKER_KIND: Record<GlobeDotType, MarkerKind> = {
  earthquake: 'column',
  conflict: 'column',
  alert: 'column',
  volcano: 'column',
  outbreak: 'column',
  camera: 'point',
  news: 'point',
  fire: 'point',
};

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

// Interface layers keep the restrained green / graphite; only events use the severity ramp.
const CAMERA_COLOR = new THREE.Color(0x34d399);
const NEWS_COLOR = new THREE.Color(0xb4bcc2);
// Built-in fallback data must never pass for live events: it draws in flat grey and never pulses.
const SAMPLE_COLOR = new THREE.Color(0x6b7378);

function isSample(dot: GlobeDot): boolean {
  const props = (dot.data?.representative as Record<string, unknown> | undefined) ?? dot.data ?? {};
  return props.sourceId === 'conflicts-static' || Boolean(props.sample);
}

// Severity ramp, separate from the interface green: sand -> amber -> orange -> red.
const SEVERITY_STOPS: Array<[number, THREE.Color]> = [
  [0, new THREE.Color(0xd8c27a)],
  [0.35, new THREE.Color(0xf2a93b)],
  [0.65, new THREE.Color(0xf06a2f)],
  [1, new THREE.Color(0xf0384a)],
];

export const SEVERITY_RAMP_CSS = SEVERITY_STOPS.map(
  ([stop, color]) => `#${color.getHexString()} ${Math.round(stop * 100)}%`,
).join(', ');

export function severityColor(severity: number, target = new THREE.Color()): THREE.Color {
  const s = clamp(severity, 0, 1);
  for (let i = 1; i < SEVERITY_STOPS.length; i += 1) {
    const [stop, color] = SEVERITY_STOPS[i]!;
    if (s <= stop) {
      const [prevStop, prevColor] = SEVERITY_STOPS[i - 1]!;
      return target.copy(prevColor).lerp(color, (s - prevStop) / (stop - prevStop));
    }
  }
  return target.copy(SEVERITY_STOPS[SEVERITY_STOPS.length - 1]![1]);
}

function num(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

// 0..1 severity from whatever each feed reports. Unknowns sit mid-low rather than pretending to be critical.
export function dotSeverity(dot: GlobeDot): number {
  if (dot.clusterSeverity !== undefined) return dot.clusterSeverity;
  const props = dot.data ?? {};

  switch (dot.type) {
    case 'earthquake': {
      const magnitude = num(props.magnitude ?? props.mag);
      return clamp((magnitude - 2.5) / 4.5, 0.05, 1);
    }
    case 'conflict': {
      const fatalities = num(props.fatalities);
      return clamp(0.3 + 0.7 * (Math.log10(1 + fatalities) / 2), 0.3, 1);
    }
    case 'alert': {
      const severity = String(props.severity ?? '').toLowerCase();
      return severity === 'extreme' ? 0.85 : severity === 'severe' ? 0.6 : 0.4;
    }
    case 'volcano': {
      const level = String(props.alertLevel ?? '').toUpperCase();
      return level === 'WARNING' ? 0.9 : level === 'WATCH' ? 0.65 : level === 'ADVISORY' ? 0.4 : 0.25;
    }
    case 'outbreak':
      return 0.5;
    case 'fire':
      return clamp(num(props.intensity) || num(props.frp) / 100, 0.1, 1);
    default:
      return 0;
  }
}

export function dotColorHex(dot: GlobeDot): number {
  if (isSample(dot)) return SAMPLE_COLOR.getHex();
  if (dot.type === 'camera') return CAMERA_COLOR.getHex();
  if (dot.type === 'news') return NEWS_COLOR.getHex();
  return severityColor(dotSeverity(dot)).getHex();
}

interface DotCell {
  latSum: number;
  lngSum: number;
  count: number;
  dominant: GlobeDot;
  dominantPriority: number;
  maxSeverity: number;
  typeCounts: Partial<Record<GlobeDotType, number>>;
}

interface DotEntry {
  dot: GlobeDot;
  kind: MarkerKind;
  severity: number;
  normal: THREE.Vector3;
  anchor: THREE.Group;
  head: THREE.Sprite;
  headMaterial: THREE.SpriteMaterial;
  glow: THREE.Sprite;
  glowMaterial: THREE.SpriteMaterial;
  column: THREE.Mesh | null;
  columnMaterial: THREE.ShaderMaterial | null;
  pulse: THREE.Mesh | null;
  pulseMaterial: THREE.MeshBasicMaterial | null;
  pulseOffset: number;
  textureKey: string;
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D | null] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return [canvas, canvas.getContext('2d')];
}

function finishTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

// White, tinted per sprite through material.color, so one texture serves every colour.
function createPointTexture(): THREE.CanvasTexture {
  const size = 64;
  const [canvas, ctx] = makeCanvas(size);
  if (!ctx) return finishTexture(canvas);
  const c = size / 2;
  const gradient = ctx.createRadialGradient(c, c, 0, c, c, c);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.22, 'rgba(255,255,255,0.95)');
  gradient.addColorStop(0.32, 'rgba(255,255,255,0.35)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  return finishTexture(canvas);
}

function createGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const [canvas, ctx] = makeCanvas(size);
  if (!ctx) return finishTexture(canvas);
  const c = size / 2;
  const gradient = ctx.createRadialGradient(c, c, 0, c, c, c);
  gradient.addColorStop(0, 'rgba(255,255,255,0.8)');
  gradient.addColorStop(0.4, 'rgba(255,255,255,0.22)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  return finishTexture(canvas);
}

// Cluster badge: dark disc, coloured ring, count. Reads as an instrument readout, not a sticker.
function createClusterTexture(label: string, ringColor: string): THREE.CanvasTexture {
  const size = 128;
  const [canvas, ctx] = makeCanvas(size);
  if (!ctx) return finishTexture(canvas);
  const c = size / 2;
  const radius = label.length >= 4 ? 50 : label.length === 3 ? 44 : 38;

  ctx.beginPath();
  ctx.arc(c, c, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(8,10,10,0.88)';
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = ringColor;
  ctx.stroke();

  ctx.fillStyle = '#f4f4f5';
  ctx.font = `600 ${label.length >= 4 ? 30 : 36}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, c, c + 2);
  return finishTexture(canvas);
}

// Unit column, base at y=0, top at y=1. Local +Y is the surface normal.
const COLUMN_GEOMETRY = (() => {
  const geometry = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
  geometry.translate(0, 0.5, 0);
  return geometry;
})();

// Flat ring lying on the surface (local XZ plane).
const PULSE_GEOMETRY = (() => {
  const geometry = new THREE.RingGeometry(0.82, 1, 56);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
})();

const COLUMN_VERTEX = /* glsl */ `
  varying float vHeight;
  void main() {
    vHeight = position.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Bright at the base, fading to nothing at the top, with a soft lift near the cap so the head reads.
const COLUMN_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vHeight;
  void main() {
    float body = pow(1.0 - vHeight, 1.6);
    float cap = smoothstep(0.82, 1.0, vHeight) * 0.35;
    gl_FragColor = vec4(uColor, uOpacity * (0.18 + 0.82 * body + cap));
  }
`;

const UP = new THREE.Vector3(0, 1, 0);

function orbitPointPixels(radius: number): number {
  const t = clamp((2.8 - radius) / (2.8 - 1.1), 0, 1);
  return 14 + t * 8;
}

function pixelsToWorldSize(camera: THREE.PerspectiveCamera, viewportHeight: number, position: THREE.Vector3, pixelSize: number): number {
  const distance = camera.position.distanceTo(position);
  const verticalFov = (camera.fov * Math.PI) / 180;
  const worldHeight = 2 * Math.tan(verticalFov / 2) * distance;
  return pixelSize * (worldHeight / Math.max(viewportHeight, 1));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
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
    const severity = dotSeverity(dot);

    if (!existing) {
      cells.set(cellKey, {
        latSum: dot.lat,
        lngSum: dot.lng,
        count: 1,
        dominant: dot,
        dominantPriority: priority,
        maxSeverity: severity,
        typeCounts: { [dot.type]: 1 },
      });
      continue;
    }

    existing.latSum += dot.lat;
    existing.lngSum += dot.lng;
    existing.count += 1;
    existing.maxSeverity = Math.max(existing.maxSeverity, severity);
    existing.typeCounts[dot.type] = (existing.typeCounts[dot.type] ?? 0) + 1;

    if (priority > existing.dominantPriority || (priority === existing.dominantPriority && severity > dotSeverity(existing.dominant))) {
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
      clusterSeverity: cell.maxSeverity,
    });
  }

  return clustered;
}

export interface SurfaceRingInstance {
  mesh: THREE.Mesh;
  animate: (progress: number) => void;
  dispose: () => void;
}

// One-off ripple that spreads across the surface and fades, for new events and clicks.
export function createSurfaceRing(lat: number, lng: number, color = 0x34d399): SurfaceRingInstance {
  const normal = latLngToVector3(lat, lng, 0).normalize();
  const material = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const mesh = new THREE.Mesh(PULSE_GEOMETRY, material);
  mesh.position.copy(normal).multiplyScalar(1.002);
  mesh.quaternion.setFromUnitVectors(UP, normal);
  mesh.scale.setScalar(0.001);

  return {
    mesh,
    animate(progress: number) {
      const eased = 1 - (1 - progress) ** 3;
      mesh.scale.setScalar(0.002 + 0.09 * eased);
      material.opacity = 0.85 * (1 - progress) ** 1.5;
    },
    dispose() {
      // Geometry is shared; only the material belongs to this ring.
      material.dispose();
    },
  };
}

export class GlobeDotSystem {
  private group = new THREE.Group();
  private dots = new Map<string, DotEntry>();
  private pickables: THREE.Object3D[] = [];
  private pickableLookup = new Map<number, DotEntry>();
  private time = 0;
  private mutedOpacity = 1;
  private selectedId: string | null = null;
  private hoveredId: string | null = null;
  private textureCache = new Map<string, { texture: THREE.Texture; users: number }>();
  private pointTexture = createPointTexture();
  private glowTexture = createGlowTexture();
  private reducedMotion: boolean;
  private camDir = new THREE.Vector3();
  private worldPos = new THREE.Vector3();

  constructor(options: { reducedMotion?: boolean } = {}) {
    this.reducedMotion = Boolean(options.reducedMotion);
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

  private acquireTexture(key: string, create: () => THREE.Texture): THREE.Texture {
    const cached = this.textureCache.get(key);
    if (cached) {
      cached.users += 1;
      return cached.texture;
    }
    const texture = create();
    this.textureCache.set(key, { texture, users: 1 });
    return texture;
  }

  private releaseTexture(key: string) {
    const cached = this.textureCache.get(key);
    if (!cached) return;
    cached.users -= 1;
    // Cluster counts change constantly as you zoom; drop badges nobody uses any more.
    if (cached.users <= 0) {
      cached.texture.dispose();
      this.textureCache.delete(key);
    }
  }

  private colorFor(dot: GlobeDot, severity: number): THREE.Color {
    if (isSample(dot)) return SAMPLE_COLOR.clone();
    if (dot.type === 'camera') return CAMERA_COLOR.clone();
    if (dot.type === 'news') return NEWS_COLOR.clone();
    return severityColor(severity);
  }

  private createEntry(dot: GlobeDot): DotEntry {
    const kind = MARKER_KIND[dot.type] ?? 'point';
    const severity = dotSeverity(dot);
    const color = this.colorFor(dot, severity);
    const clusterCount = dot.clusterCount ?? 0;
    const isCluster = clusterCount > 1;

    const normal = latLngToVector3(dot.lat, dot.lng, 0).normalize();
    const anchor = new THREE.Group();
    anchor.position.copy(normal).multiplyScalar(1.0015);
    anchor.quaternion.setFromUnitVectors(UP, normal);

    let textureKey = '';
    let headTexture: THREE.Texture = this.pointTexture;
    // Only event clusters carry a count badge; dense point layers just grow a little brighter and larger.
    if (isCluster && kind === 'column') {
      const label = clusterCount > 9999 ? '9999+' : String(clusterCount);
      textureKey = `cluster-${color.getHexString()}-${label}`;
      headTexture = this.acquireTexture(textureKey, () => createClusterTexture(label, `#${color.getHexString()}`));
    }

    const headMaterial = new THREE.SpriteMaterial({
      map: headTexture,
      color: textureKey ? 0xffffff : color,
      transparent: true,
      depthWrite: false,
      // Flat sprites would be half-buried in the sphere; the far side is hidden by the depth cue instead.
      depthTest: kind === 'column' && Boolean(textureKey),
      blending: textureKey ? THREE.NormalBlending : THREE.AdditiveBlending,
    });
    const head = new THREE.Sprite(headMaterial);
    head.userData = dot;
    head.renderOrder = 3;

    const glowMaterial = new THREE.SpriteMaterial({
      map: this.glowTexture,
      color,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });
    const glow = new THREE.Sprite(glowMaterial);
    glow.renderOrder = 2;

    anchor.add(glow);

    let column: THREE.Mesh | null = null;
    let columnMaterial: THREE.ShaderMaterial | null = null;
    let pulse: THREE.Mesh | null = null;
    let pulseMaterial: THREE.MeshBasicMaterial | null = null;

    if (kind === 'column') {
      columnMaterial = new THREE.ShaderMaterial({
        uniforms: { uColor: { value: color }, uOpacity: { value: 1 } },
        vertexShader: COLUMN_VERTEX,
        fragmentShader: COLUMN_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      column = new THREE.Mesh(COLUMN_GEOMETRY, columnMaterial);
      column.renderOrder = 1;
      anchor.add(column);

      // Only the serious events breathe; everything else holds still.
      if (severity >= 0.7 && !this.reducedMotion && !isSample(dot)) {
        pulseMaterial = new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        pulse = new THREE.Mesh(PULSE_GEOMETRY, pulseMaterial);
        anchor.add(pulse);
      }
    }

    anchor.add(head);
    this.group.add(anchor);

    return {
      dot,
      kind,
      severity,
      normal,
      anchor,
      head,
      headMaterial,
      glow,
      glowMaterial,
      column,
      columnMaterial,
      pulse,
      pulseMaterial,
      pulseOffset: Math.abs(Math.sin(dot.lat * 12.9898 + dot.lng * 78.233)) * 4,
      textureKey,
    };
  }

  private disposeEntry(entry: DotEntry) {
    this.group.remove(entry.anchor);
    entry.headMaterial.dispose();
    entry.glowMaterial.dispose();
    entry.columnMaterial?.dispose();
    entry.pulseMaterial?.dispose();
    if (entry.textureKey) this.releaseTexture(entry.textureKey);
  }

  updateDots(nextDots: GlobeDot[]) {
    const nextById = new Map(nextDots.map((dot) => [dot.id, dot]));

    for (const [id, entry] of this.dots) {
      const next = nextById.get(id);
      // Rebuild when the look would change (cluster size or severity), otherwise keep the entry.
      if (next && next.clusterCount === entry.dot.clusterCount && dotSeverity(next) === entry.severity) continue;
      this.disposeEntry(entry);
      this.dots.delete(id);
    }

    for (const dot of nextDots) {
      const existing = this.dots.get(dot.id);
      if (existing) {
        existing.dot = dot;
        existing.head.userData = dot;
        continue;
      }
      this.dots.set(dot.id, this.createEntry(dot));
    }

    this.pickables = [];
    this.pickableLookup.clear();
    for (const entry of this.dots.values()) {
      this.pickables.push(entry.head);
      this.pickableLookup.set(entry.head.id, entry);
    }
  }

  animate(delta: number, camera: THREE.PerspectiveCamera, viewportHeight: number) {
    this.time += delta;

    const cameraDistance = camera.position.length();
    this.camDir.copy(camera.position).normalize();
    // cos of the angle from the sub-camera point to the horizon.
    const horizon = 1 / Math.max(cameraDistance, 1.0001);
    const pointPx = orbitPointPixels(cameraDistance);
    // Columns are physical, but would tower over the camera when zoomed right in.
    const heightScale = clamp((cameraDistance - 1) / 1.6, 0.18, 1);

    for (const entry of this.dots.values()) {
      const { dot, kind, severity, anchor, head, glow, headMaterial, glowMaterial } = entry;

      // Depth cue: fade and shrink toward the horizon, hide on the far side.
      const facing = entry.normal.dot(this.camDir);
      const depth = smoothstep(horizon - 0.02, horizon + 0.32, facing);
      if (depth <= 0.001) {
        anchor.visible = false;
        continue;
      }
      anchor.visible = true;

      const isCluster = (dot.clusterCount ?? 0) > 1;
      const hovered = this.hoveredId === dot.id;
      const muted = this.selectedId && dot.id !== this.selectedId ? this.mutedOpacity : 1;
      const alpha = muted * (0.25 + 0.75 * depth);
      const shrink = 0.55 + 0.45 * depth;

      anchor.getWorldPosition(this.worldPos);
      const pxToWorld = pixelsToWorldSize(camera, viewportHeight, this.worldPos, 1);

      let headPx: number;
      let headHeight = 0;

      if (kind === 'column' && entry.column && entry.columnMaterial) {
        const clusterLift = isCluster ? 1 + Math.min(0.6, Math.log2(dot.clusterCount ?? 1) * 0.12) : 1;
        const height = (0.012 + 0.17 * Math.pow(severity, 1.25)) * clusterLift * heightScale;
        const width = pxToWorld * (1.1 + 1.4 * severity) * (hovered ? 1.6 : 1);
        entry.column.scale.set(width, height, width);
        entry.columnMaterial.uniforms.uOpacity!.value = alpha * (hovered ? 1 : 0.85);
        headHeight = height;
        headPx = isCluster ? 20 + Math.min(10, Math.log2(dot.clusterCount ?? 1) * 2) : 7 + 5 * severity;

        if (entry.pulse && entry.pulseMaterial) {
          const period = 3.2;
          const phase = ((this.time + entry.pulseOffset) % period) / period;
          const reach = (0.025 + 0.05 * severity) * shrink;
          entry.pulse.scale.setScalar(0.002 + reach * (1 - (1 - phase) ** 3));
          entry.pulseMaterial.opacity = alpha * 0.55 * (1 - phase) ** 1.6;
        }
      } else {
        const base = pointPx * (dot.type === 'fire' ? 0.8 : 1);
        headPx = isCluster ? base * (1 + Math.min(0.9, Math.log2(dot.clusterCount ?? 1) * 0.16)) : base;
      }

      headPx *= shrink * (hovered ? 1.35 : 1);
      head.position.set(0, headHeight, 0);
      head.scale.setScalar(pxToWorld * headPx);
      headMaterial.opacity = clamp(alpha * (isCluster ? 0.95 : 1), 0, 1);

      // Soft footprint glow where the event touches the ground.
      glow.scale.setScalar(pxToWorld * headPx * (kind === 'column' ? 3.2 : 2.2));
      glowMaterial.opacity = clamp(alpha * (hovered ? 0.55 : kind === 'column' ? 0.32 : 0.22), 0, 1);
    }
  }

  hitTest(raycaster: THREE.Raycaster): GlobeDotHit | null {
    const intersections = raycaster.intersectObjects(
      this.pickables.filter((object) => object.parent?.visible),
      false,
    );
    if (!intersections.length) return null;

    const hitObject = intersections[0]!.object;
    const entry = this.pickableLookup.get(hitObject.id);
    if (!entry) return null;

    return {
      dot: entry.dot,
      anchor: entry.head,
      object: hitObject,
    };
  }

  dispose() {
    for (const entry of this.dots.values()) {
      this.disposeEntry(entry);
    }
    for (const { texture } of this.textureCache.values()) {
      texture.dispose();
    }
    this.textureCache.clear();
    this.pointTexture.dispose();
    this.glowTexture.dispose();

    this.group.clear();
    this.dots.clear();
    this.pickables = [];
    this.pickableLookup.clear();
  }
}
