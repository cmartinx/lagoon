import * as THREE from 'three';

import { COMMODITIES, COMMODITY_BY_ID, TRADE_ROUTES } from '@/lib/data/trade-routes';
import { latLngToVector3 } from '@/lib/globe/utils';

const BASE_RADIUS = 1.004;
const LANE_SPACING = 0.0011;
const STEP_DEGREES = 1.2;
const PARTICLES_PER_ROUTE = 4;

interface RouteTrack {
  points: THREE.Vector3[];
  // Fraction of the lane travelled per second, so every lane moves at the same surface speed.
  speed: number;
}

// Interpolate along the great circle between consecutive waypoints so lanes hug the sphere.
function buildTrack(path: Array<[number, number]>, radius: number): THREE.Vector3[] {
  const points: THREE.Vector3[] = [];

  for (let i = 0; i < path.length - 1; i += 1) {
    const start = latLngToVector3(path[i][1], path[i][0], 1).normalize();
    const end = latLngToVector3(path[i + 1][1], path[i + 1][0], 1).normalize();
    const angle = start.angleTo(end);
    const steps = Math.max(1, Math.ceil(THREE.MathUtils.radToDeg(angle) / STEP_DEGREES));

    for (let step = i === 0 ? 0 : 1; step <= steps; step += 1) {
      const t = step / steps;
      const sinAngle = Math.sin(angle);
      const point =
        sinAngle < 1e-6
          ? start.clone()
          : start
              .clone()
              .multiplyScalar(Math.sin((1 - t) * angle) / sinAngle)
              .add(end.clone().multiplyScalar(Math.sin(t * angle) / sinAngle));
      points.push(point.normalize().multiplyScalar(radius));
    }
  }

  return points;
}

// Commodity sea lanes drawn on the globe, with light pulses travelling exporter -> importer.
export class GlobeTradeRoutes {
  readonly group = new THREE.Group();

  private tracks: RouteTrack[] = [];
  private particles: THREE.Points;
  private positions: Float32Array;
  private clock = 0;

  constructor() {
    const colors: number[] = [];

    for (const route of TRADE_ROUTES) {
      const lane = COMMODITIES.findIndex((item) => item.id === route.commodity);
      const points = buildTrack(route.path, BASE_RADIUS + lane * LANE_SPACING);
      const color = new THREE.Color(COMMODITY_BY_ID[route.commodity].color);

      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(points),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.34, depthWrite: false }),
      );
      this.group.add(line);

      this.tracks.push({ points, speed: 5.5 / points.length });
      for (let i = 0; i < PARTICLES_PER_ROUTE; i += 1) {
        colors.push(color.r, color.g, color.b);
      }
    }

    this.positions = new Float32Array(this.tracks.length * PARTICLES_PER_ROUTE * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

    this.particles = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        size: 0.014,
        sizeAttenuation: true,
        vertexColors: true,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.particles.frustumCulled = false;
    this.group.add(this.particles);

    this.animate(0);
  }

  animate(deltaSeconds: number) {
    this.clock += deltaSeconds;

    let offset = 0;
    this.tracks.forEach((track, trackIndex) => {
      const last = track.points.length - 1;

      for (let i = 0; i < PARTICLES_PER_ROUTE; i += 1) {
        const phase = (this.clock * track.speed + i / PARTICLES_PER_ROUTE + trackIndex * 0.137) % 1;
        const exact = phase * last;
        const index = Math.floor(exact);
        const a = track.points[index];
        const b = track.points[Math.min(index + 1, last)];
        const t = exact - index;

        this.positions[offset] = a.x + (b.x - a.x) * t;
        this.positions[offset + 1] = a.y + (b.y - a.y) * t;
        this.positions[offset + 2] = a.z + (b.z - a.z) * t;
        offset += 3;
      }
    });

    this.particles.geometry.attributes.position.needsUpdate = true;
  }

  setVisible(visible: boolean) {
    this.group.visible = visible;
  }

  dispose() {
    this.group.traverse((object) => {
      const mesh = object as THREE.Line | THREE.Points;
      mesh.geometry?.dispose();
      const material = mesh.material as THREE.Material | undefined;
      material?.dispose();
    });
  }
}
