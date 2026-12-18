import { SOIL_CLASSES } from './materials';
import { DT_PHYSICS } from './mdofSolver';
import { GroundMotionSample, ScenarioId, ScenarioSpec, SoilClass } from './types';

export const SCENARIOS: Record<ScenarioId, ScenarioSpec> = {
  'mexico-1985': {
    id: 'mexico-1985',
    name: '1985 Mexico City (Michoacán)',
    shortName: 'Mexico ’85',
    year: '1985',
    magnitude: 'M8.0',
    pgaLabel: '0.20g Basin Resonance',
    durationS: 34,
    dominantBandHz: '0.65 – 0.85 Hz',
    description:
      'Long-duration harmonic lakebed waves matching mid-rise fundamental period — classic catastrophic resonance.',
  },
  'kobe-1995': {
    id: 'kobe-1995',
    name: '1995 Kobe Near-Fault Pulse',
    shortName: 'Kobe ’95',
    year: '1995',
    magnitude: 'M6.9',
    pgaLabel: '0.78g Velocity Pulse',
    durationS: 22,
    dominantBandHz: '0.90 – 2.80 Hz',
    description:
      'Violent forward-directivity fault-rupture pulse delivering massive early kinetic shock.',
  },
  'el-centro-1940': {
    id: 'el-centro-1940',
    name: '1940 El Centro (Imperial Valley)',
    shortName: 'El Centro',
    year: '1940',
    magnitude: 'M6.9',
    pgaLabel: '0.35g Broadband',
    durationS: 30,
    dominantBandHz: '1.00 – 4.20 Hz',
    description:
      'Benchmark broadband crustal ground motion exciting multiple higher structural modes.',
  },
  'tohoku-2011': {
    id: 'tohoku-2011',
    name: '2011 Tohoku Megathrust',
    shortName: 'Tohoku ’11',
    year: '2011',
    magnitude: 'M9.0',
    pgaLabel: '0.58g Dual Subevent',
    durationS: 44,
    dominantBandHz: '0.50 – 3.00 Hz',
    description:
      'Prolonged twin-rupture subduction megathrust testing cumulative low-cycle fatigue and hysteresis.',
  },
  'resonance-sweep': {
    id: 'resonance-sweep',
    name: 'Harmonic Resonance Sweep',
    shortName: 'Sweep',
    year: 'LAB',
    magnitude: '0.2–5 Hz',
    pgaLabel: '0.09g Chirp',
    durationS: 32,
    dominantBandHz: '0.20 → 5.00 Hz',
    description:
      'Controlled sinusoidal frequency sweep illuminating exact modal resonances f1, f2, and f3 sequentially.',
  },
  manual: {
    id: 'manual',
    name: 'Interactive Manual Shake Pad',
    shortName: 'Manual',
    year: 'LIVE',
    magnitude: 'USER',
    pgaLabel: 'Real-Time Actuator',
    durationS: 9999,
    dominantBandHz: 'User Controlled',
    description:
      'Drag horizontally on the actuator pad to inject live ground motion into both hydraulic shake tables.',
  },
};

const G = 9.80665;

/** Deterministic seeded PRNG (Mulberry32) */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface SpectralComponent {
  freqHz: number;
  amp: number;
  phase: number;
}

function buildComponents(
  seed: number,
  count: number,
  fMin: number,
  fMax: number,
  peakFreq?: number,
  peakSigma?: number,
): SpectralComponent[] {
  const rand = createRng(seed);
  const comps: SpectralComponent[] = [];
  for (let i = 0; i < count; i++) {
    const frac = i / Math.max(1, count - 1);
    const jitter = (rand() - 0.5) * ((fMax - fMin) / count) * 0.7;
    const freqHz = Math.max(0.15, fMin + frac * (fMax - fMin) + jitter);
    let weight = 0.65 + 0.55 * rand();
    if (peakFreq !== undefined && peakSigma !== undefined) {
      const dist = (freqHz - peakFreq) / peakSigma;
      weight *= 0.25 + 1.9 * Math.exp(-0.5 * dist * dist);
    }
    comps.push({
      freqHz,
      amp: weight,
      phase: rand() * Math.PI * 2,
    });
  }
  return comps;
}

function envelopeSaragoni(t: number, tPeak: number, duration: number, power = 1.6, decay = 2.2): number {
  if (t <= 0 || t >= duration) return 0;
  const tau = t / tPeak;
  const raw = Math.pow(tau, power) * Math.exp(power * (1 - tau) * (decay / 2.2));
  // Smooth fade-out in final 2.5s
  const tailFade = t > duration - 2.5 ? Math.max(0, (duration - t) / 2.5) : 1;
  const headFade = t < 0.6 ? t / 0.6 : 1;
  return Math.min(1.15, raw) * tailFade * headFade;
}

function bedrockAcceleration(
  scenarioId: ScenarioId,
  t: number,
  comps: SpectralComponent[],
): number {
  if (scenarioId === 'resonance-sweep') {
    const dur = SCENARIOS['resonance-sweep'].durationS;
    if (t <= 0 || t >= dur) return 0;
    const f0 = 0.2;
    const f1 = 5.0;
    // Exponential chirp for crisp time resolution across 0.4–2.5 Hz modal band
    const k = Math.pow(f1 / f0, 1 / (dur - 2));
    const phase = (2 * Math.PI * f0 * (Math.pow(k, Math.min(t, dur - 2)) - 1)) / Math.log(k);
    const fadeIn = t < 1.0 ? t : 1.0;
    const fadeOut = t > dur - 1.5 ? Math.max(0, (dur - t) / 1.5) : 1.0;
    return 0.085 * G * fadeIn * fadeOut * Math.sin(phase);
  }

  let sum = 0;
  for (let i = 0; i < comps.length; i++) {
    const c = comps[i]!;
    sum += c.amp * Math.sin(2 * Math.PI * c.freqHz * t + c.phase);
  }
  const norm = comps.length > 0 ? sum / Math.sqrt(comps.length * 0.5) : 0;

  switch (scenarioId) {
    case 'mexico-1985': {
      // Dominant dispersive basin surface wave train centered at ~0.72 Hz
      const env = envelopeSaragoni(t, 6.2, 34, 0.75, 1.15);
      const harmonicTrain =
        0.72 * Math.sin(2 * Math.PI * 0.72 * t + 0.3) +
        0.38 * Math.sin(2 * Math.PI * 0.65 * t + 1.4) +
        0.26 * Math.sin(2 * Math.PI * 0.80 * t + 2.1);
      return env * (0.0135 * G * harmonicTrain + 0.008 * G * norm);
    }
    case 'kobe-1995': {
      // Forward-directivity pulse around t=4.2s + intense crustal motion
      const env = envelopeSaragoni(t, 5.2, 22, 1.8, 3.1);
      const pulseDt = t - 4.4;
      const pulse =
        0.32 * G * Math.exp(-0.5 * (pulseDt / 0.85) ** 2) * Math.sin(2 * Math.PI * 1.15 * pulseDt);
      return pulse + env * 0.16 * G * norm;
    }
    case 'el-centro-1940': {
      const env = envelopeSaragoni(t, 6.5, 30, 1.4, 2.3);
      return env * 0.095 * G * norm;
    }
    case 'tohoku-2011': {
      // Two megathrust rupture wave packets (~0.45g urban strong motion)
      const env1 = envelopeSaragoni(t, 9.0, 24, 1.5, 2.1);
      const env2 = t > 14 ? envelopeSaragoni(t - 14, 10.5, 30, 1.6, 2.2) : 0;
      const combinedEnv = Math.min(1.2, env1 * 0.85 + env2 * 1.05);
      return combinedEnv * 0.062 * G * norm;
    }
    case 'manual':
      return 0;
  }
}

export class GroundMotionEngine {
  private scenarioId: ScenarioId;
  private soilClass: SoilClass;
  private intensity: number;
  private dt = DT_PHYSICS;

  private accTable = new Float64Array(0);
  private velTable = new Float64Array(0);
  private dispTable = new Float64Array(0);
  private durationS = 34;
  private peakGroundAccelMps2 = 0;

  // Live Manual Shake Pad actuator state (critically damped hydraulic follower)
  private manualTargetDispM = 0;
  private manualDispM = 0;
  private manualVelMps = 0;
  private manualAccelMps2 = 0;

  constructor(scenarioId: ScenarioId, soilClass: SoilClass, intensity = 1.0) {
    this.scenarioId = scenarioId;
    this.soilClass = soilClass;
    this.intensity = intensity;
    this.rebuildTable();
  }

  public configure(scenarioId: ScenarioId, soilClass: SoilClass, intensity: number): void {
    const changed =
      this.scenarioId !== scenarioId ||
      this.soilClass !== soilClass ||
      Math.abs(this.intensity - intensity) > 1e-6;
    this.scenarioId = scenarioId;
    this.soilClass = soilClass;
    this.intensity = intensity;
    if (changed) {
      this.rebuildTable();
    }
  }

  public setManualTarget(normalizedX: number): void {
    // Clamp to ±0.42 m shake table throw
    const clamped = Math.max(-1, Math.min(1, normalizedX));
    this.manualTargetDispM = clamped * 0.42 * this.intensity;
  }

  public resetManual(): void {
    this.manualTargetDispM = 0;
    this.manualDispM = 0;
    this.manualVelMps = 0;
    this.manualAccelMps2 = 0;
  }

  /**
   * Advances manual shake pad hydraulic actuator one physics step dt.
   */
  public stepManual(dt: number = DT_PHYSICS): GroundMotionSample {
    const omegaAct = 2 * Math.PI * 3.8; // 3.8 Hz hydraulic actuator bandwidth
    const zetaAct = 0.72;
    const accel =
      omegaAct * omegaAct * (this.manualTargetDispM - this.manualDispM) -
      2 * zetaAct * omegaAct * this.manualVelMps;

    this.manualVelMps += accel * dt;
    this.manualDispM += this.manualVelMps * dt;
    this.manualAccelMps2 = Math.max(-1.6 * G, Math.min(1.6 * G, accel));

    return {
      timeS: 0,
      accelMps2: this.manualAccelMps2,
      velMps: this.manualVelMps,
      dispM: this.manualDispM,
    };
  }

  public getScenarioId(): ScenarioId {
    return this.scenarioId;
  }

  public getDurationS(): number {
    return this.durationS;
  }

  public getPeakGroundAccelG(): number {
    return this.peakGroundAccelMps2 / G;
  }

  public getAccelerationAt(timeS: number): number {
    if (this.scenarioId === 'manual') {
      return this.manualAccelMps2;
    }
    if (timeS <= 0 || timeS >= this.durationS || this.accTable.length === 0) {
      return 0;
    }
    const idxFloat = timeS / this.dt;
    const i0 = Math.floor(idxFloat);
    const i1 = Math.min(this.accTable.length - 1, i0 + 1);
    const frac = idxFloat - i0;
    return this.accTable[i0]! * (1 - frac) + this.accTable[i1]! * frac;
  }

  public getSampleAt(timeS: number): GroundMotionSample {
    if (this.scenarioId === 'manual') {
      return {
        timeS,
        accelMps2: this.manualAccelMps2,
        velMps: this.manualVelMps,
        dispM: this.manualDispM,
      };
    }
    if (timeS <= 0 || timeS >= this.durationS || this.accTable.length === 0) {
      return { timeS, accelMps2: 0, velMps: 0, dispM: 0 };
    }
    const idxFloat = timeS / this.dt;
    const i0 = Math.floor(idxFloat);
    const i1 = Math.min(this.accTable.length - 1, i0 + 1);
    const frac = idxFloat - i0;
    return {
      timeS,
      accelMps2: this.accTable[i0]! * (1 - frac) + this.accTable[i1]! * frac,
      velMps: this.velTable[i0]! * (1 - frac) + this.velTable[i1]! * frac,
      dispM: this.dispTable[i0]! * (1 - frac) + this.dispTable[i1]! * frac,
    };
  }

  private rebuildTable(): void {
    const spec = SCENARIOS[this.scenarioId];
    if (this.scenarioId === 'manual') {
      this.durationS = spec.durationS;
      this.accTable = new Float64Array(0);
      this.velTable = new Float64Array(0);
      this.dispTable = new Float64Array(0);
      this.peakGroundAccelMps2 = 0;
      return;
    }

    this.durationS = spec.durationS;
    const totalSteps = Math.ceil(this.durationS / this.dt) + 1;
    this.accTable = new Float64Array(totalSteps);
    this.velTable = new Float64Array(totalSteps);
    this.dispTable = new Float64Array(totalSteps);

    const soil = SOIL_CLASSES[this.soilClass];
    const wg = 2 * Math.PI * soil.freqHz;
    const zg = soil.damping;

    // Clough-Penzien 2nd-stage washout filter (eliminates unphysical DC displacement drift)
    const wp = 2 * Math.PI * 0.14;
    const zp = 0.707;

    let comps: SpectralComponent[] = [];
    if (this.scenarioId === 'mexico-1985') {
      comps = buildComponents(19850919, 32, 0.45, 2.1, 0.72, 0.22);
    } else if (this.scenarioId === 'kobe-1995') {
      comps = buildComponents(19950117, 42, 0.55, 4.5, 1.45, 0.85);
    } else if (this.scenarioId === 'el-centro-1940') {
      comps = buildComponents(19400518, 48, 0.5, 4.8, 1.9, 1.1);
    } else if (this.scenarioId === 'tohoku-2011') {
      comps = buildComponents(20110311, 52, 0.35, 3.8, 1.15, 0.9);
    }

    // Soil state (Kanai-Tajimi) and washout displacement state (Clough-Penzien)
    let xg = 0;
    let vg = 0;
    let y = 0;
    let vy = 0;

    const isSweep = this.scenarioId === 'resonance-sweep';
    // Sweep preserves flat broadband energy while mildly reflecting soil amplification
    const soilAmp = isSweep ? 0.85 + 0.15 * soil.amplification : soil.amplification;
    const scale = this.intensity * soilAmp;

    let peakAcc = 0;
    const h = this.dt;

    const evalStep = (
      t: number,
      xgS: number,
      vgS: number,
      yS: number,
      vyS: number,
    ): [number, number, number, number, number] => {
      const ab = bedrockAcceleration(this.scenarioId, t, comps) * scale;
      let aKt: number;
      let kXg = 0;
      let kVg = 0;

      if (isSweep) {
        // Keep chirp amplitude controlled across 0.2-5 Hz so all modes appear clearly
        aKt = ab;
      } else {
        kXg = vgS;
        kVg = -ab - 2 * zg * wg * vgS - wg * wg * xgS;
        aKt = -(2 * zg * wg * vgS + wg * wg * xgS);
      }

      const kY = vyS;
      const kVy = aKt - 2 * zp * wp * vyS - wp * wp * yS;
      return [kXg, kVg, kY, kVy, kVy];
    };

    for (let i = 0; i < totalSteps; i++) {
      const t = i * h;
      const [, , , , ayNow] = evalStep(t, xg, vg, y, vy);
      this.dispTable[i] = y;
      this.velTable[i] = vy;
      this.accTable[i] = ayNow;
      const absA = Math.abs(ayNow);
      if (absA > peakAcc) peakAcc = absA;

      if (i < totalSteps - 1) {
        const [k1x, k1vx, k1y, k1vy] = evalStep(t, xg, vg, y, vy);
        const [k2x, k2vx, k2y, k2vy] = evalStep(
          t + 0.5 * h,
          xg + 0.5 * h * k1x,
          vg + 0.5 * h * k1vx,
          y + 0.5 * h * k1y,
          vy + 0.5 * h * k1vy,
        );
        const [k3x, k3vx, k3y, k3vy] = evalStep(
          t + 0.5 * h,
          xg + 0.5 * h * k2x,
          vg + 0.5 * h * k2vx,
          y + 0.5 * h * k2y,
          vy + 0.5 * h * k2vy,
        );
        const [k4x, k4vx, k4y, k4vy] = evalStep(
          t + h,
          xg + h * k3x,
          vg + h * k3vx,
          y + h * k3y,
          vy + h * k3vy,
        );

        xg += (h / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
        vg += (h / 6) * (k1vx + 2 * k2vx + 2 * k3vx + k4vx);
        y += (h / 6) * (k1y + 2 * k2y + 2 * k3y + k4y);
        vy += (h / 6) * (k1vy + 2 * k2vy + 2 * k3vy + k4vy);
      }
    }

    this.peakGroundAccelMps2 = peakAcc;
  }
}
