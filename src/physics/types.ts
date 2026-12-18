export type MaterialId = 'steel' | 'concrete' | 'timber' | 'masonry';

export type SoilClass = 'A' | 'C' | 'E';

export type ScenarioId =
  | 'mexico-1985'
  | 'kobe-1995'
  | 'el-centro-1940'
  | 'tohoku-2011'
  | 'resonance-sweep'
  | 'manual';

export type AsceLevel = 'IO' | 'LS' | 'CP' | 'COLLAPSE';

export interface MaterialSpec {
  id: MaterialId;
  name: string;
  shortName: string;
  /** Mass per standard floor (kg) */
  floorMassKg: number;
  /** Lateral story stiffness per bay/frame (N/m) */
  storyStiffnessNPerM: number;
  /** Default Rayleigh damping ratio */
  defaultDamping: number;
  /** Yield inter-story drift ratio (e.g. 0.0085 = 0.85%) */
  yieldDriftRatio: number;
  /** Strain hardening stiffness ratio */
  postYieldRatio: number;
  /** Brittle/ductile degradation rate past yield */
  degradationRate: number;
  /** Aesthetic color accent for structural rendering */
  accentColor: string;
  /** Concrete / timber / steel slab base color */
  slabColor: number;
  description: string;
}

export interface SoilSpec {
  id: SoilClass;
  name: string;
  code: string;
  /** Kanai-Tajimi natural frequency (Hz) */
  freqHz: number;
  /** Kanai-Tajimi damping ratio */
  damping: number;
  /** Peak ground acceleration amplification factor */
  amplification: number;
  description: string;
}

export interface BuildingParams {
  stories: number;
  storyHeightM: number;
  material: MaterialId;
  dampingRatio: number;
  /** Optional scale multiplier on stiffness (1.0 = nominal) */
  stiffnessScale?: number;
}

export interface RetrofitParams {
  tmdEnabled: boolean;
  /** Total TMD mass as fraction of building superstructure mass (e.g. 0.05 = 5%) */
  tmdMassRatio: number;
  /** Multiplier relative to Den Hartog optimal frequency (1.0 = exact Den Hartog f_opt) */
  tmdTuningScale: number;
  /** Multiplier relative to Den Hartog optimal damping (1.0 = exact Den Hartog zeta_opt) */
  tmdDampingScale: number;
  /** Lead-rubber base isolation enabled */
  baseIsolationEnabled: boolean;
  /** Target isolated fundamental period in seconds (e.g. 2.6 s) */
  isolationPeriodS: number;
  /** Steel diagonal cross-bracing enabled */
  crossBracingEnabled: boolean;
}

export interface StructuralSystem {
  stories: number;
  storyHeightM: number;
  masses: Float64Array; // length N (floors 1..N)
  stiffnesses: Float64Array; // length N (story 1..N)
  yieldDriftsM: Float64Array; // length N
  postYieldRatios: Float64Array; // length N
  degradationRates: Float64Array; // length N
  rayleighAlpha: number;
  rayleighBeta: number;
  /** Superstructure natural frequencies (Hz) */
  modalFrequenciesHz: number[];
  /** Superstructure natural periods (s) */
  modalPeriodsS: number[];
  /** Mass-normalized or peak-normalized mode shapes [modeIdx][floorIdx] */
  modeShapes: number[][];
  /** Modal participation factors for first 3 modes */
  participationFactors: number[];
  /** Generalized first-mode mass M1* with roof normalized to 1.0 */
  effectiveFirstModalMassKg: number;
  totalMassKg: number;
  /** Base isolation parameters */
  baseIsolation: {
    enabled: boolean;
    baseMassKg: number;
    stiffnessNPerM: number;
    dampingNPerMps: number;
    yieldForceN: number;
    postYieldRatio: number;
  };
  /** TMD parameters */
  tmd: {
    enabled: boolean;
    massKg: number;
    stiffnessNPerM: number;
    dampingNPerMps: number;
    freqHz: number;
    dampingRatio: number;
    optimalFreqHz: number;
    optimalDampingRatio: number;
    effectiveMassRatio: number;
  };
}

export interface TowerState {
  /** Floor displacements relative to ground (m), length N */
  u: Float64Array;
  /** Floor velocities relative to ground (m/s), length N */
  v: Float64Array;
  /** Floor total accelerations (m/s^2), length N */
  aTotal: Float64Array;
  /** Base isolator displacement relative to ground (m) */
  uBase: number;
  /** Base isolator velocity relative to ground (m/s) */
  vBase: number;
  /** Base isolator plastic slip (m) */
  basePlasticSlip: number;
  /** TMD displacement relative to ground (m) */
  uTmd: number;
  /** TMD velocity relative to ground (m/s) */
  vTmd: number;
  /** TMD stroke relative to roof (m) */
  tmdStroke: number;
  /** Plastic slip per story (m), length N */
  plasticSlip: Float64Array;
  /** Peak absolute ductility achieved per story for degradation tracking */
  maxDuctility: Float64Array;
  /** Current stiffness degradation multiplier (0.45..1.0) per story */
  degradationFactor: Float64Array;
  /** Current story shear force (N), length N */
  storyShear: Float64Array;
  /** Instantaneous story drift ratios |u_i - u_{i-1}| / h, length N */
  storyDriftRatio: Float64Array;
  /** Peak story drift ratio observed over entire run per story */
  peakStoryDriftRatio: Float64Array;
  /** Overall peak inter-story drift ratio across all stories */
  maxDriftRatio: number;
  /** Peak roof total acceleration (m/s^2) */
  peakRoofAccelMps2: number;
  /** Current base shear (N) */
  baseShearN: number;
  /** Peak base shear (N) */
  peakBaseShearN: number;
  /** Cumulative viscous + hysteretic energy dissipated by TMD (Joules) */
  tmdEnergyDissipatedJ: number;
  /** Cumulative hysteretic energy dissipated by structural yielding (Joules) */
  hystereticEnergyJ: number;
  /** Current ASCE 7-22 performance classification */
  asceLevel: AsceLevel;
  /** Whether collapse threshold (>= 2.5% drift) has been breached */
  hasCollapsed: boolean;
}

export interface ModalResult {
  frequenciesHz: number[];
  periodsS: number[];
  /** Eigenvectors normalized so max(|phi|) = 1 and roof/top sign is positive */
  modeShapes: number[][];
  /** Roof-normalized mode 1 (phi_1[N-1] = 1) */
  firstModeRoofNormalized: number[];
  effectiveFirstModalMassKg: number;
  participationFactors: number[];
}

export interface GroundMotionSample {
  timeS: number;
  accelMps2: number;
  velMps: number;
  dispM: number;
}

export interface ScenarioSpec {
  id: ScenarioId;
  name: string;
  shortName: string;
  year: string;
  magnitude: string;
  pgaLabel: string;
  durationS: number;
  dominantBandHz: string;
  description: string;
}

export interface TelemetryPoint {
  t: number;
  groundAccelG: number;
  towerARoofAccelG: number;
  towerBRoofAccelG: number;
  towerAMaxDriftPct: number;
  towerBMaxDriftPct: number;
  towerABaseShearMN: number;
  towerBBaseShearMN: number;
  towerADrift1Cm: number;
  towerBDrift1Cm: number;
}

export interface ChallengeMission {
  id: string;
  title: string;
  subtitle: string;
  scenarioId: ScenarioId;
  soilClass: SoilClass;
  intensity: number;
  building: BuildingParams;
  maxBudgetUsd: number;
  maxAllowedDriftPct: number;
  maxAllowedRoofAccelG?: number;
  requiredAsce: AsceLevel;
  evalDurationS: number;
  engineeringHint: string;
}

export interface ChallengeEvaluation {
  missionId: string;
  passed: boolean;
  score: number;
  costUsd: number;
  budgetUsd: number;
  peakDriftPct: number;
  peakRoofAccelG: number;
  asceLevel: AsceLevel;
  reasons: string[];
}

export interface VerificationCheck {
  id: string;
  name: string;
  equation: string;
  expectedLabel: string;
  measuredLabel: string;
  errorPct: number;
  tolerancePct: number;
  passed: boolean;
  details: string;
}
