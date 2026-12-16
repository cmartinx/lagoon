import * as THREE from 'three';

export function createGlobeGrid(): THREE.Group {
  const group = new THREE.Group();
  const material = new THREE.LineBasicMaterial({
    color: 0x34d399,
    transparent: true,
    opacity: 0.06,
    depthTest: true,
  });

  const radius = 1.002;
  const segments = 128;

  for (let lat = -75; lat <= 75; lat += 15) {
    const phi = ((90 - lat) * Math.PI) / 180;
    const r = radius * Math.sin(phi);
    const y = radius * Math.cos(phi);

    const points: THREE.Vector3[] = [];
    for (let i = 0; i <= segments; i += 1) {
      const theta = (i / segments) * Math.PI * 2;
      points.push(new THREE.Vector3(r * Math.cos(theta), y, r * Math.sin(theta)));
    }

    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), material));
  }

  for (let lng = 0; lng < 360; lng += 15) {
    const theta = (lng * Math.PI) / 180;
    const points: THREE.Vector3[] = [];

    for (let i = 0; i <= segments; i += 1) {
      const phi = (i / segments) * Math.PI;
      points.push(
        new THREE.Vector3(
          radius * Math.sin(phi) * Math.cos(theta),
          radius * Math.cos(phi),
          radius * Math.sin(phi) * Math.sin(theta),
        ),
      );
    }

    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), material));
  }

  const equatorMaterial = new THREE.LineBasicMaterial({
    color: 0x34d399,
    transparent: true,
    opacity: 0.12,
  });

  const equatorPoints: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i += 1) {
    const theta = (i / segments) * Math.PI * 2;
    equatorPoints.push(new THREE.Vector3(radius * Math.cos(theta), 0, radius * Math.sin(theta)));
  }

  group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(equatorPoints), equatorMaterial));

  return group;
}
