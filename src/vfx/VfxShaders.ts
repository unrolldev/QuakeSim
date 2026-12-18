import * as THREE from 'three';

/**
 * NaN-safe, HDR-controlled VFX ShaderMaterials with optional WebGL2 DepthTexture
 * soft-particle intersection fading.
 */

export interface DepthSharedUniforms {
  tDepth: THREE.IUniform<THREE.DepthTexture | null>;
  uResolution: THREE.IUniform<THREE.Vector2>;
  uCameraNear: THREE.IUniform<number>;
  uCameraFar: THREE.IUniform<number>;
  uHasDepth: THREE.IUniform<number>;
}

export const DEPTH_FADE_GLSL = /* glsl */ `
  uniform sampler2D tDepth;
  uniform vec2 uResolution;
  uniform float uCameraNear;
  uniform float uCameraFar;
  uniform float uHasDepth;

  float linearizeSceneDepth(float z) {
    float ndc = z * 2.0 - 1.0;
    return (2.0 * uCameraNear * uCameraFar) /
           max(0.0001, uCameraFar + uCameraNear - ndc * (uCameraFar - uCameraNear));
  }

  float getSceneDepthDiff() {
    if (uHasDepth < 0.5) return 99.0;
    vec2 suv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
    float rawScene = texture2D(tDepth, suv).r;
    float sceneZ = linearizeSceneDepth(rawScene);
    float fragZ = linearizeSceneDepth(gl_FragCoord.z);
    return max(0.0, sceneZ - fragZ);
  }
`;

export function makeDepthUniforms(depthShared?: DepthSharedUniforms | null): DepthSharedUniforms {
  if (depthShared) {
    return {
      tDepth: depthShared.tDepth,
      uResolution: depthShared.uResolution,
      uCameraNear: depthShared.uCameraNear,
      uCameraFar: depthShared.uCameraFar,
      uHasDepth: depthShared.uHasDepth,
    };
  }
  return {
    tDepth: { value: null },
    uResolution: { value: new THREE.Vector2(1440, 900) },
    uCameraNear: { value: 0.25 },
    uCameraFar: { value: 420.0 },
    uHasDepth: { value: 0.0 },
  };
}

export interface EnergyRibbonOptions {
  colorOuter?: THREE.ColorRepresentation;
  colorMid?: THREE.ColorRepresentation;
  colorHot?: THREE.ColorRepresentation;
  scrollSpeed?: number;
  hdrBoost?: number;
  additive?: boolean;
}

/**
 * Calligraphic sweeping ribbon shader for the Taipei-101 TMD motion trail.
 */
export function createEnergyRibbonMaterial(
  noiseTex: THREE.Texture,
  {
    colorOuter = '#7c4a0a',
    colorMid = '#f59e0b',
    colorHot = '#fef3c7',
    scrollSpeed = 1.6,
    hdrBoost = 1.25,
    additive = true,
  }: EnergyRibbonOptions = {},
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      uNoise: { value: noiseTex },
      uTime: { value: 0 },
      uOpacity: { value: 0.85 },
      uScrollSpeed: { value: scrollSpeed },
      uHdrBoost: { value: hdrBoost },
      uColorOuter: { value: new THREE.Color(colorOuter) },
      uColorMid: { value: new THREE.Color(colorMid) },
      uColorHot: { value: new THREE.Color(colorHot) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uNoise;
      uniform float uTime;
      uniform float uOpacity;
      uniform float uScrollSpeed;
      uniform float uHdrBoost;
      uniform vec3 uColorOuter;
      uniform vec3 uColorMid;
      uniform vec3 uColorHot;
      varying vec2 vUv;

      void main() {
        if (uOpacity <= 0.001) discard;
        vec2 uv1 = vec2(vUv.x * 2.4 - uTime * uScrollSpeed, vUv.y);
        vec4 n = texture2D(uNoise, uv1);

        float headToTail = (1.0 - smoothstep(0.1, 1.0, vUv.x)) * smoothstep(0.0, 0.06, vUv.x);
        float crossCenter = 1.0 - abs(vUv.y * 2.0 - 1.0);
        float coreBand = pow(max(0.0001, crossCenter), 1.5);

        float energy = clamp((coreBand * 0.78 + n.g * 0.28) * headToTail, 0.0, 1.0);
        vec3 col = mix(uColorOuter, uColorMid, smoothstep(0.12, 0.55, energy));
        col = mix(col, uColorHot * uHdrBoost, smoothstep(0.55, 0.9, energy));

        float alpha = clamp(energy * uOpacity, 0.0, 1.0);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Instanced depth-softened concrete dust puff shader using procedural smoke atlas.
 */
export function createInstancedDustMaterial(
  smokeTex: THREE.Texture,
  depthShared?: DepthSharedUniforms | null,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      ...makeDepthUniforms(depthShared),
      uSmoke: { value: smokeTex },
      uColorShadow: { value: new THREE.Color(0x28303d) },
      uColorLit: { value: new THREE.Color(0x9ca7b4) },
      uSoftRange: { value: 0.9 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vAlpha;
      void main() {
        vUv = uv;
        #ifdef USE_INSTANCING_COLOR
          vAlpha = instanceColor.r;
        #else
          vAlpha = 0.6;
        #endif
        vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      ${DEPTH_FADE_GLSL}
      uniform sampler2D uSmoke;
      uniform vec3 uColorShadow;
      uniform vec3 uColorLit;
      uniform float uSoftRange;
      varying vec2 vUv;
      varying float vAlpha;

      void main() {
        if (vAlpha <= 0.005) discard;
        vec4 s = texture2D(uSmoke, vUv);
        float erode = 1.0 - vAlpha;
        float shape = smoothstep(erode * 0.45, erode * 0.45 + 0.28, s.a);
        float softFade = smoothstep(0.0, max(0.02, uSoftRange), getSceneDepthDiff());
        float alpha = clamp(shape * softFade * vAlpha * 0.62, 0.0, 1.0);
        if (alpha < 0.01) discard;
        vec3 col = mix(uColorShadow, uColorLit, smoothstep(0.24, 0.82, s.r));
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}
