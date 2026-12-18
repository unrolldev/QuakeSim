import { GroundMotionEngine } from './earthquakes';
import { createTowerState, DT_PHYSICS, stepTowerRK4 } from './mdofSolver';
import { buildStructuralSystem, estimateRetrofitCostUsd } from './retrofits';
import {
  ChallengeEvaluation,
  ChallengeMission,
  RetrofitParams,
} from './types';

export const CHALLENGE_MISSIONS: ChallengeMission[] = [
  {
    id: 'kobe-hospital',
    title: 'Mission 01: Kobe Trauma Hospital Upgrade',
    subtitle: '1995 Kobe M6.9 Near-Fault Pulse · Immediate Occupancy',
    scenarioId: 'kobe-1995',
    soilClass: 'C',
    intensity: 1.0,
    building: {
      stories: 6,
      storyHeightM: 3.5,
      material: 'concrete',
      dampingRatio: 0.045,
    },
    maxBudgetUsd: 1_200_000,
    maxAllowedDriftPct: 0.7,
    requiredAsce: 'IO',
    evalDurationS: 18,
    engineeringHint:
      'High-PGA near-fault velocity pulses overwhelm rooftop TMDs alone. Lead-Rubber Base Isolation decouples the superstructure period to >2.5 s (~$732k) or pair with moderate bracing.',
  },
  {
    id: 'mexico-tower',
    title: 'Mission 02: Lakebed Financial Tower',
    subtitle: '1985 Mexico City M8.0 Basin Resonance · Life Safety & Comfort',
    scenarioId: 'mexico-1985',
    soilClass: 'E',
    intensity: 1.0,
    building: {
      stories: 8,
      storyHeightM: 3.5,
      material: 'steel',
      dampingRatio: 0.02,
    },
    maxBudgetUsd: 950_000,
    maxAllowedDriftPct: 1.5,
    maxAllowedRoofAccelG: 0.55,
    requiredAsce: 'LS',
    evalDurationS: 26,
    engineeringHint:
      'Soft lakebed clay excites the 0.72 Hz fundamental mode. A Den Hartog Tuned Mass Damper (5%–7% mass ratio) costs ~$580k–$724k and slashes resonant amplification cleanly.',
  },
  {
    id: 'tohoku-timber',
    title: 'Mission 03: CLT Civic Innovation Center',
    subtitle: '2011 Tohoku M9.0 Megathrust · Immediate Occupancy on Tight Budget',
    scenarioId: 'tohoku-2011',
    soilClass: 'A',
    intensity: 1.0,
    building: {
      stories: 4,
      storyHeightM: 3.5,
      material: 'timber',
      dampingRatio: 0.03,
    },
    maxBudgetUsd: 450_000,
    maxAllowedDriftPct: 0.7,
    requiredAsce: 'IO',
    evalDurationS: 32,
    engineeringHint:
      'Budget is capped at $450k — too tight for Base Isolation ($628k). Diagonal Steel Cross-Bracing ($312k) stiffens the 4-story CLT frame to achieve <0.7% Immediate Occupancy.',
  },
];

const G = 9.80665;

/**
 * Deterministically evaluates a candidate Tower B retrofit configuration against a Challenge Mission
 * using the full nonlinear RK4 coupled MDOF solver.
 */
export function evaluateChallengeMission(
  mission: ChallengeMission,
  retrofit: RetrofitParams,
): ChallengeEvaluation {
  const costUsd = estimateRetrofitCostUsd(mission.building, retrofit);
  const system = buildStructuralSystem(mission.building, retrofit);
  const state = createTowerState(system);
  const ground = new GroundMotionEngine(
    mission.scenarioId,
    mission.soilClass,
    mission.intensity,
  );

  const steps = Math.round(mission.evalDurationS / DT_PHYSICS);
  const groundAccelFn = (t: number) => ground.getAccelerationAt(t);

  for (let s = 0; s < steps; s++) {
    stepTowerRK4(system, state, groundAccelFn, s * DT_PHYSICS, DT_PHYSICS);
  }

  const peakDriftPct = state.maxDriftRatio * 100;
  const peakRoofAccelG = state.peakRoofAccelMps2 / G;

  const reasons: string[] = [];
  if (costUsd > mission.maxBudgetUsd) {
    reasons.push(
      `Over budget: $${(costUsd / 1e6).toFixed(2)}M > $${(mission.maxBudgetUsd / 1e6).toFixed(2)}M limit`,
    );
  }
  if (peakDriftPct > mission.maxAllowedDriftPct) {
    reasons.push(
      `Peak drift ${peakDriftPct.toFixed(2)}% exceeds ${mission.maxAllowedDriftPct.toFixed(2)}% (${mission.requiredAsce}) limit`,
    );
  }
  if (
    mission.maxAllowedRoofAccelG !== undefined &&
    peakRoofAccelG > mission.maxAllowedRoofAccelG
  ) {
    reasons.push(
      `Peak roof accel ${peakRoofAccelG.toFixed(2)}g exceeds ${mission.maxAllowedRoofAccelG.toFixed(2)}g limit`,
    );
  }

  const passed = reasons.length === 0;

  // Engineering Efficiency Score (0–100): rewards drift margin + budget efficiency
  const driftMargin = Math.max(
    0,
    1 - peakDriftPct / Math.max(0.1, mission.maxAllowedDriftPct),
  );
  const budgetMargin = Math.max(0, 1 - costUsd / Math.max(1, mission.maxBudgetUsd));
  const rawScore = passed
    ? Math.round(65 + 22 * driftMargin + 13 * budgetMargin)
    : Math.round(Math.max(10, 50 * Math.max(0, 1 - (peakDriftPct - mission.maxAllowedDriftPct) / 2)));

  if (passed) {
    reasons.push(
      `Drift ${peakDriftPct.toFixed(2)}% ≤ ${mission.maxAllowedDriftPct.toFixed(2)}% (${state.asceLevel})`,
    );
    reasons.push(
      `Capital cost $${costUsd.toLocaleString()} within $${mission.maxBudgetUsd.toLocaleString()} budget`,
    );
  }

  return {
    missionId: mission.id,
    passed,
    score: Math.min(100, Math.max(0, rawScore)),
    costUsd,
    budgetUsd: mission.maxBudgetUsd,
    peakDriftPct,
    peakRoofAccelG,
    asceLevel: state.asceLevel,
    reasons,
  };
}
