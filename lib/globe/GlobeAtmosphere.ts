import * as THREE from 'three';

const VERTEX_SHADER = `
  varying vec3 vNormal;
  varying vec3 vPosition;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    vPosition = (modelViewMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const GLOW_RADIUS = 1.22;

// Outer halo: a larger back-facing shell that is brightest at the planet's limb and fades to nothing at its own edge.
function createHalo(): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: `
      varying vec3 vNormal;
      varying vec3 vPosition;
      void main() {
        vec3 viewDir = normalize(-vPosition);
        float facing = clamp(-dot(viewDir, normalize(vNormal)), 0.0, 1.0);
        float falloff = pow(clamp(facing / ${Math.sqrt(1 - 1 / (GLOW_RADIUS * GLOW_RADIUS)).toFixed(4)}, 0.0, 1.0), 3.2);
        vec3 color = mix(vec3(0.10, 0.62, 0.42), vec3(0.62, 1.0, 0.82), falloff);
        gl_FragColor = vec4(color, falloff * 0.5);
      }
    `,
    transparent: true,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  return new THREE.Mesh(new THREE.SphereGeometry(GLOW_RADIUS, 96, 48), material);
}

// Inner haze: a thin front-facing shell that brightens toward the limb, like light scattering through air.
function createHaze(): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: `
      varying vec3 vNormal;
      varying vec3 vPosition;
      void main() {
        vec3 viewDir = normalize(-vPosition);
        float rim = 1.0 - max(0.0, dot(viewDir, normalize(vNormal)));
        float haze = pow(rim, 3.0);
        gl_FragColor = vec4(vec3(0.32, 0.9, 0.66), haze * 0.38);
      }
    `,
    transparent: true,
    side: THREE.FrontSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  return new THREE.Mesh(new THREE.SphereGeometry(1.006, 96, 48), material);
}

export function createAtmosphere(): THREE.Mesh {
  const halo = createHalo();
  halo.add(createHaze());
  return halo;
}
