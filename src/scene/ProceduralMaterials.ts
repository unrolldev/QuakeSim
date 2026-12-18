import * as THREE from 'three';

/**
 * Generates crisp procedural CanvasTextures (concrete, brushed metal, asphalt yard,
 * CLT wood, masonry brick, hazard curb stripes, and architectural window facade)
 * without external image network dependencies.
 */
export function createConcreteTexture(baseHex = '#525b66', contrast = 18): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);

  const img = ctx.getImageData(0, 0, 256, 256);
  const data = img.data;
  let seed = 4219;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < data.length; i += 4) {
    const n = (rand() - 0.5) * contrast;
    data[i] = Math.max(0, Math.min(255, data[i]! + n));
    data[i + 1] = Math.max(0, Math.min(255, data[i + 1]! + n));
    data[i + 2] = Math.max(0, Math.min(255, data[i + 2]! + n));
  }
  ctx.putImageData(img, 0, 0);

  // Subtle formwork panel seams
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.24)';
  ctx.lineWidth = 2;
  for (let p = 0; p < 256; p += 64) {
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
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createTimberTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#9c6639';
  ctx.fillRect(0, 0, 256, 256);

  let seed = 9187;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Vertical glulam wood grain planks
  for (let x = 0; x < 256; x += 16) {
    const shade = Math.round((rand() - 0.5) * 18);
    ctx.fillStyle = `rgb(${156 + shade}, ${102 + Math.round(shade * 0.7)}, ${57 + Math.round(shade * 0.4)})`;
    ctx.fillRect(x, 0, 15, 256);
    ctx.strokeStyle = 'rgba(65, 36, 15, 0.25)';
    ctx.lineWidth = 1;
    for (let g = 0; g < 6; g++) {
      const gx = x + rand() * 14;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx + (rand() - 0.5) * 3, 256);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createBrickTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#948d84'; // mortar
  ctx.fillRect(0, 0, 256, 256);

  let seed = 3311;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const rows = 16;
  const cols = 8;
  const rowH = 256 / rows;
  const colW = 256 / cols;

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (colW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const shade = Math.round((rand() - 0.5) * 26);
      ctx.fillStyle = `rgb(${138 + shade}, ${66 + Math.round(shade * 0.5)}, ${54 + Math.round(shade * 0.4)})`;
      ctx.fillRect(c * colW + offset + 1.5, r * rowH + 1.5, colW - 3, rowH - 3);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createHazardStripeTexture(): THREE.CanvasTexture {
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
  return tex;
}

export function createTestingYardGroundTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;

  // Realistic weathered outdoor concrete testing apron
  ctx.fillStyle = '#252b34';
  ctx.fillRect(0, 0, 1024, 1024);

  let seed = 7731;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Subtle aggregate speckles & concrete wear variation
  for (let i = 0; i < 6000; i++) {
    const x = rand() * 1024;
    const y = rand() * 1024;
    const s = 1 + rand() * 2.5;
    const v = 30 + Math.round(rand() * 26);
    ctx.fillStyle = `rgba(${v}, ${v + 4}, ${v + 10}, 0.35)`;
    ctx.fillRect(x, y, s, s);
  }

  // Concrete expansion slab joints
  ctx.strokeStyle = 'rgba(10, 14, 20, 0.45)';
  ctx.lineWidth = 2;
  const step = 128;
  for (let p = 0; p <= 1024; p += step) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, 1024);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(1024, p);
    ctx.stroke();
  }

  // Subtle light-gray measurement lines
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.08)';
  ctx.lineWidth = 1;
  for (let p = 64; p < 1024; p += step) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, 1024);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(1024, p);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Generates an atmospheric golden-hour / civil-twilight architectural sky dome
 * so buildings sit in a tangible real-world outdoor seismic proving ground.
 */
export function createAtmosphericSkyDome(): THREE.Mesh {
  const skyGeo = new THREE.SphereGeometry(260, 48, 32);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uZenithColor: { value: new THREE.Color(0x0b1628) },
      uMidSkyColor: { value: new THREE.Color(0x1f3652) },
      uHorizonColor: { value: new THREE.Color(0x475c74) },
      uSunGlowColor: { value: new THREE.Color(0xd98a5b) },
      uSunDir: { value: new THREE.Vector3(0.55, 0.24, -0.78).normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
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
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, -0.1, 1.0);
        vec3 col = mix(uHorizonColor, uMidSkyColor, smoothstep(0.0, 0.24, h));
        col = mix(col, uZenithColor, smoothstep(0.22, 0.78, h));

        // Low golden-hour sun scattering halo near horizon
        float sunAmt = max(dot(dir, uSunDir), 0.0);
        float horizonBand = 1.0 - smoothstep(0.0, 0.42, abs(h));
        col += uSunGlowColor * pow(sunAmt, 6.0) * 0.45 * horizonBand;
        col += vec3(1.0, 0.88, 0.72) * pow(sunAmt, 96.0) * 0.55;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  return new THREE.Mesh(skyGeo, skyMat);
}
