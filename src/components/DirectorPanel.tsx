import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Clapperboard,
  FileText,
  Film,
  ImagePlus,
  Loader2,
  Search,
  Trash2,
  UserCheck,
  Volume2,
  Zap,
} from 'lucide-react';
import { getLanguageByCode, LANGUAGES } from '../engine/languages';
import { LOOK_LIST } from '../engine/looks';
import {
  BeatAudioResult,
  BeatVisualResult,
  buildProjectFromBlueprint,
  GeneratedFilmPayload,
  parseScriptToBlueprint,
} from '../engine/presets';
import {
  AspectRatio,
  FilmProject,
  LookId,
  StoryArcId,
  TargetDurationSec,
  VeoBudgetMode,
  VisualSourceMode,
} from '../engine/types';
import { ProceduralSfxEngine } from '../engine/sfx';
import { fetchJsonWithAsyncTask, readJsonSafe } from '../utils/safeFetchJson';

interface VoiceItem {
  id: string;
  name: string;
  accent: string;
  description?: string;
  source?: 'workspace' | 'library';
  publicOwnerId?: string;
  previewUrl?: string;
  recommendedModel?: 'eleven_v3' | 'eleven_multilingual_v2';
}

interface DirectorPanelProps {
  projects: FilmProject[];
  activeProjectId: string;
  uploadedImages: string[];
  sfxEngine: ProceduralSfxEngine;
  onSelectProject: (id: string) => void;
  onAddGeneratedProject: (project: FilmProject) => void;
  onUploadImages: (dataUrls: string[]) => void;
  onRemoveUploadedImage: (index: number) => void;
}

const SAMPLE_TOPICS = [
  {
    label: 'Veo Cinema Movie',
    topic:
      'A young coastal fisherman in Kerala discovers a forgotten brass compass during a monsoon storm that leads him across generations of maritime courage.',
    style: 'cinema' as const,
    look: 'cinema' as LookId,
  },
  {
    label: 'NVIDIA ELI5 (Crayon)',
    topic:
      'Explain how NVIDIA went from making video game graphics cards to powering the entire AI revolution—explained like you are 5 with simple everyday analogies.',
    style: 'crayon' as const,
    look: 'crayon' as LookId,
  },
  {
    label: 'Rockefeller Monopoly',
    topic:
      'How John D. Rockefeller quietly controlled 90% of oil refining using railroads and ruthless simplicity—explained like a sketchbook story.',
    style: 'crayon' as const,
    look: 'crayon' as LookId,
  },
  {
    label: 'Thumba Rocket 1963',
    topic:
      'How India launched its first sounding rocket from Thumba, Kerala in 1963—carrying rocket parts on bicycles and launching ISRO’s journey to the Moon and Mars.',
    style: 'documentary' as const,
    look: 'wall' as LookId,
  },
  {
    label: 'Chandrayaan-3',
    topic:
      'How ISRO landed Chandrayaan-3 on the lunar south pole in August 2023 on a 615 crore rupee budget—making India the first nation to reach that frontier.',
    style: 'science' as const,
    look: 'night' as LookId,
  },
];

function selectCreditOptimalVeoIndices(
  beats: GeneratedFilmPayload['beats'],
  mode: VeoBudgetMode
): Set<number> {
  const chosen = new Set<number>();
  if (mode === 'off' || beats.length === 0) return chosen;

  const eligible = beats
    .map((b, idx) => ({ b, idx }))
    .filter(({ b }) => b.visualType !== 'paperDoc' && b.visualType !== 'card');

  const maxClips =
    mode === 'eco' ? 2 : mode === 'balanced' ? 4 : Math.min(6, eligible.length);

  const scored = eligible.map(({ b, idx }) => {
    let score = 10;
    if (idx === 0 || b.narrativeRole === 'cold_open') score = 100;
    else if (b.narrativeRole === 'climax') score = 92;
    else if (b.narrativeRole === 'turning_point') score = 80;
    else if (idx === beats.length - 1 || b.narrativeRole === 'resolution') score = 70;
    else if (b.narrativeRole === 'inciting') score = 60;
    if (b.visualIntent === 'real-photo') score -= 18;
    return { idx, score };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  for (const item of scored.slice(0, maxClips)) {
    chosen.add(item.idx);
  }
  return chosen;
}

const FALLBACK_GEMINI_VOICES: VoiceItem[] = [
  { id: 'Charon', name: 'Charon', accent: 'Deep Documentary' },
  { id: 'Kore', name: 'Kore', accent: 'Crisp Editorial' },
  { id: 'Fenrir', name: 'Fenrir', accent: 'Dramatic Gravitas' },
  { id: 'Puck', name: 'Puck', accent: 'Energetic Explainer' },
  { id: 'Zephyr', name: 'Zephyr', accent: 'Calm Narrator' },
];

interface PipelineProgress {
  stage: 1 | 2 | 3 | 4;
  detail: string;
}

export const DirectorPanel: React.FC<DirectorPanelProps> = ({
  projects,
  activeProjectId,
  uploadedImages,
  sfxEngine,
  onSelectProject,
  onAddGeneratedProject,
  onUploadImages,
  onRemoveUploadedImage,
}) => {
  const [mode, setMode] = useState<'topic' | 'script'>('topic');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('9:16');
  const [language, setLanguage] = useState<string>('ml');
  const [voiceProvider, setVoiceProvider] = useState<'gemini' | 'elevenlabs'>('gemini');
  const [elevenConfigured, setElevenConfigured] = useState<boolean>(false);
  const [loadingVoices, setLoadingVoices] = useState<boolean>(false);
  const [elevenVoices, setElevenVoices] = useState<VoiceItem[]>([]);
  const [geminiVoices, setGeminiVoices] = useState<VoiceItem[]>(FALLBACK_GEMINI_VOICES);
  const [selectedElevenVoiceId, setSelectedElevenVoiceId] = useState<string>('');
  const [customVoiceId, setCustomVoiceId] = useState<string>('');
  const [voiceSearch, setVoiceSearch] = useState<string>('');
  const [selectedGeminiVoice, setSelectedGeminiVoice] = useState<string>('Charon');
  const [previewingVoice, setPreviewingVoice] = useState<boolean>(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const [scriptTitle, setScriptTitle] = useState('');
  const [scriptBody, setScriptBody] = useState('');
  const [topic, setTopic] = useState('');
  const [style, setStyle] = useState<
    'cinema' | 'crayon' | 'documentary' | 'explainer' | 'science' | 'space'
  >('cinema');
  const [storyArc, setStoryArc] = useState<StoryArcId>('hero-journey');
  const [look, setLook] = useState<LookId>('cinema');
  const [targetDuration, setTargetDuration] = useState<TargetDurationSec>(30);
  const [visualSource, setVisualSource] = useState<VisualSourceMode>('auto');
  const [veoBudgetMode, setVeoBudgetMode] = useState<VeoBudgetMode>('eco');
  const [characterLock, setCharacterLock] = useState<boolean>(true);
  const [edenConfigured, setEdenConfigured] = useState<boolean>(false);
  const [edenModelLabel, setEdenModelLabel] = useState<string>('OVHcloud SDXL 1.0 (Free)');
  const [progress, setProgress] = useState<PipelineProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const selectedLang = getLanguageByCode(language);
  const indianLanguages = LANGUAGES.filter((l) => l.region === 'Indian');
  const globalLanguages = LANGUAGES.filter((l) => l.region === 'Global');
  const isGenerating = progress !== null;

  // Dynamically fetch language-matched ElevenLabs voices every time the language changes
  const fetchLanguageVoices = async (langCode: string, searchQuery = '') => {
    setLoadingVoices(true);
    try {
      const qs = new URLSearchParams({ language: langCode });
      if (searchQuery.trim()) qs.set('search', searchQuery.trim());
      const r = await fetch(`/api/voice/providers?${qs.toString()}`);
      const data = await readJsonSafe<{
        elevenlabsConfigured?: boolean;
        elevenVoices?: VoiceItem[];
        geminiVoices?: VoiceItem[];
      }>(r);
      const hasEleven = Boolean(data.elevenlabsConfigured);
      setElevenConfigured(hasEleven);
      if (hasEleven && Array.isArray(data.elevenVoices) && data.elevenVoices.length > 0) {
        setElevenVoices(data.elevenVoices);
        setSelectedElevenVoiceId(data.elevenVoices[0].id);
        setVoiceProvider((prev) => (prev === 'gemini' ? 'elevenlabs' : prev));
      } else {
        setElevenVoices(Array.isArray(data.elevenVoices) ? data.elevenVoices : []);
        setSelectedElevenVoiceId(
          Array.isArray(data.elevenVoices) && data.elevenVoices[0]?.id
            ? data.elevenVoices[0].id
            : ''
        );
      }
      if (Array.isArray(data.geminiVoices) && data.geminiVoices.length > 0) {
        setGeminiVoices(data.geminiVoices);
      }
    } catch {
      // Keep current voice state
    } finally {
      setLoadingVoices(false);
    }
  };

  useEffect(() => {
    setVoiceSearch('');
    void fetchLanguageVoices(language);
  }, [language]);

  useEffect(() => {
    fetch('/api/eden/status')
      .then((r) => readJsonSafe<{ configured?: boolean; freeModels?: Array<{ label?: string }> }>(r))
      .then((d) => {
        setEdenConfigured(Boolean(d.configured));
        if (Array.isArray(d.freeModels) && d.freeModels[0]?.label) {
          setEdenModelLabel(d.freeModels[0].label);
        }
      })
      .catch(() => {});
  }, []);

  const selectedElevenObj = elevenVoices.find((v) => v.id === selectedElevenVoiceId);

  const handlePreviewVoice = async () => {
    if (previewingVoice) return;
    setError(null);
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
    }

    // If ElevenLabs voice has a direct preview_url from Voice Library, play it immediately
    if (voiceProvider === 'elevenlabs' && selectedElevenObj?.previewUrl && !customVoiceId.trim()) {
      const audio = new Audio(selectedElevenObj.previewUrl);
      previewAudioRef.current = audio;
      audio.play().catch(() => {});
      return;
    }

    // Otherwise synthesize a live short greeting in the selected language
    setPreviewingVoice(true);
    try {
      const activeProvider =
        voiceProvider === 'elevenlabs' && elevenConfigured ? 'elevenlabs' : 'gemini';
      const resolvedId = customVoiceId.trim() || selectedElevenVoiceId;
      const res = await fetch('/api/film/narrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: selectedLang.previewSample,
          provider: activeProvider,
          voiceId: resolvedId,
          publicOwnerId: customVoiceId.trim() ? '' : selectedElevenObj?.publicOwnerId || '',
          voiceLabel: selectedElevenObj?.name || '',
          voiceName: selectedGeminiVoice,
          language,
          style: 'Natural, expressive native documentary narrator',
        }),
      });
      const data = await readJsonSafe<{ audioDataUrl?: string }>(res, 'Preview synthesis failed.');
      if (data.audioDataUrl) {
        const audio = new Audio(data.audioDataUrl);
        previewAudioRef.current = audio;
        await audio.play();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not play voice preview.');
    } finally {
      setPreviewingVoice(false);
    }
  };

  /**
   * Core Audio-First Generation Pipeline:
   * 1) Blueprint (Script & Beats) -> 2) Language Voiceover Audio FIRST -> 3) Topic Pictures -> 4) Synced Choreography
   */
  const runAudioFirstPipeline = async (
    blueprintPromise: () => Promise<GeneratedFilmPayload>
  ) => {
    // Unlock AudioContext synchronously during the click gesture so auto-playback after generation is never muted
    sfxEngine.ensureContext();
    setError(null);
    try {
      // STAGE 1: Script & Beats
      setProgress({
        stage: 1,
        detail: `Preparing ${selectedLang.name} script & beat table...`,
      });
      const blueprint = await blueprintPromise();
      const totalBeats = blueprint.beats.length;

      // STAGE 2: Voiceover Audio + Character Reference Sheet (in parallel!) so exact beat lengths & locked hero face are ready before Veo/visuals
      const activeProvider =
        voiceProvider === 'elevenlabs' && elevenConfigured ? 'elevenlabs' : 'gemini';
      const resolvedElevenId = customVoiceId.trim() || selectedElevenVoiceId;
      const beatAudio: BeatAudioResult[] = new Array(totalBeats).fill({});
      const beatVisuals: BeatVisualResult[] = new Array(totalBeats).fill({});

      const resolvedLook = blueprint.look || look;
      const isCrayonMode = style === 'crayon' || resolvedLook === 'crayon';
      const isCinemaMode = style === 'cinema' || resolvedLook === 'cinema';
      const veoIndices = selectCreditOptimalVeoIndices(blueprint.beats, veoBudgetMode);
      const shouldLockCharacter =
        characterLock && (isCinemaMode || veoIndices.size > 0 || isCrayonMode);

      const visualIndices = blueprint.beats
        .map((b, idx) => ({ b, idx }))
        .filter(({ b }) => isCinemaMode || (b.visualType !== 'paperDoc' && b.visualType !== 'card'));

      let audioDone = 0;
      let visualsDone = 0;
      let characterSheetUrl: string | undefined;
      const usedSourceUrls = new Set<string>();

      const synthesizeSingleBeat = async (
        i: number,
        providerOverride?: 'gemini' | 'elevenlabs'
      ): Promise<boolean> => {
        const beat = blueprint.beats[i];
        const chosenProvider = providerOverride || activeProvider;
        const maxAttempts = 2;

        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          try {
            const narRes = await fetch('/api/film/narrate', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                text: beat.spoken || beat.text,
                provider: attempt === 1 ? 'gemini' : chosenProvider,
                voiceId: resolvedElevenId,
                publicOwnerId: customVoiceId.trim() ? '' : selectedElevenObj?.publicOwnerId || '',
                voiceLabel: selectedElevenObj?.name || '',
                voiceName: selectedGeminiVoice,
                language,
                style: 'Measured, clear documentary narrator with warm storytelling gravitas',
                allowGeminiFallback: true,
              }),
            });

            if (narRes.ok) {
              const narData = await readJsonSafe<{
                localizedText?: string;
                audioDataUrl?: string;
                durationSec?: number;
              }>(narRes);
              if (narData.localizedText && typeof narData.localizedText === 'string') {
                beat.text = narData.localizedText;
                beat.spoken = narData.localizedText;
              }
              if (narData.audioDataUrl) {
                const decodedBuf = await sfxEngine.decodeVoiceDataUrl(narData.audioDataUrl);
                const serverDur =
                  typeof narData.durationSec === 'number' && narData.durationSec >= 0.35
                    ? narData.durationSec
                    : 0;
                const exactDur =
                  decodedBuf && decodedBuf.duration >= 0.35
                    ? decodedBuf.duration
                    : serverDur;
                if (exactDur >= 0.35) {
                  beatAudio[i] = {
                    audioUrl: narData.audioDataUrl,
                    duration: Number(exactDur.toFixed(2)),
                  };
                  return true;
                }
              }
            }
          } catch {
            // Retry on next attempt
          }

          if (attempt < maxAttempts - 1) {
            await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
          }
        }
        return false;
      };

      const runAudioPool = async () => {
        let cursor = 0;
        const workers = Array.from({ length: Math.min(2, totalBeats) }, async () => {
          while (true) {
            const i = cursor++;
            if (i >= totalBeats) break;
            try {
              await synthesizeSingleBeat(i);
            } finally {
              audioDone++;
              setProgress({
                stage: 2,
                detail: shouldLockCharacter
                  ? `Audio ${audioDone}/${totalBeats} · Locking Character Reference Sheet...`
                  : `Audio ${audioDone}/${totalBeats}...`,
              });
            }
          }
        });
        await Promise.all(workers);
      };

      const runCharacterSheet = async () => {
        if (!shouldLockCharacter) return;
        try {
          const res = await fetch('/api/film/character-sheet', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              characterDesign: blueprint.characterDesign || {
                name: blueprint.title,
                visualDna: blueprint.visualBible?.eraAndSetting || blueprint.subtitle,
              },
              visualBible: blueprint.visualBible,
              styleMode: isCrayonMode ? 'crayon' : 'cinema',
              aspectRatio,
            }),
          });
          if (res.ok) {
            const data = await readJsonSafe<{ imageDataUrl?: string }>(res);
            if (data.imageDataUrl) {
              characterSheetUrl = data.imageDataUrl;
            }
          }
        } catch {
          // Non-fatal; continue gracefully without sheet lock
        }
      };

      setProgress({
        stage: 2,
        detail: shouldLockCharacter
          ? `Recording ${selectedLang.name} voiceover & locking Character Sheet...`
          : `Recording ${selectedLang.name} voiceover (${totalBeats} beats)...`,
      });
      await Promise.all([runAudioPool(), runCharacterSheet()]);

      // Completeness guarantee: recover any beat still missing audio before visuals finish
      const missingAudioIndices = beatAudio
        .map((a, idx) => (a?.audioUrl ? -1 : idx))
        .filter((idx) => idx >= 0);

      if (missingAudioIndices.length > 0) {
        setProgress({
          stage: 2,
          detail: `Completing audio sync for ${missingAudioIndices.length} remaining beat${missingAudioIndices.length > 1 ? 's' : ''}...`,
        });
        for (const idx of missingAudioIndices) {
          await synthesizeSingleBeat(idx, 'gemini');
        }
      }

      // STAGE 3: Credit-Optimal Veo 3 Motion Clips + Character-Locked Frames / Free Archives
      const updateVisualProgress = () => {
        setProgress({
          stage: 3,
          detail:
            veoIndices.size > 0
              ? `Rendering ${visualsDone}/${visualIndices.length} scenes (${veoIndices.size} Veo AI motion + character-locked frames)...`
              : `Rendering ${visualsDone}/${visualIndices.length} scenes...`,
        });
      };
      updateVisualProgress();

      const runVisualPool = async () => {
        let cursor = 0;
        const concurrency = veoIndices.size > 0 ? 2 : 4;
        const workers = Array.from({ length: Math.min(concurrency, visualIndices.length) }, async () => {
          while (true) {
            const k = cursor++;
            if (k >= visualIndices.length) break;
            const { b, idx } = visualIndices[k];
            const isVeoBeat = veoIndices.has(idx);
            const exactBeatDur = beatAudio[idx]?.duration || 5;

            try {
              if (isVeoBeat) {
                try {
                  const veoData = await fetchJsonWithAsyncTask<{
                    videoUrl?: string;
                    posterDataUrl?: string;
                    credit?: string;
                  }>(
                    '/api/film/veo-beat',
                    {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        prompt: b.imagePrompt || b.text,
                        motionDirection: b.motionDirection,
                        facialExpression: b.facialExpression,
                        shotType: b.shotType,
                        emotionalBeat: b.emotionalBeat,
                        visualBible: blueprint.visualBible,
                        characterDesign: blueprint.characterDesign,
                        characterSheetDataUrl: characterSheetUrl,
                        styleMode: isCrayonMode ? 'crayon' : 'cinema',
                        aspectRatio,
                        durationSec: exactBeatDur,
                        resolution: '720p',
                        asyncTask: true,
                      }),
                    },
                    { fallbackError: 'Veo beat generation failed.' }
                  );
                  if (veoData.videoUrl) {
                    beatVisuals[idx] = {
                      videoUrl: veoData.videoUrl,
                      imageDataUrl: veoData.posterDataUrl || characterSheetUrl,
                      credit: veoData.credit || 'Veo 3 Cinema Motion',
                    };
                    continue;
                  }
                } catch {
                  // Fall through gracefully to character-locked frame / archive visual
                }
              }

              // Character-locked high-consistency frame (fast & low credit) for non-Veo cinema/character beats
              if (
                shouldLockCharacter &&
                (characterSheetUrl || isCinemaMode) &&
                b.visualIntent !== 'real-photo'
              ) {
                const cfRes = await fetch('/api/film/character-frame', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    prompt: b.imagePrompt || b.text,
                    characterSheetDataUrl: characterSheetUrl,
                    characterDesign: blueprint.characterDesign,
                    visualBible: blueprint.visualBible,
                    shotType: b.shotType,
                    facialExpression: b.facialExpression,
                    emotionalBeat: b.emotionalBeat,
                    styleMode: isCrayonMode ? 'crayon' : 'cinema',
                    aspectRatio,
                  }),
                });
                if (cfRes.ok) {
                  const cfData = await readJsonSafe<{ imageDataUrl?: string; credit?: string }>(cfRes);
                  if (cfData.imageDataUrl) {
                    beatVisuals[idx] = {
                      imageDataUrl: cfData.imageDataUrl,
                      credit: cfData.credit || 'Gemini Character-Locked Frame',
                    };
                    continue;
                  }
                }
              }

              // Standard Free Visual Library / Eden SDXL route
              const visRes = await fetch('/api/film/visual', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  query: b.imageSearchQuery || b.headline || blueprint.title,
                  curiosityQuery: b.curiosityVisualQuery || '',
                  prompt: b.imagePrompt || b.text,
                  headline: b.headline || b.typed || blueprint.title,
                  look: resolvedLook,
                  styleMode: isCrayonMode ? 'crayon' : 'cinema',
                  visualIntent: b.visualIntent || (isCrayonMode ? 'crayon-sketch' : undefined),
                  aspectRatio,
                  visualSource,
                  excludeUrls: Array.from(usedSourceUrls),
                  visualBible: blueprint.visualBible,
                  narrativeRole: b.narrativeRole,
                  shotType: b.shotType,
                  emotionalBeat: b.emotionalBeat,
                }),
              });
              if (visRes.ok) {
                const visData = await readJsonSafe<{
                  matchedUrl?: string;
                  sourceUrl?: string;
                  imageDataUrl?: string;
                  credit?: string;
                  alternatives?: BeatVisualResult['alternatives'];
                }>(visRes);
                const resolvedUrl = visData.matchedUrl || visData.sourceUrl;
                if (resolvedUrl && typeof resolvedUrl === 'string') {
                  usedSourceUrls.add(resolvedUrl);
                }
                if (visData.imageDataUrl) {
                  beatVisuals[idx] = {
                    imageDataUrl: visData.imageDataUrl,
                    credit: visData.credit,
                    alternatives: Array.isArray(visData.alternatives)
                      ? visData.alternatives
                      : undefined,
                  };
                }
              }
            } catch {
              // Graceful fallback handled in choreographer
            } finally {
              visualsDone++;
              updateVisualProgress();
            }
          }
        });
        await Promise.all(workers);
      };

      await runVisualPool();

      // STAGE 4: Pre-decode all voice buffers & lock camera splines, spotlight, SFX cues, and captions to exact audio timings
      setProgress({
        stage: 4,
        detail: `Locking ${aspectRatio} audio, Veo motion, SFX & zero-overlap subtitles...`,
      });

      await sfxEngine.preloadVoices(beatAudio.map((a) => a.audioUrl));

      const project = buildProjectFromBlueprint(blueprint, {
        uploadedImages,
        aspectRatio,
        beatAudio,
        beatVisuals,
        characterSheetUrl,
        veoBudgetMode,
      });

      const stillMissing = project.lines.filter((l) => !l.audioUrl).length;
      if (stillMissing > 0) {
        setError(
          `${stillMissing} beat${stillMissing > 1 ? 's' : ''} could not synthesize audio due to temporary TTS limits. Click "Voice Missing Beats" in the Beat Table below to fill them.`
        );
      }

      onAddGeneratedProject(project);
      if (mode === 'topic') setTopic('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Film generation failed.');
    } finally {
      setProgress(null);
    }
  };

  const handleBuildFromTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim() || isGenerating) return;
    await runAudioFirstPipeline(async () => {
      const res = await fetch('/api/film/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: topic.trim(),
          style,
          storyArc,
          look,
          targetDurationSec: targetDuration,
          language,
          aspectRatio,
        }),
      });
      return readJsonSafe<GeneratedFilmPayload>(res, 'Could not generate film storyboard.');
    });
  };

  const handleBuildFromScriptAI = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scriptBody.trim() || isGenerating) return;
    await runAudioFirstPipeline(async () => {
      const res = await fetch('/api/film/from-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: scriptTitle.trim(),
          script: scriptBody.trim(),
          look,
          language,
          style,
          storyArc,
          aspectRatio,
          targetDurationSec: targetDuration,
        }),
      });
      return readJsonSafe<GeneratedFilmPayload>(res, 'Could not choreograph script.');
    });
  };

  const handleBuildDirectScript = async () => {
    if (!scriptBody.trim() || isGenerating) return;
    await runAudioFirstPipeline(async () =>
      parseScriptToBlueprint(
        scriptTitle.trim() || `${selectedLang.name} Documentary`,
        scriptBody.trim(),
        look,
        language,
        targetDuration
      )
    );
  };

  const handleFilesSelected = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const readers = Array.from(files).map(
      (file) =>
        new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.readAsDataURL(file);
        })
    );
    Promise.all(readers).then((urls) => {
      onUploadImages(urls.filter(Boolean));
    });
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Shipped & Created Film Switcher */}
      <section className="bg-[#111114] border border-white/10 rounded-xl p-5 flex flex-col gap-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-semibold text-zinc-100">Film Reels</h2>
          <span className="text-xs text-zinc-500 font-mono-tabular">
            {projects.length} loaded
          </span>
        </div>

        <div className="flex flex-col divide-y divide-white/8">
          {projects.map((p) => {
            const active = p.id === activeProjectId;
            const langMeta = p.language ? getLanguageByCode(p.language).name : 'English';
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectProject(p.id)}
                className={`py-3 text-left flex flex-col gap-1 transition-colors cursor-pointer first:pt-1 last:pb-1 ${
                  active ? 'text-amber-300' : 'text-zinc-300 hover:text-zinc-100'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display font-semibold text-sm truncate">
                    {p.title}
                  </span>
                  <span className="text-xs font-mono-tabular text-zinc-500 shrink-0">
                    {p.aspectRatio} · {Math.round(p.duration)}s
                  </span>
                </div>
                <div className="text-xs text-zinc-500 truncate">
                  {p.category} · {langMeta} · {p.lines.length} beats
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Audio-First Video Generator (Topic or Script, 9:16 or 16:9, Language-Matched Agents) */}
      <section className="bg-[#111114] border border-white/10 rounded-xl p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-zinc-100">Create Video</h2>
          <div className="flex items-center gap-1 p-1 bg-zinc-950 border border-white/10 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setMode('topic');
                setError(null);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'topic'
                  ? 'bg-amber-400 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              From Topic
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('script');
                setError(null);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'script'
                  ? 'bg-amber-400 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              From Script
            </button>
          </div>
        </div>

        {/* Aspect Ratio + Target Duration Selectors */}
        <div className="flex flex-col gap-3">
          <div>
            <span className="block text-xs text-zinc-400 mb-1.5">Video Format</span>
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-zinc-950 border border-white/10 rounded-lg">
              <button
                type="button"
                onClick={() => setAspectRatio('9:16')}
                className={`py-1.5 px-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  aspectRatio === '9:16'
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                9:16 Reels / Shorts
              </button>
              <button
                type="button"
                onClick={() => setAspectRatio('16:9')}
                className={`py-1.5 px-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  aspectRatio === '16:9'
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                16:9 Widescreen
              </button>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs text-zinc-400 mb-1.5">
              <span>Target Video Length</span>
              <span className="font-mono-tabular text-[11px] text-zinc-500">
                {targetDuration === 300
                  ? '20 beats · deep doc'
                  : targetDuration === 60
                  ? '10 beats · full reel'
                  : targetDuration === 30
                  ? '6 beats · punchy reel'
                  : '4 beats · fast hook'}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1 p-1 bg-zinc-950 border border-white/10 rounded-lg">
              {(
                [
                  { sec: 20, label: '20 sec' },
                  { sec: 30, label: '30 sec' },
                  { sec: 60, label: '1 min' },
                  { sec: 300, label: '5 min' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.sec}
                  type="button"
                  onClick={() => setTargetDuration(opt.sec)}
                  className={`py-1.5 px-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    targetDuration === opt.sec
                      ? 'bg-amber-400 text-zinc-950 font-semibold'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Language & Look Selectors */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="film-language" className="block text-xs text-zinc-400 mb-1">
              Language & Audio
            </label>
            <select
              id="film-language"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full rounded-lg bg-zinc-950 border border-white/10 px-2.5 py-2 text-xs text-zinc-100 focus:outline-none focus:border-amber-400/70"
            >
              <optgroup label="Indian Languages">
                {indianLanguages.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name} ({l.nativeName})
                  </option>
                ))}
              </optgroup>
              <optgroup label="Global">
                {globalLanguages.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          <div>
            <label htmlFor="film-look" className="block text-xs text-zinc-400 mb-1">
              Board Look
            </label>
            <select
              id="film-look"
              value={look}
              onChange={(e) => {
                const nextLook = e.target.value as LookId;
                setLook(nextLook);
                if (nextLook === 'crayon') {
                  setStyle('crayon');
                } else if (nextLook === 'cinema') {
                  setStyle('cinema');
                  if (veoBudgetMode === 'off') setVeoBudgetMode('eco');
                }
              }}
              className="w-full rounded-lg bg-zinc-950 border border-white/10 px-2.5 py-2 text-xs text-zinc-200 focus:outline-none focus:border-amber-400/70"
            >
              {LOOK_LIST.map((lk) => (
                <option key={lk.id} value={lk.id}>
                  {lk.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Veo 3 Motion & Smart Credit Optimizer */}
        <div className="bg-zinc-950/85 border border-amber-400/20 rounded-xl p-3.5 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-100 flex items-center gap-1.5">
              <Film className="w-3.5 h-3.5 text-amber-400" />
              Veo 3 Motion &amp; Credit Optimizer
            </span>
            <span className="text-[10px] font-mono-tabular text-amber-300/90">
              720p · Beat-Clamped
            </span>
          </div>

          <select
            aria-label="Veo 3 credit budget mode"
            value={veoBudgetMode}
            onChange={(e) => setVeoBudgetMode(e.target.value as VeoBudgetMode)}
            className="w-full rounded-lg bg-zinc-900 border border-white/10 px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-amber-400/70"
          >
            <option value="eco">Eco Smart (2 Veo hero clips + locked frames · Saves ~70%)</option>
            <option value="balanced">Balanced Cinema (Up to 4 Veo clips + locked frames)</option>
            <option value="full">Full AI Movie (Up to 6 Veo clips · Max Motion)</option>
            <option value="off">Off (Images Only · 0 Veo Credits)</option>
          </select>

          <label className="flex items-center justify-between gap-2 text-xs text-zinc-300 cursor-pointer select-none">
            <span className="flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Lock Consistent Hero Face &amp; Wardrobe</span>
            </span>
            <input
              type="checkbox"
              checked={characterLock}
              onChange={(e) => setCharacterLock(e.target.checked)}
              className="accent-amber-400 w-3.5 h-3.5 cursor-pointer"
            />
          </label>

          <div className="text-[11px] text-zinc-400 leading-snug border-t border-white/8 pt-2">
            {(() => {
              const estBeats =
                targetDuration === 20 ? 4 : targetDuration === 30 ? 6 : targetDuration === 60 ? 10 : 20;
              const veoClips =
                veoBudgetMode === 'off'
                  ? 0
                  : veoBudgetMode === 'eco'
                  ? Math.min(2, estBeats)
                  : veoBudgetMode === 'balanced'
                  ? Math.min(4, estBeats)
                  : Math.min(6, estBeats);
              const stillBeats = Math.max(0, estBeats - veoClips);
              if (veoClips === 0) {
                return `Credit plan: 0 Veo video clips · ${characterLock ? '1 Character Sheet + ' : ''}${estBeats} still frames.`;
              }
              return `Credit plan: ${characterLock ? '1 Character Sheet + ' : ''}${veoClips} Veo 720p clips (Hook/Climax) + ${stillBeats} low-cost frames. Upgrade any beat anytime.`;
            })()}
          </div>
        </div>

        {/* Language-Matched Voice Agent Selector (NEVER defaults to English voices) */}
        <div className="bg-zinc-950/75 border border-white/8 rounded-xl p-3.5 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-zinc-200">
              {selectedLang.name} Voice Agent
            </span>
            <button
              type="button"
              onClick={handlePreviewVoice}
              disabled={previewingVoice}
              className="text-[11px] font-medium text-amber-300 hover:text-amber-200 flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              {previewingVoice ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Volume2 className="w-3 h-3" />
              )}
              Preview {selectedLang.name}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="Voice engine"
              value={voiceProvider}
              onChange={(e) =>
                setVoiceProvider(e.target.value as 'gemini' | 'elevenlabs')
              }
              className="w-full rounded-lg bg-zinc-900 border border-white/10 px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-amber-400/70"
            >
              <option value="elevenlabs">
                ElevenLabs ({selectedLang.elevenLabsModel === 'eleven_v3' ? 'v3' : 'v2'})
              </option>
              <option value="gemini">Gemini TTS (Free Native)</option>
            </select>

            {voiceProvider === 'elevenlabs' ? (
              <select
                aria-label={`${selectedLang.name} ElevenLabs voice agent`}
                value={selectedElevenVoiceId}
                disabled={loadingVoices || elevenVoices.length === 0}
                onChange={(e) => {
                  setSelectedElevenVoiceId(e.target.value);
                  setCustomVoiceId('');
                }}
                className="w-full rounded-lg bg-zinc-900 border border-white/10 px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-amber-400/70 disabled:text-zinc-500"
              >
                {loadingVoices ? (
                  <option value="">Finding {selectedLang.name} agents...</option>
                ) : elevenVoices.length > 0 ? (
                  elevenVoices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} {v.source === 'library' ? '(Library)' : '(My Voice)'}
                    </option>
                  ))
                ) : (
                  <option value="">
                    {elevenConfigured
                      ? `Search ${selectedLang.name} agents below`
                      : `Add ELEVENLABS_API_KEY secret`}
                  </option>
                )}
              </select>
            ) : (
              <select
                aria-label="Gemini TTS voice"
                value={selectedGeminiVoice}
                onChange={(e) => setSelectedGeminiVoice(e.target.value)}
                className="w-full rounded-lg bg-zinc-900 border border-white/10 px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-amber-400/70"
              >
                {geminiVoices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} · {v.accent}
                  </option>
                ))}
              </select>
            )}
          </div>

          {voiceProvider === 'elevenlabs' && (
            <div className="flex flex-col gap-2 pt-1 border-t border-white/8">
              {elevenConfigured ? (
                <>
                  {/* Live ElevenLabs Voice Library search for the selected language */}
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={voiceSearch}
                      onChange={(e) => setVoiceSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void fetchLanguageVoices(language, voiceSearch);
                        }
                      }}
                      placeholder={`Search ${selectedLang.name} agents (e.g. ${selectedLang.suggestedElevenAgents[0]?.name || selectedLang.name})`}
                      className="flex-1 rounded-md bg-zinc-900 border border-white/10 px-2.5 py-1.5 text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400/70"
                    />
                    <button
                      type="button"
                      onClick={() => void fetchLanguageVoices(language, voiceSearch)}
                      disabled={loadingVoices}
                      className="px-2.5 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      <Search className="w-3 h-3" />
                      Find
                    </button>
                  </div>

                  {selectedElevenObj && (
                    <div className="text-[11px] text-zinc-400 leading-snug">
                      <span className="text-amber-300 font-medium">{selectedElevenObj.name}</span>
                      {' · '}
                      {selectedElevenObj.accent}
                    </div>
                  )}

                  {/* Quick suggested talking agent search shortcuts */}
                  {selectedLang.suggestedElevenAgents.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-[10px] text-zinc-500 mr-1">
                        Top {selectedLang.name}:
                      </span>
                      {selectedLang.suggestedElevenAgents.slice(0, 4).map((ag) => (
                        <button
                          key={ag.name}
                          type="button"
                          onClick={() => {
                            setVoiceSearch(ag.name.split(' - ')[0]);
                            void fetchLanguageVoices(language, ag.name.split(' - ')[0]);
                          }}
                          className="text-[10px] px-2 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-white/8 text-zinc-300 cursor-pointer"
                        >
                          {ag.name.split(' - ')[0]}
                        </button>
                      ))}
                    </div>
                  )}

                  <input
                    type="text"
                    value={customVoiceId}
                    onChange={(e) => setCustomVoiceId(e.target.value)}
                    placeholder="Optional: paste specific ElevenLabs Voice ID"
                    className="w-full rounded-md bg-zinc-900 border border-white/10 px-2.5 py-1.5 text-[11px] font-mono-tabular text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-400/70"
                  />
                </>
              ) : (
                <div className="flex flex-col gap-1.5 text-[11px] text-zinc-400">
                  <div className="text-amber-300/95 font-medium">
                    Recommended {selectedLang.name} ElevenLabs Agents ({selectedLang.elevenLabsModel === 'eleven_v3' ? 'Eleven v3' : 'Multilingual v2'}):
                  </div>
                  <ul className="flex flex-col gap-1">
                    {selectedLang.suggestedElevenAgents.map((ag) => (
                      <li key={ag.name} className="leading-snug">
                        <span className="text-zinc-200 font-medium">{ag.name}</span>
                        <span className="text-zinc-500"> ({ag.gender})</span> — {ag.role}
                      </li>
                    ))}
                  </ul>
                  <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-zinc-500">
                    <span>
                      Add <code className="font-mono-tabular text-amber-300">ELEVENLABS_API_KEY</code> in Secrets to auto-discover live {selectedLang.name} voices.
                    </span>
                    <button
                      type="button"
                      onClick={() => setVoiceProvider('gemini')}
                      className="text-amber-300 hover:text-amber-200 underline whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Use Free Gemini TTS
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Live 4-Step Audio-First Progress Tracker */}
        {progress && (
          <div className="bg-zinc-950 border border-amber-400/30 rounded-xl p-3.5 flex flex-col gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-300">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span className="truncate">{progress.detail}</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5 text-[11px]">
              {[
                { s: 1, label: 'Script' },
                { s: 2, label: 'Audio' },
                { s: 3, label: 'Visuals' },
                { s: 4, label: 'Sync' },
              ].map((step) => {
                const done = progress.stage > step.s;
                const current = progress.stage === step.s;
                return (
                  <div
                    key={step.s}
                    className={`flex items-center gap-1 ${
                      done
                        ? 'text-amber-300'
                        : current
                        ? 'text-zinc-100 font-semibold'
                        : 'text-zinc-600'
                    }`}
                  >
                    {done ? (
                      <Check className="w-3 h-3 shrink-0" />
                    ) : (
                      <span className="font-mono-tabular">{step.s}.</span>
                    )}
                    <span>{step.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {mode === 'topic' ? (
          <form onSubmit={handleBuildFromTopic} className="flex flex-col gap-3.5">
            <div>
              <label htmlFor="film-topic" className="block text-xs text-zinc-400 mb-1.5">
                Topic premise (generates {selectedLang.name} script, audio & visuals)
              </label>
              <textarea
                id="film-topic"
                rows={3}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="Describe any story, event, history, or science topic..."
                className="w-full rounded-lg bg-zinc-950 border border-white/10 px-3 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-400/70 resize-none"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {SAMPLE_TOPICS.map((sp) => (
                <button
                  key={sp.label}
                  type="button"
                  onClick={() => {
                    setTopic(sp.topic);
                    setStyle(sp.style);
                    setLook(sp.look);
                    if (sp.style === 'crayon') {
                      setStoryArc('viral-explainer');
                    }
                  }}
                  className="text-xs text-zinc-400 hover:text-zinc-100 bg-zinc-900 hover:bg-zinc-800 border border-white/8 rounded-md px-2.5 py-1 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {sp.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="story-arc" className="block text-xs text-zinc-400 mb-1">
                  Storytelling Arc
                </label>
                <select
                  id="story-arc"
                  value={storyArc}
                  onChange={(e) => setStoryArc(e.target.value as StoryArcId)}
                  className="w-full rounded-lg bg-zinc-950 border border-white/10 px-2.5 py-2 text-xs text-zinc-200 focus:outline-none focus:border-amber-400/70"
                >
                  <option value="investigative">Investigative Documentary</option>
                  <option value="hero-journey">Emotional Hero Journey</option>
                  <option value="mystery-reveal">Mystery &amp; Revelation</option>
                  <option value="viral-explainer">Fast Viral Retention</option>
                </select>
              </div>

              <div>
                <label htmlFor="film-style" className="block text-xs text-zinc-400 mb-1">
                  Story Style
                </label>
                <select
                  id="film-style"
                  value={style}
                  onChange={(e) => {
                    const nextStyle = e.target.value as typeof style;
                    setStyle(nextStyle);
                    if (nextStyle === 'cinema') {
                      setLook('cinema');
                      if (veoBudgetMode === 'off') setVeoBudgetMode('eco');
                    } else if (nextStyle === 'crayon') {
                      setLook('crayon');
                      setStoryArc('viral-explainer');
                    } else if (look === 'crayon' || look === 'cinema') {
                      setLook('wall');
                    }
                  }}
                  className="w-full rounded-lg bg-zinc-950 border border-white/10 px-2.5 py-2 text-xs text-zinc-200 focus:outline-none focus:border-amber-400/70"
                >
                  <option value="cinema">Veo Cinema Movie (Full-Bleed)</option>
                  <option value="crayon">Crayon Explainer (Stick-Figure)</option>
                  <option value="documentary">Documentary</option>
                  <option value="explainer">Studio Explainer</option>
                  <option value="science">Engineering &amp; Science</option>
                  <option value="space">Space &amp; Trailer</option>
                </select>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="visual-source" className="text-xs text-zinc-400">
                  Cinematic Visual Engine (Free Only)
                </label>
                <span className="text-[11px] font-mono-tabular text-zinc-500">
                  {edenConfigured ? edenModelLabel : 'Free Archives + Eden Ready'}
                </span>
              </div>
              <select
                id="visual-source"
                value={visualSource}
                onChange={(e) => setVisualSource(e.target.value as VisualSourceMode)}
                className="w-full rounded-lg bg-zinc-950 border border-white/10 px-2.5 py-2 text-xs text-zinc-200 focus:outline-none focus:border-amber-400/70"
              >
                <option value="eden">
                  Eden AI Free Cinematic SDXL {edenConfigured ? '(Active · $0.00)' : '(Add EDEN_API_KEY)'}
                </option>
                <option value="auto">Auto (Eden Free + 100M Real Archives)</option>
                <option value="archive">Real Archives &amp; Museum Art Priority</option>
                <option value="ai-art">Gemini Editorial Illustration</option>
              </select>
              {visualSource === 'eden' && !edenConfigured && (
                <p className="text-[11px] text-zinc-400 bg-zinc-950 border border-white/8 rounded-lg px-2.5 py-1.5 leading-snug">
                  Add <code className="font-mono-tabular text-amber-300">EDEN_API_KEY</code> in Settings → Secrets to activate free Eden SDXL visuals ($0.00 OVHcloud only). Real free archives are used automatically until configured.
                </p>
              )}
            </div>

            {error && (
              <p className="text-xs text-red-400 bg-red-950/40 border border-red-500/20 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={isGenerating || !topic.trim()}
              className="w-full py-2.5 px-4 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Building Film...
                </>
              ) : (
                <>
                  <Clapperboard className="w-4 h-4" />
                  Generate {aspectRatio} Film ({selectedLang.name})
                </>
              )}
            </button>
          </form>
        ) : (
          <form onSubmit={handleBuildFromScriptAI} className="flex flex-col gap-3.5">
            <div>
              <label htmlFor="script-title" className="block text-xs text-zinc-400 mb-1">
                Film Title (optional)
              </label>
              <input
                id="script-title"
                type="text"
                value={scriptTitle}
                onChange={(e) => setScriptTitle(e.target.value)}
                placeholder={`e.g. ${selectedLang.name} Documentary`}
                className="w-full rounded-lg bg-zinc-950 border border-white/10 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-400/70"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="script-body" className="text-xs text-zinc-400">
                  Narration Script ({selectedLang.nativeName})
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setScriptBody(selectedLang.sampleScript);
                    if (!scriptTitle.trim()) {
                      setScriptTitle(`${selectedLang.name} Story`);
                    }
                  }}
                  className="text-[11px] text-amber-300 hover:text-amber-200 cursor-pointer"
                >
                  Load {selectedLang.name} sample
                </button>
              </div>
              <textarea
                id="script-body"
                rows={5}
                value={scriptBody}
                onChange={(e) => setScriptBody(e.target.value)}
                placeholder="Paste your narration script (one line or sentence per scene beat)..."
                className="w-full rounded-lg bg-zinc-950 border border-white/10 px-3 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-400/70 resize-y leading-relaxed"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="script-story-arc" className="block text-xs text-zinc-400 mb-1">
                  Storytelling Arc
                </label>
                <select
                  id="script-story-arc"
                  value={storyArc}
                  onChange={(e) => setStoryArc(e.target.value as StoryArcId)}
                  className="w-full rounded-lg bg-zinc-950 border border-white/10 px-2.5 py-2 text-xs text-zinc-200 focus:outline-none focus:border-amber-400/70"
                >
                  <option value="investigative">Investigative</option>
                  <option value="hero-journey">Hero Journey</option>
                  <option value="mystery-reveal">Mystery &amp; Reveal</option>
                  <option value="viral-explainer">Viral Retention</option>
                </select>
              </div>
              <div>
                <label htmlFor="script-visual-source" className="block text-xs text-zinc-400 mb-1">
                  Visual Engine (Free)
                </label>
                <select
                  id="script-visual-source"
                  value={visualSource}
                  onChange={(e) => setVisualSource(e.target.value as VisualSourceMode)}
                  className="w-full rounded-lg bg-zinc-950 border border-white/10 px-2.5 py-2 text-xs text-zinc-200 focus:outline-none focus:border-amber-400/70"
                >
                  <option value="eden">Eden AI Free SDXL</option>
                  <option value="auto">Auto (Eden + Archives)</option>
                  <option value="archive">Real Archives</option>
                  <option value="ai-art">Gemini Editorial</option>
                </select>
              </div>
            </div>

            {error && (
              <p className="text-xs text-red-400 bg-red-950/40 border border-red-500/20 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            <div className="flex flex-col gap-2">
              <button
                type="submit"
                disabled={isGenerating || !scriptBody.trim()}
                className="w-full py-2.5 px-4 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Building Film...
                  </>
                ) : (
                  <>
                    <FileText className="w-4 h-4" />
                    Generate {aspectRatio} Video from Script
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={isGenerating || !scriptBody.trim()}
                onClick={handleBuildDirectScript}
                className="w-full py-2 px-4 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 border border-white/10 text-zinc-200 font-medium text-xs flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5 text-amber-400" />
                Direct Script Parse + Audio & Visuals
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Optional User Archival Photos */}
      <section className="bg-[#111114] border border-white/10 rounded-xl p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">Custom Archival Photos</h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Override or supplement scene photos
            </p>
          </div>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-medium text-zinc-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ImagePlus className="w-3.5 h-3.5" />
            Add Photos
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*"
            className="hidden"
            onChange={(e) => handleFilesSelected(e.target.files)}
          />
        </div>

        {uploadedImages.length > 0 && (
          <div className="grid grid-cols-3 gap-2 pt-1">
            {uploadedImages.map((src, idx) => (
              <div
                key={idx}
                className="relative aspect-[4/3] rounded-md overflow-hidden border border-white/10 group"
              >
                <img
                  src={src}
                  alt={`Uploaded archive ${idx + 1}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <button
                  type="button"
                  onClick={() => onRemoveUploadedImage(idx)}
                  aria-label="Remove photo"
                  className="absolute top-1 right-1 p-1 rounded bg-black/75 text-zinc-200 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
