import * as THREE from 'three';

export interface GlobeEarthTextures {
  day: THREE.Texture;
  night: THREE.Texture;
  bump: THREE.Texture;
}

export function createGlobeEarth(textures: GlobeEarthTextures): THREE.Mesh {
  textures.day.encoding = THREE.sRGBEncoding;
  textures.night.encoding = THREE.sRGBEncoding;

  const geometry = new THREE.SphereGeometry(1, 128, 64);
  const material = new THREE.MeshStandardMaterial({
    map: textures.day,
    emissiveMap: textures.night,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 1.0,
    bumpMap: textures.bump,
    bumpScale: 0.018,
    roughness: 0.92,
    metalness: 0.03,
  });

  // Graphite Earth: mute the daytime imagery toward grey, and show city lights only on the night side,
  // tinted to the interface accent. Uses the first directional light (the sun) for the day/night line.
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float lagoonLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(lagoonLuma), 0.8) * vec3(0.92, 1.0, 0.96);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float lagoonLights = dot(totalEmissiveRadiance, vec3(0.299, 0.587, 0.114));
        totalEmissiveRadiance = vec3(0.55, 1.0, 0.78) * pow(lagoonLights, 1.15) * 1.6;
        #if NUM_DIR_LIGHTS > 0
          float lagoonSun = dot(normalize(vNormal), directionalLights[0].direction);
          totalEmissiveRadiance *= 1.0 - smoothstep(-0.2, 0.12, lagoonSun);
        #endif`,
      );
  };

  return new THREE.Mesh(geometry, material);
}
