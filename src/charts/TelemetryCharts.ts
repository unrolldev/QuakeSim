import { computeAmplitudeSpectrum } from '../physics/fft';
import { ASCE_LIMITS } from '../physics/materials';
import { TelemetryPoint, TowerState } from '../physics/types';

function prepareCanvas(canvas: HTMLCanvasElement): {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
} | null {
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(120, Math.floor(rect.width));
  const h = Math.max(90, Math.floor(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.floor(w * dpr);
  const targetH = Math.floor(h * dpr);

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

function drawGridFrame(
  ctx: CanvasRenderingContext2D,
  padL: number,
  padT: number,
  plotW: number,
  plotH: number,
  rows = 4,
  cols = 5,
): void {
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
  ctx.lineWidth = 1;
  for (let r = 0; r <= rows; r++) {
    const y = padT + (r / rows) * plotH;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
  }
  for (let c = 0; c <= cols; c++) {
    const x = padL + (c / cols) * plotW;
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();
  }
}

/**
 * 1. Ground vs. Roof Acceleration Time-History (Baseline vs. Retrofitted)
 */
export function renderTimeHistoryChart(
  canvas: HTMLCanvasElement,
  history: readonly TelemetryPoint[],
  splitMode: boolean,
): void {
  const prep = prepareCanvas(canvas);
  if (!prep) return;
  const { ctx, w, h } = prep;

  const padL = 38;
  const padR = 10;
  const padT = 22;
  const padB = 20;
  const plotW = Math.max(40, w - padL - padR);
  const plotH = Math.max(30, h - padT - padB);

  drawGridFrame(ctx, padL, padT, plotW, plotH, 4, 4);

  // Header & Legend
  ctx.font = '600 10px "IBM Plex Sans", sans-serif';
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText('ROOF ACCEL (g)', padL, 13);

  ctx.font = '500 9px "JetBrains Mono", monospace';
  let legendX = w - padR;
  const drawLegend = (label: string, color: string) => {
    const tw = ctx.measureText(label).width;
    legendX -= tw;
    ctx.fillStyle = color;
    ctx.fillText(label, legendX, 13);
    legendX -= 12;
  };
  drawLegend('B:RETRO', '#38bdf8');
  if (splitMode) drawLegend('A:BASE', '#fb7185');
  drawLegend('GND', '#8b9bb0');

  // Show most recent 18 seconds
  const windowS = 18;
  const latestT = history.length > 0 ? history[history.length - 1]!.t : 0;
  const minT = Math.max(0, latestT - windowS);
  const maxT = Math.max(windowS, latestT);

  let maxAbsG = 0.25;
  let startIdx = 0;
  for (let i = 0; i < history.length; i++) {
    const pt = history[i]!;
    if (pt.t < minT) {
      startIdx = i;
      continue;
    }
    maxAbsG = Math.max(
      maxAbsG,
      Math.abs(pt.groundAccelG),
      splitMode ? Math.abs(pt.towerARoofAccelG) : 0,
      Math.abs(pt.towerBRoofAccelG),
    );
  }
  maxAbsG = Math.ceil(maxAbsG * 5) / 5; // Clean 0.2g ticks

  const midY = padT + plotH * 0.5;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.beginPath();
  ctx.moveTo(padL, midY);
  ctx.lineTo(padL + plotW, midY);
  ctx.stroke();

  // Y-axis ticks
  ctx.fillStyle = '#64748b';
  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`+${maxAbsG.toFixed(1)}`, padL - 4, padT + 7);
  ctx.fillText('0.0', padL - 4, midY + 3);
  ctx.fillText(`-${maxAbsG.toFixed(1)}`, padL - 4, padT + plotH);

  // X-axis ticks
  ctx.textAlign = 'center';
  ctx.fillText(`${minT.toFixed(0)}s`, padL, h - 5);
  ctx.fillText(`${((minT + maxT) * 0.5).toFixed(0)}s`, padL + plotW * 0.5, h - 5);
  ctx.fillText(`${maxT.toFixed(0)}s`, padL + plotW, h - 5);
  ctx.textAlign = 'left';

  if (history.length < 2) return;

  const mapX = (t: number) => padL + ((t - minT) / Math.max(0.1, maxT - minT)) * plotW;
  const mapY = (g: number) => midY - (g / maxAbsG) * (plotH * 0.46);

  // Ground acceleration (subtle dashed)
  ctx.save();
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  for (let i = startIdx; i < history.length; i++) {
    const pt = history[i]!;
    const x = mapX(pt.t);
    const y = mapY(pt.groundAccelG);
    if (i === startIdx) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();

  // Tower A Baseline
  if (splitMode) {
    ctx.strokeStyle = '#f43f5e';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = startIdx; i < history.length; i++) {
      const pt = history[i]!;
      const x = mapX(pt.t);
      const y = mapY(pt.towerARoofAccelG);
      if (i === startIdx) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Tower B Retrofitted
  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  for (let i = startIdx; i < history.length; i++) {
    const pt = history[i]!;
    const x = mapX(pt.t);
    const y = mapY(pt.towerBRoofAccelG);
    if (i === startIdx) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

/**
 * 2. Live FFT Resonance Spectrum with modal frequency markers f1, f2, f3
 */
export function renderFftSpectrumChart(
  canvas: HTMLCanvasElement,
  groundSig: ArrayLike<number>,
  roofASig: ArrayLike<number>,
  roofBSig: ArrayLike<number>,
  sampleRateHz: number,
  modalFreqsHz: readonly number[],
  splitMode: boolean,
): void {
  const prep = prepareCanvas(canvas);
  if (!prep) return;
  const { ctx, w, h } = prep;

  const padL = 32;
  const padR = 10;
  const padT = 22;
  const padB = 20;
  const plotW = Math.max(40, w - padL - padR);
  const plotH = Math.max(30, h - padT - padB);
  const maxFreqHz = 5.0;

  drawGridFrame(ctx, padL, padT, plotW, plotH, 4, 5);

  ctx.font = '600 10px "IBM Plex Sans", sans-serif';
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText('FFT RESONANCE (Hz)', padL, 13);

  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillStyle = '#f59e0b';
  ctx.fillText('GND', w - padR - (splitMode ? 96 : 48), 13);
  if (splitMode) {
    ctx.fillStyle = '#fb7185';
    ctx.fillText('A', w - padR - 58, 13);
  }
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('B:TMD', w - padR, 13);
  ctx.textAlign = 'left';

  // X-axis frequency labels
  ctx.fillStyle = '#64748b';
  ctx.textAlign = 'center';
  for (let f = 0; f <= 5; f++) {
    const x = padL + (f / maxFreqHz) * plotW;
    ctx.fillText(`${f}`, x, h - 5);
  }
  ctx.textAlign = 'left';

  // Vertical dashed modal markers f1, f2, f3
  ctx.save();
  ctx.setLineDash([4, 3]);
  const modeColors = ['#38bdf8', '#818cf8', '#a78bfa'];
  for (let m = 0; m < Math.min(3, modalFreqsHz.length); m++) {
    const fm = modalFreqsHz[m]!;
    if (fm <= 0 || fm > maxFreqHz) continue;
    const x = padL + (fm / maxFreqHz) * plotW;
    ctx.strokeStyle = modeColors[m]!;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();

    ctx.fillStyle = modeColors[m]!;
    ctx.font = '600 9px "JetBrains Mono", monospace';
    ctx.fillText(`f${m + 1}`, Math.min(padL + plotW - 14, x + 2), padT + 10 + m * 10);
  }
  ctx.restore();

  if (groundSig.length < 16) return;

  const specG = computeAmplitudeSpectrum(groundSig, sampleRateHz, 1024, maxFreqHz);
  const specA = splitMode
    ? computeAmplitudeSpectrum(roofASig, sampleRateHz, 1024, maxFreqHz)
    : null;
  const specB = computeAmplitudeSpectrum(roofBSig, sampleRateHz, 1024, maxFreqHz);

  const maxMag = Math.max(
    0.04,
    specG.peakMagnitude * 1.4,
    specA ? specA.peakMagnitude : 0,
    specB.peakMagnitude,
  );

  const drawCurve = (
    freqs: Float64Array,
    mags: Float64Array,
    stroke: string,
    fill?: string,
    lineWidth = 1.4,
  ) => {
    if (freqs.length < 2) return;
    ctx.beginPath();
    for (let i = 0; i < freqs.length; i++) {
      const x = padL + (freqs[i]! / maxFreqHz) * plotW;
      const y = padT + plotH - Math.min(1, mags[i]! / maxMag) * plotH * 0.94;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    if (fill) {
      ctx.save();
      ctx.lineTo(padL + plotW, padT + plotH);
      ctx.lineTo(padL, padT + plotH);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      for (let i = 0; i < freqs.length; i++) {
        const x = padL + (freqs[i]! / maxFreqHz) * plotW;
        const y = padT + plotH - Math.min(1, mags[i]! / maxMag) * plotH * 0.94;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    }
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  };

  drawCurve(specG.frequenciesHz, specG.magnitudes, 'rgba(245, 158, 11, 0.85)', 'rgba(245, 158, 11, 0.14)', 1.2);
  if (specA) {
    drawCurve(specA.frequenciesHz, specA.magnitudes, '#f43f5e', undefined, 1.5);
  }
  drawCurve(specB.frequenciesHz, specB.magnitudes, '#22d3ee', undefined, 1.6);
}

/**
 * 3. Inter-Story Drift Profile Bar Chart with ASCE 7-22 Limit Lines (0.7% IO, 1.5% LS, 2.5% CP)
 */
export function renderDriftProfileChart(
  canvas: HTMLCanvasElement,
  stateA: TowerState,
  stateB: TowerState,
  stories: number,
  splitMode: boolean,
): void {
  const prep = prepareCanvas(canvas);
  if (!prep) return;
  const { ctx, w, h } = prep;

  const padL = 28;
  const padR = 12;
  const padT = 22;
  const padB = 20;
  const plotW = Math.max(40, w - padL - padR);
  const plotH = Math.max(30, h - padT - padB);

  // Dynamic X-scale starting at 3.0% so all 3 ASCE lines are always visible
  let peakPct = 2.8;
  for (let i = 0; i < stories; i++) {
    if (splitMode) peakPct = Math.max(peakPct, (stateA.peakStoryDriftRatio[i] ?? 0) * 100);
    peakPct = Math.max(peakPct, (stateB.peakStoryDriftRatio[i] ?? 0) * 100);
  }
  const maxPct = Math.min(8.0, Math.max(3.0, Math.ceil(peakPct * 2) / 2));

  drawGridFrame(ctx, padL, padT, plotW, plotH, Math.min(6, stories), 4);

  ctx.font = '600 10px "IBM Plex Sans", sans-serif';
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText('STORY DRIFT (%)', padL, 13);

  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  if (splitMode) {
    ctx.fillStyle = '#fb7185';
    ctx.fillText('■ A', w - padR - 32, 13);
  }
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('■ B', w - padR, 13);
  ctx.textAlign = 'left';

  // ASCE 7-22 Vertical Limit Thresholds
  const asceLines = [
    { pct: ASCE_LIMITS.IO * 100, label: 'IO', color: '#10b981' },
    { pct: ASCE_LIMITS.LS * 100, label: 'LS', color: '#f59e0b' },
    { pct: ASCE_LIMITS.CP * 100, label: 'CP', color: '#ef4444' },
  ];

  ctx.save();
  ctx.setLineDash([3, 3]);
  for (const line of asceLines) {
    const x = padL + (line.pct / maxPct) * plotW;
    if (x > padL + plotW) continue;
    ctx.strokeStyle = line.color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();

    ctx.fillStyle = line.color;
    ctx.font = '600 8px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${line.label}`, x, h - 5);
  }
  ctx.restore();
  ctx.textAlign = 'left';

  const rowH = plotH / Math.max(1, stories);
  for (let i = 0; i < stories; i++) {
    // Story 1 at bottom, Story N at top
    const rowY = padT + (stories - 1 - i) * rowH;
    const barGap = Math.max(1.5, rowH * 0.14);
    const barH = splitMode ? Math.max(2, (rowH - barGap * 3) * 0.5) : Math.max(3, rowH - barGap * 2);

    ctx.fillStyle = '#64748b';
    ctx.font = '500 8px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`F${i + 1}`, padL - 4, rowY + rowH * 0.65);

    if (splitMode) {
      const peakA = Math.min(maxPct, (stateA.peakStoryDriftRatio[i] ?? 0) * 100);
      const instA = Math.min(maxPct, (stateA.storyDriftRatio[i] ?? 0) * 100);
      const wPeakA = (peakA / maxPct) * plotW;
      const wInstA = (instA / maxPct) * plotW;
      ctx.fillStyle = 'rgba(244, 63, 94, 0.32)';
      ctx.fillRect(padL, rowY + barGap, wPeakA, barH);
      ctx.fillStyle = '#f43f5e';
      ctx.fillRect(padL, rowY + barGap, wInstA, barH);
    }

    const peakB = Math.min(maxPct, (stateB.peakStoryDriftRatio[i] ?? 0) * 100);
    const instB = Math.min(maxPct, (stateB.storyDriftRatio[i] ?? 0) * 100);
    const wPeakB = (peakB / maxPct) * plotW;
    const wInstB = (instB / maxPct) * plotW;
    const bY = splitMode ? rowY + barGap * 2 + barH : rowY + barGap;
    ctx.fillStyle = 'rgba(34, 211, 238, 0.28)';
    ctx.fillRect(padL, bY, wPeakB, barH);
    ctx.fillStyle = '#22d3ee';
    ctx.fillRect(padL, bY, wInstB, barH);
  }
  ctx.textAlign = 'left';
}

/**
 * 4. Force-Displacement Hysteresis Loop (Base Shear MN vs Story-1 Drift cm)
 */
export function renderHysteresisChart(
  canvas: HTMLCanvasElement,
  history: readonly TelemetryPoint[],
  splitMode: boolean,
): void {
  const prep = prepareCanvas(canvas);
  if (!prep) return;
  const { ctx, w, h } = prep;

  const padL = 36;
  const padR = 10;
  const padT = 22;
  const padB = 20;
  const plotW = Math.max(40, w - padL - padR);
  const plotH = Math.max(30, h - padT - padB);

  drawGridFrame(ctx, padL, padT, plotW, plotH, 4, 4);

  const cx = padL + plotW * 0.5;
  const cy = padT + plotH * 0.5;

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.beginPath();
  ctx.moveTo(padL, cy);
  ctx.lineTo(padL + plotW, cy);
  ctx.moveTo(cx, padT);
  ctx.lineTo(cx, padT + plotH);
  ctx.stroke();

  ctx.font = '600 10px "IBM Plex Sans", sans-serif';
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText('HYSTERESIS (MN vs cm)', padL, 13);

  // Recent 400 samples (~8 seconds) so loops stay clean and legible
  const count = Math.min(history.length, 400);
  const start = history.length - count;

  let maxDriftCm = 3.5;
  let maxShearMN = 2.5;
  for (let i = start; i < history.length; i++) {
    const pt = history[i]!;
    if (splitMode) {
      maxDriftCm = Math.max(maxDriftCm, Math.abs(pt.towerADrift1Cm));
      maxShearMN = Math.max(maxShearMN, Math.abs(pt.towerABaseShearMN));
    }
    maxDriftCm = Math.max(maxDriftCm, Math.abs(pt.towerBDrift1Cm));
    maxShearMN = Math.max(maxShearMN, Math.abs(pt.towerBBaseShearMN));
  }
  maxDriftCm = Math.ceil(maxDriftCm);
  maxShearMN = Math.ceil(maxShearMN * 2) / 2;

  ctx.fillStyle = '#64748b';
  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`${maxShearMN.toFixed(1)}`, padL - 4, padT + 7);
  ctx.fillText(`-${maxShearMN.toFixed(1)}`, padL - 4, padT + plotH);
  ctx.textAlign = 'center';
  ctx.fillText(`-${maxDriftCm.toFixed(0)}cm`, padL + 12, h - 5);
  ctx.fillText(`+${maxDriftCm.toFixed(0)}cm`, padL + plotW - 12, h - 5);
  ctx.textAlign = 'left';

  if (count < 2) return;

  const mapX = (cm: number) => cx + (cm / maxDriftCm) * (plotW * 0.46);
  const mapY = (mn: number) => cy - (mn / maxShearMN) * (plotH * 0.46);

  if (splitMode) {
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.85)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    for (let i = start; i < history.length; i++) {
      const pt = history[i]!;
      const x = mapX(pt.towerADrift1Cm);
      const y = mapY(pt.towerABaseShearMN);
      if (i === start) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = start; i < history.length; i++) {
    const pt = history[i]!;
    const x = mapX(pt.towerBDrift1Cm);
    const y = mapY(pt.towerBBaseShearMN);
    if (i === start) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Live current state markers
  const last = history[history.length - 1]!;
  if (splitMode) {
    ctx.fillStyle = '#f43f5e';
    ctx.beginPath();
    ctx.arc(mapX(last.towerADrift1Cm), mapY(last.towerABaseShearMN), 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#22d3ee';
  ctx.beginPath();
  ctx.arc(mapX(last.towerBDrift1Cm), mapY(last.towerBBaseShearMN), 3, 0, Math.PI * 2);
  ctx.fill();
}
