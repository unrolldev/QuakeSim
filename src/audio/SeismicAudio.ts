/**
 * Optional procedural Web Audio seismic soundscape (cleanly muted by default).
 * Synthesizes filtered sub-bass ground rumble scaled to instantaneous PGA
 * and subtle metallic structural tension pings when frames yield.
 */
export class SeismicAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private rumbleGain: GainNode | null = null;
  private rumbleFilter: BiquadFilterNode | null = null;
  private enabled = false;
  private lastCreakMs = 0;

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(next: boolean): void {
    this.enabled = next;
    if (next) {
      this.ensureInitialized();
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(0.35, this.ctx.currentTime, 0.08);
      }
    } else if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(0.0, this.ctx.currentTime, 0.08);
    }
  }

  private ensureInitialized(): void {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0;
    this.masterGain.connect(this.ctx.destination);

    // 2-second looping brown-noise rumble buffer
    const sampleRate = this.ctx.sampleRate;
    const length = sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.025 * white) / 1.025;
      data[i] = lastOut * 3.5;
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    this.rumbleFilter = this.ctx.createBiquadFilter();
    this.rumbleFilter.type = 'lowpass';
    this.rumbleFilter.frequency.value = 75;
    this.rumbleFilter.Q.value = 1.4;

    this.rumbleGain = this.ctx.createGain();
    this.rumbleGain.gain.value = 0;

    noise.connect(this.rumbleFilter);
    this.rumbleFilter.connect(this.rumbleGain);
    this.rumbleGain.connect(this.masterGain);
    noise.start();
  }

  public update(groundAccelG: number, maxDriftRatio: number, isPlaying: boolean): void {
    if (!this.enabled || !this.ctx || !this.rumbleGain || !this.rumbleFilter) return;

    const targetGain = isPlaying ? Math.min(0.65, Math.abs(groundAccelG) * 1.45) : 0;
    this.rumbleGain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.06);
    this.rumbleFilter.frequency.setTargetAtTime(
      55 + Math.min(110, Math.abs(groundAccelG) * 160),
      this.ctx.currentTime,
      0.08,
    );

    // Subtle metallic steel strain ping when crossing Life Safety / Collapse drift
    const now = performance.now();
    if (isPlaying && maxDriftRatio > 0.015 && now - this.lastCreakMs > 950) {
      this.lastCreakMs = now;
      this.triggerMetallicCreak(Math.min(1, maxDriftRatio / 0.03));
    }
  }

  private triggerMetallicCreak(severity: number): void {
    if (!this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const baseFreq = 160 + Math.random() * 140;
    osc.frequency.setValueAtTime(baseFreq, t);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.72, t + 0.28);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.06 * severity, t + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0005, t + 0.32);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.35);
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
