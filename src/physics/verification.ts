import {
  computeLinearMechanicalEnergyJ,
  createTowerState,
  DT_PHYSICS,
  stepTowerRK4,
} from './mdofSolver';
import { solveModalAnalysis } from './modalAnalysis';
import { buildStructuralSystem } from './retrofits';
import { BuildingParams, RetrofitParams, VerificationCheck } from './types';

const NO_RETROFIT: RetrofitParams = {
  tmdEnabled: false,
  tmdMassRatio: 0.05,
  tmdTuningScale: 1.0,
  tmdDampingScale: 1.0,
  baseIsolationEnabled: false,
  isolationPeriodS: 2.6,
  crossBracingEnabled: false,
};

/**
 * Runs real-time numerical physics & solver verification checks directly against
 * the production RK4 integrator, Jacobi generalized eigensolver, and Den Hartog formulas.
 */
export function runPhysicsVerificationSuite(): VerificationCheck[] {
  const checks: VerificationCheck[] = [];

  // 1. Analytical 1-DOF Frequency vs Jacobi Eigenvalue Solver
  {
    const m = 180_000;
    const k = 108_200_000;
    const analyticalFreqHz = Math.sqrt(k / m) / (2 * Math.PI);
    const modal = solveModalAnalysis([m], [k]);
    const measuredFreqHz = modal.frequenciesHz[0]!;
    const errorPct = (Math.abs(measuredFreqHz - analyticalFreqHz) / analyticalFreqHz) * 100;
    const tolerancePct = 0.01;
    checks.push({
      id: '1dof-eigen',
      name: '1-DOF Analytical Frequency vs. Jacobi Eigensolver',
      equation: 'f = (1 / 2π) √(k / m)',
      expectedLabel: `${analyticalFreqHz.toFixed(6)} Hz`,
      measuredLabel: `${measuredFreqHz.toFixed(6)} Hz`,
      errorPct,
      tolerancePct,
      passed: errorPct < tolerancePct,
      details: 'Validates mass-orthonormal Jacobi transformation for single-story oscillator.',
    });
  }

  // 2. Closed-Form 8-Story Uniform Shear-Building Analytical Eigenvalues vs Jacobi Solver
  {
    const n = 8;
    const m = 180_000;
    const k = 108_200_000;
    const masses = Array.from({ length: n }, () => m);
    const stiffnesses = Array.from({ length: n }, () => k);
    const modal = solveModalAnalysis(masses, stiffnesses);

    // Exact closed-form natural frequencies of uniform N-DOF shear beam:
    // omega_r = 2 * sqrt(k/m) * sin((2r - 1)*pi / (2*(2N + 1)))
    let maxErrPct = 0;
    for (let r = 1; r <= 3; r++) {
      const exactOmega = 2 * Math.sqrt(k / m) * Math.sin(((2 * r - 1) * Math.PI) / (2 * (2 * n + 1)));
      const exactHz = exactOmega / (2 * Math.PI);
      const numHz = modal.frequenciesHz[r - 1]!;
      const err = (Math.abs(numHz - exactHz) / exactHz) * 100;
      if (err > maxErrPct) maxErrPct = err;
    }

    const exactF1 =
      (2 * Math.sqrt(k / m) * Math.sin(Math.PI / (2 * (2 * n + 1)))) / (2 * Math.PI);
    const measuredF1 = modal.frequenciesHz[0]!;
    const tolerancePct = 0.01;
    checks.push({
      id: '8dof-eigen',
      name: '8-DOF Uniform Shear Beam Analytical vs. Jacobi Modes (f₁–f₃)',
      equation: 'ωᵣ = 2√(k/m)·sin((2r−1)π / 2(2N+1))',
      expectedLabel: `f₁ = ${exactF1.toFixed(5)} Hz`,
      measuredLabel: `f₁ = ${measuredF1.toFixed(5)} Hz`,
      errorPct: maxErrPct,
      tolerancePct,
      passed: maxErrPct < tolerancePct,
      details: 'Max error across first three flexural shear modes f₁, f₂, and f₃.',
    });
  }

  // 3. Undamped (zeta = 0) Free-Vibration Total Mechanical Energy Conservation (RK4 over 10s)
  {
    const building: BuildingParams = {
      stories: 5,
      storyHeightM: 3.5,
      material: 'steel',
      dampingRatio: 0,
    };
    const system = buildStructuralSystem(building, NO_RETROFIT);
    const state = createTowerState(system);
    // Initialize smooth first-mode displacement
    const mode1 = system.modeShapes[0]!;
    for (let i = 0; i < system.stories; i++) {
      state.u[i] = 0.025 * mode1[i]!;
      state.v[i] = 0;
    }

    const initialEnergyJ = computeLinearMechanicalEnergyJ(system, state);
    const steps = Math.round(10.0 / DT_PHYSICS); // 5,000 fixed RK4 steps
    const zeroGround = () => 0;
    for (let s = 0; s < steps; s++) {
      stepTowerRK4(system, state, zeroGround, s * DT_PHYSICS, DT_PHYSICS, { linearOnly: true });
    }
    const finalEnergyJ = computeLinearMechanicalEnergyJ(system, state);
    const driftPct = (Math.abs(finalEnergyJ - initialEnergyJ) / initialEnergyJ) * 100;
    const tolerancePct = 0.05;

    checks.push({
      id: 'rk4-energy',
      name: 'Undamped (ζ = 0) Free-Vibration Mechanical Energy Conservation (10 s)',
      equation: 'E(t) = ½ vᵀMv + ½ uᵀKu = const',
      expectedLabel: `${(initialEnergyJ / 1000).toFixed(3)} kJ`,
      measuredLabel: `${(finalEnergyJ / 1000).toFixed(3)} kJ`,
      errorPct: driftPct,
      tolerancePct,
      passed: driftPct < tolerancePct,
      details: '5,000 fixed-timestep RK4 steps (dt = 0.002 s) with zero numerical dissipation.',
    });
  }

  // 4. Den Hartog Optimal TMD Harmonic Peak-Amplitude Attenuation Proof
  {
    const baseBuilding: BuildingParams = {
      stories: 1,
      storyHeightM: 3.5,
      material: 'steel',
      dampingRatio: 0.02,
    };

    const sysBare = buildStructuralSystem(baseBuilding, NO_RETROFIT);
    const sysTmd = buildStructuralSystem(baseBuilding, {
      ...NO_RETROFIT,
      tmdEnabled: true,
      tmdMassRatio: 0.05,
      tmdTuningScale: 1.0,
      tmdDampingScale: 1.0,
    });

    const f1 = sysBare.modalFrequenciesHz[0]!;
    const omega1 = 2 * Math.PI * f1;
    const driveAmp = 1.0; // 1.0 m/s^2 harmonic base excitation at exact primary resonance
    const harmonic = (t: number) => driveAmp * Math.sin(omega1 * t);

    const stateBare = createTowerState(sysBare);
    const stateTmd = createTowerState(sysTmd);
    const totalSteps = Math.round(18.0 / DT_PHYSICS);
    const measureStartStep = Math.round(10.0 / DT_PHYSICS);

    let peakBareU = 0;
    let peakTmdU = 0;

    for (let s = 0; s < totalSteps; s++) {
      const t = s * DT_PHYSICS;
      stepTowerRK4(sysBare, stateBare, harmonic, t, DT_PHYSICS, { linearOnly: true });
      stepTowerRK4(sysTmd, stateTmd, harmonic, t, DT_PHYSICS, { linearOnly: true });
      if (s >= measureStartStep) {
        peakBareU = Math.max(peakBareU, Math.abs(stateBare.u[0]!));
        peakTmdU = Math.max(peakTmdU, Math.abs(stateTmd.u[0]!));
      }
    }

    const reductionPct = ((peakBareU - peakTmdU) / peakBareU) * 100;
    // Compare steady-state uncontrolled magnification vs Den Hartog damped magnification
    // Expected reduction at mu=0.05, zeta=0.02 is > 70%
    const theoreticalBare = driveAmp / (2 * 0.02 * omega1 * omega1);
    const bareMatchErrPct = (Math.abs(peakBareU - theoreticalBare) / theoreticalBare) * 100;

    checks.push({
      id: 'den-hartog-attenuation',
      name: 'Den Hartog Optimal TMD Harmonic Resonance Attenuation (μ = 5%)',
      equation: 'f_opt = 1/(1+μ), ζ_opt = √(3μ / 8(1+μ))',
      expectedLabel: `≥ 70% peak reduction`,
      measuredLabel: `${reductionPct.toFixed(1)}% (${(peakBareU * 100).toFixed(1)} → ${(peakTmdU * 100).toFixed(1)} cm)`,
      errorPct: bareMatchErrPct,
      tolerancePct: 2.5,
      passed: reductionPct >= 70.0 && bareMatchErrPct < 2.5,
      details: `Bare resonance matches 1/(2ζω₁²) within ${bareMatchErrPct.toFixed(2)}%; Den Hartog TMD suppresses peak by ${reductionPct.toFixed(1)}%.`,
    });
  }

  return checks;
}
