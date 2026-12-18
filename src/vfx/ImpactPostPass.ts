import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/**
 * Unified Optical VFX Post-Processing Pass (place AFTER OutputPass).
 * Uses an early-out fast-path when all effect intensities are 0.
 */
export const ImpactPostShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uAspect: { value: 16 / 9 },
    uTargetUV: { value: new THREE.Vector2(0.5, 0.5) },
    uShockwaveProgress: { value: 0 },
    uShockwaveStrength: { value: 0 },
    uChroma: { value: 0 },
    uVignetteStrength: { value: 0.28 },
    uVignetteSize: { value: 0.86 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uAspect;
    uniform vec2 uTargetUV;
    uniform float uShockwaveProgress;
    uniform float uShockwaveStrength;
    uniform float uChroma;
    uniform float uVignetteStrength;
    uniform float uVignetteSize;
    varying vec2 vUv;

    void main() {
      vec2 uv = vUv;
      vec2 toTarget = uv - uTargetUV;
      vec2 toAspect = vec2(toTarget.x * uAspect, toTarget.y);
      float r = length(toAspect);
      vec2 radDir = (r > 1e-4) ? (toTarget / max(length(toTarget), 1e-4)) : vec2(0.0);

      float shockCa = 0.0;
      if (uShockwaveStrength > 0.001 && uShockwaveProgress > 0.001 && uShockwaveProgress < 0.999) {
        float waveR = uShockwaveProgress * 0.95;
        float distWave = r - waveR;
        float bandArg = distWave / 0.055;
        float waveBand = exp(-(bandArg * bandArg));
        float fadeWave = (1.0 - uShockwaveProgress) * uShockwaveStrength;
        uv += radDir * sin(distWave * 36.0) * waveBand * 0.015 * fadeWave;
        shockCa = waveBand * fadeWave * 0.008;
      }

      float totalCa = uChroma + shockCa;
      vec3 col;
      if (totalCa > 0.0004) {
        vec2 caOff = radDir * totalCa;
        col.r = texture2D(tDiffuse, clamp(uv + caOff, 0.001, 0.999)).r;
        col.g = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).g;
        col.b = texture2D(tDiffuse, clamp(uv - caOff, 0.001, 0.999)).b;
      } else {
        col = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).rgb;
      }

      // Subtle architectural showcase edge vignette (keeps center crisp)
      float d = distance(vUv, vec2(0.5));
      float vig = mix(1.0, smoothstep(uVignetteSize, uVignetteSize - 0.52, d), uVignetteStrength);
      col *= vig;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export function createImpactPostPass(aspect = 16 / 9): ShaderPass {
  const pass = new ShaderPass(ImpactPostShader);
  pass.uniforms.uAspect!.value = aspect;
  return pass;
}

export function resetImpactPostUniforms(pass: ShaderPass): void {
  const u = pass.uniforms;
  u.uShockwaveProgress!.value = 0;
  u.uShockwaveStrength!.value = 0;
  u.uChroma!.value = 0;
}

const _projTmp = new THREE.Vector3();

export function setImpactTargetWorldPos(
  pass: ShaderPass,
  worldPos: THREE.Vector3,
  camera: THREE.Camera,
): boolean {
  _projTmp.copy(worldPos).project(camera);
  if (_projTmp.z > 1.0) return false;
  (pass.uniforms.uTargetUV!.value as THREE.Vector2).set(
    _projTmp.x * 0.5 + 0.5,
    _projTmp.y * 0.5 + 0.5,
  );
  return true;
}
