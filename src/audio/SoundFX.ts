/**
 * Synthesized sci-fi mechanical foley cues via Web Audio API (zero external audio files).
 * Also exposes a MediaStreamAudioDestinationNode so the in-app Douyin recorder can mux audio cleanly.
 */
export class SoundFX {
  private ctx: AudioContext | null = null;
  private streamDest: MediaStreamAudioDestinationNode | null = null;
  public enabled = false;

  public toggle(): boolean {
    this.enabled = !this.enabled;
    if (this.enabled) {
      this.ensureCtx();
      this.playClick();
    }
    return this.enabled;
  }

  public setEnabled(on: boolean): void {
    this.enabled = on;
    if (on) this.ensureCtx();
  }

  public getAudioStream(): MediaStream | null {
    const ctx = this.ensureCtx(true);
    if (!ctx) return null;
    if (!this.streamDest) {
      this.streamDest = ctx.createMediaStreamDestination();
    }
    return this.streamDest.stream;
  }

  private ensureCtx(force = false): AudioContext | null {
    if (!this.enabled && !force) return null;
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private route(node: AudioNode): void {
    if (!this.ctx) return;
    node.connect(this.ctx.destination);
    if (this.streamDest) {
      node.connect(this.streamDest);
    }
  }

  public playAssemble(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.14);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.22);
    osc.connect(gain);
    this.route(gain);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  public playExplode(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(460, now);
    osc.frequency.exponentialRampToValueAtTime(135, now + 0.28);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.085, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.30);
    osc.connect(gain);
    this.route(gain);
    osc.start(now);
    osc.stop(now + 0.32);
  }

  public playSnapSwitch(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    [660, 990].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const t0 = now + idx * 0.055;
      osc.frequency.setValueAtTime(freq, t0);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.18, t0 + 0.12);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.075, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.20);
      osc.connect(gain);
      this.route(gain);
      osc.start(t0);
      osc.stop(t0 + 0.22);
    });
  }

  public playSlowExplain(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(290, now + 0.24);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.065, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.28);
    osc.connect(gain);
    this.route(gain);
    osc.start(now);
    osc.stop(now + 0.30);
  }

  public playClick(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(840, now);
    gain.gain.setValueAtTime(0.04, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain);
    this.route(gain);
    osc.start(now);
    osc.stop(now + 0.06);
  }
}
