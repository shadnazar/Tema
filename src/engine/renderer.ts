import { getBoardTextureTile, LOOKS, PALETTE } from './looks';
import {
  CameraTrack,
  clamp,
  easeInOut,
  easeOutBack,
  easeOutCubic,
  FocusTrack,
  ramp,
} from './spline';
import {
  BigTextItem,
  BoardItem,
  CardItem,
  CounterItem,
  FilmProject,
  GeoMapItem,
  LookPreset,
  PaperDocItem,
  PenMarkItem,
  PrintItem,
  ScriptLine,
  StampItem,
  StringLineItem,
} from './types';

// Reference 4K virtual viewport width/height (exact convention of cinematic-skill/engine.py)
const WORLD_W = 3840;
const WORLD_H = 2160;

const INDIC_FONT_STACK =
  '"Noto Sans Malayalam", "Noto Sans Devanagari", "Noto Sans Tamil", "Noto Sans Telugu", "Noto Sans Kannada", "Noto Sans Bengali", "Noto Sans Gujarati", "Noto Sans Gurmukhi", "Noto Sans Arabic", "Noto Sans", sans-serif';
const DISPLAY_FONT_STACK = `"Oswald", ${INDIC_FONT_STACK}`;
const MODERN_SANS_STACK = `"Plus Jakarta Sans", "DM Sans", ${INDIC_FONT_STACK}`;
const SERIF_FONT_STACK = `"Libre Baskerville", Georgia, ${INDIC_FONT_STACK}`;

export class FilmRenderer {
  private imageCache = new Map<string, HTMLImageElement>();
  private videoCache = new Map<string, HTMLVideoElement>();
  private grainCanvas: HTMLCanvasElement;

  constructor() {
    this.grainCanvas = this.buildGrainTile();
  }

  private buildGrainTile(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    if (ctx) {
      const img = ctx.createImageData(256, 256);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = Math.floor(Math.random() * 255);
        img.data[i] = v;
        img.data[i + 1] = v;
        img.data[i + 2] = v;
        img.data[i + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
    }
    return c;
  }

  preloadImages(project: FilmProject) {
    for (const item of project.items) {
      if (item.type === 'print') {
        if (item.imageSrc && !this.imageCache.has(item.imageSrc)) {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.src = item.imageSrc;
          this.imageCache.set(item.imageSrc, img);
        }
        if (item.videoSrc && !this.videoCache.has(item.videoSrc)) {
          const vid = document.createElement('video');
          vid.crossOrigin = 'anonymous';
          vid.muted = true;
          vid.playsInline = true;
          vid.loop = true;
          vid.preload = 'auto';
          vid.src = item.videoSrc;
          vid.load();
          this.videoCache.set(item.videoSrc, vid);
        }
      }
    }
  }

  syncVideos(project: FilmProject, t: number, isPlaying: boolean) {
    const activeSrcs = new Set<string>();
    for (const item of project.items) {
      if (item.type !== 'print' || !item.videoSrc) continue;
      const vid = this.videoCache.get(item.videoSrc);
      if (!vid) continue;
      const isActive = t >= item.tIn - 0.15 && (item.tOut === undefined || t <= item.tOut + 0.45);
      if (isActive) {
        activeSrcs.add(item.videoSrc);
        const dur = Number.isFinite(vid.duration) && vid.duration > 0.2 ? vid.duration : 0;
        const localT = Math.max(0, t - item.tIn);
        const targetT = dur > 0 ? localT % dur : localT;
        if (isPlaying) {
          if (dur > 0 && Math.abs(vid.currentTime - targetT) > 0.48) {
            try {
              vid.currentTime = targetT;
            } catch {
              // ignore seek race while buffering
            }
          }
          if (vid.paused && vid.readyState >= 2) {
            vid.play().catch(() => {});
          }
        } else {
          if (!vid.paused) vid.pause();
          if (dur > 0 && Math.abs(vid.currentTime - targetT) > 0.18 && vid.readyState >= 1) {
            try {
              vid.currentTime = targetT;
            } catch {
              // ignore seek race
            }
          }
        }
      }
    }

    for (const [src, vid] of this.videoCache.entries()) {
      if (!activeSrcs.has(src) && !vid.paused) {
        vid.pause();
      }
    }
  }

  renderFrame(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    project: FilmProject,
    t: number,
    camTrack: CameraTrack,
    focusTrack: FocusTrack
  ) {
    const look = LOOKS[project.look] || LOOKS.wall;
    const cam = camTrack.evaluate(t, project.shakes);
    const focus = focusTrack.evaluate(t);
    const isPortrait = project.aspectRatio === '9:16' || height > width;
    const worldW = isPortrait ? 2160 : WORLD_W;
    const worldH = isPortrait ? 3840 : WORLD_H;
    const scaleToCanvas = width / worldW;

    ctx.save();
    // 1. Base background fill
    ctx.fillStyle = `rgb(${look.bg[0]}, ${look.bg[1]}, ${look.bg[2]})`;
    ctx.fillRect(0, 0, width, height);

    // 2. Camera transform into world space
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.scale(scaleToCanvas * cam.zoom, scaleToCanvas * cam.zoom);
    ctx.rotate((-cam.rot * Math.PI) / 180);
    ctx.translate(-cam.x, -cam.y);

    // 3. Tiled tactile board texture
    this.drawBoardSurface(ctx, look, cam.x, cam.y, cam.zoom, worldW, worldH);

    // 4. Sort & draw items in z-order
    const hasCaptions = project.captionStyle !== 'none';
    const sortedItems = [...project.items].sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
    for (const item of sortedItems) {
      if (t < item.tIn) continue;
      if (item.tOut !== undefined && t > item.tOut + 0.6) continue;

      const fadeOut =
        item.tOut !== undefined ? 1 - ramp(t, item.tOut, 0.55) : 1;
      if (fadeOut <= 0.005) continue;

      ctx.save();
      ctx.globalAlpha = fadeOut;
      this.drawItem(ctx, item, t, look, hasCaptions);
      ctx.restore();
    }

    // 5. Dynamic radial spotlight (dims everything outside active hero)
    this.drawSpotlight(ctx, look, focus, cam.x, cam.y, cam.zoom, worldW, worldH);

    ctx.restore();

    // 6. Film finish: vignette + film grain + subtle warm/cool wash
    this.drawFilmFinish(ctx, width, height, look, t);

    // 7. Burned-in captions (4 styles from cinematic-skill/scripts/burn_captions.py)
    if (project.captionStyle !== 'none') {
      const activeLine = project.lines.find((l) => t >= l.start && t <= l.end + 0.14);
      if (activeLine) {
        this.drawCaption(ctx, width, height, activeLine, project.captionStyle, t, look);
      }
    }

    ctx.restore();
  }

  private drawBoardSurface(
    ctx: CanvasRenderingContext2D,
    look: LookPreset,
    camX: number,
    camY: number,
    zoom: number,
    worldW = WORLD_W,
    worldH = WORLD_H
  ) {
    const tile = getBoardTextureTile(look.id);
    const pat = ctx.createPattern(tile, 'repeat');
    if (!pat) return;

    const halfW = (Math.max(worldW, worldH) / Math.max(0.08, zoom)) * 0.95;
    const halfH = (Math.max(worldW, worldH) / Math.max(0.08, zoom)) * 0.95;
    ctx.save();
    const matrix = new DOMMatrix().scale(3.2, 3.2);
    pat.setTransform(matrix);
    ctx.fillStyle = pat;
    ctx.fillRect(camX - halfW, camY - halfH, halfW * 2, halfH * 2);
    ctx.restore();
  }

  private drawSpotlight(
    ctx: CanvasRenderingContext2D,
    look: LookPreset,
    focus: { x: number; y: number; radius: number; strength: number },
    camX: number,
    camY: number,
    zoom: number,
    worldW = WORLD_W,
    worldH = WORLD_H
  ) {
    if (
      !Number.isFinite(focus.strength) ||
      focus.strength <= 0.01 ||
      !Number.isFinite(focus.x) ||
      !Number.isFinite(focus.y) ||
      !Number.isFinite(focus.radius) ||
      focus.radius <= 0
    ) {
      return;
    }
    const safeZoom = Number.isFinite(zoom) ? Math.max(0.08, zoom) : 1;
    const halfW = (Math.max(worldW, worldH) / safeZoom) * 1.15;
    const halfH = (Math.max(worldW, worldH) / safeZoom) * 1.15;

    const inner = Math.max(1, focus.radius * 0.68);
    const outer = Math.max(inner + 1, focus.radius * 2.35);
    const grad = ctx.createRadialGradient(
      focus.x,
      focus.y,
      inner,
      focus.x,
      focus.y,
      outer
    );
    const [dr, dg, db] = look.dim;
    grad.addColorStop(0, `rgba(${dr}, ${dg}, ${db}, 0)`);
    grad.addColorStop(0.55, `rgba(${dr}, ${dg}, ${db}, ${focus.strength * 0.55})`);
    grad.addColorStop(1, `rgba(${dr}, ${dg}, ${db}, ${focus.strength})`);

    ctx.fillStyle = grad;
    ctx.fillRect(camX - halfW, camY - halfH, halfW * 2, halfH * 2);
  }

  private drawFilmFinish(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    look: LookPreset,
    t: number
  ) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      return;
    }
    // Vignette
    if (look.vignette > 0) {
      const cx = width / 2;
      const cy = height / 2;
      const rOuter = Math.max(2, Math.hypot(cx, cy) * 1.05);
      const vg = ctx.createRadialGradient(cx, cy, rOuter * 0.42, cx, cy, rOuter);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, `rgba(0,0,0,${look.vignette * 0.65})`);
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, width, height);
    }

    // Animated 35mm grain (stepped at ~24fps)
    if (look.grain > 0) {
      const step = Math.floor(t * 24);
      const ox = (step * 73) % 256;
      const oy = (step * 139) % 256;
      ctx.save();
      ctx.globalAlpha = look.grain;
      ctx.globalCompositeOperation = look.isLight ? 'multiply' : 'overlay';
      const pat = ctx.createPattern(this.grainCanvas, 'repeat');
      if (pat) {
        pat.setTransform(new DOMMatrix().translate(ox, oy));
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, width, height);
      }
      ctx.restore();
    }
  }

  private drawItem(
    ctx: CanvasRenderingContext2D,
    item: BoardItem,
    t: number,
    look: LookPreset,
    hasCaptions = true
  ) {
    switch (item.type) {
      case 'map':
        this.drawMap(ctx, item, t, look);
        break;
      case 'print':
        this.drawPrint(ctx, item, t, look, hasCaptions);
        break;
      case 'paperDoc':
        this.drawPaperDoc(ctx, item, t);
        break;
      case 'card':
        this.drawCard(ctx, item, t, look);
        break;
      case 'bigText':
        this.drawBigText(ctx, item, t, look);
        break;
      case 'counter':
        this.drawCounter(ctx, item, t, look);
        break;
      case 'stamp':
        this.drawStamp(ctx, item, t);
        break;
      case 'penMark':
        this.drawPenMark(ctx, item, t);
        break;
      case 'stringLine':
        this.drawStringLine(ctx, item, t);
        break;
    }
  }

  private drawMap(
    ctx: CanvasRenderingContext2D,
    item: GeoMapItem,
    t: number,
    look: LookPreset
  ) {
    const enter = easeOutCubic(ramp(t, item.tIn, 0.5));
    ctx.save();
    ctx.globalAlpha *= enter;
    ctx.translate(item.x, item.y);

    const hw = item.w / 2;
    const hh = item.h / 2;

    // Archival chart sheet shadow + base
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 46;
    ctx.shadowOffsetY = 22;

    if (item.style === 'blueprint' || look.id === 'blueprint') {
      ctx.fillStyle = '#0B2447';
    } else if (item.style === 'explainer') {
      ctx.fillStyle = '#F5F2EB';
    } else {
      ctx.fillStyle = '#D9CEB8';
    }
    ctx.fillRect(-hw, -hh, item.w, item.h);
    ctx.shadowColor = 'transparent';

    // Subtle ocean / landmass shapes for US Eastern Seaboard + Midwest documentary feel
    ctx.save();
    ctx.beginPath();
    ctx.rect(-hw, -hh, item.w, item.h);
    ctx.clip();

    // Water band on right/bottom-right
    ctx.fillStyle =
      item.style === 'blueprint'
        ? 'rgba(56, 189, 248, 0.14)'
        : 'rgba(112, 178, 182, 0.42)';
    ctx.beginPath();
    ctx.moveTo(hw * 0.25, -hh);
    ctx.bezierCurveTo(hw * 0.34, -hh * 0.35, hw * 0.56, -hh * 0.05, hw * 0.46, hh * 0.28);
    ctx.bezierCurveTo(hw * 0.42, hh * 0.55, hw * 0.2, hh * 0.8, hw * 0.08, hh);
    ctx.lineTo(hw, hh);
    ctx.lineTo(hw, -hh);
    ctx.closePath();
    ctx.fill();

    // Stylized state grid lines & latitude/longitude graticule
    ctx.strokeStyle =
      item.style === 'blueprint'
        ? 'rgba(147, 197, 253, 0.2)'
        : 'rgba(40, 30, 22, 0.14)';
    ctx.lineWidth = 3;
    const step = 420;
    for (let gx = -hw; gx <= hw; gx += step) {
      ctx.beginPath();
      ctx.moveTo(gx, -hh);
      ctx.lineTo(gx, hh);
      ctx.stroke();
    }
    for (let gy = -hh; gy <= hh; gy += step) {
      ctx.beginPath();
      ctx.moveTo(-hw, gy);
      ctx.lineTo(hw, gy);
      ctx.stroke();
    }

    // Coastal contour highlight
    ctx.strokeStyle =
      item.style === 'blueprint'
        ? 'rgba(147, 197, 253, 0.55)'
        : 'rgba(40, 30, 22, 0.45)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(hw * 0.25, -hh);
    ctx.bezierCurveTo(hw * 0.34, -hh * 0.35, hw * 0.56, -hh * 0.05, hw * 0.46, hh * 0.28);
    ctx.bezierCurveTo(hw * 0.42, hh * 0.55, hw * 0.2, hh * 0.8, hw * 0.08, hh);
    ctx.stroke();

    // Subtle map region watermark title in corner
    ctx.fillStyle =
      item.style === 'blueprint'
        ? 'rgba(186, 230, 253, 0.4)'
        : 'rgba(40, 30, 22, 0.32)';
    ctx.font = `700 54px ${DISPLAY_FONT_STACK}`;
    ctx.textAlign = 'left';
    ctx.fillText(item.regionLabel.toUpperCase(), -hw + 90, -hh + 115);

    // Subtle fold creases
    ctx.strokeStyle = 'rgba(0,0,0,0.08)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, -hh);
    ctx.lineTo(0, hh);
    ctx.moveTo(-hw, 0);
    ctx.lineTo(hw, 0);
    ctx.stroke();
    ctx.restore();

    // Double archival map border
    ctx.strokeStyle =
      item.style === 'blueprint' ? 'rgba(147, 197, 253, 0.5)' : 'rgba(40, 30, 22, 0.55)';
    ctx.lineWidth = 10;
    ctx.strokeRect(-hw + 24, -hh + 24, item.w - 48, item.h - 48);

    // Draw animated routes between places
    const placeByName = new Map(item.places.map((p) => [p.name, p]));
    for (const route of item.routes) {
      if (t < route.tIn) continue;
      const a = placeByName.get(route.from);
      const b = placeByName.get(route.to);
      if (!a || !b) continue;

      const prog = easeInOut(ramp(t, route.tIn, route.dur));
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2 - (route.bend ?? 220);

      ctx.save();
      ctx.strokeStyle = route.color || PALETTE.RED;
      ctx.lineWidth = 14;
      ctx.lineCap = 'round';
      ctx.setLineDash([28, 22]);
      ctx.beginPath();
      const steps = 40;
      const maxStep = Math.max(1, Math.floor(steps * prog));
      for (let i = 0; i <= maxStep; i++) {
        const u = i / steps;
        const px = (1 - u) * (1 - u) * a.x + 2 * (1 - u) * u * mx + u * u * b.x;
        const py = (1 - u) * (1 - u) * a.y + 2 * (1 - u) * u * my + u * u * b.y;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Draw map place markers & labels
    for (const place of item.places) {
      if (t < place.tIn) continue;
      const p = easeOutBack(ramp(t, place.tIn, 0.32));

      ctx.save();
      ctx.translate(place.x, place.y);

      // Pulsing halo
      const pulse = 1 + Math.sin((t - place.tIn) * 4.5) * 0.18;
      ctx.fillStyle = 'rgba(168, 28, 24, 0.22)';
      ctx.beginPath();
      ctx.arc(0, 0, 38 * pulse * p, 0, Math.PI * 2);
      ctx.fill();

      // Solid pin head
      ctx.fillStyle = PALETTE.RED;
      ctx.beginPath();
      ctx.arc(0, 0, 18 * p, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = PALETTE.WHITE;
      ctx.lineWidth = 5;
      ctx.stroke();

      // Label plate
      const label = place.name.toUpperCase();
      ctx.font = `700 48px ${DISPLAY_FONT_STACK}`;
      const tw = ctx.measureText(label).width;
      const side = place.side || 'right';
      const ox = side === 'left' ? -(tw + 52) : side === 'right' ? 36 : -(tw + 28) / 2;
      const oy = side === 'top' ? -92 : side === 'bottom' ? 38 : -32;

      ctx.fillStyle = PALETTE.INK;
      ctx.fillRect(ox, oy, tw + 36, 66);
      ctx.fillStyle = PALETTE.WHITE;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, ox + 18, oy + 34);

      ctx.restore();
    }

    ctx.restore();
  }

  private drawSketchyRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    t: number,
    strokeColor = '#1C1917',
    lineWidth = 7
  ) {
    // 6fps organic "line-boil" wobble for authentic hand-animated Crayon Explainer energy
    const boil = Math.floor(t * 6);
    const j = (seed: number) => Math.sin(boil * 12.9898 + seed * 78.233) * 5.5;

    ctx.save();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let pass = 0; pass < 2; pass++) {
      const off = pass * 2.5;
      ctx.globalAlpha = pass === 0 ? 0.94 : 0.42;
      ctx.beginPath();
      ctx.moveTo(x + j(1 + pass) + off, y + j(2 + pass));
      ctx.quadraticCurveTo(x + w / 2, y + j(3 + pass) * 0.8, x + w + j(4 + pass), y + j(5 + pass) + off);
      ctx.quadraticCurveTo(x + w + j(6 + pass) * 0.8, y + h / 2, x + w + j(7 + pass) - off, y + h + j(8 + pass));
      ctx.quadraticCurveTo(x + w / 2, y + h + j(9 + pass) * 0.8, x + j(10 + pass), y + h + j(11 + pass) - off);
      ctx.quadraticCurveTo(x + j(12 + pass) * 0.8, y + h / 2, x + j(1 + pass) + off, y + j(2 + pass));
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawPrint(
    ctx: CanvasRenderingContext2D,
    item: PrintItem,
    t: number,
    look: LookPreset,
    hasCaptions = true
  ) {
    const isCinemaBleed = Boolean(item.fullBleed || look.id === 'cinema');
    const vid = item.videoSrc ? this.videoCache.get(item.videoSrc) : undefined;
    const hasVideoFrame = Boolean(vid && vid.readyState >= 2 && vid.videoWidth > 0);
    const img = item.imageSrc ? this.imageCache.get(item.imageSrc) : undefined;
    const hasImgFrame = Boolean(img && img.complete && img.naturalWidth > 0);

    // FULL-BLEED CINEMA MOVIE VIEWPORT: zero paper frames, zero labels over faces, subtle living motion
    if (isCinemaBleed) {
      const enter = easeOutCubic(ramp(t, item.tIn, 0.24));
      const beatSpan = Math.max(2.2, (item.tOut ?? item.tIn + 6) - item.tIn);
      const localProgress = clamp((t - item.tIn) / beatSpan, 0, 1);
      // Still frames get gentle 2.5D Ken Burns dolly breathing; moving Veo video gets crisp 1.01 lock
      const cinemaScale = hasVideoFrame ? 1.01 : 1.0 + 0.045 * localProgress;

      ctx.save();
      ctx.globalAlpha *= enter;
      ctx.translate(item.x, item.y);
      ctx.scale(cinemaScale, cinemaScale);

      const imgX = -item.w / 2;
      const imgY = -item.h / 2;
      ctx.beginPath();
      ctx.rect(imgX, imgY, item.w, item.h);
      ctx.clip();

      if (hasVideoFrame && vid) {
        const srcAspect = vid.videoWidth / Math.max(1, vid.videoHeight);
        const boxAspect = item.w / Math.max(1, item.h);
        let dw = item.w;
        let dh = item.h;
        if (srcAspect > boxAspect) dw = item.h * srcAspect;
        else dh = item.w / srcAspect;
        // Face-aware crop bias: anchor slightly toward upper-center so heads stay in the clean top 74% zone
        const offsetY = (dh - item.h) * 0.32;
        ctx.drawImage(vid, imgX - (dw - item.w) / 2, imgY - offsetY, dw, dh);
      } else if (hasImgFrame && img) {
        const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
        const boxAspect = item.w / Math.max(1, item.h);
        let dw = item.w;
        let dh = item.h;
        if (imgAspect > boxAspect) dw = item.h * imgAspect;
        else dh = item.w / imgAspect;
        const offsetY = (dh - item.h) * 0.32;
        ctx.drawImage(img, imgX - (dw - item.w) / 2, imgY - offsetY, dw, dh);
      } else {
        const g = ctx.createLinearGradient(imgX, imgY, imgX + item.w, imgY + item.h);
        g.addColorStop(0, '#12131A');
        g.addColorStop(1, '#050507');
        ctx.fillStyle = g;
        ctx.fillRect(imgX, imgY, item.w, item.h);
      }

      ctx.restore();
      return;
    }

    const enter = ramp(t, item.tIn, 0.36);
    const scale = 1.12 - 0.12 * easeOutBack(enter, 1.15);
    const alpha = easeOutCubic(ramp(t, item.tIn, 0.16));
    const isCrayon = look.id === 'crayon';

    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(item.x, item.y);
    ctx.rotate((item.rot * Math.PI) / 180);
    ctx.scale(scale, scale);

    // Zero-overlap discipline: when lower-third captions are enabled, omit bottom print strip so text never crowds captions
    const showPrintCaption = Boolean(item.caption) && !hasCaptions;
    const pad = isCrayon ? 34 : item.paper ? 36 : 48;
    const bottomPad = showPrintCaption ? (isCrayon ? 96 : 105) : pad;
    const fw = item.w + pad * 2;
    const fh = item.h + pad + bottomPad;

    if (isCrayon) {
      ctx.shadowColor = 'rgba(28, 25, 23, 0.13)';
      ctx.shadowBlur = 32;
      ctx.shadowOffsetX = 10;
      ctx.shadowOffsetY = 16;
      ctx.fillStyle = '#FFFDF7';
      ctx.fillRect(-fw / 2, -fh / 2, fw, fh);
      ctx.shadowColor = 'transparent';
    } else {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.58)';
      ctx.shadowBlur = 54;
      ctx.shadowOffsetX = 12;
      ctx.shadowOffsetY = 26;

      ctx.fillStyle = item.paper ? '#E5DAC3' : '#EFECE4';
      ctx.fillRect(-fw / 2, -fh / 2, fw, fh);
      ctx.shadowColor = 'transparent';

      ctx.strokeStyle = 'rgba(40, 30, 22, 0.18)';
      ctx.lineWidth = 4;
      ctx.strokeRect(-fw / 2, -fh / 2, fw, fh);
    }

    // Photograph / Illustration / Live Veo Video surface
    const imgX = -item.w / 2;
    const imgY = -fh / 2 + pad;

    ctx.save();
    ctx.beginPath();
    ctx.rect(imgX, imgY, item.w, item.h);
    ctx.clip();

    if (hasVideoFrame && vid) {
      const srcAspect = vid.videoWidth / Math.max(1, vid.videoHeight);
      const boxAspect = item.w / Math.max(1, item.h);
      let dw = item.w;
      let dh = item.h;
      if (srcAspect > boxAspect) dw = item.h * srcAspect;
      else dh = item.w / srcAspect;
      ctx.drawImage(vid, imgX - (dw - item.w) / 2, imgY - (dh - item.h) * 0.35, dw, dh);
    } else if (hasImgFrame && img) {
      const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
      const boxAspect = item.w / Math.max(1, item.h);
      let dw = item.w;
      let dh = item.h;
      if (isCrayon && item.imageSrc.startsWith('data:image/svg+xml')) {
        ctx.fillStyle = '#FBF8F1';
        ctx.fillRect(imgX, imgY, item.w, item.h);
        if (imgAspect > boxAspect) {
          dh = item.w / imgAspect;
        } else {
          dw = item.h * imgAspect;
        }
      } else {
        if (imgAspect > boxAspect) {
          dw = item.h * imgAspect;
        } else {
          dh = item.w / imgAspect;
        }
      }
      if (!isCrayon && item.grade === 'bw') {
        ctx.filter = 'grayscale(100%) contrast(108%)';
      } else if (!isCrayon && item.grade === 'sepia') {
        ctx.filter = 'sepia(55%) contrast(105%)';
      }
      ctx.drawImage(img, imgX - (dw - item.w) / 2, imgY - (dh - item.h) * 0.38, dw, dh);
      ctx.filter = 'none';
    } else {
      const g = ctx.createLinearGradient(imgX, imgY, imgX + item.w, imgY + item.h);
      if (isCrayon) {
        g.addColorStop(0, '#FBF8F1');
        g.addColorStop(1, '#F5EFE2');
      } else {
        g.addColorStop(0, '#27231E');
        g.addColorStop(1, '#141210');
      }
      ctx.fillStyle = g;
      ctx.fillRect(imgX, imgY, item.w, item.h);
      ctx.fillStyle = isCrayon ? '#1C1917' : 'rgba(239, 230, 212, 0.65)';
      ctx.font = `700 44px ${DISPLAY_FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.label || item.caption || 'ARCHIVE PRINT', 0, imgY + item.h / 2);
    }
    ctx.restore();

    if (isCrayon) {
      this.drawSketchyRect(ctx, -fw / 2, -fh / 2, fw, fh, t, '#1C1917', 8);
    }

    if (showPrintCaption && item.caption) {
      ctx.fillStyle = isCrayon ? '#1C1917' : '#3B3026';
      ctx.font = isCrayon
        ? `700 38px "Caveat", ${MODERN_SANS_STACK}`
        : `600 34px "Courier Prime", ${INDIC_FONT_STACK}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.caption.slice(0, 54), -item.w / 2 + 8, fh / 2 - bottomPad / 2 + 4);
    }

    // Compact corner tag pinned cleanly above subject faces (suppressed when video is playing full attention)
    if (item.label && !hasVideoFrame && (item.labelT === undefined || t >= item.labelT)) {
      const lp = easeOutCubic(ramp(t, item.labelT ?? item.tIn + 0.2, 0.25));
      ctx.save();
      let labelSize = 40;
      const labelText = item.label.toUpperCase();
      ctx.font = `700 ${labelSize}px ${DISPLAY_FONT_STACK}`;
      const maxLabelW = item.w * 0.68;
      while (labelSize > 26 && ctx.measureText(labelText).width > maxLabelW) {
        labelSize -= 4;
        ctx.font = `700 ${labelSize}px ${DISPLAY_FONT_STACK}`;
      }
      const tw = ctx.measureText(labelText).width;
      const bw = Math.min(item.w * 0.72, tw + 48) * lp;
      const bh = labelSize + 26;
      const bx = -item.w / 2 - 12;
      const by = imgY + 18;

      ctx.fillStyle = isCrayon ? '#FACC15' : PALETTE.RED;
      ctx.fillRect(bx, by, bw, bh);
      if (isCrayon && bw > 20) {
        ctx.strokeStyle = '#1C1917';
        ctx.lineWidth = 5;
        ctx.strokeRect(bx, by, bw, bh);
      }

      if (lp > 0.4) {
        ctx.globalAlpha *= (lp - 0.4) / 0.6;
        ctx.fillStyle = isCrayon ? '#1C1917' : PALETTE.WHITE;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(labelText, bx + 24, by + bh / 2 + 2);
      }
      ctx.restore();
    }

    // Masking tape strips for Crayon Sketchbook OR crimson thumbtack pin for Evidence Wall
    if (isCrayon) {
      ctx.save();
      ctx.translate(0, -fh / 2 + 6);
      ctx.rotate(-0.06);
      ctx.fillStyle = 'rgba(253, 224, 71, 0.72)';
      ctx.fillRect(-95, -24, 190, 48);
      ctx.strokeStyle = 'rgba(28, 25, 23, 0.28)';
      ctx.lineWidth = 3;
      ctx.strokeRect(-95, -24, 190, 48);
      ctx.restore();
    } else if (item.pin !== false) {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 8;
      ctx.fillStyle = '#B91C1C';
      ctx.beginPath();
      ctx.arc(0, -fh / 2 + 24, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.beginPath();
      ctx.arc(-5, -fh / 2 + 19, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  private drawPaperDoc(ctx: CanvasRenderingContext2D, item: PaperDocItem, t: number) {
    const enter = easeOutCubic(ramp(t, item.tIn, 0.34));
    const yOff = (1 - enter) * 65;

    ctx.save();
    ctx.globalAlpha *= enter;
    ctx.translate(item.x, item.y + yOff);
    ctx.rotate((item.rot * Math.PI) / 180);

    const hw = item.w / 2;
    const hh = item.h / 2;

    // Document paper shadow & cream parchment fill
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 48;
    ctx.shadowOffsetY = 24;
    ctx.fillStyle = '#EDE3CE';
    ctx.fillRect(-hw, -hh, item.w, item.h);
    ctx.shadowColor = 'transparent';

    ctx.strokeStyle = 'rgba(40,30,22,0.2)';
    ctx.lineWidth = 4;
    ctx.strokeRect(-hw, -hh, item.w, item.h);

    const padX = 88;
    let curY = -hh + 100;

    // Header lines
    for (const h of item.headerLines) {
      ctx.fillStyle = PALETTE.INK;
      ctx.font = `${h.bold ? '700' : '400'} ${h.size}px ${SERIF_FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(h.text, 0, curY);
      curY += h.size * 1.48;
    }

    // Hairline rule
    ctx.strokeStyle = 'rgba(40, 30, 22, 0.35)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-hw + padX, curY + 14);
    ctx.lineTo(hw - padX, curY + 14);
    ctx.stroke();
    curY += 56;

    // Grey filler rows above the real quote (authentic cinematic-skill rule #3!)
    ctx.fillStyle = 'rgba(40, 30, 22, 0.14)';
    const rowWidths = [0.92, 0.96, 0.85];
    for (const rw of rowWidths) {
      ctx.fillRect(-hw + padX, curY, (item.w - padX * 2) * rw, 22);
      curY += 42;
    }
    curY += 20;

    // Real archival quote with word-wrap + animated highlighter sweep!
    const fontSize = Math.max(36, Math.min(54, item.w * 0.044));
    ctx.font = `400 ${fontSize}px ${SERIF_FONT_STACK}`;
    const maxLineW = item.w - padX * 2;
    const words = item.sentence.split(' ');
    const wrappedLines: string[] = [];
    let current = '';
    for (const w of words) {
      const test = current ? `${current} ${w}` : w;
      if (ctx.measureText(test).width > maxLineW && current) {
        wrappedLines.push(current);
        current = w;
      } else {
        current = test;
      }
    }
    if (current) wrappedLines.push(current);

    const hlProgress =
      item.highlightT !== undefined
        ? easeInOut(ramp(t, item.highlightT, 0.65))
        : 0;

    const lineHeight = fontSize * 1.55;
    for (let li = 0; li < wrappedLines.length; li++) {
      const lineStr = wrappedLines[li];
      const ly = curY + li * lineHeight;

      if (hlProgress > 0) {
        const lineFracStart = li / wrappedLines.length;
        const lineFracEnd = (li + 1) / wrappedLines.length;
        const localP = clamp(
          (hlProgress - lineFracStart) / Math.max(0.001, lineFracEnd - lineFracStart)
        );
        if (localP > 0) {
          const lineW = ctx.measureText(lineStr).width;
          ctx.save();
          ctx.fillStyle = 'rgba(246, 206, 46, 0.62)';
          ctx.fillRect(
            -hw + padX - 8,
            ly - 4,
            (lineW + 16) * localP,
            fontSize + 14
          );
          ctx.restore();
        }
      }

      ctx.fillStyle = PALETTE.INK;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(lineStr, -hw + padX, ly);
    }

    curY += wrappedLines.length * lineHeight + 36;

    // Grey filler rows below
    ctx.fillStyle = 'rgba(40, 30, 22, 0.14)';
    for (const rw of [0.94, 0.72]) {
      if (curY + 30 < hh - 64) {
        ctx.fillRect(-hw + padX, curY, (item.w - padX * 2) * rw, 22);
        curY += 42;
      }
    }

    // Honest recreation stamp at bottom edge (cinematic-skill Rule #7)
    if (item.recreationNote) {
      ctx.fillStyle = 'rgba(40, 30, 22, 0.45)';
      ctx.font = '700 24px "Courier Prime", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(item.recreationNote.toUpperCase(), hw - padX, hh - 46);
    }

    ctx.restore();
  }

  private drawCard(
    ctx: CanvasRenderingContext2D,
    item: CardItem,
    t: number,
    look: LookPreset
  ) {
    const enter = easeOutCubic(ramp(t, item.tIn, 0.4));
    const yOff = (1 - enter) * 80;

    ctx.save();
    ctx.globalAlpha *= enter;
    ctx.translate(item.x, item.y + yOff);
    ctx.rotate(((item.rot || 0) * Math.PI) / 180);

    const hw = item.w / 2;
    const hh = item.h / 2;
    const r = 34;

    ctx.shadowColor = look.isLight ? 'rgba(0,0,0,0.12)' : 'rgba(0,0,0,0.48)';
    ctx.shadowBlur = 44;
    ctx.shadowOffsetY = 20;

    ctx.fillStyle =
      item.bg || (look.id === 'crayon' ? '#FFFDF7' : look.isLight ? '#FFFFFF' : '#18181B');
    if (look.id === 'crayon') {
      ctx.fillRect(-hw, -hh, item.w, item.h);
      ctx.shadowColor = 'transparent';
      this.drawSketchyRect(ctx, -hw, -hh, item.w, item.h, t, '#1C1917', 7);
    } else {
      this.roundRect(ctx, -hw, -hh, item.w, item.h, r);
      ctx.fill();
      ctx.shadowColor = 'transparent';

      ctx.strokeStyle = look.isLight ? 'rgba(24,24,27,0.09)' : 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 4;
      this.roundRect(ctx, -hw, -hh, item.w, item.h, r);
      ctx.stroke();
    }

    // Top thin accent strip inside card
    if (item.accent) {
      ctx.fillStyle = item.accent;
      ctx.fillRect(-hw + 54, -hh + 54, 96, 10);
    }

    const textColor = item.textColor || (look.isLight ? '#18181B' : '#F4F4F5');

    if (item.kicker) {
      ctx.fillStyle = item.accent || look.accentColor;
      ctx.font = `700 34px ${DISPLAY_FONT_STACK}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(item.kicker.toUpperCase(), -hw + 54, -hh + 82);
    }

    // Auto-wrap title (up to 2 lines) and measure exact height so body text NEVER overlaps
    ctx.fillStyle = textColor;
    const maxTitleW = item.w - 108;
    let titleSize = 78;
    ctx.font = `700 ${titleSize}px ${MODERN_SANS_STACK}`;
    let titleLines = this.wrapCanvasLines(ctx, item.title, maxTitleW);
    while (titleSize > 42 && titleLines.length > 2) {
      titleSize -= 6;
      ctx.font = `700 ${titleSize}px ${MODERN_SANS_STACK}`;
      titleLines = this.wrapCanvasLines(ctx, item.title, maxTitleW);
    }
    titleLines = titleLines.slice(0, 2);
    const titleStartY = -hh + (item.kicker ? 136 : 86);
    const titleLH = titleSize * 1.32;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    titleLines.forEach((tl, idx) => {
      ctx.fillText(tl, -hw + 54, titleStartY + idx * titleLH);
    });

    // Body lines start cleanly below the wrapped title with generous Malayalam/Indic line height
    ctx.fillStyle = look.isLight ? '#52525B' : '#D4D4D8';
    const bodySize = 38;
    ctx.font = `500 ${bodySize}px ${MODERN_SANS_STACK}`;
    const bodyLH = bodySize * 1.54;
    let ly = titleStartY + titleLines.length * titleLH + 32;
    const maxBodyW = item.w - 108;
    for (const rawLine of item.lines) {
      const wrapped = this.wrapCanvasLines(ctx, rawLine, maxBodyW);
      for (const wl of wrapped) {
        if (ly + bodyLH <= hh - 46) {
          ctx.fillText(wl, -hw + 54, ly);
          ly += bodyLH;
        }
      }
      ly += 12;
    }

    ctx.restore();
  }

  private drawBigText(
    ctx: CanvasRenderingContext2D,
    item: BigTextItem,
    t: number,
    look: LookPreset
  ) {
    const enter = easeOutCubic(ramp(t, item.tIn, 0.25));
    ctx.save();
    ctx.globalAlpha *= enter;
    ctx.translate(item.x, item.y);
    ctx.rotate(((item.rot || 0) * Math.PI) / 180);

    const visibleText =
      item.typeOn && item.typeOn > 0
        ? item.text.slice(
            0,
            Math.max(1, Math.ceil(ramp(t, item.tIn, item.typeOn) * item.text.length))
          )
        : item.text;

    let fitSize = item.size;
    const maxAllowedW = 1720;
    ctx.font = `700 ${fitSize}px ${DISPLAY_FONT_STACK}`;
    while (fitSize > 64 && ctx.measureText(item.text).width > maxAllowedW) {
      fitSize -= 8;
      ctx.font = `700 ${fitSize}px ${DISPLAY_FONT_STACK}`;
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const fullW = ctx.measureText(item.text).width;

    if (item.barColor) {
      const barP = easeOutCubic(ramp(t, item.tIn, 0.28));
      const barH = item.barFull ? fitSize * 1.24 : fitSize * 0.42;
      const barY = item.barFull ? -barH / 2 : fitSize * 0.14;
      ctx.fillStyle = item.barColor;
      ctx.fillRect((-fullW / 2 - 36) * barP, barY, (fullW + 72) * barP, barH);
    }

    if (!look.isLight && !item.barFull) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
      ctx.shadowBlur = 24;
      ctx.shadowOffsetY = 8;
    }

    ctx.fillStyle =
      item.color || (item.barFull ? PALETTE.INK : look.defaultTextColor);
    ctx.fillText(visibleText, 0, 0);

    ctx.restore();
  }

  private drawCounter(
    ctx: CanvasRenderingContext2D,
    item: CounterItem,
    t: number,
    look: LookPreset
  ) {
    const p = easeOutCubic(ramp(t, item.tIn, item.dur));
    const currentVal = Math.round(item.value * p);
    const formatted = `${item.prefix || ''}${currentVal.toLocaleString()}${item.suffix || ''}`;

    ctx.save();
    ctx.globalAlpha *= easeOutCubic(ramp(t, item.tIn, 0.18));
    ctx.translate(item.x, item.y);

    if (!look.isLight) {
      ctx.shadowColor = 'rgba(0,0,0,0.65)';
      ctx.shadowBlur = 22;
      ctx.shadowOffsetY = 8;
    }

    ctx.fillStyle = item.color || look.accentColor;
    ctx.font = `700 ${item.size}px ${DISPLAY_FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(formatted, 0, 0);

    if (item.caption) {
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = look.isLight ? '#3F3F46' : '#E4E4E7';
      ctx.font = `700 ${Math.round(item.size * 0.28)}px ${DISPLAY_FONT_STACK}`;
      ctx.fillText(item.caption.toUpperCase(), 0, item.size * 0.62);
    }

    ctx.restore();
  }

  private drawStamp(ctx: CanvasRenderingContext2D, item: StampItem, t: number) {
    const slam = ramp(t, item.tIn, 0.14);
    const scale = 2.15 - 1.15 * easeOutCubic(slam);
    const alpha = clamp(slam * 2.2, 0, 0.92);

    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(item.x, item.y);
    ctx.rotate((item.rot * Math.PI) / 180);
    ctx.scale(scale, scale);

    const color = item.color || PALETTE.RED;
    let stampSize = item.size;
    ctx.font = `700 ${stampSize}px ${DISPLAY_FONT_STACK}`;
    while (stampSize > 72 && ctx.measureText(item.text.toUpperCase()).width > 1250) {
      stampSize -= 10;
      ctx.font = `700 ${stampSize}px ${DISPLAY_FONT_STACK}`;
    }
    const tw = ctx.measureText(item.text.toUpperCase()).width;
    const bw = tw + stampSize * 0.52;
    const bh = stampSize * 1.24;

    // Subtle ink backing
    ctx.fillStyle = 'rgba(168, 28, 24, 0.12)';
    ctx.fillRect(-bw / 2, -bh / 2, bw, bh);

    // Double stamp frame
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(10, stampSize * 0.065);
    ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
    ctx.lineWidth = Math.max(4, stampSize * 0.022);
    ctx.strokeRect(-bw / 2 + 16, -bh / 2 + 16, bw - 32, bh - 32);

    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.text.toUpperCase(), 0, 4);

    ctx.restore();
  }

  private drawPenMark(ctx: CanvasRenderingContext2D, item: PenMarkItem, t: number) {
    const prog = easeInOut(ramp(t, item.tIn, item.dur));
    if (prog <= 0.005) return;

    ctx.save();
    ctx.translate(item.x, item.y);
    ctx.rotate(((item.rot || 0) * Math.PI) / 180);
    ctx.strokeStyle = item.color || PALETTE.RED;
    ctx.lineWidth = item.width || 16;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (item.kind === 'ellipse') {
      const rx = item.w / 2;
      const ry = item.h / 2;
      const totalAngle = Math.PI * 2.15 * prog;
      ctx.beginPath();
      const steps = 48;
      for (let i = 0; i <= steps; i++) {
        const a = -Math.PI * 0.65 + (i / steps) * totalAngle;
        const wobble = 1 + Math.sin(a * 3) * 0.02;
        const px = Math.cos(a) * rx * wobble;
        const py = Math.sin(a) * ry * wobble;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    } else if (item.kind === 'underline' || item.kind === 'strike') {
      ctx.beginPath();
      ctx.moveTo(-item.w / 2, 0);
      ctx.lineTo(-item.w / 2 + item.w * prog, Math.sin(prog * Math.PI) * -6);
      ctx.stroke();
    } else if (item.kind === 'arrow') {
      const endX = -item.w / 2 + item.w * prog;
      ctx.beginPath();
      ctx.moveTo(-item.w / 2, 0);
      ctx.lineTo(endX, 0);
      ctx.stroke();
      if (prog > 0.75) {
        const head = (prog - 0.75) / 0.25;
        ctx.beginPath();
        ctx.moveTo(endX - 42 * head, -32 * head);
        ctx.lineTo(endX, 0);
        ctx.lineTo(endX - 42 * head, 32 * head);
        ctx.stroke();
      }
    } else if (item.kind === 'highlight') {
      ctx.fillStyle = item.color || 'rgba(246, 206, 46, 0.45)';
      ctx.fillRect(-item.w / 2, -item.h / 2, item.w * prog, item.h);
    }

    ctx.restore();
  }

  private drawStringLine(ctx: CanvasRenderingContext2D, item: StringLineItem, t: number) {
    const drawP = easeInOut(ramp(t, item.tIn, item.dur));
    if (drawP <= 0.005) return;

    let alpha = 1;
    if (!item.persist && item.hold !== undefined) {
      const fadeStart = item.tIn + item.dur + item.hold;
      if (t > fadeStart) {
        alpha = 1 - ramp(t, fadeStart, 0.8);
      }
    }
    if (alpha <= 0.01) return;

    const ex = item.ax + (item.bx - item.ax) * drawP;
    const ey = item.ay + (item.by - item.ay) * drawP;
    const mx = (item.ax + ex) / 2;
    const sag = 95 * (1 - drawP * 0.65);
    const my = (item.ay + ey) / 2 + sag;

    ctx.save();
    ctx.globalAlpha *= alpha;

    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 12;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(item.ax + 12, item.ay + 18);
    ctx.quadraticCurveTo(mx + 12, my + 24, ex + 12, ey + 18);
    ctx.stroke();

    ctx.strokeStyle = item.color || '#C8231E';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(item.ax, item.ay);
    ctx.quadraticCurveTo(mx, my, ex, ey);
    ctx.stroke();

    ctx.fillStyle = '#DC2626';
    ctx.beginPath();
    ctx.arc(item.ax, item.ay, 16, 0, Math.PI * 2);
    ctx.fill();
    if (drawP > 0.92) {
      ctx.beginPath();
      ctx.arc(item.bx, item.by, 16, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private wrapCanvasLines(
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number
  ): string[] {
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    const lines: string[] = [];
    let cur = '';
    for (const word of words) {
      const test = cur ? `${cur} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && cur) {
        lines.push(cur);
        cur = word;
      } else {
        cur = test;
      }
    }
    if (cur) lines.push(cur);
    return lines;
  }

  private drawCaption(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    line: ScriptLine,
    style: FilmProject['captionStyle'],
    t: number,
    look: LookPreset
  ) {
    const isPortrait = height > width;
    const baseSize = isPortrait ? width * 0.041 : height * 0.036;
    let fontSize = Math.round(
      style === 'kinetic' ? baseSize * 1.12 : style === 'minimal' ? baseSize * 0.98 : baseSize
    );
    const maxTextW = width * (isPortrait ? 0.8 : 0.72);
    ctx.save();

    const family =
      style === 'kinetic'
        ? MODERN_SANS_STACK
        : style === 'documentary'
        ? MODERN_SANS_STACK
        : style === 'broadcast'
        ? MODERN_SANS_STACK
        : MODERN_SANS_STACK;
    const weight = style === 'kinetic' ? '800' : style === 'minimal' ? '600' : '700';
    ctx.font = `${weight} ${fontSize}px ${family}`;

    // Keep native Indic scripts untouched (toUpperCase has no effect on Indic but preserves crisp Latin casing)
    const rawText = line.text.trim();
    const allWords = rawText.split(/\s+/).filter(Boolean);
    if (allWords.length === 0) {
      ctx.restore();
      return;
    }

    // Shrink font slightly if any single long compound Malayalam word exceeds maxTextW
    const widestWord = Math.max(...allWords.map((w) => ctx.measureText(w).width));
    if (widestWord > maxTextW) {
      const shrink = Math.max(0.72, maxTextW / widestWord);
      fontSize = Math.max(16, Math.floor(fontSize * shrink));
      ctx.font = `${weight} ${fontSize}px ${family}`;
    }

    // Wrap into lines, then paginate into strict NON-OVERLAPPING 2-line chunks synced to speech progress
    const allWrapped = this.wrapCanvasLines(ctx, rawText, maxTextW);
    const maxLinesPerPage = 2;
    const pages: { lines: string[]; wordStartIdx: number; wordCount: number }[] = [];
    let runningWordIdx = 0;
    for (let i = 0; i < allWrapped.length; i += maxLinesPerPage) {
      const chunk = allWrapped.slice(i, i + maxLinesPerPage);
      const wc = chunk.reduce((acc, l) => acc + l.split(/\s+/).filter(Boolean).length, 0);
      pages.push({ lines: chunk, wordStartIdx: runningWordIdx, wordCount: wc });
      runningWordIdx += wc;
    }

    const totalDur = Math.max(0.2, line.end - line.start);
    const beatProgress = clamp((t - line.start) / totalDur, 0, 0.999);
    const totalWords = Math.max(1, allWords.length);
    const globalActiveWordIdx = Math.min(
      totalWords - 1,
      Math.floor(beatProgress * totalWords)
    );

    // Pick the active 2-line page containing the currently spoken word
    let pageIdx = pages.findIndex(
      (p) =>
        globalActiveWordIdx >= p.wordStartIdx &&
        globalActiveWordIdx < p.wordStartIdx + p.wordCount
    );
    if (pageIdx < 0) pageIdx = pages.length - 1;
    const activePage = pages[pageIdx];
    const visibleLines = activePage.lines;

    // Strict Zero-Overlap Bottom 22% Safe Zone: auto-shrink font if Malayalam/Indic wide lines exceed safe bounds
    let lh = Math.round(fontSize * 1.52);
    const padX = isPortrait ? 24 : 28;
    const padY = isPortrait ? 14 : 16;
    const maxSafeBoxH = height * 0.195;
    let maxLineW = Math.max(...visibleLines.map((l) => ctx.measureText(l).width));
    while (
      fontSize > (isPortrait ? 18 : 20) &&
      (maxLineW + padX * 2 > width * 0.9 ||
        visibleLines.length * lh + padY * 2 > maxSafeBoxH)
    ) {
      fontSize -= 2;
      lh = Math.round(fontSize * 1.48);
      ctx.font = `${weight} ${fontSize}px ${family}`;
      maxLineW = Math.max(...visibleLines.map((l) => ctx.measureText(l).width));
    }

    const boxW = Math.min(width * 0.9, maxLineW + padX * 2);
    const boxH = Math.min(
      maxSafeBoxH,
      visibleLines.length * lh + padY * 2 - Math.round(fontSize * 0.18)
    );

    // Strictly lock caption box inside bottom 22% safe zone (never rises above 77% of frame height!)
    const bottomMargin = isPortrait ? height * 0.055 : height * 0.048;
    const boxY = Math.max(height * 0.77, height - bottomMargin - boxH);
    const boxX = (width - boxW) / 2;

    // Soft entrance fade
    const alpha = clamp((t - line.start) / 0.14);
    ctx.globalAlpha = alpha;

    // Subtle bottom cinema gradient scrim so subtitles pop cleanly without blocking the scene (skip dark mud on bright Crayon paper)
    if (look.id !== 'crayon' && (style !== 'minimal' || !look.isLight)) {
      const scrimH = boxH + bottomMargin + (isPortrait ? 85 : 58);
      const scrim = ctx.createLinearGradient(0, height - scrimH, 0, height);
      scrim.addColorStop(0, 'rgba(5, 5, 7, 0)');
      scrim.addColorStop(0.45, 'rgba(5, 5, 7, 0.42)');
      scrim.addColorStop(1, 'rgba(5, 5, 7, 0.78)');
      ctx.fillStyle = scrim;
      ctx.fillRect(0, height - scrimH, width, scrimH);
    }

    const textStartY = boxY + padY + lh * 0.46;

    if (style === 'documentary') {
      // Rich Modern Editorial Glass Card (single unified container — zero overlapping boxes)
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 10;
      ctx.fillStyle = 'rgba(11, 11, 15, 0.82)';
      this.roundRect(ctx, boxX, boxY, boxW, boxH, 18);
      ctx.fill();
      ctx.restore();

      // Subtle modern hairline border + warm top micro-accent
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1.5;
      this.roundRect(ctx, boxX, boxY, boxW, boxH, 18);
      ctx.stroke();

      const accentW = Math.min(64, boxW * 0.22);
      ctx.fillStyle = '#F59E0B';
      this.roundRect(ctx, width / 2 - accentW / 2, boxY - 1.5, accentW, 3, 2);
      ctx.fill();

      // Crisp rich white typography with subtle soft legibility shadow
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
      ctx.shadowBlur = 6;
      ctx.shadowOffsetY = 1;
      ctx.fillStyle = '#FAF8F5';
      visibleLines.forEach((l, i) => {
        ctx.fillText(l, width / 2, textStartY + i * lh);
      });
    } else if (style === 'broadcast') {
      // Modern Broadcast Lower-Third Plate (unified rounded dark bar + amber left vertical rail)
      const railW = 6;
      const bW = Math.min(width * 0.92, boxW + 12);
      const bX = (width - bW) / 2;
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
      ctx.shadowBlur = 24;
      ctx.shadowOffsetY = 8;
      ctx.fillStyle = 'rgba(9, 9, 11, 0.9)';
      this.roundRect(ctx, bX, boxY, bW, boxH, 12);
      ctx.fill();
      ctx.restore();

      ctx.fillStyle = '#F59E0B';
      this.roundRect(ctx, bX, boxY, railW, boxH, 3);
      ctx.fill();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.lineWidth = 1;
      this.roundRect(ctx, bX, boxY, bW, boxH, 12);
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      visibleLines.forEach((l, i) => {
        ctx.fillText(l, width / 2 + 2, textStartY + i * lh);
      });
    } else if (style === 'kinetic') {
      const isCrayon = look.id === 'crayon';
      ctx.save();
      ctx.shadowColor = isCrayon ? 'rgba(28, 25, 23, 0.18)' : 'rgba(0, 0, 0, 0.62)';
      ctx.shadowBlur = isCrayon ? 18 : 28;
      ctx.shadowOffsetY = isCrayon ? 6 : 10;
      ctx.fillStyle = isCrayon ? 'rgba(255, 253, 247, 0.95)' : 'rgba(10, 10, 14, 0.84)';
      this.roundRect(ctx, boxX, boxY, boxW, boxH, isCrayon ? 14 : 20);
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = isCrayon ? '#1C1917' : 'rgba(251, 191, 36, 0.25)';
      ctx.lineWidth = isCrayon ? 2.5 : 1.5;
      this.roundRect(ctx, boxX, boxY, boxW, boxH, isCrayon ? 14 : 20);
      ctx.stroke();

      let globalIdx = activePage.wordStartIdx;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      for (let i = 0; i < visibleLines.length; i++) {
        const lineWords = visibleLines[i].split(/\s+/).filter(Boolean);
        const spaceW = ctx.measureText(' ').width;
        const totalLineW =
          lineWords.reduce((sum, w) => sum + ctx.measureText(w).width, 0) +
          spaceW * Math.max(0, lineWords.length - 1);
        let x = (width - totalLineW) / 2;
        const y = textStartY + i * lh;

        for (const lw of lineWords) {
          const wWidth = ctx.measureText(lw).width;
          const isCurrent = globalIdx === globalActiveWordIdx;
          const isPast = globalIdx < globalActiveWordIdx;

          if (isCurrent) {
            ctx.save();
            ctx.fillStyle = isCrayon ? '#FEF08A' : 'rgba(251, 191, 36, 0.22)';
            this.roundRect(
              ctx,
              x - 7,
              y - fontSize * 0.68,
              wWidth + 14,
              fontSize * 1.36,
              8
            );
            ctx.fill();
            ctx.restore();
            ctx.fillStyle = isCrayon ? '#DC2626' : '#FCD34D';
          } else {
            ctx.fillStyle = isCrayon
              ? isPast
                ? '#18181B'
                : 'rgba(28, 25, 23, 0.62)'
              : isPast
              ? '#FFFFFF'
              : 'rgba(244, 244, 245, 0.72)';
          }
          ctx.fillText(lw, x, y);
          x += wWidth + spaceW;
          globalIdx++;
        }
      }
    } else if (style === 'minimal') {
      // Modern Minimal Floating Subtitles (clean contrast stroke + soft shadow, zero overlap)
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      visibleLines.forEach((l, i) => {
        const y = textStartY + i * lh;
        if (!look.isLight) {
          ctx.lineWidth = Math.max(4, fontSize * 0.14);
          ctx.strokeStyle = 'rgba(9, 9, 11, 0.82)';
          ctx.strokeText(l, width / 2, y);
          ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
          ctx.shadowBlur = 12;
          ctx.shadowOffsetY = 3;
          ctx.fillStyle = '#FFFFFF';
        } else {
          ctx.shadowColor = 'rgba(255, 255, 255, 0.85)';
          ctx.shadowBlur = 10;
          ctx.fillStyle = '#18181B';
        }
        ctx.fillText(l, width / 2, y);
      });
    }

    ctx.restore();
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}
