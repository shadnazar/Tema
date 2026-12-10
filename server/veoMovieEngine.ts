import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { GoogleGenAI } from '@google/genai';
import { FilmVisualBible } from './edenVisualEngine';

const execFileAsync = promisify(execFile);

export const VEO_MEDIA_ROOT = '/tmp/cinematic-veo';
const VEO_TTL_MS = 2 * 60 * 60 * 1000; // 2-hour automatic disk cleanup

export type VeoBudgetMode = 'off' | 'eco' | 'balanced' | 'full';

export interface CharacterDesignSpec {
  name?: string;
  visualDna?: string;
  wardrobe?: string;
  styleGuide?: string;
}

export interface CharacterSheetResult {
  interactionId?: string;
  imageDataUrl: string;
  mimeType: string;
  credit: string;
  model: string;
}

export interface VeoVideoResult {
  videoId: string;
  fileName: string;
  filePath: string;
  videoUrl: string;
  posterDataUrl?: string;
  durationSec: number;
  resolution: '720p' | '1080p';
  interactionId?: string;
  model: string;
  credit: string;
}

function ensureVeoDir() {
  if (!fs.existsSync(VEO_MEDIA_ROOT)) {
    fs.mkdirSync(VEO_MEDIA_ROOT, { recursive: true });
  }
  cleanupExpiredVeoFiles();
}

export function cleanupExpiredVeoFiles() {
  try {
    if (!fs.existsSync(VEO_MEDIA_ROOT)) return;
    const now = Date.now();
    for (const entry of fs.readdirSync(VEO_MEDIA_ROOT)) {
      const full = path.join(VEO_MEDIA_ROOT, entry);
      try {
        const stat = fs.statSync(full);
        if (now - stat.mtimeMs > VEO_TTL_MS) {
          fs.rmSync(full, { recursive: true, force: true });
        }
      } catch {
        // Ignore transient cleanup errors
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

export function resolveVeoMediaPath(fileName: string): string | null {
  const safe = path.basename(fileName);
  if (!/^[a-zA-Z0-9._-]+\.(mp4|webm|jpg|png)$/.test(safe)) return null;
  const full = path.join(VEO_MEDIA_ROOT, safe);
  return fs.existsSync(full) ? full : null;
}

function parseDataUrl(dataUrl?: string): { mimeType: string; data: string } | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return null;
  return { mimeType: m[1], data: m[2] };
}

function extractImageFromInteraction(interaction: unknown): { mimeType: string; data: string } | null {
  const ix = interaction as {
    output_image?: { data?: string; mime_type?: string } | null;
    steps?: Array<{
      type?: string;
      content?: Array<{ type?: string; data?: string; mime_type?: string }>;
    }>;
  };
  if (ix?.output_image?.data) {
    return {
      mimeType: ix.output_image.mime_type || 'image/png',
      data: ix.output_image.data,
    };
  }
  for (const step of ix?.steps || []) {
    if (step.type === 'model_output') {
      for (const block of step.content || []) {
        if (block.type === 'image' && block.data) {
          return {
            mimeType: block.mime_type || 'image/png',
            data: block.data,
          };
        }
      }
    }
  }
  return null;
}

function extractVideoFromInteraction(interaction: unknown): { mimeType: string; data?: string; uri?: string } | null {
  const ix = interaction as {
    output_video?: { data?: string; uri?: string; mime_type?: string } | null;
    steps?: Array<{
      type?: string;
      content?: Array<{ type?: string; data?: string; uri?: string; mime_type?: string }>;
    }>;
  };
  if (ix?.output_video && (ix.output_video.data || ix.output_video.uri)) {
    return {
      mimeType: ix.output_video.mime_type || 'video/mp4',
      data: ix.output_video.data,
      uri: ix.output_video.uri,
    };
  }
  for (const step of ix?.steps || []) {
    if (step.type === 'model_output') {
      for (const block of step.content || []) {
        if (block.type === 'video' && (block.data || block.uri)) {
          return {
            mimeType: block.mime_type || 'video/mp4',
            data: block.data,
            uri: block.uri,
          };
        }
      }
    }
  }
  return null;
}

async function extractPosterDataUrl(mp4Path: string): Promise<string | undefined> {
  const posterPath = mp4Path.replace(/\.mp4$/i, '_poster.jpg');
  try {
    await execFileAsync('ffmpeg', [
      '-y',
      '-ss',
      '0.35',
      '-i',
      mp4Path,
      '-vframes',
      '1',
      '-q:v',
      '4',
      '-vf',
      'scale=720:-2',
      posterPath,
    ]);
    if (fs.existsSync(posterPath)) {
      const b64 = fs.readFileSync(posterPath).toString('base64');
      fs.rmSync(posterPath, { force: true });
      return `data:image/jpeg;base64,${b64}`;
    }
  } catch {
    // Non-fatal; video still plays directly
  }
  return undefined;
}

async function persistInteractionVideo(
  videoPart: { mimeType: string; data?: string; uri?: string },
  prefix: string
): Promise<{ videoId: string; fileName: string; filePath: string; posterDataUrl?: string }> {
  ensureVeoDir();
  const videoId = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const fileName = `${videoId}.mp4`;
  const filePath = path.join(VEO_MEDIA_ROOT, fileName);

  if (videoPart.data) {
    fs.writeFileSync(filePath, Buffer.from(videoPart.data, 'base64'));
  } else if (videoPart.uri) {
    const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
    const fetchUrl = videoPart.uri.includes('key=')
      ? videoPart.uri
      : `${videoPart.uri}${videoPart.uri.includes('?') ? '&' : '?'}key=${encodeURIComponent(apiKey)}`;
    const resp = await fetch(fetchUrl);
    if (!resp.ok) {
      throw new Error(`Could not download generated Veo video (HTTP ${resp.status}).`);
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    fs.writeFileSync(filePath, buf);
  } else {
    throw new Error('Veo returned an empty video response.');
  }

  const posterDataUrl = await extractPosterDataUrl(filePath);
  return { videoId, fileName, filePath, posterDataUrl };
}

/**
 * Clamp Veo duration strictly to exact beat runtime (3s..8s by default) so credits are never wasted
 * generating 15s clips for 4s narration beats.
 */
export function clampCreditOptimalDuration(desiredSec?: number, maxCapSec = 8): {
  sec: number;
  label: string;
} {
  const raw = Number(desiredSec) || 5;
  const sec = Math.max(3, Math.min(maxCapSec, Math.round(raw)));
  return { sec, label: `${sec}s` };
}

/**
 * Generates ONE locked Character Reference Sheet via `gemini-3.1-flash-lite-image` (Interactions API)
 * so every downstream scene frame and Veo 3 video clip preserves the exact same face, outfit, and style.
 */
export async function generateCharacterSheet(params: {
  ai: GoogleGenAI;
  characterDesign: CharacterDesignSpec;
  visualBible?: FilmVisualBible;
  styleMode?: 'cinema' | 'crayon';
  aspectRatio?: '16:9' | '9:16';
}): Promise<CharacterSheetResult> {
  const { ai, characterDesign, visualBible, styleMode = 'cinema' } = params;
  const isCrayon = styleMode === 'crayon';

  const dna = [
    characterDesign.name ? `Lead character: ${characterDesign.name}.` : '',
    characterDesign.visualDna || '',
    characterDesign.wardrobe ? `Wardrobe: ${characterDesign.wardrobe}.` : '',
    characterDesign.styleGuide || '',
  ]
    .filter(Boolean)
    .join(' ');

  const prompt = isCrayon
    ? `Character design reference sheet in charming hand-drawn Crayon Capital animated film style on clean warm cream sketchbook paper (#FBF8F1). ${dna || 'Expressive animated character with bold black ink linework and crimson/yellow wax crayon accents'}. Show a clean front-facing bust portrait on the left and 3/4 expressive pose on the right with clear readable face, expressive eyes, and signature silhouette. Strictly NO text, NO letters, NO labels, NO watermarks.`
    : `Cinematic movie character reference portrait for film continuity. ${dna || 'Charismatic protagonist with distinct memorable facial features, natural skin texture, expressive eyes'}. ${
        visualBible?.cinematographyStyle || 'Shot on 35mm cinema lens, rich filmic lighting, natural depth of field'
      }. ${visualBible?.colorPalette ? `Color palette: ${visualBible.colorPalette}.` : ''} Clean studio-lit upper-body portrait facing 3/4 toward camera, clear detailed face and wardrobe, eyes positioned in the upper third of the frame. Strictly NO text, NO captions, NO letters, NO watermarks.`;

  const interaction = await ai.interactions.create({
    model: 'gemini-3.1-flash-lite-image',
    input: prompt,
    store: true,
    response_format: {
      type: 'image',
      aspect_ratio: '1:1',
    },
  });

  const img = extractImageFromInteraction(interaction);
  if (!img) {
    throw new Error('Character sheet generation returned no image.');
  }

  return {
    interactionId: (interaction as { id?: string }).id,
    imageDataUrl: `data:${img.mimeType};base64,${img.data}`,
    mimeType: img.mimeType,
    credit: 'Gemini Character Sheet · Continuity Lock',
    model: 'gemini-3.1-flash-lite-image',
  };
}

/**
 * Generates a single high-consistency movie still locked to the Character Reference Sheet
 * using `gemini-3.1-flash-lite-image` (much cheaper than full video, ideal for supporting beats!).
 */
export async function generateCharacterLockedFrame(params: {
  ai: GoogleGenAI;
  prompt: string;
  characterSheetDataUrl?: string;
  characterDesign?: CharacterDesignSpec;
  visualBible?: FilmVisualBible;
  shotType?: string;
  facialExpression?: string;
  emotionalBeat?: string;
  styleMode?: 'cinema' | 'crayon';
  aspectRatio?: '16:9' | '9:16';
}): Promise<{ imageDataUrl: string; credit: string; model: string }> {
  const {
    ai,
    prompt,
    characterSheetDataUrl,
    characterDesign,
    visualBible,
    shotType,
    facialExpression,
    emotionalBeat,
    styleMode = 'cinema',
    aspectRatio = '16:9',
  } = params;

  const isCrayon = styleMode === 'crayon';
  const refImg = parseDataUrl(characterSheetDataUrl);

  const directive = [
    refImg
      ? 'Keep the EXACT same character face, hair, identity, and wardrobe shown in the reference image.'
      : characterDesign?.visualDna
      ? `Character identity: ${characterDesign.visualDna}.`
      : '',
    shotType ? `Camera framing: ${shotType}.` : 'Cinematic medium shot.',
    facialExpression ? `Facial expression & acting: ${facialExpression}.` : '',
    emotionalBeat ? `Emotional tone: ${emotionalBeat}.` : '',
    prompt,
    isCrayon
      ? 'Hand-drawn 2D animated film cel on warm cream sketchbook paper (#FBF8F1) with bold black ink linework and crimson/yellow wax crayon shading.'
      : `${visualBible?.cinematographyStyle || '35mm anamorphic live-action cinema frame'}, ${visualBible?.lightingMotif || 'dramatic cinematic key and rim lighting'}, ${visualBible?.colorPalette || 'rich theatrical color grade'}.`,
    'Composition rule: keep the subject face and focal action cleanly inside the upper two-thirds of the frame, leaving uncluttered space near the bottom edge for subtitles. STRICTLY NO text, NO words, NO letters, NO subtitles, NO watermarks inside the image.',
  ]
    .filter(Boolean)
    .join(' ');

  const inputPayload = refImg
    ? [
        {
          type: 'image' as const,
          mime_type: refImg.mimeType,
          data: refImg.data,
        },
        {
          type: 'text' as const,
          text: directive,
        },
      ]
    : directive;

  const interaction = await ai.interactions.create({
    model: 'gemini-3.1-flash-lite-image',
    input: inputPayload,
    store: false,
    response_format: {
      type: 'image',
      aspect_ratio: aspectRatio,
    },
  });

  const img = extractImageFromInteraction(interaction);
  if (!img) {
    throw new Error('Character-locked scene generation returned no image.');
  }

  return {
    imageDataUrl: `data:${img.mimeType};base64,${img.data}`,
    credit: refImg ? 'Gemini Movie Frame · Character Locked' : 'Gemini Movie Frame',
    model: 'gemini-3.1-flash-lite-image',
  };
}

/**
 * Generates a true animated movie video clip using Veo / Omni Flash (`gemini-omni-1.2-flash`)
 * via the Gemini Interactions API (`ai.interactions.create`).
 * Supports Text-to-Video, Image-to-Video (animating an existing beat frame), AND Storyboard
 * Character Reference locking so faces and expressions remain movie-consistent.
 */
export async function generateVeoBeatVideo(params: {
  ai: GoogleGenAI;
  prompt: string;
  motionDirection?: string;
  facialExpression?: string;
  shotType?: string;
  emotionalBeat?: string;
  visualBible?: FilmVisualBible;
  characterDesign?: CharacterDesignSpec;
  characterSheetDataUrl?: string;
  startFrameDataUrl?: string;
  styleMode?: 'cinema' | 'crayon';
  aspectRatio?: '16:9' | '9:16';
  durationSec?: number;
  resolution?: '720p' | '1080p';
}): Promise<VeoVideoResult> {
  const {
    ai,
    prompt,
    motionDirection,
    facialExpression,
    shotType,
    emotionalBeat,
    visualBible,
    characterDesign,
    characterSheetDataUrl,
    startFrameDataUrl,
    styleMode = 'cinema',
    aspectRatio = '16:9',
    durationSec = 5,
    resolution = '720p',
  } = params;

  const isCrayon = styleMode === 'crayon';
  const clamped = clampCreditOptimalDuration(durationSec, 8);
  const safeRes: '720p' | '1080p' = resolution === '1080p' ? '1080p' : '720p';

  const charRef = parseDataUrl(characterSheetDataUrl);
  const frameRef = parseDataUrl(startFrameDataUrl);

  const inputBlocks: Array<
    | { type: 'image'; mime_type: string; data: string }
    | { type: 'text'; text: string }
  > = [];

  // Reference image 1: starting frame (if animating an existing beat image)
  if (frameRef && frameRef.mimeType !== 'image/svg+xml') {
    inputBlocks.push({
      type: 'image',
      mime_type: frameRef.mimeType,
      data: frameRef.data,
    });
  }
  // Reference image 2: locked Character Sheet (if provided and distinct)
  if (charRef && charRef.data !== frameRef?.data) {
    inputBlocks.push({
      type: 'image',
      mime_type: charRef.mimeType,
      data: charRef.data,
    });
  }

  const refInstruction =
    frameRef && charRef && charRef.data !== frameRef.data
      ? 'Animate the first image smoothly while preserving the exact character face and wardrobe from the second character reference image.'
      : frameRef && frameRef.mimeType !== 'image/svg+xml'
      ? 'Bring this starting frame to life with natural movie camera motion and lifelike character animation.'
      : charRef
      ? 'Keep the exact character identity, face, hair, and wardrobe from the character reference image.'
      : '';

  const fullPrompt = [
    refInstruction,
    prompt,
    motionDirection ? `Camera & physical motion: ${motionDirection}.` : 'Smooth cinematic dolly push-in with subtle natural motion.',
    facialExpression
      ? `Expressive facial acting: ${facialExpression} — natural eye blinks, subtle eyebrow emotion, lifelike breathing and head micro-movements.`
      : 'Lifelike eye blinks, expressive subtle facial micro-expressions, natural human motion.',
    shotType ? `Shot framing: ${shotType}.` : '',
    emotionalBeat ? `Atmosphere & mood: ${emotionalBeat}.` : '',
    characterDesign?.visualDna && !charRef ? `Lead character: ${characterDesign.visualDna}.` : '',
    isCrayon
      ? 'Fluid hand-drawn 2D animated explainer movie on warm cream sketchbook paper (#FBF8F1) with expressive black ink lines and red/yellow wax crayon shading.'
      : `${visualBible?.cinematographyStyle || 'Theatrical 35mm cinema motion picture, shallow depth of field, organic film grain'}. ${visualBible?.lightingMotif || 'Cinematic volumetric key light and soft rim light'}. ${visualBible?.colorPalette ? `Color grade: ${visualBible.colorPalette}.` : ''}`,
    'Framing rule: Keep faces and key action cleanly in the upper two-thirds of the frame with breathing room at the bottom for captions. STRICTLY NO text, NO captions, NO logos, NO watermarks inside the video.',
  ]
    .filter(Boolean)
    .join(' ');

  inputBlocks.push({ type: 'text', text: fullPrompt });

  const interaction = await ai.interactions.create(
    {
      model: 'gemini-omni-1.2-flash',
      input: inputBlocks.length === 1 ? fullPrompt : inputBlocks,
      background: false,
      store: false,
      stream: false,
      response_format: {
        type: 'video',
        aspect_ratio: aspectRatio,
        duration: clamped.label,
        resolution: safeRes,
      },
    },
    { timeout: 300_000 }
  );

  const videoPart = extractVideoFromInteraction(interaction);
  if (!videoPart) {
    throw new Error('Veo (gemini-omni-1.2-flash) did not return a video stream.');
  }

  const saved = await persistInteractionVideo(videoPart, 'veo_beat');
  return {
    videoId: saved.videoId,
    fileName: saved.fileName,
    filePath: saved.filePath,
    videoUrl: `/api/veo/media/${encodeURIComponent(saved.fileName)}`,
    posterDataUrl: saved.posterDataUrl,
    durationSec: clamped.sec,
    resolution: safeRes,
    interactionId: (interaction as { id?: string }).id,
    model: 'gemini-omni-1.2-flash',
    credit: `Veo Cinema Motion (${clamped.label} · ${safeRes})`,
  };
}

/**
 * Video-to-Video cinematic stylization / editing for the Whisper + FFmpeg Video Editor.
 * Trims source clip cleanly to <= 8s (credit-safe!) before uploading via Files API and invoking `gemini-omni-1.2-flash`.
 */
export async function editVideoClipWithVeo(params: {
  ai: GoogleGenAI;
  sourceMp4Path: string;
  instruction: string;
  aspectRatio?: '16:9' | '9:16';
  maxDurationSec?: number;
  characterSheetDataUrl?: string;
}): Promise<VeoVideoResult> {
  const {
    ai,
    sourceMp4Path,
    instruction,
    aspectRatio = '9:16',
    maxDurationSec = 6,
    characterSheetDataUrl,
  } = params;

  ensureVeoDir();
  const safeMax = Math.max(3, Math.min(8, Math.round(maxDurationSec)));
  const trimmedPath = path.join(VEO_MEDIA_ROOT, `v2v_in_${Date.now()}.mp4`);

  try {
    // Trim & normalize clip to <= safeMax seconds at 720p so upload is instant and credit cost stays minimal
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      sourceMp4Path,
      '-t',
      String(safeMax),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '22',
      '-pix_fmt',
      'yuv420p',
      '-vf',
      aspectRatio === '9:16'
        ? 'scale=720:1280:force_original_aspect_ratio=decrease,pad=trunc(iw/2)*2:trunc(ih/2)*2'
        : 'scale=1280:720:force_original_aspect_ratio=decrease,pad=trunc(iw/2)*2:trunc(ih/2)*2',
      '-an',
      trimmedPath,
    ]);

    let actualSec = safeMax;
    try {
      const { stdout } = await execFileAsync('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        trimmedPath,
      ]);
      const probed = Number((stdout || '').trim());
      if (Number.isFinite(probed) && probed > 0.5) {
        actualSec = Math.max(3, Math.min(safeMax, Math.round(probed)));
      }
    } catch {
      // Keep safeMax
    }

    let uploaded = await ai.files.upload({
      file: trimmedPath,
      config: { mimeType: 'video/mp4' },
    });

    let pollCount = 0;
    while (uploaded.state === 'PROCESSING' && pollCount < 24) {
      await new Promise((r) => setTimeout(r, 3000));
      uploaded = await ai.files.get({ name: uploaded.name || '' });
      pollCount++;
    }
    if (uploaded.state === 'FAILED' || !uploaded.uri) {
      throw new Error('Uploaded video failed processing before Veo editing.');
    }

    const inputParts: Array<
      | { type: 'video'; uri: string }
      | { type: 'image'; mime_type: string; data: string }
      | { type: 'text'; text: string }
    > = [{ type: 'video', uri: uploaded.uri }];

    const charRef = parseDataUrl(characterSheetDataUrl);
    if (charRef) {
      inputParts.push({
        type: 'image',
        mime_type: charRef.mimeType,
        data: charRef.data,
      });
    }

    inputParts.push({
      type: 'text',
      text: `${instruction.trim()}. Maintain smooth cinematic motion, rich theatrical lighting, expressive faces, and keep NO text, NO captions, and NO watermarks in the video.`,
    });

    const interaction = await ai.interactions.create(
      {
        model: 'gemini-omni-1.2-flash',
        input: inputParts,
        background: false,
        store: false,
        stream: false,
        response_format: {
          type: 'video',
          aspect_ratio: aspectRatio,
          duration: `${actualSec}s`,
          resolution: '720p',
        },
      },
      { timeout: 300_000 }
    );

    const videoPart = extractVideoFromInteraction(interaction);
    if (!videoPart) {
      throw new Error('Veo video editing did not return an edited video.');
    }

    const saved = await persistInteractionVideo(videoPart, 'veo_edit');
    return {
      videoId: saved.videoId,
      fileName: saved.fileName,
      filePath: saved.filePath,
      videoUrl: `/api/veo/media/${encodeURIComponent(saved.fileName)}`,
      posterDataUrl: saved.posterDataUrl,
      durationSec: actualSec,
      resolution: '720p',
      interactionId: (interaction as { id?: string }).id,
      model: 'gemini-omni-1.2-flash',
      credit: `Veo Cinema Edit (${actualSec}s · 720p)`,
    };
  } finally {
    fs.rmSync(trimmedPath, { force: true });
  }
}

/**
 * Smart Credit Optimizer: decides which beat indices should spend Veo video credits
 * vs. character-locked image credits vs. free archives — maximizing movie impact per dollar.
 */
export function selectCreditOptimalVeoBeats(
  beats: Array<{ narrativeRole?: string; visualType?: string; visualIntent?: string }>,
  budgetMode: VeoBudgetMode
): Set<number> {
  const chosen = new Set<number>();
  if (budgetMode === 'off' || beats.length === 0) return chosen;

  const eligible = beats
    .map((b, idx) => ({ b, idx }))
    .filter(({ b }) => b.visualType !== 'paperDoc' && b.visualType !== 'card');

  if (eligible.length === 0) return chosen;

  const maxVeoClips =
    budgetMode === 'eco' ? 2 : budgetMode === 'balanced' ? 4 : Math.min(6, eligible.length);

  // Priority ranking: Hook (beat 0) -> Climax -> Turning Point -> Resolution -> Remaining visual beats
  const scored = eligible.map(({ b, idx }) => {
    let score = 10;
    if (idx === 0 || b.narrativeRole === 'cold_open') score = 100;
    else if (b.narrativeRole === 'climax') score = 92;
    else if (b.narrativeRole === 'turning_point') score = 80;
    else if (idx === beats.length - 1 || b.narrativeRole === 'resolution') score = 70;
    else if (b.narrativeRole === 'inciting') score = 60;
    if (b.visualIntent === 'real-photo') score -= 18; // Prefer free verified archive photos for pure real-photo beats
    return { idx, score };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  for (const item of scored.slice(0, maxVeoClips)) {
    chosen.add(item.idx);
  }
  return chosen;
}
