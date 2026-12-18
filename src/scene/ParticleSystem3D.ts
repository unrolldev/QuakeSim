import * as THREE from 'three';
import {
  createDebrisChunkGeometry,
  createSeededRng,
  createShardGeometry,
  createInstancedDustMaterial,
  type DepthSharedUniforms,
  type VfxTextureAtlas,
} from '../vfx';

interface ParticlePoolData {
  count: number;
  active: Uint8Array;
  pos: Float32Array;
  vel: Float32Array;
  rot: Float32Array;
  life: Float32Array;
  maxLife: Float32Array;
  size: Float32Array;
  cursor: number;
}

/**
 * Deterministic, zero-allocation GPU InstancedMesh particle system rendering:
 *  1) HDR molten yield sparks (triggering selective UnrealBloom)
 *  2) Depth-softened billowing concrete dust plumes (via smoke atlas + DepthTexture)
 *  3) Tumbling flat-shaded concrete spall debris chunks
 */
export class ParticleSystem3D {
  public readonly group = new THREE.Group();

  private sparkMesh: THREE.InstancedMesh;
  private dustMesh: THREE.InstancedMesh;
  private debrisMesh: THREE.InstancedMesh;

  private sparks: ParticlePoolData;
  private dust: ParticlePoolData;
  private debris: ParticlePoolData;

  private rng = createSeededRng(42069);

  private readonly dummy = new THREE.Object3D();
  private readonly colorTmp = new THREE.Color();
  private readonly colorHot = new THREE.Color(0xfff4d2);
  private readonly colorMid = new THREE.Color(0xff7b14);
  private readonly colorEnd = new THREE.Color(0xdc2626);
  private readonly lookTarget = new THREE.Vector3();

  constructor(
    atlas: VfxTextureAtlas,
    depthShared?: DepthSharedUniforms | null,
    maxSparks = 320,
    maxDust = 180,
    maxDebris = 120,
  ) {
    this.sparks = this.createPool(maxSparks);
    this.dust = this.createPool(maxDust);
    this.debris = this.createPool(maxDebris);

    // 1. Velocity-aligned HDR Spark Shards (glows cleanly under selective UnrealBloom > 1.06)
    const sparkGeo = createShardGeometry();
    sparkGeo.rotateX(Math.PI / 2);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, maxSparks);
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkMesh.frustumCulled = false;

    // 2. Depth-Softened Camera-Facing Billboards for Concrete Dust Plumes
    const dustGeo = new THREE.PlaneGeometry(1.85, 1.85);
    const dustMat = createInstancedDustMaterial(atlas.smokePuff, depthShared);
    dustMat.uniforms.uColorShadow!.value.setHex(0x475569);
    dustMat.uniforms.uColorLit!.value.setHex(0xdbe3ed);
    dustMat.uniforms.uSoftRange!.value = 0.65;
    this.dustMesh = new THREE.InstancedMesh(dustGeo, dustMat, maxDust);
    this.dustMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dustMesh.frustumCulled = false;

    // 3. Tumbling Angular Concrete Spall Debris Shards
    const debrisGeo = createDebrisChunkGeometry();
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0x6b7480,
      roughness: 0.9,
      metalness: 0.06,
    });
    this.debrisMesh = new THREE.InstancedMesh(debrisGeo, debrisMat, maxDebris);
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debrisMesh.castShadow = true;
    this.debrisMesh.frustumCulled = false;

    // Initialize all instances hidden at zero scale
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < maxSparks; i++) {
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
      this.sparkMesh.setColorAt(i, this.colorTmp.setHex(0xff9900));
    }
    for (let i = 0; i < maxDust; i++) {
      this.dustMesh.setMatrixAt(i, this.dummy.matrix);
      this.dustMesh.setColorAt(i, this.colorTmp.setRGB(0, 0, 0));
    }
    for (let i = 0; i < maxDebris; i++) {
      this.debrisMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    this.dustMesh.instanceMatrix.needsUpdate = true;
    this.debrisMesh.instanceMatrix.needsUpdate = true;

    this.group.add(this.debrisMesh, this.dustMesh, this.sparkMesh);
  }

  public setSeed(seed: number): void {
    this.rng = createSeededRng(seed);
  }

  private createPool(count: number): ParticlePoolData {
    return {
      count,
      active: new Uint8Array(count),
      pos: new Float32Array(count * 3),
      vel: new Float32Array(count * 3),
      rot: new Float32Array(count * 3),
      life: new Float32Array(count),
      maxLife: new Float32Array(count),
      size: new Float32Array(count),
      cursor: 0,
    };
  }

  /**
   * Emits a multi-layered failure burst from a yielding perimeter beam-column joint.
   */
  public emitFailureBurst(
    worldX: number,
    worldY: number,
    worldZ: number,
    severity: number,
  ): void {
    const rand = this.rng;
    const sparkCount = Math.min(10, Math.max(3, Math.round(severity * 5)));

    for (let k = 0; k < sparkCount; k++) {
      const idx = this.sparks.cursor;
      this.sparks.cursor = (idx + 1) % this.sparks.count;
      const p3 = idx * 3;
      this.sparks.active[idx] = 1;
      // Spawn right at perimeter columns/joints so sparks eject visibly outside glass
      const angle = (rand() - 0.5) * Math.PI * 1.4; // bias slightly front/sides toward camera
      const perimeterR = 3.55 + rand() * 0.65;
      this.sparks.pos[p3] = worldX + Math.sin(angle) * perimeterR;
      this.sparks.pos[p3 + 1] = worldY + (rand() - 0.5) * 1.1;
      this.sparks.pos[p3 + 2] = worldZ + Math.cos(angle) * perimeterR;

      const speed = (3.4 + rand() * 6.5) * Math.min(1.6, severity);
      this.sparks.vel[p3] = Math.sin(angle) * speed + (rand() - 0.5) * 1.8;
      this.sparks.vel[p3 + 1] = 1.8 + rand() * 5.2;
      this.sparks.vel[p3 + 2] = Math.cos(angle) * speed + (rand() - 0.5) * 1.6;

      this.sparks.life[idx] = 0;
      this.sparks.maxLife[idx] = 0.55 + rand() * 0.65;
      this.sparks.size[idx] = 0.34 + rand() * 0.36;
    }

    if (rand() < 0.85) {
      const dustCount = Math.min(4, Math.max(2, Math.round(severity * 2.2)));
      for (let k = 0; k < dustCount; k++) {
        const idx = this.dust.cursor;
        this.dust.cursor = (idx + 1) % this.dust.count;
        const p3 = idx * 3;
        this.dust.active[idx] = 1;
        const angle = (rand() - 0.5) * Math.PI * 1.5;
        const rad = 3.45 + rand() * 1.15;
        this.dust.pos[p3] = worldX + Math.sin(angle) * rad;
        this.dust.pos[p3 + 1] = Math.max(0.95, worldY - 0.55 + (rand() - 0.5) * 0.7);
        this.dust.pos[p3 + 2] = worldZ + Math.cos(angle) * rad;

        this.dust.vel[p3] = Math.sin(angle) * (1.45 + rand() * 2.1);
        this.dust.vel[p3 + 1] = 0.25 + rand() * 0.75;
        this.dust.vel[p3 + 2] = Math.cos(angle) * (1.45 + rand() * 2.0);

        this.dust.rot[p3] = rand() * Math.PI * 2;
        this.dust.rot[p3 + 1] = (rand() - 0.5) * 0.8;

        this.dust.life[idx] = 0;
        this.dust.maxLife[idx] = 1.35 + rand() * 1.05;
        this.dust.size[idx] = 1.3 + rand() * 1.6;
      }
    }

    if (severity > 1.02 && rand() < 0.62) {
      const idx = this.debris.cursor;
      this.debris.cursor = (idx + 1) % this.debris.count;
      const p3 = idx * 3;
      this.debris.active[idx] = 1;
      const angle = (rand() - 0.5) * Math.PI * 1.4;
      this.debris.pos[p3] = worldX + Math.sin(angle) * 3.6;
      this.debris.pos[p3 + 1] = worldY + (rand() - 0.5) * 0.8;
      this.debris.pos[p3 + 2] = worldZ + Math.cos(angle) * 3.6;

      const sp = 2.0 + rand() * 3.4;
      this.debris.vel[p3] = Math.sin(angle) * sp;
      this.debris.vel[p3 + 1] = 1.0 + rand() * 2.8;
      this.debris.vel[p3 + 2] = Math.cos(angle) * sp;

      this.debris.rot[p3] = rand() * 6;
      this.debris.rot[p3 + 1] = rand() * 6;
      this.debris.rot[p3 + 2] = rand() * 6;

      this.debris.life[idx] = 0;
      this.debris.maxLife[idx] = 1.6 + rand() * 0.9;
      this.debris.size[idx] = 0.42 + rand() * 0.42;
    }
  }

  public clear(): void {
    this.sparks.active.fill(0);
    this.dust.active.fill(0);
    this.debris.active.fill(0);
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.sparks.count; i++) {
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
    }
    for (let i = 0; i < this.dust.count; i++) {
      this.dustMesh.setMatrixAt(i, this.dummy.matrix);
      this.dustMesh.setColorAt(i, this.colorTmp.setRGB(0, 0, 0));
    }
    for (let i = 0; i < this.debris.count; i++) {
      this.debrisMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    this.dustMesh.instanceMatrix.needsUpdate = true;
    if (this.dustMesh.instanceColor) this.dustMesh.instanceColor.needsUpdate = true;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
  }

  public update(dt: number, camera?: THREE.Camera): void {
    const clampedDt = Math.min(0.05, dt);

    // 1. Update HDR Molten Yield Sparks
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
      this.sparks.vel[p3 + 1]! -= 12.5 * clampedDt;
      this.sparks.pos[p3]! += this.sparks.vel[p3]! * clampedDt;
      this.sparks.pos[p3 + 1]! += this.sparks.vel[p3 + 1]! * clampedDt;
      this.sparks.pos[p3 + 2]! += this.sparks.vel[p3 + 2]! * clampedDt;

      if (this.sparks.pos[p3 + 1]! < 0.84) {
        this.sparks.pos[p3 + 1] = 0.84;
        this.sparks.vel[p3 + 1]! *= -0.45;
        this.sparks.vel[p3]! *= 0.72;
        this.sparks.vel[p3 + 2]! *= 0.72;
      }

      const t = life / maxLife;
      const scale = this.sparks.size[i]! * (1 - t * 0.85);
      this.dummy.position.set(
        this.sparks.pos[p3]!,
        this.sparks.pos[p3 + 1]!,
        this.sparks.pos[p3 + 2]!,
      );
      this.lookTarget.set(
        this.sparks.pos[p3]! + this.sparks.vel[p3]!,
        this.sparks.pos[p3 + 1]! + this.sparks.vel[p3 + 1]!,
        this.sparks.pos[p3 + 2]! + this.sparks.vel[p3 + 2]!,
      );
      this.dummy.lookAt(this.lookTarget);
      this.dummy.scale.set(scale, scale, scale * 3.4);
      this.dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);

      // HDR brightness boost (> 1.4) so sparks pop crisply under selective UnrealBloom
      if (t < 0.35) {
        this.colorTmp.copy(this.colorHot).lerp(this.colorMid, t / 0.35);
      } else {
        this.colorTmp.copy(this.colorMid).lerp(this.colorEnd, (t - 0.35) / 0.65);
      }
      this.colorTmp.multiplyScalar(2.45 * (1 - t * 0.45));
      this.sparkMesh.setColorAt(i, this.colorTmp);
    }
    if (sparksDirty) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    }

    // 2. Update Depth-Softened Concrete Dust Plumes
    let dustDirty = false;
    const camQuat = camera ? camera.quaternion : null;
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
        this.dustMesh.setColorAt(i, this.colorTmp.setRGB(0, 0, 0));
        continue;
      }
      this.dust.life[i] = life;
      const p3 = i * 3;
      this.dust.vel[p3]! *= 0.965;
      this.dust.vel[p3 + 1]! -= 0.35 * clampedDt;
      this.dust.vel[p3 + 2]! *= 0.965;

      this.dust.pos[p3]! += this.dust.vel[p3]! * clampedDt;
      this.dust.pos[p3 + 1]! = Math.max(
        0.55,
        this.dust.pos[p3 + 1]! + this.dust.vel[p3 + 1]! * clampedDt,
      );
      this.dust.pos[p3 + 2]! += this.dust.vel[p3 + 2]! * clampedDt;

      const t = life / maxLife;
      const fadeAlpha = (t < 0.18 ? t / 0.18 : Math.max(0, 1 - (t - 0.18) / 0.82)) * 0.65;
      const scale = this.dust.size[i]! * (0.5 + 1.25 * t);

      this.dummy.position.set(
        this.dust.pos[p3]!,
        this.dust.pos[p3 + 1]!,
        this.dust.pos[p3 + 2]!,
      );
      if (camQuat) {
        this.dummy.quaternion.copy(camQuat);
        this.dummy.rotateZ(this.dust.rot[p3]! + life * this.dust.rot[p3 + 1]!);
      } else {
        this.dummy.rotation.set(0, 0, this.dust.rot[p3]! + life * 0.4);
      }
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.dustMesh.setMatrixAt(i, this.dummy.matrix);
      this.dustMesh.setColorAt(i, this.colorTmp.setRGB(fadeAlpha, fadeAlpha, fadeAlpha));
    }
    if (dustDirty) {
      this.dustMesh.instanceMatrix.needsUpdate = true;
      if (this.dustMesh.instanceColor) this.dustMesh.instanceColor.needsUpdate = true;
    }

    // 3. Update Concrete Spall Debris Shards
    let debrisDirty = false;
    for (let i = 0; i < this.debris.count; i++) {
      if (!this.debris.active[i]) continue;
      debrisDirty = true;
      const life = this.debris.life[i]! + clampedDt;
      const maxLife = this.debris.maxLife[i]!;
      if (life >= maxLife) {
        this.debris.active[i] = 0;
        this.dummy.scale.setScalar(0);
        this.dummy.updateMatrix();
        this.debrisMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      this.debris.life[i] = life;
      const p3 = i * 3;
      this.debris.vel[p3 + 1]! -= 11.5 * clampedDt;
      this.debris.pos[p3]! += this.debris.vel[p3]! * clampedDt;
      this.debris.pos[p3 + 1]! += this.debris.vel[p3 + 1]! * clampedDt;
      this.debris.pos[p3 + 2]! += this.debris.vel[p3 + 2]! * clampedDt;

      if (this.debris.pos[p3 + 1]! < 0.85) {
        this.debris.pos[p3 + 1] = 0.85;
        this.debris.vel[p3 + 1]! *= -0.32;
        this.debris.vel[p3]! *= 0.65;
        this.debris.vel[p3 + 2]! *= 0.65;
      }

      const t = life / maxLife;
      const scale = this.debris.size[i]! * (t > 0.78 ? (1 - t) / 0.22 : 1.0);
      this.dummy.position.set(
        this.debris.pos[p3]!,
        this.debris.pos[p3 + 1]!,
        this.debris.pos[p3 + 2]!,
      );
      this.dummy.rotation.set(
        this.debris.rot[p3]! + life * 4.2,
        this.debris.rot[p3 + 1]! + life * 3.1,
        this.debris.rot[p3 + 2]! + life * 2.5,
      );
      this.dummy.scale.setScalar(Math.max(0, scale));
      this.dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (debrisDirty) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.sparkMesh.geometry.dispose();
    (this.sparkMesh.material as THREE.Material).dispose();
    this.dustMesh.geometry.dispose();
    (this.dustMesh.material as THREE.Material).dispose();
    this.debrisMesh.geometry.dispose();
    (this.debrisMesh.material as THREE.Material).dispose();
  }
}
