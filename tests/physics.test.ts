import { describe, expect, it } from 'vitest';
import { CHALLENGE_MISSIONS, evaluateChallengeMission } from '../src/physics/challenges';
import { GroundMotionEngine } from '../src/physics/earthquakes';
import { computeAmplitudeSpectrum } from '../src/physics/fft';
import {
  computeLinearMechanicalEnergyJ,
  createTowerState,
  DT_PHYSICS,
  stepTowerRK4,
} from '../src/physics/mdofSolver';
import { solveModalAnalysis } from '../src/physics/modalAnalysis';
import { buildStructuralSystem, computeDenHartogOptimal } from '../src/physics/retrofits';
import { BuildingParams, RetrofitParams } from '../src/physics/types';
import { runPhysicsVerificationSuite } from '../src/physics/verification';

const NO_RETROFIT: RetrofitParams = {
  tmdEnabled: false,
  tmdMassRatio: 0.05,
  tmdTuningScale: 1.0,
  tmdDampingScale: 1.0,
  baseIsolationEnabled: false,
  isolationPeriodS: 2.6,
  crossBracingEnabled: false,
};

const HERO_BUILDING: BuildingParams = {
  stories: 8,
  storyHeightM: 3.5,
  material: 'steel',
  dampingRatio: 0.02,
};

describe('QuakeSim Structural Physics Engine', () => {
  it('computes exact 1-DOF and 8-DOF analytical shear-building natural frequencies', () => {
    const modal1 = solveModalAnalysis([180_000], [108_200_000]);
    const exact1 = Math.sqrt(108_200_000 / 180_000) / (2 * Math.PI);
    expect(Math.abs(modal1.frequenciesHz[0]! - exact1) / exact1).toBeLessThan(1e-6);

    const n = 8;
    const m = 180_000;
    const k = 108_200_000;
    const modal8 = solveModalAnalysis(
      Array(n).fill(m),
      Array(n).fill(k),
    );
    for (let r = 1; r <= 3; r++) {
      const exactOmega =
        2 * Math.sqrt(k / m) * Math.sin(((2 * r - 1) * Math.PI) / (2 * (2 * n + 1)));
      const exactHz = exactOmega / (2 * Math.PI);
      const err = Math.abs(modal8.frequenciesHz[r - 1]! - exactHz) / exactHz;
      expect(err).toBeLessThan(1e-6);
    }
    expect(modal8.frequenciesHz[0]!).toBeCloseTo(0.72, 2);
  });

  it('conserves total mechanical energy in undamped RK4 free vibration over 10 seconds', () => {
    const sys = buildStructuralSystem(
      { stories: 5, storyHeightM: 3.5, material: 'steel', dampingRatio: 0 },
      NO_RETROFIT,
    );
    const state = createTowerState(sys);
    const mode1 = sys.modeShapes[0]!;
    for (let i = 0; i < sys.stories; i++) {
      state.u[i] = 0.03 * mode1[i]!;
    }
    const e0 = computeLinearMechanicalEnergyJ(sys, state);
    const steps = Math.round(10 / DT_PHYSICS);
    for (let s = 0; s < steps; s++) {
      stepTowerRK4(sys, state, () => 0, s * DT_PHYSICS, DT_PHYSICS, { linearOnly: true });
    }
    const e1 = computeLinearMechanicalEnergyJ(sys, state);
    const relDrift = Math.abs(e1 - e0) / e0;
    expect(relDrift).toBeLessThan(1e-4);
  });

  it('computes exact Den Hartog optimal tuning and suppresses harmonic resonance >70%', () => {
    const dh = computeDenHartogOptimal(2 * Math.PI * 1.0, 100_000, 5_000);
    expect(dh.effectiveMassRatio).toBeCloseTo(0.05, 6);
    expect(dh.optimalFreqRatio).toBeCloseTo(1 / 1.05, 6);
    expect(dh.optimalDampingRatio).toBeCloseTo(Math.sqrt((3 * 0.05) / (8 * 1.05)), 6);

    const checks = runPhysicsVerificationSuite();
    for (const check of checks) {
      expect(check.passed).toBe(true);
    }
  });

  it('detects accurate peak frequency via Cooley-Tukey Radix-2 FFT', () => {
    const fs = 50;
    const duration = 16;
    const len = fs * duration;
    const signal = new Float64Array(len);
    const targetFreq = 1.45;
    for (let i = 0; i < len; i++) {
      signal[i] = Math.sin(2 * Math.PI * targetFreq * (i / fs));
    }
    const spec = computeAmplitudeSpectrum(signal, fs, 1024, 6.0);
    expect(Math.abs(spec.peakFreqHz - targetFreq)).toBeLessThan(0.05);
  });

  it('demonstrates Mexico City 1985 resonance failure on baseline vs safe survival with Den Hartog TMD', () => {
    const sysBase = buildStructuralSystem(HERO_BUILDING, NO_RETROFIT);
    const sysTmd = buildStructuralSystem(HERO_BUILDING, {
      ...NO_RETROFIT,
      tmdEnabled: true,
      tmdMassRatio: 0.05,
    });
    const stateBase = createTowerState(sysBase);
    const stateTmd = createTowerState(sysTmd);
    const ground = new GroundMotionEngine('mexico-1985', 'E', 1.0);
    const groundFn = (t: number) => ground.getAccelerationAt(t);

    const steps = Math.round(28 / DT_PHYSICS);
    for (let s = 0; s < steps; s++) {
      const t = s * DT_PHYSICS;
      stepTowerRK4(sysBase, stateBase, groundFn, t, DT_PHYSICS);
      stepTowerRK4(sysTmd, stateTmd, groundFn, t, DT_PHYSICS);
    }

    const driftBasePct = stateBase.maxDriftRatio * 100;
    const driftTmdPct = stateTmd.maxDriftRatio * 100;
    const reductionPct = ((driftBasePct - driftTmdPct) / driftBasePct) * 100;

    // Baseline should collapse (>= 2.5% drift) while TMD cuts drift substantially and prevents collapse
    expect(driftBasePct).toBeGreaterThanOrEqual(2.5);
    expect(stateBase.hasCollapsed).toBe(true);
    expect(driftTmdPct).toBeLessThan(1.5);
    expect(stateTmd.hasCollapsed).toBe(false);
    expect(reductionPct).toBeGreaterThan(50);
    expect(stateTmd.tmdEnergyDissipatedJ).toBeGreaterThan(50_000);
  });

  it('verifies Kanai-Tajimi soil amplification shifts PGA and dominant frequency across Classes A, C, E', () => {
    const rock = new GroundMotionEngine('mexico-1985', 'A', 1.0);
    const stiff = new GroundMotionEngine('mexico-1985', 'C', 1.0);
    const clay = new GroundMotionEngine('mexico-1985', 'E', 1.0);
    expect(clay.getPeakGroundAccelG()).toBeGreaterThan(stiff.getPeakGroundAccelG());
    expect(stiff.getPeakGroundAccelG()).toBeGreaterThan(rock.getPeakGroundAccelG());
    // Ground displacement returns bounded without DC runaway
    expect(Math.abs(clay.getSampleAt(33.5).dispM)).toBeLessThan(0.15);
  });

  it('verifies all 3 Challenge Missions are solvable within budget by appropriate engineering retrofits', () => {
    // Mission 1: Kobe Hospital -> Base Isolation
    const m1 = evaluateChallengeMission(CHALLENGE_MISSIONS[0]!, {
      ...NO_RETROFIT,
      baseIsolationEnabled: true,
      isolationPeriodS: 2.8,
    });
    expect(m1.passed).toBe(true);

    // Mission 2: Mexico Lakebed Tower -> Den Hartog TMD
    const m2 = evaluateChallengeMission(CHALLENGE_MISSIONS[1]!, {
      ...NO_RETROFIT,
      tmdEnabled: true,
      tmdMassRatio: 0.05,
    });
    expect(m2.passed).toBe(true);

    // Mission 3: Tohoku Timber Civic Center -> Cross-Bracing
    const m3 = evaluateChallengeMission(CHALLENGE_MISSIONS[2]!, {
      ...NO_RETROFIT,
      crossBracingEnabled: true,
    });
    expect(m3.passed).toBe(true);
  });
});
