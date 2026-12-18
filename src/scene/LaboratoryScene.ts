import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { BuildingParams, RetrofitParams, StructuralSystem, TowerState } from '../physics/types';
import {
  createImpactPostPass,
  createVfxTextureAtlas,
  resetImpactPostUniforms,
  setImpactTargetWorldPos,
  type DepthSharedUniforms,
  type VfxTextureAtlas,
} from '../vfx';
import { BuildingMesh3D, VISUAL_DISP_SCALE } from './BuildingMesh3D';
import { CameraPreset, CameraRig } from './CameraRig';
import { ParticleSystem3D } from './ParticleSystem3D';
import {
  createAtmosphericSkyDome,
  createStudioEnvironmentScene,
  getCityFacadeTexture,
  getConcretePbrMaps,
  getSoftContactShadowTexture,
  getSteelPbrMaps,
  getTestingApronPbrMaps,
} from './ProceduralMaterials';
import { ShakeTable3D } from './ShakeTable3D';

export interface ProjectedLabel {
  x: number;
  y: number;
  visible: boolean;
}

export interface RendererDiagnostics {
  calls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number;
  dpr: number;
  width: number;
  height: number;
}

/**
 * Flagship studio-grade 3D seismic proving ground & structural testing laboratory:
 *  - HalfFloatType MSAA EffectComposer with selective UnrealBloom (>1.06 HDR)
 *  - Opaque DepthTexture pre-pass for soft-intersection concrete dust plumes
 *  - Dramatic 3-point + rim lighting + custom studio light-former IBL reflections
 *  - Multi-map PBR steel/concrete materials & instanced twilight city skyline
 */
export class LaboratoryScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer;
  private hdrTarget: THREE.WebGLRenderTarget;
  private depthTarget: THREE.WebGLRenderTarget;
  private depthShared: DepthSharedUniforms;
  private bloomPass: UnrealBloomPass;
  private impactPass: ShaderPass;
  private pmremGenerator: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget;

  private opaqueGroup = new THREE.Group();
  private vfxRootGroup = new THREE.Group();

  public readonly cameraRig: CameraRig;
  private vfxAtlas: VfxTextureAtlas;
  private particles: ParticleSystem3D;

  private stationA = new THREE.Group();
  private stationB = new THREE.Group();
  private tableA: ShakeTable3D;
  private tableB: ShakeTable3D;
  private buildingA: BuildingMesh3D;
  private buildingB: BuildingMesh3D;

  private splitMode = true;
  private lastRoofHeightM = 28;
  private elapsedS = 0;
  private cameraShockPhase = 0;
  private reducedMotion = false;
  private prevCollapsedA = false;
  private shockwaveTimer = -1;
  private readonly tmpVec = new THREE.Vector3();
  private readonly drawBuf = new THREE.Vector2();

  constructor(container: HTMLElement) {
    this.container = container;
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.info.autoReset = false;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x09111d);
    this.scene.fog = new THREE.FogExp2(0x101c2e, 0.0042);

    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.25, 420);

    // Studio Light-Former IBL Environment for crisp glass & brushed gold reflections
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const studioEnvScene = createStudioEnvironmentScene();
    this.envRT = this.pmremGenerator.fromScene(studioEnvScene, 0.045);
    this.disposeTempEnvScene(studioEnvScene);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 1.05;

    this.scene.add(this.opaqueGroup, this.vfxRootGroup);

    // Opaque Depth Pre-Pass target (WebGL2 FloatType DepthTexture)
    this.renderer.getDrawingBufferSize(this.drawBuf);
    this.depthTarget = new THREE.WebGLRenderTarget(
      Math.max(1, this.drawBuf.x),
      Math.max(1, this.drawBuf.y),
      {
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
      },
    );
    this.depthTarget.depthTexture = new THREE.DepthTexture(
      Math.max(1, this.drawBuf.x),
      Math.max(1, this.drawBuf.y),
      THREE.FloatType,
    );
    this.depthTarget.depthTexture.format = THREE.DepthFormat;

    this.depthShared = {
      tDepth: { value: this.depthTarget.depthTexture },
      uResolution: { value: this.drawBuf.clone() },
      uCameraNear: { value: this.camera.near },
      uCameraFar: { value: this.camera.far },
      uHasDepth: { value: this.renderer.capabilities.isWebGL2 ? 1.0 : 0.0 },
    };

    this.vfxAtlas = createVfxTextureAtlas(false);
    this.setupRealWorldProvingGround();

    this.cameraRig = new CameraRig(this.camera, this.renderer.domElement);
    this.particles = new ParticleSystem3D(this.vfxAtlas, this.depthShared);
    this.vfxRootGroup.add(this.particles.group);

    this.tableA = new ShakeTable3D('TOWER A // UNPROTECTED BASELINE', 0xf43f5e);
    this.tableB = new ShakeTable3D('TOWER B // RETROFIT LABORATORY', 0x38bdf8);
    this.buildingA = new BuildingMesh3D(this.vfxAtlas);
    this.buildingB = new BuildingMesh3D(this.vfxAtlas);

    this.stationA.add(this.tableA.group, this.buildingA.group);
    this.stationB.add(this.tableB.group, this.buildingB.group);
    this.stationA.position.set(-10.0, 0, 0);
    this.stationB.position.set(10.0, 0, 0);
    this.opaqueGroup.add(this.stationA, this.stationB);

    // Explicit HalfFloatType MSAA target preserves > 1.0 HDR values for selective bloom
    this.hdrTarget = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      samples: this.renderer.capabilities.isWebGL2 ? 4 : 0,
    });
    this.composer = new EffectComposer(this.renderer, this.hdrTarget);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);

    const renderPass = new RenderPass(this.scene, this.camera);
    // Selective HDR Bloom: threshold > 1.06 blooms ONLY crimson joints, gold TMD rim & sparks
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.35,
      0.24,
      1.06,
    );
    const outputPass = new OutputPass();
    this.impactPass = createImpactPostPass(width / height);

    this.composer.addPass(renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(outputPass);
    this.composer.addPass(this.impactPass);
  }

  private disposeTempEnvScene(envScene: THREE.Scene): void {
    envScene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      }
    });
  }

  private setupRealWorldProvingGround(): void {
    // 1. Deep Atmospheric Twilight Studio Sky Dome
    this.opaqueGroup.add(createAtmosphericSkyDome());

    // 2. Dramatic 3-Point + Rim Lighting Rig
    // Fill 1: Subtle cool sky hemisphere bounce
    const hemi = new THREE.HemisphereLight(0x84b8ee, 0x161d28, 0.56);
    this.scene.add(hemi);

    // Key Light: Warm studio/sun key from front-right carving form & soft contact shadows
    const sunKey = new THREE.DirectionalLight(0xffeed6, 3.1);
    sunKey.position.set(30, 46, 28);
    sunKey.castShadow = true;
    sunKey.shadow.mapSize.set(2048, 2048);
    sunKey.shadow.camera.near = 10;
    sunKey.shadow.camera.far = 140;
    const d = 32;
    sunKey.shadow.camera.left = -d;
    sunKey.shadow.camera.right = d;
    sunKey.shadow.camera.top = d;
    sunKey.shadow.camera.bottom = -d;
    sunKey.shadow.bias = -0.00025;
    sunKey.shadow.normalBias = 0.02;
    sunKey.shadow.radius = 2.6;
    this.scene.add(sunKey);

    // Fill 2: Cool architectural front-left fill to preserve PBR normal detail in shadow zones
    const coolFill = new THREE.DirectionalLight(0x78b2f2, 0.65);
    coolFill.position.set(-32, 18, 26);
    this.scene.add(coolFill);

    // Rim 1: Crisp ice-cyan silhouette rim light from back-left
    const coolRim = new THREE.DirectionalLight(0x5ec8ff, 1.9);
    coolRim.position.set(-28, 24, -32);
    this.scene.add(coolRim);

    // Rim 2: Warm amber edge kicker from back-right separating dark steel & gold TMD
    const warmKicker = new THREE.DirectionalLight(0xf5a65b, 0.92);
    warmKicker.position.set(28, 14, -26);
    this.scene.add(warmKicker);

    // 3. Multi-Map PBR Concrete Testing Yard & Raised Testing Pad Apron
    const apronPbr = getTestingApronPbrMaps();
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x9aa6b5,
      map: apronPbr.map,
      normalMap: apronPbr.normalMap,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: apronPbr.roughnessMap,
      roughness: 0.9,
      metalness: 0.06,
    });
    const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(360, 360), groundMat);
    groundMesh.rotation.x = -Math.PI / 2;
    groundMesh.position.y = -0.01;
    groundMesh.receiveShadow = true;
    this.opaqueGroup.add(groundMesh);

    const concretePbr = getConcretePbrMaps();
    const padConcreteMat = new THREE.MeshStandardMaterial({
      color: 0x7d8794,
      map: concretePbr.map,
      normalMap: concretePbr.normalMap,
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughnessMap: concretePbr.roughnessMap,
      roughness: 0.88,
      metalness: 0.05,
    });
    const apronSlab = new THREE.Mesh(new THREE.BoxGeometry(44, 0.16, 20), padConcreteMat);
    apronSlab.position.set(0, -0.07, 0);
    apronSlab.receiveShadow = true;
    this.opaqueGroup.add(apronSlab);

    // 4. Overhead Steel Lattice Bridge Crane Gantry
    this.buildOverheadTestingGantry();

    // 5. Safety Perimeter Bollards, Contact Shadows & Concrete Flank Walls
    this.buildPerimeterContext();

    // 6. Instanced Twilight City Skyline with Illuminated Window Facades
    this.buildDistantCitySkyline();
  }

  private buildOverheadTestingGantry(): void {
    const gantryGroup = new THREE.Group();
    const steelPbr = getSteelPbrMaps();
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x242d3a,
      normalMap: steelPbr.normalMap,
      roughnessMap: steelPbr.roughnessMap,
      roughness: 0.42,
      metalness: 0.86,
    });
    const craneYellowMat = new THREE.MeshStandardMaterial({
      color: 0xa67c2e,
      normalMap: steelPbr.normalMap,
      roughness: 0.45,
      metalness: 0.5,
    });

    const gantryZ = -21.0;
    const gantryH = 44;
    const spanX = 46;

    for (const sx of [-1, 1]) {
      const legX = sx * (spanX * 0.5);
      for (const lz of [-1.25, 1.25]) {
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.68, gantryH, 0.68), steelMat);
        col.position.set(legX, gantryH * 0.5, gantryZ + lz);
        col.castShadow = true;
        col.receiveShadow = true;
        gantryGroup.add(col);
      }
      for (let h = 6; h < gantryH; h += 6.5) {
        const tie = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, 2.8), steelMat);
        tie.position.set(legX, h, gantryZ);
        gantryGroup.add(tie);
      }
      // Footing contact shadow
      const footShadow = new THREE.Mesh(
        new THREE.PlaneGeometry(3.8, 5.2),
        new THREE.MeshBasicMaterial({
          map: getSoftContactShadowTexture(),
          transparent: true,
          opacity: 0.65,
          depthWrite: false,
        }),
      );
      footShadow.rotation.x = -Math.PI / 2;
      footShadow.position.set(legX, 0.01, gantryZ);
      gantryGroup.add(footShadow);
    }

    const bridgeBeam = new THREE.Mesh(new THREE.BoxGeometry(spanX + 3, 1.7, 2.3), craneYellowMat);
    bridgeBeam.position.set(0, gantryH + 0.65, gantryZ);
    bridgeBeam.castShadow = true;
    gantryGroup.add(bridgeBeam);

    const trolley = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.15, 2.7), steelMat);
    trolley.position.set(5.0, gantryH + 1.55, gantryZ);
    gantryGroup.add(trolley);

    // Subtle non-bloom studio floodlight lens arrays
    const lampFaceMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });
    for (const lx of [-10, 0, 10]) {
      const fixture = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.52, 0.45), steelMat);
      fixture.position.set(lx, gantryH - 0.5, gantryZ + 1.25);
      const lens = new THREE.Mesh(new THREE.PlaneGeometry(1.95, 0.34), lampFaceMat);
      lens.position.set(lx, gantryH - 0.5, gantryZ + 1.49);
      gantryGroup.add(fixture, lens);
    }

    this.opaqueGroup.add(gantryGroup);
  }

  private buildPerimeterContext(): void {
    const bollardMat = new THREE.MeshStandardMaterial({
      color: 0xeab308,
      roughness: 0.38,
      metalness: 0.32,
    });
    const darkBaseMat = new THREE.MeshStandardMaterial({
      color: 0x1b232e,
      roughness: 0.5,
      metalness: 0.72,
    });

    const bollardGeo = new THREE.CylinderGeometry(0.14, 0.14, 1.05, 14);
    const baseGeo = new THREE.CylinderGeometry(0.2, 0.22, 0.12, 14);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: getSoftContactShadowTexture(),
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const shadowGeo = new THREE.PlaneGeometry(1.0, 1.0);

    for (let x = -20; x <= 20; x += 5) {
      if (Math.abs(x) < 12) continue;
      for (const z of [9.6, -9.6]) {
        const b = new THREE.Mesh(bollardGeo, bollardMat);
        b.position.set(x, 0.55, z);
        b.castShadow = true;
        const cap = new THREE.Mesh(baseGeo, darkBaseMat);
        cap.position.set(x, 0.08, z);
        const cs = new THREE.Mesh(shadowGeo, shadowMat);
        cs.rotation.x = -Math.PI / 2;
        cs.position.set(x, 0.015, z);
        this.opaqueGroup.add(b, cap, cs);
      }
    }

    const concretePbr = getConcretePbrMaps();
    const barrierMat = new THREE.MeshStandardMaterial({
      color: 0x737d89,
      map: concretePbr.map,
      normalMap: concretePbr.normalMap,
      roughnessMap: concretePbr.roughnessMap,
      roughness: 0.9,
      metalness: 0.04,
    });
    for (const bx of [-27, 27]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.4, 26), barrierMat);
      wall.position.set(bx, 1.2, -2);
      wall.castShadow = true;
      wall.receiveShadow = true;
      this.opaqueGroup.add(wall);
    }
  }

  private buildDistantCitySkyline(): void {
    // Instanced architectural skyscrapers with window grids & tiered setbacks
    const facadeTex = getCityFacadeTexture();
    const bldgMat = new THREE.MeshStandardMaterial({
      color: 0x182231,
      map: facadeTex,
      emissive: 0xffdeb3,
      emissiveMap: facadeTex,
      emissiveIntensity: 0.42,
      roughness: 0.68,
      metalness: 0.35,
    });
    const crownMat = new THREE.MeshStandardMaterial({
      color: 0x101722,
      roughness: 0.55,
      metalness: 0.6,
    });

    const count = 48;
    const baseGeo = new THREE.BoxGeometry(1, 1, 1);
    const towerInst = new THREE.InstancedMesh(baseGeo, bldgMat, count);
    const crownInst = new THREE.InstancedMesh(baseGeo, crownMat, count);
    const dummy = new THREE.Object3D();

    let seed = 2026;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < count; i++) {
      const angle = -Math.PI * 0.94 + (i / (count - 1)) * Math.PI * 0.88;
      const dist = 88 + rand() * 82;
      const x = Math.cos(angle) * dist * 1.25;
      const z = Math.sin(angle) * dist - 24;
      const w = 8 + rand() * 13;
      const d = 8 + rand() * 13;
      const h = 16 + rand() * 46;

      dummy.position.set(x, h * 0.5 - 0.1, z);
      dummy.rotation.set(0, (rand() - 0.5) * 0.25, 0);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      towerInst.setMatrixAt(i, dummy.matrix);

      // Stepped architectural mechanical penthouse / setback crown
      const cw = w * (0.48 + rand() * 0.22);
      const cd = d * (0.48 + rand() * 0.22);
      const ch = 2.4 + rand() * 4.5;
      dummy.position.set(x, h + ch * 0.5 - 0.1, z);
      dummy.scale.set(cw, ch, cd);
      dummy.updateMatrix();
      crownInst.setMatrixAt(i, dummy.matrix);
    }

    towerInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    this.opaqueGroup.add(towerInst, crownInst);
  }

  public rebuildTowers(
    building: BuildingParams,
    baselineRetrofit: RetrofitParams,
    activeRetrofit: RetrofitParams,
    systemA: StructuralSystem,
    systemB: StructuralSystem,
  ): void {
    this.buildingA.rebuild(building, baselineRetrofit, systemA);
    this.buildingB.rebuild(building, activeRetrofit, systemB);
    this.particles.clear();
    this.prevCollapsedA = false;
    this.shockwaveTimer = -1;
    resetImpactPostUniforms(this.impactPass);

    const roofHeight = building.stories * building.storyHeightM;
    this.lastRoofHeightM = roofHeight;
    this.cameraRig.setSceneGeometry(roofHeight, this.splitMode);
  }

  public setSplitMode(enabled: boolean): void {
    this.splitMode = enabled;
    this.stationA.visible = enabled;
    if (enabled) {
      this.stationA.position.set(-10.0, 0, 0);
      this.stationB.position.set(10.0, 0, 0);
    } else {
      this.stationB.position.set(0, 0, 0);
    }
    const preset = this.cameraRig.getPreset();
    this.cameraRig.setSceneGeometry(this.lastRoofHeightM, enabled);
    this.cameraRig.applyPreset(preset);
  }

  public setXrayMode(enabled: boolean): void {
    this.buildingA.setXrayMode(enabled);
    this.buildingB.setXrayMode(enabled);
  }

  public setModeOverlay(mode: 0 | 1 | 2 | 3): void {
    this.buildingA.setModeOverlay(mode);
    this.buildingB.setModeOverlay(mode);
  }

  public setCameraPreset(preset: CameraPreset, immediate = false): void {
    this.cameraRig.applyPreset(preset, immediate);
  }

  public setSeed(seed: number): void {
    this.particles.setSeed(seed);
  }

  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    if (enabled) {
      this.shockwaveTimer = -1;
      resetImpactPostUniforms(this.impactPass);
    }
  }

  public clearParticles(): void {
    this.particles.clear();
    this.buildingA.clearEffects();
    this.buildingB.clearEffects();
    this.prevCollapsedA = false;
    this.shockwaveTimer = -1;
    resetImpactPostUniforms(this.impactPass);
  }

  public resize(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);
    this.bloomPass.resolution.set(width, height);

    this.renderer.getDrawingBufferSize(this.drawBuf);
    this.depthTarget.setSize(Math.max(1, this.drawBuf.x), Math.max(1, this.drawBuf.y));
    this.depthShared.uResolution.value.copy(this.drawBuf);
    this.depthShared.uCameraNear.value = this.camera.near;
    this.depthShared.uCameraFar.value = this.camera.far;
    this.impactPass.uniforms.uAspect!.value = width / Math.max(1, height);
  }

  public renderFrame(
    groundDispM: number,
    groundAccelG: number,
    stateA: TowerState,
    stateB: TowerState,
    dt: number,
    paused = false,
  ): void {
    this.renderer.info.reset();
    const activeDt = paused ? 0 : dt;
    this.elapsedS += activeDt;
    const visualGroundX = Math.tanh((groundDispM * VISUAL_DISP_SCALE) / 1.45) * 1.45;

    if (this.splitMode) {
      this.tableA.update(visualGroundX, groundAccelG, stateA.asceLevel, activeDt);
      this.buildingA.update(
        stateA,
        visualGroundX,
        this.tableA.getPlatenSurfaceY(),
        activeDt,
        this.elapsedS,
        this.particles,
        this.camera,
      );

      if (!this.prevCollapsedA && stateA.hasCollapsed && !this.reducedMotion && !paused) {
        this.prevCollapsedA = true;
        this.shockwaveTimer = 0;
        this.tmpVec.set(this.stationA.position.x + visualGroundX, 4.2, 0);
        setImpactTargetWorldPos(this.impactPass, this.tmpVec, this.camera);
      } else if (!stateA.hasCollapsed) {
        this.prevCollapsedA = false;
      }
    }

    this.tableB.update(visualGroundX, groundAccelG, stateB.asceLevel, activeDt);
    this.buildingB.update(
      stateB,
      visualGroundX,
      this.tableB.getPlatenSurfaceY(),
      activeDt,
      this.elapsedS,
      this.particles,
      this.camera,
    );

    if (!paused) {
      this.particles.update(activeDt, this.camera);
      this.cameraRig.update(this.camera, activeDt);
    }

    // Optical shockwave decay
    this.impactPass.uniforms.uTime!.value = this.elapsedS;
    if (this.shockwaveTimer >= 0 && !this.reducedMotion && !paused) {
      this.shockwaveTimer += activeDt;
      const dur = 0.65;
      if (this.shockwaveTimer >= dur) {
        this.shockwaveTimer = -1;
        resetImpactPostUniforms(this.impactPass);
      } else {
        const p = this.shockwaveTimer / dur;
        this.impactPass.uniforms.uShockwaveProgress!.value = p;
        this.impactPass.uniforms.uShockwaveStrength!.value = 0.75;
        this.impactPass.uniforms.uChroma!.value = (1 - p) * 0.004;
      }
    }

    // Opaque Depth Pre-Pass (vfxRootGroup hidden to prevent WebGL feedback loops)
    if (this.depthShared.uHasDepth.value > 0.5) {
      this.vfxRootGroup.visible = false;
      this.renderer.setRenderTarget(this.depthTarget);
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
      this.renderer.setRenderTarget(null);
      this.vfxRootGroup.visible = true;
    }

    const shockAmp =
      !this.reducedMotion &&
      !paused &&
      ((stateA.hasCollapsed && this.splitMode) || Math.abs(groundAccelG) > 0.45)
        ? Math.min(0.048, Math.abs(groundAccelG) * 0.052)
        : 0;
    if (shockAmp > 0.002) {
      this.cameraShockPhase += activeDt * 44;
      const dx = Math.sin(this.cameraShockPhase) * shockAmp;
      const dy = Math.cos(this.cameraShockPhase * 1.3) * shockAmp * 0.65;
      this.camera.position.x += dx;
      this.camera.position.y += dy;
      this.composer.render();
      this.camera.position.x -= dx;
      this.camera.position.y -= dy;
    } else {
      this.composer.render();
    }
  }

  public getDiagnostics(): RendererDiagnostics {
    return {
      calls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      programs: this.renderer.info.programs?.length ?? 0,
      dpr: this.renderer.getPixelRatio(),
      width: this.container.clientWidth,
      height: this.container.clientHeight,
    };
  }

  public getTowerLabelScreens(groundDispM: number): {
    towerA: ProjectedLabel;
    towerB: ProjectedLabel;
  } {
    const visualGroundX = Math.tanh((groundDispM * VISUAL_DISP_SCALE) / 1.45) * 1.45;
    const towerA = this.splitMode
      ? this.projectWorldPoint(
          this.stationA.position.x + visualGroundX,
          this.buildingA.getRoofWorldTopY(this.tableA.getPlatenSurfaceY()) + 1.8,
          0,
        )
      : { x: 0, y: 0, visible: false };

    const towerB = this.projectWorldPoint(
      this.stationB.position.x + visualGroundX,
      this.buildingB.getRoofWorldTopY(this.tableB.getPlatenSurfaceY()) + 1.8,
      0,
    );

    return { towerA, towerB };
  }

  private projectWorldPoint(wx: number, wy: number, wz: number): ProjectedLabel {
    this.tmpVec.set(wx, wy, wz).project(this.camera);
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    const visible = this.tmpVec.z >= -1 && this.tmpVec.z <= 1;
    return {
      x: (this.tmpVec.x * 0.5 + 0.5) * width,
      y: (-this.tmpVec.y * 0.5 + 0.5) * height,
      visible,
    };
  }

  public dispose(): void {
    this.cameraRig.dispose();
    this.tableA.dispose();
    this.tableB.dispose();
    this.buildingA.dispose();
    this.buildingB.dispose();
    this.particles.dispose();
    this.vfxAtlas.dispose();
    this.depthTarget.dispose();
    this.hdrTarget.dispose();
    this.envRT.dispose();
    this.pmremGenerator.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
