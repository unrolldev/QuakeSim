import { MaterialId, MaterialSpec, SoilClass, SoilSpec } from './types';

export const MATERIALS: Record<MaterialId, MaterialSpec> = {
  steel: {
    id: 'steel',
    name: 'Steel Moment Frame',
    shortName: 'Steel SMRF',
    // Calibrated so an 8-story building has f1 ~= 0.72 Hz (T1 ~= 1.39 s),
    // matching mid-rise urban steel frames in basin resonance.
    floorMassKg: 180_000,
    storyStiffnessNPerM: 108_200_000,
    defaultDamping: 0.02,
    yieldDriftRatio: 0.0085,
    postYieldRatio: 0.035,
    degradationRate: 0.28,
    accentColor: '#38bdf8',
    slabColor: 0x1e293b,
    description: 'Ductile structural steel frame with 2% inherent damping and 0.85% yield drift.',
  },
  concrete: {
    id: 'concrete',
    name: 'Reinforced Concrete',
    shortName: 'RC Frame',
    floorMassKg: 260_000,
    storyStiffnessNPerM: 195_000_000,
    defaultDamping: 0.045,
    yieldDriftRatio: 0.0075,
    postYieldRatio: 0.045,
    degradationRate: 0.11,
    accentColor: '#94a3b8',
    slabColor: 0x334155,
    description: 'Heavy RC frame with higher lateral stiffness, 4.5% damping, and earlier cracking.',
  },
  timber: {
    id: 'timber',
    name: 'Mass Timber (CLT)',
    shortName: 'CLT Timber',
    floorMassKg: 95_000,
    storyStiffnessNPerM: 68_000_000,
    defaultDamping: 0.03,
    yieldDriftRatio: 0.012,
    postYieldRatio: 0.08,
    degradationRate: 0.05,
    accentColor: '#d97706',
    slabColor: 0x784c2a,
    description: 'Lightweight cross-laminated timber reducing seismic inertial mass by ~47%.',
  },
  masonry: {
    id: 'masonry',
    name: 'Unreinforced Masonry',
    shortName: 'URM',
    floorMassKg: 290_000,
    storyStiffnessNPerM: 225_000_000,
    defaultDamping: 0.05,
    yieldDriftRatio: 0.004,
    postYieldRatio: 0.02,
    degradationRate: 0.18,
    accentColor: '#f87171',
    slabColor: 0x5c362e,
    description: 'High-mass brittle masonry vulnerable to low-drift cracking and rapid degradation.',
  },
};

export const SOIL_CLASSES: Record<SoilClass, SoilSpec> = {
  A: {
    id: 'A',
    name: 'Class A — Hard Bedrock',
    code: 'SITE CLASS A',
    freqHz: 5.0,
    damping: 0.62,
    amplification: 0.85,
    description: 'Competent crystalline bedrock; minimal long-period amplification.',
  },
  C: {
    id: 'C',
    name: 'Class C — Dense Stiff Soil',
    code: 'SITE CLASS C',
    freqHz: 2.1,
    damping: 0.45,
    amplification: 1.15,
    description: 'Very dense soil & soft rock; broad amplification across 1–3 Hz.',
  },
  E: {
    id: 'E',
    name: 'Class E — Soft Lakebed Clay',
    code: 'SITE CLASS E',
    freqHz: 0.72,
    damping: 0.22,
    amplification: 1.65,
    description: 'Deep soft clay basin (Mexico City SCT effect); sharp 0.6–0.9 Hz resonance.',
  },
};

/** ASCE 7-22 Inter-Story Drift Thresholds */
export const ASCE_LIMITS = {
  IO: 0.007, // 0.7% Immediate Occupancy
  LS: 0.015, // 1.5% Life Safety
  CP: 0.025, // 2.5% Collapse Prevention
} as const;
