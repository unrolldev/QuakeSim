import * as THREE from 'three';
import { AsceLevel } from '../physics/types';

interface ActuatorAssembly {
  side: -1 | 1; // -1 = left side of platen, +1 = right side
  zOffset: number;
  outerX: number;
  rodMesh: THREE.Mesh;
  baseRodLength: number;
}

/**
 * Heavy-steel hydraulic seismic shake-table assembly with telescoping chrome
 * actuator pistons, precision displacement ruler, and shockwave pulse ring.
 */
export class ShakeTable3D {
  public readonly group = new THREE.Group();
  public readonly platenGroup = new THREE.Group();

  private ledMat: THREE.MeshStandardMaterial;
  private pulseRingMesh: THREE.Mesh;
  private pulseRingMat: THREE.MeshBasicMaterial;
  private pulsePhase = 0;

  private actuators: ActuatorAssembly[] = [];
  private platenHalfWidth = 5.0;
  private pitHalfWidth = 7.4;

  constructor(labelText: string, accentColorHex: number) {
    // 1. Fixed outer hydraulic pit housing
    const pitMat = new THREE.MeshStandardMaterial({
      color: 0x0b1120,
      roughness: 0.55,
      metalness: 0.72,
    });
    const pitRimMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.4,
      metalness: 0.85,
    });

    const pitBase = new THREE.Mesh(new THREE.BoxGeometry(15.2, 0.5, 11.8), pitMat);
    pitBase.position.y = -0.25;
    pitBase.receiveShadow = true;
    this.group.add(pitBase);

    // Pit side containment walls (front, back, left, right)
    const wallSideGeo = new THREE.BoxGeometry(0.65, 0.9, 11.8);
    const leftWall = new THREE.Mesh(wallSideGeo, pitRimMat);
    leftWall.position.set(-this.pitHalfWidth, 0.42, 0);
    leftWall.castShadow = true;
    leftWall.receiveShadow = true;

    const rightWall = new THREE.Mesh(wallSideGeo, pitRimMat);
    rightWall.position.set(this.pitHalfWidth, 0.42, 0);
    rightWall.castShadow = true;
    rightWall.receiveShadow = true;

    const wallFrontGeo = new THREE.BoxGeometry(15.4, 0.45, 0.55);
    const frontWall = new THREE.Mesh(wallFrontGeo, pitRimMat);
    frontWall.position.set(0, 0.2, 5.65);
    frontWall.receiveShadow = true;

    const backWall = new THREE.Mesh(wallFrontGeo, pitRimMat);
    backWall.position.set(0, 0.2, -5.65);
    backWall.receiveShadow = true;

    this.group.add(leftWall, rightWall, frontWall, backWall);

    // Precision displacement ruler strip on front pit lip
    const rulerTex = this.createRulerTexture(labelText, accentColorHex);
    const rulerMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(11.6, 0.85),
      new THREE.MeshBasicMaterial({ map: rulerTex, transparent: true }),
    );
    rulerMesh.rotation.x = -Math.PI / 2;
    rulerMesh.position.set(0, 0.44, 5.68);
    this.group.add(rulerMesh);

    // 2. Moving steel shake platen
    const platenTex = this.createPlatenGridTexture();
    const platenMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      map: platenTex,
      roughness: 0.35,
      metalness: 0.82,
    });
    const platenMesh = new THREE.Mesh(new THREE.BoxGeometry(10.0, 0.52, 10.0), platenMat);
    platenMesh.position.y = 0.52;
    platenMesh.castShadow = true;
    platenMesh.receiveShadow = true;
    this.platenGroup.add(platenMesh);

    // Perimeter glowing status LED bar around platen edge
    this.ledMat = new THREE.MeshStandardMaterial({
      color: accentColorHex,
      emissive: accentColorHex,
      emissiveIntensity: 1.1,
      roughness: 0.2,
      metalness: 0.2,
    });
    const ledFront = new THREE.Mesh(new THREE.BoxGeometry(10.08, 0.08, 0.08), this.ledMat);
    ledFront.position.set(0, 0.72, 5.02);
    const ledBack = ledFront.clone();
    ledBack.position.z = -5.02;
    const ledLeft = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 10.08), this.ledMat);
    ledLeft.position.set(-5.02, 0.72, 0);
    const ledRight = ledLeft.clone();
    ledRight.position.x = 5.02;
    this.platenGroup.add(ledFront, ledBack, ledLeft, ledRight);

    // Center displacement needle on front edge of moving platen
    const pointerMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: accentColorHex,
      emissiveIntensity: 0.8,
    });
    const pointer = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.34, 4), pointerMat);
    pointer.rotation.x = Math.PI / 2;
    pointer.position.set(0, 0.52, 5.18);
    this.platenGroup.add(pointer);

    this.group.add(this.platenGroup);

    // 3. Four Hydraulic Actuator Pistons (2 left, 2 right)
    const barrelMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.35,
      metalness: 0.85,
    });
    const rodMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.12,
      metalness: 0.96,
    });
    const collarMat = new THREE.MeshStandardMaterial({
      color: accentColorHex,
      roughness: 0.3,
      metalness: 0.7,
    });

    const zPositions = [-2.6, 2.6];
    for (const side of [-1, 1] as const) {
      for (const z of zPositions) {
        const barrelLen = 1.65;
        const barrel = new THREE.Mesh(
          new THREE.CylinderGeometry(0.24, 0.24, barrelLen, 16),
          barrelMat,
        );
        barrel.rotation.z = Math.PI / 2;
        const outerX = side * (this.pitHalfWidth - 0.85);
        barrel.position.set(outerX, 0.52, z);
        barrel.castShadow = true;
        this.group.add(barrel);

        const collar = new THREE.Mesh(
          new THREE.CylinderGeometry(0.28, 0.28, 0.16, 16),
          collarMat,
        );
        collar.rotation.z = Math.PI / 2;
        collar.position.set(outerX - side * (barrelLen * 0.5), 0.52, z);
        this.group.add(collar);

        // Chrome inner rod spans between barrel collar and platen side wall
        const baseRodLength = Math.abs(outerX - side * this.platenHalfWidth);
        const rodMesh = new THREE.Mesh(
          new THREE.CylinderGeometry(0.12, 0.12, 1.0, 14),
          rodMat,
        );
        rodMesh.rotation.z = Math.PI / 2;
        rodMesh.position.set(side * 6.0, 0.52, z);
        rodMesh.castShadow = true;
        this.group.add(rodMesh);

        this.actuators.push({
          side,
          zOffset: z,
          outerX,
          rodMesh,
          baseRodLength,
        });
      }
    }

    // 4. Ground shockwave ring around pit
    this.pulseRingMat = new THREE.MeshBasicMaterial({
      color: accentColorHex,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.pulseRingMesh = new THREE.Mesh(
      new THREE.RingGeometry(7.8, 8.25, 48),
      this.pulseRingMat,
    );
    this.pulseRingMesh.rotation.x = -Math.PI / 2;
    this.pulseRingMesh.position.y = 0.04;
    this.group.add(this.pulseRingMesh);
  }

  public getPlatenSurfaceY(): number {
    return 0.78;
  }

  public update(
    visualGroundDispX: number,
    groundAccelG: number,
    asceLevel: AsceLevel,
    dt: number,
  ): void {
    this.platenGroup.position.x = visualGroundDispX;

    // Update hydraulic piston rods so they bridge platen edge to outer actuator barrel cleanly
    for (let i = 0; i < this.actuators.length; i++) {
      const act = this.actuators[i]!;
      const platenAnchorX = visualGroundDispX + act.side * this.platenHalfWidth;
      const outerAnchorX = act.outerX;
      const span = Math.max(0.25, Math.abs(outerAnchorX - platenAnchorX));
      const midX = 0.5 * (outerAnchorX + platenAnchorX);
      act.rodMesh.position.x = midX;
      act.rodMesh.scale.set(1, span, 1);
    }

    // Update LED trim color to match ASCE structural health
    let ledHex = 0x22d3ee;
    let emissiveInt = 1.05;
    if (asceLevel === 'IO') {
      ledHex = 0x10b981;
    } else if (asceLevel === 'LS') {
      ledHex = 0xf59e0b;
      emissiveInt = 1.25;
    } else if (asceLevel === 'CP' || asceLevel === 'COLLAPSE') {
      ledHex = 0xef4444;
      emissiveInt = 1.75;
    }
    this.ledMat.color.setHex(ledHex);
    this.ledMat.emissive.setHex(ledHex);
    this.ledMat.emissiveIntensity = emissiveInt;

    // Shockwave pulse animation driven by instantaneous PGA
    const intensity = Math.min(1.0, Math.abs(groundAccelG) / 0.28);
    this.pulsePhase = (this.pulsePhase + dt * (0.85 + intensity * 1.6)) % 1.0;
    const scale = 1.0 + this.pulsePhase * 0.45;
    this.pulseRingMesh.scale.set(scale, scale, 1);
    this.pulseRingMat.opacity = intensity * (1 - this.pulsePhase) * 0.35;
    this.pulseRingMat.color.setHex(asceLevel === 'COLLAPSE' ? 0xef4444 : 0x38bdf8);
  }

  private createPlatenGridTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#1f2937';
    ctx.fillRect(0, 0, 512, 512);

    // Subtle brushed steel cross-grid and anchor bolts
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.lineWidth = 2;
    const step = 64;
    for (let x = 0; x <= 512; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 512);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, x);
      ctx.lineTo(512, x);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(203, 213, 225, 0.45)';
    for (let x = step / 2; x < 512; x += step) {
      for (let y = step / 2; y < 512; y += step) {
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private createRulerTexture(labelText: string, accentHex: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 96;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#090f1d';
    ctx.fillRect(0, 0, 1024, 96);

    const accent = `#${accentHex.toString(16).padStart(6, '0')}`;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 40; i++) {
      const x = 64 + (i / 40) * 896;
      const isMajor = i % 5 === 0;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, isMajor ? 28 : 14);
      ctx.stroke();
    }

    ctx.fillStyle = accent;
    ctx.font = 'bold 26px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(labelText, 512, 68);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  public dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      }
    });
  }
}
