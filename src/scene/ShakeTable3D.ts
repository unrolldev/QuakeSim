import * as THREE from 'three';
import { AsceLevel } from '../physics/types';
import { createConcreteTexture, createHazardStripeTexture } from './ProceduralMaterials';

interface ActuatorAssembly {
  side: -1 | 1;
  zOffset: number;
  outerX: number;
  rodMesh: THREE.Mesh;
}

/**
 * Real-world heavy industrial hydraulic seismic shake-table assembly
 * featuring precast concrete reaction walls, safety hazard curbing,
 * bolted steel platen, telescoping servo actuators, and status beacons.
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
    const concreteTex = createConcreteTexture('#4b535e', 22);
    concreteTex.repeat.set(3, 1);
    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0x9aa3ad,
      map: concreteTex,
      roughness: 0.88,
      metalness: 0.05,
    });

    const steelPitMat = new THREE.MeshStandardMaterial({
      color: 0x1b222c,
      roughness: 0.55,
      metalness: 0.75,
    });

    const hazardTex = createHazardStripeTexture();
    hazardTex.repeat.set(6, 1);
    const hazardMat = new THREE.MeshStandardMaterial({
      map: hazardTex,
      roughness: 0.65,
      metalness: 0.1,
    });

    // 1. Concrete reaction pit & recessed steel foundation
    const pitBase = new THREE.Mesh(new THREE.BoxGeometry(15.6, 0.5, 12.2), steelPitMat);
    pitBase.position.y = -0.25;
    pitBase.receiveShadow = true;
    this.group.add(pitBase);

    const wallSideGeo = new THREE.BoxGeometry(0.75, 0.92, 12.2);
    const leftWall = new THREE.Mesh(wallSideGeo, concreteMat);
    leftWall.position.set(-this.pitHalfWidth, 0.44, 0);
    leftWall.castShadow = true;
    leftWall.receiveShadow = true;

    const rightWall = new THREE.Mesh(wallSideGeo, concreteMat);
    rightWall.position.set(this.pitHalfWidth, 0.44, 0);
    rightWall.castShadow = true;
    rightWall.receiveShadow = true;

    const wallFrontGeo = new THREE.BoxGeometry(15.6, 0.42, 0.65);
    const frontWall = new THREE.Mesh(wallFrontGeo, concreteMat);
    frontWall.position.set(0, 0.21, 5.75);
    frontWall.receiveShadow = true;

    const backWall = new THREE.Mesh(wallFrontGeo, concreteMat);
    backWall.position.set(0, 0.21, -5.75);
    backWall.receiveShadow = true;

    // Yellow/black safety hazard curbs along left and right reaction walls
    const curbGeo = new THREE.BoxGeometry(0.24, 0.08, 12.22);
    const curbL = new THREE.Mesh(curbGeo, hazardMat);
    curbL.position.set(-this.pitHalfWidth, 0.92, 0);
    const curbR = new THREE.Mesh(curbGeo, hazardMat);
    curbR.position.set(this.pitHalfWidth, 0.92, 0);

    this.group.add(leftWall, rightWall, frontWall, backWall, curbL, curbR);

    // Precision displacement ruler & identification plaque along front pit lip
    const rulerTex = this.createRulerTexture(labelText, accentColorHex);
    const rulerMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(11.6, 0.78),
      new THREE.MeshStandardMaterial({
        map: rulerTex,
        roughness: 0.5,
        metalness: 0.2,
      }),
    );
    rulerMesh.rotation.x = -Math.PI / 2;
    rulerMesh.position.set(0, 0.43, 5.75);
    this.group.add(rulerMesh);

    // 2. Moving Heavy-Steel Bolted Shake Platen
    const platenTex = this.createPlatenGridTexture();
    const platenMat = new THREE.MeshStandardMaterial({
      color: 0x4b5563,
      map: platenTex,
      roughness: 0.42,
      metalness: 0.78,
    });
    const platenMesh = new THREE.Mesh(new THREE.BoxGeometry(10.0, 0.54, 10.0), platenMat);
    platenMesh.position.y = 0.52;
    platenMesh.castShadow = true;
    platenMesh.receiveShadow = true;
    this.platenGroup.add(platenMesh);

    // Industrial steel edge trim & subtle corner status beacon blocks
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x1f2937,
      roughness: 0.45,
      metalness: 0.85,
    });
    const trimF = new THREE.Mesh(new THREE.BoxGeometry(10.12, 0.14, 0.12), trimMat);
    trimF.position.set(0, 0.72, 5.02);
    const trimB = trimF.clone();
    trimB.position.z = -5.02;
    this.platenGroup.add(trimF, trimB);

    this.ledMat = new THREE.MeshStandardMaterial({
      color: accentColorHex,
      emissive: accentColorHex,
      emissiveIntensity: 0.75,
      roughness: 0.25,
      metalness: 0.2,
    });
    for (const sx of [-4.7, 4.7]) {
      const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.1, 0.16), this.ledMat);
      beacon.position.set(sx, 0.74, 5.05);
      this.platenGroup.add(beacon);
    }

    // Precision mechanical dial pointer on front platen edge
    const pointer = new THREE.Mesh(
      new THREE.ConeGeometry(0.14, 0.34, 4),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.8, roughness: 0.2 }),
    );
    pointer.rotation.x = Math.PI / 2;
    pointer.position.set(0, 0.52, 5.18);
    this.platenGroup.add(pointer);

    this.group.add(this.platenGroup);

    // 3. Four Heavy Industrial Servo-Hydraulic Actuators
    const barrelMat = new THREE.MeshStandardMaterial({
      color: 0x2a4365,
      roughness: 0.38,
      metalness: 0.75,
    });
    const rodMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.08,
      metalness: 0.98,
    });
    const manifoldMat = new THREE.MeshStandardMaterial({
      color: 0xb45309,
      roughness: 0.35,
      metalness: 0.82,
    });

    const zPositions = [-2.7, 2.7];
    for (const side of [-1, 1] as const) {
      for (const z of zPositions) {
        const barrelLen = 1.7;
        const barrel = new THREE.Mesh(
          new THREE.CylinderGeometry(0.26, 0.26, barrelLen, 18),
          barrelMat,
        );
        barrel.rotation.z = Math.PI / 2;
        const outerX = side * (this.pitHalfWidth - 0.9);
        barrel.position.set(outerX, 0.52, z);
        barrel.castShadow = true;
        this.group.add(barrel);

        const manifold = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 0.42), manifoldMat);
        manifold.position.set(outerX + side * 0.45, 0.72, z);
        this.group.add(manifold);

        const rodMesh = new THREE.Mesh(
          new THREE.CylinderGeometry(0.115, 0.115, 1.0, 16),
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
        });
      }
    }

    // 4. Subtle seismic pulse indicator ring on pit perimeter
    this.pulseRingMat = new THREE.MeshBasicMaterial({
      color: accentColorHex,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.pulseRingMesh = new THREE.Mesh(new THREE.RingGeometry(8.1, 8.35, 48), this.pulseRingMat);
    this.pulseRingMesh.rotation.x = -Math.PI / 2;
    this.pulseRingMesh.position.y = 0.03;
    this.group.add(this.pulseRingMesh);
  }

  public getPlatenSurfaceY(): number {
    return 0.79;
  }

  public update(
    visualGroundDispX: number,
    groundAccelG: number,
    asceLevel: AsceLevel,
    dt: number,
  ): void {
    this.platenGroup.position.x = visualGroundDispX;

    for (let i = 0; i < this.actuators.length; i++) {
      const act = this.actuators[i]!;
      const platenAnchorX = visualGroundDispX + act.side * this.platenHalfWidth;
      const span = Math.max(0.25, Math.abs(act.outerX - platenAnchorX));
      act.rodMesh.position.x = 0.5 * (act.outerX + platenAnchorX);
      act.rodMesh.scale.set(1, span, 1);
    }

    let ledHex = 0x10b981;
    let emissiveInt = 0.7;
    if (asceLevel === 'LS') {
      ledHex = 0xf59e0b;
      emissiveInt = 1.05;
    } else if (asceLevel === 'CP' || asceLevel === 'COLLAPSE') {
      ledHex = 0xef4444;
      emissiveInt = 1.55;
    }
    this.ledMat.color.setHex(ledHex);
    this.ledMat.emissive.setHex(ledHex);
    this.ledMat.emissiveIntensity = emissiveInt;

    const intensity = Math.min(1.0, Math.abs(groundAccelG) / 0.28);
    this.pulsePhase = (this.pulsePhase + dt * (0.85 + intensity * 1.6)) % 1.0;
    const scale = 1.0 + this.pulsePhase * 0.36;
    this.pulseRingMesh.scale.set(scale, scale, 1);
    this.pulseRingMat.opacity = intensity * (1 - this.pulsePhase) * 0.22;
    this.pulseRingMat.color.setHex(asceLevel === 'COLLAPSE' ? 0xef4444 : 0x38bdf8);
  }

  private createPlatenGridTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#333b48';
    ctx.fillRect(0, 0, 512, 512);

    ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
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

    ctx.fillStyle = 'rgba(203, 213, 225, 0.55)';
    for (let x = step / 2; x < 512; x += step) {
      for (let y = step / 2; y < 512; y += step) {
        ctx.beginPath();
        ctx.arc(x, y, 3.5, 0, Math.PI * 2);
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

    ctx.fillStyle = '#141a23';
    ctx.fillRect(0, 0, 1024, 96);

    const accent = `#${accentHex.toString(16).padStart(6, '0')}`;
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 40; i++) {
      const x = 64 + (i / 40) * 896;
      const isMajor = i % 5 === 0;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, isMajor ? 26 : 13);
      ctx.stroke();
    }

    ctx.fillStyle = accent;
    ctx.font = 'bold 24px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(labelText, 512, 66);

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
