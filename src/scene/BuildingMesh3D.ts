import * as THREE from 'three';
import { ASCE_LIMITS } from '../physics/materials';
import { BuildingParams, MaterialId, RetrofitParams, StructuralSystem, TowerState } from '../physics/types';
import { ParticleSystem3D } from './ParticleSystem3D';
import { createBrickTexture, createConcreteTexture, createTimberTexture } from './ProceduralMaterials';

export const VISUAL_DISP_SCALE = 2.4;

interface StoryVisual {
  floorGroup: THREE.Group;
  slabMesh: THREE.Mesh;
  slabXrayEdges: THREE.LineSegments;
  coreMesh: THREE.Mesh;
  interiorCeilingMesh: THREE.Mesh;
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
  baseColumnColor: THREE.Color;
}

interface IsolatorVisual {
  pivotGroup: THREE.Group;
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
const TMP_COLOR_XRAY_SAFE = new THREE.Color(0x22d3ee);
const TMP_COLOR_WARN = new THREE.Color(0xf59e0b);
const TMP_COLOR_FAIL = new THREE.Color(0xff2238);
const TMP_COLOR_OUT = new THREE.Color();

function getMaterialVisualPreset(material: MaterialId): {
  colHex: number;
  slabHex: number;
  spandrelHex: number;
  glassHex: number;
  glassOpacity: number;
  colRoughness: number;
  colMetalness: number;
  texture?: THREE.CanvasTexture;
} {
  switch (material) {
    case 'concrete':
      return {
        colHex: 0x9aa3ad,
        slabHex: 0x646e7a,
        spandrelHex: 0x4b5563,
        glassHex: 0x1b334b,
        glassOpacity: 0.44,
        colRoughness: 0.85,
        colMetalness: 0.06,
        texture: createConcreteTexture('#7e8792', 20),
      };
    case 'timber':
      return {
        colHex: 0xb77944,
        slabHex: 0x87552b,
        spandrelHex: 0x47362b,
        glassHex: 0x203a4f,
        glassOpacity: 0.34,
        colRoughness: 0.72,
        colMetalness: 0.04,
        texture: createTimberTexture(),
      };
    case 'masonry':
      return {
        colHex: 0x9d5345,
        slabHex: 0x5c4f49,
        spandrelHex: 0x4c3f39,
        glassHex: 0x192a3c,
        glassOpacity: 0.48,
        colRoughness: 0.9,
        colMetalness: 0.02,
        texture: createBrickTexture(),
      };
    case 'steel':
    default:
      return {
        colHex: 0x2b3440,
        slabHex: 0x3b4452,
        spandrelHex: 0x1e2631,
        glassHex: 0x132b42,
        glassOpacity: 0.42,
        colRoughness: 0.32,
        colMetalness: 0.85,
      };
  }
}

/**
 * Photorealistic procedural skyscraper with real architectural materials,
 * central concrete core, warm occupied office interior lighting, ground-floor lobby podium,
 * mechanical crown, realistic glass reflections, Taipei-101 TMD, and FEA stress heatmap.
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

    const preset = getMaterialVisualPreset(building.material);
    const n = system.stories;
    const h = system.storyHeightM;
    const w = this.buildingWidth;
    const halfW = w * 0.5;

    const concreteCoreTex = createConcreteTexture('#5b6470', 18);
    this.slabMat = new THREE.MeshStandardMaterial({
      color: preset.slabHex,
      map: preset.texture ?? concreteCoreTex,
      roughness: 0.65,
      metalness: building.material === 'steel' ? 0.5 : 0.12,
    });
    this.xraySlabMat = new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.2,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.glassMat = new THREE.MeshPhysicalMaterial({
      color: preset.glassHex,
      roughness: 0.06,
      metalness: 0.22,
      reflectivity: 0.92,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      transparent: true,
      opacity: preset.glassOpacity,
      envMapIntensity: 2.3,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.mullionMat = new THREE.MeshStandardMaterial({
      color: preset.spandrelHex,
      roughness: 0.35,
      metalness: 0.8,
    });

    this.baseElevationY = retrofit.baseIsolationEnabled ? this.isolatorHeight : 0.08;

    // 1. Lead-Rubber Base Isolators
    this.isolatorGroup = new THREE.Group();
    this.isolators = [];
    if (retrofit.baseIsolationEnabled) {
      const rubberMat = new THREE.MeshStandardMaterial({
        color: 0x181c22,
        roughness: 0.82,
        metalness: 0.1,
      });
      const shimMat = new THREE.MeshStandardMaterial({
        color: 0xa1aab5,
        roughness: 0.28,
        metalness: 0.88,
      });
      const coords = [-2.75, 0, 2.75];
      for (const ix of coords) {
        for (const iz of coords) {
          const stack = new THREE.Group();
          stack.position.set(ix, 0, iz);

          const flangeGeo = new THREE.CylinderGeometry(0.54, 0.54, 0.08, 16);
          const botFlange = new THREE.Mesh(flangeGeo, shimMat);
          botFlange.position.y = 0.04;
          const topFlange = new THREE.Mesh(flangeGeo, shimMat);
          topFlange.position.y = this.isolatorHeight - 0.04;

          const pivotGroup = new THREE.Group();
          pivotGroup.position.set(0, this.isolatorHeight * 0.5, 0);
          const core = new THREE.Mesh(
            new THREE.CylinderGeometry(0.42, 0.42, this.isolatorHeight - 0.14, 16),
            rubberMat,
          );
          pivotGroup.add(core);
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
          this.isolators.push({ pivotGroup });
        }
      }
    }
    this.group.add(this.isolatorGroup);

    // 2. Ground Architectural Concrete Plinth & Entrance Canopy
    this.baseSlabGroup = new THREE.Group();
    this.baseSlabGroup.position.y = this.baseElevationY;
    const baseSlab = new THREE.Mesh(new THREE.BoxGeometry(w + 0.7, 0.42, w + 0.7), this.slabMat);
    baseSlab.position.y = 0.21;
    baseSlab.castShadow = true;
    baseSlab.receiveShadow = true;

    // Steel architectural entrance canopy projecting slightly on front face
    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(3.8, 0.14, 1.3),
      this.mullionMat,
    );
    canopy.position.set(0, 3.1, halfW + 0.58);
    canopy.castShadow = true;
    this.baseSlabGroup.add(baseSlab, canopy);
    this.group.add(this.baseSlabGroup);

    // 3. Superstructure Stories (0..N-1)
    this.storyVisuals = [];
    const colGeo = new THREE.BoxGeometry(0.36, h, 0.36);
    const braceGeo = new THREE.CylinderGeometry(0.068, 0.068, 1.0, 10);
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x3b424c,
      map: concreteCoreTex,
      roughness: 0.9,
      metalness: 0.05,
    });

    const colOffsets: Array<[number, number]> = [
      [-halfW + 0.24, -halfW + 0.24],
      [halfW - 0.24, -halfW + 0.24],
      [-halfW + 0.24, halfW - 0.24],
      [halfW - 0.24, halfW - 0.24],
      [-1.3, -halfW + 0.24],
      [1.3, -halfW + 0.24],
      [-1.3, halfW - 0.24],
      [1.3, halfW - 0.24],
      [-halfW + 0.24, -1.3],
      [-halfW + 0.24, 1.3],
      [halfW - 0.24, -1.3],
      [halfW - 0.24, 1.3],
    ];

    for (let i = 0; i < n; i++) {
      const floorGroup = new THREE.Group();
      const floorY = this.baseElevationY + (i + 1) * h;
      floorGroup.position.set(0, floorY, 0);

      // Architectural spandrel fascia + structural slab
      const slabGeo = new THREE.BoxGeometry(w + 0.18, 0.44, w + 0.18);
      const slabMesh = new THREE.Mesh(slabGeo, this.slabMat);
      slabMesh.castShadow = true;
      slabMesh.receiveShadow = true;

      const slabEdgesGeo = new THREE.EdgesGeometry(slabGeo);
      const slabXrayEdges = new THREE.LineSegments(
        slabEdgesGeo,
        new THREE.LineBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.72,
        }),
      );
      slabXrayEdges.visible = false;

      // Central reinforced concrete elevator/utility core inside the floor
      const coreMesh = new THREE.Mesh(
        new THREE.BoxGeometry(2.6, h - 0.44, 2.6),
        coreMat,
      );
      coreMesh.position.y = -h * 0.5;
      coreMesh.castShadow = true;
      coreMesh.receiveShadow = true;

      // Warm realistic 3000K-3800K architectural interior office ceiling illumination
      // Subtle floor-to-floor occupancy variation so floors look naturally lived-in
      const isOccupiedBright = (i * 7 + 3) % 5 !== 0;
      const warmTint = i === 0 ? 0xffdfb0 : isOccupiedBright ? 0xfbe3bd : 0x94a3b8;
      const warmInt = i === 0 ? 0.55 : isOccupiedBright ? 0.34 : 0.1;
      const interiorCeilingMesh = new THREE.Mesh(
        new THREE.BoxGeometry(w - 0.85, 0.1, w - 0.85),
        new THREE.MeshStandardMaterial({
          color: 0x1e2530,
          emissive: warmTint,
          emissiveIntensity: warmInt,
          roughness: 0.7,
        }),
      );
      interiorCeilingMesh.position.y = -0.27;

      floorGroup.add(slabMesh, slabXrayEdges, coreMesh, interiorCeilingMesh);

      const baseColumnColor = new THREE.Color(preset.colHex);
      const columnMat = new THREE.MeshStandardMaterial({
        color: baseColumnColor,
        map: preset.texture ?? null,
        emissive: 0x000000,
        emissiveIntensity: 0,
        roughness: preset.colRoughness,
        metalness: preset.colMetalness,
      });

      const columnGroup = new THREE.Group();
      columnGroup.position.set(0, this.baseElevationY + (i + 0.5) * h, 0);
      for (const [cx, cz] of colOffsets) {
        const col = new THREE.Mesh(colGeo, columnMat);
        col.position.set(cx, 0, cz);
        col.castShadow = true;
        col.receiveShadow = true;
        columnGroup.add(col);
      }

      // Reflective architectural curtain glass & fine mullions
      const glassPanels: THREE.Mesh[] = [];
      const mullions: THREE.Mesh[] = [];
      const panelH = h - 0.44;
      const panelW = w - 0.08;

      const frontGlass = new THREE.Mesh(new THREE.PlaneGeometry(panelW, panelH), this.glassMat);
      frontGlass.position.set(0, 0, halfW - 0.02);
      const backGlass = frontGlass.clone();
      backGlass.position.set(0, 0, -halfW + 0.02);
      backGlass.rotation.y = Math.PI;

      const leftGlass = new THREE.Mesh(new THREE.PlaneGeometry(panelW, panelH), this.glassMat);
      leftGlass.position.set(-halfW + 0.02, 0, 0);
      leftGlass.rotation.y = -Math.PI / 2;
      const rightGlass = leftGlass.clone();
      rightGlass.position.set(halfW - 0.02, 0, 0);
      rightGlass.rotation.y = Math.PI / 2;

      glassPanels.push(frontGlass, backGlass, leftGlass, rightGlass);
      columnGroup.add(frontGlass, backGlass, leftGlass, rightGlass);

      // Fine vertical architectural mullions
      const mullionGeo = new THREE.BoxGeometry(0.065, panelH, 0.075);
      for (const mOff of [-2.4, -1.3, 0, 1.3, 2.4]) {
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

      // Diagonal Steel Cross-Bracing
      const braceGroup = new THREE.Group();
      const braceLinks: StoryVisual['braceLinks'] = [];
      if (retrofit.crossBracingEnabled) {
        const edge = halfW - 0.24;
        const pairs: Array<[number, number, number, number]> = [
          [-edge, edge, edge, edge],
          [edge, edge, -edge, edge],
          [-edge, -edge, edge, -edge],
          [edge, -edge, -edge, -edge],
          [-edge, -edge, -edge, edge],
          [-edge, edge, -edge, -edge],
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
        coreMesh,
        interiorCeilingMesh,
        glassPanels,
        mullions,
        columnGroup,
        columnMat,
        braceGroup,
        braceLinks,
        baseColumnColor,
      });
    }

    // 4. Rooftop Architectural Parapet, HVAC Mechanical Unit, Beacon & TMD Sky-Observatory
    const roofY = this.baseElevationY + n * h;
    this.roofGroup = new THREE.Group();
    this.roofGroup.position.set(0, roofY, 0);

    const parapetMat = new THREE.MeshStandardMaterial({
      color: 0x252d38,
      roughness: 0.4,
      metalness: 0.82,
    });
    const parapetW = w + 0.24;
    const pFront = new THREE.Mesh(new THREE.BoxGeometry(parapetW, 0.58, 0.18), parapetMat);
    pFront.position.set(0, 0.36, parapetW * 0.5 - 0.09);
    const pBack = pFront.clone();
    pBack.position.z = -parapetW * 0.5 + 0.09;
    const pLeft = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.58, parapetW), parapetMat);
    pLeft.position.set(-parapetW * 0.5 + 0.09, 0.36, 0);
    const pRight = pLeft.clone();
    pRight.position.x = parapetW * 0.5 - 0.09;
    this.roofGroup.add(pFront, pBack, pLeft, pRight);

    if (!retrofit.tmdEnabled) {
      // Realistic rooftop mechanical penthouse & cooling louvers on bare tower
      const mechUnit = new THREE.Mesh(
        new THREE.BoxGeometry(3.4, 1.5, 3.0),
        new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.65, metalness: 0.45 }),
      );
      mechUnit.position.set(-0.4, 0.95, -0.3);
      mechUnit.castShadow = true;
      const hvacFan = new THREE.Mesh(
        new THREE.CylinderGeometry(0.6, 0.6, 0.4, 14),
        parapetMat,
      );
      hvacFan.position.set(1.9, 0.45, 1.2);
      this.roofGroup.add(mechUnit, hvacFan);
    }

    const mastX = retrofit.tmdEnabled ? -3.15 : 2.6;
    const mastZ = retrofit.tmdEnabled ? -3.15 : -2.6;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.08, 2.5, 8), parapetMat);
    mast.position.set(mastX, 1.35, mastZ);
    this.beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2b2b });
    const beaconBulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 12), this.beaconMat);
    beaconBulb.position.set(mastX, 2.65, mastZ);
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
    this.buildModeGhost(n, h, w);

    this.setXrayMode(this.xrayMode);
    this.setModeOverlay(this.activeModeOverlay);
  }

  private buildTmdPenthouse(massRatio: number): void {
    const phW = 5.8;
    const phH = 4.6;
    const halfPh = phW * 0.5;

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x262f3b,
      roughness: 0.3,
      metalness: 0.88,
    });
    const pentGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0x9ec5df,
      roughness: 0.06,
      metalness: 0.15,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.14,
      envMapIntensity: 2.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const postGeo = new THREE.BoxGeometry(0.24, phH, 0.24);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const post = new THREE.Mesh(postGeo, frameMat);
        post.position.set(sx * halfPh, phH * 0.5, sz * halfPh);
        post.castShadow = true;
        this.roofGroup.add(post);
      }
    }

    const beamXGeo = new THREE.BoxGeometry(phW + 0.24, 0.26, 0.26);
    const beamZGeo = new THREE.BoxGeometry(0.26, 0.26, phW + 0.24);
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

    const topCross1 = new THREE.Mesh(new THREE.BoxGeometry(phW * 1.38, 0.22, 0.24), frameMat);
    topCross1.position.set(0, phH - 0.12, 0);
    topCross1.rotation.y = Math.PI / 4;
    const topCross2 = topCross1.clone();
    topCross2.rotation.y = -Math.PI / 4;
    this.roofGroup.add(topCross1, topCross2);

    const glassPanelGeo = new THREE.PlaneGeometry(phW - 0.14, phH - 0.26);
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

    // Architectural concrete observatory floor & brushed steel bumper ring
    const bumperRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.15, 0.08, 12, 36),
      new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.35, metalness: 0.85 }),
    );
    bumperRing.rotation.x = Math.PI / 2;
    bumperRing.position.y = 0.26;
    this.roofGroup.add(bumperRing);

    // Taipei-101 Multi-Plate Brushed-Gold Steel Pendulum Mass
    const radius = Math.max(0.7, Math.min(1.08, 0.65 + massRatio * 4.5));
    this.tmdSphereGroup = new THREE.Group();
    this.tmdSphereGroup.position.set(0, 1.95, 0);

    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xd9a43b,
      roughness: 0.22,
      metalness: 0.92,
      envMapIntensity: 1.6,
    });
    const bandMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.32,
      metalness: 0.88,
    });

    const sphere = new THREE.Mesh(new THREE.SphereGeometry(radius, 36, 28), goldMat);
    sphere.castShadow = true;

    // Stacked steel damper plate seams like real Taipei-101 laminated plates
    for (const yRatio of [-0.45, 0, 0.45]) {
      const rRing = radius * Math.sqrt(Math.max(0.15, 1 - yRatio * yRatio)) * 1.01;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(rRing, 0.032, 10, 32), bandMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = radius * yRatio;
      this.tmdSphereGroup.add(ring);
    }

    this.tmdSphereGroup.add(sphere);
    this.roofGroup.add(this.tmdSphereGroup);

    // 4 Realistic High-Tensile Steel Suspension Cables (non-glowing metallic)
    const cableMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.24,
      metalness: 0.92,
    });
    const cableGeo = new THREE.CylinderGeometry(0.032, 0.032, 1.0, 10);
    const cableCorners: Array<[number, number]> = [
      [-1.5, -1.5],
      [1.5, -1.5],
      [-1.5, 1.5],
      [1.5, 1.5],
    ];
    for (const [cx, cz] of cableCorners) {
      const cable = new THREE.Mesh(cableGeo, cableMat);
      cable.castShadow = true;
      this.roofGroup.add(cable);
      this.tmdCables.push({
        mesh: cable,
        anchor: new THREE.Vector3(cx, phH - 0.15, cz),
        targetOffset: new THREE.Vector3(cx * 0.14, radius * 0.72, cz * 0.14),
      });
    }

    // 4 Realistic Hydraulic Viscous Damper Pistons (industrial slate barrel + chrome shaft)
    const damperMat = new THREE.MeshStandardMaterial({
      color: 0x3b495e,
      roughness: 0.28,
      metalness: 0.85,
    });
    const damperGeo = new THREE.CylinderGeometry(0.065, 0.065, 1.0, 12);
    const damperCorners: Array<[number, number]> = [
      [-2.35, -2.35],
      [2.35, -2.35],
      [-2.35, 2.35],
      [2.35, 2.35],
    ];
    for (const [dx, dz] of damperCorners) {
      const damper = new THREE.Mesh(damperGeo, damperMat);
      damper.castShadow = true;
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

    // Subtle crisp amber motion arc trail under pendulum
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(this.tmdTrailPositions, 3));
    const trailMat = new THREE.LineBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.75,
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
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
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
      story.coreMesh.visible = !enabled;
      story.interiorCeilingMesh.visible = !enabled;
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

    this.sparkCooldown = Math.max(0, this.sparkCooldown - dt);
    const worldGroupX = this.group.parent ? this.group.parent.position.x : 0;

    for (let i = 0; i < n; i++) {
      const story = this.storyVisuals[i];
      if (!story) continue;

      const uHere = state.u[i]! * VISUAL_DISP_SCALE;
      const uBelow = i === 0 ? baseDispX : state.u[i - 1]! * VISUAL_DISP_SCALE;
      const deltaX = uHere - uBelow;

      const driftRatio = state.storyDriftRatio[i]!;
      const peakDriftRatio = state.peakStoryDriftRatio[i]!;
      const visualTiltZ = -Math.atan2(deltaX, h) * 0.35;

      story.floorGroup.position.x = uHere;
      story.floorGroup.rotation.z = visualTiltZ;

      const midX = 0.5 * (uHere + uBelow);
      const shearAngle = -Math.atan2(deltaX, h);
      const shearLenScale = Math.hypot(deltaX, h) / h;

      story.columnGroup.position.x = midX;
      story.columnGroup.rotation.z = shearAngle;
      story.columnGroup.scale.set(1, shearLenScale, 1);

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

      // Realistic structural appearance at rest; amber -> molten crimson stress glow under strain
      // (In X-Ray CAD Mode, render full FEA cyan -> amber -> crimson heatmap)
      const localStress = Math.max(
        driftRatio / ASCE_LIMITS.CP,
        (peakDriftRatio / ASCE_LIMITS.CP) * 0.72,
      );
      const heightFalloff = 1.0 - (i / Math.max(1, n)) * 0.45;
      const globalBleed = (state.maxDriftRatio / ASCE_LIMITS.CP) * 0.5 * heightFalloff;
      const s = Math.min(1.25, Math.max(0, Math.max(localStress, globalBleed)));

      if (this.xrayMode) {
        let emissiveInt = 0.35;
        if (s < 0.28) {
          TMP_COLOR_OUT.copy(TMP_COLOR_XRAY_SAFE);
          emissiveInt = 0.35 + s * 0.45;
        } else if (s < 0.62) {
          const t = (s - 0.28) / 0.34;
          TMP_COLOR_OUT.copy(TMP_COLOR_XRAY_SAFE).lerp(TMP_COLOR_WARN, t);
          emissiveInt = 0.5 + t * 0.65;
        } else {
          const t = Math.min(1, (s - 0.62) / 0.38);
          TMP_COLOR_OUT.copy(TMP_COLOR_WARN).lerp(TMP_COLOR_FAIL, t);
          emissiveInt = 1.1 + t * 1.4;
        }
        story.columnMat.color.copy(TMP_COLOR_OUT);
        story.columnMat.emissive.copy(TMP_COLOR_OUT);
        story.columnMat.emissiveIntensity = emissiveInt;
      } else {
        if (s < 0.32) {
          // Real-world architectural steel/concrete/wood material without artificial glow
          story.columnMat.color.copy(story.baseColumnColor);
          story.columnMat.emissive.setHex(0x000000);
          story.columnMat.emissiveIntensity = 0;
        } else if (s < 0.65) {
          const t = (s - 0.32) / 0.33;
          TMP_COLOR_OUT.copy(story.baseColumnColor).lerp(TMP_COLOR_WARN, t);
          story.columnMat.color.copy(TMP_COLOR_OUT);
          story.columnMat.emissive.copy(TMP_COLOR_WARN);
          story.columnMat.emissiveIntensity = t * 0.75;
        } else {
          const t = Math.min(1, (s - 0.65) / 0.35);
          TMP_COLOR_OUT.copy(TMP_COLOR_WARN).lerp(TMP_COLOR_FAIL, t);
          story.columnMat.color.copy(TMP_COLOR_OUT);
          story.columnMat.emissive.copy(TMP_COLOR_FAIL);
          story.columnMat.emissiveIntensity = 0.9 + t * 1.45;
        }
      }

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
      this.sparkCooldown = 0.045;
    }

    const roofX = (state.u[n - 1] ?? 0) * VISUAL_DISP_SCALE;
    this.roofGroup.position.x = roofX;
    this.roofGroup.rotation.z =
      n > 0
        ? -Math.atan2(
            (state.u[n - 1]! - (n > 1 ? state.u[n - 2]! : state.uBase)) * VISUAL_DISP_SCALE,
            h,
          ) * 0.3
        : 0;

    this.beaconPhase = (this.beaconPhase + dt * 1.8) % 1;
    if (this.beaconMat) {
      const pulse = this.beaconPhase < 0.3 ? 1.0 : 0.2;
      this.beaconMat.color.setRGB(pulse, 0.1 * pulse, 0.1 * pulse);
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
      (this.retrofitParams.tmdEnabled ? 5.6 : 2.2)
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
