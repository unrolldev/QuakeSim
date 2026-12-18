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
import { ShakeTable3D } from './ShakeTable3D';

export interface ProjectedLabel {
  x: number;
  y: number;
  visible: boolean;
}

/**
 * AAA WebGL2 Studio Laboratory Scene with PBR reflections, procedural grid floor,
 * UnrealBloomPass post-processing, dual hydraulic shake tables, and particle VFX.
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
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x060911);
    this.scene.fog = new THREE.FogExp2(0x060911, 0.0085);

    this.camera = new THREE.PerspectiveCamera(44, width / height, 0.25, 350);

    // Procedural studio HDR-like reflections for glass & brushed gold/steel PBR
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.envRT = this.pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.72;

    this.setupLightingAndFloor();

    this.cameraRig = new CameraRig(this.camera, this.renderer.domElement);
    this.particles = new ParticleSystem3D();
    this.scene.add(this.particles.group);

    // Tower A (Left Baseline) & Tower B (Right Retrofitted)
    this.tableA = new ShakeTable3D('TOWER A // UNPROTECTED BASELINE', 0xf43f5e);
    this.tableB = new ShakeTable3D('TOWER B // RETROFIT LABORATORY', 0x22d3ee);
    this.buildingA = new BuildingMesh3D();
    this.buildingB = new BuildingMesh3D();

    this.stationA.add(this.tableA.group, this.buildingA.group);
    this.stationB.add(this.tableB.group, this.buildingB.group);
    this.stationA.position.set(-10.0, 0, 0);
    this.stationB.position.set(10.0, 0, 0);
    this.scene.add(this.stationA, this.stationB);

    // Post-processing pipeline (RenderPass -> UnrealBloomPass -> OutputPass)
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.composer.setSize(width, height);

    const renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.38, // subtle glowing stress & spark bloom
      0.35,
      0.86,
    );
    const outputPass = new OutputPass();

    this.composer.addPass(renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(outputPass);
  }

  private setupLightingAndFloor(): void {
    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x090d16, 0.55);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xf0f7ff, 2.2);
    keyLight.position.set(22, 46, 28);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 5;
    keyLight.shadow.camera.far = 140;
    const d = 36;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    this.scene.add(keyLight);

    // Cool cyan architectural fill light from right
    const cyanRim = new THREE.DirectionalLight(0x38bdf8, 0.85);
    cyanRim.position.set(34, 18, -24);
    this.scene.add(cyanRim);

    // Subtle warm amber rim from back-left
    const warmRim = new THREE.DirectionalLight(0xf59e0b, 0.65);
    warmRim.position.set(-34, 22, -26);
    this.scene.add(warmRim);

    // Precision blueprint dark-slate laboratory floor
    const floorTex = this.createBlueprintFloorTexture();
    const floorGeo = new THREE.PlaneGeometry(240, 240);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0b101b,
      map: floorTex,
      roughness: 0.55,
      metalness: 0.35,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -0.01;
    floorMesh.receiveShadow = true;
    this.scene.add(floorMesh);
  }

  private createBlueprintFloorTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#080d17';
    ctx.fillRect(0, 0, 512, 512);

    // Minor 1m grid
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.065)';
    ctx.lineWidth = 1;
    const minor = 32;
    for (let i = 0; i <= 512; i += minor) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }

    // Major 4m blueprint lines
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.lineWidth = 1.5;
    const major = 128;
    for (let i = 0; i <= 512; i += major) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(18, 18);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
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

    // Subtle micro-camera shock during active collapse/severe PGA (>0.35g)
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
