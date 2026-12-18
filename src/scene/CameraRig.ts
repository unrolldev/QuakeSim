import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type CameraPreset = 'overview' | 'tmd' | 'isolator' | 'elevation' | 'orbit';

/**
 * Smooth cubic-eased camera rig with FOV compression for hero presets,
 * seamless OrbitControls interruption, and immediate snap mode for deterministic captures.
 */
export class CameraRig {
  public readonly controls: OrbitControls;

  private activePreset: CameraPreset = 'overview';
  private isTransitioning = false;
  private autoOrbitEnabled = false;
  private transitionProgress = 1;
  private transitionDuration = 0.85;

  private startPos = new THREE.Vector3(0, 22, 78);
  private startTarget = new THREE.Vector3(0, 12, 0);
  private startFov = 42;

  private desiredPos = new THREE.Vector3(0, 22, 78);
  private desiredTarget = new THREE.Vector3(0, 12, 0);
  private desiredFov = 42;

  private roofHeightM = 28;
  private splitMode = true;
  private focusTowerX = 10.0;

  private camera: THREE.PerspectiveCamera;

  constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.camera = camera;
    this.controls = new OrbitControls(camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.055;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 150;
    this.controls.target.copy(this.desiredTarget);

    // Stop automated preset tween as soon as the user manually orbits/pans/zooms
    this.controls.addEventListener('start', () => {
      this.isTransitioning = false;
      this.transitionProgress = 1;
      if (this.autoOrbitEnabled) {
        this.autoOrbitEnabled = false;
        this.controls.autoRotate = false;
      }
    });

    this.computePresetPose('overview');
    this.snapToDesired();
  }

  public setSceneGeometry(roofHeightM: number, splitMode: boolean): void {
    this.roofHeightM = roofHeightM;
    this.splitMode = splitMode;
    this.focusTowerX = splitMode ? 10.0 : 0;
    if (this.isTransitioning || this.activePreset === 'overview') {
      this.computePresetPose(this.activePreset);
      if (!this.isTransitioning) {
        this.snapToDesired();
      }
    }
  }

  public applyPreset(preset: CameraPreset, immediate = false): void {
    this.activePreset = preset;
    this.autoOrbitEnabled = preset === 'orbit';
    this.controls.autoRotate = this.autoOrbitEnabled;
    this.controls.autoRotateSpeed = 0.95;

    this.startPos.copy(this.camera.position);
    this.startTarget.copy(this.controls.target);
    this.startFov = this.camera.fov;

    this.computePresetPose(preset);

    if (immediate) {
      this.snapToDesired();
    } else {
      this.transitionProgress = 0;
      this.isTransitioning = true;
    }
  }

  private snapToDesired(): void {
    this.isTransitioning = false;
    this.transitionProgress = 1;
    this.camera.position.copy(this.desiredPos);
    this.controls.target.copy(this.desiredTarget);
    if (Math.abs(this.camera.fov - this.desiredFov) > 0.01) {
      this.camera.fov = this.desiredFov;
      this.camera.updateProjectionMatrix();
    }
    this.controls.update();
  }

  public getPreset(): CameraPreset {
    return this.activePreset;
  }

  private computePresetPose(preset: CameraPreset): void {
    const h = Math.max(10, this.roofHeightM);
    const towerX = this.focusTowerX;

    switch (preset) {
      case 'overview': {
        // Hero architectural showcase composition: frames both shake tables & TMD penthouses
        // in the unobstructed center-right 86%+ 3D stage with clean headroom below top KPI strip.
        const dist = this.splitMode ? Math.max(79, h * 2.82) : Math.max(54, h * 1.92);
        const offsetX = this.splitMode ? -1.4 : -0.6;
        this.desiredTarget.set(offsetX, h * 0.49, 0);
        this.desiredPos.set(offsetX + 4.8, h * 0.55 + 4.4, dist);
        this.desiredFov = 42;
        break;
      }
      case 'tmd': {
        // Cinematic telephoto close-up framing the Taipei-101 brushed-gold pendulum & dampers
        // centered cleanly below the top KPI strip and clear of the left CAD rail.
        this.desiredTarget.set(towerX - 0.55, h + 2.35, 0);
        this.desiredPos.set(towerX + 6.9, h + 5.15, 12.8);
        this.desiredFov = 35;
        break;
      }
      case 'isolator': {
        // Tight engineering framing on laminated lead-rubber bearings & platen actuators
        this.desiredTarget.set(towerX - 0.4, 1.35, 0);
        this.desiredPos.set(towerX + 6.4, 2.55, 10.4);
        this.desiredFov = 35;
        break;
      }
      case 'elevation': {
        const dist = this.splitMode ? Math.max(72, h * 2.55) : Math.max(48, h * 1.8);
        const offsetX = this.splitMode ? -1.8 : -0.8;
        this.desiredTarget.set(offsetX, h * 0.48, 0);
        this.desiredPos.set(offsetX, h * 0.5, dist);
        this.desiredFov = 36;
        break;
      }
      case 'orbit': {
        const offsetX = this.splitMode ? -1.6 : -0.6;
        this.desiredTarget.set(offsetX, h * 0.46, 0);
        this.desiredPos.set(14, h * 0.58 + 5, this.splitMode ? 58 : 38);
        this.desiredFov = 42;
        break;
      }
    }
  }

  public update(camera: THREE.PerspectiveCamera, dt: number): void {
    if (this.isTransitioning) {
      this.transitionProgress = Math.min(
        1,
        this.transitionProgress + Math.min(0.05, dt) / this.transitionDuration,
      );
      // Quintic smoothstep (zero velocity & acceleration at start and end)
      const t = this.transitionProgress;
      const ease = t * t * t * (t * (t * 6 - 15) + 10);

      camera.position.lerpVectors(this.startPos, this.desiredPos, ease);
      this.controls.target.lerpVectors(this.startTarget, this.desiredTarget, ease);
      const nextFov = this.startFov + (this.desiredFov - this.startFov) * ease;
      if (Math.abs(camera.fov - nextFov) > 0.01) {
        camera.fov = nextFov;
        camera.updateProjectionMatrix();
      }

      if (this.transitionProgress >= 1) {
        this.isTransitioning = false;
      }
    }
    this.controls.update();
  }

  public dispose(): void {
    this.controls.dispose();
  }
}
