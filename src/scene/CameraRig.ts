import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type CameraPreset = 'overview' | 'tmd' | 'isolator' | 'elevation' | 'orbit';

export class CameraRig {
  public readonly controls: OrbitControls;

  private activePreset: CameraPreset = 'overview';
  private isTransitioning = false;
  private autoOrbitEnabled = false;

  private desiredPos = new THREE.Vector3(0, 22, 46);
  private desiredTarget = new THREE.Vector3(0, 12, 0);

  private roofHeightM = 28;
  private splitMode = true;
  private focusTowerX = 10.0;

  constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.controls = new OrbitControls(camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 140;
    this.controls.target.copy(this.desiredTarget);

    // Stop automated preset tween as soon as the user manually orbits/pans/zooms
    this.controls.addEventListener('start', () => {
      this.isTransitioning = false;
      if (this.autoOrbitEnabled) {
        this.autoOrbitEnabled = false;
        this.controls.autoRotate = false;
      }
    });

    this.computePresetPose('overview');
    camera.position.copy(this.desiredPos);
    this.controls.target.copy(this.desiredTarget);
    this.controls.update();
  }

  public setSceneGeometry(roofHeightM: number, splitMode: boolean): void {
    this.roofHeightM = roofHeightM;
    this.splitMode = splitMode;
    this.focusTowerX = splitMode ? 10.0 : 0;
    if (this.isTransitioning || this.activePreset === 'overview') {
      this.computePresetPose(this.activePreset);
    }
  }

  public applyPreset(preset: CameraPreset): void {
    this.activePreset = preset;
    this.autoOrbitEnabled = preset === 'orbit';
    this.controls.autoRotate = this.autoOrbitEnabled;
    this.controls.autoRotateSpeed = 1.1;
    this.computePresetPose(preset);
    this.isTransitioning = true;
  }

  public getPreset(): CameraPreset {
    return this.activePreset;
  }

  private computePresetPose(preset: CameraPreset): void {
    const h = Math.max(10, this.roofHeightM);
    const towerX = this.focusTowerX;

    switch (preset) {
      case 'overview': {
        // Frame both full towers (including rooftop TMD penthouse & hydraulic shake tables) cleanly between KPI ribbon and bottom dock
        const dist = this.splitMode ? Math.max(84, h * 3.0) : Math.max(54, h * 1.95);
        const offsetX = this.splitMode ? -4.8 : -2.6;
        this.desiredTarget.set(offsetX, h * 0.4, 0);
        this.desiredPos.set(offsetX + 5.5, h * 0.55 + 6.5, dist);
        break;
      }
      case 'tmd': {
        this.desiredTarget.set(towerX - 1.2, h + 2.6, 0);
        this.desiredPos.set(towerX + 6.2, h + 6.2, 9.6);
        break;
      }
      case 'isolator': {
        this.desiredTarget.set(towerX - 1.0, 1.4, 0);
        this.desiredPos.set(towerX + 6.4, 2.8, 9.8);
        break;
      }
      case 'elevation': {
        const dist = this.splitMode ? Math.max(86, h * 3.05) : Math.max(56, h * 2.0);
        const offsetX = this.splitMode ? -4.8 : -2.6;
        this.desiredTarget.set(offsetX, h * 0.4, 0);
        this.desiredPos.set(offsetX, h * 0.42, dist);
        break;
      }
      case 'orbit': {
        const offsetX = this.splitMode ? -4.0 : -2.0;
        this.desiredTarget.set(offsetX, h * 0.38, 0);
        this.desiredPos.set(16, h * 0.62 + 6, this.splitMode ? 62 : 42);
        break;
      }
    }
  }

  public update(camera: THREE.PerspectiveCamera, dt: number): void {
    if (this.isTransitioning) {
      const alpha = 1 - Math.exp(-5.2 * Math.min(0.05, dt));
      camera.position.lerp(this.desiredPos, alpha);
      this.controls.target.lerp(this.desiredTarget, alpha);

      if (
        camera.position.distanceTo(this.desiredPos) < 0.08 &&
        this.controls.target.distanceTo(this.desiredTarget) < 0.08
      ) {
        this.isTransitioning = false;
      }
    }
    this.controls.update();
  }

  public dispose(): void {
    this.controls.dispose();
  }
}
