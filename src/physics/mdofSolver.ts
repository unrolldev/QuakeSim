import { ASCE_LIMITS } from './materials';
import { AsceLevel, StructuralSystem, TowerState } from './types';

export const DT_PHYSICS = 0.002; // Fixed 500 Hz RK4 timestep
const MAX_TMD_STROKE_M = 2.6; // Penthouse hydraulic bumper clearance

export interface SolverStepOptions {
  linearOnly?: boolean;
}

interface RK4Workspace {
  n: number;
  u: Float64Array;
  v: Float64Array;
  k1u: Float64Array;
  k1v: Float64Array;
  k2u: Float64Array;
  k2v: Float64Array;
  k3u: Float64Array;
  k3v: Float64Array;
  k4u: Float64Array;
  k4v: Float64Array;
  storyShear: Float64Array;
  floorTotalAcc: Float64Array;
}

const workspaceCache = new Map<number, RK4Workspace>();

function getWorkspace(n: number): RK4Workspace {
  let ws = workspaceCache.get(n);
  if (!ws) {
    ws = {
      n,
      u: new Float64Array(n),
      v: new Float64Array(n),
      k1u: new Float64Array(n),
      k1v: new Float64Array(n),
      k2u: new Float64Array(n),
      k2v: new Float64Array(n),
      k3u: new Float64Array(n),
      k3v: new Float64Array(n),
      k4u: new Float64Array(n),
      k4v: new Float64Array(n),
      storyShear: new Float64Array(n),
      floorTotalAcc: new Float64Array(n),
    };
    workspaceCache.set(n, ws);
  }
  return ws;
}

export function classifyAsceDrift(driftRatio: number): AsceLevel {
  if (driftRatio < ASCE_LIMITS.IO) return 'IO';
  if (driftRatio < ASCE_LIMITS.LS) return 'LS';
  if (driftRatio < ASCE_LIMITS.CP) return 'CP';
  return 'COLLAPSE';
}

export function createTowerState(system: StructuralSystem): TowerState {
  const n = system.stories;
  const degradationFactor = new Float64Array(n);
  degradationFactor.fill(1.0);

  return {
    u: new Float64Array(n),
    v: new Float64Array(n),
    aTotal: new Float64Array(n),
    uBase: 0,
    vBase: 0,
    basePlasticSlip: 0,
    uTmd: 0,
    vTmd: 0,
    tmdStroke: 0,
    plasticSlip: new Float64Array(n),
    maxDuctility: new Float64Array(n),
    degradationFactor,
    storyShear: new Float64Array(n),
    storyDriftRatio: new Float64Array(n),
    peakStoryDriftRatio: new Float64Array(n),
    maxDriftRatio: 0,
    peakRoofAccelMps2: 0,
    baseShearN: 0,
    peakBaseShearN: 0,
    tmdEnergyDissipatedJ: 0,
    hystereticEnergyJ: 0,
    asceLevel: 'IO',
    hasCollapsed: false,
  };
}

/**
 * Pure bilinear kinematic hardening restoring force evaluation.
 */
function evalBilinearForce(
  delta: number,
  plasticSlipOld: number,
  kEff: number,
  alphaH: number,
  yieldDrift: number,
  linearOnly: boolean,
): { force: number; nextSlip: number; sliderForce: number } {
  if (linearOnly) {
    return { force: kEff * delta, nextSlip: plasticSlipOld, sliderForce: 0 };
  }
  const ke = (1 - alphaH) * kEff;
  const kp = alphaH * kEff;
  const fyEp = (1 - alphaH) * kEff * yieldDrift;

  const trialSlider = ke * (delta - plasticSlipOld);
  if (Math.abs(trialSlider) <= fyEp || ke <= 0) {
    return {
      force: kp * delta + trialSlider,
      nextSlip: plasticSlipOld,
      sliderForce: trialSlider,
    };
  }
  const clampedSlider = Math.sign(trialSlider) * fyEp;
  const nextSlip = delta - clampedSlider / ke;
  return {
    force: kp * delta + clampedSlider,
    nextSlip,
    sliderForce: clampedSlider,
  };
}

interface DerivativeOut {
  kBaseU: number;
  kBaseV: number;
  kTmdU: number;
  kTmdV: number;
  baseShearN: number;
}

function evaluateDerivatives(
  system: StructuralSystem,
  state: TowerState,
  u: Float64Array,
  v: Float64Array,
  uBase: number,
  vBase: number,
  uTmd: number,
  vTmd: number,
  groundAccelMps2: number,
  linearOnly: boolean,
  outKu: Float64Array,
  outKv: Float64Array,
  ws: RK4Workspace,
): DerivativeOut {
  const n = system.stories;
  const shear = ws.storyShear;
  const alpha = system.rayleighAlpha;
  const beta = system.rayleighBeta;

  // 1. Evaluate story shears (spring + stiffness-proportional damping)
  for (let i = 0; i < n; i++) {
    const uBelow = i === 0 ? uBase : u[i - 1]!;
    const vBelow = i === 0 ? vBase : v[i - 1]!;
    const delta = u[i]! - uBelow;
    const deltaDot = v[i]! - vBelow;

    const kNominal = system.stiffnesses[i]!;
    const deg = linearOnly ? 1.0 : state.degradationFactor[i]!;
    const kEff = kNominal * deg;

    const { force } = evalBilinearForce(
      delta,
      state.plasticSlip[i]!,
      kEff,
      system.postYieldRatios[i]!,
      system.yieldDriftsM[i]!,
      linearOnly,
    );

    const dampingShear = beta * kNominal * deltaDot;
    shear[i] = force + dampingShear;
  }

  // 2. TMD reaction force on roof
  let tmdForceOnTmd = 0;
  let kTmdU = 0;
  let kTmdV = 0;
  if (system.tmd.enabled) {
    const stroke = uTmd - u[n - 1]!;
    const strokeDot = vTmd - v[n - 1]!;
    let bumperForce = 0;
    const absStroke = Math.abs(stroke);
    if (absStroke > MAX_TMD_STROKE_M) {
      const excess = absStroke - MAX_TMD_STROKE_M;
      // Smooth hydraulic end-stop buffer preventing unphysical stroke blowup
      bumperForce =
        Math.sign(stroke) * system.tmd.stiffnessNPerM * 8.0 * excess +
        system.tmd.dampingNPerMps * 3.0 * strokeDot;
    }
    tmdForceOnTmd =
      system.tmd.stiffnessNPerM * stroke + system.tmd.dampingNPerMps * strokeDot + bumperForce;
    kTmdU = vTmd;
    kTmdV = -groundAccelMps2 - tmdForceOnTmd / system.tmd.massKg;
  }

  // 3. Superstructure floor accelerations
  let massDampReactionOnBase = 0;
  for (let i = 0; i < n; i++) {
    const m = system.masses[i]!;
    const shearBelow = shear[i]!;
    const shearAbove = i < n - 1 ? shear[i + 1]! : 0;
    const massDamp = alpha * m * (v[i]! - vBase);
    massDampReactionOnBase += massDamp;

    let netForce = -shearBelow + shearAbove - massDamp;
    if (i === n - 1 && system.tmd.enabled) {
      netForce += tmdForceOnTmd;
    }

    const totalAccel = netForce / m;
    ws.floorTotalAcc[i] = totalAccel;
    outKu[i] = v[i]!;
    outKv[i] = totalAccel - groundAccelMps2;
  }

  // 4. Base isolator DOF (if enabled)
  let kBaseU = 0;
  let kBaseV = 0;
  let baseShearN = shear[0]!;

  if (system.baseIsolation.enabled) {
    const iso = system.baseIsolation;
    const keIso = (1 - iso.postYieldRatio) * iso.stiffnessNPerM;
    const kpIso = iso.postYieldRatio * iso.stiffnessNPerM;
    const fyEpIso = (1 - iso.postYieldRatio) * iso.yieldForceN;
    const trialIso = keIso * (uBase - state.basePlasticSlip);

    let fIsoSpring = 0;
    if (linearOnly || Math.abs(trialIso) <= fyEpIso) {
      fIsoSpring = kpIso * uBase + trialIso;
    } else {
      fIsoSpring = kpIso * uBase + Math.sign(trialIso) * fyEpIso;
    }

    const fIsoTotal = fIsoSpring + iso.dampingNPerMps * vBase;
    baseShearN = fIsoTotal;
    const netBaseForce = shear[0]! - fIsoTotal + massDampReactionOnBase;
    kBaseU = vBase;
    kBaseV = -groundAccelMps2 + netBaseForce / iso.baseMassKg;
  }

  return { kBaseU, kBaseV, kTmdU, kTmdV, baseShearN };
}

/**
 * Advances the coupled MDOF + Base Isolation + TMD state by one fixed RK4 timestep `dt`.
 */
export function stepTowerRK4(
  system: StructuralSystem,
  state: TowerState,
  groundAccelAt: (timeS: number) => number,
  tStart: number,
  dt: number = DT_PHYSICS,
  options: SolverStepOptions = {},
): void {
  const n = system.stories;
  const linearOnly = options.linearOnly ?? false;
  const ws = getWorkspace(n);

  const halfDt = 0.5 * dt;
  const sixthDt = dt / 6;

  const ag0 = groundAccelAt(tStart);
  const agMid = groundAccelAt(tStart + halfDt);
  const agEnd = groundAccelAt(tStart + dt);

  // Stage 1
  const d1 = evaluateDerivatives(
    system,
    state,
    state.u,
    state.v,
    state.uBase,
    state.vBase,
    state.uTmd,
    state.vTmd,
    ag0,
    linearOnly,
    ws.k1u,
    ws.k1v,
    ws,
  );

  // Stage 2
  for (let i = 0; i < n; i++) {
    ws.u[i] = state.u[i]! + halfDt * ws.k1u[i]!;
    ws.v[i] = state.v[i]! + halfDt * ws.k1v[i]!;
  }
  const d2 = evaluateDerivatives(
    system,
    state,
    ws.u,
    ws.v,
    state.uBase + halfDt * d1.kBaseU,
    state.vBase + halfDt * d1.kBaseV,
    state.uTmd + halfDt * d1.kTmdU,
    state.vTmd + halfDt * d1.kTmdV,
    agMid,
    linearOnly,
    ws.k2u,
    ws.k2v,
    ws,
  );

  // Stage 3
  for (let i = 0; i < n; i++) {
    ws.u[i] = state.u[i]! + halfDt * ws.k2u[i]!;
    ws.v[i] = state.v[i]! + halfDt * ws.k2v[i]!;
  }
  const d3 = evaluateDerivatives(
    system,
    state,
    ws.u,
    ws.v,
    state.uBase + halfDt * d2.kBaseU,
    state.vBase + halfDt * d2.kBaseV,
    state.uTmd + halfDt * d2.kTmdU,
    state.vTmd + halfDt * d2.kTmdV,
    agMid,
    linearOnly,
    ws.k3u,
    ws.k3v,
    ws,
  );

  // Stage 4
  for (let i = 0; i < n; i++) {
    ws.u[i] = state.u[i]! + dt * ws.k3u[i]!;
    ws.v[i] = state.v[i]! + dt * ws.k3v[i]!;
  }
  const d4 = evaluateDerivatives(
    system,
    state,
    ws.u,
    ws.v,
    state.uBase + dt * d3.kBaseU,
    state.vBase + dt * d3.kBaseV,
    state.uTmd + dt * d3.kTmdU,
    state.vTmd + dt * d3.kTmdV,
    agEnd,
    linearOnly,
    ws.k4u,
    ws.k4v,
    ws,
  );

  // Combine RK4 state update
  let valid = true;
  for (let i = 0; i < n; i++) {
    const uNext =
      state.u[i]! +
      sixthDt * (ws.k1u[i]! + 2 * ws.k2u[i]! + 2 * ws.k3u[i]! + ws.k4u[i]!);
    const vNext =
      state.v[i]! +
      sixthDt * (ws.k1v[i]! + 2 * ws.k2v[i]! + 2 * ws.k3v[i]! + ws.k4v[i]!);

    if (!Number.isFinite(uNext) || !Number.isFinite(vNext)) {
      valid = false;
      break;
    }
    state.u[i] = uNext;
    state.v[i] = vNext;
  }

  if (system.baseIsolation.enabled && valid) {
    const uB =
      state.uBase +
      sixthDt * (d1.kBaseU + 2 * d2.kBaseU + 2 * d3.kBaseU + d4.kBaseU);
    const vB =
      state.vBase +
      sixthDt * (d1.kBaseV + 2 * d2.kBaseV + 2 * d3.kBaseV + d4.kBaseV);
    if (Number.isFinite(uB) && Number.isFinite(vB)) {
      state.uBase = uB;
      state.vBase = vB;
    } else {
      valid = false;
    }
  } else {
    state.uBase = 0;
    state.vBase = 0;
  }

  if (system.tmd.enabled && valid) {
    const uT =
      state.uTmd + sixthDt * (d1.kTmdU + 2 * d2.kTmdU + 2 * d3.kTmdU + d4.kTmdU);
    const vT =
      state.vTmd + sixthDt * (d1.kTmdV + 2 * d2.kTmdV + 2 * d3.kTmdV + d4.kTmdV);
    if (Number.isFinite(uT) && Number.isFinite(vT)) {
      state.uTmd = uT;
      state.vTmd = vT;
    } else {
      valid = false;
    }
  } else {
    state.uTmd = state.u[n - 1] ?? 0;
    state.vTmd = state.v[n - 1] ?? 0;
  }

  if (!valid) {
    state.u.fill(0);
    state.v.fill(0);
    state.uBase = 0;
    state.vBase = 0;
    state.uTmd = 0;
    state.vTmd = 0;
    return;
  }

  // Evaluate final step outputs & commit hysteretic plastic slips
  const dEnd = evaluateDerivatives(
    system,
    state,
    state.u,
    state.v,
    state.uBase,
    state.vBase,
    state.uTmd,
    state.vTmd,
    agEnd,
    linearOnly,
    ws.k1u,
    ws.k1v,
    ws,
  );

  let instantMaxDrift = 0;
  for (let i = 0; i < n; i++) {
    state.aTotal[i] = ws.floorTotalAcc[i]!;
    state.storyShear[i] = ws.storyShear[i]!;

    const uBelow = i === 0 ? state.uBase : state.u[i - 1]!;
    const delta = state.u[i]! - uBelow;
    const driftRatio = Math.abs(delta) / system.storyHeightM;
    state.storyDriftRatio[i] = driftRatio;

    if (driftRatio > state.peakStoryDriftRatio[i]!) {
      state.peakStoryDriftRatio[i] = driftRatio;
    }
    if (driftRatio > instantMaxDrift) {
      instantMaxDrift = driftRatio;
    }

    if (!linearOnly) {
      const kNominal = system.stiffnesses[i]!;
      const kEff = kNominal * state.degradationFactor[i]!;
      const yieldDrift = system.yieldDriftsM[i]!;
      const { nextSlip, sliderForce } = evalBilinearForce(
        delta,
        state.plasticSlip[i]!,
        kEff,
        system.postYieldRatios[i]!,
        yieldDrift,
        false,
      );
      const dSlip = nextSlip - state.plasticSlip[i]!;
      if (Math.abs(dSlip) > 0) {
        state.hystereticEnergyJ += Math.abs(sliderForce * dSlip);
        state.plasticSlip[i] = nextSlip;
      }

      const ductility = Math.abs(delta) / yieldDrift;
      if (ductility > state.maxDuctility[i]!) {
        state.maxDuctility[i] = ductility;
        if (ductility > 1.25) {
          const degRate = system.degradationRates[i]!;
          const targetDeg = Math.max(0.35, 1.0 - degRate * (ductility - 1.25));
          if (targetDeg < state.degradationFactor[i]!) {
            state.degradationFactor[i] = targetDeg;
          }
        }
      }
    }
  }

  // Commit base isolator plastic slip if active
  if (system.baseIsolation.enabled && !linearOnly) {
    const iso = system.baseIsolation;
    const keIso = (1 - iso.postYieldRatio) * iso.stiffnessNPerM;
    const fyEpIso = (1 - iso.postYieldRatio) * iso.yieldForceN;
    const trialIso = keIso * (state.uBase - state.basePlasticSlip);
    if (Math.abs(trialIso) > fyEpIso && keIso > 0) {
      const clamped = Math.sign(trialIso) * fyEpIso;
      const nextSlip = state.uBase - clamped / keIso;
      state.hystereticEnergyJ += Math.abs(clamped * (nextSlip - state.basePlasticSlip));
      state.basePlasticSlip = nextSlip;
    }
  }

  // Accumulate TMD damper energy dissipated
  if (system.tmd.enabled) {
    state.tmdStroke = state.uTmd - state.u[n - 1]!;
    const strokeDot = state.vTmd - state.v[n - 1]!;
    state.tmdEnergyDissipatedJ += system.tmd.dampingNPerMps * strokeDot * strokeDot * dt;
  } else {
    state.tmdStroke = 0;
  }

  if (instantMaxDrift > state.maxDriftRatio) {
    state.maxDriftRatio = instantMaxDrift;
  }

  const roofAccelAbs = Math.abs(state.aTotal[n - 1] ?? 0);
  if (roofAccelAbs > state.peakRoofAccelMps2) {
    state.peakRoofAccelMps2 = roofAccelAbs;
  }

  state.baseShearN = dEnd.baseShearN;
  const absBaseShear = Math.abs(dEnd.baseShearN);
  if (absBaseShear > state.peakBaseShearN) {
    state.peakBaseShearN = absBaseShear;
  }

  state.asceLevel = classifyAsceDrift(state.maxDriftRatio);
  if (state.maxDriftRatio >= ASCE_LIMITS.CP) {
    state.hasCollapsed = true;
  }
}

/**
 * Computes total mechanical energy (Kinetic + Linear Elastic Potential)
 * for an undamped linear system (used by Verify Math & Vitest).
 */
export function computeLinearMechanicalEnergyJ(
  system: StructuralSystem,
  state: TowerState,
): number {
  let ke = 0;
  let pe = 0;
  const n = system.stories;
  for (let i = 0; i < n; i++) {
    const m = system.masses[i]!;
    const v = state.v[i]!;
    ke += 0.5 * m * v * v;

    const uBelow = i === 0 ? state.uBase : state.u[i - 1]!;
    const delta = state.u[i]! - uBelow;
    pe += 0.5 * system.stiffnesses[i]! * delta * delta;
  }
  return ke + pe;
}
