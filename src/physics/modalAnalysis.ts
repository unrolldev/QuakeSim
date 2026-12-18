import { ModalResult } from './types';

/**
 * Solves the symmetric generalized eigenvalue problem K * phi = omega^2 * M * phi
 * for a diagonal positive-definite mass matrix M using mass-orthonormal
 * transformation K_tilde = M^{-1/2} K M^{-1/2} and cyclic Jacobi rotations.
 */
export function solveModalAnalysis(
  masses: ArrayLike<number>,
  stiffnesses: ArrayLike<number>,
): ModalResult {
  const n = masses.length;
  if (n === 0 || stiffnesses.length !== n) {
    throw new Error('Masses and stiffnesses arrays must be non-empty and equal length');
  }

  // Assemble symmetric shear-building stiffness matrix K
  const kMat: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    const ki = stiffnesses[i]!;
    kMat[i]![i]! += ki;
    if (i > 0) {
      kMat[i - 1]![i - 1]! += ki;
      kMat[i - 1]![i]! -= ki;
      kMat[i]![i - 1]! -= ki;
    }
  }

  // Transform to standard symmetric eigenvalue problem: A = M^{-1/2} K M^{-1/2}
  const invSqrtM = new Float64Array(n);
  const a: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const v: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => (i === j ? 1 : 0)),
  );

  for (let i = 0; i < n; i++) {
    const m = masses[i]!;
    if (m <= 0) {
      throw new Error(`Mass at DOF ${i} must be positive`);
    }
    invSqrtM[i] = 1 / Math.sqrt(m);
  }

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      a[i]![j] = kMat[i]![j]! * invSqrtM[i]! * invSqrtM[j]!;
    }
  }

  // Cyclic Jacobi eigenvalue iterations (converges to machine precision for N <= 20)
  const maxSweeps = 50;
  const eps = 1e-13;
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let maxOffDiag = 0;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = Math.abs(a[p]![q]!);
        if (apq > maxOffDiag) maxOffDiag = apq;
      }
    }
    if (maxOffDiag < eps) break;

    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p]![q]!;
        if (Math.abs(apq) < eps) continue;

        const app = a[p]![p]!;
        const aqq = a[q]![q]!;
        const tau = (aqq - app) / (2 * apq);
        const t =
          tau >= 0
            ? 1 / (tau + Math.sqrt(1 + tau * tau))
            : -1 / (-tau + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;

        a[p]![p] = app - t * apq;
        a[q]![q] = aqq + t * apq;
        a[p]![q] = 0;
        a[q]![p] = 0;

        for (let r = 0; r < n; r++) {
          if (r !== p && r !== q) {
            const arp = a[r]![p]!;
            const arq = a[r]![q]!;
            a[r]![p] = c * arp - s * arq;
            a[p]![r] = a[r]![p]!;
            a[r]![q] = s * arp + c * arq;
            a[q]![r] = a[r]![q]!;
          }
          const vrp = v[r]![p]!;
          const vrq = v[r]![q]!;
          v[r]![p] = c * vrp - s * vrq;
          v[r]![q] = s * vrp + c * vrq;
        }
      }
    }
  }

  // Extract eigenpairs and sort ascending by omega^2
  const pairs = Array.from({ length: n }, (_, k) => ({
    lambda: Math.max(0, a[k]![k]!),
    psi: Array.from({ length: n }, (__, i) => v[i]![k]!),
  }));
  pairs.sort((x, y) => x.lambda - y.lambda);

  const frequenciesHz: number[] = [];
  const periodsS: number[] = [];
  const modeShapes: number[][] = [];
  const participationFactors: number[] = [];

  for (let k = 0; k < n; k++) {
    const omega = Math.sqrt(pairs[k]!.lambda);
    const freq = omega / (2 * Math.PI);
    frequenciesHz.push(freq);
    periodsS.push(freq > 1e-9 ? 1 / freq : Infinity);

    // Recover physical eigenvector phi = M^{-1/2} * psi
    const phiRaw = pairs[k]!.psi.map((val, i) => val * invSqrtM[i]!);

    // Canonical sign: roof (last entry) positive if non-negligible
    const roofVal = phiRaw[n - 1]!;
    const sign = roofVal < -1e-12 ? -1 : 1;

    let maxAbs = 0;
    for (let i = 0; i < n; i++) {
      phiRaw[i] = phiRaw[i]! * sign;
      const absV = Math.abs(phiRaw[i]!);
      if (absV > maxAbs) maxAbs = absV;
    }

    const scale = maxAbs > 1e-12 ? 1 / maxAbs : 1;
    const phiNorm = phiRaw.map((val) => val * scale);
    modeShapes.push(phiNorm);

    // Modal participation factor Gamma_k = (phi^T M 1) / (phi^T M phi)
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      const m = masses[i]!;
      num += m * phiNorm[i]!;
      den += m * phiNorm[i]! * phiNorm[i]!;
    }
    participationFactors.push(den > 1e-12 ? num / den : 0);
  }

  // Compute roof-normalized mode 1 for Den Hartog generalized mass M1*
  const mode1 = modeShapes[0]!;
  const mode1Roof = Math.abs(mode1[n - 1]!) > 1e-12 ? mode1[n - 1]! : 1;
  const firstModeRoofNormalized = mode1.map((val) => val / mode1Roof);
  let effectiveFirstModalMassKg = 0;
  for (let i = 0; i < n; i++) {
    effectiveFirstModalMassKg += masses[i]! * firstModeRoofNormalized[i]! ** 2;
  }

  return {
    frequenciesHz,
    periodsS,
    modeShapes,
    firstModeRoofNormalized,
    effectiveFirstModalMassKg,
    participationFactors,
  };
}
