import { PALETTE } from './looks';
import { wordTime } from './spline';
import {
  AspectRatio,
  BgmMood,
  BoardItem,
  CameraKey,
  CharacterDesignSpec,
  FilmProject,
  FilmVisualBible,
  FocusKey,
  LookId,
  ScriptLine,
  SfxCue,
  ShakeEvent,
  TargetDurationSec,
  VeoBudgetMode,
  VisualAlternative,
} from './types';

export const ARCHIVE_IMAGES = {
  firstFlight: '/src/assets/images/wright_first_flight_1796935236416.jpg',
  cycleShop: '/src/assets/images/wright_cycle_shop_1796935236873.jpg',
  brothers: '/src/assets/images/wright_brothers_portrait_1796935236590.jpg',
  langley: '/src/assets/images/langley_aerodrome_potomac_1796935238505.jpg',
  dunes: '/src/assets/images/kitty_hawk_sand_dunes_1796935239207.jpg',
};

function computeTimings(
  rawLines: Omit<ScriptLine, 'start' | 'end'>[]
): { lines: ScriptLine[]; duration: number } {
  let cursor = 0.4;
  const lines: ScriptLine[] = [];
  for (const r of rawLines) {
    const words = r.spoken.trim().split(/\s+/).filter(Boolean).length;
    const dur = Math.max(2.1, words / 2.65);
    const start = Number(cursor.toFixed(2));
    const end = Number((cursor + dur).toFixed(2));
    lines.push({ ...r, start, end });
    cursor = end + (r.gapAfter ?? 0.35);
  }
  return { lines, duration: Number((cursor + 1.8).toFixed(2)) };
}

export function createWrightFlyerProject(): FilmProject {
  const { lines, duration } = computeTimings([
    {
      id: 1,
      take: 'T01 Cold Open',
      text: 'December 17th, 1903. A windy beach in North Carolina.',
      spoken: 'December seventeenth, nineteen oh three. A windy beach in North Carolina.',
      hero: 'Date set big, then Outer Banks map pin',
      typed: 'DECEMBER 17, 1903 · KILL DEVIL HILLS, N.C.',
    },
    {
      id: 2,
      take: 'T01 Cold Open',
      text: 'A machine of spruce and cloth leaves the sand.',
      spoken: 'A machine of spruce and cloth leaves the sand.',
      hero: 'First-flight archival print lands on board',
      typed: '',
    },
    {
      id: 3,
      take: 'T01 Cold Open',
      text: 'Twelve seconds. One hundred and twenty feet.',
      spoken: 'Twelve seconds. One hundred and twenty feet.',
      hero: 'Two counters roll up beneath the print',
      typed: '12 SECONDS · 120 FEET',
    },
    {
      id: 4,
      take: 'T01 Cold Open',
      text: 'The man who took this picture had never taken one before.',
      spoken: 'The man who took this picture had never taken one before.',
      hero: 'Red pen circle, name bar, film title reveal',
      typed: 'JOHN T. DANIELS · TWELVE SECONDS',
      gapAfter: 1.2,
    },
    {
      id: 5,
      take: 'T02 Dayton',
      text: 'Four years earlier, two brothers ran a bicycle shop in Dayton, Ohio.',
      spoken: 'Four years earlier, two brothers ran a bicycle shop in Dayton, Ohio.',
      hero: 'Red string pulls to Dayton cycle-shop print',
      typed: 'DAYTON, OHIO',
    },
    {
      id: 6,
      take: 'T02 Dayton',
      text: 'Wilbur and Orville Wright. Neither had a high school diploma.',
      spoken: 'Wilbur and Orville Wright. Neither had a high school diploma.',
      hero: 'Brothers portrait with archival name bar',
      typed: 'WILBUR & ORVILLE WRIGHT',
    },
    {
      id: 7,
      take: 'T02 Dayton',
      text: 'In 1899, Wilbur wrote to the Smithsonian for everything it had on flight.',
      spoken: 'In eighteen ninety-nine, Wilbur wrote to the Smithsonian for everything it had on flight.',
      hero: 'Smithsonian letter typeset as archival recreation',
      typed: 'DAYTON, OHIO · MAY 30, 1899',
    },
    {
      id: 8,
      take: 'T02 Dayton',
      text: 'I am an enthusiast, he wrote, but not a crank.',
      spoken: 'I am an enthusiast, he wrote, but not a crank.',
      hero: 'Yellow highlighter sweeps across the letter quote',
      typed: '',
    },
    {
      id: 9,
      take: 'T03 The Rival',
      text: 'The man in charge there, Samuel Langley, was building a flying machine of his own.',
      spoken: 'The man in charge there, Samuel Langley, was building a flying machine of his own.',
      hero: 'Red string links to Washington Potomac print',
      typed: 'SAMUEL P. LANGLEY',
    },
    {
      id: 10,
      take: 'T03 The Rival',
      text: 'The War Department gave him fifty thousand dollars.',
      spoken: 'The War Department gave him fifty thousand dollars.',
      hero: 'Counter rolls rapidly to $50,000',
      typed: '$50,000',
    },
    {
      id: 11,
      take: 'T03 The Rival',
      text: 'On October 7th, 1903, it launched from a houseboat on the Potomac, and dropped straight into the river.',
      spoken: 'On October seventh, nineteen oh three, it launched from a houseboat on the Potomac, and dropped straight into the river.',
      hero: 'FAILED verdict stamp slams onto houseboat print on "river"',
      typed: 'FAILED',
    },
    {
      id: 12,
      take: 'T03 The Rival',
      text: 'Two days later, The New York Times said a real flying machine might take one to ten million years.',
      spoken: 'Two days later, The New York Times said a real flying machine might take one to ten million years.',
      hero: 'Editorial recreation with highlighter on prediction',
      typed: 'THE NEW YORK TIMES · OCT. 9, 1903',
    },
    {
      id: 13,
      take: 'T03 The Rival',
      text: 'On December 8th, Langley tried again. Same river. Same result.',
      spoken: 'On December eighth, Langley tried again. Same river. Same result.',
      hero: 'Second FAILED AGAIN stamp slams beside the first',
      typed: 'FAILED AGAIN',
    },
    {
      id: 14,
      take: 'T04 Kitty Hawk',
      text: 'Nine days later, the Wright brothers were back on that beach.',
      spoken: 'Nine days later, the Wright brothers were back on that beach.',
      hero: 'Map route arcs from Dayton to Outer Banks',
      typed: '',
    },
    {
      id: 15,
      take: 'T04 Kitty Hawk',
      text: 'Their whole effort had cost less than a thousand dollars.',
      spoken: 'Their whole effort had cost less than a thousand dollars.',
      hero: 'Counter rolls to $1,000 against dunes print',
      typed: 'UNDER $1,000',
    },
    {
      id: 16,
      take: 'T04 Kitty Hawk',
      text: 'Orville flew first. By noon, Wilbur stayed up for fifty-nine seconds.',
      spoken: 'Orville flew first. By noon, Wilbur stayed up for fifty-nine seconds.',
      hero: '59 SECONDS counter beside the original 12',
      typed: '59 SECONDS',
    },
    {
      id: 17,
      take: 'T04 Kitty Hawk',
      text: 'They wired their father: Success. Four flights. Home for Christmas.',
      spoken: 'They wired their father. Success. Four flights. Home for Christmas.',
      hero: 'Telegram recreation with highlighter on Success',
      typed: '',
      gapAfter: 0.9,
    },
    {
      id: 18,
      take: 'T05 Close',
      text: 'The government spent fifty thousand dollars, and got a wreck in a river.',
      spoken: 'The government spent fifty thousand dollars, and got a wreck in a river.',
      hero: 'Camera whips across Langley cluster',
      typed: '',
    },
    {
      id: 19,
      take: 'T05 Close',
      text: 'Two bicycle mechanics spent less than a thousand, and got the sky.',
      spoken: 'Two bicycle mechanics spent less than a thousand, and got the sky.',
      hero: 'Final dramatic pull-back revealing the whole connected evidence wall',
      typed: '',
    },
  ]);

  const L = (id: number) => lines[id - 1].start;
  const W = (id: number, word: string) => wordTime(lines[id - 1], word);

  const items: BoardItem[] = [
    // Central archival US Eastern Seaboard map
    {
      id: 'us-map',
      type: 'map',
      x: 0,
      y: 0,
      w: 5800,
      h: 3800,
      tIn: 0,
      z: 0,
      regionLabel: 'United States · Eastern Seaboard, 1903',
      style: 'period',
      places: [
        { name: 'Kill Devil Hills, N.C.', x: 1180, y: 680, side: 'right', tIn: L(1) + 0.8 },
        { name: 'Dayton, Ohio', x: -1350, y: -120, side: 'left', tIn: L(5) + 0.4 },
        { name: 'Washington, D.C.', x: 520, y: -380, side: 'top', tIn: L(9) + 0.4 },
      ],
      routes: [
        {
          from: 'Dayton, Ohio',
          to: 'Kill Devil Hills, N.C.',
          tIn: L(14) + 0.15,
          dur: 1.5,
          bend: 280,
          color: PALETTE.WHITE,
        },
      ],
    },

    // CLUSTER 1: Cold Open (Right side near Kitty Hawk)
    {
      id: 'date-1903',
      type: 'bigText',
      x: 1550,
      y: 120,
      text: 'DECEMBER 17, 1903',
      size: 165,
      barColor: PALETTE.HILITE,
      barFull: true,
      color: PALETTE.INK,
      tIn: L(1),
      z: 10,
      hit: 0.5,
    },
    {
      id: 'p01-flight',
      type: 'print',
      x: 2250,
      y: 780,
      w: 1720,
      h: 1260,
      rot: -1.4,
      imageSrc: ARCHIVE_IMAGES.firstFlight,
      caption: 'KILL DEVIL HILLS, N.C. — DEC 17, 1903',
      label: 'Photo: John T. Daniels',
      labelT: W(4, 'picture'),
      grade: 'bw',
      tIn: L(2) + 0.1,
      z: 12,
    },
    {
      id: 'c-12sec',
      type: 'counter',
      x: 1750,
      y: 1660,
      value: 12,
      suffix: ' SEC',
      caption: 'First Flight Duration',
      size: 175,
      dur: 0.75,
      color: PALETTE.HILITE,
      tIn: L(3) + 0.05,
      z: 15,
    },
    {
      id: 'c-120ft',
      type: 'counter',
      x: 2740,
      y: 1660,
      value: 120,
      suffix: ' FT',
      caption: 'Distance Covered',
      size: 175,
      dur: 0.85,
      color: PALETTE.WHITE,
      tIn: W(3, 'hundred'),
      z: 15,
    },
    {
      id: 'pen-circle-flight',
      type: 'penMark',
      kind: 'ellipse',
      x: 2250,
      y: 780,
      w: 1920,
      h: 1460,
      rot: -1.2,
      dur: 0.75,
      color: PALETTE.RED,
      width: 18,
      tIn: L(4) + 0.15,
      z: 18,
    },
    {
      id: 'film-title',
      type: 'bigText',
      x: 2250,
      y: -260,
      text: 'TWELVE SECONDS',
      size: 230,
      color: PALETTE.WHITE,
      tIn: L(4) + 2.3,
      z: 20,
      hit: 0.7,
    },

    // Red string connecting Cold Open -> Dayton
    {
      id: 'str-kitty-dayton',
      type: 'stringLine',
      ax: 1390,
      ay: 740,
      bx: -2050,
      by: -150,
      tIn: L(5),
      dur: 0.95,
      persist: true,
      z: 11,
    },

    // CLUSTER 2: Dayton Bicycle Shop (Left side)
    {
      id: 'p02-shop',
      type: 'print',
      x: -2450,
      y: -150,
      w: 1540,
      h: 1120,
      rot: 1.8,
      imageSrc: ARCHIVE_IMAGES.cycleShop,
      caption: 'WRIGHT CYCLE CO. — 1127 WEST THIRD ST.',
      label: 'Dayton, Ohio · 1899',
      labelT: W(5, 'dayton'),
      grade: 'sepia',
      tIn: L(5) + 0.35,
      z: 12,
    },
    {
      id: 'p03-brothers',
      type: 'print',
      x: -2380,
      y: 1240,
      w: 1580,
      h: 1150,
      rot: -1.6,
      imageSrc: ARCHIVE_IMAGES.brothers,
      caption: 'WILBUR (1867–1912) & ORVILLE (1871–1948)',
      label: 'Wilbur & Orville Wright',
      labelT: L(6) + 0.15,
      grade: 'bw',
      tIn: L(6) + 0.05,
      z: 13,
    },
    {
      id: 'doc-smithsonian',
      type: 'paperDoc',
      x: -4120,
      y: 520,
      w: 1420,
      h: 1620,
      rot: -2.1,
      headerLines: [
        { text: 'DAYTON, OHIO · MAY 30, 1899', size: 32, bold: true },
        { text: 'Letter to the Smithsonian Institution', size: 42 },
      ],
      sentence:
        '“I am an enthusiast, but not a crank in the sense that I have some pet theories as to the proper construction of a flying machine.”',
      highlightT: W(8, 'enthusiast'),
      recreationNote: 'Archival Text Recreation · May 1899',
      tIn: L(7) + 0.15,
      z: 14,
    },

    // Red string connecting Smithsonian letter -> Washington / Langley
    {
      id: 'str-letter-langley',
      type: 'stringLine',
      ax: -3420,
      ay: -120,
      bx: -220,
      by: -1950,
      tIn: L(9),
      dur: 0.9,
      persist: true,
      z: 11,
    },

    // CLUSTER 3: The Rival — Samuel Langley (Top center-right)
    {
      id: 'p04-langley',
      type: 'print',
      x: 560,
      y: -2150,
      w: 1740,
      h: 1240,
      rot: 1.4,
      imageSrc: ARCHIVE_IMAGES.langley,
      caption: 'AERODROME A ON THE POTOMAC HOUSEBOAT — OCT 7, 1903',
      label: 'Samuel P. Langley',
      labelT: W(9, 'langley'),
      grade: 'bw',
      tIn: L(9) + 0.25,
      z: 12,
    },
    {
      id: 'c-50k',
      type: 'counter',
      x: -1150,
      y: -2180,
      value: 50000,
      prefix: '$',
      caption: 'War Department Grant',
      size: 210,
      dur: 0.95,
      color: PALETTE.HILITE,
      tIn: W(10, 'fifty'),
      z: 15,
    },
    {
      id: 'stamp-failed-1',
      type: 'stamp',
      x: 560,
      y: -2120,
      text: 'FAILED',
      size: 220,
      rot: -14,
      color: PALETTE.RED,
      shake: true,
      tIn: W(11, 'river') - 0.05,
      z: 22,
    },
    {
      id: 'doc-nyt',
      type: 'paperDoc',
      x: 2420,
      y: -2140,
      w: 1420,
      h: 1540,
      rot: 1.9,
      headerLines: [
        { text: 'THE NEW YORK TIMES', size: 46, bold: true },
        { text: 'OCTOBER 9, 1903 · EDITORIAL', size: 30 },
      ],
      sentence:
        '“The flying machine which will really fly might be evolved by the combined and continuous efforts of mathematicians in from one million to ten million years.”',
      highlightT: W(12, 'million'),
      recreationNote: 'Archival Editorial Recreation · Oct 9, 1903',
      tIn: L(12) + 0.15,
      z: 14,
    },
    {
      id: 'stamp-failed-2',
      type: 'stamp',
      x: 780,
      y: -1750,
      text: 'FAILED AGAIN',
      size: 165,
      rot: 9,
      color: PALETTE.RED,
      shake: true,
      tIn: W(13, 'same'),
      z: 23,
    },

    // CLUSTER 4: Return to Kitty Hawk (Bottom center)
    {
      id: 'p05-dunes',
      type: 'print',
      x: -220,
      y: 2380,
      w: 1780,
      h: 1020,
      rot: -1.1,
      imageSrc: ARCHIVE_IMAGES.dunes,
      caption: 'KITTY HAWK CAMP SHED — DECEMBER 1903',
      label: 'Under $1,000 Total Cost',
      labelT: W(15, 'thousand'),
      grade: 'sepia',
      tIn: L(15) + 0.1,
      z: 12,
    },
    {
      id: 'c-1000',
      type: 'counter',
      x: -1620,
      y: 2480,
      value: 1000,
      prefix: '< $',
      caption: 'Wright Total Budget',
      size: 185,
      dur: 0.85,
      color: PALETTE.HILITE,
      tIn: W(15, 'cost'),
      z: 16,
    },
    {
      id: 'c-59sec',
      type: 'counter',
      x: 1580,
      y: 2420,
      value: 59,
      suffix: ' SEC',
      caption: 'Flight #4 · 852 Feet',
      size: 205,
      dur: 0.9,
      color: PALETTE.HILITE,
      tIn: W(16, 'fifty'),
      z: 16,
    },
    {
      id: 'doc-telegram',
      type: 'paperDoc',
      x: 3250,
      y: 2360,
      w: 1380,
      h: 1260,
      rot: 1.5,
      headerLines: [
        { text: 'WESTERN UNION TELEGRAPH', size: 38, bold: true },
        { text: 'KITTY HAWK, N.C. · DEC 17, 1903', size: 28 },
      ],
      sentence:
        '“Success four flights Thursday morning all against twenty one mile wind started from level with engine power alone. Home Christmas.”',
      highlightT: W(17, 'success'),
      recreationNote: 'Archival Telegram Recreation · Dec 17, 1903',
      tIn: L(17) + 0.12,
      z: 15,
    },
  ];

  // Choreographed Camera & Spotlight Shots (mirroring film.shot() in scene.py)
  const shots: { t: number; x: number; y: number; zoom: number; rot: number; rad: number; dim: number }[] = [
    { t: 0, x: 1400, y: 220, zoom: 1.05, rot: -0.8, rad: 1250, dim: 0.58 },
    { t: L(1) + 1.8, x: 1350, y: 460, zoom: 0.95, rot: -0.4, rad: 1350, dim: 0.52 },
    { t: L(2) + 0.45, x: 2250, y: 780, zoom: 1.15, rot: -1.2, rad: 1200, dim: 0.62 },
    { t: L(3) + 0.4, x: 2250, y: 1250, zoom: 0.92, rot: -0.6, rad: 1450, dim: 0.55 },
    { t: L(4) + 0.5, x: 2250, y: 720, zoom: 0.98, rot: -1.0, rad: 1380, dim: 0.58 },
    { t: L(4) + 2.5, x: 2250, y: 160, zoom: 0.82, rot: 0.0, rad: 1750, dim: 0.46 },
    // Whip to Dayton
    { t: L(5) + 0.9, x: -2420, y: -120, zoom: 1.08, rot: 1.4, rad: 1250, dim: 0.6 },
    { t: L(6) + 0.45, x: -2380, y: 1220, zoom: 1.12, rot: -1.3, rad: 1250, dim: 0.62 },
    { t: L(7) + 0.5, x: -4120, y: 480, zoom: 1.05, rot: -1.6, rad: 1200, dim: 0.64 },
    { t: L(8) + 0.4, x: -4120, y: 580, zoom: 1.32, rot: -1.9, rad: 960, dim: 0.68 },
    // Whip to Langley
    { t: L(9) + 0.7, x: 560, y: -2140, zoom: 1.02, rot: 1.1, rad: 1350, dim: 0.58 },
    { t: L(10) + 0.45, x: -720, y: -2160, zoom: 0.95, rot: 0.6, rad: 1450, dim: 0.56 },
    { t: L(11) + 0.45, x: 560, y: -2140, zoom: 1.18, rot: 1.3, rad: 1200, dim: 0.62 },
    { t: L(12) + 0.5, x: 2420, y: -2140, zoom: 1.08, rot: 1.5, rad: 1180, dim: 0.64 },
    { t: L(13) + 0.45, x: 640, y: -1950, zoom: 1.14, rot: 0.9, rad: 1250, dim: 0.62 },
    // Map Route back to Kitty Hawk
    { t: L(14) + 0.35, x: -120, y: 220, zoom: 0.62, rot: -0.3, rad: 2400, dim: 0.35 },
    { t: L(15) + 0.5, x: -620, y: 2400, zoom: 0.94, rot: -0.9, rad: 1550, dim: 0.58 },
    { t: L(16) + 0.45, x: 1580, y: 2420, zoom: 1.12, rot: -0.4, rad: 1250, dim: 0.62 },
    { t: L(17) + 0.45, x: 3250, y: 2360, zoom: 1.16, rot: 1.2, rad: 1180, dim: 0.65 },
    // Close: contrast Langley vs Full Wall Pull-Back
    { t: L(18) + 0.55, x: 520, y: -2060, zoom: 0.88, rot: 0.8, rad: 1650, dim: 0.52 },
    { t: L(19) + 0.6, x: 180, y: 180, zoom: 0.36, rot: 0, rad: 4800, dim: 0.22 },
    { t: duration, x: 180, y: 180, zoom: 0.32, rot: 0, rad: 5400, dim: 0.18 },
  ];

  const cameraKeys: CameraKey[] = shots.map((s) => ({
    t: s.t,
    x: s.x,
    y: s.y,
    zoom: s.zoom,
    rot: s.rot,
  }));

  const focusKeys: FocusKey[] = shots.map((s) => ({
    t: s.t,
    x: s.x,
    y: s.y,
    radius: s.rad,
    strength: s.dim,
  }));

  const shakes: ShakeEvent[] = [
    { t: W(11, 'river') - 0.02, amp: 46, dur: 0.35 },
    { t: W(13, 'same') + 0.03, amp: 52, dur: 0.38 },
  ];

  const cues: SfxCue[] = [
    { kind: 'impact', t: L(1), gain: 0.65 },
    { kind: 'pop', t: L(2) + 0.1, gain: 0.7 },
    { kind: 'ticks', t: L(3) + 0.05, gain: 0.55, dur: 0.75 },
    { kind: 'ticks', t: W(3, 'hundred'), gain: 0.55, dur: 0.85 },
    { kind: 'pencil', t: L(4) + 0.15, gain: 0.6, dur: 0.75 },
    { kind: 'boom', t: L(4) + 2.3, gain: 0.8 },
    { kind: 'whoosh', t: L(5), gain: 0.6, dur: 0.85 },
    { kind: 'pop', t: L(5) + 0.35, gain: 0.65 },
    { kind: 'pop', t: L(6) + 0.05, gain: 0.65 },
    { kind: 'slide', t: L(7) + 0.15, gain: 0.55 },
    { kind: 'marker', t: W(8, 'enthusiast'), gain: 0.65, dur: 0.65 },
    { kind: 'whoosh', t: L(9), gain: 0.65, dur: 0.8 },
    { kind: 'pop', t: L(9) + 0.25, gain: 0.65 },
    { kind: 'ticks', t: W(10, 'fifty'), gain: 0.6, dur: 0.95 },
    { kind: 'stamp', t: W(11, 'river') - 0.05, gain: 0.95 },
    { kind: 'slide', t: L(12) + 0.15, gain: 0.55 },
    { kind: 'marker', t: W(12, 'million'), gain: 0.65, dur: 0.65 },
    { kind: 'stamp', t: W(13, 'same'), gain: 0.95 },
    { kind: 'whoosh', t: L(14) + 0.15, gain: 0.65, dur: 1.1 },
    { kind: 'pop', t: L(15) + 0.1, gain: 0.65 },
    { kind: 'ticks', t: W(15, 'cost'), gain: 0.55, dur: 0.85 },
    { kind: 'ticks', t: W(16, 'fifty'), gain: 0.6, dur: 0.9 },
    { kind: 'slide', t: L(17) + 0.12, gain: 0.55 },
    { kind: 'marker', t: W(17, 'success'), gain: 0.65, dur: 0.6 },
    { kind: 'whoosh', t: L(18), gain: 0.6, dur: 0.7 },
    { kind: 'riser', t: L(19) - 0.6, gain: 0.55, dur: 1.0 },
    { kind: 'boom', t: L(19) + 0.45, gain: 0.75 },
  ];

  return {
    id: 'wright-flyer',
    title: 'Twelve Seconds',
    subtitle: 'The Wright Brothers, Samuel Langley, and the $50,000 race for flight',
    category: 'Historical Documentary',
    language: 'en',
    aspectRatio: '16:9',
    look: 'wall',
    bgmMood: 'documentary',
    captionStyle: 'documentary',
    duration,
    fps: 30,
    lines,
    factNotes: [
      'Dec 17, 1903, Kill Devil Hills near Kitty Hawk: first flight 12s, 120 ft, Orville at the controls; fourth flight (Wilbur) 59s, 852 ft.',
      'John T. Daniels of the Kill Devil Hills lifesaving station squeezed the camera bulb; he had never taken a photograph before.',
      'Neither brother received a high school diploma.',
      'Wilbur’s letter to the Smithsonian is dated May 30, 1899: “I am an enthusiast, but not a crank...”',
      'War Department Board of Ordnance granted Samuel Langley $50,000 for Aerodrome A, which crashed into the Potomac on Oct 7 and Dec 8, 1903.',
      'Wright brothers’ total expenses 1900–1903 including travel were just under $1,000.',
    ],
    items,
    cameraKeys,
    focusKeys,
    shakes,
    cues,
    roomTone: [[0, duration]],
  };
}

export function createCoffeeExplainerProject(): FilmProject {
  const { lines, duration } = computeTimings([
    {
      id: 1,
      take: 'T01 Open',
      text: 'Every cup of coffee starts as a cherry.',
      spoken: 'Every cup of coffee starts as a cherry.',
      hero: 'Title set clean and bold on seamless studio backdrop',
      typed: 'FROM CHERRY TO CUP',
      gapAfter: 0.75,
    },
    {
      id: 2,
      take: 'T02 Journey',
      text: 'It grows on a shrub, in a band around the equator called the Coffee Belt.',
      spoken: 'It grows on a shrub, in a band around the equator called the Coffee Belt.',
      hero: 'Card 01 GROW rises into place',
      typed: 'GROW',
    },
    {
      id: 3,
      take: 'T02 Journey',
      text: 'Pickers take the ripe cherries, and the fruit is washed or dried away.',
      spoken: 'Pickers take the ripe cherries, and the fruit is washed or dried away.',
      hero: 'Arrow sweeps into Card 02 PICK',
      typed: 'PICK',
    },
    {
      id: 4,
      take: 'T02 Journey',
      text: 'The green seed inside is roasted at around 200 degrees.',
      spoken: 'The green seed inside is roasted at around two hundred degrees.',
      hero: 'Card 03 ROAST with rolling 200°C temperature counter',
      typed: 'ROAST · 200°C',
    },
    {
      id: 5,
      take: 'T02 Journey',
      text: 'Then it is ground, brewed, and poured.',
      spoken: 'Then it is ground, brewed, and poured.',
      hero: 'Card 04 BREW completes the chain',
      typed: 'BREW',
    },
    {
      id: 6,
      take: 'T03 Close',
      text: 'Months of work, for a few minutes in a cup.',
      spoken: 'Months of work, for a few minutes in a cup.',
      hero: 'Pull back to show all four stages as one composed board',
      typed: '',
    },
  ]);

  const L = (id: number) => lines[id - 1].start;
  const W = (id: number, word: string) => wordTime(lines[id - 1], word);

  const items: BoardItem[] = [
    {
      id: 'coffee-title',
      type: 'bigText',
      x: 0,
      y: -760,
      text: 'FROM CHERRY TO CUP',
      size: 200,
      color: '#18181B',
      barColor: '#FDE68A',
      barFull: false,
      tIn: L(1),
      z: 10,
    },
    {
      id: 'card-grow',
      type: 'card',
      x: -2100,
      y: 220,
      w: 1120,
      h: 760,
      kicker: 'Stage 01',
      title: 'GROW',
      lines: ['High-altitude Coffea shrubs', 'Across the tropical Coffee Belt'],
      accent: '#15803D',
      tIn: L(2) + 0.1,
      z: 10,
    },
    {
      id: 'arrow-1',
      type: 'penMark',
      kind: 'arrow',
      x: -1400,
      y: 220,
      w: 220,
      h: 80,
      dur: 0.45,
      color: '#71717A',
      width: 12,
      tIn: L(3) - 0.1,
      z: 9,
    },
    {
      id: 'card-pick',
      type: 'card',
      x: -700,
      y: 220,
      w: 1120,
      h: 760,
      kicker: 'Stage 02',
      title: 'PICK',
      lines: ['Hand-harvested ripe cherries', 'Washed or sun-dried to the seed'],
      accent: '#B91C1C',
      tIn: L(3) + 0.1,
      z: 10,
    },
    {
      id: 'arrow-2',
      type: 'penMark',
      kind: 'arrow',
      x: 0,
      y: 220,
      w: 220,
      h: 80,
      dur: 0.45,
      color: '#71717A',
      width: 12,
      tIn: L(4) - 0.1,
      z: 9,
    },
    {
      id: 'card-roast',
      type: 'card',
      x: 700,
      y: 220,
      w: 1120,
      h: 760,
      kicker: 'Stage 03',
      title: 'ROAST',
      lines: ['Maillard caramelization', 'Unlocks aromatic oils'],
      accent: '#B45309',
      tIn: L(4) + 0.1,
      z: 10,
    },
    {
      id: 'counter-200c',
      type: 'counter',
      x: 700,
      y: 860,
      value: 200,
      suffix: '°C',
      caption: 'Drum Roast Temperature',
      size: 165,
      dur: 0.9,
      color: '#B45309',
      tIn: W(4, 'two'),
      z: 14,
    },
    {
      id: 'arrow-3',
      type: 'penMark',
      kind: 'arrow',
      x: 1400,
      y: 220,
      w: 220,
      h: 80,
      dur: 0.45,
      color: '#71717A',
      width: 12,
      tIn: L(5) - 0.1,
      z: 9,
    },
    {
      id: 'card-brew',
      type: 'card',
      x: 2100,
      y: 220,
      w: 1120,
      h: 760,
      kicker: 'Stage 04',
      title: 'BREW',
      lines: ['Precision grind & extraction', 'Months of work in one cup'],
      accent: '#18181B',
      tIn: L(5) + 0.1,
      z: 10,
    },
  ];

  const shots = [
    { t: 0, x: 0, y: -760, zoom: 1.05, rot: 0, rad: 1600, dim: 0.25 },
    { t: L(2) + 0.35, x: -2100, y: 220, zoom: 1.25, rot: -0.4, rad: 1200, dim: 0.34 },
    { t: L(3) + 0.35, x: -700, y: 220, zoom: 1.25, rot: 0.3, rad: 1200, dim: 0.34 },
    { t: L(4) + 0.35, x: 700, y: 360, zoom: 1.15, rot: -0.3, rad: 1350, dim: 0.34 },
    { t: L(5) + 0.35, x: 2100, y: 220, zoom: 1.25, rot: 0.4, rad: 1200, dim: 0.34 },
    { t: L(6) + 0.4, x: 0, y: -80, zoom: 0.58, rot: 0, rad: 4200, dim: 0.12 },
    { t: duration, x: 0, y: -80, zoom: 0.54, rot: 0, rad: 4600, dim: 0.1 },
  ];

  return {
    id: 'coffee-explainer',
    title: 'From Cherry to Cup',
    subtitle: 'Clean studio explainer template from cinematic-skill/assets/template',
    category: 'Brand Explainer',
    language: 'en',
    aspectRatio: '16:9',
    look: 'studio',
    bgmMood: 'upbeat',
    captionStyle: 'minimal',
    duration,
    fps: 30,
    lines,
    factNotes: [
      'Shipped starter template from cinematic-skill/assets/template/script.json.',
      'Coffee grows primarily between the Tropics of Cancer and Capricorn (the Coffee Belt).',
      'First crack during roasting typically occurs around 196–205°C.',
    ],
    items,
    cameraKeys: shots.map(({ t, x, y, zoom, rot }) => ({ t, x, y, zoom, rot })),
    focusKeys: shots.map(({ t, x, y, rad, dim }) => ({
      t,
      x,
      y,
      radius: rad,
      strength: dim,
    })),
    shakes: [],
    cues: [
      { kind: 'impact', t: L(1), gain: 0.45 },
      { kind: 'pop', t: L(2) + 0.1, gain: 0.6 },
      { kind: 'pencil', t: L(3) - 0.1, gain: 0.45, dur: 0.45 },
      { kind: 'pop', t: L(3) + 0.1, gain: 0.6 },
      { kind: 'pencil', t: L(4) - 0.1, gain: 0.45, dur: 0.45 },
      { kind: 'pop', t: L(4) + 0.1, gain: 0.6 },
      { kind: 'ticks', t: W(4, 'two'), gain: 0.55, dur: 0.9 },
      { kind: 'pencil', t: L(5) - 0.1, gain: 0.45, dur: 0.45 },
      { kind: 'pop', t: L(5) + 0.1, gain: 0.6 },
      { kind: 'whoosh', t: L(6), gain: 0.5, dur: 0.8 },
    ],
    roomTone: [[0, duration]],
  };
}

export interface GeneratedBeatBlueprint {
  take: string;
  narrativeRole?: string;
  shotType?: string;
  emotionalBeat?: string;
  facialExpression?: string;
  motionDirection?: string;
  text: string;
  spoken: string;
  hero: string;
  typed: string;
  visualType: 'bigText' | 'card' | 'paperDoc' | 'counter' | 'stamp' | 'print';
  visualIntent?: 'real-photo' | 'cinematic-scene' | 'crayon-sketch';
  imageSearchQuery?: string;
  curiosityVisualQuery?: string;
  imagePrompt?: string;
  headline?: string;
  sublines?: string[];
  quote?: string;
  docHeader?: string;
  counterValue?: number;
  counterPrefix?: string;
  counterSuffix?: string;
  stampText?: string;
}

export interface GeneratedFilmPayload {
  title: string;
  subtitle: string;
  category: string;
  language?: string;
  look: LookId;
  bgmMood?: BgmMood;
  targetDuration?: TargetDurationSec;
  visualBible?: FilmVisualBible;
  characterDesign?: CharacterDesignSpec;
  factNotes: string[];
  beats: GeneratedBeatBlueprint[];
}

export interface BeatAudioResult {
  audioUrl?: string;
  duration?: number;
}

export interface BeatVisualResult {
  imageDataUrl?: string;
  videoUrl?: string;
  credit?: string;
  alternatives?: VisualAlternative[];
}

export interface BuildBlueprintOptions {
  uploadedImages?: string[];
  aspectRatio?: AspectRatio;
  beatAudio?: BeatAudioResult[];
  beatVisuals?: BeatVisualResult[];
  characterSheetUrl?: string;
  veoBudgetMode?: VeoBudgetMode;
}

/**
 * Audio-first choreographer: locks every beat, item entrance, counter roll, stamp slam,
 * camera spline keyframe, spotlight key, and SFX cue directly to the REAL synthesized
 * voiceover durations and topic-matched visuals, supporting both 16:9 and 9:16 Reels/Shorts.
 */
export function buildProjectFromBlueprint(
  payload: GeneratedFilmPayload,
  options: BuildBlueprintOptions | string[] = {}
): FilmProject {
  const opts: BuildBlueprintOptions = Array.isArray(options)
    ? { uploadedImages: options }
    : options;

  const aspectRatio: AspectRatio = opts.aspectRatio || '16:9';
  const isPortrait = aspectRatio === '9:16';
  const uploadedImages = opts.uploadedImages || [];
  const beatAudio = opts.beatAudio || [];
  const beatVisuals = opts.beatVisuals || [];

  // Compute audio-first timeline! Real trimmed audio durations take strict priority over word estimates.
  let cursor = 0.25;
  const lines: ScriptLine[] = payload.beats.map((b, idx) => {
    const audio = beatAudio[idx];
    const visual = beatVisuals[idx];
    const words = (b.spoken || b.text).trim().split(/\s+/).filter(Boolean).length;
    const estDur = Math.max(2.1, words / 2.55);
    const dur =
      audio?.duration && audio.duration >= 0.35
        ? Number(audio.duration.toFixed(2))
        : Number(estDur.toFixed(2));
    const start = Number(cursor.toFixed(2));
    const end = Number((cursor + dur).toFixed(2));
    const gapAfter = idx === payload.beats.length - 1 ? 0.15 : 0.18;
    cursor = end + gapAfter;
    const isCinemaMovie = payload.look === 'cinema';
    const visualItemId = isCinemaMovie
      ? `gen-item-${idx}`
      : b.visualType === 'counter' || b.visualType === 'bigText'
      ? `gen-item-photo-${idx}`
      : b.visualType === 'stamp'
      ? `gen-item-bg-${idx}`
      : `gen-item-${idx}`;
    return {
      id: idx + 1,
      take: b.take || `Act ${Math.floor(idx / 3) + 1}`,
      text: b.text,
      spoken: b.spoken || b.text,
      hero: b.hero || b.visualType,
      typed: b.typed || b.headline || '',
      start,
      end,
      gapAfter,
      ...(audio?.audioUrl ? { audioUrl: audio.audioUrl } : {}),
      ...(visual?.videoUrl ? { videoUrl: visual.videoUrl } : {}),
      ...(b.facialExpression ? { facialExpression: b.facialExpression } : {}),
      ...(b.motionDirection ? { motionDirection: b.motionDirection } : {}),
      ...(b.visualIntent ? { visualIntent: b.visualIntent } : {}),
      ...(visual?.alternatives?.length ? { visualAlternatives: visual.alternatives } : {}),
      visualItemId,
    };
  });
  const duration = Number((cursor + 0.9).toFixed(2));

  const items: BoardItem[] = [];
  const cameraKeys: CameraKey[] = [];
  const focusKeys: FocusKey[] = [];
  const shakes: ShakeEvent[] = [];
  const cues: SfxCue[] = [];

  const cols = isPortrait
    ? payload.beats.length > 10
      ? 3
      : 2
    : Math.min(5, Math.max(2, Math.ceil(Math.sqrt(payload.beats.length))));
  const totalRows = Math.ceil(payload.beats.length / cols);
  const spacingX = isPortrait ? 2150 : 2500;
  const spacingY = isPortrait ? 2550 : 1850;
  const positions: { x: number; y: number }[] = [];

  payload.beats.forEach((_, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = (col - (cols - 1) / 2) * spacingX + (row % 2 === 1 ? 180 : -120);
    const y = (row - (totalRows - 1) / 2) * spacingY;
    positions.push({ x, y });
  });

  const isCrayon = payload.look === 'crayon';
  const isCinemaMovie = payload.look === 'cinema';
  const isDark = payload.look !== 'studio' && payload.look !== 'paper' && !isCrayon;
  let uploadIdx = 0;
  const credits: string[] = [];

  // FULL-BLEED CINEMA MOVIE MODE: theatrical sequence of moving Veo clips & character-locked shots with zero text overlap!
  if (isCinemaMovie) {
    const frameW = isPortrait ? 2160 : 3840;
    const frameH = isPortrait ? 3840 : 2160;

    payload.beats.forEach((beat, idx) => {
      const line = lines[idx];
      const visual = beatVisuals[idx];
      if (visual?.credit) {
        credits.push(`Beat ${idx + 1}: ${visual.credit}`);
      }
      const beatImageSrc =
        visual?.imageDataUrl ||
        (uploadedImages.length > 0 ? uploadedImages[uploadIdx++ % uploadedImages.length] : '');

      const tIn = idx === 0 ? 0 : Math.max(0, Number((line.start - 0.08).toFixed(2)));
      const tOut =
        idx === payload.beats.length - 1
          ? duration
          : Number((line.end + 0.16).toFixed(2));

      items.push({
        id: `gen-item-${idx}`,
        type: 'print',
        x: 0,
        y: 0,
        w: frameW,
        h: frameH,
        rot: 0,
        imageSrc: beatImageSrc,
        videoSrc: visual?.videoUrl,
        fullBleed: true,
        pin: false,
        grade: 'natural',
        tIn,
        tOut,
        z: 10 + idx,
      });

      if (idx > 0) {
        cues.push({
          kind: 'whoosh',
          t: Math.max(0.05, line.start - 0.12),
          gain: 0.28,
          dur: 0.35,
        });
      }

      cameraKeys.push({
        t: idx === 0 ? 0 : line.start,
        x: 0,
        y: 0,
        zoom: 1.0,
        rot: 0,
      });
      if (line.end - line.start > 2.4) {
        cameraKeys.push({
          t: Number((line.end - 0.15).toFixed(2)),
          x: 0,
          y: 0,
          zoom: visual?.videoUrl ? 1.01 : 1.04,
          rot: 0,
        });
      }
      focusKeys.push({
        t: idx === 0 ? 0 : line.start,
        x: 0,
        y: 0,
        radius: 5200,
        strength: 0.02,
      });
    });

    cameraKeys.push({ t: duration, x: 0, y: 0, zoom: 1.02, rot: 0 });
    focusKeys.push({ t: duration, x: 0, y: 0, radius: 5200, strength: 0.02 });

    return {
      id: `custom-${Date.now()}`,
      title: payload.title,
      subtitle: payload.subtitle,
      category: payload.category,
      language: payload.language || 'ml',
      aspectRatio,
      look: 'cinema',
      bgmMood: payload.bgmMood || 'epic',
      targetDuration: payload.targetDuration,
      visualBible: payload.visualBible,
      characterDesign: payload.characterDesign,
      characterSheetUrl: opts.characterSheetUrl,
      veoBudgetMode: opts.veoBudgetMode,
      captionStyle: 'documentary',
      duration,
      fps: 30,
      lines,
      factNotes: [...(payload.factNotes || []), ...credits],
      items,
      cameraKeys,
      focusKeys,
      shakes,
      cues,
      roomTone: [[0, duration]],
    };
  }

  // Title banner at top of board
  const topY = Math.min(...positions.map((p) => p.y)) - (isPortrait ? 1280 : 980);
  items.push({
    id: 'gen-main-title',
    type: 'bigText',
    x: 0,
    y: topY,
    text: payload.title.toUpperCase(),
    size: isPortrait ? 140 : 175,
    color: isDark ? PALETTE.WHITE : '#18181B',
    barColor: isDark ? PALETTE.HILITE : '#FDE68A',
    barFull: isDark,
    tIn: 0.1,
    z: 18,
  });

  payload.beats.forEach((beat, idx) => {
    const line = lines[idx];
    const pos = positions[idx];
    const rot = ((idx % 3) - 1) * (isPortrait ? 0.9 : 1.35);
    const visual = beatVisuals[idx];
    if (visual?.credit) {
      credits.push(`Beat ${idx + 1}: ${visual.credit}`);
    }

    if (idx > 0) {
      const prev = positions[idx - 1];
      if (payload.look === 'wall' || payload.look === 'slate' || payload.look === 'charcoal') {
        items.push({
          id: `gen-str-${idx}`,
          type: 'stringLine',
          ax: prev.x,
          ay: prev.y,
          bx: pos.x,
          by: pos.y,
          tIn: Math.max(0.05, line.start - 0.18),
          dur: 0.6,
          persist: true,
          z: 5,
        });
      } else if (isCrayon) {
        const dx = pos.x - prev.x;
        const dy = pos.y - prev.y;
        const dist = Math.hypot(dx, dy);
        const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        items.push({
          id: `gen-arrow-${idx}`,
          type: 'penMark',
          kind: 'arrow',
          x: (prev.x + pos.x) / 2,
          y: (prev.y + pos.y) / 2,
          w: Math.max(260, dist * 0.42),
          h: 80,
          rot: angle,
          color: '#EF4444',
          width: 14,
          tIn: Math.max(0.05, line.start - 0.16),
          dur: 0.42,
          z: 6,
        });
      }
      cues.push({
        kind: isCrayon ? 'pencil' : 'whoosh',
        t: Math.max(0.05, line.start - 0.15),
        gain: isCrayon ? 0.55 : 0.48,
        dur: 0.45,
      });
    }

    // Pick matched image: beat's own fetched Wikimedia/Gemini visual -> user uploaded photo -> none (never unrelated Wright Flyer!)
    const beatImageSrc =
      visual?.imageDataUrl ||
      (uploadedImages.length > 0 ? uploadedImages[uploadIdx++ % uploadedImages.length] : '');

    const kind = beat.visualType;
    if (kind === 'print' || (beatImageSrc && kind === 'bigText' && idx > 0)) {
      if (beatImageSrc) {
        items.push({
          id: `gen-item-${idx}`,
          type: 'print',
          x: pos.x,
          y: pos.y,
          w: isPortrait ? 1320 : 1560,
          h: isPortrait ? 1480 : 1100,
          rot,
          imageSrc: beatImageSrc,
          ...(visual?.videoUrl ? { videoSrc: visual.videoUrl } : {}),
          caption: (beat.typed || beat.take).toUpperCase(),
          label: beat.headline || beat.take,
          labelT: line.start + 0.35,
          grade: payload.look === 'wall' ? 'sepia' : 'natural',
          tIn: line.start + 0.04,
          z: 12,
        });
        cues.push({ kind: 'pop', t: line.start + 0.04, gain: 0.65 });
      } else {
        items.push({
          id: `gen-item-${idx}`,
          type: 'card',
          x: pos.x,
          y: pos.y,
          w: isPortrait ? 1360 : 1440,
          h: isPortrait ? 1040 : 900,
          rot: rot * 0.4,
          kicker: beat.take,
          title: (beat.headline || beat.typed || `Beat ${idx + 1}`).toUpperCase(),
          lines: beat.sublines?.length ? beat.sublines.slice(0, 3) : [beat.text],
          accent: isDark ? PALETTE.HILITE : '#B45309',
          tIn: line.start + 0.04,
          z: 12,
        });
        cues.push({ kind: 'pop', t: line.start + 0.04, gain: 0.6 });
      }
    } else if (kind === 'paperDoc') {
      items.push({
        id: `gen-item-${idx}`,
        type: 'paperDoc',
        x: pos.x,
        y: pos.y,
        w: isPortrait ? 1340 : 1420,
        h: isPortrait ? 1620 : 1460,
        rot,
        headerLines: [
          { text: (beat.docHeader || beat.take).toUpperCase(), size: 32, bold: true },
          { text: beat.headline || payload.title, size: 38 },
        ],
        sentence: `“${beat.quote || beat.text}”`,
        highlightT: line.start + (line.end - line.start) * 0.32,
        recreationNote: 'Archival Document Recreation',
        tIn: line.start + 0.04,
        z: 12,
      });
      cues.push({ kind: 'slide', t: line.start + 0.04, gain: 0.55 });
      cues.push({
        kind: 'marker',
        t: line.start + (line.end - line.start) * 0.32,
        gain: 0.62,
        dur: 0.6,
      });
    } else if (kind === 'counter' && beat.counterValue !== undefined) {
      if (beatImageSrc) {
        items.push({
          id: `gen-item-photo-${idx}`,
          type: 'print',
          x: pos.x,
          y: pos.y - (isPortrait ? 300 : 160),
          w: isPortrait ? 1240 : 1420,
          h: isPortrait ? 1020 : 900,
          rot: rot * 0.6,
          imageSrc: beatImageSrc,
          caption: (beat.take || '').toUpperCase(),
          grade: payload.look === 'wall' ? 'bw' : 'natural',
          tIn: line.start + 0.04,
          z: 10,
        });
      } else {
        items.push({
          id: `gen-item-card-${idx}`,
          type: 'card',
          x: pos.x,
          y: pos.y - 160,
          w: isPortrait ? 1320 : 1380,
          h: 820,
          rot: rot * 0.4,
          kicker: beat.take,
          title: beat.headline || 'KEY METRIC',
          lines: beat.sublines?.slice(0, 2) || [beat.text],
          accent: isDark ? PALETTE.HILITE : '#B45309',
          tIn: line.start + 0.04,
          z: 10,
        });
      }
      items.push({
        id: `gen-item-${idx}`,
        type: 'counter',
        x: pos.x,
        y: pos.y + (isPortrait ? 580 : 480),
        value: beat.counterValue,
        prefix: beat.counterPrefix || '',
        suffix: beat.counterSuffix || '',
        caption: beat.typed || beat.headline || '',
        size: isPortrait ? 175 : 195,
        dur: 0.9,
        color: isDark ? PALETTE.HILITE : '#B45309',
        tIn: line.start + 0.25,
        z: 15,
      });
      cues.push({ kind: 'pop', t: line.start + 0.04, gain: 0.55 });
      cues.push({ kind: 'ticks', t: line.start + 0.25, gain: 0.6, dur: 0.9 });
    } else if (kind === 'stamp') {
      if (beatImageSrc) {
        items.push({
          id: `gen-item-bg-${idx}`,
          type: 'print',
          x: pos.x,
          y: pos.y,
          w: isPortrait ? 1300 : 1520,
          h: isPortrait ? 1420 : 1040,
          rot: rot * 0.7,
          imageSrc: beatImageSrc,
          label: beat.headline || beat.take,
          labelT: line.start + 0.18,
          grade: 'bw',
          tIn: line.start + 0.04,
          z: 11,
        });
      } else {
        items.push({
          id: `gen-item-bg-${idx}`,
          type: 'card',
          x: pos.x,
          y: pos.y,
          w: isPortrait ? 1360 : 1440,
          h: isPortrait ? 1020 : 920,
          rot: rot * 0.5,
          kicker: beat.take,
          title: beat.headline || 'VERDICT',
          lines: beat.sublines?.slice(0, 2) || [beat.text],
          accent: PALETTE.RED,
          tIn: line.start + 0.04,
          z: 11,
        });
      }
      const slamT = line.start + (line.end - line.start) * 0.45;
      items.push({
        id: `gen-item-${idx}`,
        type: 'stamp',
        x: pos.x + 40,
        y: pos.y + 40,
        text: (beat.stampText || beat.typed || 'VERIFIED').toUpperCase(),
        size: isPortrait ? 165 : 185,
        rot: -11,
        color: PALETTE.RED,
        shake: true,
        tIn: slamT,
        z: 22,
      });
      shakes.push({ t: slamT, amp: 46, dur: 0.34 });
      cues.push({ kind: 'pop', t: line.start + 0.04, gain: 0.5 });
      cues.push({ kind: 'stamp', t: slamT, gain: 0.92 });
    } else if (kind === 'bigText') {
      if (beatImageSrc) {
        items.push({
          id: `gen-item-photo-${idx}`,
          type: 'print',
          x: pos.x,
          y: pos.y + (isPortrait ? 240 : 160),
          w: isPortrait ? 1260 : 1480,
          h: isPortrait ? 1120 : 960,
          rot: rot * 0.6,
          imageSrc: beatImageSrc,
          grade: payload.look === 'wall' ? 'sepia' : 'natural',
          tIn: line.start + 0.12,
          z: 11,
        });
      }
      items.push({
        id: `gen-item-${idx}`,
        type: 'bigText',
        x: pos.x,
        y: beatImageSrc ? pos.y - (isPortrait ? 720 : 560) : pos.y,
        text: (beat.headline || beat.typed || beat.take).toUpperCase(),
        size: isPortrait ? 128 : 155,
        color: isDark ? PALETTE.WHITE : '#18181B',
        barColor: isDark ? PALETTE.HILITE : '#FDE68A',
        barFull: idx === 0 && isDark,
        tIn: line.start + 0.04,
        z: 14,
      });
      cues.push({ kind: idx === 0 ? 'boom' : 'impact', t: line.start + 0.04, gain: 0.7 });
    } else {
      items.push({
        id: `gen-item-${idx}`,
        type: 'card',
        x: pos.x,
        y: pos.y,
        w: isPortrait ? 1360 : 1440,
        h: isPortrait ? 1040 : 900,
        rot: rot * 0.4,
        kicker: beat.take,
        title: (beat.headline || beat.typed || `Beat ${idx + 1}`).toUpperCase(),
        lines: beat.sublines?.length ? beat.sublines.slice(0, 3) : [beat.text],
        accent: isDark ? PALETTE.HILITE : '#B45309',
        tIn: line.start + 0.04,
        z: 12,
      });
      cues.push({ kind: 'pop', t: line.start + 0.04, gain: 0.62 });
    }

    // Reserve clean lower-third safe zone for modern subtitles so text NEVER overlaps the hero visual
    const subtitleSafeYOffset = isPortrait ? 280 : 130;
    const beatZoom = isPortrait
      ? kind === 'paperDoc'
        ? 1.06
        : 1.02
      : kind === 'paperDoc'
      ? 1.08
      : 1.02;

    cameraKeys.push({
      t: idx === 0 ? 0 : line.start + 0.28,
      x: pos.x,
      y: pos.y + subtitleSafeYOffset,
      zoom: beatZoom,
      rot: rot * 0.55,
    });
    // Add gentle push-in hold near end of longer beats so camera stays alive
    if (line.end - line.start > 3.2) {
      cameraKeys.push({
        t: Number((line.end - 0.35).toFixed(2)),
        x: pos.x,
        y: pos.y + subtitleSafeYOffset,
        zoom: beatZoom + 0.05,
        rot: rot * 0.35,
      });
    }
    focusKeys.push({
      t: idx === 0 ? 0 : line.start + 0.28,
      x: pos.x,
      y: pos.y,
      radius: isPortrait ? 1260 : 1400,
      strength: isCrayon ? 0.08 : isDark ? 0.54 : 0.26,
    });
  });

  // Dramatic pull-back finale showing the entire connected wall / sketchbook
  const pullbackT = Math.max(0.6, duration - 2.2);
  const maxSpan = Math.max(cols, totalRows);
  const pullbackZoom = Math.max(
    0.18,
    Math.min(isPortrait ? 0.34 : 0.4, (isPortrait ? 1.1 : 1.35) / Math.max(2.6, maxSpan))
  );
  cameraKeys.push({ t: pullbackT, x: 0, y: -120, zoom: pullbackZoom, rot: 0 });
  cameraKeys.push({ t: duration, x: 0, y: -120, zoom: pullbackZoom * 0.92, rot: 0 });
  focusKeys.push({ t: pullbackT, x: 0, y: -120, radius: 5200, strength: isCrayon ? 0.04 : 0.16 });
  focusKeys.push({ t: duration, x: 0, y: -120, radius: 5800, strength: isCrayon ? 0.02 : 0.12 });
  cues.push({ kind: isCrayon ? 'marker' : 'riser', t: Math.max(0, pullbackT - 0.85), gain: 0.52, dur: 0.85 });
  cues.push({ kind: isCrayon ? 'pop' : 'boom', t: pullbackT, gain: 0.68 });

  const combinedFactNotes = [...(payload.factNotes || []), ...credits];
  const resolvedBgm: BgmMood =
    payload.bgmMood ||
    (isCrayon || payload.look === 'studio'
      ? 'upbeat'
      : payload.look === 'night'
      ? 'epic'
      : payload.look === 'blueprint'
      ? 'science'
      : 'documentary');

  return {
    id: `custom-${Date.now()}`,
    title: payload.title,
    subtitle: payload.subtitle,
    category: payload.category,
    language: payload.language || 'ml',
    aspectRatio,
    look: payload.look,
    bgmMood: resolvedBgm,
    targetDuration: payload.targetDuration,
    visualBible: payload.visualBible,
    characterDesign: payload.characterDesign,
    characterSheetUrl: opts.characterSheetUrl,
    veoBudgetMode: opts.veoBudgetMode,
    captionStyle: isCrayon ? 'kinetic' : isDark ? 'documentary' : 'minimal',
    duration,
    fps: 30,
    lines,
    factNotes: combinedFactNotes,
    items,
    cameraKeys,
    focusKeys,
    shakes,
    cues,
    roomTone: [[0, duration]],
  };
}

/**
 * Deterministic direct parser that converts any user-pasted script (supporting English,
 * Devanagari danda `।`, Tamil, Telugu, Bengali, Urdu, etc.) into a blueprint ready for
 * audio-first synthesis and topic-matched visuals.
 */
export function parseScriptToBlueprint(
  title: string,
  rawScript: string,
  look: LookId,
  language: string,
  targetDuration: TargetDurationSec = 30
): GeneratedFilmPayload {
  const maxBeats = targetDuration === 300 ? 20 : targetDuration === 60 ? 12 : targetDuration === 20 ? 5 : 8;
  const segments = rawScript
    .split(/\n+|(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 2)
    .slice(0, maxBeats);

  const safeSegments = segments.length > 0 ? segments : [rawScript.trim() || title];
  const cycleTypes: GeneratedBeatBlueprint['visualType'][] = [
    'bigText',
    'print',
    'paperDoc',
    'print',
    'stamp',
    'card',
  ];

  const beats: GeneratedBeatBlueprint[] = safeSegments.map((seg, idx) => {
    const numMatch = seg.match(/\b(\d{2,6}(?:,\d{3})*)\b/);
    let visualType: GeneratedBeatBlueprint['visualType'] =
      idx === 0 ? 'bigText' : cycleTypes[idx % cycleTypes.length];

    let counterValue: number | undefined;
    if (numMatch && idx > 0 && idx < safeSegments.length - 1) {
      const parsedNum = Number(numMatch[1].replace(/,/g, ''));
      if (Number.isFinite(parsedNum) && parsedNum > 0) {
        visualType = 'counter';
        counterValue = parsedNum;
      }
    }

    const words = seg.split(/\s+/);
    const shortHeadline = words.slice(0, 4).join(' ').replace(/[.,!?।]+$/, '');
    const actNum = Math.floor(idx / 3) + 1;

    return {
      take: idx === 0 ? 'T01 Cold Open' : `T0${actNum} Scene ${idx + 1}`,
      text: seg,
      spoken: seg,
      hero: `${visualType} beat for scene ${idx + 1}`,
      typed: shortHeadline,
      visualType,
      imageSearchQuery: `${title} ${shortHeadline}`.trim(),
      imagePrompt: `Documentary editorial scene illustrating: ${seg}`,
      headline: shortHeadline,
      sublines: [seg],
      quote: seg,
      docHeader: `${title} · Scene ${idx + 1}`,
      counterValue,
      stampText: idx === safeSegments.length - 1 ? 'HISTORY' : 'KEY MOMENT',
    };
  });

  return {
    title: title.trim() || 'Untitled Script Film',
    subtitle: `Script adaptation · ${beats.length} narration beats`,
    category: 'Script Film',
    language,
    look,
    bgmMood: look === 'studio' ? 'upbeat' : look === 'night' ? 'epic' : 'documentary',
    targetDuration,
    factNotes: ['Generated directly from your narration script.'],
    beats,
  };
}

/**
 * Re-times a beat and shifts subsequent beats/camera/focus/items/cues when a real
 * voiceover clip is attached so narration never overlaps or cuts off early.
 */
export function syncBeatDurationInProject(
  project: FilmProject,
  lineId: number,
  audioUrl: string,
  actualAudioDurationSec: number
): FilmProject {
  const idx = project.lines.findIndex((l) => l.id === lineId);
  if (idx < 0) return project;

  const targetLine = project.lines[idx];
  const oldEnd = targetLine.end;
  const newDur = Math.max(1.4, Number(actualAudioDurationSec.toFixed(2)));
  const newEnd = Number((targetLine.start + newDur).toFixed(2));
  const delta = Number((newEnd - oldEnd).toFixed(2));

  if (Math.abs(delta) < 0.08) {
    return {
      ...project,
      lines: project.lines.map((l) => (l.id === lineId ? { ...l, audioUrl } : l)),
    };
  }

  const shiftTime = (t: number) =>
    t > oldEnd - 0.05 ? Math.max(0, Number((t + delta).toFixed(2))) : t;

  const lines = project.lines.map((l, i) => {
    if (i < idx) return l;
    if (i === idx) return { ...l, end: newEnd, audioUrl };
    return {
      ...l,
      start: Number((l.start + delta).toFixed(2)),
      end: Number((l.end + delta).toFixed(2)),
    };
  });

  const newTotalDuration = Math.max(4, Number((project.duration + delta).toFixed(2)));

  return {
    ...project,
    duration: newTotalDuration,
    lines,
    items: project.items.map((item) => ({
      ...item,
      tIn: shiftTime(item.tIn),
      ...(item.tOut !== undefined ? { tOut: shiftTime(item.tOut) } : {}),
    })),
    cameraKeys: project.cameraKeys.map((ck) => ({ ...ck, t: shiftTime(ck.t) })),
    focusKeys: project.focusKeys.map((fk) => ({ ...fk, t: shiftTime(fk.t) })),
    shakes: project.shakes.map((sh) => ({ ...sh, t: shiftTime(sh.t) })),
    cues: project.cues.map((c) => ({ ...c, t: shiftTime(c.t) })),
    roomTone: [[0, newTotalDuration]],
  };
}

function makeCrayonSvgDataUrl(svgInner: string): string {
  const full = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 720"><rect width="960" height="720" fill="#FBF8F1"/>${svgInner}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(full)}`;
}

export function createCrayonExplainerProject(): FilmProject {
  const svg1 = makeCrayonSvgDataUrl(`
    <ellipse cx="640" cy="360" rx="185" ry="155" fill="#FEF08A" opacity="0.72"/>
    <g stroke="#1C1917" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" fill="none">
      <circle cx="290" cy="240" r="46" fill="#FBF8F1"/>
      <circle cx="276" cy="234" r="4" fill="#1C1917"/><circle cx="304" cy="234" r="4" fill="#1C1917"/>
      <path d="M276 258 Q290 272 306 256" stroke-width="5"/>
      <path d="M290 286 L290 420 M290 326 L410 280 M290 326 L210 382 M290 420 L242 548 M290 420 L340 548"/>
      <rect x="520" y="235" width="230" height="230" rx="18" fill="#10B981" opacity="0.88"/>
      <rect x="565" y="280" width="140" height="140" rx="8" fill="#FBF8F1"/>
      <path d="M560 190 L560 235 M610 190 L610 235 M660 190 L660 235 M710 190 L710 235"/>
      <path d="M560 465 L560 510 M610 465 L610 510 M660 465 L660 510 M710 465 L710 510"/>
      <path d="M475 280 L520 280 M475 345 L520 345 M475 410 L520 410"/>
      <path d="M750 280 L795 280 M750 345 L795 345 M750 410 L795 410"/>
    </g>
  `);
  const svg2 = makeCrayonSvgDataUrl(`
    <ellipse cx="320" cy="360" rx="160" ry="130" fill="#DBEAFE" opacity="0.82"/>
    <ellipse cx="670" cy="360" rx="170" ry="140" fill="#FEE2E2" opacity="0.8"/>
    <g stroke="#1C1917" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" fill="none">
      <!-- Single giant CPU stickman vs army of tiny parallel GPU stickmen -->
      <circle cx="315" cy="240" r="44" fill="#2563EB" opacity="0.85"/>
      <path d="M315 284 L315 430 M315 328 L245 380 M315 328 L385 380 M315 430 L270 540 M315 430 L360 540"/>
      <path d="M475 180 L475 560" stroke-dasharray="18 18" opacity="0.4"/>
      <g fill="#EF4444">
        <circle cx="580" cy="260" r="18"/><circle cx="655" cy="260" r="18"/><circle cx="730" cy="260" r="18"/>
        <circle cx="580" cy="400" r="18"/><circle cx="655" cy="400" r="18"/><circle cx="730" cy="400" r="18"/>
      </g>
      <path d="M580 278 L580 330 M560 302 L600 302 M580 330 L566 362 M580 330 L594 362"/>
      <path d="M655 278 L655 330 M635 302 L675 302 M655 330 L641 362 M655 330 L669 362"/>
      <path d="M730 278 L730 330 M710 302 L750 302 M730 330 L716 362 M730 330 L744 362"/>
      <path d="M580 418 L580 470 M560 442 L600 442 M580 470 L566 502 M580 470 L594 502"/>
      <path d="M655 418 L655 470 M635 442 L675 442 M655 470 L641 502 M655 470 L669 502"/>
      <path d="M730 418 L730 470 M710 442 L750 442 M730 470 L716 502 M730 470 L744 502"/>
    </g>
  `);
  const svg3 = makeCrayonSvgDataUrl(`
    <ellipse cx="640" cy="320" rx="190" ry="155" fill="#FEF08A" opacity="0.72"/>
    <g stroke="#1C1917" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" fill="none">
      <rect x="230" y="450" width="90" height="110" rx="8" fill="#2563EB" opacity="0.88"/>
      <rect x="370" y="360" width="90" height="200" rx="8" fill="#FACC15" opacity="0.92"/>
      <rect x="510" y="235" width="90" height="325" rx="8" fill="#10B981" opacity="0.9"/>
      <rect x="650" y="135" width="95" height="425" rx="8" fill="#EF4444" opacity="0.92"/>
      <path d="M180 560 L810 560"/>
      <path d="M210 420 Q430 360 725 110" stroke="#EF4444" stroke-width="11"/>
      <path d="M675 110 L730 104 L718 156" stroke="#EF4444" stroke-width="11"/>
    </g>
  `);

  const built = buildProjectFromBlueprint(
    {
      title: 'NVIDIA Explained Like You’re 5',
      subtitle: 'Crayon Explainer · How a video-game chip quietly became the engine of AI',
      category: 'Crayon Explainer',
      language: 'en',
      look: 'crayon',
      bgmMood: 'upbeat',
      targetDuration: 30,
      factNotes: [
        'Crayon Explainer starter film — click "Voice All Beats" in the Beat Timeline to hear it narrated in English, Malayalam, Hindi, or any Indian language.',
      ],
      beats: [
        {
          take: 'T01 Cold Open',
          text: 'Imagine a company built to make video game explosions look prettier — and accidentally became the brain of modern AI.',
          spoken: 'Imagine a company built to make video game explosions look prettier — and accidentally became the brain of modern AI.',
          hero: 'Stickman holding glowing chip',
          typed: 'THE ACCIDENTAL AI KING',
          visualType: 'print',
          visualIntent: 'crayon-sketch',
          headline: 'HOW NVIDIA WON AI',
        },
        {
          take: 'T02 The Secret',
          text: 'A normal computer chip is one genius doing math alone. NVIDIA built an army of thousands of tiny workers doing math all at once.',
          spoken: 'A normal computer chip is one genius doing math alone. NVIDIA built an army of thousands of tiny workers doing math all at once.',
          hero: '1 CPU stickman vs army of GPU stickmen',
          typed: '1 GENIUS VS 10,000 WORKERS',
          visualType: 'print',
          visualIntent: 'crayon-sketch',
          headline: 'PARALLEL MATH ARMY',
        },
        {
          take: 'T03 The Scale',
          text: 'That exact parallel math is what AI brains eat for breakfast — pushing NVIDIA past three trillion dollars.',
          spoken: 'That exact parallel math is what AI brains eat for breakfast — pushing NVIDIA past three trillion dollars.',
          hero: 'Counter $3 Trillion with crayon bar chart',
          typed: 'MARKET VALUE SURGE',
          visualType: 'counter',
          visualIntent: 'crayon-sketch',
          headline: 'AI GOLD RUSH',
          counterValue: 3,
          counterPrefix: '$',
          counterSuffix: ' TRILLION',
        },
        {
          take: 'T04 Verdict',
          text: 'While everyone else hunted for AI gold, NVIDIA sold every single shovel on Earth.',
          spoken: 'While everyone else hunted for AI gold, NVIDIA sold every single shovel on Earth.',
          hero: 'Stamp verdict over rising crayon chart',
          typed: 'SELLING THE SHOVELS',
          visualType: 'stamp',
          visualIntent: 'crayon-sketch',
          headline: 'THE SHOVEL STRATEGY',
          stampText: 'MONOPOLY',
        },
      ],
    },
    {
      aspectRatio: '16:9',
      beatVisuals: [
        { imageDataUrl: svg1, credit: 'Crayon Explainer · Hand-Drawn Sketch' },
        { imageDataUrl: svg2, credit: 'Crayon Explainer · Hand-Drawn Sketch' },
        { imageDataUrl: svg3, credit: 'Crayon Explainer · Hand-Drawn Sketch' },
        { imageDataUrl: svg3, credit: 'Crayon Explainer · Hand-Drawn Sketch' },
      ],
    }
  );
  return { ...built, id: 'crayon-nvidia-eli5' };
}

export const INITIAL_PROJECTS: FilmProject[] = [
  createCrayonExplainerProject(),
  createWrightFlyerProject(),
  createCoffeeExplainerProject(),
];
