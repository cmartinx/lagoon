import * as THREE from 'three';

export function latLngToVector3(
  lat: number,
  lng: number,
  altitude = 0,
): THREE.Vector3 {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lng + 180) * (Math.PI / 180);
  const radius = 1 + altitude;

  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta),
  );
}

export function vector3ToLatLng(value: THREE.Vector3): { lat: number; lng: number } {
  const radius = value.length();
  const lat = 90 - (Math.acos(value.y / radius) * 180) / Math.PI;
  const lng = (-Math.atan2(-value.x, value.z) * 180) / Math.PI;
  return { lat, lng };
}

export function radiusToZoom(radius: number): number {
  const anchors = [
    { zoom: 1, radius: 5 },
    { zoom: 2, radius: 2.8 },
    { zoom: 5, radius: 1.5 },
    { zoom: 10, radius: 1.1 },
    { zoom: 15, radius: 1.02 },
  ];

  const r = clamp(radius, anchors[anchors.length - 1].radius, anchors[0].radius);

  for (let index = 0; index < anchors.length - 1; index += 1) {
    const start = anchors[index];
    const end = anchors[index + 1];

    if (r <= start.radius && r >= end.radius) {
      const t = (r - start.radius) / (end.radius - start.radius);
      return clamp(start.zoom + t * (end.zoom - start.zoom), 1, 18);
    }
  }

  return 2;
}

export function zoomToRadius(zoom: number): number {
  const anchors = [
    { zoom: 1, radius: 5 },
    { zoom: 2, radius: 2.8 },
    { zoom: 5, radius: 1.5 },
    { zoom: 10, radius: 1.1 },
    { zoom: 15, radius: 1.02 },
  ];

  const z = clamp(zoom, 1, 15);

  for (let index = 0; index < anchors.length - 1; index += 1) {
    const start = anchors[index];
    const end = anchors[index + 1];

    if (z >= start.zoom && z <= end.zoom) {
      const t = (z - start.zoom) / (end.zoom - start.zoom);
      return clamp(start.radius + t * (end.radius - start.radius), 1.02, 5);
    }
  }

  return 2.8;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
