import { GoogleGenAI } from '@google/genai';

export interface EdenFreeModelInfo {
  provider: string;
  model: string;
  label: string;
  price: number;
  unit: string;
}

export interface FilmVisualBible {
  colorPalette?: string;
  cinematographyStyle?: string;
  lightingMotif?: string;
  eraAndSetting?: string;
  recurringVisualMotif?: string;
}

export interface EdenVisualRequest {
  prompt: string;
  headline?: string;
  look?: string;
  styleMode?: 'cinema' | 'crayon';
  visualIntent?: 'real-photo' | 'cinematic-scene' | 'crayon-sketch';
  aspectRatio?: '16:9' | '9:16';
  visualBible?: FilmVisualBible;
  narrativeRole?: string;
  shotType?: string;
  emotionalBeat?: string;
  preferredModel?: string;
}

export interface EdenVisualResult {
  imageDataUrl: string;
  credit: string;
  matchedUrl: string;
  source: 'eden-free';
  provider: string;
  model: string;
  costUsd: number;
  cinematicPrompt: string;
}

const DEFAULT_FREE_MODELS: EdenFreeModelInfo[] = [
  {
    provider: 'ovhcloud',
    model: 'stable-diffusion-xl-base-v10',
    label: 'OVHcloud SDXL 1.0 (Free · $0.00)',
    price: 0,
    unit: 'free',
  },
];

const EDEN_SAFE_ASSET_HOSTS = new Set([
  'api.edenai.run',
  'd14uq1pz7dzsdq.cloudfront.net',
  'edenai-storage.s3.amazonaws.com',
]);

let cachedFreeModels: { models: EdenFreeModelInfo[]; fetchedAt: number } | null = null;
const CATALOG_TTL_MS = 30 * 60 * 1000;

export function getEdenApiKey(): string {
  return (process.env.EDEN_API_KEY || process.env.EDENAI_API_KEY || '').trim();
}

export function isEdenConfigured(): boolean {
  return Boolean(getEdenApiKey());
}

/**
 * Dynamically verifies Eden AI's public catalog and returns ONLY $0.00 / free image generation models.
 * Guarantees paid providers are never selected or billed.
 */
export async function discoverEdenFreeImageModels(): Promise<EdenFreeModelInfo[]> {
  if (cachedFreeModels && Date.now() - cachedFreeModels.fetchedAt < CATALOG_TTL_MS) {
    return cachedFreeModels.models;
  }

  const discovered: EdenFreeModelInfo[] = [];
  try {
    const resp = await fetch(
      'https://api.edenai.run/v2/info/provider_subfeatures?feature__name=image&subfeature__name=generation',
      {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      }
    );
    if (resp.ok) {
      const data = (await resp.json()) as Array<{
        is_working?: boolean;
        provider?: { name?: string; fullname?: string };
        pricings?: Array<{
          model_name?: string;
          price?: string | number;
          price_unit_type?: string;
        }>;
      }>;

      const seen = new Set<string>();
      for (const item of Array.isArray(data) ? data : []) {
        if (item.is_working === false) continue;
        const providerName = String(item.provider?.name || '').trim().toLowerCase();
        if (!providerName) continue;
        const fullname = String(item.provider?.fullname || providerName).trim();

        for (const p of item.pricings || []) {
          const numericPrice = Number(p.price);
          const unit = String(p.price_unit_type || '').toLowerCase();
          const isZeroCost =
            (Number.isFinite(numericPrice) && numericPrice === 0) || unit === 'free';
          if (!isZeroCost) continue;

          const modelName = String(p.model_name || '').trim();
          if (!modelName) continue;
          const key = `${providerName}/${modelName}`;
          if (seen.has(key)) continue;
          seen.add(key);

          discovered.push({
            provider: providerName,
            model: modelName,
            label: `${fullname} ${modelName} (Free · $0.00)`,
            price: 0,
            unit: unit || 'free',
          });
        }
      }
    }
  } catch {
    // Fall back safely to the verified static free-only model list
  }

  const finalModels = discovered.length > 0 ? discovered : DEFAULT_FREE_MODELS;
  cachedFreeModels = { models: finalModels, fetchedAt: Date.now() };
  return finalModels;
}

const LOOK_LIGHTING_PROFILES: Record<string, string> = {
  wall: 'warm documentary lighting, 35mm Kodak film look, rich shadows',
  slate: 'cool slate investigative lighting, moody contrast, shallow depth of field',
  charcoal: 'dramatic noir chiaroscuro lighting, rim light, deep shadows',
  paper: 'timeless editorial film photography, natural window light, subtle archival tone',
  studio: 'crisp modern studio cinematography, clean key light, sharp focus',
  blueprint: 'precision macro lighting, deep cobalt industrial glow, sharp detail',
  night: 'nocturnal moonlight and warm practical amber glow, atmospheric haze',
  crayon: 'minimalist hand-drawn black felt-tip ink stick-figure sketch on warm cream sketchbook paper, flat wax crayon red and yellow highlights, clean negative space',
};

const ROLE_COMPOSITION_PROFILES: Record<string, string> = {
  cold_open: 'striking wide establishing shot',
  inciting: 'focused narrative medium shot',
  escalation: 'dynamic angled cinema shot',
  turning_point: 'dramatic low-angle spotlight composition',
  climax: 'monumental centerpiece frame, volumetric light',
  resolution: 'poetic wide horizon still',
};

function clampWords(text: string, maxWords: number): string {
  const words = text
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  return words.slice(0, maxWords).join(' ');
}

export function isCrayonVisualRequest(req: Pick<EdenVisualRequest, 'styleMode' | 'look' | 'visualIntent'>): boolean {
  return req.styleMode === 'crayon' || req.look === 'crayon' || req.visualIntent === 'crayon-sketch';
}

/**
 * Intelligent storytelling prompt director:
 * Front-loads the exact concrete subject and keeps prompts tight (~45-65 words)
 * so every critical visual token stays inside SDXL's 77-token CLIP attention window.
 */
export function craftCinematicEdenPrompt(req: EdenVisualRequest): string {
  const rawSubject = (req.prompt || req.headline || 'dramatic documentary scene')
    .replace(/["'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (isCrayonVisualRequest(req)) {
    const subject = clampWords(rawSubject, 30);
    const framing =
      req.aspectRatio === '9:16'
        ? 'vertical centered composition'
        : 'clean widescreen composition';
    return clampWords(
      `Hand-drawn black felt-tip ink stick-figure cartoon illustration on clean warm off-white sketchbook paper: ${subject}. Expressive minimalist stickman character with simple visual prop, two flat wax crayon accent colors crimson red and golden yellow, ${framing}, generous blank cream background, 2D explainer doodle, zero text, no letters, no watermark.`,
      64
    );
  }

  const subject = clampWords(rawSubject, 32);
  const lookProfile = LOOK_LIGHTING_PROFILES[req.look || 'wall'] || LOOK_LIGHTING_PROFILES.wall;
  const roleProfile =
    (req.narrativeRole && ROLE_COMPOSITION_PROFILES[req.narrativeRole]) ||
    'cinematic film still';

  const shotText = req.shotType?.trim()
    ? clampWords(req.shotType.trim(), 5)
    : req.aspectRatio === '9:16'
    ? 'vertical centered portrait frame'
    : 'widescreen 35mm frame';

  const eraCue = req.visualBible?.eraAndSetting
    ? clampWords(req.visualBible.eraAndSetting, 7)
    : '';
  const paletteCue = req.visualBible?.colorPalette
    ? clampWords(req.visualBible.colorPalette, 6)
    : '';

  const parts = [
    subject,
    shotText,
    roleProfile,
    eraCue,
    paletteCue,
    lookProfile,
    'photorealistic documentary still, crisp detail, no text, no letters, no watermark',
  ].filter(Boolean);

  return clampWords(parts.join(', '), 66).slice(0, 460);
}

/**
 * Uses free-tier Gemini to translate any multilingual scene idea into a concise CLIP-optimal SDXL prompt.
 */
export async function enhancePromptWithGeminiDirector(
  ai: GoogleGenAI,
  withRetry: <T>(models: string[], fn: (m: string) => Promise<T>) => Promise<T>,
  params: {
    idea: string;
    storyContext?: string;
    look?: string;
    styleMode?: 'cinema' | 'crayon';
    aspectRatio?: '16:9' | '9:16';
  }
): Promise<string> {
  const idea = params.idea.trim().slice(0, 420);
  if (!idea) return '';
  const crayonMode = params.styleMode === 'crayon' || params.look === 'crayon';

  try {
    const resp = await withRetry(['gemini-4-hydrogen', 'gemini-3.5-flash-lite'], (model) =>
      ai.models.generateContent({
        model,
        contents: crayonMode
          ? `Turn this beat idea into ONE concise English SDXL prompt (35 to 55 words) in the iconic "Crayon Capital" minimalist stick-figure explainer style.
Beat Idea: "${idea}"
Story Context: "${(params.storyContext || 'ELI5 explainer').slice(0, 200)}"
Framing: ${params.aspectRatio === '9:16' ? 'vertical 9:16 centered doodle' : 'widescreen 16:9 doodle'}

Rules:
- Translate cleanly to English if input is Malayalam, Hindi, Tamil, or another language.
- Describe ONE playful black-ink stickman character + ONE concrete visual metaphor/prop on clean warm cream sketchbook paper with crimson red and golden yellow wax crayon accents.
- Output 1 clean sentence, 35-55 words, NO quotes, NO text/letters/numbers inside the drawing.`
          : `Transform this scene idea into ONE crisp, front-loaded English photorealistic prompt for Stable Diffusion XL (38 to 58 words total).
Scene Idea: "${idea}"
Story Context: "${(params.storyContext || 'Cinematic documentary film').slice(0, 220)}"
Look: ${params.look || 'wall'}
Framing: ${params.aspectRatio === '9:16' ? 'vertical 9:16 frame with centered hero subject' : 'widescreen 16:9 frame'}

Rules:
- Translate cleanly to English if input is Malayalam, Hindi, Tamil, or another language.
- Front-load the exact concrete visual subject, action, setting, and dramatic lighting in the first 25 words.
- Keep total length strictly 38 to 58 words (fits SDXL CLIP token limit).
- NEVER include markdown, quotes, or instructions to render text/titles/letters inside the image.`,
        config: {
          systemInstruction: crayonMode
            ? 'You are a visual explainer illustrator turning complex ideas into dead-simple, unforgettable hand-drawn stick-figure metaphors.'
            : 'You are a director of photography writing ultra-concise, front-loaded SDXL visual prompts.',
        },
      })
    );
    const cleaned = (resp.text || '').replace(/^["'\s]+|["'\s]+$/g, '').trim();
    if (cleaned.length >= 20) return clampWords(cleaned, 64);
  } catch {
    // Graceful local prompt crafting fallback
  }
  return craftCinematicEdenPrompt({
    prompt: idea,
    look: params.look,
    styleMode: params.styleMode,
    aspectRatio: params.aspectRatio,
  });
}

function sniffImageMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // WEBP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function isSafeEdenAssetUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (EDEN_SAFE_ASSET_HOSTS.has(host)) return true;
    if (host.endsWith('.edenai.run')) return true;
    return false;
  } catch {
    return false;
  }
}

async function decodeOrFetchEdenImage(
  rawImage?: string,
  rawResourceUrl?: string
): Promise<{ dataUrl: string; matchedUrl: string } | null> {
  // 1. Prefer inline base64 returned directly in API payload (zero extra network hop)
  if (rawImage && typeof rawImage === 'string' && !rawImage.startsWith('http')) {
    const cleanB64 = rawImage.includes(',') ? rawImage.split(',')[1] : rawImage;
    const buf = Buffer.from(cleanB64.trim(), 'base64');
    const mime = sniffImageMime(buf);
    if (mime && buf.length >= 3000 && buf.length <= 12 * 1024 * 1024) {
      return {
        dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
        matchedUrl: `eden-free:${Date.now()}`,
      };
    }
  }

  // 2. Otherwise fetch from verified Eden AI asset URL
  const candidateUrl =
    rawResourceUrl && rawResourceUrl.startsWith('https://')
      ? rawResourceUrl
      : rawImage && rawImage.startsWith('https://')
      ? rawImage
      : '';

  if (!candidateUrl || !isSafeEdenAssetUrl(candidateUrl)) return null;

  try {
    const resp = await fetch(candidateUrl, {
      headers: { Accept: 'image/png,image/jpeg,image/webp,*/*;q=0.8' },
      redirect: 'follow',
      signal: AbortSignal.timeout(12000),
    });
    if (!resp.ok) return null;
    if (resp.url && !isSafeEdenAssetUrl(resp.url)) return null;
    const buf = Buffer.from(await resp.arrayBuffer());
    const mime = sniffImageMime(buf);
    if (!mime || buf.length < 3000 || buf.length > 12 * 1024 * 1024) return null;
    return {
      dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
      matchedUrl: candidateUrl,
    };
  } catch {
    return null;
  }
}

/**
 * Generates a cinematic visual via Eden AI using STRICTLY $0.00 FREE models only.
 * Never invokes paid providers or paid fallback providers.
 */
export async function generateEdenFreeVisual(
  req: EdenVisualRequest
): Promise<EdenVisualResult | null> {
  const apiKey = getEdenApiKey();
  if (!apiKey) return null;

  const freeModels = await discoverEdenFreeImageModels();
  const chosen =
    (req.preferredModel &&
      freeModels.find(
        (m) =>
          `${m.provider}/${m.model}` === req.preferredModel || m.model === req.preferredModel
      )) ||
    freeModels[0];

  if (!chosen || chosen.price > 0) return null;

  const cinematicPrompt = craftCinematicEdenPrompt(req);
  const crayonMode = isCrayonVisualRequest(req);
  const negativePrompt = crayonMode
    ? 'photorealistic, 3d render, dark background, complex clutter, text, letters, words, typography, watermark, logo, blurry, deformed'
    : 'text, words, letters, typography, watermark, logo, signature, blurry, lowres, deformed hands, extra limbs, split screen, collage, frame border';

  const preferredRes =
    req.aspectRatio === '9:16'
      ? '768x1344'
      : req.aspectRatio === '16:9'
      ? '1344x768'
      : '1024x1024';
  const resolutionsToTry =
    preferredRes === '1024x1024' ? ['1024x1024'] : [preferredRes, '1024x1024'];

  // Attempt 1: Eden AI v2 Image Generation (strictly pinned to verified $0.00 provider, no paid fallback)
  for (const resStr of resolutionsToTry) {
    try {
      const v2Resp = await fetch('https://api.edenai.run/v2/image/generation', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          providers: chosen.provider,
          text: cinematicPrompt,
          negative_prompt: negativePrompt,
          resolution: resStr,
          num_images: 1,
          response_as_dict: true,
          attributes_as_list: false,
          show_original_response: false,
          settings: {
            [chosen.provider]: chosen.model,
          },
        }),
        signal: AbortSignal.timeout(35000),
      });

      if (v2Resp.ok) {
        const data = (await v2Resp.json()) as Record<
          string,
          {
            status?: string;
            cost?: number;
            items?: Array<{ image?: string; image_resource_url?: string }>;
            image?: string;
            image_resource_url?: string;
          }
        >;

        const providerResult = data[chosen.provider];
        if (providerResult && providerResult.status === 'success') {
          const firstItem = providerResult.items?.[0];
          const decoded = await decodeOrFetchEdenImage(
            firstItem?.image || providerResult.image,
            firstItem?.image_resource_url || providerResult.image_resource_url
          );
          if (decoded) {
            return {
              imageDataUrl: decoded.dataUrl,
              credit: `Eden AI · ${chosen.provider.toUpperCase()} SDXL (Free)`,
              matchedUrl: decoded.matchedUrl,
              source: 'eden-free',
              provider: chosen.provider,
              model: chosen.model,
              costUsd: Number(providerResult.cost || 0),
              cinematicPrompt,
            };
          }
        }
      }
    } catch {
      // Try next resolution or v3 endpoint below
    }
  }

  // Attempt 2: Eden AI v3 Universal AI endpoint (strictly the same verified $0.00 free model)
  try {
    const v3Resp = await fetch('https://api.edenai.run/v3/universal-ai', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: `image/generation/${chosen.provider}/${chosen.model}`,
        input: {
          text: cinematicPrompt,
          negative_prompt: negativePrompt,
          resolution: '1024x1024',
          num_images: 1,
        },
      }),
      signal: AbortSignal.timeout(35000),
    });

    if (v3Resp.ok) {
      const data = (await v3Resp.json()) as {
        status?: string;
        cost?: number;
        output?: {
          image?: string;
          image_resource_url?: string;
          items?: Array<{ image?: string; image_resource_url?: string }>;
        };
      };

      if (data.status === 'success' && data.output) {
        const first = data.output.items?.[0];
        const decoded = await decodeOrFetchEdenImage(
          first?.image || data.output.image,
          first?.image_resource_url || data.output.image_resource_url
        );
        if (decoded) {
          return {
            imageDataUrl: decoded.dataUrl,
            credit: `Eden AI · ${chosen.provider.toUpperCase()} SDXL (Free)`,
            matchedUrl: decoded.matchedUrl,
            source: 'eden-free',
            provider: chosen.provider,
            model: chosen.model,
            costUsd: Number(data.cost || 0),
            cinematicPrompt,
          };
        }
      }
    }
  } catch {
    // Graceful null return triggers free archive/editorial fallback
  }

  return null;
}
