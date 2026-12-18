import { MATERIALS } from './materials';
import { solveModalAnalysis } from './modalAnalysis';
import { BuildingParams, RetrofitParams, StructuralSystem } from './types';

export interface DenHartogSolution {
  effectiveMassRatio: number;
  optimalFreqRatio: number;
  optimalDampingRatio: number;
  optimalFreqHz: number;
  optimalDampingNPerMps: number;
  optimalStiffnessNPerM: number;
}

/**
 * Computes Den Hartog (1956) closed-form optimal Tuned Mass Damper parameters
 * for a primary mode with angular frequency `omega1` and effective modal mass `m1Star`.
 */
export function computeDenHartogOptimal(
  omega1RadPerS: number,
  m1StarKg: number,
  tmdMassKg: number,
): DenHartogSolution {
  const mu = Math.max(1e-5, tmdMassKg / Math.max(1, m1StarKg));
  const optimalFreqRatio = 1 / (1 + mu);
  const optimalDampingRatio = Math.sqrt((3 * mu) / (8 * (1 + mu)));
  const omegaD = omega1RadPerS * optimalFreqRatio;
  const optimalFreqHz = omegaD / (2 * Math.PI);
  const optimalStiffnessNPerM = tmdMassKg * omegaD * omegaD;
  const optimalDampingNPerMps = 2 * optimalDampingRatio * tmdMassKg * omegaD;

  return {
    effectiveMassRatio: mu,
    optimalFreqRatio,
    optimalDampingRatio,
    optimalFreqHz,
    optimalDampingNPerMps,
    optimalStiffnessNPerM,
  };
}

/**
 * Builds the complete coupled structural system matrices, Rayleigh damping coefficients,
 * Den Hartog TMD parameters, and Base Isolation properties.
 */
export function buildStructuralSystem(
  building: BuildingParams,
  retrofit: RetrofitParams,
): StructuralSystem {
  const n = Math.max(1, Math.min(16, Math.round(building.stories)));
  const mat = MATERIALS[building.material];
  const stiffnessScale = building.stiffnessScale ?? 1.0;

  const masses = new Float64Array(n);
  const stiffnesses = new Float64Array(n);
  const yieldDriftsM = new Float64Array(n);
  const postYieldRatios = new Float64Array(n);
  const degradationRates = new Float64Array(n);

  const braceStiffnessBoost = retrofit.crossBracingEnabled ? 2.35 : 1.0;
  const braceYieldDriftBoost = retrofit.crossBracingEnabled ? 1.15 : 1.0;

  let totalMassKg = 0;
  for (let i = 0; i < n; i++) {
    masses[i] = mat.floorMassKg;
    totalMassKg += mat.floorMassKg;
    stiffnesses[i] = mat.storyStiffnessNPerM * stiffnessScale * braceStiffnessBoost;
    yieldDriftsM[i] = mat.yieldDriftRatio * building.storyHeightM * braceYieldDriftBoost;
    postYieldRatios[i] = mat.postYieldRatio;
    degradationRates[i] = retrofit.crossBracingEnabled ? mat.degradationRate * 0.6 : mat.degradationRate;
  }

  // Solve superstructure modal characteristics (fixed base)
  const superModal = solveModalAnalysis(masses, stiffnesses);
  const omega1Super = 2 * Math.PI * (superModal.frequenciesHz[0] ?? 1.0);
  const omega2Super =
    n >= 2 ? 2 * Math.PI * (superModal.frequenciesHz[1] ?? omega1Super / (2 * Math.PI)) : omega1Super;

  const zeta = Math.max(0, Math.min(0.25, building.dampingRatio));
  let rayleighAlpha = 0;
  let rayleighBeta = 0;
  if (zeta > 0) {
    if (n === 1) {
      rayleighAlpha = 2 * zeta * omega1Super;
      rayleighBeta = 0;
    } else {
      rayleighAlpha = zeta * ((2 * omega1Super * omega2Super) / (omega1Super + omega2Super));
      rayleighBeta = zeta * (2 / (omega1Super + omega2Super));
    }
  }

  // Lead-rubber base isolation parameters
  const baseMassKg = mat.floorMassKg;
  const totalIsolatedMassKg = totalMassKg + baseMassKg;
  const isoPeriodS = Math.max(1.2, Math.min(4.5, retrofit.isolationPeriodS));
  const omegaIso = (2 * Math.PI) / isoPeriodS;
  const postYieldIsoK = totalIsolatedMassKg * omegaIso * omegaIso;
  // Initial elastic stiffness before lead core yields is 4x post-yield rubber stiffness
  const initIsoK = postYieldIsoK * 4.0;
  const isoZeta = 0.14;
  const isoC = 2 * isoZeta * Math.sqrt(postYieldIsoK * totalIsolatedMassKg);
  const isoYieldForce = 0.045 * totalIsolatedMassKg * 9.80665;

  // Compute displayed modal system (incorporating base isolation if enabled)
  let displayModal = superModal;
  if (retrofit.baseIsolationEnabled) {
    const isoMasses = new Float64Array(n + 1);
    const isoStiffnesses = new Float64Array(n + 1);
    isoMasses[0] = baseMassKg;
    isoStiffnesses[0] = postYieldIsoK;
    for (let i = 0; i < n; i++) {
      isoMasses[i + 1] = masses[i]!;
      isoStiffnesses[i + 1] = stiffnesses[i]!;
    }
    const fullIsoModal = solveModalAnalysis(isoMasses, isoStiffnesses);
    // Keep superstructure floor coordinates (indices 1..N) for 3D floor ghost visualization
    displayModal = {
      frequenciesHz: fullIsoModal.frequenciesHz,
      periodsS: fullIsoModal.periodsS,
      modeShapes: fullIsoModal.modeShapes.map((shape) => shape.slice(1)),
      firstModeRoofNormalized: fullIsoModal.firstModeRoofNormalized.slice(1),
      effectiveFirstModalMassKg: fullIsoModal.effectiveFirstModalMassKg,
      participationFactors: fullIsoModal.participationFactors,
    };
  }

  // Tuned Mass Damper (coupled to primary superstructure mode)
  const tmdMassRatio = Math.max(0.005, Math.min(0.15, retrofit.tmdMassRatio));
  const tmdMassKg = totalMassKg * tmdMassRatio;
  const targetOmega1 = 2 * Math.PI * (superModal.frequenciesHz[0] ?? 1.0);
  const denHartog = computeDenHartogOptimal(
    targetOmega1,
    superModal.effectiveFirstModalMassKg,
    tmdMassKg,
  );

  const actualFreqHz = denHartog.optimalFreqHz * Math.max(0.35, Math.min(1.8, retrofit.tmdTuningScale));
  const actualOmega = 2 * Math.PI * actualFreqHz;
  const actualDampingRatio = Math.max(
    0.005,
    Math.min(0.65, denHartog.optimalDampingRatio * Math.max(0.1, Math.min(3.0, retrofit.tmdDampingScale))),
  );
  const tmdStiffnessNPerM = tmdMassKg * actualOmega * actualOmega;
  const tmdDampingNPerMps = 2 * actualDampingRatio * tmdMassKg * actualOmega;

  return {
    stories: n,
    storyHeightM: building.storyHeightM,
    masses,
    stiffnesses,
    yieldDriftsM,
    postYieldRatios,
    degradationRates,
    rayleighAlpha,
    rayleighBeta,
    modalFrequenciesHz: displayModal.frequenciesHz,
    modalPeriodsS: displayModal.periodsS,
    modeShapes: displayModal.modeShapes,
    participationFactors: displayModal.participationFactors,
    effectiveFirstModalMassKg: superModal.effectiveFirstModalMassKg,
    totalMassKg,
    baseIsolation: {
      enabled: retrofit.baseIsolationEnabled,
      baseMassKg,
      stiffnessNPerM: initIsoK,
      dampingNPerMps: isoC,
      yieldForceN: isoYieldForce,
      postYieldRatio: 0.25,
    },
    tmd: {
      enabled: retrofit.tmdEnabled,
      massKg: tmdMassKg,
      stiffnessNPerM: tmdStiffnessNPerM,
      dampingNPerMps: tmdDampingNPerMps,
      freqHz: actualFreqHz,
      dampingRatio: actualDampingRatio,
      optimalFreqHz: denHartog.optimalFreqHz,
      optimalDampingRatio: denHartog.optimalDampingRatio,
      effectiveMassRatio: denHartog.effectiveMassRatio,
    },
  };
}

/**
 * Estimates real-world structural retrofit capital cost in USD for Challenge Mode & ROI reports.
 */
export function estimateRetrofitCostUsd(
  building: BuildingParams,
  retrofit: RetrofitParams,
): number {
  let cost = 0;
  if (retrofit.tmdEnabled) {
    // Base penthouse gantry + viscous dampers + proportional mass cost
    const massPct = retrofit.tmdMassRatio * 100;
    cost += 220_000 + massPct * 72_000 * (building.stories / 8);
  }
  if (retrofit.baseIsolationEnabled) {
    // Elastomeric lead-rubber bearings + seismic moat + flexible utility joints
    cost += 420_000 + building.stories * 52_000;
  }
  if (retrofit.crossBracingEnabled) {
    // Steel diagonal bracing & gusset connections across stories
    cost += building.stories * 78_000;
  }
  return Math.round(cost);
}
