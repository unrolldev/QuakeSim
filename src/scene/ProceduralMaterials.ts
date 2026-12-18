import * as THREE from 'three';

export interface PbrTextureSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

function makeRng(seedStart: number): () => number {
  let seed = seedStart | 0;
  return () => {
    seed = (seed * 1664525 + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
}

function finalizeDataTexture(
  data: Uint8Array,
  size: number,
  colorSpace: THREE.ColorSpace,
  repeatX = 1,
  repeatY = 1,
  anisotropy = 4,
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = colorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Converts a periodic scalar heightfield [0..1] into a crisp tangent-space normal map
 * using a 3x3 Sobel gradient operator with seamless toroidal wrapping.
 */
function heightToNormalDataTexture(
  height: Float32Array,
  size: number,
  strength: number,
  repeatX = 1,
  repeatY = 1,
): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number): number => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return height[wy * size + wx] ?? 0.5;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = at(x - 1, y - 1);
      const t = at(x, y - 1);
      const tr = at(x + 1, y - 1);
      const l = at(x - 1, y);
      const r = at(x + 1, y);
      const bl = at(x - 1, y + 1);
      const b = at(x, y + 1);
      const br = at(x + 1, y + 1);

      const dX = tr + 2 * r + br - (tl + 2 * l + bl);
      const dY = bl + 2 * b + br - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  return finalizeDataTexture(data, size, THREE.NoColorSpace, repeatX, repeatY);
}

function scalarToRoughnessDataTexture(
  rough: Float32Array,
  size: number,
  repeatX = 1,
  repeatY = 1,
): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, Math.min(255, Math.round((rough[i] ?? 0.5) * 255)));
    const idx = i * 4;
    data[idx] = v;
    data[idx + 1] = v;
    data[idx + 2] = v;
    data[idx + 3] = 255;
  }
  return finalizeDataTexture(data, size, THREE.NoColorSpace, repeatX, repeatY);
}

let cachedSteelSet: PbrTextureSet | null = null;
let cachedConcreteSet: PbrTextureSet | null = null;
let cachedTimberSet: PbrTextureSet | null = null;
let cachedBrickSet: PbrTextureSet | null = null;
let cachedGoldSet: { normalMap: THREE.DataTexture; roughnessMap: THREE.DataTexture } | null = null;
let cachedApronSet: PbrTextureSet | null = null;
let cachedInteriorTex: THREE.CanvasTexture | null = null;
let cachedCityFacadeTex: THREE.CanvasTexture | null = null;
let cachedContactShadowTex: THREE.CanvasTexture | null = null;
let cachedHazardTex: THREE.CanvasTexture | null = null;

/**
 * Architectural Rolled & Brushed Structural Steel PBR Kit (Albedo + Normal + Roughness)
 */
export function getSteelPbrMaps(): PbrTextureSet {
  if (cachedSteelSet) return cachedSteelSet;
  const size = 256;
  const rand = makeRng(1985);
  const albedo = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const rowBrush = new Float32Array(size);
  for (let y = 0; y < size; y++) {
    rowBrush[y] = (rand() - 0.5) * 0.12;
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx1 = y * size + x;
      const seamX = x % 128 < 2 ? 1 : 0;
      const seamY = y % 128 < 2 ? 1 : 0;
      const isSeam = seamX || seamY;

      // Subtle corner bolt dimples near panel intersections
      const lx = x % 128;
      const ly = y % 128;
      const boltDist = Math.min(
        Math.hypot(lx - 10, ly - 10),
        Math.hypot(lx - 118, ly - 10),
        Math.hypot(lx - 10, ly - 118),
        Math.hypot(lx - 118, ly - 118),
      );
      const isBolt = boltDist < 3.2;

      const micro = (rand() - 0.5) * 0.035 + (rowBrush[y] ?? 0) * 0.6;
      const h = isSeam ? 0.2 : isBolt ? 0.85 : 0.55 + micro;
      height[idx1] = h;
      rough[idx1] = isSeam ? 0.62 : isBolt ? 0.2 : Math.max(0.18, Math.min(0.46, 0.31 + micro * 1.4));

      const base = isSeam ? 42 : isBolt ? 96 : Math.round(64 + micro * 75);
      const idx4 = idx1 * 4;
      albedo[idx4] = Math.max(0, Math.min(255, base - 4));
      albedo[idx4 + 1] = Math.max(0, Math.min(255, base + 2));
      albedo[idx4 + 2] = Math.max(0, Math.min(255, base + 12));
      albedo[idx4 + 3] = 255;
    }
  }

  cachedSteelSet = {
    map: finalizeDataTexture(albedo, size, THREE.SRGBColorSpace, 1, 2),
    normalMap: heightToNormalDataTexture(height, size, 2.2, 1, 2),
    roughnessMap: scalarToRoughnessDataTexture(rough, size, 1, 2),
  };
  return cachedSteelSet;
}

/**
 * Architectural Board-Formed Concrete PBR Kit (Albedo + Normal + Roughness)
 */
export function getConcretePbrMaps(): PbrTextureSet {
  if (cachedConcreteSet) return cachedConcreteSet;
  const size = 256;
  const rand = makeRng(4219);
  const albedo = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx1 = y * size + x;
      const seamX = x % 64 < 2 ? 1 : 0;
      const seamY = y % 64 < 2 ? 1 : 0;
      const lx = x % 64;
      const ly = y % 64;
      const tieRod = Math.hypot(lx - 32, ly - 32) < 2.6;
      const grain = (rand() - 0.5) * 0.22;

      const h = seamX || seamY ? 0.18 : tieRod ? 0.12 : 0.62 + grain * 0.5;
      height[idx1] = h;
      rough[idx1] = seamX || seamY ? 0.96 : Math.max(0.7, Math.min(0.95, 0.84 + grain * 0.3));

      const shade = seamX || seamY ? 78 : tieRod ? 64 : Math.round(132 + grain * 90);
      const idx4 = idx1 * 4;
      albedo[idx4] = Math.max(0, Math.min(255, shade - 3));
      albedo[idx4 + 1] = Math.max(0, Math.min(255, shade));
      albedo[idx4 + 2] = Math.max(0, Math.min(255, shade + 5));
      albedo[idx4 + 3] = 255;
    }
  }

  cachedConcreteSet = {
    map: finalizeDataTexture(albedo, size, THREE.SRGBColorSpace, 2, 2),
    normalMap: heightToNormalDataTexture(height, size, 2.5, 2, 2),
    roughnessMap: scalarToRoughnessDataTexture(rough, size, 2, 2),
  };
  return cachedConcreteSet;
}

/**
 * Cross-Laminated Timber (CLT) Glulam PBR Kit
 */
export function getTimberPbrMaps(): PbrTextureSet {
  if (cachedTimberSet) return cachedTimberSet;
  const size = 256;
  const rand = makeRng(9187);
  const albedo = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const plankTone = new Float32Array(16);
  for (let p = 0; p < 16; p++) plankTone[p] = (rand() - 0.5) * 24;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx1 = y * size + x;
      const plankIdx = Math.floor(x / 16);
      const isJoint = x % 16 === 0;
      const fiber = Math.sin(x * 0.8 + Math.sin(y * 0.09 + plankIdx) * 2.2) * 0.5 + 0.5;
      const noise = (rand() - 0.5) * 0.1;

      height[idx1] = isJoint ? 0.15 : 0.55 + fiber * 0.2 + noise;
      rough[idx1] = isJoint ? 0.9 : 0.58 + (1 - fiber) * 0.22;

      const tone = (plankTone[plankIdx] ?? 0) + (fiber - 0.5) * 22 + noise * 40;
      const idx4 = idx1 * 4;
      albedo[idx4] = Math.max(0, Math.min(255, Math.round(166 + tone)));
      albedo[idx4 + 1] = Math.max(0, Math.min(255, Math.round(108 + tone * 0.72)));
      albedo[idx4 + 2] = Math.max(0, Math.min(255, Math.round(60 + tone * 0.45)));
      albedo[idx4 + 3] = 255;
    }
  }

  cachedTimberSet = {
    map: finalizeDataTexture(albedo, size, THREE.SRGBColorSpace, 1, 2),
    normalMap: heightToNormalDataTexture(height, size, 2.0, 1, 2),
    roughnessMap: scalarToRoughnessDataTexture(rough, size, 1, 2),
  };
  return cachedTimberSet;
}

/**
 * Unreinforced Masonry Brick PBR Kit
 */
export function getBrickPbrMaps(): PbrTextureSet {
  if (cachedBrickSet) return cachedBrickSet;
  const size = 256;
  const rand = makeRng(3311);
  const albedo = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const rowH = 16;
  const colW = 32;
  const brickShade = new Float32Array(16 * 8);
  for (let i = 0; i < brickShade.length; i++) brickShade[i] = (rand() - 0.5) * 28;

  for (let y = 0; y < size; y++) {
    const r = Math.floor(y / rowH);
    const ly = y % rowH;
    const offset = (r % 2) * (colW * 0.5);
    for (let x = 0; x < size; x++) {
      const idx1 = y * size + x;
      const sx = (x + offset) % size;
      const c = Math.floor(sx / colW);
      const lx = sx % colW;
      const isMortar = ly < 2 || lx < 2;
      const grit = (rand() - 0.5) * 0.14;

      height[idx1] = isMortar ? 0.2 : 0.78 + grit;
      rough[idx1] = isMortar ? 0.96 : Math.max(0.75, Math.min(0.95, 0.85 + grit * 0.4));

      const idx4 = idx1 * 4;
      if (isMortar) {
        const m = Math.round(145 + grit * 40);
        albedo[idx4] = m;
        albedo[idx4 + 1] = m - 4;
        albedo[idx4 + 2] = m - 10;
      } else {
        const b = (brickShade[r * 8 + (c % 8)] ?? 0) + grit * 48;
        albedo[idx4] = Math.max(0, Math.min(255, Math.round(142 + b)));
        albedo[idx4 + 1] = Math.max(0, Math.min(255, Math.round(68 + b * 0.5)));
        albedo[idx4 + 2] = Math.max(0, Math.min(255, Math.round(54 + b * 0.4)));
      }
      albedo[idx4 + 3] = 255;
    }
  }

  cachedBrickSet = {
    map: finalizeDataTexture(albedo, size, THREE.SRGBColorSpace, 2, 2),
    normalMap: heightToNormalDataTexture(height, size, 2.8, 2, 2),
    roughnessMap: scalarToRoughnessDataTexture(rough, size, 2, 2),
  };
  return cachedBrickSet;
}

/**
 * Precision Machined Brushed-Gold Steel Maps for the Taipei-101 TMD Sphere
 */
export function getBrushedGoldPbrMaps(): {
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
} {
  if (cachedGoldSet) return cachedGoldSet;
  const size = 256;
  const rand = makeRng(101);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const band = Math.sin((y / size) * Math.PI * 16);
    const latSeam = y % 32 < 2;
    const rowVar = (rand() - 0.5) * 0.08;
    for (let x = 0; x < size; x++) {
      const idx1 = y * size + x;
      const micro = (rand() - 0.5) * 0.03;
      height[idx1] = latSeam ? 0.15 : 0.6 + band * 0.08 + rowVar + micro;
      rough[idx1] = latSeam ? 0.42 : Math.max(0.12, Math.min(0.32, 0.19 + rowVar * 0.8));
    }
  }

  cachedGoldSet = {
    normalMap: heightToNormalDataTexture(height, size, 1.8, 2, 1),
    roughnessMap: scalarToRoughnessDataTexture(rough, size, 2, 1),
  };
  return cachedGoldSet;
}

/**
 * Weathered Concrete Seismic Testing Apron PBR Kit (1024x1024)
 */
export function getTestingApronPbrMaps(): PbrTextureSet {
  if (cachedApronSet) return cachedApronSet;
  const size = 512;
  const rand = makeRng(7731);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#1b212a';
  ctx.fillRect(0, 0, size, size);

  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const agg = (rand() - 0.5) * 0.24;
      const slabEdge = x % 64 < 2 || y % 64 < 2;
      height[idx] = slabEdge ? 0.2 : 0.6 + agg * 0.45;
      rough[idx] = slabEdge ? 0.94 : Math.max(0.58, Math.min(0.92, 0.78 + agg * 0.4));
    }
  }

  // Subtle concrete aggregate noise
  for (let i = 0; i < 4500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 1 + rand() * 2;
    const v = 22 + Math.round(rand() * 24);
    ctx.fillStyle = `rgba(${v}, ${v + 4}, ${v + 10}, 0.45)`;
    ctx.fillRect(x, y, s, s);
  }

  // Expansion slab joints
  ctx.strokeStyle = 'rgba(7, 10, 15, 0.72)';
  ctx.lineWidth = 2;
  for (let p = 0; p <= size; p += 64) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  // Crisp subtle CAD calibration ticks
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  for (let p = 32; p < size; p += 64) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(18, 18);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  cachedApronSet = {
    map,
    normalMap: heightToNormalDataTexture(height, size, 1.8, 18, 18),
    roughnessMap: scalarToRoughnessDataTexture(rough, size, 18, 18),
  };
  return cachedApronSet;
}

/**
 * Architectural Interior Office/Lab Ceiling Lighting Grid Texture for Interior Floor Glow
 */
export function getInteriorFloorGlowTexture(): THREE.CanvasTexture {
  if (cachedInteriorTex) return cachedInteriorTex;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0c1118';
  ctx.fillRect(0, 0, 256, 256);

  // Recessed perimeter ambient glow + architectural linear troffer light bays
  const grad = ctx.createRadialGradient(128, 128, 28, 128, 128, 132);
  grad.addColorStop(0, 'rgba(255, 224, 178, 0.35)');
  grad.addColorStop(0.65, 'rgba(255, 214, 165, 0.85)');
  grad.addColorStop(1, 'rgba(255, 198, 140, 0.28)');
  ctx.fillStyle = grad;
  ctx.fillRect(16, 16, 224, 224);

  // Linear ceiling luminaire bays avoiding the central concrete elevator core
  ctx.fillStyle = '#fff3dc';
  for (const bx of [28, 210]) {
    for (let by = 28; by <= 200; by += 42) {
      ctx.fillRect(bx, by, 18, 26);
    }
  }
  for (const by of [28, 210]) {
    for (let bx = 62; bx <= 172; bx += 38) {
      ctx.fillRect(bx, by, 24, 16);
    }
  }

  // Dark acoustic ceiling tile grid lines
  ctx.strokeStyle = 'rgba(10, 14, 20, 0.65)';
  ctx.lineWidth = 2;
  for (let p = 0; p <= 256; p += 32) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(256, p);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  cachedInteriorTex = tex;
  return tex;
}

/**
 * High-density distant city window facade texture (for crisp twilight urban context)
 */
export function getCityFacadeTexture(): THREE.CanvasTexture {
  if (cachedCityFacadeTex) return cachedCityFacadeTex;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const rand = makeRng(202604);

  ctx.fillStyle = '#090e17';
  ctx.fillRect(0, 0, 256, 512);

  for (let floor = 0; floor < 48; floor++) {
    const y = floor * 10 + 16;
    const floorLitProb = 0.14 + rand() * 0.28;
    const isWarm = rand() > 0.32;
    for (let col = 0; col < 16; col++) {
      const x = col * 15 + 10;
      if (rand() < floorLitProb) {
        const alpha = 0.35 + rand() * 0.55;
        ctx.fillStyle = isWarm
          ? `rgba(253, 224, 178, ${alpha.toFixed(2)})`
          : `rgba(186, 230, 253, ${(alpha * 0.8).toFixed(2)})`;
        ctx.fillRect(x, y, 9, 4);
      } else {
        ctx.fillStyle = 'rgba(20, 30, 44, 0.7)';
        ctx.fillRect(x, y, 9, 4);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  cachedCityFacadeTex = tex;
  return tex;
}

/**
 * Soft radial ambient occlusion contact shadow plane texture
 */
export function getSoftContactShadowTexture(): THREE.CanvasTexture {
  if (cachedContactShadowTex) return cachedContactShadowTex;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(128, 128, 16, 128, 128, 126);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.82)');
  grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.52)');
  grad.addColorStop(0.8, 'rgba(0, 0, 0, 0.14)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedContactShadowTex = tex;
  return tex;
}

export function createHazardStripeTexture(): THREE.CanvasTexture {
  if (cachedHazardTex) return cachedHazardTex;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#eab308';
  ctx.fillRect(0, 0, 256, 64);

  ctx.fillStyle = '#18181b';
  for (let x = -64; x < 320; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 16, 0);
    ctx.lineTo(x - 16, 64);
    ctx.lineTo(x - 32, 64);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedHazardTex = tex;
  return tex;
}

/**
 * Custom architectural light-former Studio Environment Scene for PMREMGenerator.
 * Gives physical glass curtain walls and brushed-gold TMD crisp linear studio reflections.
 */
export function createStudioEnvironmentScene(): THREE.Scene {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x101928);

  // Broad overhead softbox bands for natural architectural glass & brushed gold reflections
  const overheadMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.0, 2.25, 2.75) });
  for (const z of [-14, 0, 14]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(46, 7.5), overheadMat);
    strip.position.set(0, 24, z);
    strip.rotation.x = Math.PI / 2;
    envScene.add(strip);
  }

  // Broad warm key light-former ribbon (avoids sharp square hotspot on spherical TMD)
  const warmKeyMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.85, 1.4) });
  const warmKey = new THREE.Mesh(new THREE.PlaneGeometry(36, 12), warmKeyMat);
  warmKey.position.set(24, 14, 22);
  warmKey.lookAt(0, 6, 0);
  envScene.add(warmKey);

  // Cool sky/cyan architectural rim band on back-left
  const coolRimMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 1.75, 2.8) });
  const coolRim = new THREE.Mesh(new THREE.PlaneGeometry(34, 16), coolRimMat);
  coolRim.position.set(-26, 13, -18);
  coolRim.lookAt(0, 6, 0);
  envScene.add(coolRim);

  // Warm amber horizon bounce strip
  const amberMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.85, 1.15, 0.65) });
  const amberStrip = new THREE.Mesh(new THREE.PlaneGeometry(44, 5.0), amberMat);
  amberStrip.position.set(16, 4, -26);
  amberStrip.lookAt(0, 4, 0);
  envScene.add(amberStrip);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(60, 60),
    new THREE.MeshBasicMaterial({ color: 0x161f2c }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -4;
  envScene.add(floor);

  return envScene;
}

/**
 * Generates an atmospheric deep twilight studio sky dome with a subtle warm horizon rim
 * so metallic towers, glass facades, and crimson/gold HDR bloom pop cleanly.
 */
export function createAtmosphericSkyDome(): THREE.Mesh {
  const skyGeo = new THREE.SphereGeometry(280, 48, 32);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uZenithColor: { value: new THREE.Color(0x050a14) },
      uMidSkyColor: { value: new THREE.Color(0x0d192c) },
      uHorizonColor: { value: new THREE.Color(0x1f3047) },
      uSunGlowColor: { value: new THREE.Color(0xb8683c) },
      uSunDir: { value: new THREE.Vector3(0.58, 0.16, -0.78).normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenithColor;
      uniform vec3 uMidSkyColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunGlowColor;
      uniform vec3 uSunDir;
      varying vec3 vWorldDir;

      void main() {
        vec3 dir = normalize(vWorldDir + vec3(1e-5));
        float h = clamp(dir.y, -0.1, 1.0);
        vec3 col = mix(uHorizonColor, uMidSkyColor, smoothstep(0.0, 0.22, h));
        col = mix(col, uZenithColor, smoothstep(0.20, 0.78, h));

        float sunAmt = clamp(dot(dir, normalize(uSunDir + vec3(1e-5))), 0.0, 1.0);
        float horizonBand = 1.0 - smoothstep(0.0, 0.36, abs(h));
        float halo = pow(max(0.0001, sunAmt), 5.0) * 0.42 * horizonBand;
        float disc = pow(max(0.0001, sunAmt), 120.0) * 0.35 * horizonBand;
        col += uSunGlowColor * halo + vec3(1.0, 0.85, 0.68) * disc;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(skyGeo, skyMat);
  mesh.frustumCulled = false;
  return mesh;
}
