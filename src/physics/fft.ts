export interface FftSpectrum {
  frequenciesHz: Float64Array;
  magnitudes: Float64Array;
  peakFreqHz: number;
  peakMagnitude: number;
}

/**
 * In-place iterative Cooley-Tukey Radix-2 Fast Fourier Transform.
 * `re` and `im` must have identical power-of-two length.
 */
export function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (n === 0 || (n & (n - 1)) !== 0) {
    throw new Error(`FFT length must be a non-zero power of two, got ${n}`);
  }
  if (im.length !== n) {
    throw new Error('Real and imaginary buffers must have identical length');
  }

  // Bit-reversal permutation
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while ((j & bit) !== 0) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i]!;
      const ti = im[i]!;
      re[i] = re[j]!;
      im[i] = im[j]!;
      re[j] = tr;
      im[j] = ti;
    }
  }

  // Butterfly passes
  for (let len = 2; len <= n; len <<= 1) {
    const halfLen = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wLenCos = Math.cos(angle);
    const wLenSin = Math.sin(angle);

    for (let i = 0; i < n; i += len) {
      let wCos = 1;
      let wSin = 0;
      for (let k = 0; k < halfLen; k++) {
        const evenIdx = i + k;
        const oddIdx = evenIdx + halfLen;

        const oddRe = re[oddIdx]!;
        const oddIm = im[oddIdx]!;
        const tRe = oddRe * wCos - oddIm * wSin;
        const tIm = oddRe * wSin + oddIm * wCos;

        re[oddIdx] = re[evenIdx]! - tRe;
        im[oddIdx] = im[evenIdx]! - tIm;
        re[evenIdx] = re[evenIdx]! + tRe;
        im[evenIdx] = im[evenIdx]! + tIm;

        const nextCos = wCos * wLenCos - wSin * wLenSin;
        wSin = wCos * wLenSin + wSin * wLenCos;
        wCos = nextCos;
      }
    }
  }
}

/**
 * Computes single-sided amplitude spectrum of a real time-series signal
 * using mean removal, Hann windowing, and zero-padding to `fftSize`.
 */
export function computeAmplitudeSpectrum(
  signal: ArrayLike<number>,
  sampleRateHz: number,
  fftSize = 1024,
  maxFreqHz = 6.0,
): FftSpectrum {
  const len = signal.length;
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);

  if (len === 0) {
    return {
      frequenciesHz: new Float64Array(0),
      magnitudes: new Float64Array(0),
      peakFreqHz: 0,
      peakMagnitude: 0,
    };
  }

  // Compute mean over active samples to strip DC bias
  let mean = 0;
  const activeCount = Math.min(len, fftSize);
  const startOffset = Math.max(0, len - activeCount);
  for (let i = 0; i < activeCount; i++) {
    mean += signal[startOffset + i]!;
  }
  mean /= activeCount;

  // Apply Hann window and coherent gain correction
  let windowSum = 0;
  const denom = Math.max(1, activeCount - 1);
  for (let i = 0; i < activeCount; i++) {
    const w = activeCount === 1 ? 1 : 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
    re[i] = (signal[startOffset + i]! - mean) * w;
    windowSum += w;
  }

  fftInPlace(re, im);

  const df = sampleRateHz / fftSize;
  const maxBin = Math.min(fftSize >> 1, Math.ceil(maxFreqHz / df));
  const outCount = Math.max(1, maxBin + 1);
  const frequenciesHz = new Float64Array(outCount);
  const magnitudes = new Float64Array(outCount);

  const normFactor = windowSum > 0 ? 2.0 / windowSum : 1.0;
  let peakFreqHz = 0;
  let peakMagnitude = 0;

  for (let k = 0; k < outCount; k++) {
    const freq = k * df;
    const mag = Math.hypot(re[k]!, im[k]!) * (k === 0 ? normFactor * 0.5 : normFactor);
    frequenciesHz[k] = freq;
    magnitudes[k] = mag;
    if (k > 0 && mag > peakMagnitude) {
      peakMagnitude = mag;
      peakFreqHz = freq;
    }
  }

  return {
    frequenciesHz,
    magnitudes,
    peakFreqHz,
    peakMagnitude,
  };
}
