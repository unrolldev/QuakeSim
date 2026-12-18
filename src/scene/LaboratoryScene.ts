import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { BuildingParams, RetrofitParams, StructuralSystem, TowerState } from '../physics/types';
import { BuildingMesh3D, VISUAL_DISP_SCALE } from './BuildingMesh3D';
import { CameraPreset, CameraRig } from './CameraRig';
import { ParticleSystem3D } from './ParticleSystem3D';
import {
  createAtmosphericSkyDome,
  createConcreteTexture,
  createTestingYardGroundTexture,
} from './ProceduralMaterials';
import { ShakeTable3D } from './ShakeTable3D';

export interface ProjectedLabel {
  x: number;
  y: number;
  visible: boolean;
}

/**
 * Real-world outdoor seismic proving ground & structural testing laboratory
 * with golden-hour sky dome, weathered concrete testing apron, steel overhead
 * bridge crane, safety bollards, distant urban skyline, and crisp PBR shadows.
 */
export class LaboratoryScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private pmremGenerator: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget;

  public readonly cameraRig: CameraRig;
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
  private readonly tmpVec = new THREE.Vector3();

  constructor(container: HTMLElement) {
    this.container = container;
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1f324a);
    this.scene.fog = new THREE.FogExp2(0x32465d, 0.0034);

    this.camera = new THREE.PerspectiveCamera(44, width / height, 0.25, 420);

    // Studio HDR reflections for realistic glass curtain walls & brushed gold TMD
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.envRT = this.pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.65;

    this.setupRealWorldProvingGround();

    this.cameraRig = new CameraRig(this.camera, this.renderer.domElement);
    this.particles = new ParticleSystem3D();
    this.scene.add(this.particles.group);

    this.tableA = new ShakeTable3D('TOWER A // UNPROTECTED BASELINE', 0xf43f5e);
    this.tableB = new ShakeTable3D('TOWER B // RETROFIT LABORATORY', 0x22d3ee);
    this.buildingA = new BuildingMesh3D();
    this.buildingB = new BuildingMesh3D();

    this.stationA.add(this.tableA.group, this.buildingA.group);
    this.stationB.add(this.tableB.group, this.buildingB.group);
    this.stationA.position.set(-10.0, 0, 0);
    this.stationB.position.set(10.0, 0, 0);
    this.scene.add(this.stationA, this.stationB);

    // Subtle high-threshold bloom: preserves crisp architectural materials while letting sparks/yield glow
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.composer.setSize(width, height);

    const renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.24,
      0.3,
      0.96,
    );
    const outputPass = new OutputPass();

    this.composer.addPass(renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(outputPass);
  }

  private setupRealWorldProvingGround(): void {
    // 1. Atmospheric Golden-Hour / Twilight Sky Dome
    this.scene.add(createAtmosphericSkyDome());

    // 2. Natural Sky Fill + Low-Angle Warm Sun Key Light
    const hemi = new THREE.HemisphereLight(0x8bb6e8, 0x3b352f, 0.78);
    this.scene.add(hemi);

    const sunLight = new THREE.DirectionalLight(0xffe6c7, 2.75);
    sunLight.position.set(34, 48, 32);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 6;
    sunLight.shadow.camera.far = 160;
    const d = 44;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0004;
    this.scene.add(sunLight);

    // Cool sky rim light from back-left
    const skyRim = new THREE.DirectionalLight(0x7cc4fa, 0.75);
    skyRim.position.set(-40, 26, -30);
    this.scene.add(skyRim);

    // 3. Weathered Concrete Testing Yard Ground
    const yardTex = createTestingYardGroundTexture();
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0xb6bec8,
      map: yardTex,
      roughness: 0.9,
      metalness: 0.04,
    });
    const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(360, 360), groundMat);
    groundMesh.rotation.x = -Math.PI / 2;
    groundMesh.position.y = -0.01;
    groundMesh.receiveShadow = true;
    this.scene.add(groundMesh);

    // Raised concrete testing pad border framing both shake tables
    const concreteTex = createConcreteTexture('#68707a', 20);
    concreteTex.repeat.set(8, 2);
    const padConcreteMat = new THREE.MeshStandardMaterial({
      color: 0x9fa8b2,
      map: concreteTex,
      roughness: 0.88,
      metalness: 0.05,
    });
    const apronSlab = new THREE.Mesh(new THREE.BoxGeometry(44, 0.16, 20), padConcreteMat);
    apronSlab.position.set(0, -0.06, 0);
    apronSlab.receiveShadow = true;
    this.scene.add(apronSlab);

    // 4. Heavy Industrial Overhead Steel Bridge Crane & Floodlights behind tables (z = -12.5m)
    this.buildOverheadTestingGantry();

    // 5. Safety Perimeter Bollards & Light Poles around test apron
    this.buildPerimeterContext();

    // 6. Distant Real-World City Skyline Silhouettes for urban architectural scale
    this.buildDistantCitySkyline();
  }

  private buildOverheadTestingGantry(): void {
    const gantryGroup = new THREE.Group();
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x2f3946,
      roughness: 0.48,
      metalness: 0.78,
    });
    const craneYellowMat = new THREE.MeshStandardMaterial({
      color: 0xd99b1e,
      roughness: 0.45,
      metalness: 0.35,
    });

    const gantryZ = -17.5;
    const gantryH = 40;
    const spanX = 42;

    // Twin heavy vertical steel lattice portal legs
    for (const sx of [-1, 1]) {
      const legX = sx * (spanX * 0.5);
      for (const lz of [-1.2, 1.2]) {
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.65, gantryH, 0.65), steelMat);
        col.position.set(legX, gantryH * 0.5, gantryZ + lz);
        col.castShadow = true;
        col.receiveShadow = true;
        gantryGroup.add(col);
      }
      // Cross tie between leg columns
      for (let h = 6; h < gantryH; h += 7) {
        const tie = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, 2.8), steelMat);
        tie.position.set(legX, h, gantryZ);
        gantryGroup.add(tie);
      }
    }

    // Overhead yellow bridge crane girder
    const bridgeBeam = new THREE.Mesh(new THREE.BoxGeometry(spanX + 3, 1.65, 2.2), craneYellowMat);
    bridgeBeam.position.set(0, gantryH + 0.6, gantryZ);
    bridgeBeam.castShadow = true;
    gantryGroup.add(bridgeBeam);

    // Crane trolley & overhead industrial floodlight banks
    const trolley = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.1, 2.6), steelMat);
    trolley.position.set(4.5, gantryH + 1.5, gantryZ);
    gantryGroup.add(trolley);

    const lampFaceMat = new THREE.MeshBasicMaterial({ color: 0xfff3d6 });
    for (const lx of [-10, 0, 10]) {
      const fixture = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.5, 0.45), steelMat);
      fixture.position.set(lx, gantryH - 0.5, gantryZ + 1.2);
      const lens = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.35), lampFaceMat);
      lens.position.set(lx, gantryH - 0.5, gantryZ + 1.44);
      gantryGroup.add(fixture, lens);
    }

    this.scene.add(gantryGroup);
  }

  private buildPerimeterContext(): void {
    const bollardMat = new THREE.MeshStandardMaterial({
      color: 0xeab308,
      roughness: 0.45,
      metalness: 0.25,
    });
    const darkBaseMat = new THREE.MeshStandardMaterial({
      color: 0x1f2937,
      roughness: 0.6,
      metalness: 0.6,
    });

    const bollardGeo = new THREE.CylinderGeometry(0.14, 0.14, 1.05, 12);
    const baseGeo = new THREE.CylinderGeometry(0.2, 0.22, 0.12, 12);

    // Safety bollards flanking front apron corners
    for (let x = -20; x <= 20; x += 5) {
      if (Math.abs(x) < 12) continue;
      for (const z of [9.6, -9.6]) {
        const b = new THREE.Mesh(bollardGeo, bollardMat);
        b.position.set(x, 0.55, z);
        b.castShadow = true;
        const cap = new THREE.Mesh(baseGeo, darkBaseMat);
        cap.position.set(x, 0.08, z);
        this.scene.add(b, cap);
      }
    }

    // Concrete test-yard barrier walls at left & right flanks
    const barrierTex = createConcreteTexture('#707882', 16);
    const barrierMat = new THREE.MeshStandardMaterial({
      color: 0x8d95a0,
      map: barrierTex,
      roughness: 0.9,
      metalness: 0.04,
    });
    for (const bx of [-27, 27]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.4, 26), barrierMat);
      wall.position.set(bx, 1.2, -2);
      wall.castShadow = true;
      wall.receiveShadow = true;
      this.scene.add(wall);
    }
  }

  private buildDistantCitySkyline(): void {
    const cityGroup = new THREE.Group();
    const bldgMat = new THREE.MeshStandardMaterial({
      color: 0x202b3a,
      roughness: 0.78,
      metalness: 0.25,
    });
    const litWindowMat = new THREE.MeshBasicMaterial({
      color: 0xfde2b8,
      transparent: true,
      opacity: 0.45,
    });

    let seed = 2026;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    // Distant city buildings forming an authentic horizon silhouette behind & flanking the yard
    for (let i = 0; i < 42; i++) {
      const angle = -Math.PI * 0.92 + (i / 41) * Math.PI * 0.84; // Behind & sides (-Z semicircle)
      const dist = 85 + rand() * 75;
      const x = Math.cos(angle) * dist * 1.25;
      const z = Math.sin(angle) * dist - 22;
      const w = 8 + rand() * 14;
      const d = 8 + rand() * 14;
      const h = 14 + rand() * 44;

      const tower = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bldgMat);
      tower.position.set(x, h * 0.5 - 0.1, z);
      cityGroup.add(tower);

      // Subtle warm window accent strips on taller distant buildings
      if (h > 26 && rand() > 0.35) {
        const strip = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.65, 0.35), litWindowMat);
        strip.position.set(x, h * (0.55 + rand() * 0.25), z + d * 0.51);
        cityGroup.add(strip);
      }
    }

    this.scene.add(cityGroup);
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

  public setCameraPreset(preset: CameraPreset): void {
    this.cameraRig.applyPreset(preset);
  }

  public clearParticles(): void {
    this.particles.clear();
  }

  public resize(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.composer.setSize(width, height);
    this.bloomPass.setSize(width, height);
  }

  public renderFrame(
    groundDispM: number,
    groundAccelG: number,
    stateA: TowerState,
    stateB: TowerState,
    dt: number,
  ): void {
    this.elapsedS += dt;
    const visualGroundX = Math.tanh((groundDispM * VISUAL_DISP_SCALE) / 1.45) * 1.45;

    if (this.splitMode) {
      this.tableA.update(visualGroundX, groundAccelG, stateA.asceLevel, dt);
      this.buildingA.update(
        stateA,
        visualGroundX,
        this.tableA.getPlatenSurfaceY(),
        dt,
        this.elapsedS,
        this.particles,
      );
    }

    this.tableB.update(visualGroundX, groundAccelG, stateB.asceLevel, dt);
    this.buildingB.update(
      stateB,
      visualGroundX,
      this.tableB.getPlatenSurfaceY(),
      dt,
      this.elapsedS,
      this.particles,
    );

    this.particles.update(dt);
    this.cameraRig.update(this.camera, dt);

    const shockAmp =
      (stateA.hasCollapsed && this.splitMode) || Math.abs(groundAccelG) > 0.45
        ? Math.min(0.055, Math.abs(groundAccelG) * 0.06)
        : 0;
    if (shockAmp > 0.002) {
      this.cameraShockPhase += dt * 45;
      const dx = Math.sin(this.cameraShockPhase) * shockAmp;
      const dy = Math.cos(this.cameraShockPhase * 1.3) * shockAmp * 0.7;
      this.camera.position.x += dx;
      this.camera.position.y += dy;
      this.composer.render();
      this.camera.position.x -= dx;
      this.camera.position.y -= dy;
    } else {
      this.composer.render();
    }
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
    this.envRT.dispose();
    this.pmremGenerator.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
