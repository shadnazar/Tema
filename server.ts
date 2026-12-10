import 'dotenv/config';
import { execFile } from 'child_process';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';
import { GoogleGenAI, Type } from '@google/genai';
import {
  appendUploadChunk,
  createUploadJob,
  finalizeSourceJob,
  getEditorEngineStatus,
  getJob,
  planLogicalVideoCuts,
  PlannedVideoClip,
  renderPlannedClipsWithFFmpeg,
  resolveJobPath,
  startGoogleDriveImportJob,
  transcribeJobWithWhisper,
} from './server/editorEngine';
import {
  discoverEdenFreeImageModels,
  enhancePromptWithGeminiDirector,
  FilmVisualBible,
  generateEdenFreeVisual,
  isEdenConfigured,
} from './server/edenVisualEngine';
import {
  fetchVerifiedImageAsDataUrl,
  isSafeRemoteImageUrl,
  resolveBestVisual,
  searchAllVisualLibraries,
  VISUAL_LIBRARIES_INFO,
} from './server/visualLibrary';
import {
  CharacterDesignSpec,
  editVideoClipWithVeo,
  generateCharacterLockedFrame,
  generateCharacterSheet,
  generateVeoBeatVideo,
  resolveVeoMediaPath,
} from './server/veoMovieEngine';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const app = express();
app.use(express.json({ limit: '36mb' }));

interface AsyncTaskRecord {
  id: string;
  status: 'running' | 'done' | 'error';
  detail: string;
  createdAt: number;
  result?: unknown;
  error?: string;
}

const asyncTasks = new Map<string, AsyncTaskRecord>();

function pruneAsyncTasks() {
  const cutoff = Date.now() - 20 * 60 * 1000;
  for (const [id, t] of asyncTasks.entries()) {
    if (t.createdAt < cutoff) asyncTasks.delete(id);
  }
}

function startAsyncTask<T>(
  initialDetail: string,
  runner: (updateDetail: (d: string) => void) => Promise<T>
): AsyncTaskRecord {
  pruneAsyncTasks();
  const id = `task_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const task: AsyncTaskRecord = {
    id,
    status: 'running',
    detail: initialDetail,
    createdAt: Date.now(),
  };
  asyncTasks.set(id, task);

  void (async () => {
    try {
      const result = await runner((d) => {
        task.detail = d;
      });
      task.result = result;
      task.status = 'done';
      task.detail = 'Completed';
    } catch (err) {
      const info = parseApiError(err);
      task.status = 'error';
      task.error = info.message;
      task.detail = info.message;
    }
  })();

  return task;
}

app.get('/api/tasks/:taskId', (req, res) => {
  const task = asyncTasks.get(String(req.params.taskId || ''));
  if (!task) {
    return res.status(404).json({ error: 'Background task not found or expired.' });
  }
  res.json({
    id: task.id,
    status: task.status,
    detail: task.detail,
    result: task.status === 'done' ? task.result : undefined,
    error: task.status === 'error' ? task.error : undefined,
  });
});

const SKILL_ROOT = path.resolve(__dirname, 'cinematic-skill');

interface ElevenVoiceResult {
  id: string;
  name: string;
  accent: string;
  description?: string;
  language: string;
  languageMatch: boolean;
  source: 'workspace' | 'library';
  publicOwnerId?: string;
  previewUrl?: string;
  recommendedModel: 'eleven_v3' | 'eleven_multilingual_v2';
}

interface LanguageMetaEntry {
  displayName: string;
  label: string;
  iso: string;
  keywords: string[];
  model: 'eleven_v3' | 'eleven_multilingual_v2';
  regionAccent: string;
  ttsDirective: string;
  scriptRegex?: RegExp;
}

const LANGUAGE_META: Record<string, LanguageMetaEntry> = {
  ml: {
    displayName: 'Malayalam',
    label: 'Malayalam (മലയാളം — Kerala native pronunciation)',
    iso: 'ml',
    keywords: ['malayalam', 'kerala', 'malayali', 'kochi', 'ernakulam'],
    model: 'eleven_v3',
    regionAccent: 'Kerala Malayalam',
    ttsDirective:
      'Speak fluent, native Kerala Malayalam (മലയാളം) with authentic pronunciation, crisp chillu consonants, and natural modern cadence.',
    scriptRegex: /[\u0D00-\u0D7F]/,
  },
  hi: {
    displayName: 'Hindi',
    label: 'Hindi (हिन्दी — Devanagari script)',
    iso: 'hi',
    keywords: ['hindi', 'hindustani', 'indian'],
    model: 'eleven_multilingual_v2',
    regionAccent: 'Standard Indian Hindi',
    ttsDirective:
      'Speak fluent, natural Indian Hindi (हिन्दी) with authentic North Indian pronunciation and clear documentary delivery.',
    scriptRegex: /[\u0900-\u097F]/,
  },
  'en-IN': {
    displayName: 'Indian English',
    label: 'Indian English',
    iso: 'en',
    keywords: ['indian', 'india'],
    model: 'eleven_multilingual_v2',
    regionAccent: 'Indian English',
    ttsDirective:
      'Speak fluent, articulate Indian English with a natural educated Indian broadcast accent and clear pacing.',
  },
  ta: {
    displayName: 'Tamil',
    label: 'Tamil (தமிழ் — Tamil script)',
    iso: 'ta',
    keywords: ['tamil', 'chennai', 'madras'],
    model: 'eleven_multilingual_v2',
    regionAccent: 'Tamil Nadu Tamil',
    ttsDirective:
      'Speak fluent, native Tamil (தமிழ்) with authentic Tamil Nadu pronunciation, clear retroflexes, and engaging cadence.',
    scriptRegex: /[\u0B80-\u0BFF]/,
  },
  te: {
    displayName: 'Telugu',
    label: 'Telugu (తెలుగు — Telugu script)',
    iso: 'te',
    keywords: ['telugu', 'hyderabad', 'andhra'],
    model: 'eleven_v3',
    regionAccent: 'Andhra/Telangana Telugu',
    ttsDirective:
      'Speak fluent, natural Telugu (తెలుగు) with authentic pronunciation and warm storytelling rhythm.',
    scriptRegex: /[\u0C00-\u0C7F]/,
  },
  bn: {
    displayName: 'Bengali',
    label: 'Bengali (বাংলা — Bengali script)',
    iso: 'bn',
    keywords: ['bengali', 'bangla', 'kolkata'],
    model: 'eleven_v3',
    regionAccent: 'Kolkata Bengali',
    ttsDirective:
      'Speak fluent, natural Indian Bengali (বাংলা) with authentic Kolkata pronunciation and rich narrative warmth.',
    scriptRegex: /[\u0980-\u09FF]/,
  },
  mr: {
    displayName: 'Marathi',
    label: 'Marathi (मराठी — Devanagari script)',
    iso: 'mr',
    keywords: ['marathi', 'maharashtra', 'mumbai', 'pune'],
    model: 'eleven_v3',
    regionAccent: 'Maharashtra Marathi',
    ttsDirective:
      'Speak fluent, natural Marathi (मराठी) with authentic Maharashtra pronunciation and crisp editorial pacing.',
    scriptRegex: /[\u0900-\u097F]/,
  },
  gu: {
    displayName: 'Gujarati',
    label: 'Gujarati (ગુજરાતી — Gujarati script)',
    iso: 'gu',
    keywords: ['gujarati', 'gujarat', 'ahmedabad'],
    model: 'eleven_v3',
    regionAccent: 'Gujarat Gujarati',
    ttsDirective:
      'Speak fluent, natural Gujarati (ગુજરાતી) with authentic Gujarat pronunciation and engaging rhythm.',
    scriptRegex: /[\u0A80-\u0AFF]/,
  },
  kn: {
    displayName: 'Kannada',
    label: 'Kannada (ಕನ್ನಡ — Kannada script)',
    iso: 'kn',
    keywords: ['kannada', 'karnataka', 'bengaluru', 'bangalore'],
    model: 'eleven_v3',
    regionAccent: 'Karnataka Kannada',
    ttsDirective:
      'Speak fluent, natural Kannada (ಕನ್ನಡ) with authentic Karnataka pronunciation and clear documentary delivery.',
    scriptRegex: /[\u0C80-\u0CFF]/,
  },
  pa: {
    displayName: 'Punjabi',
    label: 'Punjabi (ਪੰਜਾਬੀ — Gurmukhi script)',
    iso: 'pa',
    keywords: ['punjabi', 'punjab'],
    model: 'eleven_v3',
    regionAccent: 'Indian Punjabi',
    ttsDirective:
      'Speak fluent, vibrant Indian Punjabi (ਪੰਜਾਬੀ) with authentic pronunciation and lively storytelling cadence.',
    scriptRegex: /[\u0A00-\u0A7F]/,
  },
  ur: {
    displayName: 'Urdu',
    label: 'Urdu (اردو — Urdu script)',
    iso: 'ur',
    keywords: ['urdu'],
    model: 'eleven_v3',
    regionAccent: 'Hindustani Urdu',
    ttsDirective:
      'Speak fluent, eloquent Urdu (اردو) with refined pronunciation and expressive documentary gravitas.',
    scriptRegex: /[\u0600-\u06FF]/,
  },
  en: {
    displayName: 'English',
    label: 'English',
    iso: 'en',
    keywords: ['english'],
    model: 'eleven_multilingual_v2',
    regionAccent: 'Global English',
    ttsDirective: 'Speak clear, articulate documentary English with warm cinematic pacing.',
  },
};

const LANGUAGE_LABELS: Record<string, string> = Object.fromEntries(
  Object.entries(LANGUAGE_META).map(([k, v]) => [k, v.label])
);

const GEMINI_VOICE_PROFILES = [
  { id: 'Charon', name: 'Charon', role: 'Deep Documentary Narrator (Male)' },
  { id: 'Kore', name: 'Kore', role: 'Clear Editorial Host (Female)' },
  { id: 'Puck', name: 'Puck', role: 'Conversational Reels Voice (Male)' },
  { id: 'Fenrir', name: 'Fenrir', role: 'Dramatic Cinema Voice (Male)' },
  { id: 'Zephyr', name: 'Zephyr', role: 'Calm Expressive Storyteller (Female)' },
];

function buildGeminiVoicesForLanguage(langCode: string) {
  const meta = LANGUAGE_META[langCode] || LANGUAGE_META.ml;
  return GEMINI_VOICE_PROFILES.map((v) => ({
    id: v.id,
    name: v.name,
    accent: `${meta.regionAccent} · ${v.role}`,
    language: langCode,
  }));
}

async function ensureNativeLanguageText(
  rawText: string,
  langCode: string
): Promise<{ spokenText: string; wasLocalized: boolean }> {
  const meta = LANGUAGE_META[langCode];
  if (!meta || !meta.scriptRegex) {
    return { spokenText: rawText, wasLocalized: false };
  }
  // Already written in the target Indian script
  if (meta.scriptRegex.test(rawText)) {
    return { spokenText: rawText, wasLocalized: false };
  }
  // Convert English or Romanized (Manglish/Hinglish/Tanglish) text into natural native Indian script for authentic TTS
  try {
    const resp = await withModelRetry(
      ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
      (model) =>
        ai.models.generateContent({
          model,
          contents: `Convert the following narration sentence into natural, fluent spoken ${meta.label}. If it is Romanized (like Manglish/Hinglish/Tanglish), transliterate it cleanly into native ${meta.displayName} script; if it is in English, translate it naturally into spoken ${meta.displayName} script. Output ONLY the final ${meta.displayName} text with no quotes or explanation:\n\n${rawText}`,
        })
    );
    const converted = (resp.text || '').trim().replace(/^["'“”]+|["'“”]+$/g, '');
    if (converted && meta.scriptRegex.test(converted)) {
      return { spokenText: converted, wasLocalized: true };
    }
  } catch {
    // Fall back to original text if translation fails
  }
  return { spokenText: rawText, wasLocalized: false };
}

const VALID_LOOKS = ['wall', 'slate', 'charcoal', 'paper', 'studio', 'blueprint', 'night', 'crayon', 'cinema'];
const VALID_BGM_MOODS = ['documentary', 'epic', 'science', 'emotional', 'upbeat', 'off'] as const;

const FILM_BLUEPRINT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    subtitle: { type: Type.STRING },
    category: { type: Type.STRING },
    look: {
      type: Type.STRING,
      description: 'One of: wall, slate, charcoal, paper, studio, blueprint, night, crayon, cinema',
    },
    bgmMood: {
      type: Type.STRING,
      description: 'Best matching background music mood for this video: documentary, epic, science, emotional, or upbeat',
    },
    visualBible: {
      type: Type.OBJECT,
      description: 'Cohesive film-wide visual direction so every generated scene shares unified color, lighting, era, and cinematography.',
      properties: {
        colorPalette: {
          type: Type.STRING,
          description: 'Consistent English color grading palette across all scenes (e.g., "warm ochre highlights, deep teal shadows, muted terracotta")',
        },
        cinematographyStyle: {
          type: Type.STRING,
          description: 'Consistent English camera/lens style (e.g., "35mm anamorphic cinema documentary, shallow depth of field, organic film grain")',
        },
        lightingMotif: {
          type: Type.STRING,
          description: 'Consistent English lighting mood (e.g., "golden hour rim light with dramatic chiaroscuro tungsten accents")',
        },
        eraAndSetting: {
          type: Type.STRING,
          description: 'Specific historical era, geography, and authentic architectural/environmental atmosphere in English',
        },
        recurringVisualMotif: {
          type: Type.STRING,
          description: 'Signature visual symbol connecting opening and closing scenes in English',
        },
      },
      required: ['colorPalette', 'cinematographyStyle', 'lightingMotif', 'eraAndSetting'],
    },
    characterDesign: {
      type: Type.OBJECT,
      description:
        'Consistent lead protagonist / recurring narrator visual DNA so every generated movie frame and Veo video clip preserves the exact same face, age, hair, and wardrobe.',
      properties: {
        name: { type: Type.STRING, description: 'Short character role or name in English' },
        visualDna: {
          type: Type.STRING,
          description:
            'Exact recurring facial structure, age, hair, eyes, skin tone, and physical traits in English',
        },
        wardrobe: {
          type: Type.STRING,
          description: 'Consistent signature clothing/outfit worn across the film in English',
        },
        styleGuide: {
          type: Type.STRING,
          description: 'Lighting & rendering fidelity guide for character consistency in English',
        },
      },
    },
    factNotes: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    beats: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          take: { type: Type.STRING },
          narrativeRole: {
            type: Type.STRING,
            description: 'One of: cold_open, inciting, escalation, turning_point, climax, resolution',
          },
          shotType: {
            type: Type.STRING,
            description: 'Specific English camera framing (e.g., "wide establishing shot", "intimate close-up", "dramatic low-angle", "overhead aerial")',
          },
          emotionalBeat: {
            type: Type.STRING,
            description: 'Concise emotional feeling of this scene in English (e.g., "quiet wonder", "mounting suspense", "triumphant awe")',
          },
          facialExpression: {
            type: Type.STRING,
            description:
              'Specific facial acting & micro-expression for this beat in English (e.g., "wide-eyed awe with subtle parted lips and slow blink", "furrowed brow of intense focus", "warm triumphant smile")',
          },
          motionDirection: {
            type: Type.STRING,
            description:
              'Specific Veo movie camera & physical motion choreography in English (e.g., "slow 35mm dolly push-in as wind brushes hair and warm sunlight sweeps across face", "gentle handheld tracking shot following hands")',
          },
          text: { type: Type.STRING },
          spoken: { type: Type.STRING },
          hero: { type: Type.STRING },
          typed: { type: Type.STRING },
          visualType: {
            type: Type.STRING,
            description: 'One of: print, paperDoc, counter, stamp, card, bigText',
          },
          visualIntent: {
            type: Type.STRING,
            description:
              'One of: real-photo (exact real historical person, real landmark, real mission, real place), cinematic-scene (dramatic reconstruction, metaphor, abstract/future scene), or crayon-sketch (minimalist Crayon Capital stick-figure doodle).',
          },
          imageSearchQuery: {
            type: Type.STRING,
            description:
              'Crisp, concrete 2-4 word English keyword search for an exact real photograph of this beat (e.g. "Chandrayaan 3 lander", "Thumba rocket launch", "Jensen Huang NVIDIA")',
          },
          curiosityVisualQuery: {
            type: Type.STRING,
            description:
              'Dramatic 2-4 word English visual intrigue/mystery photograph query that sparks viewer curiosity for this beat (e.g. "lunar south pole crater", "rocket launch flame night", "silicon wafer macro glow")',
          },
          imagePrompt: {
            type: Type.STRING,
            description:
              'Crisp 30-55 word English visual prompt depicting the exact storytelling moment, subject action, and visual metaphor (or stick-figure Crayon doodle if Crayon style) — strictly no text, letters, or watermarks inside the image.',
          },
          headline: { type: Type.STRING },
          sublines: { type: Type.ARRAY, items: { type: Type.STRING } },
          quote: { type: Type.STRING },
          docHeader: { type: Type.STRING },
          counterValue: { type: Type.NUMBER },
          counterPrefix: { type: Type.STRING },
          counterSuffix: { type: Type.STRING },
          stampText: { type: Type.STRING },
        },
        required: [
          'take',
          'narrativeRole',
          'shotType',
          'emotionalBeat',
          'text',
          'spoken',
          'hero',
          'typed',
          'visualType',
          'imageSearchQuery',
          'imagePrompt',
        ],
      },
    },
  },
  required: ['title', 'subtitle', 'category', 'look', 'visualBible', 'factNotes', 'beats'],
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseApiError(err: unknown): { status: number; message: string; retryable: boolean } {
  const errObj = err as { status?: number; body?: string; message?: string };
  const rawMsg =
    (typeof errObj?.body === 'string' && errObj.body.trim()) ||
    (err instanceof Error ? err.message : String(err || 'Unknown error'));
  let rawStatus = Number(errObj?.status) || 500;
  let message = rawMsg;

  const extractFromParsed = (parsed: unknown) => {
    const obj = Array.isArray(parsed) ? parsed[0] : parsed;
    if (obj && typeof obj === 'object') {
      const rec = obj as {
        error?: { code?: number; message?: string };
        detail?: { message?: string };
        message?: string;
      };
      if (rec.error?.code) rawStatus = Number(rec.error.code) || rawStatus;
      if (rec.error?.message) message = String(rec.error.message);
      else if (rec.detail?.message) message = String(rec.detail.message);
      else if (rec.message) message = String(rec.message);
    }
  };

  try {
    const trimmed = rawMsg.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      extractFromParsed(JSON.parse(trimmed));
    } else {
      const arrIdx = rawMsg.indexOf('[');
      const objIdx = rawMsg.indexOf('{');
      const startIdx =
        arrIdx >= 0 && (objIdx < 0 || arrIdx < objIdx) ? arrIdx : objIdx;
      if (startIdx >= 0) {
        extractFromParsed(JSON.parse(rawMsg.slice(startIdx)));
      }
    }
  } catch {
    // Keep original message
  }

  const retryable =
    rawStatus === 503 ||
    rawStatus === 500 ||
    rawStatus === 429 ||
    /503|UNAVAILABLE|high demand|overloaded|temporarily/i.test(message);

  if (rawStatus === 503 || /UNAVAILABLE|high demand/i.test(message)) {
    return {
      status: 422,
      message: 'The AI model is temporarily experiencing high demand. Please wait a moment and try again.',
      retryable: true,
    };
  }

  if (/billing account|outstanding balance/i.test(message)) {
    message = `${message}. Please pay/reactivate billing in Google Cloud Console or choose an active paid API key in Settings > Secrets.`;
  } else if (rawStatus === 403 || /PERMISSION_DENIED|API_KEY_INVALID|API key not valid/i.test(message)) {
    message = `${message} Please check your Gemini API key and billing status in Settings > Secrets.`;
  }

  // Avoid forwarding 401/403/502/503/504 directly so reverse proxies never replace our JSON with HTML error pages
  const safeClientStatus =
    rawStatus === 401 || rawStatus === 403 || rawStatus === 502 || rawStatus === 503 || rawStatus === 504
      ? 422
      : rawStatus;

  return { status: safeClientStatus, message, retryable };
}

async function withModelRetry<T>(
  models: string[],
  run: (model: string) => Promise<T>
): Promise<T> {
  let lastErr: unknown;
  for (const model of models) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await run(model);
      } catch (err) {
        lastErr = err;
        const info = parseApiError(err);
        if (!info.retryable) {
          throw err;
        }
        if (attempt < 2) {
          await sleep(800 * Math.pow(2, attempt));
        }
      }
    }
  }
  throw lastErr;
}

// Eden AI Free-Only Visual Engine Status & On-Demand Cinematic Generator
app.get('/api/eden/status', async (_req, res) => {
  try {
    const freeModels = await discoverEdenFreeImageModels();
    res.json({
      configured: isEdenConfigured(),
      freeOnly: true,
      activeProvider: freeModels[0]?.provider || 'ovhcloud',
      activeModel: freeModels[0]?.model || 'stable-diffusion-xl-base-v10',
      freeModels,
    });
  } catch {
    res.json({
      configured: isEdenConfigured(),
      freeOnly: true,
      activeProvider: 'ovhcloud',
      activeModel: 'stable-diffusion-xl-base-v10',
      freeModels: [
        {
          provider: 'ovhcloud',
          model: 'stable-diffusion-xl-base-v10',
          label: 'OVHcloud SDXL 1.0 (Free · $0.00)',
          price: 0,
          unit: 'free',
        },
      ],
    });
  }
});

app.post('/api/eden/enhance-prompt', async (req, res) => {
  try {
    const {
      idea = '',
      storyContext = '',
      look = 'wall',
      aspectRatio = '16:9',
    } = req.body as {
      idea?: string;
      storyContext?: string;
      look?: string;
      aspectRatio?: string;
    };
    if (!idea.trim()) {
      return res.status(400).json({ error: 'Please enter a scene idea to enhance.' });
    }
    const enhancedPrompt = await enhancePromptWithGeminiDirector(ai, withModelRetry, {
      idea: String(idea),
      storyContext: String(storyContext || ''),
      look: String(look || 'wall'),
      aspectRatio: aspectRatio === '9:16' ? '9:16' : '16:9',
    });
    res.json({ enhancedPrompt });
  } catch (err) {
    const info = parseApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

app.post('/api/eden/generate', async (req, res) => {
  try {
    if (!isEdenConfigured()) {
      return res.status(400).json({
        error:
          'EDEN_API_KEY is not configured yet. Add EDEN_API_KEY in Settings > Secrets to enable free Eden AI SDXL visual generation.',
      });
    }
    const {
      prompt = '',
      headline = '',
      look = 'wall',
      aspectRatio = '16:9',
      visualBible,
      narrativeRole,
      shotType,
      emotionalBeat,
      preferredModel,
      autoEnhance = false,
      storyContext = '',
    } = req.body as {
      prompt?: string;
      headline?: string;
      look?: string;
      aspectRatio?: string;
      visualBible?: FilmVisualBible;
      narrativeRole?: string;
      shotType?: string;
      emotionalBeat?: string;
      preferredModel?: string;
      autoEnhance?: boolean;
      storyContext?: string;
    };

    if (!prompt.trim()) {
      return res.status(400).json({ error: 'Scene prompt is required.' });
    }

    const safeRatio = aspectRatio === '9:16' ? '9:16' : '16:9';
    let finalPrompt = String(prompt).trim();
    if (autoEnhance) {
      finalPrompt = await enhancePromptWithGeminiDirector(ai, withModelRetry, {
        idea: finalPrompt,
        storyContext: String(storyContext || headline || ''),
        look: String(look || 'wall'),
        aspectRatio: safeRatio,
      });
    }

    const result = await generateEdenFreeVisual({
      prompt: finalPrompt,
      headline: String(headline || ''),
      look: String(look || 'wall'),
      aspectRatio: safeRatio,
      visualBible,
      narrativeRole,
      shotType,
      emotionalBeat,
      preferredModel,
    });

    if (!result) {
      return res.status(502).json({
        error:
          'Eden AI free generation (OVHcloud SDXL) did not return an image right now. Verify your EDEN_API_KEY or try again in a few seconds.',
      });
    }

    res.json(result);
  } catch (err) {
    const info = parseApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// Multi-Library + Eden Free Visual Engine (Eden Free SDXL + AI-Verified 100M+ Real Visual Libraries + Curiosity Cinema Key-Art)
app.post('/api/film/visual', async (req, res) => {
  try {
    const {
      query = '',
      curiosityQuery = '',
      prompt = '',
      headline = '',
      look = 'wall',
      styleMode,
      visualIntent,
      aspectRatio = '16:9',
      visualSource = 'auto',
      excludeUrls = [],
      visualBible,
      narrativeRole,
      shotType,
      emotionalBeat,
    } = req.body as {
      query?: string;
      curiosityQuery?: string;
      prompt?: string;
      headline?: string;
      look?: string;
      styleMode?: 'cinema' | 'crayon';
      visualIntent?: 'real-photo' | 'cinematic-scene' | 'crayon-sketch';
      aspectRatio?: string;
      visualSource?: 'eden' | 'auto' | 'archive' | 'ai-art';
      excludeUrls?: string[];
      visualBible?: FilmVisualBible;
      narrativeRole?: string;
      shotType?: string;
      emotionalBeat?: string;
    };

    const safeRatio = aspectRatio === '9:16' ? '9:16' : '16:9';
    const safeSource =
      visualSource === 'eden' || visualSource === 'archive' || visualSource === 'ai-art'
        ? visualSource
        : 'auto';
    const safeStyleMode = styleMode === 'crayon' || look === 'crayon' ? 'crayon' : 'cinema';
    const safeIntent =
      visualIntent === 'real-photo' ||
      visualIntent === 'cinematic-scene' ||
      visualIntent === 'crayon-sketch'
        ? visualIntent
        : safeStyleMode === 'crayon'
        ? 'crayon-sketch'
        : undefined;

    const result = await resolveBestVisual({
      ai,
      withRetry: withModelRetry,
      query: String(query || ''),
      curiosityQuery: String(curiosityQuery || ''),
      prompt: String(prompt || ''),
      headline: String(headline || ''),
      look: String(look || 'wall'),
      styleMode: safeStyleMode,
      visualIntent: safeIntent,
      aspectRatio: safeRatio,
      visualSource: safeSource,
      excludeUrls: Array.isArray(excludeUrls) ? excludeUrls.map(String) : [],
      visualBible,
      narrativeRole,
      shotType,
      emotionalBeat,
    });

    res.json(result);
  } catch (err) {
    const info = parseApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// Massive Real Visual & Art Library Explorer API
app.get('/api/visuals/libraries', (_req, res) => {
  res.json({
    libraries: VISUAL_LIBRARIES_INFO,
    edenConfigured: isEdenConfigured(),
    pexelsConfigured: Boolean(process.env.PEXELS_API_KEY?.trim()),
    pixabayConfigured: Boolean(process.env.PIXABAY_API_KEY?.trim()),
  });
});

app.get('/api/visuals/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 120);
    const library = String(req.query.library || 'all').trim();
    const aspectRatio = req.query.aspectRatio === '9:16' ? '9:16' : '16:9';
    if (!q) {
      return res.json({ query: '', results: [] });
    }
    const results = await searchAllVisualLibraries({
      query: q,
      library,
      aspectRatio,
      limit: 24,
    });
    res.json({ query: q, library, results });
  } catch (err) {
    const info = parseApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

app.get('/api/visuals/proxy', async (req, res) => {
  try {
    const rawUrl = String(req.query.url || '').trim();
    if (!isSafeRemoteImageUrl(rawUrl)) {
      return res.status(400).json({ error: 'Unsupported image host.' });
    }
    const fetched = await fetchVerifiedImageAsDataUrl(rawUrl);
    if (!fetched) {
      return res.status(404).json({ error: 'Image unavailable.' });
    }
    const b64 = fetched.dataUrl.split(',')[1] || '';
    const buf = Buffer.from(b64, 'base64');
    res.setHeader('Content-Type', fetched.mime);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(buf);
  } catch {
    res.status(502).json({ error: 'Image proxy failed.' });
  }
});

app.post('/api/visuals/fetch-dataurl', async (req, res) => {
  try {
    const { url = '', credit = '' } = req.body as { url?: string; credit?: string };
    if (!isSafeRemoteImageUrl(url)) {
      return res.status(400).json({ error: 'Image URL is not from an allowed visual library.' });
    }
    const fetched = await fetchVerifiedImageAsDataUrl(url);
    if (!fetched) {
      return res.status(404).json({ error: 'Could not load image from visual library.' });
    }
    res.json({ imageDataUrl: fetched.dataUrl, credit: String(credit || ''), matchedUrl: url });
  } catch (err) {
    const info = parseApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// ============================================================================
// OpenAI Whisper (vendor/whisper) + FFmpeg Smart Video Editor & Multi-Clip Engine
// ============================================================================

app.get('/api/editor/engine-status', async (_req, res) => {
  try {
    const status = await getEditorEngineStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Status check failed' });
  }
});

app.post('/api/editor/upload/init', (req, res) => {
  try {
    const { fileName = 'video.mp4', totalBytes = 0 } = req.body as {
      fileName?: string;
      totalBytes?: number;
    };
    const job = createUploadJob(String(fileName), Number(totalBytes) || 0);
    res.json({ jobId: job.id, job });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Upload init failed' });
  }
});

app.post(
  '/api/editor/upload/chunk',
  express.raw({ type: 'application/octet-stream', limit: '16mb' }),
  async (req, res) => {
    try {
      const jobId = String(req.query.jobId || '');
      const rawOffset = req.query.offset;
      const offset =
        rawOffset !== undefined && rawOffset !== '' && Number.isFinite(Number(rawOffset))
          ? Number(rawOffset)
          : undefined;
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buf.length === 0) {
        return res.status(400).json({ error: 'Empty chunk payload.' });
      }
      const job = await appendUploadChunk(jobId, buf, offset);
      res.json({
        jobId: job.id,
        receivedBytes: job.receivedBytes,
        progressPct: job.progressPct,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Chunk upload failed' });
    }
  }
);

app.post('/api/editor/upload/complete', async (req, res) => {
  try {
    const { jobId = '' } = req.body as { jobId?: string };
    const job = getJob(jobId);
    if (!job) return res.status(404).json({ error: 'Upload job not found.' });
    await finalizeSourceJob(job);
    res.json({ job });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to inspect uploaded file.' });
  }
});

app.post('/api/editor/import-drive', (req, res) => {
  try {
    const { driveUrl = '' } = req.body as { driveUrl?: string };
    const job = startGoogleDriveImportJob(String(driveUrl));
    res.json({ jobId: job.id, job });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Google Drive import failed.' });
  }
});

app.get('/api/editor/job/:jobId', (req, res) => {
  const job = getJob(String(req.params.jobId || ''));
  if (!job) return res.status(404).json({ error: 'Editor job not found.' });
  res.json({ job });
});

app.post('/api/editor/transcribe', async (req, res) => {
  try {
    const { jobId = '', language = 'auto', asyncMode = true } = req.body as {
      jobId?: string;
      language?: string;
      asyncMode?: boolean;
    };
    const job = getJob(jobId);
    if (!job) return res.status(404).json({ error: 'Video job not found.' });

    if (asyncMode !== false) {
      if (job.status === 'transcribing') {
        return res.status(202).json({ job, started: true });
      }
      job.status = 'transcribing';
      job.error = undefined;
      job.progressPct = 8;
      job.stageDetail = 'Extracting 16kHz mono speech track with FFmpeg & Whisper...';

      void transcribeJobWithWhisper(job, ai, withModelRetry, String(language || 'auto'), ttsAi).catch(
        (err) => {
          const info = parseApiError(err);
          job.status = 'error';
          job.error = info.message;
          job.stageDetail = info.message;
        }
      );

      return res.status(202).json({ job, started: true });
    }

    await transcribeJobWithWhisper(job, ai, withModelRetry, String(language || 'auto'), ttsAi);
    res.json({ job });
  } catch (err) {
    const info = parseApiError(err);
    const job = getJob(String(req.body?.jobId || ''));
    if (job) {
      job.status = 'error';
      job.error = info.message;
      job.stageDetail = info.message;
    }
    res.status(info.status).json({ error: info.message });
  }
});

app.post('/api/editor/plan-clips', async (req, res) => {
  try {
    const {
      jobId = '',
      strategy = 'multi-clip',
      maxClips = 3,
      targetClipSec = 30,
      combineCinematicVisuals = true,
      userDirection = '',
      asyncTask = false,
    } = req.body as {
      jobId?: string;
      strategy?: 'multi-clip' | 'single-highlight' | 'chapters';
      maxClips?: number;
      targetClipSec?: number;
      combineCinematicVisuals?: boolean;
      userDirection?: string;
      asyncTask?: boolean;
    };
    const job = getJob(jobId);
    if (!job) return res.status(404).json({ error: 'Video job not found.' });
    const safeStrategy =
      strategy === 'single-highlight' || strategy === 'chapters' ? strategy : 'multi-clip';

    const runPlan = async () => {
      try {
        const clips = await planLogicalVideoCuts({
          job,
          ai,
          withRetry: withModelRetry,
          strategy: safeStrategy,
          maxClips: Number(maxClips) || 3,
          targetClipSec: Number(targetClipSec) || 30,
          combineCinematicVisuals: Boolean(combineCinematicVisuals),
          userDirection: String(userDirection || ''),
        });
        return { job, clips };
      } catch (err) {
        const info = parseApiError(err);
        job.status = 'error';
        job.error = info.message;
        job.stageDetail = info.message;
        throw err;
      }
    };

    if (asyncTask) {
      const task = startAsyncTask('Planning logical multi-clip cuts & matching visuals...', () =>
        runPlan()
      );
      return res.status(202).json({ asyncTaskId: task.id, detail: task.detail });
    }

    const out = await runPlan();
    res.json(out);
  } catch (err) {
    const info = parseApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

app.post('/api/editor/render-clips', async (req, res) => {
  try {
    const {
      jobId = '',
      clips = [],
      qualityMode = 'lossless',
      veoBrollEnabled = false,
      asyncMode = true,
    } = req.body as {
      jobId?: string;
      clips?: PlannedVideoClip[];
      qualityMode?: 'lossless' | 'cinema-1080p' | 'reels-9x16' | 'hybrid-cinematic';
      veoBrollEnabled?: boolean;
      asyncMode?: boolean;
    };
    const job = getJob(jobId);
    if (!job) return res.status(404).json({ error: 'Video job not found.' });
    const safeMode =
      qualityMode === 'cinema-1080p' ||
      qualityMode === 'reels-9x16' ||
      qualityMode === 'hybrid-cinematic'
        ? qualityMode
        : 'lossless';
    const targetClips = Array.isArray(clips) && clips.length > 0 ? clips : job.plannedClips || [];

    if (asyncMode !== false) {
      if (job.status === 'rendering') {
        return res.status(202).json({ job, started: true });
      }
      job.status = 'rendering';
      job.error = undefined;
      job.progressPct = 10;
      job.stageDetail = `Starting FFmpeg render (${safeMode})${veoBrollEnabled ? ' + Veo B-Roll' : ''}...`;

      void renderPlannedClipsWithFFmpeg({
        job,
        clips: targetClips,
        qualityMode: safeMode,
        veoBrollEnabled: Boolean(veoBrollEnabled),
        ai,
      }).catch((err) => {
        const info = parseApiError(err);
        job.status = 'error';
        job.error = info.message;
        job.stageDetail = info.message;
      });

      return res.status(202).json({ job, started: true });
    }

    const renderedClips = await renderPlannedClipsWithFFmpeg({
      job,
      clips: targetClips,
      qualityMode: safeMode,
      veoBrollEnabled: Boolean(veoBrollEnabled),
      ai,
    });
    res.json({ job, renderedClips });
  } catch (err) {
    const info = parseApiError(err);
    const job = getJob(String(req.body?.jobId || ''));
    if (job) {
      job.status = 'error';
      job.error = info.message;
      job.stageDetail = info.message;
    }
    res.status(info.status).json({ error: info.message });
  }
});

// Fuse any Whisper-cut clip's real speech audio + curated visual library artwork into a Cinematic Stage FilmProject blueprint
app.post('/api/editor/clip-to-cinematic', async (req, res) => {
  try {
    const {
      jobId = '',
      clip,
      aspectRatio = '9:16',
      look = 'wall',
    } = req.body as {
      jobId?: string;
      clip?: PlannedVideoClip;
      aspectRatio?: '9:16' | '16:9';
      look?: string;
    };
    const job = getJob(jobId);
    if (!job || !clip || !clip.segments?.length) {
      return res.status(400).json({ error: 'Valid job and planned clip are required.' });
    }

    const safeRatio = aspectRatio === '16:9' ? '16:9' : '9:16';
    const safeLook = VALID_LOOKS.includes(look) ? look : 'wall';
    const beatAudio: Array<{ audioUrl?: string; duration?: number }> = [];
    const beatVisuals: Array<{ imageDataUrl?: string; credit?: string }> = [];
    const usedUrls: string[] = [];

    for (let i = 0; i < clip.segments.length; i++) {
      const seg = clip.segments[i];
      const segDur = Math.max(0.8, seg.end - seg.start);
      const segAudioPath = resolveJobPath(job.id, `cin_seg_${Date.now()}_${i}.mp3`);

      // Extract the speaker's authentic original audio slice via FFmpeg & probe exact duration
      try {
        await execFileAsync('ffmpeg', [
          '-y',
          '-ss',
          seg.start.toFixed(3),
          '-i',
          job.sourcePath,
          '-t',
          segDur.toFixed(3),
          '-vn',
          '-af',
          'aresample=async=1:first_pts=0',
          '-ac',
          '2',
          '-ar',
          '44100',
          '-b:a',
          '128k',
          segAudioPath,
        ]);
        let exactDur = segDur;
        try {
          const { stdout } = await execFileAsync('ffprobe', [
            '-v',
            'error',
            '-show_entries',
            'format=duration',
            '-of',
            'default=noprint_wrappers=1:nokey=1',
            segAudioPath,
          ]);
          const probed = Number((stdout || '').trim());
          if (Number.isFinite(probed) && probed > 0.25) {
            exactDur = probed;
          }
        } catch {
          // keep segDur
        }
        const buf = fs.readFileSync(segAudioPath);
        beatAudio.push({
          audioUrl: `data:audio/mpeg;base64,${buf.toString('base64')}`,
          duration: Number(exactDur.toFixed(2)),
        });
        fs.rmSync(segAudioPath, { force: true });
      } catch {
        beatAudio.push({ duration: Number(segDur.toFixed(2)) });
      }

      // Match real visual from overlays or live visual libraries (or extract a crisp HD frame from the source video itself!)
      const matchedOverlay = clip.overlays?.[i % Math.max(1, clip.overlays?.length || 1)];
      let resolvedVis: { imageDataUrl?: string; credit?: string } = {};

      if (matchedOverlay?.imageUrl && !usedUrls.includes(matchedOverlay.imageUrl)) {
        const fetched = await fetchVerifiedImageAsDataUrl(matchedOverlay.imageUrl);
        if (fetched) {
          usedUrls.push(matchedOverlay.imageUrl);
          resolvedVis = { imageDataUrl: fetched.dataUrl, credit: matchedOverlay.credit };
        }
      }

      if (!resolvedVis.imageDataUrl) {
        const query = matchedOverlay?.visualQuery || clip.title;
        const vis = await resolveBestVisual({
          ai,
          withRetry: withModelRetry,
          query,
          prompt: seg.text,
          headline: matchedOverlay?.headline || clip.title,
          look: safeLook,
          aspectRatio: safeRatio,
          visualSource: 'auto',
          excludeUrls: usedUrls,
        });
        if (vis.matchedUrl) usedUrls.push(vis.matchedUrl);
        resolvedVis = { imageDataUrl: vis.imageDataUrl, credit: vis.credit };
      }

      beatVisuals.push(resolvedVis);
    }

    const beats = clip.segments.map((seg, idx) => {
      const ov = clip.overlays?.[idx];
      return {
        take: `Cut ${String(idx + 1).padStart(2, '0')} · ${seg.role.toUpperCase()}`,
        text: seg.text,
        spoken: seg.text,
        hero: ov?.headline || `${seg.role} beat`,
        typed: ov?.headline || clip.title,
        visualType: (idx === 0 ? 'bigText' : seg.role === 'climax' ? 'stamp' : 'print') as
          | 'bigText'
          | 'stamp'
          | 'print',
        imageSearchQuery: ov?.visualQuery || clip.title,
        headline: ov?.headline || clip.title,
        stampText: seg.role === 'climax' ? 'KEY MOMENT' : undefined,
      };
    });

    res.json({
      blueprint: {
        title: clip.title,
        subtitle: clip.hook || clip.rationale,
        category: 'Whisper + Cinematic Hybrid',
        language: job.language || 'en',
        look: safeLook,
        bgmMood: clip.bgmMood || 'documentary',
        factNotes: [
          `Cut directly from ${job.sourceName} via Whisper + FFmpeg (${clip.segments.length} structural segments).`,
          clip.rationale,
        ].filter(Boolean),
        beats,
      },
      beatAudio,
      beatVisuals,
    });
  } catch (err) {
    const info = parseApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// HTTP Range-enabled media streamer & direct download for source video, poster frames, and FFmpeg-rendered MP4 cuts
app.get('/api/editor/media/:jobId/:fileName', (req, res) => {
  try {
    const jobId = String(req.params.jobId || '');
    const fileName = String(req.params.fileName || '');
    const targetPath = resolveJobPath(jobId, fileName);
    if (!fs.existsSync(targetPath)) {
      return res.status(404).json({ error: 'Media file not found.' });
    }

    const stat = fs.statSync(targetPath);
    const ext = path.extname(targetPath).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.mp4': 'video/mp4',
      '.mov': 'video/quicktime',
      '.webm': 'video/webm',
      '.mkv': 'video/x-matroska',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.mp3': 'audio/mpeg',
    };
    const contentType = mimeMap[ext] || 'application/octet-stream';

    if (req.query.download === '1') {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${path.basename(targetPath).replace(/"/g, '')}"`
      );
    }

    const range = req.headers.range;
    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
      if (Number.isNaN(start) || start >= stat.size || end >= stat.size) {
        return res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
      }
      const chunkSize = end - start + 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': contentType,
      });
      fs.createReadStream(targetPath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': stat.size,
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
      });
      fs.createReadStream(targetPath).pipe(res);
    }
  } catch {
    res.status(400).json({ error: 'Invalid media request.' });
  }
});

// Inspect files inside the cloned cinematic-skill repository
app.get('/api/skill/files', (_req, res) => {
  try {
    if (!fs.existsSync(SKILL_ROOT)) {
      return res.json({ available: false, files: [] });
    }
    const results: { path: string; size: number; category: string }[] = [];
    const walk = (dir: string, rel = '') => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue;
        const full = path.join(dir, entry.name);
        const relPath = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          walk(full, relPath);
        } else {
          const stat = fs.statSync(full);
          const category = relPath.includes('/references/')
            ? 'Reference'
            : relPath.includes('/scripts/')
            ? 'Python Script'
            : relPath.includes('/assets/')
            ? 'Asset Template'
            : 'Repository';
          results.push({ path: relPath, size: stat.size, category });
        }
      }
    };
    walk(SKILL_ROOT);
    res.json({
      available: true,
      repoUrl: 'https://github.com/Moh4696/cinematic-skill.git',
      files: results,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list skill files' });
  }
});

app.get('/api/skill/file', (req, res) => {
  const relPath = String(req.query.path || '');
  if (!relPath || relPath.includes('..') || path.isAbsolute(relPath)) {
    return res.status(400).json({ error: 'Invalid file path' });
  }
  const target = path.resolve(SKILL_ROOT, relPath);
  if (
    !target.startsWith(SKILL_ROOT + path.sep) ||
    !fs.existsSync(target) ||
    fs.statSync(target).isDirectory()
  ) {
    return res.status(404).json({ error: 'File not found' });
  }
  const ext = path.extname(target).toLowerCase();
  if (['.webp', '.png', '.jpg', '.jpeg'].includes(ext)) {
    return res.status(400).json({ error: 'Binary media preview not available as text' });
  }
  const content = fs.readFileSync(target, 'utf8');
  res.json({ path: relPath, content: content.slice(0, 32000) });
});

// Language-aware ElevenLabs Voice Discovery (queries Voice Library & workspace for the exact selected language)
const cachedVoicesByLang = new Map<
  string,
  { voices: ElevenVoiceResult[]; fetchedAt: number }
>();

interface ElevenSharedVoiceRaw {
  voice_id?: string;
  public_owner_id?: string;
  name?: string;
  accent?: string;
  language?: string;
  gender?: string;
  use_case?: string;
  descriptive?: string;
  description?: string;
  preview_url?: string;
  verified_languages?: { language?: string; model_id?: string; accent?: string }[];
}

interface ElevenWorkspaceVoiceRaw {
  voice_id?: string;
  name?: string;
  description?: string;
  preview_url?: string;
  labels?: Record<string, string>;
  verified_languages?: { language?: string; model_id?: string; accent?: string }[];
}

async function discoverElevenVoicesForLanguage(
  elevenKey: string,
  langCode: string,
  customSearch = ''
): Promise<ElevenVoiceResult[]> {
  const meta = LANGUAGE_META[langCode] || LANGUAGE_META.ml;
  const cacheKey = `${langCode}:${customSearch.trim().toLowerCase()}`;
  const cached = cachedVoicesByLang.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) {
    return cached.voices;
  }

  const results = new Map<string, ElevenVoiceResult>();

  const matchesLanguageText = (haystack: string): boolean => {
    const lower = haystack.toLowerCase();
    return meta.keywords.some((kw) => lower.includes(kw));
  };

  // 1. Check user's own ElevenLabs workspace voices that specifically match the requested language
  try {
    const wsResp = await fetch('https://api.elevenlabs.io/v1/voices', {
      headers: { 'xi-api-key': elevenKey },
    });
    if (wsResp.ok) {
      const wsData = (await wsResp.json()) as { voices?: ElevenWorkspaceVoiceRaw[] };
      for (const v of wsData.voices || []) {
        if (!v.voice_id || !v.name) continue;
        const verifiedLangs = (v.verified_languages || []).map((vl) =>
          String(vl.language || '').toLowerCase()
        );
        const labelBlob = [
          v.name,
          v.description,
          v.labels?.language,
          v.labels?.accent,
          v.labels?.description,
          v.labels?.use_case,
        ]
          .filter(Boolean)
          .join(' ');

        const isDirectLangMatch =
          (langCode === 'en-IN'
            ? matchesLanguageText(labelBlob)
            : verifiedLangs.includes(meta.iso) ||
              String(v.labels?.language || '').toLowerCase() === meta.iso ||
              matchesLanguageText(labelBlob));

        if (isDirectLangMatch) {
          results.set(v.voice_id, {
            id: v.voice_id,
            name: v.name,
            accent:
              [v.labels?.accent, v.labels?.use_case, v.labels?.description]
                .filter(Boolean)
                .slice(0, 2)
                .join(' · ') || `${meta.keywords[0]} · Workspace`,
            description: v.description || undefined,
            language: langCode,
            languageMatch: true,
            source: 'workspace',
            previewUrl: v.preview_url || undefined,
            recommendedModel: meta.model,
          });
        }
      }
    }
  } catch {
    // Continue to public shared voice library discovery
  }

  // 2. Query ElevenLabs Public Voice Library filtered strictly by the selected language
  const sharedQueries: URLSearchParams[] = [];
  if (customSearch.trim()) {
    const p = new URLSearchParams({
      page_size: '20',
      search: customSearch.trim().slice(0, 60),
    });
    if (langCode !== 'en-IN') p.set('language', meta.iso);
    sharedQueries.push(p);
  } else {
    if (langCode === 'en-IN') {
      sharedQueries.push(
        new URLSearchParams({ language: 'en', accent: 'indian', page_size: '20' })
      );
    } else {
      sharedQueries.push(new URLSearchParams({ language: meta.iso, page_size: '20' }));
      sharedQueries.push(
        new URLSearchParams({ search: meta.keywords[0], page_size: '20' })
      );
    }
  }

  for (const params of sharedQueries) {
    try {
      const libResp = await fetch(
        `https://api.elevenlabs.io/v1/shared-voices?${params.toString()}`,
        {
          headers: { 'xi-api-key': elevenKey },
        }
      );
      if (!libResp.ok) continue;
      const libData = (await libResp.json()) as { voices?: ElevenSharedVoiceRaw[] };
      for (const sv of libData.voices || []) {
        if (!sv.voice_id || !sv.name || results.has(sv.voice_id)) continue;
        const verifiedMatch = (sv.verified_languages || []).some(
          (vl) => String(vl.language || '').toLowerCase() === meta.iso
        );
        const textBlob = [sv.name, sv.accent, sv.language, sv.description, sv.descriptive]
          .filter(Boolean)
          .join(' ');
        const isMatched =
          String(sv.language || '').toLowerCase() === meta.iso ||
          verifiedMatch ||
          matchesLanguageText(textBlob);

        if (!isMatched && !customSearch.trim()) continue;

        const accentParts = [
          sv.accent,
          sv.gender,
          sv.use_case ? sv.use_case.replace(/_/g, ' ') : undefined,
        ].filter(Boolean);

        results.set(sv.voice_id, {
          id: sv.voice_id,
          name: sv.name,
          accent: accentParts.slice(0, 3).join(' · ') || `${meta.keywords[0]} Voice Library`,
          description: sv.description || sv.descriptive || undefined,
          language: langCode,
          languageMatch: true,
          source: 'library',
          publicOwnerId: sv.public_owner_id || undefined,
          previewUrl: sv.preview_url || undefined,
          recommendedModel: meta.model,
        });
      }
      if (results.size >= 12) break;
    } catch {
      // Continue gracefully
    }
  }

  const finalVoices = Array.from(results.values()).slice(0, 24);
  cachedVoicesByLang.set(cacheKey, { voices: finalVoices, fetchedAt: Date.now() });
  return finalVoices;
}

app.get('/api/voice/providers', async (req, res) => {
  const rawLang = String(req.query.language || 'ml');
  const langCode = LANGUAGE_META[rawLang] ? rawLang : 'ml';
  const search = String(req.query.search || '').trim().slice(0, 60);
  const meta = LANGUAGE_META[langCode];
  const elevenKey = process.env.ELEVENLABS_API_KEY?.trim();
  const elevenlabsConfigured = Boolean(elevenKey);

  let elevenVoices: ElevenVoiceResult[] = [];
  if (elevenKey) {
    elevenVoices = await discoverElevenVoicesForLanguage(elevenKey, langCode, search);
  }

  res.json({
    elevenlabsConfigured,
    language: langCode,
    recommendedModel: meta.model,
    elevenVoices,
    languageMatchedCount: elevenVoices.length,
    geminiVoices: buildGeminiVoicesForLanguage(langCode),
  });
});

function getDurationPlan(targetDurationSec?: number, fallbackBeats?: number) {
  const sec = Number(targetDurationSec);
  if (sec === 20) {
    return { sec: 20 as const, beats: 4, wordsMin: 10, wordsMax: 13, label: '20-second crisp Reel/Short' };
  }
  if (sec === 30) {
    return { sec: 30 as const, beats: 6, wordsMin: 11, wordsMax: 15, label: '30-second punchy Reel/Short' };
  }
  if (sec === 60) {
    return { sec: 60 as const, beats: 10, wordsMin: 14, wordsMax: 19, label: '1-minute short documentary' };
  }
  if (sec === 300) {
    return { sec: 300 as const, beats: 20, wordsMin: 34, wordsMax: 44, label: '5-minute deep documentary' };
  }
  const beats = Math.max(4, Math.min(20, Number(fallbackBeats) || 6));
  return { sec: 30 as const, beats, wordsMin: 11, wordsMax: 16, label: `${beats}-beat documentary` };
}

function inferBgmMood(style: string, look: string, rawMood?: string): string {
  if (rawMood && (VALID_BGM_MOODS as readonly string[]).includes(rawMood)) return rawMood;
  if (style === 'crayon' || look === 'crayon') return 'upbeat';
  if (style === 'cinema' || look === 'cinema') return 'epic';
  if (style === 'space' || look === 'night') return 'epic';
  if (style === 'science' || look === 'blueprint') return 'science';
  if (style === 'explainer' || look === 'studio') return 'upbeat';
  return 'documentary';
}

const STORY_ARC_GUIDES: Record<string, string> = {
  investigative:
    'Investigative Documentary Arc: Open with a startling clue or paradox (cold_open) -> uncover hidden stakes (inciting) -> lay out escalating evidence & numbers (escalation) -> reveal the unexpected twist (turning_point) -> deliver the decisive proof (climax) -> close with lasting significance (resolution).',
  'hero-journey':
    'Emotional Hero Journey Arc: Establish the ordinary world and impossible dream (cold_open) -> the catalytic challenge or setback (inciting) -> relentless struggle and sacrifice (escalation) -> the darkest hour turning point (turning_point) -> breathtaking triumph (climax) -> resonant legacy reflection (resolution).',
  'mystery-reveal':
    'Mystery & Revelation Arc: Open in medias res with an unanswered enigma (cold_open) -> trace the first strange lead (inciting) -> deepen the puzzle with conflicting clues (escalation) -> crack the hidden truth (turning_point) -> showcase the full revelation (climax) -> linger on the eerie or awe-inspiring takeaway (resolution).',
  'viral-explainer':
    'Fast Viral Retention Arc (Crayon Capital / Quiet Wolf style): Hook viewers in the first 2 seconds with a bold relatable question or contrast (cold_open) -> simplify the core mechanism like explaining to a sharp 10-year-old (inciting) -> stack 2-3 punchy visual metaphors & numbers (escalation) -> deliver the "aha!" plot twist (turning_point & climax) -> end with a sharp mic-drop insight (resolution).',
};

function buildRegionalColloquialRule(langCode: string, langLabel: string, isCrayon: boolean): string {
  const isIndic = ['ml', 'hi', 'ta', 'te', 'kn', 'bn', 'mr', 'gu', 'pa', 'ur'].includes(langCode);
  if (isCrayon && isIndic) {
    return `REGIONAL CRAYON EXPLAINER VOICE (${langLabel}): Write in crisp, natural, colloquial everyday spoken ${langLabel} (like a charismatic Kerala/Indian YouTube explainer talking to a friend over chai — NOT stiff newsreader or textbook prose!). Use relatable local analogies (crores/lakhs, everyday examples) while keeping sentences short, rhythmic, and super easy to speak aloud.`;
  }
  if (isIndic) {
    return `REGIONAL STORYTELLING VOICE (${langLabel}): Write natural, evocative spoken ${langLabel} native script that flows smoothly when narrated aloud — avoid clunky literal English translations.`;
  }
  if (isCrayon) {
    return `CRAYON EXPLAINER VOICE: Write witty, dead-simple ELI5 narration (like Crayon Capital / Quiet Wolf) — short punchy sentences, vivid everyday metaphors, zero corporate jargon, instant curiosity hooks.`;
  }
  return `Make each narration beat natural, dramatic, and authentic to speak aloud in ${langLabel}.`;
}

// Generate a cinematic film directly from a user-provided script (preserving script language & wording)
app.post('/api/film/from-script', async (req, res) => {
  try {
    const {
      title = '',
      script,
      look = 'wall',
      language = 'ml',
      style = 'documentary',
      storyArc = 'investigative',
      aspectRatio = '9:16',
      targetDurationSec = 30,
    } = req.body as {
      title?: string;
      script?: string;
      look?: string;
      language?: string;
      style?: string;
      storyArc?: string;
      aspectRatio?: string;
      targetDurationSec?: number;
    };

    if (!script || !script.trim()) {
      return res.status(400).json({ error: 'Please paste or write a narration script.' });
    }

    const langLabel = LANGUAGE_LABELS[language] || language;
    const isCrayon = style === 'crayon' || look === 'crayon';
    const isCinemaMovie = !isCrayon && (style === 'cinema' || look === 'cinema');
    const safeLook = isCrayon ? 'crayon' : isCinemaMovie ? 'cinema' : VALID_LOOKS.includes(look) ? look : 'wall';
    const plan = getDurationPlan(targetDurationSec);
    const arcGuide = STORY_ARC_GUIDES[isCrayon ? 'viral-explainer' : storyArc] || STORY_ARC_GUIDES.investigative;
    const voiceRule = buildRegionalColloquialRule(language, langLabel, isCrayon);

    const visualDirectionRule = isCrayon
      ? `For EVERY beat, set visualIntent="crayon-sketch", provide expressive "facialExpression" & "motionDirection", craft a playful 25-45 word English stick-figure metaphor "imagePrompt" (ONE expressive black-ink stickman character + ONE bold visual prop on clean cream sketchbook paper with crimson/yellow wax crayon highlights — ZERO text or letters inside the drawing!), and keep visualType mostly "print" mixed with 1-2 punchy "counter" or "stamp" beats.`
      : isCinemaMovie
      ? `CINEMA MOVIE MODE: Set visualType="print" on at least 85% of beats so the film plays like a seamless full-bleed motion picture. Define a vivid recurring "characterDesign" (name, visualDna, wardrobe, styleGuide) so the lead character stays visually identical across every shot. For EVERY beat, choreograph a specific "facialExpression" (e.g., quiet determination, awe, emotional micro-expression), a cinematic "motionDirection" (smooth dolly push-in, tracking shot, wind/light motion), a "shotType" keeping faces in the upper two-thirds cleanly above the subtitle safe zone, set visualIntent="cinematic-scene", and write a 35-55 word English "imagePrompt" with ZERO text or letters inside the frame.`
      : `For EVERY beat, set visualIntent="real-photo" whenever the beat depicts a real historical person, real landmark, real company/mission, or real place, and visualIntent="cinematic-scene" for dramatic reconstructions or abstract moments. Choreograph a DISTINCT English "shotType", "facialExpression", "motionDirection", "emotionalBeat", a UNIQUE 2-4 word English "imageSearchQuery", AND a tight 30-55 word front-loaded English "imagePrompt" (zero text/letters).`;

    const prompt = `Turn the following user-written narration script into an intelligently structured ${
      isCrayon
        ? 'Crayon Capital style stick-figure explainer'
        : isCinemaMovie
        ? 'full-bleed theatrical AI cinema movie'
        : 'cinematic documentary'
    } storyboard.

Language: ${langLabel}
Preferred Title: ${title.trim() || '(infer a crisp 2-5 word title in the script language)'}
Style: ${style}
Storytelling Architecture: ${arcGuide}
Visual Look: ${safeLook}
Aspect Ratio: ${aspectRatio}
Target Runtime: ${plan.label} (~${plan.sec} seconds, aim for ${Math.max(4, Math.min(20, plan.beats))} well-paced beats)

USER SCRIPT:
"""
${script.trim().slice(0, 12000)}
"""

Strict Storytelling & Visual Continuity Rules:
1. Build a unified "visualBible" AND a consistent "characterDesign" FIRST (${
      isCrayon
        ? 'warm cream sketchbook paper #FBF8F1, bold black felt-tip ink stick figures, crimson red and golden yellow wax crayon accents'
        : 'colorPalette, cinematographyStyle, lightingMotif, eraAndSetting, recurringVisualMotif + recurring protagonist visualDna & wardrobe in English'
    }).
2. Segment the user's script logically to fit ~${plan.sec} seconds (${Math.max(4, plan.beats - 2)} to ${Math.min(22, plan.beats + 2)} cohesive narration beats) with deliberate narrativeRole progression (cold_open -> inciting -> escalation -> turning_point -> climax -> resolution). Write "text" and "spoken" naturally in ${langLabel} native script (if the user pasted English or Romanized text like Manglish/Hinglish/Tanglish while selecting ${langLabel}, naturally translate/transliterate it into authentic spoken ${langLabel} script).
3. ${voiceRule}
4. ${isCinemaMovie ? 'Keep nearly all beats as full-bleed "print" movie shots (at most 1 "counter" if a big stat appears) so every moment feels like real cinema.' : 'Make at least 60% of beats visual "print" beats, woven thoughtfully with "counter" (exact number mentioned in script), "paperDoc" (archival quote), "stamp" (dramatic verdict), and "card".'}
5. ${visualDirectionRule}
6. Choose the best matching "bgmMood" from: documentary, epic, science, emotional, upbeat.
7. Keep "headline" and "typed" concise (2-5 words) in ${langLabel} so they look bold and readable on ${aspectRatio} screens.`;

    const response = await withModelRetry(
      ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
      (model) =>
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction: isCrayon
              ? 'You are the creative director of Crayon Capital, turning scripts into viral, witty, dead-simple stick-figure visual explainers in any language.'
              : isCinemaMovie
              ? 'You are a theatrical feature-film director and cinematographer choreographing emotionally gripping, character-consistent motion pictures with expressive facial acting and seamless camera movement.'
              : 'You are an acclaimed multilingual documentary film director and director of photography who choreographs scripts into emotionally gripping, visually unified cinematic storyboards.',
            responseMimeType: 'application/json',
            responseSchema: FILM_BLUEPRINT_SCHEMA,
          },
        })
    );

    const parsed = JSON.parse((response.text || '').trim());
    parsed.look = isCrayon
      ? 'crayon'
      : isCinemaMovie
      ? 'cinema'
      : VALID_LOOKS.includes(parsed.look)
      ? parsed.look
      : safeLook;
    parsed.bgmMood = inferBgmMood(style, parsed.look, parsed.bgmMood);
    parsed.language = language;
    parsed.targetDuration = plan.sec;
    if (title.trim()) {
      parsed.title = title.trim();
    }
    res.json(parsed);
  } catch (err) {
    const info = parseApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// Generate a complete cinematic-skill or Crayon Explainer film blueprint from a topic premise in any selected language
app.post('/api/film/generate', async (req, res) => {
  try {
    const {
      topic,
      style = 'documentary',
      storyArc = 'investigative',
      look = 'wall',
      beatCount,
      targetDurationSec = 30,
      language = 'ml',
      aspectRatio = '9:16',
    } = req.body as {
      topic?: string;
      style?: string;
      storyArc?: string;
      look?: string;
      beatCount?: number;
      targetDurationSec?: number;
      language?: string;
      aspectRatio?: string;
    };

    if (!topic || !topic.trim()) {
      return res.status(400).json({ error: 'Please provide a film topic or premise.' });
    }

    const plan = getDurationPlan(targetDurationSec, beatCount);
    const langLabel = LANGUAGE_LABELS[language] || language;
    const isCrayon = style === 'crayon' || look === 'crayon';
    const isCinemaMovie = !isCrayon && (style === 'cinema' || look === 'cinema');
    const safeLook = isCrayon ? 'crayon' : isCinemaMovie ? 'cinema' : VALID_LOOKS.includes(look) ? look : 'wall';
    const arcGuide = STORY_ARC_GUIDES[isCrayon ? 'viral-explainer' : storyArc] || STORY_ARC_GUIDES.investigative;
    const voiceRule = buildRegionalColloquialRule(language, langLabel, isCrayon);

    const visualDirectionRule = isCrayon
      ? `Crayon Capital Visual Rules: For EVERY beat, set visualIntent="crayon-sketch", provide expressive "facialExpression" & "motionDirection", set shotType to a playful 2D framing (e.g. "centered stickman metaphor", "side-by-side comparison doodle", "dramatic chart climb", "wide crowd of stick figures"), and write a crisp 25-45 word English "imagePrompt" describing ONE expressive black-ink stick-figure character + ONE clear visual prop/metaphor on warm cream sketchbook paper with crimson red and golden yellow wax crayon highlights (STRICTLY NO text, letters, or numbers inside the drawing!).`
      : isCinemaMovie
      ? `THEATRICAL CINEMA MOVIE RULES: Design ONE compelling recurring lead character in "characterDesign" (name, visualDna, wardrobe, styleGuide) so faces and outfits stay movie-consistent across every scene. Make at least 85% of beats full-bleed visualType="print" shots. For EVERY beat, set visualIntent="cinematic-scene", specify expressive "facialExpression" (eyes, brow, subtle acting), smooth cinematic "motionDirection" (dolly push-in, tracking move, wind/light motion), "shotType" framing faces in the upper two-thirds cleanly above the subtitle safe zone, and a vivid 35-55 word English "imagePrompt" with ZERO text or letters inside the frame.`
      : `Shot-by-Shot Accuracy & Cinematography: For EVERY beat, set visualIntent="real-photo" when depicting a real historical person, landmark, mission, or real place, and visualIntent="cinematic-scene" for dramatic reconstructions/metaphors. Assign a varied English "shotType", "facialExpression", "motionDirection", "emotionalBeat", a UNIQUE 2-4 word English "imageSearchQuery", AND a tight 30-55 word front-loaded English photorealistic "imagePrompt" (strictly NO text, letters, or watermarks inside the image).`;

    const prompt = `Create a gripping, factually accurate ${
      isCrayon
        ? 'Crayon Capital / Quiet Wolf style hand-drawn stick-figure explainer video'
        : isCinemaMovie
        ? 'full-bleed theatrical AI cinema movie'
        : 'cinematic documentary'
    } storyboard:
Topic: "${topic.trim()}"
Output Language: ${langLabel} (Write the title, subtitle, narration "text", "spoken", "headline", "quote", "sublines", and "typed" labels naturally in ${langLabel}!)
Style: ${style}
Storytelling Architecture: ${arcGuide}
Visual Look: ${safeLook}
Aspect Ratio: ${aspectRatio}
Target Duration: ${plan.label} (~${plan.sec} seconds total)
Exact Target Beat Count: ${plan.beats} narration beats.
Target Words Per Beat: ${plan.wordsMin} to ${plan.wordsMax} spoken words per beat so the total spoken runtime closely matches ${plan.sec} seconds.

Strict Intelligent Storytelling & Visual Rules:
1. Build a unified "visualBible" AND a consistent "characterDesign" FIRST (${
      isCrayon
        ? 'warm cream sketchbook paper #FBF8F1, expressive hand-inked black stick figures, crimson red and golden yellow wax crayon highlights, playful minimalist explainer aesthetic'
        : 'colorPalette, cinematographyStyle, lightingMotif, eraAndSetting, recurringVisualMotif + recurring lead character visualDna & wardrobe in English so every scene belongs to ONE cohesive film'
    }).
2. Narrative Flow: Every beat must cause the next ("therefore / but", never "and then"). Progress cleanly through narrativeRole: cold_open -> inciting -> escalation -> turning_point -> climax -> resolution.
3. Visual Rhythm: ${isCinemaMovie ? 'Keep at least 85% of beats as full-bleed "print" movie shots (optionally 1 "counter" for a dramatic number) so the film feels like real theatrical cinema.' : 'Make at least 65% of beats visual "print" frames, mixed thoughtfully with at least 1 "counter" (real numeric stat) and 1 "stamp" (short punchy verdict word).'}
4. ${visualDirectionRule}
5. Choose the best matching "bgmMood" from: documentary, epic, science, emotional, upbeat.
6. ${voiceRule}
7. Provide real, verifiable factNotes.`;

    const response = await withModelRetry(
      ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
      (model) =>
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction: isCrayon
              ? 'You are the lead writer & visual director of Crayon Capital, explaining big economics, tech, history, and psychology stories like you are explaining to a curious 5-year-old with hilarious stick-figure metaphors.'
              : isCinemaMovie
              ? 'You are a feature-film director and cinematographer designing character-consistent, emotionally gripping theatrical movies with expressive facial acting and seamless camera motion.'
              : 'You are an award-winning multilingual documentary film director and director of photography architecting emotionally gripping, visually coherent motion pictures.',
            responseMimeType: 'application/json',
            responseSchema: FILM_BLUEPRINT_SCHEMA,
          },
        })
    );

    const parsed = JSON.parse((response.text || '').trim());
    parsed.look = isCrayon
      ? 'crayon'
      : isCinemaMovie
      ? 'cinema'
      : VALID_LOOKS.includes(parsed.look)
      ? parsed.look
      : safeLook;
    parsed.bgmMood = inferBgmMood(style, parsed.look, parsed.bgmMood);
    parsed.language = language;
    parsed.targetDuration = plan.sec;
    res.json(parsed);
  } catch (err) {
    const info = parseApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// Generate ready-to-post Instagram Reel caption, hashtags, and YouTube/Shorts metadata in the film's language
const SOCIAL_COPY_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    instagramCaption: {
      type: Type.STRING,
      description: 'Engaging Instagram Reel caption with a strong hook, concise story summary, and call-to-action in the video language.',
    },
    hashtags: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '8 to 12 relevant hashtags without duplicates (each starting with #).',
    },
    youtubeTitle: {
      type: Type.STRING,
      description: 'Compelling YouTube / Shorts title under 90 characters.',
    },
    youtubeDescription: {
      type: Type.STRING,
      description: 'Well-structured YouTube description with story summary and key facts.',
    },
    youtubeTags: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '6 to 10 concise discovery keywords (without #).',
    },
  },
  required: [
    'instagramCaption',
    'hashtags',
    'youtubeTitle',
    'youtubeDescription',
    'youtubeTags',
  ],
};

app.post('/api/film/social-copy', async (req, res) => {
  try {
    const {
      title = '',
      subtitle = '',
      language = 'en',
      aspectRatio = '9:16',
      duration = 30,
      lines = [],
    } = req.body as {
      title?: string;
      subtitle?: string;
      language?: string;
      aspectRatio?: string;
      duration?: number;
      lines?: string[];
    };

    if (!title.trim()) {
      return res.status(400).json({ error: 'Film title is required.' });
    }

    const langLabel = LANGUAGE_LABELS[language] || language;
    const isShort = aspectRatio === '9:16' && Number(duration) <= 65;
    const scriptExcerpt = Array.isArray(lines)
      ? lines.slice(0, 12).join(' ').slice(0, 2200)
      : '';

    const prompt = `Write high-engagement social media publishing copy for this cinematic video.
Title: ${title.trim().slice(0, 160)}
Subtitle: ${subtitle.trim().slice(0, 240)}
Language: ${langLabel}
Format: ${aspectRatio} (${Math.round(Number(duration) || 30)} seconds${isShort ? ' — YouTube Short / Instagram Reel' : ' — YouTube Video / Reel'})
Narration Summary: ${scriptExcerpt}

Rules:
1. Write the Instagram caption, YouTube title, and YouTube description naturally in ${langLabel} (mix concise English discovery hashtags alongside ${langLabel} hashtags for maximum reach).
2. Keep youtubeTitle under 88 characters${isShort ? ' and include #Shorts at the end' : ''}.
3. Make instagramCaption immediately ready to paste on Instagram Reels (hook line, 2-3 punchy lines, engaging question for comments).`;

    const response = await withModelRetry(
      ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
      (model) =>
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction:
              'You are a top documentary social media strategist creating authentic, non-spammy captions for Instagram Reels and YouTube Shorts.',
            responseMimeType: 'application/json',
            responseSchema: SOCIAL_COPY_SCHEMA,
          },
        })
    );

    const parsed = JSON.parse((response.text || '').trim());
    res.json(parsed);
  } catch (err) {
    const info = parseApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// Server-side FFmpeg WebM -> MP4 (H.264 + AAC 48kHz faststart) converter for Instagram Reels & YouTube compatibility
app.post(
  '/api/export/mp4',
  express.raw({ type: ['video/*', 'application/octet-stream'], limit: '150mb' }),
  async (req, res) => {
    const tmpId = `exp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const inPath = `/tmp/${tmpId}.webm`;
    const outPath = `/tmp/${tmpId}.mp4`;
    try {
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buf.length < 1024) {
        return res.status(400).json({ error: 'Recorded video payload is empty.' });
      }
      fs.writeFileSync(inPath, buf);

      await execFileAsync('ffmpeg', [
        '-y',
        '-threads',
        '0',
        '-i',
        inPath,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '19',
        '-pix_fmt',
        'yuv420p',
        '-vf',
        'scale=trunc(iw/2)*2:trunc(ih/2)*2',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ar',
        '48000',
        '-ac',
        '2',
        '-movflags',
        '+faststart',
        outPath,
      ]);

      const mp4Buf = fs.readFileSync(outPath);
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(mp4Buf.length));
      res.setHeader('Content-Disposition', 'attachment; filename="cinematic-film.mp4"');
      res.send(mp4Buf);
    } catch (err) {
      const info = parseApiError(err);
      res.status(500).json({ error: info.message || 'FFmpeg MP4 conversion failed.' });
    } finally {
      fs.rmSync(inPath, { force: true });
      fs.rmSync(outPath, { force: true });
    }
  }
);

// Direct publishing status & YouTube Data API v3 RESUMABLE upload route (supports up to 150 MB binary or JSON fallback)
app.get('/api/publish/status', (_req, res) => {
  res.json({
    youtubeConfigured: Boolean(process.env.YOUTUBE_ACCESS_TOKEN?.trim()),
    mp4ExportAvailable: true,
  });
});

app.post(
  '/api/publish/youtube',
  express.raw({ type: ['video/*', 'application/octet-stream'], limit: '150mb' }),
  async (req, res) => {
    try {
      const authHeader = String(req.headers.authorization || '').trim();
      const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';
      const accessToken = bearerToken || process.env.YOUTUBE_ACCESS_TOKEN?.trim() || '';

      if (!accessToken) {
        return res.status(401).json({
          error:
            'YouTube OAuth access token is required for direct publishing. Add YOUTUBE_ACCESS_TOKEN in Secrets or provide a session OAuth token, or use the one-click Download + YouTube Upload Studio redirect.',
        });
      }

      let videoBuffer: Buffer;
      let mimeType = 'video/mp4';
      let title = '';
      let description = '';
      let tags: string[] = [];
      let privacyStatus: 'public' | 'unlisted' | 'private' = 'unlisted';
      let isShort = true;

      if (Buffer.isBuffer(req.body) && req.body.length > 0) {
        videoBuffer = req.body;
        mimeType = String(req.headers['content-type'] || 'video/mp4').split(';')[0];
        const metaHeader = String(req.headers['x-youtube-meta'] || '');
        if (metaHeader) {
          try {
            const parsedMeta = JSON.parse(Buffer.from(metaHeader, 'base64').toString('utf8')) as {
              title?: string;
              description?: string;
              tags?: string[];
              privacyStatus?: 'public' | 'unlisted' | 'private';
              isShort?: boolean;
            };
            title = String(parsedMeta.title || '');
            description = String(parsedMeta.description || '');
            tags = Array.isArray(parsedMeta.tags) ? parsedMeta.tags.map(String) : [];
            if (parsedMeta.privacyStatus) privacyStatus = parsedMeta.privacyStatus;
            if (typeof parsedMeta.isShort === 'boolean') isShort = parsedMeta.isShort;
          } catch {
            // handled by validation below
          }
        }
      } else {
        const body = (req.body || {}) as {
          videoBase64?: string;
          mimeType?: string;
          title?: string;
          description?: string;
          tags?: string[];
          privacyStatus?: 'public' | 'unlisted' | 'private';
          isShort?: boolean;
        };
        if (!body.videoBase64 || typeof body.videoBase64 !== 'string') {
          return res.status(400).json({ error: 'Rendered video data is required.' });
        }
        videoBuffer = Buffer.from(body.videoBase64, 'base64');
        mimeType = String(body.mimeType || 'video/webm').split(';')[0];
        title = String(body.title || '');
        description = String(body.description || '');
        tags = Array.isArray(body.tags) ? body.tags.map(String) : [];
        if (body.privacyStatus) privacyStatus = body.privacyStatus;
        if (typeof body.isShort === 'boolean') isShort = body.isShort;
      }

      if (!title || !title.trim()) {
        return res.status(400).json({ error: 'Video title is required.' });
      }
      if (videoBuffer.length === 0 || videoBuffer.length > 150 * 1024 * 1024) {
        return res.status(413).json({
          error: 'Video exceeds the 150 MB direct upload cap. Download the MP4 and upload via YouTube Studio.',
        });
      }

      const allowedMimes = ['video/webm', 'video/mp4'];
      const cleanMime = allowedMimes.includes(mimeType) ? mimeType : 'video/mp4';

      const safePrivacy = ['public', 'unlisted', 'private'].includes(privacyStatus)
        ? privacyStatus
        : 'unlisted';

      let finalTitle = title.trim().slice(0, 96);
      if (isShort && !finalTitle.toLowerCase().includes('#shorts')) {
        finalTitle = `${finalTitle.slice(0, 88)} #Shorts`;
      }

      const cleanTags = tags
        .map((t) => String(t).replace(/^#/, '').trim())
        .filter(Boolean)
        .slice(0, 15);
      if (isShort && !cleanTags.some((t) => t.toLowerCase() === 'shorts')) {
        cleanTags.unshift('Shorts');
      }

      const metadata = {
        snippet: {
          title: finalTitle,
          description: String(description || '').slice(0, 4800),
          tags: cleanTags,
          categoryId: '27', // Education / Documentary
        },
        status: {
          privacyStatus: safePrivacy,
          selfDeclaredMadeForKids: false,
        },
      };

      // Step 1: Initiate YouTube Resumable Upload Session (handles 1-5 min high-bitrate MP4/WebM cleanly)
      const initResp = await fetch(
        'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json; charset=UTF-8',
            'X-Upload-Content-Length': String(videoBuffer.length),
            'X-Upload-Content-Type': cleanMime,
          },
          body: JSON.stringify(metadata),
        }
      );

      if (!initResp.ok) {
        const errText = await initResp.text();
        let errMsg = `YouTube upload init failed (${initResp.status}). Verify your OAuth token includes youtube.upload scope.`;
        try {
          const parsedErr = JSON.parse(errText) as { error?: { message?: string } };
          if (parsedErr.error?.message) errMsg = parsedErr.error.message;
        } catch {
          // keep default
        }
        return res.status(initResp.status || 502).json({ error: errMsg });
      }

      const uploadUrl = initResp.headers.get('location');
      if (!uploadUrl) {
        return res.status(502).json({ error: 'YouTube did not return a resumable upload session URL.' });
      }

      // Step 2: Stream video bytes directly to YouTube resumable session
      const uploadResp = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': cleanMime,
          'Content-Length': String(videoBuffer.length),
        },
        body: new Uint8Array(videoBuffer),
      });

      const ytText = await uploadResp.text();
      let ytJson: { id?: string; error?: { message?: string } } = {};
      try {
        ytJson = JSON.parse(ytText);
      } catch {
        // non-JSON response
      }

      if (!uploadResp.ok || !ytJson.id) {
        return res.status(uploadResp.status || 502).json({
          error:
            ytJson.error?.message ||
            `YouTube resumable upload failed (${uploadResp.status}).`,
        });
      }

      const url = isShort
        ? `https://www.youtube.com/shorts/${ytJson.id}`
        : `https://www.youtube.com/watch?v=${ytJson.id}`;

      res.json({
        videoId: ytJson.id,
        url,
        isShort: Boolean(isShort),
        privacyStatus: safePrivacy,
      });
    } catch (err) {
      const info = parseApiError(err);
      res.status(info.status).json({ error: info.message });
    }
  }
);

// Trim dead leading/trailing silence from TTS clips, verify real audible speech energy, and return exact FFprobe duration
async function normalizeAndMeasureTtsAudio(
  rawBuf: Buffer,
  inputExt: 'wav' | 'mp3',
  mimeType: string
): Promise<{ audioDataUrl: string; durationSec: number; audible: boolean }> {
  const tmpId = `tts_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const inPath = `/tmp/${tmpId}_in.${inputExt}`;
  const outPath = `/tmp/${tmpId}_out.${inputExt}`;

  try {
    fs.writeFileSync(inPath, rawBuf);

    // 1. Check audio loudness so silent/corrupt TTS responses are detected & retried
    let maxVolumeDb = -10;
    try {
      const { stderr } = await execFileAsync('ffmpeg', [
        '-i',
        inPath,
        '-af',
        'volumedetect',
        '-f',
        'null',
        '-',
      ]);
      const match = (stderr || '').match(/max_volume:\s*(-?[0-9.]+)\s*dB/i);
      if (match) {
        maxVolumeDb = Number(match[1]);
      }
    } catch {
      // Keep default if volumedetect fails
    }

    if (Number.isFinite(maxVolumeDb) && maxVolumeDb < -46) {
      return {
        audioDataUrl: `data:${mimeType};base64,${rawBuf.toString('base64')}`,
        durationSec: 0,
        audible: false,
      };
    }

    // 2. Trim dead leading/trailing silence + EBU R128 loudness normalization (-16 LUFS) for consistent studio voice volume across all beats
    const encodeArgs =
      inputExt === 'mp3'
        ? ['-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100']
        : ['-c:a', 'pcm_s16le', '-ar', '24000', '-ac', '1'];

    let finalPath = inPath;
    try {
      await execFileAsync('ffmpeg', [
        '-y',
        '-i',
        inPath,
        '-af',
        'silenceremove=start_periods=1:start_duration=0.04:start_threshold=-42dB:detection=peak,areverse,silenceremove=start_periods=1:start_duration=0.05:start_threshold=-42dB:detection=peak,areverse,loudnorm=I=-16:TP=-1.5:LRA=11,apad=pad_dur=0.07',
        ...encodeArgs,
        outPath,
      ]);
      if (fs.existsSync(outPath) && fs.statSync(outPath).size > 512) {
        finalPath = outPath;
      }
    } catch {
      finalPath = inPath;
    }

    // 3. Measure exact sample-accurate duration via ffprobe
    let durationSec = 0;
    try {
      const { stdout } = await execFileAsync('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        finalPath,
      ]);
      const parsed = Number((stdout || '').trim());
      if (Number.isFinite(parsed) && parsed > 0) {
        durationSec = Number(parsed.toFixed(3));
      }
    } catch {
      // Fallback for WAV header duration if ffprobe fails
      if (inputExt === 'wav' && rawBuf.length > 44) {
        durationSec = Number(((rawBuf.length - 44) / (24000 * 2)).toFixed(3));
      }
    }

    // If trimming accidentally over-trimmed a very quiet clip, revert to original file
    if (durationSec < 0.35 && finalPath !== inPath) {
      finalPath = inPath;
      try {
        const { stdout } = await execFileAsync('ffprobe', [
          '-v',
          'error',
          '-show_entries',
          'format=duration',
          '-of',
          'default=noprint_wrappers=1:nokey=1',
          inPath,
        ]);
        const parsed = Number((stdout || '').trim());
        if (Number.isFinite(parsed) && parsed > 0) {
          durationSec = Number(parsed.toFixed(3));
        }
      } catch {
        // ignore
      }
    }

    const finalBuf = fs.readFileSync(finalPath);
    return {
      audioDataUrl: `data:${mimeType};base64,${finalBuf.toString('base64')}`,
      durationSec,
      audible: durationSec >= 0.3,
    };
  } finally {
    fs.rmSync(inPath, { force: true });
    fs.rmSync(outPath, { force: true });
  }
}

async function synthesizeGeminiTtsClip(params: {
  spokenText: string;
  voiceName: string;
  langMeta: LanguageMetaEntry;
  style: string;
}): Promise<{ audioDataUrl: string; durationSec: number; voiceName: string }> {
  const allowedVoices = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'];
  const safeVoice = allowedVoices.includes(params.voiceName) ? params.voiceName : 'Charon';
  const voiceProfile =
    GEMINI_VOICE_PROFILES.find((v) => v.id === safeVoice) || GEMINI_VOICE_PROFILES[0];

  const models = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'];
  let lastErr: unknown = new Error('No audible audio returned from Gemini TTS.');

  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const interaction = await ttsAi.interactions.create({
          model,
          input: [
            {
              type: 'text',
              text: params.spokenText,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: `${voiceProfile.role}. ${params.langMeta.ttsDirective} ${params.style}.`,
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                voice: safeVoice,
              },
            ],
          },
        });

        const base64Audio = interaction.output_audio?.data;
        if (!base64Audio) {
          throw new Error('Gemini TTS returned empty audio payload.');
        }

        const rawBuf = Buffer.from(base64Audio, 'base64');
        const measured = await normalizeAndMeasureTtsAudio(rawBuf, 'wav', 'audio/wav');
        if (!measured.audible || measured.durationSec < 0.3) {
          throw new Error('Gemini TTS returned silent audio; retrying alternate model.');
        }

        return {
          audioDataUrl: measured.audioDataUrl,
          durationSec: measured.durationSec,
          voiceName: safeVoice,
        };
      } catch (err) {
        lastErr = err;
        const info = parseApiError(err);
        if (!info.retryable && !/silent|empty audio/i.test(info.message)) {
          // Try next model before failing
          break;
        }
        await sleep(550 * (attempt + 1));
      }
    }
  }

  throw lastErr;
}

// Synthesize multilingual documentary narration audio via ElevenLabs (language-matched agents + Eleven v3 for Malayalam/Indic) or Gemini TTS
app.post('/api/film/narrate', async (req, res) => {
  try {
    const {
      text,
      provider = 'gemini',
      voiceId = '',
      publicOwnerId = '',
      voiceLabel = '',
      voiceName = 'Charon',
      language = 'ml',
      style = 'Measured, authoritative documentary narrator with warm gravitas',
      allowGeminiFallback = true,
    } = req.body as {
      text?: string;
      provider?: 'elevenlabs' | 'gemini';
      voiceId?: string;
      publicOwnerId?: string;
      voiceLabel?: string;
      voiceName?: string;
      language?: string;
      style?: string;
      allowGeminiFallback?: boolean;
    };

    if (!text || !text.trim()) {
      return res.status(400).json({ error: 'Text is required for narration.' });
    }

    const cleanText = text.trim().slice(0, 2500);
    const langCode = LANGUAGE_META[language] ? language : 'ml';
    const langMeta = LANGUAGE_META[langCode];

    // Ensure Indian-language speech receives genuine native script (auto-localizing English or Romanized Manglish/Hinglish)
    const { spokenText, wasLocalized } = await ensureNativeLanguageText(cleanText, langCode);

    if (provider === 'elevenlabs') {
      const elevenKey = process.env.ELEVENLABS_API_KEY?.trim();
      if (!elevenKey) {
        if (allowGeminiFallback) {
          const geminiRes = await synthesizeGeminiTtsClip({
            spokenText,
            voiceName,
            langMeta,
            style,
          });
          return res.json({
            audioDataUrl: geminiRes.audioDataUrl,
            durationSec: geminiRes.durationSec,
            provider: 'gemini',
            fallbackUsed: true,
            voiceName: geminiRes.voiceName,
            language: langCode,
            localizedText: wasLocalized ? spokenText : undefined,
          });
        }
        return res.status(400).json({
          error:
            'ElevenLabs API key is not configured yet. Add ELEVENLABS_API_KEY in Settings > Secrets, or switch the voice engine to Gemini TTS.',
        });
      }

      let resolvedVoiceId = voiceId.trim();
      let resolvedOwnerId = publicOwnerId.trim();
      let resolvedVoiceLabel = voiceLabel.trim();

      // If no voiceId was passed, automatically discover a language-matched agent instead of using a default English voice
      if (!resolvedVoiceId) {
        const discovered = await discoverElevenVoicesForLanguage(elevenKey, langCode);
        if (discovered.length > 0) {
          resolvedVoiceId = discovered[0].id;
          resolvedOwnerId = discovered[0].publicOwnerId || '';
          resolvedVoiceLabel = discovered[0].name;
        } else if (allowGeminiFallback) {
          const geminiRes = await synthesizeGeminiTtsClip({
            spokenText,
            voiceName,
            langMeta,
            style,
          });
          return res.json({
            audioDataUrl: geminiRes.audioDataUrl,
            durationSec: geminiRes.durationSec,
            provider: 'gemini',
            fallbackUsed: true,
            voiceName: geminiRes.voiceName,
            language: langCode,
            localizedText: wasLocalized ? spokenText : undefined,
          });
        } else {
          return res.status(404).json({
            error: `No ${langMeta.label} ElevenLabs voice agent was found automatically. Paste a Malayalam/language Voice ID from ElevenLabs Voice Library or switch to Gemini TTS.`,
          });
        }
      }

      if (!/^[A-Za-z0-9_-]{8,64}$/.test(resolvedVoiceId)) {
        return res.status(400).json({ error: 'Invalid ElevenLabs voice ID.' });
      }

      // If this voice comes from the public ElevenLabs Voice Library, auto-add it to the user's workspace first
      if (resolvedOwnerId) {
        if (!/^[A-Za-z0-9_-]{8,128}$/.test(resolvedOwnerId)) {
          return res.status(400).json({ error: 'Invalid ElevenLabs public owner ID.' });
        }
        try {
          await fetch(
            `https://api.elevenlabs.io/v1/voices/add/${encodeURIComponent(resolvedOwnerId)}/${encodeURIComponent(resolvedVoiceId)}`,
            {
              method: 'POST',
              headers: {
                'xi-api-key': elevenKey,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                new_name: (resolvedVoiceLabel || `${langCode.toUpperCase()} Narrator`).slice(0, 48),
              }),
            }
          );
        } catch {
          // Voice may already exist in workspace; continue to TTS
        }
      }

      const modelCandidates: ('eleven_v3' | 'eleven_multilingual_v2')[] =
        langMeta.model === 'eleven_v3'
          ? ['eleven_v3', 'eleven_multilingual_v2']
          : ['eleven_multilingual_v2', 'eleven_v3'];

      let lastErrStatus = 500;
      let lastErrMsg = 'ElevenLabs request failed.';

      for (const modelId of modelCandidates) {
        for (let attempt = 0; attempt < 2; attempt++) {
          const payload: Record<string, unknown> = {
            text: spokenText,
            model_id: modelId,
            voice_settings: {
              stability: modelId === 'eleven_v3' ? 0.5 : 0.48,
              similarity_boost: 0.78,
              style: 0.25,
              use_speaker_boost: true,
            },
          };
          if (modelId === 'eleven_v3' || langMeta.iso === 'en' || langMeta.iso === 'hi' || langMeta.iso === 'ta') {
            payload.language_code = langMeta.iso;
          }

          const elevenResp = await fetch(
            `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(resolvedVoiceId)}?output_format=mp3_44100_128`,
            {
              method: 'POST',
              headers: {
                'xi-api-key': elevenKey,
                'Content-Type': 'application/json',
                Accept: 'audio/mpeg',
              },
              body: JSON.stringify(payload),
            }
          );

          if (elevenResp.ok) {
            const audioBuf = Buffer.from(await elevenResp.arrayBuffer());
            const measured = await normalizeAndMeasureTtsAudio(audioBuf, 'mp3', 'audio/mpeg');
            if (measured.audible) {
              return res.json({
                audioDataUrl: measured.audioDataUrl,
                durationSec: measured.durationSec,
                provider: 'elevenlabs',
                voiceId: resolvedVoiceId,
                modelId,
                localizedText: wasLocalized ? spokenText : undefined,
              });
            }
          }

          lastErrStatus = elevenResp.status;
          const errText = await elevenResp.text();
          const info = parseApiError(new Error(errText));
          lastErrMsg = info.message || `ElevenLabs request failed (${elevenResp.status}).`;

          // Retry on transient 429 concurrency limit / 5xx before moving on
          if ((elevenResp.status === 429 || elevenResp.status >= 500) && attempt < 1) {
            await sleep(900);
            continue;
          }
          break;
        }

        if (lastErrStatus !== 400 && lastErrStatus !== 422 && lastErrStatus !== 429) {
          break;
        }
      }

      // Automatic fallback to free native Gemini TTS so NO beat is ever left silent
      if (allowGeminiFallback) {
        try {
          const geminiRes = await synthesizeGeminiTtsClip({
            spokenText,
            voiceName,
            langMeta,
            style,
          });
          return res.json({
            audioDataUrl: geminiRes.audioDataUrl,
            durationSec: geminiRes.durationSec,
            provider: 'gemini',
            fallbackUsed: true,
            fallbackReason: lastErrMsg,
            voiceName: geminiRes.voiceName,
            language: langCode,
            localizedText: wasLocalized ? spokenText : undefined,
          });
        } catch {
          // Return original ElevenLabs error below
        }
      }

      return res.status(lastErrStatus).json({ error: lastErrMsg });
    }

    // Gemini TTS provider (natively generates Malayalam, Hindi, Tamil, Telugu, Kannada, Bengali, Marathi, Gujarati, Punjabi, Urdu & Indian English on free tier)
    const geminiRes = await synthesizeGeminiTtsClip({
      spokenText,
      voiceName,
      langMeta,
      style,
    });

    res.json({
      audioDataUrl: geminiRes.audioDataUrl,
      durationSec: geminiRes.durationSec,
      provider: 'gemini',
      voiceName: geminiRes.voiceName,
      language: langCode,
      localizedText: wasLocalized ? spokenText : undefined,
    });
  } catch (err) {
    const info = parseApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// ---------------------------------------------------------------------------
// Veo 3 (gemini-omni-1.2-flash) & Character Lock Movie Engine Endpoints
// ---------------------------------------------------------------------------

app.get('/api/veo/media/:fileName', (req, res) => {
  try {
    const fileName = String(req.params.fileName || '');
    const targetPath = resolveVeoMediaPath(fileName);
    if (!targetPath) {
      return res.status(404).json({ error: 'Veo media file not found or expired.' });
    }
    const stat = fs.statSync(targetPath);
    const ext = path.extname(targetPath).toLowerCase();
    const contentType =
      ext === '.mp4'
        ? 'video/mp4'
        : ext === '.webm'
        ? 'video/webm'
        : ext === '.png'
        ? 'image/png'
        : 'image/jpeg';

    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(targetPath)}"`);
    }

    const range = req.headers.range;
    if (range) {
      const m = range.match(/bytes=(\d+)-(\d*)/);
      const start = m ? parseInt(m[1], 10) : 0;
      const end = m && m[2] ? Math.min(stat.size - 1, parseInt(m[2], 10)) : stat.size - 1;
      if (start >= stat.size || end < start) {
        return res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=3600',
      });
      fs.createReadStream(targetPath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Accept-Ranges': 'bytes',
        'Content-Length': stat.size,
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=3600',
      });
      fs.createReadStream(targetPath).pipe(res);
    }
  } catch (err) {
    const info = parseApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

app.post('/api/film/character-sheet', async (req, res) => {
  try {
    const {
      characterDesign = {},
      visualBible,
      styleMode = 'cinema',
      aspectRatio = '16:9',
    } = req.body as {
      characterDesign?: CharacterDesignSpec;
      visualBible?: FilmVisualBible;
      styleMode?: 'cinema' | 'crayon';
      aspectRatio?: '16:9' | '9:16';
    };

    const result = await generateCharacterSheet({
      ai,
      characterDesign,
      visualBible,
      styleMode: styleMode === 'crayon' ? 'crayon' : 'cinema',
      aspectRatio: aspectRatio === '9:16' ? '9:16' : '16:9',
    });
    res.json(result);
  } catch (err) {
    const info = parseApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

app.post('/api/film/character-frame', async (req, res) => {
  try {
    const {
      prompt = '',
      characterSheetDataUrl,
      characterDesign,
      visualBible,
      shotType,
      facialExpression,
      emotionalBeat,
      styleMode = 'cinema',
      aspectRatio = '16:9',
    } = req.body as {
      prompt?: string;
      characterSheetDataUrl?: string;
      characterDesign?: CharacterDesignSpec;
      visualBible?: FilmVisualBible;
      shotType?: string;
      facialExpression?: string;
      emotionalBeat?: string;
      styleMode?: 'cinema' | 'crayon';
      aspectRatio?: '16:9' | '9:16';
    };

    if (!prompt.trim()) {
      return res.status(400).json({ error: 'Scene prompt is required.' });
    }

    const result = await generateCharacterLockedFrame({
      ai,
      prompt: prompt.trim(),
      characterSheetDataUrl,
      characterDesign,
      visualBible,
      shotType,
      facialExpression,
      emotionalBeat,
      styleMode: styleMode === 'crayon' ? 'crayon' : 'cinema',
      aspectRatio: aspectRatio === '9:16' ? '9:16' : '16:9',
    });
    res.json(result);
  } catch (err) {
    const info = parseApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

app.post('/api/film/veo-beat', async (req, res) => {
  try {
    const {
      prompt = '',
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
      asyncTask = false,
    } = req.body as {
      prompt?: string;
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
      asyncTask?: boolean;
    };

    if (!prompt.trim()) {
      return res.status(400).json({ error: 'Scene prompt is required for Veo video generation.' });
    }

    const runVeo = () =>
      generateVeoBeatVideo({
        ai,
        prompt: prompt.trim(),
        motionDirection,
        facialExpression,
        shotType,
        emotionalBeat,
        visualBible,
        characterDesign,
        characterSheetDataUrl,
        startFrameDataUrl,
        styleMode: styleMode === 'crayon' ? 'crayon' : 'cinema',
        aspectRatio: aspectRatio === '9:16' ? '9:16' : '16:9',
        durationSec: Number(durationSec) || 5,
        resolution: resolution === '1080p' ? '1080p' : '720p',
      });

    if (asyncTask) {
      const task = startAsyncTask('Rendering Veo 3 cinematic motion clip...', () => runVeo());
      return res.status(202).json({ asyncTaskId: task.id, detail: task.detail });
    }

    const result = await runVeo();
    res.json(result);
  } catch (err) {
    const info = parseApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

app.post('/api/editor/veo-broll', async (req, res) => {
  try {
    const {
      prompt = '',
      aspectRatio = '9:16',
      durationSec = 4,
      styleMode = 'cinema',
    } = req.body as {
      prompt?: string;
      aspectRatio?: '16:9' | '9:16';
      durationSec?: number;
      styleMode?: 'cinema' | 'crayon';
    };

    if (!prompt.trim()) {
      return res.status(400).json({ error: 'Prompt is required for Veo B-roll.' });
    }

    const result = await generateVeoBeatVideo({
      ai,
      prompt: prompt.trim(),
      motionDirection: 'Smooth cinematic B-roll tracking motion with natural atmospheric movement',
      styleMode: styleMode === 'crayon' ? 'crayon' : 'cinema',
      aspectRatio: aspectRatio === '16:9' ? '16:9' : '9:16',
      durationSec: Math.max(3, Math.min(6, Math.round(Number(durationSec) || 4))),
      resolution: '720p',
    });
    res.json(result);
  } catch (err) {
    const info = parseApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

app.post('/api/editor/veo-edit-clip', async (req, res) => {
  try {
    const {
      jobId = '',
      fileName = '',
      instruction = 'Transform into a rich 35mm theatrical cinema film grade with dramatic volumetric lighting and smooth motion',
      aspectRatio = '9:16',
      maxDurationSec = 6,
      styleLabel = 'Veo Cinema Edit',
      asyncTask = false,
    } = req.body as {
      jobId?: string;
      fileName?: string;
      instruction?: string;
      aspectRatio?: '16:9' | '9:16';
      maxDurationSec?: number;
      styleLabel?: string;
      asyncTask?: boolean;
    };

    const job = getJob(jobId);
    if (!job) {
      return res.status(404).json({ error: 'Editor job not found.' });
    }
    const sourceClipPath = resolveJobPath(job.id, path.basename(fileName));
    if (!fs.existsSync(sourceClipPath)) {
      return res.status(404).json({ error: 'Rendered clip file not found.' });
    }

    const safeMax = Math.max(3, Math.min(8, Math.round(Number(maxDurationSec) || 6)));

    const runVeoEdit = async () => {
      const veoRes = await editVideoClipWithVeo({
        ai,
        sourceMp4Path: sourceClipPath,
        instruction: String(instruction || 'Enhance with theatrical cinema lighting and smooth motion'),
        aspectRatio: aspectRatio === '16:9' ? '16:9' : '9:16',
        maxDurationSec: safeMax,
      });

      const outFileName = `veo_${Date.now()}_${path.basename(fileName)}`;
      const outPath = resolveJobPath(job.id, outFileName);
      let finalDuration = veoRes.durationSec;

      try {
        await execFileAsync('ffmpeg', [
          '-y',
          '-i',
          veoRes.filePath,
          '-i',
          sourceClipPath,
          '-t',
          String(safeMax),
          '-map',
          '0:v:0',
          '-map',
          '1:a:0?',
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-ar',
          '48000',
          '-shortest',
          '-movflags',
          '+faststart',
          outPath,
        ]);
      } catch {
        fs.copyFileSync(veoRes.filePath, outPath);
      }

      const stat = fs.statSync(outPath);
      try {
        const { stdout } = await execFileAsync('ffprobe', [
          '-v',
          'error',
          '-show_entries',
          'format=duration',
          '-of',
          'default=noprint_wrappers=1:nokey=1',
          outPath,
        ]);
        const probed = Number((stdout || '').trim());
        if (Number.isFinite(probed) && probed > 0.2) finalDuration = probed;
      } catch {
        // keep veoRes.durationSec
      }

      const baseClip = (job.renderedClips || []).find((c) => c.fileName === path.basename(fileName));
      const editedClip = {
        clipId: `veo-${Date.now()}`,
        title: `${baseClip?.title || 'Clip'} · ${styleLabel}`,
        fileName: outFileName,
        mediaUrl: `/api/editor/media/${job.id}/${encodeURIComponent(outFileName)}`,
        downloadUrl: `/api/editor/media/${job.id}/${encodeURIComponent(outFileName)}?download=1`,
        sizeBytes: stat.size,
        duration: Number(finalDuration.toFixed(2)),
        qualityMode: (baseClip?.qualityMode || 'hybrid-cinematic') as
          | 'lossless'
          | 'cinema-1080p'
          | 'reels-9x16'
          | 'hybrid-cinematic',
        hook: `Veo 3 AI Cinema Edit (${veoRes.durationSec}s · 720p)`,
        segments: baseClip?.segments || [],
        overlays: baseClip?.overlays || [],
        bgmMood: baseClip?.bgmMood || 'epic',
      };

      job.renderedClips = [...(job.renderedClips || []), editedClip];
      return { job, editedClip, renderedClips: job.renderedClips };
    };

    if (asyncTask) {
      const task = startAsyncTask(`Applying ${styleLabel} with Veo 3...`, () => runVeoEdit());
      return res.status(202).json({ asyncTaskId: task.id, detail: task.detail });
    }

    const out = await runVeoEdit();
    res.json(out);
  } catch (err) {
    const info = parseApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// Guarantee every unmatched /api/* route returns JSON (never Vite/SPA HTML)
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Guarantee Express middleware errors (413 Payload Too Large, malformed JSON, etc.) return JSON on /api/*
app.use(
  (
    err: { status?: number; statusCode?: number; message?: string; type?: string },
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (req.path.startsWith('/api')) {
      const status = Number(err?.status || err?.statusCode) || 500;
      const msg =
        err?.type === 'entity.too.large'
          ? 'Request payload exceeded the 36MB server limit.'
          : err?.message || 'Unexpected server error.';
      return res.status(status).json({ error: msg });
    }
    return next(err);
  }
);

const PORT = Number(process.env.PORT) || 3000;

async function start() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Cinematic Film Studio running on http://0.0.0.0:${PORT}`);
  });
}

start();
