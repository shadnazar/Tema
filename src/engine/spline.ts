import { CameraKey, FocusKey, ScriptLine, ShakeEvent } from './types';

export function clamp(x: number, a = 0, b = 1): number {
  return x < a ? a : x > b ? b : x;
}

export function easeOutCubic(x: number): number {
  const c = clamp(x);
  return 1 - Math.pow(1 - c, 3);
}

export function easeInOut(x: number): number {
  const c = clamp(x);
  return c * c * (3 - 2 * c);
}

export function easeOutBack(x: number, s = 1.4): number {
  const c = clamp(x) - 1;
  return 1 + c * c * ((s + 1) * c + s);
}

export function ramp(t: number, t0: number, dur: number): number {
  return dur > 0 ? clamp((t - t0) / dur) : t >= t0 ? 1 : 0;
}

/**
 * Monotone cubic spline (Fritsch-Carlson) faithfully ported from cinematic-skill/scripts/engine.py.
 * Smooth, zero overshoot, and continues drifting naturally through keys on a monotone run.
 */
export class MonotoneSpline {
  private readonly ts: number[];
  private readonly vs: number[];
  private readonly ms: number[];

  constructor(keys: [number, number][]) {
    const clean = keys
      .filter(([t, v]) => Number.isFinite(t) && Number.isFinite(v))
      .sort((a, b) => a[0] - b[0]);

    // Collapse duplicate timestamps (keep latest value at identical t) so dt is strictly > 0
    const deduped: [number, number][] = [];
    for (const pair of clean) {
      if (deduped.length > 0 && Math.abs(pair[0] - deduped[deduped.length - 1][0]) < 1e-6) {
        deduped[deduped.length - 1] = pair;
      } else {
        deduped.push(pair);
      }
    }

    this.ts = deduped.map((k) => k[0]);
    this.vs = deduped.map((k) => k[1]);
    const n = deduped.length;
    if (n === 0) {
      this.ms = [];
      return;
    }
    if (n === 1) {
      this.ms = [0];
      return;
    }

    const d: number[] = [];
    for (let i = 0; i < n - 1; i++) {
      const dt = Math.max(1e-6, this.ts[i + 1] - this.ts[i]);
      d.push((this.vs[i + 1] - this.vs[i]) / dt);
    }

    const m = new Array<number>(n).fill(0);
    m[0] = d[0];
    m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) {
      m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
    }

    for (let i = 0; i < n - 1; i++) {
      if (d[i] === 0) {
        m[i] = 0;
        m[i + 1] = 0;
        continue;
      }
      const a = m[i] / d[i];
      const b = m[i + 1] / d[i];
      const s = a * a + b * b;
      if (s > 9) {
        const k = 3 / Math.sqrt(s);
        m[i] = k * a * d[i];
        m[i + 1] = k * b * d[i];
      }
    }
    this.ms = m.map((val) => (Number.isFinite(val) ? val : 0));
  }

  at(t: number): number {
    const n = this.ts.length;
    if (n === 0) return 0;
    if (!Number.isFinite(t)) return this.vs[0];
    if (n === 1 || t <= this.ts[0]) return this.vs[0];
    if (t >= this.ts[n - 1]) return this.vs[n - 1];

    let lo = 0;
    let hi = n - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (this.ts[mid] <= t) lo = mid;
      else hi = mid;
    }

    const h = Math.max(1e-6, this.ts[lo + 1] - this.ts[lo]);
    const u = clamp((t - this.ts[lo]) / h, 0, 1);
    const u2 = u * u;
    const u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1;
    const h10 = u3 - 2 * u2 + u;
    const h01 = -2 * u3 + 3 * u2;
    const h11 = u3 - u2;
    const result =
      h00 * this.vs[lo] +
      h10 * h * this.ms[lo] +
      h01 * this.vs[lo + 1] +
      h11 * h * this.ms[lo + 1];
    return Number.isFinite(result) ? result : this.vs[lo];
  }
}

export interface EvaluatedCamera {
  x: number;
  y: number;
  zoom: number;
  rot: number;
  speed: number;
}

export class CameraTrack {
  private readonly sx: MonotoneSpline;
  private readonly sy: MonotoneSpline;
  private readonly sz: MonotoneSpline;
  private readonly sr: MonotoneSpline;

  constructor(keys: CameraKey[]) {
    const safeKeys =
      keys.length > 0 ? keys : [{ t: 0, x: 0, y: 0, zoom: 1, rot: 0 }];
    this.sx = new MonotoneSpline(safeKeys.map((k) => [k.t, k.x]));
    this.sy = new MonotoneSpline(safeKeys.map((k) => [k.t, k.y]));
    this.sz = new MonotoneSpline(safeKeys.map((k) => [k.t, Math.log(Math.max(0.05, k.zoom))]));
    this.sr = new MonotoneSpline(safeKeys.map((k) => [k.t, k.rot]));
  }

  evaluate(t: number, shakes: ShakeEvent[]): EvaluatedCamera {
    const baseX = this.sx.at(t);
    const baseY = this.sy.at(t);
    const zoom = Math.exp(this.sz.at(t));
    const baseRot = this.sr.at(t);

    // Subtle organic handheld documentary drift
    const driftX = (Math.sin(t * 0.67) * 8 + Math.sin(t * 1.43) * 4) / zoom;
    const driftY = (Math.cos(t * 0.53) * 6 + Math.sin(t * 1.19) * 3) / zoom;
    const driftRot = Math.sin(t * 0.41) * 0.16;

    // Camera impact shakes (from Stamp slams, Ledger hits, etc.)
    let shakeX = 0;
    let shakeY = 0;
    let shakeRot = 0;
    for (const sh of shakes) {
      if (t >= sh.t && t <= sh.t + sh.dur) {
        const p = (t - sh.t) / sh.dur;
        const env = Math.pow(1 - p, 2.2) * sh.amp;
        shakeX += Math.sin(t * 68.0) * env / zoom;
        shakeY += Math.cos(t * 81.0) * env * 0.85 / zoom;
        shakeRot += Math.sin(t * 53.0) * (env / 90);
      }
    }

    // Approximate speed for whip-pan subtle feel
    const dt = 0.03;
    const dx = (this.sx.at(t + dt) - baseX) / dt;
    const dy = (this.sy.at(t + dt) - baseY) / dt;
    const speed = Math.hypot(dx, dy) * zoom;

    return {
      x: baseX + driftX + shakeX,
      y: baseY + driftY + shakeY,
      zoom,
      rot: baseRot + driftRot + shakeRot,
      speed,
    };
  }
}

export class FocusTrack {
  private readonly sx: MonotoneSpline;
  private readonly sy: MonotoneSpline;
  private readonly sr: MonotoneSpline;
  private readonly ss: MonotoneSpline;

  constructor(keys: FocusKey[]) {
    const safeKeys =
      keys.length > 0
        ? keys
        : [{ t: 0, x: 0, y: 0, radius: 1400, strength: 0.45 }];
    this.sx = new MonotoneSpline(safeKeys.map((k) => [k.t, k.x]));
    this.sy = new MonotoneSpline(safeKeys.map((k) => [k.t, k.y]));
    this.sr = new MonotoneSpline(safeKeys.map((k) => [k.t, k.radius]));
    this.ss = new MonotoneSpline(safeKeys.map((k) => [k.t, k.strength]));
  }

  evaluate(t: number) {
    return {
      x: this.sx.at(t),
      y: this.sy.at(t),
      radius: Math.max(200, this.sr.at(t)),
      strength: clamp(this.ss.at(t), 0, 0.9),
    };
  }
}

/**
 * Mirrors doc.W(line, word) from engine.py: finds the approximate timestamp
 * when `word` is spoken within `line` by its character-offset share.
 */
export function wordTime(line: ScriptLine, word: string, nth = 0): number {
  const cleanVo = line.spoken.toLowerCase();
  const cleanWord = word.toLowerCase();
  let start = 0;
  let found = -1;
  for (let k = 0; k <= nth; k++) {
    found = cleanVo.indexOf(cleanWord, start);
    if (found < 0) break;
    start = found + cleanWord.length;
  }
  if (found < 0) {
    return line.start + (line.end - line.start) * 0.45;
  }
  const frac = found / Math.max(1, cleanVo.length);
  return line.start + (line.end - line.start) * frac;
}
