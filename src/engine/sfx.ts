import { BgmMood, SfxCue, SfxKind } from './types';

interface BgmPresetConfig {
  stepMs: number;
  chords: number[][];
  arpPattern: number[];
  padWave: OscillatorType;
  pluckWave: OscillatorType;
  filterHz: number;
  bassOctaveShift: number;
  pulsePerc: 'none' | 'soft-kick' | 'hihat' | 'heartbeat';
}

const BGM_PRESETS: Record<Exclude<BgmMood, 'off'>, BgmPresetConfig> = {
  documentary: {
    stepMs: 720,
    // Dm9 -> Bbmaj7 -> Gm7 -> A7sus4
    chords: [
      [146.83, 220.0, 261.63, 329.63],
      [116.54, 174.61, 220.0, 293.66],
      [98.0, 146.83, 174.61, 233.08],
      [110.0, 164.81, 196.0, 293.66],
    ],
    arpPattern: [0, 2, 1, 3],
    padWave: 'triangle',
    pluckWave: 'sine',
    filterHz: 780,
    bassOctaveShift: 0.5,
    pulsePerc: 'soft-kick',
  },
  epic: {
    stepMs: 600,
    // Cm -> Ab -> Eb -> Gsus4
    chords: [
      [130.81, 196.0, 261.63, 311.13],
      [103.83, 155.56, 207.65, 261.63],
      [155.56, 233.08, 311.13, 392.0],
      [98.0, 146.83, 196.0, 261.63],
    ],
    arpPattern: [0, 1, 2, 3],
    padWave: 'sawtooth',
    pluckWave: 'triangle',
    filterHz: 620,
    bassOctaveShift: 0.5,
    pulsePerc: 'heartbeat',
  },
  science: {
    stepMs: 370,
    // C Lydian minimalist: Cmaj7#11 -> D/C -> Em7 -> Bm7
    chords: [
      [130.81, 196.0, 246.94, 369.99],
      [146.83, 220.0, 293.66, 369.99],
      [164.81, 246.94, 293.66, 392.0],
      [123.47, 185.0, 246.94, 293.66],
    ],
    arpPattern: [0, 2, 3, 1, 2, 0, 3, 2],
    padWave: 'sine',
    pluckWave: 'triangle',
    filterHz: 1180,
    bassOctaveShift: 0.5,
    pulsePerc: 'none',
  },
  emotional: {
    stepMs: 780,
    // Fmaj7 -> C/E -> Dm7 -> Bbmaj7
    chords: [
      [174.61, 220.0, 261.63, 329.63],
      [164.81, 196.0, 261.63, 329.63],
      [146.83, 220.0, 261.63, 349.23],
      [116.54, 174.61, 220.0, 293.66],
    ],
    arpPattern: [0, 1, 2, 3],
    padWave: 'sine',
    pluckWave: 'sine',
    filterHz: 860,
    bassOctaveShift: 0.5,
    pulsePerc: 'none',
  },
  upbeat: {
    stepMs: 340,
    // G -> D -> Em -> C modern creator groove
    chords: [
      [196.0, 246.94, 293.66, 392.0],
      [146.83, 220.0, 293.66, 369.99],
      [164.81, 246.94, 329.63, 392.0],
      [130.81, 196.0, 261.63, 329.63],
    ],
    arpPattern: [0, 2, 1, 3, 2, 1, 3, 2],
    padWave: 'triangle',
    pluckWave: 'triangle',
    filterHz: 1350,
    bassOctaveShift: 0.5,
    pulsePerc: 'hihat',
  },
};

/**
 * Procedural Web Audio SFX + Adaptive Musical BGM synthesizer ported from cinematic-skill/scripts/build_sfx.py.
 * Zero external audio samples needed: every sound and background score is synthesized in real time and
 * routed into masterGain so it automatically records cleanly into downloaded .webm videos.
 */
export class ProceduralSfxEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private recordDest: MediaStreamAudioDestinationNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private roomToneGain: GainNode | null = null;
  private roomToneSource: AudioBufferSourceNode | null = null;
  private activeVoiceSource: AudioBufferSourceNode | null = null;
  private voiceGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private bgmTimer: number | null = null;
  private bgmStep = 0;
  private activeBgmMood: BgmMood = 'off';
  private bgmBaseGain = 0.24;
  private isVoiceDucking = false;
  private muted = false;

  ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.88;
      this.masterGain.connect(this.ctx.destination);

      this.voiceGain = this.ctx.createGain();
      this.voiceGain.gain.value = 1.05;
      this.voiceGain.connect(this.masterGain);

      this.bgmGain = this.ctx.createGain();
      this.bgmGain.gain.value = this.bgmBaseGain;
      this.bgmGain.connect(this.masterGain);

      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 3.0);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  getRecordingStream(): MediaStream {
    const ctx = this.ensureContext();
    if (!this.recordDest && this.masterGain) {
      this.recordDest = ctx.createMediaStreamDestination();
      this.masterGain.connect(this.recordDest);
    }
    return this.recordDest!.stream;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.88, this.ctx.currentTime, 0.02);
    }
  }

  private setVoiceDucking(ducking: boolean) {
    this.isVoiceDucking = ducking;
    if (this.bgmGain && this.ctx) {
      const target = ducking ? this.bgmBaseGain * 0.42 : this.bgmBaseGain;
      this.bgmGain.gain.setTargetAtTime(target, this.ctx.currentTime, ducking ? 0.08 : 0.25);
    }
  }

  startBgm(mood: BgmMood = 'documentary') {
    if (mood === 'off' || this.muted) {
      this.stopBgm();
      return;
    }
    if (this.bgmTimer !== null && this.activeBgmMood === mood) {
      return;
    }
    this.stopBgm();
    this.ensureContext();
    this.activeBgmMood = mood;
    this.bgmStep = 0;

    const cfg = BGM_PRESETS[mood];
    const playStep = () => {
      if (!this.ctx || !this.bgmGain || this.muted || this.activeBgmMood === 'off') return;
      const now = this.ctx.currentTime;
      const stepsPerChord = cfg.arpPattern.length;
      const chordIdx = Math.floor(this.bgmStep / stepsPerChord) % cfg.chords.length;
      const chord = cfg.chords[chordIdx];
      const stepInChord = this.bgmStep % stepsPerChord;
      const stepSec = cfg.stepMs / 1000;

      // On downbeat of each bar, lay down a warm low-passed pad chord + deep bass anchor
      if (stepInChord === 0) {
        const chordDur = stepSec * stepsPerChord * 1.08;
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = cfg.filterHz;
        lp.connect(this.bgmGain);

        chord.slice(0, 3).forEach((freq, idx) => {
          const osc = this.ctx!.createOscillator();
          const g = this.ctx!.createGain();
          osc.type = cfg.padWave;
          osc.frequency.setValueAtTime(freq, now);
          osc.detune.value = idx === 1 ? 4 : idx === 2 ? -4 : 0;

          const peak = mood === 'epic' ? 0.14 : 0.12;
          g.gain.setValueAtTime(0.0008, now);
          g.gain.linearRampToValueAtTime(peak, now + Math.min(0.45, chordDur * 0.28));
          g.gain.exponentialRampToValueAtTime(0.001, now + chordDur);

          osc.connect(g);
          g.connect(lp);
          osc.start(now);
          osc.stop(now + chordDur + 0.05);
        });

        // Sub-bass root anchor
        const bassOsc = this.ctx.createOscillator();
        const bassG = this.ctx.createGain();
        bassOsc.type = 'sine';
        bassOsc.frequency.setValueAtTime(chord[0] * cfg.bassOctaveShift, now);
        bassG.gain.setValueAtTime(0.001, now);
        bassG.gain.linearRampToValueAtTime(mood === 'epic' ? 0.28 : 0.19, now + 0.18);
        bassG.gain.exponentialRampToValueAtTime(0.001, now + chordDur);
        bassOsc.connect(bassG);
        bassG.connect(this.bgmGain);
        bassOsc.start(now);
        bassOsc.stop(now + chordDur + 0.05);
      }

      // Melodic felt-piano / marimba / synth pluck note on every step
      const noteFreq = chord[cfg.arpPattern[stepInChord] % chord.length] * (mood === 'science' ? 2 : 1);
      const pluckOsc = this.ctx.createOscillator();
      const pluckFilter = this.ctx.createBiquadFilter();
      const pluckG = this.ctx.createGain();
      pluckOsc.type = cfg.pluckWave;
      pluckOsc.frequency.setValueAtTime(noteFreq, now);
      pluckFilter.type = 'lowpass';
      pluckFilter.frequency.setValueAtTime(cfg.filterHz * 2.1, now);
      pluckFilter.frequency.exponentialRampToValueAtTime(cfg.filterHz * 0.7, now + stepSec * 1.1);

      const pluckAmp = stepInChord === 0 ? 0.16 : 0.11;
      pluckG.gain.setValueAtTime(0.001, now);
      pluckG.gain.linearRampToValueAtTime(pluckAmp, now + 0.025);
      pluckG.gain.exponentialRampToValueAtTime(0.001, now + Math.max(0.28, stepSec * 1.45));

      pluckOsc.connect(pluckFilter);
      pluckFilter.connect(pluckG);
      pluckG.connect(this.bgmGain);
      pluckOsc.start(now);
      pluckOsc.stop(now + Math.max(0.32, stepSec * 1.55));

      // Subtle rhythmic pulse matched to the mood
      if (cfg.pulsePerc === 'soft-kick' && stepInChord % 2 === 0) {
        const kick = this.ctx.createOscillator();
        const kg = this.ctx.createGain();
        kick.type = 'sine';
        kick.frequency.setValueAtTime(88, now);
        kick.frequency.exponentialRampToValueAtTime(36, now + 0.14);
        kg.gain.setValueAtTime(0.16, now);
        kg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        kick.connect(kg);
        kg.connect(this.bgmGain);
        kick.start(now);
        kick.stop(now + 0.18);
      } else if (cfg.pulsePerc === 'heartbeat' && (stepInChord === 0 || stepInChord === 2)) {
        const thump = this.ctx.createOscillator();
        const tg = this.ctx.createGain();
        thump.type = 'sine';
        thump.frequency.setValueAtTime(74, now);
        thump.frequency.exponentialRampToValueAtTime(30, now + 0.22);
        tg.gain.setValueAtTime(stepInChord === 0 ? 0.25 : 0.16, now);
        tg.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        thump.connect(tg);
        tg.connect(this.bgmGain);
        thump.start(now);
        thump.stop(now + 0.26);
      } else if (cfg.pulsePerc === 'hihat' && this.noiseBuffer && stepInChord % 2 === 1) {
        const n = this.ctx.createBufferSource();
        n.buffer = this.noiseBuffer;
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 6500;
        const hg = this.ctx.createGain();
        hg.gain.setValueAtTime(0.045, now);
        hg.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
        n.connect(hp);
        hp.connect(hg);
        hg.connect(this.bgmGain);
        n.start(now);
        n.stop(now + 0.055);
      }

      this.bgmStep++;
    };

    playStep();
    this.bgmTimer = window.setInterval(playStep, cfg.stepMs);
  }

  stopBgm() {
    if (this.bgmTimer !== null) {
      window.clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
    this.activeBgmMood = 'off';
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  startRoomTone() {
    const ctx = this.ensureContext();
    if (this.roomToneSource || !this.noiseBuffer || !this.masterGain) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 140;
    filter.Q.value = 0.7;

    const gain = ctx.createGain();
    gain.gain.value = 0.018;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start();

    this.roomToneSource = src;
    this.roomToneGain = gain;
  }

  stopRoomTone() {
    if (this.roomToneSource) {
      try {
        this.roomToneSource.stop();
      } catch {
        // already stopped
      }
      this.roomToneSource.disconnect();
      this.roomToneSource = null;
    }
    if (this.roomToneGain) {
      this.roomToneGain.disconnect();
      this.roomToneGain = null;
    }
  }

  private voiceCache = new Map<string, AudioBuffer>();
  private voiceDecodeInFlight = new Map<string, Promise<AudioBuffer | null>>();
  private voicePlayToken = 0;

  async ensureContextRunning(): Promise<AudioContext> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Browser may require gesture
      }
    }
    return ctx;
  }

  stopVoice() {
    this.voicePlayToken++;
    if (this.activeVoiceSource) {
      try {
        this.activeVoiceSource.onended = null;
        this.activeVoiceSource.stop();
      } catch {
        // ignore
      }
      this.activeVoiceSource.disconnect();
      this.activeVoiceSource = null;
    }
    if (this.isVoiceDucking) {
      this.setVoiceDucking(false);
    }
  }

  async decodeVoiceDataUrl(dataUrl: string): Promise<AudioBuffer | null> {
    if (!dataUrl) return null;
    const cached = this.voiceCache.get(dataUrl);
    if (cached) return cached;

    const existing = this.voiceDecodeInFlight.get(dataUrl);
    if (existing) return existing;

    const promise = (async () => {
      try {
        const ctx = this.ensureContext();
        const res = await fetch(dataUrl);
        const arr = await res.arrayBuffer();
        // slice(0) guarantees an un-detached ArrayBuffer copy for decodeAudioData
        const audioBuf = await ctx.decodeAudioData(arr.slice(0));
        this.voiceCache.set(dataUrl, audioBuf);
        return audioBuf;
      } catch {
        return null;
      } finally {
        this.voiceDecodeInFlight.delete(dataUrl);
      }
    })();

    this.voiceDecodeInFlight.set(dataUrl, promise);
    return promise;
  }

  async preloadVoices(urls: Array<string | undefined>): Promise<void> {
    const unique = Array.from(new Set(urls.filter((u): u is string => Boolean(u))));
    if (unique.length === 0) return;
    await Promise.all(unique.map((u) => this.decodeVoiceDataUrl(u)));
  }

  async playVoiceDataUrl(dataUrl: string, offsetSec = 0) {
    if (this.muted || !dataUrl) return;
    const token = ++this.voicePlayToken;
    const ctx = await this.ensureContextRunning();
    if (token !== this.voicePlayToken || this.muted) return;

    // Stop any previous voice without incrementing token
    if (this.activeVoiceSource) {
      try {
        this.activeVoiceSource.onended = null;
        this.activeVoiceSource.stop();
      } catch {
        // ignore
      }
      this.activeVoiceSource.disconnect();
      this.activeVoiceSource = null;
    }

    const audioBuf = await this.decodeVoiceDataUrl(dataUrl);
    if (!audioBuf || token !== this.voicePlayToken || this.muted) return;

    const safeOffset = Math.max(0, offsetSec);
    if (safeOffset >= audioBuf.duration - 0.04) {
      // Already past the end of this beat's audio
      if (this.isVoiceDucking) this.setVoiceDucking(false);
      return;
    }

    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(this.voiceGain || this.masterGain!);
    this.setVoiceDucking(true);
    src.onended = () => {
      if (this.activeVoiceSource === src) {
        this.activeVoiceSource = null;
        this.setVoiceDucking(false);
      }
    };
    src.start(0, safeOffset);
    this.activeVoiceSource = src;
  }

  triggerCue(cue: SfxCue) {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!this.masterGain || !this.noiseBuffer) return;

    const now = ctx.currentTime;
    const gainScale = Math.min(1.2, Math.max(0.05, cue.gain || 0.5)) * 0.55;
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-0.8, Math.min(0.8, cue.pan || 0));
    panner.connect(this.masterGain);

    this.synth(ctx, panner, cue.kind, now, gainScale, cue.dur);
  }

  private synth(
    ctx: AudioContext,
    dest: AudioNode,
    kind: SfxKind,
    now: number,
    vol: number,
    dur?: number
  ) {
    const noise = () => {
      const s = ctx.createBufferSource();
      s.buffer = this.noiseBuffer!;
      return s;
    };

    switch (kind) {
      case 'pop': {
        // Tactile print / pin landing
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(190, now);
        osc.frequency.exponentialRampToValueAtTime(58, now + 0.085);
        g.gain.setValueAtTime(vol * 0.8, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
        osc.connect(g);
        g.connect(dest);
        osc.start(now);
        osc.stop(now + 0.12);

        const n = noise();
        const f = ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.value = 1600;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(vol * 0.35, now);
        ng.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
        n.connect(f);
        f.connect(ng);
        ng.connect(dest);
        n.start(now);
        n.stop(now + 0.05);
        break;
      }

      case 'stamp': {
        // Heavy wooden rubber stamp slam
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(140, now);
        osc.frequency.exponentialRampToValueAtTime(34, now + 0.18);
        g.gain.setValueAtTime(vol * 1.25, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        osc.connect(g);
        g.connect(dest);
        osc.start(now);
        osc.stop(now + 0.25);

        const n = noise();
        const f = ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.setValueAtTime(1200, now);
        f.frequency.exponentialRampToValueAtTime(280, now + 0.12);
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(vol * 0.9, now);
        ng.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        n.connect(f);
        f.connect(ng);
        ng.connect(dest);
        n.start(now);
        n.stop(now + 0.16);
        break;
      }

      case 'whoosh': {
        const d = dur || 0.55;
        const n = noise();
        const f = ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.Q.value = 1.4;
        f.frequency.setValueAtTime(240, now);
        f.frequency.exponentialRampToValueAtTime(1150, now + d * 0.45);
        f.frequency.exponentialRampToValueAtTime(220, now + d);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(vol * 0.55, now + d * 0.38);
        g.gain.exponentialRampToValueAtTime(0.001, now + d);
        n.connect(f);
        f.connect(g);
        g.connect(dest);
        n.start(now);
        n.stop(now + d + 0.02);
        break;
      }

      case 'slide': {
        const d = dur || 0.28;
        const n = noise();
        const f = ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.Q.value = 2.0;
        f.frequency.setValueAtTime(900, now);
        f.frequency.linearRampToValueAtTime(2200, now + d);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(vol * 0.36, now + 0.04);
        g.gain.exponentialRampToValueAtTime(0.001, now + d);
        n.connect(f);
        f.connect(g);
        g.connect(dest);
        n.start(now);
        n.stop(now + d + 0.02);
        break;
      }

      case 'marker':
      case 'pencil': {
        const d = dur || 0.42;
        const n = noise();
        const f = ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.Q.value = kind === 'marker' ? 2.5 : 4.2;
        f.frequency.setValueAtTime(kind === 'marker' ? 1400 : 2800, now);
        f.frequency.linearRampToValueAtTime(kind === 'marker' ? 1900 : 3400, now + d);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(vol * 0.32, now + 0.04);
        g.gain.linearRampToValueAtTime(vol * 0.25, now + d * 0.85);
        g.gain.exponentialRampToValueAtTime(0.001, now + d);
        n.connect(f);
        f.connect(g);
        g.connect(dest);
        n.start(now);
        n.stop(now + d + 0.02);
        break;
      }

      case 'impact':
      case 'boom': {
        const d = kind === 'boom' ? 1.15 : 0.45;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(kind === 'boom' ? 92 : 115, now);
        osc.frequency.exponentialRampToValueAtTime(kind === 'boom' ? 28 : 42, now + d);
        g.gain.setValueAtTime(vol * (kind === 'boom' ? 1.2 : 0.9), now);
        g.gain.exponentialRampToValueAtTime(0.001, now + d);
        osc.connect(g);
        g.connect(dest);
        osc.start(now);
        osc.stop(now + d + 0.03);
        break;
      }

      case 'ticks': {
        const d = dur || 0.7;
        const count = Math.max(4, Math.min(14, Math.floor(d * 14)));
        for (let i = 0; i < count; i++) {
          const t0 = now + (i / count) * d;
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(950 + i * 35, t0);
          g.gain.setValueAtTime(vol * 0.22, t0);
          g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.025);
          osc.connect(g);
          g.connect(dest);
          osc.start(t0);
          osc.stop(t0 + 0.03);
        }
        break;
      }

      case 'riser': {
        const d = dur || 1.1;
        const n = noise();
        const f = ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.Q.value = 3.0;
        f.frequency.setValueAtTime(180, now);
        f.frequency.exponentialRampToValueAtTime(2400, now + d);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.exponentialRampToValueAtTime(vol * 0.55, now + d * 0.96);
        g.gain.linearRampToValueAtTime(0.001, now + d);
        n.connect(f);
        f.connect(g);
        g.connect(dest);
        n.start(now);
        n.stop(now + d + 0.02);
        break;
      }

      default: {
        // click / tick / snip / clock / heartbeat
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = kind === 'heartbeat' ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(kind === 'heartbeat' ? 62 : 1200, now);
        osc.frequency.exponentialRampToValueAtTime(kind === 'heartbeat' ? 36 : 420, now + 0.06);
        g.gain.setValueAtTime(vol * 0.45, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
        osc.connect(g);
        g.connect(dest);
        osc.start(now);
        osc.stop(now + 0.09);
      }
    }
  }
}
