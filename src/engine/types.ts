export type LookId =
  | 'wall'
  | 'slate'
  | 'charcoal'
  | 'paper'
  | 'studio'
  | 'blueprint'
  | 'night'
  | 'crayon'
  | 'cinema';

export type CaptionStyle = 'none' | 'broadcast' | 'documentary' | 'minimal' | 'kinetic';

export type SfxKind =
  | 'pop'
  | 'slide'
  | 'whoosh'
  | 'marker'
  | 'pencil'
  | 'tick'
  | 'snip'
  | 'click'
  | 'stamp'
  | 'impact'
  | 'boom'
  | 'ticks'
  | 'riser'
  | 'heartbeat'
  | 'clock';

export interface LookPreset {
  id: LookId;
  name: string;
  tagline: string;
  bg: [number, number, number];
  dim: [number, number, number];
  grade: [number, number, number];
  grain: number;
  glow: number;
  vignette: number;
  isLight: boolean;
  textureKind:
    | 'cork'
    | 'slate'
    | 'charcoal'
    | 'paper'
    | 'studio'
    | 'blueprint'
    | 'night'
    | 'crayon'
    | 'cinema';
  defaultTextColor: string;
  accentColor: string;
}

export type VeoBudgetMode = 'off' | 'eco' | 'balanced' | 'full';

export interface CharacterDesignSpec {
  name?: string;
  visualDna?: string;
  wardrobe?: string;
  styleGuide?: string;
}

export interface VisualAlternative {
  id?: string;
  url: string;
  thumbUrl: string;
  title: string;
  credit: string;
  source: string;
}

export interface ScriptLine {
  id: number;
  take: string;
  text: string;
  spoken: string;
  hero: string;
  typed: string;
  start: number;
  end: number;
  gapAfter?: number;
  audioUrl?: string; // Optional base64 WAV/MP3 from TTS
  videoUrl?: string; // Optional Veo 3 (gemini-omni-1.2-flash) MP4 URL
  facialExpression?: string;
  motionDirection?: string;
  visualIntent?: 'real-photo' | 'cinematic-scene' | 'crayon-sketch';
  visualAlternatives?: VisualAlternative[];
  visualItemId?: string;
}

export interface CameraKey {
  t: number;
  x: number;
  y: number;
  zoom: number;
  rot: number; // degrees
}

export interface FocusKey {
  t: number;
  x: number;
  y: number;
  radius: number;
  strength: number; // 0..0.9
}

export interface ShakeEvent {
  t: number;
  amp: number;
  dur: number;
}

export interface SfxCue {
  kind: SfxKind;
  t: number;
  gain: number;
  dur?: number;
  pan?: number;
}

export interface BaseBoardItem {
  id: string;
  tIn: number;
  tOut?: number;
  z?: number;
  sfx?: boolean;
}

export interface PrintItem extends BaseBoardItem {
  type: 'print';
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
  imageSrc: string;
  videoSrc?: string; // Optional Veo moving video clip rendered live onto canvas
  fullBleed?: boolean; // Full-bleed theatrical movie viewport with zero overlapping clutter
  caption?: string;
  label?: string;
  labelT?: number;
  paper?: boolean; // torn clipping style
  pin?: boolean;
  grade?: 'bw' | 'sepia' | 'natural';
  badge?: string;
}

export interface PaperDocItem extends BaseBoardItem {
  type: 'paperDoc';
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
  headerLines: { text: string; size: number; bold?: boolean }[];
  sentence: string;
  highlightPhrase?: string;
  highlightT?: number;
  recreationNote?: string;
}

export interface CardItem extends BaseBoardItem {
  type: 'card';
  x: number;
  y: number;
  w: number;
  h: number;
  rot?: number;
  kicker?: string;
  title: string;
  lines: string[];
  accent?: string;
  bg?: string;
  textColor?: string;
}

export interface BigTextItem extends BaseBoardItem {
  type: 'bigText';
  x: number;
  y: number;
  text: string;
  size: number;
  rot?: number;
  color?: string;
  barColor?: string;
  barFull?: boolean;
  typeOn?: number; // seconds to type on
  grunge?: boolean;
  hit?: number;
}

export interface CounterItem extends BaseBoardItem {
  type: 'counter';
  x: number;
  y: number;
  value: number;
  prefix?: string;
  suffix?: string;
  caption?: string;
  size: number;
  dur: number;
  color?: string;
}

export interface StampItem extends BaseBoardItem {
  type: 'stamp';
  x: number;
  y: number;
  text: string;
  size: number;
  rot: number;
  color?: string;
  shake?: boolean;
}

export interface PenMarkItem extends BaseBoardItem {
  type: 'penMark';
  kind: 'ellipse' | 'underline' | 'strike' | 'arrow' | 'highlight';
  x: number;
  y: number;
  w: number;
  h: number;
  rot?: number;
  dur: number;
  color?: string;
  width?: number;
}

export interface StringLineItem extends BaseBoardItem {
  type: 'stringLine';
  ax: number;
  ay: number;
  bx: number;
  by: number;
  dur: number;
  persist?: boolean;
  hold?: number;
  color?: string;
}

export interface MapPlace {
  name: string;
  x: number;
  y: number;
  side?: 'left' | 'right' | 'top' | 'bottom';
  tIn: number;
}

export interface MapRoute {
  from: string;
  to: string;
  tIn: number;
  dur: number;
  bend?: number;
  color?: string;
}

export interface GeoMapItem extends BaseBoardItem {
  type: 'map';
  x: number;
  y: number;
  w: number;
  h: number;
  regionLabel: string;
  style: 'period' | 'explainer' | 'blueprint';
  places: MapPlace[];
  routes: MapRoute[];
}

export type BoardItem =
  | PrintItem
  | PaperDocItem
  | CardItem
  | BigTextItem
  | CounterItem
  | StampItem
  | PenMarkItem
  | StringLineItem
  | GeoMapItem;

export type AspectRatio = '16:9' | '9:16';

export type BgmMood = 'documentary' | 'epic' | 'science' | 'emotional' | 'upbeat' | 'off';

export type TargetDurationSec = 20 | 30 | 60 | 300;

export type VisualSourceMode = 'eden' | 'auto' | 'archive' | 'ai-art';

export type StoryArcId =
  | 'investigative'
  | 'hero-journey'
  | 'mystery-reveal'
  | 'viral-explainer';

export interface FilmVisualBible {
  colorPalette?: string;
  cinematographyStyle?: string;
  lightingMotif?: string;
  eraAndSetting?: string;
  recurringVisualMotif?: string;
}

export interface SocialPostDraft {
  instagramCaption: string;
  hashtags: string[];
  youtubeTitle: string;
  youtubeDescription: string;
  youtubeTags: string[];
}

export interface FilmProject {
  id: string;
  title: string;
  subtitle: string;
  category: string;
  language?: string;
  aspectRatio: AspectRatio;
  look: LookId;
  bgmMood?: BgmMood;
  targetDuration?: TargetDurationSec;
  visualBible?: FilmVisualBible;
  characterDesign?: CharacterDesignSpec;
  characterSheetUrl?: string;
  veoBudgetMode?: VeoBudgetMode;
  socialPost?: SocialPostDraft;
  captionStyle: CaptionStyle;
  duration: number;
  fps: number;
  lines: ScriptLine[];
  factNotes: string[];
  items: BoardItem[];
  cameraKeys: CameraKey[];
  focusKeys: FocusKey[];
  shakes: ShakeEvent[];
  cues: SfxCue[];
  roomTone: [number, number][];
}
