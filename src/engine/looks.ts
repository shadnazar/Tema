import { LookId, LookPreset } from './types';

export const PALETTE = {
  TEAL: '#70B2B6',
  RUST: '#BA5634',
  MUSTARD: '#DEB034',
  HILITE: '#F6CE2E',
  RED: '#A81C18',
  INK: '#281E16',
  CREAM: '#EFE6D4',
  WHITE: '#F6F3EC',
};

export const LOOKS: Record<LookId, LookPreset> = {
  wall: {
    id: 'wall',
    name: 'Evidence Wall',
    tagline: 'Dark corkboard, warm documentary grade',
    bg: [18, 13, 10],
    dim: [8, 6, 4],
    grade: [1.02, 1.0, 0.96],
    grain: 0.038,
    glow: 0.24,
    vignette: 0.72,
    isLight: false,
    textureKind: 'cork',
    defaultTextColor: '#F6F3EC',
    accentColor: '#F6CE2E',
  },
  slate: {
    id: 'slate',
    name: 'Slate Board',
    tagline: 'Cool blue-grey for investigations and business',
    bg: [14, 18, 22],
    dim: [6, 8, 11],
    grade: [0.98, 1.0, 1.03],
    grain: 0.032,
    glow: 0.22,
    vignette: 0.68,
    isLight: false,
    textureKind: 'slate',
    defaultTextColor: '#F1F5F9',
    accentColor: '#EAB308',
  },
  charcoal: {
    id: 'charcoal',
    name: 'Charcoal',
    tagline: 'Neutral black canvas that lets color photos lead',
    bg: [12, 12, 13],
    dim: [5, 5, 6],
    grade: [1.0, 1.0, 1.0],
    grain: 0.034,
    glow: 0.18,
    vignette: 0.72,
    isLight: false,
    textureKind: 'charcoal',
    defaultTextColor: '#F4F4F5',
    accentColor: '#F59E0B',
  },
  paper: {
    id: 'paper',
    name: 'Archive Desk',
    tagline: 'Warm archival paper desk for gentle stories',
    bg: [224, 219, 209],
    dim: [68, 62, 55],
    grade: [1.01, 1.0, 0.98],
    grain: 0.025,
    glow: 0.1,
    vignette: 0.38,
    isLight: true,
    textureKind: 'paper',
    defaultTextColor: '#281E16',
    accentColor: '#B45309',
  },
  studio: {
    id: 'studio',
    name: 'Studio Seamless',
    tagline: 'Clean bright backdrop for brand and explainer films',
    bg: [228, 226, 222],
    dim: [92, 88, 84],
    grade: [1.0, 1.0, 1.0],
    grain: 0.014,
    glow: 0.06,
    vignette: 0.26,
    isLight: true,
    textureKind: 'studio',
    defaultTextColor: '#18181B',
    accentColor: '#D97706',
  },
  blueprint: {
    id: 'blueprint',
    name: 'Drafting Blueprint',
    tagline: 'Deep technical grid for engineering and science',
    bg: [13, 33, 66],
    dim: [4, 10, 24],
    grade: [0.97, 1.0, 1.05],
    grain: 0.024,
    glow: 0.25,
    vignette: 0.58,
    isLight: false,
    textureKind: 'blueprint',
    defaultTextColor: '#EFF6FF',
    accentColor: '#38BDF8',
  },
  night: {
    id: 'night',
    name: 'Night Telemetry',
    tagline: 'Deep navy glow for space, tech, and trailers',
    bg: [8, 11, 20],
    dim: [2, 4, 10],
    grade: [0.97, 1.0, 1.06],
    grain: 0.026,
    glow: 0.32,
    vignette: 0.78,
    isLight: false,
    textureKind: 'night',
    defaultTextColor: '#F8FAFC',
    accentColor: '#FACC15',
  },
  crayon: {
    id: 'crayon',
    name: 'Crayon Sketch',
    tagline: 'Warm sketchbook paper, hand-inked lines & wax crayon pops',
    bg: [251, 248, 241],
    dim: [148, 134, 114],
    grade: [1.01, 1.0, 0.98],
    grain: 0.016,
    glow: 0.04,
    vignette: 0.12,
    isLight: true,
    textureKind: 'crayon',
    defaultTextColor: '#1C1917',
    accentColor: '#EF4444',
  },
  cinema: {
    id: 'cinema',
    name: 'Cinema Movie',
    tagline: 'Full-bleed theatrical motion picture with Veo AI video & zero text overlap',
    bg: [5, 5, 7],
    dim: [3, 3, 5],
    grade: [1.01, 1.0, 0.99],
    grain: 0.02,
    glow: 0.08,
    vignette: 0.34,
    isLight: false,
    textureKind: 'cinema',
    defaultTextColor: '#FAF8F5',
    accentColor: '#F59E0B',
  },
};

export const LOOK_LIST: LookPreset[] = Object.values(LOOKS);

const patternCache = new Map<LookId, HTMLCanvasElement>();

function seededRand(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function getBoardTextureTile(lookId: LookId): HTMLCanvasElement {
  const cached = patternCache.get(lookId);
  if (cached) return cached;

  const look = LOOKS[lookId];
  const size = 256;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const ctx = tile.getContext('2d');
  if (!ctx) return tile;

  const [r, g, b] = look.bg;
  ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
  ctx.fillRect(0, 0, size, size);

  const rand = seededRand(lookId.charCodeAt(0) * 997 + 17);

  if (look.textureKind === 'cork') {
    for (let i = 0; i < 1600; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const w = 1.5 + rand() * 5;
      const h = 1 + rand() * 3;
      const shade = rand() > 0.5 ? 24 : -10;
      ctx.fillStyle = `rgba(${Math.max(0, r + shade + 14)}, ${Math.max(0, g + shade + 8)}, ${Math.max(0, b + shade)}, ${0.08 + rand() * 0.14})`;
      ctx.fillRect(x, y, w, h);
    }
  } else if (look.textureKind === 'blueprint') {
    ctx.strokeStyle = 'rgba(147, 197, 253, 0.08)';
    ctx.lineWidth = 1;
    for (let p = 0; p < size; p += 32) {
      ctx.beginPath();
      ctx.moveTo(p + 0.5, 0);
      ctx.lineTo(p + 0.5, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p + 0.5);
      ctx.lineTo(size, p + 0.5);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(147, 197, 253, 0.18)';
    ctx.beginPath();
    ctx.moveTo(0.5, 0);
    ctx.lineTo(0.5, size);
    ctx.moveTo(0, 0.5);
    ctx.lineTo(size, 0.5);
    ctx.stroke();
  } else if (look.textureKind === 'crayon') {
    // Tactile warm sketchbook paper tooth + ultra-subtle hand-ruled notebook dots
    for (let i = 0; i < 1200; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const d = rand() > 0.5 ? 6 : -9;
      ctx.fillStyle = `rgba(${Math.min(255, Math.max(0, r + d))}, ${Math.min(255, Math.max(0, g + d - 2))}, ${Math.min(255, Math.max(0, b + d - 4))}, 0.14)`;
      ctx.fillRect(x, y, 2.2, 1.4);
    }
    ctx.fillStyle = 'rgba(28, 25, 23, 0.06)';
    for (let x = 24; x < size; x += 48) {
      for (let y = 24; y < size; y += 48) {
        ctx.beginPath();
        ctx.arc(x, y, 1.1, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (look.textureKind === 'paper' || look.textureKind === 'studio') {
    for (let i = 0; i < 900; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const d = rand() > 0.5 ? 10 : -10;
      ctx.fillStyle = `rgba(${Math.min(255, Math.max(0, r + d))}, ${Math.min(255, Math.max(0, g + d))}, ${Math.min(255, Math.max(0, b + d))}, ${look.textureKind === 'paper' ? 0.14 : 0.06})`;
      ctx.fillRect(x, y, 2, 1.5);
    }
  } else if (look.textureKind === 'night') {
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.045)';
    ctx.lineWidth = 1;
    for (let p = 0; p < size; p += 64) {
      ctx.beginPath();
      ctx.moveTo(p + 0.5, 0);
      ctx.lineTo(p + 0.5, size);
      ctx.moveTo(0, p + 0.5);
      ctx.lineTo(size, p + 0.5);
      ctx.stroke();
    }
    for (let i = 0; i < 45; i++) {
      const x = rand() * size;
      const y = rand() * size;
      ctx.fillStyle = `rgba(226, 232, 240, ${0.06 + rand() * 0.12})`;
      ctx.fillRect(x, y, 1.2, 1.2);
    }
  } else {
    // slate / charcoal fine weave
    for (let i = 0; i < 1100; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const d = rand() > 0.5 ? 16 : -8;
      ctx.fillStyle = `rgba(${Math.max(0, r + d)}, ${Math.max(0, g + d)}, ${Math.max(0, b + d)}, 0.1)`;
      ctx.fillRect(x, y, 2.5, 1.5);
    }
  }

  patternCache.set(lookId, tile);
  return tile;
}
