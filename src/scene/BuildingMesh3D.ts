import * as THREE from 'three';
import { ASCE_LIMITS, MATERIALS } from '../physics/materials';
import { BuildingParams, RetrofitParams, StructuralSystem, TowerState } from '../physics/types';
import { ParticleSystem3D } from './ParticleSystem3D';

export const VISUAL_DISP_SCALE = 2.4;

interface StoryVisual {
  floorGroup: THREE.Group;
  slabMesh: THREE.Mesh;
  slabXrayEdges: THREE.LineSegments;
  interiorGlowMesh: THREE.Mesh;
  glassPanels: THREE.Mesh[];
  mullions: THREE.Mesh[];
  columnGroup: THREE.Group;
  columnMat: THREE.MeshStandardMaterial;
  braceGroup: THREE.Group;
  braceLinks: Array<{
    mesh: THREE.Mesh;
    botX: number;
    botZ: number;
    topX: number;
    topZ: number;
  }>;
}

interface IsolatorVisual {
  pivotGroup: THREE.Group;
  xLocal: number;
  zLocal: number;
}

interface LinkVisual {
  mesh: THREE.Mesh;
  anchor: THREE.Vector3;
  targetOffset: THREE.Vector3;
}

const TRAIL_POINTS = 72;
const UP_VEC = new THREE.Vector3(0, 1, 0);
const TMP_A = new THREE.Vector3();
const TMP_B = new THREE.Vector3();
const TMP_DIR = new THREE.Vector3();
const TMP_COLOR_SAFE = new THREE.Color(0x10b981);
const TMP_COLOR_CYAN = new THREE.Color(0x22d3ee);
const TMP_COLOR_WARN = new THREE.Color(0xf59e0b);
const TMP_COLOR_FAIL = new THREE.Color(0xff1e42);
const TMP_COLOR_OUT = new THREE.Color();

/**
 * Procedural 3D structural skyscraper synced frame-by-frame to RK4 physics state.
 * Supports Architectural Glass Mode, X-Ray CAD Mode, Von Mises Stress Heatmap,
 * Taipei-101-style 3D TMD pendulum, Lead-Rubber Base Isolators, Cross-Bracing, and Mode Ghost.
 */
export class BuildingMesh3D {
  public readonly group = new THREE.Group();

  private retrofitParams!: RetrofitParams;
  private system!: StructuralSystem;

  private baseElevationY = 0;
  private isolatorHeight = 1.05;
  private buildingWidth = 7.2;

  private baseSlabGroup = new THREE.Group();
  private isolatorGroup = new THREE.Group();
  private isolators: IsolatorVisual[] = [];
  private storyVisuals: StoryVisual[] = [];

  // Rooftop & TMD
  private roofGroup = new THREE.Group();
  private beaconMat: THREE.MeshBasicMaterial | null = null;
  private tmdSphereGroup = new THREE.Group();
  private tmdCables: LinkVisual[] = [];
  private tmdDampers: LinkVisual[] = [];
  private tmdTrailPositions = new Float32Array(TRAIL_POINTS * 3);
  private tmdTrailLine: THREE.Line | null = null;
  private tmdTrailFilled = false;
  private penthouseGlassPanels: THREE.Mesh[] = [];

  // Mode shape hologram ghost
  private modeGhostGroup = new THREE.Group();
  private modeGhostFloors: THREE.LineSegments[] = [];
  private activeModeOverlay: 0 | 1 | 2 | 3 = 0;

  private xrayMode = false;
  private beaconPhase = 0;
  private sparkCooldown = 0;

  // Shared reusable materials updated cleanly
  private slabMat!: THREE.MeshStandardMaterial;
  private glassMat!: THREE.MeshPhysicalMaterial;
  private mullionMat!: THREE.MeshStandardMaterial;
  private xraySlabMat!: THREE.MeshBasicMaterial;

  public rebuild(
    building: BuildingParams,
    retrofit: RetrofitParams,
    system: StructuralSystem,
  ): void {
    this.disposeChildren();

    this.retrofitParams = retrofit;
    this.system = system;

    const matSpec = MATERIALS[building.material];
    const n = system.stories;
    const h = system.storyHeightM;
    const w = this.buildingWidth;
    const halfW = w * 0.5;

    this.slabMat = new THREE.MeshStandardMaterial({
      color: matSpec.slabColor,
      roughness: 0.45,
      metalness: 0.4,
    });
    this.xraySlabMat = new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x38bdf8,
      roughness: 0.08,
      metalness: 0.15,
      transmission: 0.0,
      transparent: true,
      opacity: 0.26,
      envMapIntensity: 1.8,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.mullionMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.35,
      metalness: 0.85,
    });

    this.baseElevationY = retrofit.baseIsolationEnabled ? this.isolatorHeight : 0.08;

    // 1. Lead-Rubber Base Isolators (when enabled)
    this.isolatorGroup = new THREE.Group();
    this.isolators = [];
    if (retrofit.baseIsolationEnabled) {
      const rubberMat = new THREE.MeshStandardMaterial({
        color: 0x111827,
        roughness: 0.8,
        metalness: 0.15,
      });
      const shimMat = new THREE.MeshStandardMaterial({
        color: 0x94a3b8,
        roughness: 0.25,
        metalness: 0.9,
      });
      const coords = [-2.75, 0, 2.75];
      for (const ix of coords) {
        for (const iz of coords) {
          const stack = new THREE.Group();
          stack.position.set(ix, 0, iz);

          // Top and bottom steel mounting flanges
          const flangeGeo = new THREE.CylinderGeometry(0.54, 0.54, 0.08, 16);
          const botFlange = new THREE.Mesh(flangeGeo, shimMat);
          botFlange.position.y = 0.04;
          const topFlange = new THREE.Mesh(flangeGeo, shimMat);
          topFlange.position.y = this.isolatorHeight - 0.04;

          // Pivot shearing body
          const pivotGroup = new THREE.Group();
          pivotGroup.position.set(0, this.isolatorHeight * 0.5, 0);
          const core = new THREE.Mesh(
            new THREE.CylinderGeometry(0.42, 0.42, this.isolatorHeight - 0.14, 16),
            rubberMat,
          );
          pivotGroup.add(core);
          // Alternating steel lamination shims
          for (let s = -2; s <= 2; s++) {
            const shim = new THREE.Mesh(
              new THREE.CylinderGeometry(0.45, 0.45, 0.04, 16),
              shimMat,
            );
            shim.position.y = s * 0.16;
            pivotGroup.add(shim);
          }

          stack.add(botFlange, topFlange, pivotGroup);
          this.isolatorGroup.add(stack);
          this.isolators.push({ pivotGroup, xLocal: ix, zLocal: iz });
        }
      }
    }
    this.group.add(this.isolatorGroup);

    // 2. Ground Base Slab / Transfer Girder
    this.baseSlabGroup = new THREE.Group();
    this.baseSlabGroup.position.y = this.baseElevationY;
    const baseSlab = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.5, 0.36, w + 0.5),
      this.slabMat,
    );
    baseSlab.position.y = 0.18;
    baseSlab.castShadow = true;
    baseSlab.receiveShadow = true;
    this.baseSlabGroup.add(baseSlab);
    this.group.add(this.baseSlabGroup);

    // 3. Superstructure Stories (0..N-1)
    this.storyVisuals = [];
    const colGeo = new THREE.BoxGeometry(0.32, h, 0.32);
    const braceGeo = new THREE.CylinderGeometry(0.065, 0.065, 1.0, 8);
    const colOffsets: Array<[number, number]> = [
      [-halfW + 0.25, -halfW + 0.25],
      [halfW - 0.25, -halfW + 0.25],
      [-halfW + 0.25, halfW - 0.25],
      [halfW - 0.25, halfW - 0.25],
      [0, -halfW + 0.25],
      [0, halfW - 0.25],
      [-halfW + 0.25, 0],
      [halfW - 0.25, 0],
    ];

    for (let i = 0; i < n; i++) {
      const floorGroup = new THREE.Group();
      const floorY = this.baseElevationY + (i + 1) * h;
      floorGroup.position.set(0, floorY, 0);

      // Floor slab
      const slabGeo = new THREE.BoxGeometry(w + 0.2, 0.32, w + 0.2);
      const slabMesh = new THREE.Mesh(slabGeo, this.slabMat);
      slabMesh.castShadow = true;
      slabMesh.receiveShadow = true;

      // X-Ray wireframe edge outline for slab
      const slabEdgesGeo = new THREE.EdgesGeometry(slabGeo);
      const slabXrayEdges = new THREE.LineSegments(
        slabEdgesGeo,
        new THREE.LineBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.7,
        }),
      );
      slabXrayEdges.visible = false;

      // Subtle architectural interior floor glow box
      const interiorGlowMesh = new THREE.Mesh(
        new THREE.BoxGeometry(w - 1.2, 0.14, w - 1.2),
        new THREE.MeshStandardMaterial({
          color: 0x1e293b,
          emissive: 0xbae6fd,
          emissiveIntensity: 0.28,
          roughness: 0.6,
        }),
      );
      interiorGlowMesh.position.y = -0.22;

      floorGroup.add(slabMesh, slabXrayEdges, interiorGlowMesh);

      // Columns spanning from story below up to this floor slab (centered at -h/2 inside a separate group)
      const columnMat = new THREE.MeshStandardMaterial({
        color: TMP_COLOR_SAFE,
        emissive: TMP_COLOR_SAFE,
        emissiveIntensity: 0.28,
        roughness: 0.28,
        metalness: 0.78,
      });

      const columnGroup = new THREE.Group();
      columnGroup.position.set(0, this.baseElevationY + (i + 0.5) * h, 0);
      for (const [cx, cz] of colOffsets) {
        const col = new THREE.Mesh(colGeo, columnMat);
        col.position.set(cx, 0, cz);
        col.castShadow = true;
        columnGroup.add(col);
      }

      // Curtain wall glass & mullions attached to columnGroup so glass shears smoothly with frame!
      const glassPanels: THREE.Mesh[] = [];
      const mullions: THREE.Mesh[] = [];
      const panelH = h - 0.34;
      const panelW = w - 0.1;

      const frontGlass = new THREE.Mesh(
        new THREE.PlaneGeometry(panelW, panelH),
        this.glassMat,
      );
      frontGlass.position.set(0, 0, halfW - 0.02);
      const backGlass = frontGlass.clone();
      backGlass.position.set(0, 0, -halfW + 0.02);
      backGlass.rotation.y = Math.PI;

      const leftGlass = new THREE.Mesh(
        new THREE.PlaneGeometry(panelW, panelH),
        this.glassMat,
      );
      leftGlass.position.set(-halfW + 0.02, 0, 0);
      leftGlass.rotation.y = -Math.PI / 2;
      const rightGlass = leftGlass.clone();
      rightGlass.position.set(halfW - 0.02, 0, 0);
      rightGlass.rotation.y = Math.PI / 2;

      glassPanels.push(frontGlass, backGlass, leftGlass, rightGlass);
      columnGroup.add(frontGlass, backGlass, leftGlass, rightGlass);

      // Architectural mullions along facades
      const mullionGeo = new THREE.BoxGeometry(0.08, panelH, 0.08);
      for (const mOff of [-1.8, 1.8]) {
        const mF = new THREE.Mesh(mullionGeo, this.mullionMat);
        mF.position.set(mOff, 0, halfW - 0.01);
        const mB = new THREE.Mesh(mullionGeo, this.mullionMat);
        mB.position.set(mOff, 0, -halfW + 0.01);
        const mL = new THREE.Mesh(mullionGeo, this.mullionMat);
        mL.position.set(-halfW + 0.01, 0, mOff);
        const mR = new THREE.Mesh(mullionGeo, this.mullionMat);
        mR.position.set(halfW - 0.01, 0, mOff);
        mullions.push(mF, mB, mL, mR);
        columnGroup.add(mF, mB, mL, mR);
      }

      // Diagonal Steel Cross-Bracing (when enabled)
      const braceGroup = new THREE.Group();
      const braceLinks: StoryVisual['braceLinks'] = [];
      if (retrofit.crossBracingEnabled) {
        const edge = halfW - 0.25;
        const pairs: Array<[number, number, number, number]> = [
          // Front facade X-brace
          [-edge, edge, edge, edge],
          [edge, edge, -edge, edge],
          // Back facade X-brace
          [-edge, -edge, edge, -edge],
          [edge, -edge, -edge, -edge],
          // Left facade X-brace
          [-edge, -edge, -edge, edge],
          [-edge, edge, -edge, -edge],
          // Right facade X-brace
          [edge, -edge, edge, edge],
          [edge, edge, edge, -edge],
        ];
        for (const [bx, bz, tx, tz] of pairs) {
          const braceMesh = new THREE.Mesh(braceGeo, columnMat);
          braceGroup.add(braceMesh);
          braceLinks.push({ mesh: braceMesh, botX: bx, botZ: bz, topX: tx, topZ: tz });
        }
      }

      this.group.add(floorGroup, columnGroup, braceGroup);
      this.storyVisuals.push({
        floorGroup,
        slabMesh,
        slabXrayEdges,
        interiorGlowMesh,
        glassPanels,
        mullions,
        columnGroup,
        columnMat,
        braceGroup,
        braceLinks,
      });
    }

    // 4. Rooftop Parapet, Aviation Beacon & Taipei-101 Tuned Mass Damper Penthouse
    const roofY = this.baseElevationY + n * h;
    this.roofGroup = new THREE.Group();
    this.roofGroup.position.set(0, roofY, 0);

    // Rooftop crown parapet & spire beacon
    const parapetMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.35,
      metalness: 0.85,
    });
    const parapetW = w + 0.25;
    const pFront = new THREE.Mesh(new THREE.BoxGeometry(parapetW, 0.45, 0.16), parapetMat);
    pFront.position.set(0, 0.32, parapetW * 0.5 - 0.08);
    const pBack = pFront.clone();
    pBack.position.z = -parapetW * 0.5 + 0.08;
    const pLeft = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.45, parapetW), parapetMat);
    pLeft.position.set(-parapetW * 0.5 + 0.08, 0.32, 0);
    const pRight = pLeft.clone();
    pRight.position.x = parapetW * 0.5 - 0.08;
    this.roofGroup.add(pFront, pBack, pLeft, pRight);

    // Aviation beacon mast
    const mastX = retrofit.tmdEnabled ? -3.1 : 0;
    const mastZ = retrofit.tmdEnabled ? -3.1 : 0;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 2.2, 8), parapetMat);
    mast.position.set(mastX, 1.2, mastZ);
    this.beaconMat = new THREE.MeshBasicMaterial({ color: 0xff3b3b });
    const beaconBulb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 12), this.beaconMat);
    beaconBulb.position.set(mastX, 2.35, mastZ);
    this.roofGroup.add(mast, beaconBulb);

    this.tmdCables = [];
    this.tmdDampers = [];
    this.tmdTrailLine = null;
    this.tmdTrailPositions.fill(0);
    this.tmdTrailFilled = false;
    this.penthouseGlassPanels = [];

    if (retrofit.tmdEnabled) {
      this.buildTmdPenthouse(retrofit.tmdMassRatio);
    }

    this.group.add(this.roofGroup);

    // 5. Mode Shape Ghost Hologram Skeleton
    this.buildModeGhost(n, h, w);

    // Re-apply current X-Ray and Mode Overlay toggles
    this.setXrayMode(this.xrayMode);
    this.setModeOverlay(this.activeModeOverlay);
  }

  private buildTmdPenthouse(massRatio: number): void {
    const phW = 5.8;
    const phH = 4.6;
    const halfPh = phW * 0.5;

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.25,
      metalness: 0.9,
    });
    const pentGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0x67e8f9,
      roughness: 0.05,
      metalness: 0.1,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    // Penthouse corner gantry columns & top ring
    const postGeo = new THREE.BoxGeometry(0.22, phH, 0.22);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const post = new THREE.Mesh(postGeo, frameMat);
        post.position.set(sx * halfPh, phH * 0.5, sz * halfPh);
        this.roofGroup.add(post);
      }
    }

    const beamXGeo = new THREE.BoxGeometry(phW + 0.24, 0.24, 0.24);
    const beamZGeo = new THREE.BoxGeometry(0.24, 0.24, phW + 0.24);
    for (const sz of [-halfPh, halfPh]) {
      const bx = new THREE.Mesh(beamXGeo, frameMat);
      bx.position.set(0, phH, sz);
      this.roofGroup.add(bx);
    }
    for (const sx of [-halfPh, halfPh]) {
      const bz = new THREE.Mesh(beamZGeo, frameMat);
      bz.position.set(sx, phH, 0);
      this.roofGroup.add(bz);
    }

    // Diagonal gantry cross-frame overhead to hold pendulum pivot
    const topCross1 = new THREE.Mesh(
      new THREE.BoxGeometry(phW * 1.38, 0.2, 0.24),
      frameMat,
    );
    topCross1.position.set(0, phH - 0.12, 0);
    topCross1.rotation.y = Math.PI / 4;
    const topCross2 = topCross1.clone();
    topCross2.rotation.y = -Math.PI / 4;
    this.roofGroup.add(topCross1, topCross2);

    // Penthouse glass enclosure
    const glassPanelGeo = new THREE.PlaneGeometry(phW - 0.12, phH - 0.25);
    const pgFront = new THREE.Mesh(glassPanelGeo, pentGlassMat);
    pgFront.position.set(0, phH * 0.5, halfPh);
    const pgBack = pgFront.clone();
    pgBack.position.z = -halfPh;
    pgBack.rotation.y = Math.PI;
    const pgLeft = new THREE.Mesh(glassPanelGeo, pentGlassMat);
    pgLeft.position.set(-halfPh, phH * 0.5, 0);
    pgLeft.rotation.y = -Math.PI / 2;
    const pgRight = pgLeft.clone();
    pgRight.position.x = halfPh;
    pgRight.rotation.y = Math.PI / 2;
    this.penthouseGlassPanels.push(pgFront, pgBack, pgLeft, pgRight);
    this.roofGroup.add(pgFront, pgBack, pgLeft, pgRight);

    // Glowing cyan floor pad inside penthouse
    const pad = new THREE.Mesh(
      new THREE.RingGeometry(1.1, 2.35, 32),
      new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.35,
        side: THREE.DoubleSide,
      }),
    );
    pad.rotation.x = -Math.PI / 2;
    pad.position.y = 0.19;
    this.roofGroup.add(pad);

    // Taipei-101 Brushed-Gold Spherical Pendulum Mass
    const radius = Math.max(0.68, Math.min(1.08, 0.65 + massRatio * 4.5));
    this.tmdSphereGroup = new THREE.Group();
    this.tmdSphereGroup.position.set(0, 1.95, 0);

    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xf5b942,
      emissive: 0x78350f,
      emissiveIntensity: 0.35,
      roughness: 0.18,
      metalness: 0.94,
    });
    const bandMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.3,
      metalness: 0.9,
    });
    const collarMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.85,
      roughness: 0.25,
      metalness: 0.7,
    });

    const sphere = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 24), goldMat);
    sphere.castShadow = true;
    const eqRing = new THREE.Mesh(
      new THREE.TorusGeometry(radius * 1.02, 0.06, 12, 32),
      bandMat,
    );
    eqRing.rotation.x = Math.PI / 2;
    const upperRing = new THREE.Mesh(
      new THREE.TorusGeometry(radius * 0.72, 0.04, 10, 28),
      collarMat,
    );
    upperRing.rotation.x = Math.PI / 2;
    upperRing.position.y = radius * 0.68;

    this.tmdSphereGroup.add(sphere, eqRing, upperRing);
    this.roofGroup.add(this.tmdSphereGroup);

    // 4 Suspension Cables from gantry down to sphere yoke
    const cableMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.2,
      metalness: 0.92,
    });
    const cableGeo = new THREE.CylinderGeometry(0.032, 0.032, 1.0, 8);
    const cableCorners: Array<[number, number]> = [
      [-1.5, -1.5],
      [1.5, -1.5],
      [-1.5, 1.5],
      [1.5, 1.5],
    ];
    for (const [cx, cz] of cableCorners) {
      const cable = new THREE.Mesh(cableGeo, cableMat);
      this.roofGroup.add(cable);
      this.tmdCables.push({
        mesh: cable,
        anchor: new THREE.Vector3(cx, phH - 0.15, cz),
        targetOffset: new THREE.Vector3(cx * 0.14, radius * 0.72, cz * 0.14),
      });
    }

    // 4 Viscous Damper Pistons around base ring
    const damperMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.65,
      roughness: 0.22,
      metalness: 0.85,
    });
    const damperGeo = new THREE.CylinderGeometry(0.06, 0.06, 1.0, 10);
    const damperCorners: Array<[number, number]> = [
      [-2.35, -2.35],
      [2.35, -2.35],
      [-2.35, 2.35],
      [2.35, 2.35],
    ];
    for (const [dx, dz] of damperCorners) {
      const damper = new THREE.Mesh(damperGeo, damperMat);
      this.roofGroup.add(damper);
      this.tmdDampers.push({
        mesh: damper,
        anchor: new THREE.Vector3(dx, 0.35, dz),
        targetOffset: new THREE.Vector3(
          Math.sign(dx) * radius * 0.78,
          -radius * 0.15,
          Math.sign(dz) * radius * 0.78,
        ),
      });
    }

    // 3D Glowing Pendulum Motion Arc Trail
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.tmdTrailPositions, 3),
    );
    const trailMat = new THREE.LineBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.85,
    });
    this.tmdTrailLine = new THREE.Line(trailGeo, trailMat);
    this.tmdTrailLine.frustumCulled = false;
    this.roofGroup.add(this.tmdTrailLine);
  }

  private buildModeGhost(stories: number, h: number, w: number): void {
    this.modeGhostGroup = new THREE.Group();
    this.modeGhostFloors = [];
    const ghostGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(w + 0.55, 0.22, w + 0.55));
    const ghostMat = new THREE.LineBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.82,
    });

    for (let i = 0; i < stories; i++) {
      const seg = new THREE.LineSegments(ghostGeo, ghostMat);
      seg.position.set(0, this.baseElevationY + (i + 1) * h, 0);
      this.modeGhostFloors.push(seg);
      this.modeGhostGroup.add(seg);
    }
    this.modeGhostGroup.visible = false;
    this.group.add(this.modeGhostGroup);
  }

  public setXrayMode(enabled: boolean): void {
    this.xrayMode = enabled;
    for (const story of this.storyVisuals) {
      story.slabMesh.material = enabled ? this.xraySlabMat : this.slabMat;
      story.slabXrayEdges.visible = enabled;
      story.interiorGlowMesh.visible = !enabled;
      for (const glass of story.glassPanels) {
        glass.visible = !enabled;
      }
      for (const mullion of story.mullions) {
        mullion.visible = !enabled;
      }
    }
    for (const pg of this.penthouseGlassPanels) {
      pg.visible = !enabled;
    }
  }

  public setModeOverlay(mode: 0 | 1 | 2 | 3): void {
    this.activeModeOverlay = mode;
    this.modeGhostGroup.visible = mode !== 0;
  }

  public update(
    state: TowerState,
    visualGroundDispX: number,
    tableSurfaceY: number,
    dt: number,
    elapsedS: number,
    particles: ParticleSystem3D,
  ): void {
    this.group.position.set(visualGroundDispX, tableSurfaceY, 0);
    const n = this.system.stories;
    const h = this.system.storyHeightM;

    const baseDispX = state.uBase * VISUAL_DISP_SCALE;
    this.baseSlabGroup.position.x = baseDispX;

    // 1. Shear Lead-Rubber Base Isolators
    if (this.retrofitParams.baseIsolationEnabled && this.isolators.length > 0) {
      const shearAngle = -Math.atan2(baseDispX, this.isolatorHeight);
      const lenScale = Math.hypot(baseDispX, this.isolatorHeight) / this.isolatorHeight;
      const midX = baseDispX * 0.5;
      for (let i = 0; i < this.isolators.length; i++) {
        const iso = this.isolators[i]!;
        iso.pivotGroup.position.x = midX;
        iso.pivotGroup.rotation.z = shearAngle;
        iso.pivotGroup.scale.set(1, lenScale, 1);
      }
    }

    // 2. Superstructure Floors, Columns, Braces & Stress Heatmap
    this.sparkCooldown = Math.max(0, this.sparkCooldown - dt);
    const worldGroupX = this.group.parent ? this.group.parent.position.x : 0;

    for (let i = 0; i < n; i++) {
      const story = this.storyVisuals[i];
      if (!story) continue;

      const uHere = state.u[i]! * VISUAL_DISP_SCALE;
      const uBelow = i === 0 ? baseDispX : state.u[i - 1]! * VISUAL_DISP_SCALE;
      const deltaX = uHere - uBelow;

      // Subtle architectural tilt + plastic collapse lean
      const driftRatio = state.storyDriftRatio[i]!;
      const peakDriftRatio = state.peakStoryDriftRatio[i]!;
      const visualTiltZ = -Math.atan2(deltaX, h) * 0.35;

      story.floorGroup.position.x = uHere;
      story.floorGroup.rotation.z = visualTiltZ;

      // Position and shear structural column cage & curtain walls seamlessly between floors
      const midX = 0.5 * (uHere + uBelow);
      const shearAngle = -Math.atan2(deltaX, h);
      const shearLenScale = Math.hypot(deltaX, h) / h;

      story.columnGroup.position.x = midX;
      story.columnGroup.rotation.z = shearAngle;
      story.columnGroup.scale.set(1, shearLenScale, 1);

      // Cross-bracing links exact corner endpoints
      if (story.braceLinks.length > 0) {
        const yBot = this.baseElevationY + i * h;
        const yTop = yBot + h;
        for (let b = 0; b < story.braceLinks.length; b++) {
          const link = story.braceLinks[b]!;
          TMP_A.set(uBelow + link.botX, yBot, link.botZ);
          TMP_B.set(uHere + link.topX, yTop, link.topZ);
          this.alignCylinder(link.mesh, TMP_A, TMP_B);
        }
      }

      // Live Von Mises Stress Heatmap (blend story ratio + global structural distress gradient)
      const localStress = Math.max(
        driftRatio / ASCE_LIMITS.CP,
        (peakDriftRatio / ASCE_LIMITS.CP) * 0.72,
      );
      const heightFalloff = 1.0 - (i / Math.max(1, n)) * 0.45;
      const globalBleed = (state.maxDriftRatio / ASCE_LIMITS.CP) * 0.58 * heightFalloff;
      const s = Math.min(1.25, Math.max(0, Math.max(localStress, globalBleed)));

      let emissiveInt = 0.25;
      if (s < 0.28) {
        // IO Safe: vibrant emerald-green to cool cyan
        const t = s / 0.28;
        TMP_COLOR_OUT.copy(TMP_COLOR_SAFE).lerp(TMP_COLOR_CYAN, t * 0.45);
        emissiveInt = 0.34 + t * 0.25;
      } else if (s < 0.62) {
        // LS Elevated: cyan -> warm amber
        const t = (s - 0.28) / 0.34;
        TMP_COLOR_OUT.copy(TMP_COLOR_CYAN).lerp(TMP_COLOR_WARN, t);
        emissiveInt = 0.48 + t * 0.6;
      } else {
        // CP / Collapse: amber -> molten crimson with bloom
        const t = Math.min(1, (s - 0.62) / 0.38);
        TMP_COLOR_OUT.copy(TMP_COLOR_WARN).lerp(TMP_COLOR_FAIL, t);
        emissiveInt = 1.05 + t * 1.45;
      }
      story.columnMat.color.copy(TMP_COLOR_OUT);
      story.columnMat.emissive.copy(TMP_COLOR_OUT);
      story.columnMat.emissiveIntensity = emissiveInt;

      // Emit sparks & dust if story breaches Collapse Prevention (2.5% drift)
      if (driftRatio >= ASCE_LIMITS.CP && this.sparkCooldown <= 0) {
        const worldY = tableSurfaceY + this.baseElevationY + (i + 0.5) * h;
        particles.emitFailureBurst(
          worldGroupX + visualGroundDispX + midX,
          worldY,
          0,
          Math.min(2.0, driftRatio / ASCE_LIMITS.CP),
        );
      }
    }
    if (this.sparkCooldown <= 0) {
      this.sparkCooldown = 0.045; // Throttle particle bursts cleanly ~22 Hz
    }

    // 3. Roof, Aviation Beacon & Tuned Mass Damper Kinematics
    const roofX = (state.u[n - 1] ?? 0) * VISUAL_DISP_SCALE;
    this.roofGroup.position.x = roofX;
    this.roofGroup.rotation.z =
      n > 0 ? -Math.atan2((state.u[n - 1]! - (n > 1 ? state.u[n - 2]! : state.uBase)) * VISUAL_DISP_SCALE, h) * 0.3 : 0;

    this.beaconPhase = (this.beaconPhase + dt * 1.8) % 1;
    if (this.beaconMat) {
      const pulse = this.beaconPhase < 0.3 ? 1.0 : 0.2;
      this.beaconMat.color.setRGB(pulse, 0.12 * pulse, 0.12 * pulse);
    }

    if (this.retrofitParams.tmdEnabled) {
      const rawStrokeVis = state.tmdStroke * VISUAL_DISP_SCALE;
      const strokeVis = Math.tanh(rawStrokeVis / 1.85) * 1.85;
      const pendulumY = 1.95 + 0.14 * strokeVis * strokeVis;

      this.tmdSphereGroup.position.set(strokeVis, pendulumY, 0);
      this.tmdSphereGroup.rotation.z = -strokeVis * 0.18;

      for (let i = 0; i < this.tmdCables.length; i++) {
        const cable = this.tmdCables[i]!;
        TMP_B.set(
          strokeVis + cable.targetOffset.x,
          pendulumY + cable.targetOffset.y,
          cable.targetOffset.z,
        );
        this.alignCylinder(cable.mesh, cable.anchor, TMP_B);
      }

      for (let i = 0; i < this.tmdDampers.length; i++) {
        const damper = this.tmdDampers[i]!;
        TMP_B.set(
          strokeVis + damper.targetOffset.x,
          pendulumY + damper.targetOffset.y,
          damper.targetOffset.z,
        );
        this.alignCylinder(damper.mesh, damper.anchor, TMP_B);
      }

      // Append current pendulum position to 3D glowing trail ring buffer
      if (this.tmdTrailLine) {
        const tx = strokeVis;
        const ty = pendulumY - 0.85;
        const tz = 0;
        if (!this.tmdTrailFilled) {
          for (let p = 0; p < TRAIL_POINTS; p++) {
            this.tmdTrailPositions[p * 3] = tx;
            this.tmdTrailPositions[p * 3 + 1] = ty;
            this.tmdTrailPositions[p * 3 + 2] = tz;
          }
          this.tmdTrailFilled = true;
        } else {
          // Shift buffer cleanly so line remains contiguous
          this.tmdTrailPositions.copyWithin(0, 3);
          const last = (TRAIL_POINTS - 1) * 3;
          this.tmdTrailPositions[last] = tx;
          this.tmdTrailPositions[last + 1] = ty;
          this.tmdTrailPositions[last + 2] = tz;
        }
        const attr = this.tmdTrailLine.geometry.getAttribute('position') as THREE.BufferAttribute;
        attr.needsUpdate = true;
      }
    }

    // 4. Mode Shape Hologram Ghost Oscillation
    if (this.activeModeOverlay !== 0) {
      const modeIdx = Math.min(this.activeModeOverlay - 1, this.system.modeShapes.length - 1);
      const shape = this.system.modeShapes[modeIdx];
      if (shape) {
        const freq = this.system.modalFrequenciesHz[modeIdx] ?? 1.0;
        const osc = Math.sin(2 * Math.PI * Math.min(2.2, Math.max(0.45, freq)) * elapsedS);
        const amp = 2.6 * osc;
        for (let i = 0; i < this.modeGhostFloors.length; i++) {
          const ghostSeg = this.modeGhostFloors[i]!;
          ghostSeg.position.x = (shape[i] ?? 0) * amp;
        }
      }
    }
  }

  private alignCylinder(mesh: THREE.Mesh, start: THREE.Vector3, end: THREE.Vector3): void {
    TMP_DIR.subVectors(end, start);
    const len = TMP_DIR.length();
    if (len < 1e-4) return;
    mesh.position.addVectors(start, end).multiplyScalar(0.5);
    TMP_DIR.divideScalar(len);
    mesh.quaternion.setFromUnitVectors(UP_VEC, TMP_DIR);
    mesh.scale.set(1, len, 1);
  }

  public getRoofWorldTopY(tableSurfaceY: number): number {
    return (
      tableSurfaceY +
      this.baseElevationY +
      this.system.stories * this.system.storyHeightM +
      (this.retrofitParams.tmdEnabled ? 5.6 : 1.8)
    );
  }

  private disposeChildren(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments || obj instanceof THREE.Line) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      }
    });
    this.group.clear();
  }

  public dispose(): void {
    this.disposeChildren();
  }
}
