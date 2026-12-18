import * as THREE from 'three';

/**
 * Parametric, motion-aligned VFX geometries and zero-allocation dynamic
 * camera-facing ribbon trails.
 */

export function createPolarRingGeometry(
  innerR: number,
  outerR: number,
  thetaSegs = 64,
  radSegs = 8,
  cupHeight = 0,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let ir = 0; ir <= radSegs; ir += 1) {
    const v = ir / radSegs;
    const r = innerR + (outerR - innerR) * v;
    const y = cupHeight * v * v;
    for (let it = 0; it <= thetaSegs; it += 1) {
      const u = it / thetaSegs;
      const ang = u * Math.PI * 2;
      positions.push(Math.cos(ang) * r, y, Math.sin(ang) * r);
      uvs.push(u, v);
    }
  }

  const stride = thetaSegs + 1;
  for (let ir = 0; ir < radSegs; ir += 1) {
    for (let it = 0; it < thetaSegs; it += 1) {
      const a = ir * stride + it;
      const b = a + 1;
      const c = (ir + 1) * stride + it;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Flat-shaded razor shard geometry for molten yield sparks & fracture splinters.
 */
export function createShardGeometry(): THREE.BufferGeometry {
  const geo = new THREE.OctahedronGeometry(0.45, 0);
  geo.scale(0.32, 1.0, 0.2);
  const flat = geo.toNonIndexed();
  geo.dispose();
  flat.computeVertexNormals();
  return flat;
}

/**
 * Flat-shaded rugged angular concrete spall chunk geometry.
 */
export function createDebrisChunkGeometry(): THREE.BufferGeometry {
  const geo = new THREE.DodecahedronGeometry(0.38, 0);
  const pos = geo.attributes.position!;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = 0.76 + 0.36 * Math.abs(Math.sin(x * 7.3 + y * 11.1 + z * 5.7));
    pos.setXYZ(i, x * n * 1.15, y * n * 0.65, z * n * 0.95);
  }
  const flat = geo.toNonIndexed();
  geo.dispose();
  flat.computeVertexNormals();
  return flat;
}

export interface DynamicRibbonTrail {
  mesh: THREE.Mesh;
  reset: (origin: THREE.Vector3) => void;
  push: (headPos: THREE.Vector3, cameraPos: THREE.Vector3, headWidth?: number) => void;
  dispose: () => void;
}

/**
 * Zero-allocation camera-facing ring-buffer trail for the Taipei-101 TMD motion arc.
 */
export function createRibbonTrail(
  maxPoints = 48,
  material: THREE.Material,
): DynamicRibbonTrail {
  const count = Math.max(4, maxPoints);
  const positions = new Float32Array(count * 2 * 3);
  const uvs = new Float32Array(count * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i < count; i += 1) {
    const u = i / (count - 1);
    uvs[i * 4 + 0] = u;
    uvs[i * 4 + 1] = 0;
    uvs[i * 4 + 2] = u;
    uvs[i * 4 + 3] = 1;
    if (i < count - 1) {
      const a = i * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);

  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;

  const history = Array.from({ length: count }, () => new THREE.Vector3());
  const tmpTan = new THREE.Vector3();
  const tmpToCam = new THREE.Vector3();
  const tmpSide = new THREE.Vector3();

  function reset(origin: THREE.Vector3): void {
    for (let i = 0; i < count; i += 1) history[i]!.copy(origin);
    for (let i = 0; i < count; i += 1) {
      const idx = i * 6;
      positions[idx + 0] = origin.x;
      positions[idx + 1] = origin.y;
      positions[idx + 2] = origin.z;
      positions[idx + 3] = origin.x;
      positions[idx + 4] = origin.y;
      positions[idx + 5] = origin.z;
    }
    posAttr.needsUpdate = true;
  }

  function push(headPos: THREE.Vector3, cameraPos: THREE.Vector3, headWidth = 0.24): void {
    for (let i = count - 1; i > 0; i -= 1) {
      history[i]!.copy(history[i - 1]!);
    }
    history[0]!.copy(headPos);

    for (let i = 0; i < count; i += 1) {
      const u = i / (count - 1);
      const p = history[i]!;
      if (i === 0) tmpTan.subVectors(history[0]!, history[1]!);
      else if (i === count - 1) tmpTan.subVectors(history[count - 2]!, history[count - 1]!);
      else tmpTan.subVectors(history[i - 1]!, history[i + 1]!);

      if (tmpTan.lengthSq() < 1e-8) tmpTan.set(1, 0, 0);
      else tmpTan.normalize();

      tmpToCam.subVectors(cameraPos, p);
      if (tmpToCam.lengthSq() < 1e-8) tmpToCam.set(0, 0, 1);
      else tmpToCam.normalize();

      tmpSide.crossVectors(tmpTan, tmpToCam);
      if (tmpSide.lengthSq() < 1e-8) tmpSide.set(0, 1, 0);
      else tmpSide.normalize();

      const hw = headWidth * 0.5 * (1.0 - u * 0.85);
      const idx = i * 6;
      positions[idx + 0] = p.x - tmpSide.x * hw;
      positions[idx + 1] = p.y - tmpSide.y * hw;
      positions[idx + 2] = p.z - tmpSide.z * hw;
      positions[idx + 3] = p.x + tmpSide.x * hw;
      positions[idx + 4] = p.y + tmpSide.y * hw;
      positions[idx + 5] = p.z + tmpSide.z * hw;
    }
    posAttr.needsUpdate = true;
  }

  return {
    mesh,
    reset,
    push,
    dispose() {
      geo.dispose();
    },
  };
}
