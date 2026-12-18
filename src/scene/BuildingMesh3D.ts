import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ASCE_LIMITS } from '../physics/materials';
import {
  BuildingParams,
  MaterialId,
  RetrofitParams,
  StructuralSystem,
  TowerState,
} from '../physics/types';
import {
  createEnergyRibbonMaterial,
  createRibbonTrail,
  type DynamicRibbonTrail,
  type VfxTextureAtlas,
} from '../vfx';
import { ParticleSystem3D } from './ParticleSystem3D';
import {
  getBrickPbrMaps,
  getBrushedGoldPbrMaps,
  getConcretePbrMaps,
  getInteriorFloorGlowTexture,
  getSteelPbrMaps,
  getTimberPbrMaps,
  type PbrTextureSet,
} from './ProceduralMaterials';

export const VISUAL_DISP_SCALE = 2.4;

interface StoryVisual {
  floorGroup: THREE.Group;
  slabMesh: THREE.Mesh;
  slabXrayEdges: THREE.LineSegments;
  coreMesh: THREE.Mesh;
  interiorGlowCore: THREE.Mesh;
  interiorCeilingMesh: THREE.Mesh;
  interiorFloorMesh: THREE.Mesh;
  glassPanels: THREE.Mesh[];
  mullions: THREE.Mesh[];
  columnGroup: THREE.Group;
  columnMat: THREE.MeshStandardMaterial;
  jointMat: THREE.MeshStandardMaterial;
  braceGroup: THREE.Group;
  braceLinks: Array<{
    mesh: THREE.Mesh;
    botX: number;
    botZ: number;
    topX: number;
    topZ: number;
  }>;
  baseColumnColor: THREE.Color;
  baseJointColor: THREE.Color;
}

interface IsolatorVisual {
  pivotGroup: THREE.Group;
}

interface LinkVisual {
  mesh: THREE.Mesh;
  anchor: THREE.Vector3;
  targetOffset: THREE.Vector3;
}

interface DamperPistonVisual {
  barrel: THREE.Mesh;
  rod: THREE.Mesh;
  anchor: THREE.Vector3;
  targetOffset: THREE.Vector3;
}

const UP_VEC = new THREE.Vector3(0, 1, 0);
const TMP_A = new THREE.Vector3();
const TMP_B = new THREE.Vector3();
const TMP_DIR = new THREE.Vector3();
const TMP_TRAIL_POS = new THREE.Vector3();
const TMP_CAM_LOCAL = new THREE.Vector3();
const TMP_COLOR_XRAY_SAFE = new THREE.Color(0x22d3ee);
const TMP_COLOR_WARN = new THREE.Color(0xf59e0b);
const TMP_COLOR_FAIL = new THREE.Color(0xff1e38);
const TMP_COLOR_OUT = new THREE.Color();

function getMaterialVisualPreset(material: MaterialId): {
  colHex: number;
  jointHex: number;
  slabHex: number;
  spandrelHex: number;
  glassHex: number;
  glassOpacity: number;
  colRoughness: number;
  colMetalness: number;
  pbr: PbrTextureSet;
} {
  switch (material) {
    case 'concrete':
      return {
        colHex: 0x9ca5b0,
        jointHex: 0x5c6672,
        slabHex: 0x67717e,
        spandrelHex: 0x3b4450,
        glassHex: 0x112a40,
        glassOpacity: 0.36,
        colRoughness: 0.88,
        colMetalness: 0.05,
        pbr: getConcretePbrMaps(),
      };
    case 'timber':
      return {
        colHex: 0xc2864d,
        jointHex: 0x374151,
        slabHex: 0x8b5a2f,
        spandrelHex: 0x382c24,
        glassHex: 0x152f42,
        glassOpacity: 0.32,
        colRoughness: 0.72,
        colMetalness: 0.05,
        pbr: getTimberPbrMaps(),
      };
    case 'masonry':
      return {
        colHex: 0xa45749,
        jointHex: 0x52453f,
        slabHex: 0x5a4e48,
        spandrelHex: 0x413631,
        glassHex: 0x102233,
        glassOpacity: 0.4,
        colRoughness: 0.92,
        colMetalness: 0.02,
        pbr: getBrickPbrMaps(),
      };
    case 'steel':
    default:
      return {
        colHex: 0x4b5868,
        jointHex: 0x2a3442,
        slabHex: 0x384352,
        spandrelHex: 0x202834,
        glassHex: 0x0f273d,
        glassOpacity: 0.28,
        colRoughness: 0.34,
        colMetalness: 0.86,
        pbr: getSteelPbrMaps(),
      };
  }
}

function attachFresnelRim(
  mat: THREE.MeshPhysicalMaterial,
  rimColorHex: number,
  rimPower: number,
  rimStrength: number,
  cacheKey: string,
): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = { value: new THREE.Color(rimColorHex) };
    shader.uniforms.uRimPower = { value: rimPower };
    shader.uniforms.uRimStrength = { value: rimStrength };
    shader.fragmentShader =
      'uniform vec3 uRimColor;\nuniform float uRimPower;\nuniform float uRimStrength;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
         float fres = pow(max(0.0001, 1.0 - saturate(dot(normalize(vNormal + vec3(1e-5)), normalize(vViewPosition + vec3(1e-5))))), uRimPower);
         totalEmissiveRadiance += uRimColor * fres * uRimStrength;`,
      );
  };
  mat.customProgramCacheKey = () => cacheKey;
}

/**
 * High-detail procedural skyscraper assembly with:
 *  - Multi-map PBR steel/concrete/timber/masonry columns & beam-column moment joints
 *  - Physical Fresnel curtain-wall glass facades with recessed warm interior floor lighting
 *  - Selective HDR UnrealBloom targeting only yielding crimson joints & the brushed-gold TMD pendulum
 *  - Taipei-101 laminated gold sphere with telescoping hydraulic dampers & dynamic motion ribbon
 */
export class BuildingMesh3D {
  public readonly group = new THREE.Group();

  private vfxAtlas: VfxTextureAtlas;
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
  private beaconMat: THREE.MeshStandardMaterial | null = null;
  private tmdSphereGroup = new THREE.Group();
  private tmdCables: LinkVisual[] = [];
  private tmdDampers: DamperPistonVisual[] = [];
  private tmdRibbon: DynamicRibbonTrail | null = null;
  private tmdRibbonMat: THREE.ShaderMaterial | null = null;
  private tmdTrailInitialized = false;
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

  constructor(vfxAtlas: VfxTextureAtlas) {
    this.vfxAtlas = vfxAtlas;
  }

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

    const concretePbr = getConcretePbrMaps();
    const steelPbr = getSteelPbrMaps();
    const interiorGlowTex = getInteriorFloorGlowTexture();

    this.slabMat = new THREE.MeshStandardMaterial({
      color: preset.slabHex,
      map: preset.pbr.map,
      normalMap: preset.pbr.normalMap,
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughnessMap: preset.pbr.roughnessMap,
      roughness: building.material === 'steel' ? 0.5 : 0.78,
      metalness: building.material === 'steel' ? 0.65 : 0.08,
    });
    this.xraySlabMat = new THREE.MeshBasicMaterial({
      color: 0x0b1626,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.glassMat = new THREE.MeshPhysicalMaterial({
      color: preset.glassHex,
      roughness: 0.04,
      metalness: 0.12,
      ior: 1.52,
      reflectivity: 0.95,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      transparent: true,
      opacity: preset.glassOpacity,
      envMapIntensity: 2.35,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    attachFresnelRim(this.glassMat, 0x7dd3fc, 2.8, 0.42, 'arch-glass-fresnel');

    this.mullionMat = new THREE.MeshStandardMaterial({
      color: preset.spandrelHex,
      normalMap: steelPbr.normalMap,
      roughnessMap: steelPbr.roughnessMap,
      roughness: 0.34,
      metalness: 0.85,
    });

    this.baseElevationY = retrofit.baseIsolationEnabled ? this.isolatorHeight : 0.08;

    // 1. Lead-Rubber Base Isolators
    this.isolatorGroup = new THREE.Group();
    this.isolators = [];
    if (retrofit.baseIsolationEnabled) {
      const rubberMat = new THREE.MeshStandardMaterial({
        color: 0x161a20,
        roughness: 0.84,
        metalness: 0.08,
      });
      const shimMat = new THREE.MeshStandardMaterial({
        color: 0xb0bac5,
        normalMap: steelPbr.normalMap,
        roughness: 0.24,
        metalness: 0.92,
      });
      const coords = [-2.75, 0, 2.75];
      for (const ix of coords) {
        for (const iz of coords) {
          const stack = new THREE.Group();
          stack.position.set(ix, 0, iz);

          const flangeGeo = new THREE.CylinderGeometry(0.56, 0.56, 0.08, 20);
          const botFlange = new THREE.Mesh(flangeGeo, shimMat);
          botFlange.position.y = 0.04;
          const topFlange = new THREE.Mesh(flangeGeo, shimMat);
          topFlange.position.y = this.isolatorHeight - 0.04;

          const pivotGroup = new THREE.Group();
          pivotGroup.position.set(0, this.isolatorHeight * 0.5, 0);
          const core = new THREE.Mesh(
            new THREE.CylinderGeometry(0.42, 0.42, this.isolatorHeight - 0.14, 20),
            rubberMat,
          );
          pivotGroup.add(core);
          for (let s = -2; s <= 2; s++) {
            const shim = new THREE.Mesh(
              new THREE.CylinderGeometry(0.46, 0.46, 0.04, 20),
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
    const baseSlab = new THREE.Mesh(new THREE.BoxGeometry(w + 0.72, 0.44, w + 0.72), this.slabMat);
    baseSlab.position.y = 0.22;
    baseSlab.castShadow = true;
    baseSlab.receiveShadow = true;

    const canopy = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.14, 1.35), this.mullionMat);
    canopy.position.set(0, 3.1, halfW + 0.6);
    canopy.castShadow = true;
    this.baseSlabGroup.add(baseSlab, canopy);
    this.group.add(this.baseSlabGroup);

    // 3. Superstructure Stories (0..N-1)
    this.storyVisuals = [];
    const slabH = 0.44;
    const clearColH = h - slabH;
    const colGeo = new THREE.BoxGeometry(0.32, clearColH, 0.32);
    const jointGeo = new THREE.BoxGeometry(0.46, 0.42, 0.46);
    const braceGeo = new THREE.CylinderGeometry(0.068, 0.068, 1.0, 10);
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x3b424c,
      map: concretePbr.map,
      normalMap: concretePbr.normalMap,
      roughnessMap: concretePbr.roughnessMap,
      roughness: 0.9,
      metalness: 0.04,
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

    const mergedColGeos: THREE.BufferGeometry[] = [];
    const mergedJointGeos: THREE.BufferGeometry[] = [];
    const mergedGlassGeos: THREE.BufferGeometry[] = [];
    const mergedMullionGeos: THREE.BufferGeometry[] = [];

    const jointY = clearColH * 0.5 - 0.21;
    for (const [cx, cz] of colOffsets) {
      const cGeo = colGeo.clone();
      cGeo.translate(cx, 0, cz);
      mergedColGeos.push(cGeo);

      const tJoint = jointGeo.clone();
      tJoint.translate(cx, jointY, cz);
      mergedJointGeos.push(tJoint);

      const bJoint = jointGeo.clone();
      bJoint.translate(cx, -jointY, cz);
      mergedJointGeos.push(bJoint);
    }

    const panelH = clearColH;
    const panelW = w - 0.08;
    const gFront = new THREE.PlaneGeometry(panelW, panelH);
    gFront.translate(0, 0, halfW - 0.02);
    const gBack = new THREE.PlaneGeometry(panelW, panelH);
    gBack.rotateY(Math.PI);
    gBack.translate(0, 0, -halfW + 0.02);
    const gLeft = new THREE.PlaneGeometry(panelW, panelH);
    gLeft.rotateY(-Math.PI / 2);
    gLeft.translate(-halfW + 0.02, 0, 0);
    const gRight = new THREE.PlaneGeometry(panelW, panelH);
    gRight.rotateY(Math.PI / 2);
    gRight.translate(halfW - 0.02, 0, 0);
    mergedGlassGeos.push(gFront, gBack, gLeft, gRight);

    const mullionGeo = new THREE.BoxGeometry(0.06, panelH, 0.075);
    for (const mOff of [-2.4, -1.3, 0, 1.3, 2.4]) {
      const mF = mullionGeo.clone();
      mF.translate(mOff, 0, halfW - 0.01);
      const mB = mullionGeo.clone();
      mB.translate(mOff, 0, -halfW + 0.01);
      const mL = mullionGeo.clone();
      mL.rotateY(Math.PI / 2);
      mL.translate(-halfW + 0.01, 0, mOff);
      const mR = mullionGeo.clone();
      mR.rotateY(Math.PI / 2);
      mR.translate(halfW - 0.01, 0, mOff);
      mergedMullionGeos.push(mF, mB, mL, mR);
    }

    const sharedColsGeo = mergeGeometries(mergedColGeos, false)!;
    const sharedJointsGeo = mergeGeometries(mergedJointGeos, false)!;
    const sharedGlassGeo = mergeGeometries(mergedGlassGeos, false)!;
    const sharedMullionsGeo = mergeGeometries(mergedMullionGeos, false)!;
    for (const g of mergedColGeos) g.dispose();
    for (const g of mergedJointGeos) g.dispose();
    for (const g of mergedGlassGeos) g.dispose();
    for (const g of mergedMullionGeos) g.dispose();
    colGeo.dispose();
    jointGeo.dispose();
    mullionGeo.dispose();

    const slabGeo = new THREE.BoxGeometry(w + 0.2, slabH, w + 0.2);
    const slabEdgesGeo = new THREE.EdgesGeometry(slabGeo);
    const coreGeo = new THREE.BoxGeometry(2.55, clearColH, 2.55);
    const interiorCoreGeo = new THREE.BoxGeometry(w - 1.35, clearColH * 0.52, w - 1.35);
    const interiorCeilGeo = new THREE.PlaneGeometry(w - 0.72, w - 0.72);
    const interiorFloorGeo = new THREE.PlaneGeometry(w - 0.74, w - 0.74);

    for (let i = 0; i < n; i++) {
      const floorGroup = new THREE.Group();
      const floorY = this.baseElevationY + (i + 1) * h;
      floorGroup.position.set(0, floorY, 0);

      const slabMesh = new THREE.Mesh(slabGeo, this.slabMat);
      slabMesh.castShadow = true;
      slabMesh.receiveShadow = true;

      const slabXrayEdges = new THREE.LineSegments(
        slabEdgesGeo,
        new THREE.LineBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.78,
        }),
      );
      slabXrayEdges.visible = false;

      // Central reinforced concrete core with subtle warm architectural interior atrium glow
      const isWarmBay = i === 0 || (i * 5 + 1) % 4 !== 0;
      const warmTint = i === 0 ? 0xffe4b8 : isWarmBay ? 0xffd59e : 0xa5d8ff;
      const glowInt = i === 0 ? 0.82 : isWarmBay ? 0.68 : 0.38;

      const coreMesh = new THREE.Mesh(coreGeo, coreMat);
      coreMesh.position.y = -h * 0.5;
      coreMesh.castShadow = true;
      coreMesh.receiveShadow = true;

      // Illuminated interior office bay light volume visible through physical curtain glass
      const interiorGlowCore = new THREE.Mesh(
        interiorCoreGeo,
        new THREE.MeshStandardMaterial({
          color: 0x1e2632,
          map: interiorGlowTex,
          emissive: warmTint,
          emissiveMap: interiorGlowTex,
          emissiveIntensity: glowInt * 0.62,
          roughness: 0.6,
        }),
      );
      interiorGlowCore.position.y = -h * 0.42;

      const interiorCeilingMesh = new THREE.Mesh(
        interiorCeilGeo,
        new THREE.MeshStandardMaterial({
          color: 0x161d26,
          map: interiorGlowTex,
          emissive: warmTint,
          emissiveMap: interiorGlowTex,
          emissiveIntensity: glowInt * 0.85,
          roughness: 0.62,
          side: THREE.DoubleSide,
        }),
      );
      interiorCeilingMesh.rotation.x = Math.PI / 2;
      interiorCeilingMesh.position.y = -0.24;

      // Warm interior floor deck illumination visible from elevated camera angles
      const interiorFloorMesh = new THREE.Mesh(
        interiorFloorGeo,
        new THREE.MeshStandardMaterial({
          color: 0x202834,
          map: interiorGlowTex,
          emissive: warmTint,
          emissiveMap: interiorGlowTex,
          emissiveIntensity: glowInt * 0.74,
          roughness: 0.68,
        }),
      );
      interiorFloorMesh.rotation.x = -Math.PI / 2;
      interiorFloorMesh.position.y = -h + 0.25;

      floorGroup.add(
        slabMesh,
        slabXrayEdges,
        coreMesh,
        interiorGlowCore,
        interiorCeilingMesh,
        interiorFloorMesh,
      );

      const baseColumnColor = new THREE.Color(preset.colHex);
      const baseJointColor = new THREE.Color(preset.jointHex);

      const columnMat = new THREE.MeshStandardMaterial({
        color: baseColumnColor,
        map: preset.pbr.map,
        normalMap: preset.pbr.normalMap,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: preset.pbr.roughnessMap,
        emissive: 0x000000,
        emissiveIntensity: 0,
        roughness: preset.colRoughness,
        metalness: preset.colMetalness,
      });

      // Dedicated Beam-Column Moment Joint Material (drives selective crimson HDR bloom!)
      const jointMat = new THREE.MeshStandardMaterial({
        color: baseJointColor,
        normalMap: steelPbr.normalMap,
        roughnessMap: steelPbr.roughnessMap,
        emissive: 0x000000,
        emissiveIntensity: 0,
        roughness: 0.3,
        metalness: 0.88,
      });

      const columnGroup = new THREE.Group();
      columnGroup.position.set(0, this.baseElevationY + (i + 0.5) * h, 0);

      const colsMesh = new THREE.Mesh(sharedColsGeo, columnMat);
      colsMesh.castShadow = true;
      colsMesh.receiveShadow = true;
      const jointsMesh = new THREE.Mesh(sharedJointsGeo, jointMat);
      jointsMesh.castShadow = true;
      const glassMesh = new THREE.Mesh(sharedGlassGeo, this.glassMat);
      const mullionsMesh = new THREE.Mesh(sharedMullionsGeo, this.mullionMat);
      columnGroup.add(colsMesh, jointsMesh, glassMesh, mullionsMesh);

      const glassPanels: THREE.Mesh[] = [glassMesh];
      const mullions: THREE.Mesh[] = [mullionsMesh];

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
        interiorGlowCore,
        interiorCeilingMesh,
        interiorFloorMesh,
        glassPanels,
        mullions,
        columnGroup,
        columnMat,
        jointMat,
        braceGroup,
        braceLinks,
        baseColumnColor,
        baseJointColor,
      });
    }

    // 4. Rooftop Architectural Parapet, HVAC Mechanical Unit, Beacon & TMD Sky-Observatory
    const roofY = this.baseElevationY + n * h;
    this.roofGroup = new THREE.Group();
    this.roofGroup.position.set(0, roofY, 0);

    const parapetMat = new THREE.MeshStandardMaterial({
      color: 0x222a35,
      normalMap: steelPbr.normalMap,
      roughnessMap: steelPbr.roughnessMap,
      roughness: 0.36,
      metalness: 0.88,
    });
    const parapetW = w + 0.24;
    const pFront = new THREE.Mesh(new THREE.BoxGeometry(parapetW, 0.56, 0.18), parapetMat);
    pFront.position.set(0, 0.36, parapetW * 0.5 - 0.09);
    const pBack = pFront.clone();
    pBack.position.z = -parapetW * 0.5 + 0.09;
    const pLeft = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.56, parapetW), parapetMat);
    pLeft.position.set(-parapetW * 0.5 + 0.09, 0.36, 0);
    const pRight = pLeft.clone();
    pRight.position.x = parapetW * 0.5 - 0.09;
    this.roofGroup.add(pFront, pBack, pLeft, pRight);

    if (!retrofit.tmdEnabled) {
      const mechUnit = new THREE.Mesh(
        new THREE.BoxGeometry(3.4, 1.5, 3.0),
        new THREE.MeshStandardMaterial({
          color: 0x3b4654,
          normalMap: steelPbr.normalMap,
          roughness: 0.58,
          metalness: 0.55,
        }),
      );
      mechUnit.position.set(-0.4, 0.95, -0.3);
      mechUnit.castShadow = true;
      const hvacFan = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.42, 18), parapetMat);
      hvacFan.position.set(1.9, 0.45, 1.2);
      this.roofGroup.add(mechUnit, hvacFan);
    }

    const mastX = retrofit.tmdEnabled ? 3.45 : 2.6;
    const mastZ = retrofit.tmdEnabled ? -3.45 : -2.6;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.08, 2.5, 10), parapetMat);
    mast.position.set(mastX, 1.35, mastZ);
    this.beaconMat = new THREE.MeshStandardMaterial({
      color: 0xff2b2b,
      emissive: 0xff1e38,
      emissiveIntensity: 1.35,
      roughness: 0.2,
    });
    const beaconBulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 12), this.beaconMat);
    beaconBulb.position.set(mastX, 2.65, mastZ);
    this.roofGroup.add(mast, beaconBulb);

    this.tmdCables = [];
    this.tmdDampers = [];
    this.tmdRibbon = null;
    this.tmdRibbonMat = null;
    this.tmdTrailInitialized = false;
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
    const steelPbr = getSteelPbrMaps();
    const goldPbr = getBrushedGoldPbrMaps();

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x202834,
      normalMap: steelPbr.normalMap,
      roughnessMap: steelPbr.roughnessMap,
      roughness: 0.3,
      metalness: 0.9,
    });
    const pentGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0x7cb8e0,
      roughness: 0.05,
      metalness: 0.1,
      ior: 1.5,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      transparent: true,
      opacity: 0.14,
      envMapIntensity: 2.2,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    attachFresnelRim(pentGlassMat, 0x7dd3fc, 2.6, 0.35, 'penthouse-glass-fresnel');

    const postGeo = new THREE.BoxGeometry(0.24, phH, 0.24);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const post = new THREE.Mesh(postGeo, frameMat);
        post.position.set(sx * halfPh, phH * 0.5, sz * halfPh);
        post.castShadow = true;
        this.roofGroup.add(post);

        // Corner baseplate gusset
        const basePlate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.42), frameMat);
        basePlate.position.set(sx * halfPh, 0.24, sz * halfPh);
        this.roofGroup.add(basePlate);
      }
    }

    const beamXGeo = new THREE.BoxGeometry(phW + 0.26, 0.26, 0.26);
    const beamZGeo = new THREE.BoxGeometry(0.26, 0.26, phW + 0.26);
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

    // Overhead gimbal suspension ring
    const gimbalRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.55, 0.08, 12, 36),
      new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.28, metalness: 0.92 }),
    );
    gimbalRing.rotation.x = Math.PI / 2;
    gimbalRing.position.y = phH - 0.16;
    this.roofGroup.add(gimbalRing);

    const glassPanelGeo = new THREE.PlaneGeometry(phW - 0.16, phH - 0.26);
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

    // Brushed steel bumper ring & calibration target on observatory floor
    const bumperRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.18, 0.085, 14, 48),
      new THREE.MeshStandardMaterial({
        color: 0x8a97a8,
        normalMap: steelPbr.normalMap,
        roughness: 0.28,
        metalness: 0.92,
      }),
    );
    bumperRing.rotation.x = Math.PI / 2;
    bumperRing.position.y = 0.27;
    this.roofGroup.add(bumperRing);

    // Taipei-101 Multi-Plate Brushed-Gold Steel Pendulum Mass (selective HDR bloom!)
    const radius = Math.max(0.72, Math.min(1.08, 0.66 + massRatio * 4.5));
    this.tmdSphereGroup = new THREE.Group();
    this.tmdSphereGroup.position.set(0, 1.98, 0);

    const goldMat = new THREE.MeshPhysicalMaterial({
      color: 0xf4b942,
      normalMap: goldPbr.normalMap,
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughnessMap: goldPbr.roughnessMap,
      roughness: 0.25,
      metalness: 0.94,
      clearcoat: 0.32,
      clearcoatRoughness: 0.16,
      emissive: 0xd98a12,
      emissiveIntensity: 0.42,
      envMapIntensity: 1.75,
    });
    // Selective HDR gold Fresnel rim pushing grazing silhouette > 1.06 bloom threshold cleanly
    attachFresnelRim(goldMat, 0xffc857, 2.35, 1.05, 'tmd-gold-hdr-rim');

    const bandMat = new THREE.MeshStandardMaterial({
      color: 0x161c26,
      roughness: 0.28,
      metalness: 0.92,
    });

    const sphere = new THREE.Mesh(new THREE.SphereGeometry(radius, 42, 32), goldMat);
    sphere.castShadow = true;

    // Stacked laminated Taipei-101 damper plates + top suspension yoke
    for (const yRatio of [-0.52, -0.18, 0.18, 0.52]) {
      const rRing = radius * Math.sqrt(Math.max(0.15, 1 - yRatio * yRatio)) * 1.012;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(rRing, 0.03, 12, 36), bandMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = radius * yRatio;
      this.tmdSphereGroup.add(ring);
    }
    const topYoke = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.42, radius * 0.5, 0.22, 20),
      bandMat,
    );
    topYoke.position.y = radius * 0.86;
    const bottomStylus = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.02, 0.55, 12),
      bandMat,
    );
    bottomStylus.position.y = -radius - 0.24;
    this.tmdSphereGroup.add(topYoke, bottomStylus, sphere);
    this.roofGroup.add(this.tmdSphereGroup);

    // 4 High-Tensile Steel Suspension Cables
    const cableMat = new THREE.MeshStandardMaterial({
      color: 0xdbe3ed,
      roughness: 0.2,
      metalness: 0.95,
    });
    const cableGeo = new THREE.CylinderGeometry(0.032, 0.032, 1.0, 12);
    const cableCorners: Array<[number, number]> = [
      [-1.1, -1.1],
      [1.1, -1.1],
      [-1.1, 1.1],
      [1.1, 1.1],
    ];
    for (const [cx, cz] of cableCorners) {
      const cable = new THREE.Mesh(cableGeo, cableMat);
      cable.castShadow = true;
      this.roofGroup.add(cable);
      this.tmdCables.push({
        mesh: cable,
        anchor: new THREE.Vector3(cx, phH - 0.16, cz),
        targetOffset: new THREE.Vector3(cx * 0.2, radius * 0.88, cz * 0.2),
      });
    }

    // 4 Articulated Telescoping Hydraulic Viscous Dampers (outer sleeve + chrome piston rod)
    const barrelMat = new THREE.MeshStandardMaterial({
      color: 0x26384d,
      normalMap: steelPbr.normalMap,
      roughness: 0.3,
      metalness: 0.88,
    });
    const pistonMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.12,
      metalness: 0.96,
    });
    const barrelGeo = new THREE.CylinderGeometry(0.088, 0.088, 1.0, 14);
    const pistonGeo = new THREE.CylinderGeometry(0.048, 0.048, 1.0, 12);
    const damperCorners: Array<[number, number]> = [
      [-2.35, -2.35],
      [2.35, -2.35],
      [-2.35, 2.35],
      [2.35, 2.35],
    ];
    for (const [dx, dz] of damperCorners) {
      const barrel = new THREE.Mesh(barrelGeo, barrelMat);
      barrel.castShadow = true;
      const rod = new THREE.Mesh(pistonGeo, pistonMat);
      rod.castShadow = true;
      this.roofGroup.add(barrel, rod);
      this.tmdDampers.push({
        mesh: barrel,
        barrel,
        rod,
        anchor: new THREE.Vector3(dx, 0.35, dz),
        targetOffset: new THREE.Vector3(
          Math.sign(dx) * radius * 0.78,
          -radius * 0.18,
          Math.sign(dz) * radius * 0.78,
        ),
      } as DamperPistonVisual);
    }

    // Dynamic Camera-Facing Energy Ribbon Arc beneath the gold pendulum
    this.tmdRibbonMat = createEnergyRibbonMaterial(this.vfxAtlas.noise, {
      colorOuter: 0xb45309,
      colorMid: 0xf59e0b,
      colorHot: 0xfef3c7,
      scrollSpeed: 1.6,
      hdrBoost: 1.4,
      additive: true,
    });
    this.tmdRibbonMat.uniforms.uOpacity!.value = 0.95;
    this.tmdRibbon = createRibbonTrail(64, this.tmdRibbonMat);
    this.roofGroup.add(this.tmdRibbon.mesh);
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
      story.interiorGlowCore.visible = !enabled;
      story.interiorCeilingMesh.visible = !enabled;
      story.interiorFloorMesh.visible = !enabled;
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
    camera?: THREE.Camera,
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

      const localStress = Math.max(
        driftRatio / ASCE_LIMITS.CP,
        (peakDriftRatio / ASCE_LIMITS.CP) * 0.72,
      );
      const heightFalloff = 1.0 - (i / Math.max(1, n)) * 0.75;
      const globalBleed = (state.maxDriftRatio / ASCE_LIMITS.CP) * 0.14 * heightFalloff;
      const s = Math.min(1.25, Math.max(0, Math.max(localStress, globalBleed)));

      if (this.xrayMode) {
        // In X-Ray CAD Mode, columns map the crisp FEA stress gradient below bloom ceiling
        // while beam-column joints break above 1.06 HDR at collapse!
        let colEmissive = 0.32;
        let jointEmissive = 0.48;
        if (s < 0.28) {
          TMP_COLOR_OUT.copy(TMP_COLOR_XRAY_SAFE);
          colEmissive = 0.28 + s * 0.3;
          jointEmissive = 0.42 + s * 0.35;
        } else if (s < 0.62) {
          const t = (s - 0.28) / 0.34;
          TMP_COLOR_OUT.copy(TMP_COLOR_XRAY_SAFE).lerp(TMP_COLOR_WARN, t);
          colEmissive = 0.4 + t * 0.38;
          jointEmissive = 0.55 + t * 0.5;
        } else {
          const t = Math.min(1, (s - 0.62) / 0.38);
          TMP_COLOR_OUT.copy(TMP_COLOR_WARN).lerp(TMP_COLOR_FAIL, t);
          colEmissive = 0.62 + t * 0.34;
          jointEmissive = 1.2 + t * 1.35;
        }
        story.columnMat.color.copy(TMP_COLOR_OUT);
        story.columnMat.emissive.copy(TMP_COLOR_OUT);
        story.columnMat.emissiveIntensity = colEmissive;

        story.jointMat.color.copy(TMP_COLOR_OUT);
        story.jointMat.emissive.copy(s >= 0.62 ? TMP_COLOR_FAIL : TMP_COLOR_OUT);
        story.jointMat.emissiveIntensity = jointEmissive;
      } else {
        // Studio PBR Mode: Columns remain crisp structural steel/concrete/wood;
        // ONLY yielding beam-column moment joints ignite >1.06 HDR crimson for selective bloom!
        if (s < 0.32) {
          story.columnMat.color.copy(story.baseColumnColor);
          story.columnMat.emissive.setHex(0x000000);
          story.columnMat.emissiveIntensity = 0;

          story.jointMat.color.copy(story.baseJointColor);
          story.jointMat.emissive.setHex(0x000000);
          story.jointMat.emissiveIntensity = 0;
        } else if (s < 0.65) {
          const t = (s - 0.32) / 0.33;
          TMP_COLOR_OUT.copy(story.baseColumnColor).lerp(TMP_COLOR_WARN, t * 0.55);
          story.columnMat.color.copy(TMP_COLOR_OUT);
          story.columnMat.emissive.copy(TMP_COLOR_WARN);
          story.columnMat.emissiveIntensity = t * 0.28;

          TMP_COLOR_OUT.copy(story.baseJointColor).lerp(TMP_COLOR_WARN, t);
          story.jointMat.color.copy(TMP_COLOR_OUT);
          story.jointMat.emissive.copy(TMP_COLOR_WARN);
          story.jointMat.emissiveIntensity = t * 0.72;
        } else {
          const t = Math.min(1, (s - 0.65) / 0.35);
          TMP_COLOR_OUT.copy(TMP_COLOR_WARN).lerp(TMP_COLOR_FAIL, t);
          story.columnMat.color.copy(story.baseColumnColor).lerp(TMP_COLOR_OUT, 0.58 + t * 0.25);
          story.columnMat.emissive.copy(TMP_COLOR_OUT);
          story.columnMat.emissiveIntensity = 0.32 + t * 0.48; // Stays crisp below bloom threshold!

          story.jointMat.color.copy(TMP_COLOR_OUT);
          story.jointMat.emissive.copy(TMP_COLOR_FAIL);
          story.jointMat.emissiveIntensity = 1.35 + t * 1.45; // Selective HDR crimson joint bloom!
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
      const pulse = this.beaconPhase < 0.3 ? 1.0 : 0.18;
      this.beaconMat.emissiveIntensity = 0.3 + pulse * 1.25;
    }

    if (this.retrofitParams.tmdEnabled) {
      const rawStrokeVis = state.tmdStroke * VISUAL_DISP_SCALE;
      const strokeVis = Math.tanh(rawStrokeVis / 1.85) * 1.85;
      const pendulumY = 1.98 + 0.14 * strokeVis * strokeVis;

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
        this.alignTelescopingDamper(damper, TMP_B);
      }

      if (this.tmdRibbon && this.tmdRibbonMat) {
        this.tmdRibbonMat.uniforms.uTime!.value = elapsedS;
        TMP_TRAIL_POS.set(strokeVis, 0.44, 0.14);
        if (camera) {
          TMP_CAM_LOCAL.copy(camera.position);
          this.roofGroup.worldToLocal(TMP_CAM_LOCAL);
        } else {
          TMP_CAM_LOCAL.set(0, 6, 18);
        }
        if (!this.tmdTrailInitialized) {
          this.tmdRibbon.reset(TMP_TRAIL_POS);
          this.tmdTrailInitialized = true;
        } else {
          this.tmdRibbon.push(TMP_TRAIL_POS, TMP_CAM_LOCAL, 0.44);
        }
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

  private alignTelescopingDamper(damper: DamperPistonVisual, target: THREE.Vector3): void {
    TMP_DIR.subVectors(target, damper.anchor);
    const len = TMP_DIR.length();
    if (len < 1e-4) return;
    TMP_DIR.divideScalar(len);

    // Fixed-length outer hydraulic cylinder sleeve anchored at floor bracket
    const barrelLen = Math.min(1.45, len * 0.62);
    damper.barrel.position.copy(damper.anchor).addScaledVector(TMP_DIR, barrelLen * 0.5);
    damper.barrel.quaternion.setFromUnitVectors(UP_VEC, TMP_DIR);
    damper.barrel.scale.set(1, barrelLen, 1);

    // Chrome inner piston rod telescoping cleanly between sleeve & sphere clevis
    const rodLen = Math.max(0.3, len - barrelLen * 0.35);
    damper.rod.position.copy(target).addScaledVector(TMP_DIR, -rodLen * 0.5);
    damper.rod.quaternion.setFromUnitVectors(UP_VEC, TMP_DIR);
    damper.rod.scale.set(1, rodLen, 1);
  }

  public clearEffects(): void {
    this.tmdTrailInitialized = false;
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
    this.tmdRibbon?.dispose();
    this.tmdRibbon = null;
    this.tmdRibbonMat = null;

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
