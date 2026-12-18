import * as THREE from 'three';

interface ParticlePoolData {
  count: number;
  active: Uint8Array;
  pos: Float32Array;
  vel: Float32Array;
  life: Float32Array;
  maxLife: Float32Array;
  size: Float32Array;
  cursor: number;
}

/**
 * High-performance pre-allocated InstancedMesh particle system rendering
 * molten structural yield sparks and concrete/debris dust plumes.
 */
export class ParticleSystem3D {
  public readonly group = new THREE.Group();

  private sparkMesh: THREE.InstancedMesh;
  private dustMesh: THREE.InstancedMesh;
  private sparks: ParticlePoolData;
  private dust: ParticlePoolData;

  private readonly dummy = new THREE.Object3D();
  private readonly colorTmp = new THREE.Color();

  constructor(maxSparks = 360, maxDust = 220) {
    this.sparks = this.createPool(maxSparks);
    this.dust = this.createPool(maxDust);

    const sparkGeo = new THREE.BoxGeometry(0.09, 0.09, 0.24);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, maxSparks);
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkMesh.frustumCulled = false;

    const dustGeo = new THREE.IcosahedronGeometry(0.28, 0);
    const dustMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.95,
      metalness: 0.0,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.dustMesh = new THREE.InstancedMesh(dustGeo, dustMat, maxDust);
    this.dustMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dustMesh.frustumCulled = false;

    // Initialize all instances to zero scale
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < maxSparks; i++) {
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
      this.sparkMesh.setColorAt(i, this.colorTmp.setHex(0xff8800));
    }
    for (let i = 0; i < maxDust; i++) {
      this.dustMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    this.dustMesh.instanceMatrix.needsUpdate = true;

    this.group.add(this.sparkMesh, this.dustMesh);
  }

  private createPool(count: number): ParticlePoolData {
    return {
      count,
      active: new Uint8Array(count),
      pos: new Float32Array(count * 3),
      vel: new Float32Array(count * 3),
      life: new Float32Array(count),
      maxLife: new Float32Array(count),
      size: new Float32Array(count),
      cursor: 0,
    };
  }

  public emitFailureBurst(
    worldX: number,
    worldY: number,
    worldZ: number,
    severity: number,
  ): void {
    const sparkCount = Math.min(8, Math.max(1, Math.round(severity * 5)));
    for (let k = 0; k < sparkCount; k++) {
      const idx = this.sparks.cursor;
      this.sparks.cursor = (idx + 1) % this.sparks.count;
      const p3 = idx * 3;
      this.sparks.active[idx] = 1;
      this.sparks.pos[p3] = worldX + (Math.random() - 0.5) * 5.8;
      this.sparks.pos[p3 + 1] = worldY + (Math.random() - 0.5) * 1.4;
      this.sparks.pos[p3 + 2] = worldZ + (Math.random() - 0.5) * 5.8;

      const angle = Math.random() * Math.PI * 2;
      const speed = (2.5 + Math.random() * 5.5) * Math.min(1.6, severity);
      this.sparks.vel[p3] = Math.cos(angle) * speed;
      this.sparks.vel[p3 + 1] = 1.5 + Math.random() * 4.5;
      this.sparks.vel[p3 + 2] = Math.sin(angle) * speed;

      this.sparks.life[idx] = 0;
      this.sparks.maxLife[idx] = 0.45 + Math.random() * 0.65;
      this.sparks.size[idx] = 0.8 + Math.random() * 0.9;
    }

    if (Math.random() < 0.65) {
      const dustCount = Math.min(3, Math.max(1, Math.round(severity * 2)));
      for (let k = 0; k < dustCount; k++) {
        const idx = this.dust.cursor;
        this.dust.cursor = (idx + 1) % this.dust.count;
        const p3 = idx * 3;
        this.dust.active[idx] = 1;
        this.dust.pos[p3] = worldX + (Math.random() - 0.5) * 6.4;
        this.dust.pos[p3 + 1] = worldY + (Math.random() - 0.5) * 1.6;
        this.dust.pos[p3 + 2] = worldZ + (Math.random() - 0.5) * 6.4;

        this.dust.vel[p3] = (Math.random() - 0.5) * 2.2;
        this.dust.vel[p3 + 1] = 0.3 + Math.random() * 1.1;
        this.dust.vel[p3 + 2] = (Math.random() - 0.5) * 2.2;

        this.dust.life[idx] = 0;
        this.dust.maxLife[idx] = 1.2 + Math.random() * 1.1;
        this.dust.size[idx] = 0.9 + Math.random() * 1.5;
      }
    }
  }

  public clear(): void {
    this.sparks.active.fill(0);
    this.dust.active.fill(0);
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.sparks.count; i++) {
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
    }
    for (let i = 0; i < this.dust.count; i++) {
      this.dustMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    this.dustMesh.instanceMatrix.needsUpdate = true;
  }

  public update(dt: number): void {
    const clampedDt = Math.min(0.05, dt);

    // Update sparks
    let sparksDirty = false;
    for (let i = 0; i < this.sparks.count; i++) {
      if (!this.sparks.active[i]) continue;
      sparksDirty = true;
      const life = this.sparks.life[i]! + clampedDt;
      const maxLife = this.sparks.maxLife[i]!;
      if (life >= maxLife) {
        this.sparks.active[i] = 0;
        this.dummy.scale.setScalar(0);
        this.dummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      this.sparks.life[i] = life;
      const p3 = i * 3;
      this.sparks.vel[p3 + 1]! -= 12.0 * clampedDt; // Gravity
      this.sparks.pos[p3]! += this.sparks.vel[p3]! * clampedDt;
      this.sparks.pos[p3 + 1]! += this.sparks.vel[p3 + 1]! * clampedDt;
      this.sparks.pos[p3 + 2]! += this.sparks.vel[p3 + 2]! * clampedDt;

      // Floor bounce
      if (this.sparks.pos[p3 + 1]! < 0.08) {
        this.sparks.pos[p3 + 1] = 0.08;
        this.sparks.vel[p3 + 1]! *= -0.45;
        this.sparks.vel[p3]! *= 0.7;
        this.sparks.vel[p3 + 2]! *= 0.7;
      }

      const t = life / maxLife;
      const scale = this.sparks.size[i]! * (1 - t);
      this.dummy.position.set(
        this.sparks.pos[p3]!,
        this.sparks.pos[p3 + 1]!,
        this.sparks.pos[p3 + 2]!,
      );
      this.dummy.lookAt(
        this.sparks.pos[p3]! + this.sparks.vel[p3]!,
        this.sparks.pos[p3 + 1]! + this.sparks.vel[p3 + 1]!,
        this.sparks.pos[p3 + 2]! + this.sparks.vel[p3 + 2]!,
      );
      this.dummy.scale.set(scale, scale, scale * 1.8);
      this.dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);

      // Molten white -> amber -> crimson
      if (t < 0.35) {
        this.colorTmp.setHex(0xfff3b0).lerp(new THREE.Color(0xff7b00), t / 0.35);
      } else {
        this.colorTmp.setHex(0xff7b00).lerp(new THREE.Color(0xdc2626), (t - 0.35) / 0.65);
      }
      this.sparkMesh.setColorAt(i, this.colorTmp);
    }
    if (sparksDirty) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    }

    // Update concrete dust
    let dustDirty = false;
    for (let i = 0; i < this.dust.count; i++) {
      if (!this.dust.active[i]) continue;
      dustDirty = true;
      const life = this.dust.life[i]! + clampedDt;
      const maxLife = this.dust.maxLife[i]!;
      if (life >= maxLife) {
        this.dust.active[i] = 0;
        this.dummy.scale.setScalar(0);
        this.dummy.updateMatrix();
        this.dustMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      this.dust.life[i] = life;
      const p3 = i * 3;
      this.dust.vel[p3]! *= 0.97;
      this.dust.vel[p3 + 1]! -= 0.45 * clampedDt;
      this.dust.vel[p3 + 2]! *= 0.97;

      this.dust.pos[p3]! += this.dust.vel[p3]! * clampedDt;
      this.dust.pos[p3 + 1]! = Math.max(0.2, this.dust.pos[p3 + 1]! + this.dust.vel[p3 + 1]! * clampedDt);
      this.dust.pos[p3 + 2]! += this.dust.vel[p3 + 2]! * clampedDt;

      const t = life / maxLife;
      const expand = t < 0.25 ? t / 0.25 : 1 - (t - 0.25) / 0.75;
      const scale = this.dust.size[i]! * (0.4 + 1.2 * t) * Math.max(0, expand);

      this.dummy.position.set(
        this.dust.pos[p3]!,
        this.dust.pos[p3 + 1]!,
        this.dust.pos[p3 + 2]!,
      );
      this.dummy.rotation.set(life * 0.9, life * 1.1, 0);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.dustMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (dustDirty) {
      this.dustMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.sparkMesh.geometry.dispose();
    (this.sparkMesh.material as THREE.Material).dispose();
    this.dustMesh.geometry.dispose();
    (this.dustMesh.material as THREE.Material).dispose();
  }
}
