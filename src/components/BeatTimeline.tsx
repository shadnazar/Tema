import React, { useEffect, useState } from 'react';
import { Film, Image as ImageIcon, Loader2, Mic, Play, UserCheck, Volume2 } from 'lucide-react';
import { getLanguageByCode, LANGUAGES } from '../engine/languages';
import { ProceduralSfxEngine } from '../engine/sfx';
import { FilmProject, ScriptLine, VisualAlternative } from '../engine/types';
import { fetchJsonWithAsyncTask, readJsonSafe } from '../utils/safeFetchJson';

interface VoiceItem {
  id: string;
  name: string;
  accent: string;
  source?: 'workspace' | 'library';
  publicOwnerId?: string;
  previewUrl?: string;
}

interface BeatTimelineProps {
  project: FilmProject;
  currentTime: number;
  sfxEngine: ProceduralSfxEngine;
  onJumpToTime: (t: number) => void;
  onUpdateLineText: (lineId: number, text: string) => void;
  onAttachLineAudio: (lineId: number, audioUrl: string, durationSec: number) => void;
  onUpdateProjectLanguage: (language: string) => void;
  onApplyBeatVisual?: (line: ScriptLine, imageDataUrl: string, credit: string) => void;
  onApplyBeatVideo?: (
    line: ScriptLine,
    videoUrl: string,
    posterDataUrl?: string,
    credit?: string
  ) => void;
}

const FALLBACK_GEMINI_VOICES: VoiceItem[] = [
  { id: 'Charon', name: 'Charon', accent: 'Deep Documentary' },
  { id: 'Kore', name: 'Kore', accent: 'Crisp Editorial' },
  { id: 'Fenrir', name: 'Fenrir', accent: 'Dramatic Gravitas' },
  { id: 'Puck', name: 'Puck', accent: 'Energetic Explainer' },
  { id: 'Zephyr', name: 'Zephyr', accent: 'Calm Narrator' },
];

export const BeatTimeline: React.FC<BeatTimelineProps> = ({
  project,
  currentTime,
  sfxEngine,
  onJumpToTime,
  onUpdateLineText,
  onAttachLineAudio,
  onUpdateProjectLanguage,
  onApplyBeatVisual,
  onApplyBeatVideo,
}) => {
  const [provider, setProvider] = useState<'elevenlabs' | 'gemini'>('gemini');
  const [elevenConfigured, setElevenConfigured] = useState<boolean>(false);
  const [loadingVoices, setLoadingVoices] = useState<boolean>(false);
  const [elevenVoices, setElevenVoices] = useState<VoiceItem[]>([]);
  const [geminiVoices, setGeminiVoices] = useState<VoiceItem[]>(FALLBACK_GEMINI_VOICES);
  const [selectedElevenVoice, setSelectedElevenVoice] = useState<string>('');
  const [selectedGeminiVoice, setSelectedGeminiVoice] = useState<string>('Charon');
  const [synthesizingId, setSynthesizingId] = useState<number | 'all' | null>(null);
  const [swappingVisualKey, setSwappingVisualKey] = useState<string | null>(null);
  const [animatingBeatId, setAnimatingBeatId] = useState<number | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const activeLanguage = project.language || 'ml';
  const langMeta = getLanguageByCode(activeLanguage);
  const indianLanguages = LANGUAGES.filter((l) => l.region === 'Indian');
  const globalLanguages = LANGUAGES.filter((l) => l.region === 'Global');

  // Re-fetch language-matched ElevenLabs voices whenever the project's language changes
  useEffect(() => {
    let cancelled = false;
    setLoadingVoices(true);
    fetch(`/api/voice/providers?language=${encodeURIComponent(activeLanguage)}`)
      .then((r) =>
        readJsonSafe<{
          elevenlabsConfigured?: boolean;
          elevenVoices?: VoiceItem[];
          geminiVoices?: VoiceItem[];
        }>(r)
      )
      .then((data) => {
        if (cancelled) return;
        const isElevenReady = Boolean(data.elevenlabsConfigured);
        setElevenConfigured(isElevenReady);
        if (isElevenReady && Array.isArray(data.elevenVoices) && data.elevenVoices.length > 0) {
          setElevenVoices(data.elevenVoices);
          setSelectedElevenVoice(data.elevenVoices[0].id);
          setProvider('elevenlabs');
        } else {
          setElevenVoices(Array.isArray(data.elevenVoices) ? data.elevenVoices : []);
          setSelectedElevenVoice(
            Array.isArray(data.elevenVoices) && data.elevenVoices[0]?.id
              ? data.elevenVoices[0].id
              : ''
          );
        }
        if (Array.isArray(data.geminiVoices) && data.geminiVoices.length > 0) {
          setGeminiVoices(data.geminiVoices);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingVoices(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeLanguage]);

  const selectedElevenObj = elevenVoices.find((v) => v.id === selectedElevenVoice);

  const synthesizeLine = async (line: ScriptLine) => {
    const res = await fetch('/api/film/narrate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: line.spoken || line.text,
        provider,
        voiceId: selectedElevenVoice,
        publicOwnerId: selectedElevenObj?.publicOwnerId || '',
        voiceLabel: selectedElevenObj?.name || '',
        voiceName: selectedGeminiVoice,
        language: activeLanguage,
        style: 'Measured, articulate documentary narrator with subtle dramatic pacing',
        allowGeminiFallback: true,
      }),
    });
    const data = await readJsonSafe<{
      localizedText?: string;
      audioDataUrl?: string;
      durationSec?: number;
    }>(res, 'Voice synthesis failed.');
    if (data.localizedText && typeof data.localizedText === 'string') {
      onUpdateLineText(line.id, data.localizedText);
    }
    if (data.audioDataUrl) {
      const decoded = await sfxEngine.decodeVoiceDataUrl(data.audioDataUrl);
      const dur =
        decoded && decoded.duration >= 0.35
          ? decoded.duration
          : typeof data.durationSec === 'number' && data.durationSec >= 0.35
          ? data.durationSec
          : 0;
      onAttachLineAudio(line.id, data.audioDataUrl, dur);
    }
  };

  const handleSynthesizeSingle = async (line: ScriptLine) => {
    setVoiceError(null);
    setSynthesizingId(line.id);
    try {
      await synthesizeLine(line);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Failed to synthesize audio.');
    } finally {
      setSynthesizingId(null);
    }
  };

  const handleSynthesizeAll = async () => {
    setVoiceError(null);
    setSynthesizingId('all');
    const failedBeats: number[] = [];
    try {
      for (let i = 0; i < project.lines.length; i++) {
        const line = project.lines[i];
        if (!line.audioUrl) {
          try {
            await synthesizeLine(line);
          } catch {
            failedBeats.push(i + 1);
          }
        }
      }
      if (failedBeats.length > 0) {
        setVoiceError(
          `Completed remaining beats, but beat${failedBeats.length > 1 ? 's' : ''} #${failedBeats.join(', #')} failed to synthesize. Click Voice on those rows to retry.`
        );
      }
    } finally {
      setSynthesizingId(null);
    }
  };

  const handleSwapAlternativeVisual = async (line: ScriptLine, alt: VisualAlternative) => {
    if (!onApplyBeatVisual || swappingVisualKey) return;
    const key = `${line.id}:${alt.url}`;
    setSwappingVisualKey(key);
    setVoiceError(null);
    try {
      const res = await fetch('/api/visuals/fetch-dataurl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: alt.url, credit: alt.credit }),
      });
      const data = await readJsonSafe<{ imageDataUrl?: string; credit?: string }>(
        res,
        'Could not load selected visual.'
      );
      if (!data.imageDataUrl) {
        throw new Error('Could not load selected visual.');
      }
      onApplyBeatVisual(line, data.imageDataUrl, data.credit || alt.credit);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Failed to swap beat visual.');
    } finally {
      setSwappingVisualKey(null);
    }
  };

  const handleAnimateBeatWithVeo = async (line: ScriptLine) => {
    if (!onApplyBeatVideo || animatingBeatId !== null) return;
    setAnimatingBeatId(line.id);
    setVoiceError(null);
    try {
      // Find existing beat PrintItem image so Veo smoothly animates the exact frame + locked character sheet
      const matchedPrint = project.items.find(
        (it) =>
          it.type === 'print' &&
          (it.id === line.visualItemId || Math.abs(it.tIn - line.start) < 0.35)
      );
      const startFrameDataUrl =
        matchedPrint && matchedPrint.type === 'print' && matchedPrint.imageSrc?.startsWith('data:image/')
          ? matchedPrint.imageSrc
          : undefined;
      const beatDur = Math.max(3, Math.min(8, Math.round(line.end - line.start) || 5));
      const data = await fetchJsonWithAsyncTask<{
        videoUrl?: string;
        posterDataUrl?: string;
        credit?: string;
      }>(
        '/api/film/veo-beat',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: `${line.hero || line.take}: ${line.text}`,
            motionDirection: line.motionDirection,
            facialExpression: line.facialExpression,
            visualBible: project.visualBible,
            characterDesign: project.characterDesign,
            characterSheetDataUrl: project.characterSheetUrl,
            startFrameDataUrl,
            styleMode: project.look === 'crayon' ? 'crayon' : 'cinema',
            aspectRatio: project.aspectRatio,
            durationSec: beatDur,
            resolution: '720p',
            asyncTask: true,
          }),
        },
        { fallbackError: 'Veo beat animation failed.' }
      );
      if (!data.videoUrl) {
        throw new Error('Veo beat animation failed.');
      }
      onApplyBeatVideo(line, data.videoUrl, data.posterDataUrl, data.credit);
      onJumpToTime(line.start);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Could not animate beat with Veo.');
    } finally {
      setAnimatingBeatId(null);
    }
  };

  const narratedCount = project.lines.filter((l) => Boolean(l.audioUrl)).length;
  const activeVoices = provider === 'elevenlabs' ? elevenVoices : geminiVoices;
  const activeVoiceValue =
    provider === 'elevenlabs' ? selectedElevenVoice : selectedGeminiVoice;

  return (
    <div className="flex flex-col gap-5">
      {/* Voiceover Studio Header Bar */}
      <div className="flex flex-col gap-3.5 pb-4 border-b border-white/10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-zinc-100">
              Beat Table & Voiceover
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              {project.lines.length} narration beats · {narratedCount} voiceover clips synced · Timings auto-adjust to voice length
            </p>
          </div>

          {/* Voice Engine Switcher */}
          <div className="flex items-center gap-1 p-1 bg-[#111114] border border-white/10 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setProvider('elevenlabs');
                setVoiceError(null);
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                provider === 'elevenlabs'
                  ? 'bg-amber-400 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              ElevenLabs ({langMeta.elevenLabsModel === 'eleven_v3' ? 'v3' : 'v2'})
            </button>
            <button
              type="button"
              onClick={() => {
                setProvider('gemini');
                setVoiceError(null);
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                provider === 'gemini'
                  ? 'bg-amber-400 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              Gemini TTS
            </button>
          </div>
        </div>

        {/* Language, Voice, and Synthesize All controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Voiceover language"
            value={activeLanguage}
            onChange={(e) => onUpdateProjectLanguage(e.target.value)}
            className="rounded-lg bg-[#111114] border border-white/10 px-3 py-2 text-xs text-zinc-200 focus:outline-none focus:border-amber-400/70"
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

          <select
            aria-label={`${langMeta.name} narrator voice`}
            value={activeVoiceValue}
            disabled={provider === 'elevenlabs' && (loadingVoices || activeVoices.length === 0)}
            onChange={(e) =>
              provider === 'elevenlabs'
                ? setSelectedElevenVoice(e.target.value)
                : setSelectedGeminiVoice(e.target.value)
            }
            className="rounded-lg bg-[#111114] border border-white/10 px-3 py-2 text-xs text-zinc-200 focus:outline-none focus:border-amber-400/70 max-w-xs disabled:text-zinc-500"
          >
            {provider === 'elevenlabs' && loadingVoices ? (
              <option value="">Finding {langMeta.name} voices...</option>
            ) : activeVoices.length > 0 ? (
              activeVoices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} · {v.accent}
                </option>
              ))
            ) : (
              <option value="">
                No {langMeta.name} ElevenLabs agent loaded yet
              </option>
            )}
          </select>

          <button
            type="button"
            disabled={synthesizingId !== null}
            onClick={handleSynthesizeAll}
            className="ml-auto px-4 py-2 rounded-lg bg-zinc-100 hover:bg-white disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 font-semibold text-xs flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {synthesizingId === 'all' ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Recording Narration...
              </>
            ) : (
              <>
                <Mic className="w-3.5 h-3.5" />
                {narratedCount > 0 && narratedCount < project.lines.length
                  ? `Voice Missing Beats (${project.lines.length - narratedCount})`
                  : 'Synthesize Full Voiceover'}
              </>
            )}
          </button>
        </div>

        {provider === 'elevenlabs' && !elevenConfigured && (
          <div className="text-xs text-amber-200/90 bg-amber-500/10 border border-amber-400/20 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <span>
              Add <code className="font-mono-tabular text-amber-300">ELEVENLABS_API_KEY</code> in{' '}
              <strong>Settings &gt; Secrets</strong> to auto-load {langMeta.name} ElevenLabs agents (such as{' '}
              {langMeta.suggestedElevenAgents
                .slice(0, 3)
                .map((a) => a.name.split(' - ')[0])
                .join(', ')}
              ), or use built-in Gemini TTS right now.
            </span>
            <button
              type="button"
              onClick={() => setProvider('gemini')}
              className="text-xs font-semibold text-amber-300 hover:text-amber-200 underline whitespace-nowrap cursor-pointer"
            >
              Use Gemini TTS
            </button>
          </div>
        )}
        {project.characterSheetUrl && (
          <div className="flex items-center gap-3 bg-[#111114] border border-white/10 rounded-lg p-2.5">
            <img
              src={project.characterSheetUrl}
              alt="Locked Character Reference Sheet"
              className="w-12 h-12 rounded-md object-cover border border-amber-400/40 shrink-0"
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-zinc-100 flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="truncate">
                  Character Sheet Locked{project.characterDesign?.name ? ` · ${project.characterDesign.name}` : ''}
                </span>
              </div>
              <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                {project.characterDesign?.visualDna || 'Consistent protagonist face & wardrobe reused across Veo clips and stills.'}
              </p>
            </div>
          </div>
        )}
      </div>

      {voiceError && (
        <div className="text-xs text-red-400 bg-red-950/40 border border-red-500/20 rounded-lg px-3.5 py-2.5">
          {voiceError}
        </div>
      )}

      {/* Beat Rows */}
      <div className="bg-[#111114] border border-white/10 rounded-xl overflow-hidden divide-y divide-white/8">
        {project.lines.map((line) => {
          const isActive = currentTime >= line.start && currentTime <= line.end + 0.12;
          const isWorking =
            synthesizingId === line.id || (synthesizingId === 'all' && !line.audioUrl);
          return (
            <div
              key={line.id}
              className={`px-4 py-3.5 flex flex-col md:flex-row md:items-center gap-3 md:gap-5 transition-colors ${
                isActive ? 'bg-amber-400/8' : 'hover:bg-white/[0.02]'
              }`}
            >
              {/* Jump button & timing */}
              <div className="flex items-center gap-3 shrink-0 md:w-44">
                <button
                  type="button"
                  onClick={() => onJumpToTime(line.start)}
                  aria-label={`Jump to beat ${line.id}`}
                  className={`w-8 h-8 rounded-lg flex items-center justify-center border transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-amber-400 text-zinc-950 border-amber-400'
                      : 'bg-zinc-900 text-zinc-300 border-white/10 hover:text-white'
                  }`}
                >
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                </button>
                <div className="min-w-0">
                  <div className="text-xs font-mono-tabular text-zinc-200">
                    {line.start.toFixed(1)}s – {line.end.toFixed(1)}s
                  </div>
                  <div className="text-xs text-zinc-500 truncate">{line.take}</div>
                </div>
              </div>

              {/* Editable narration text, hero direction & 1-click verified visual swap */}
              <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                <input
                  type="text"
                  value={line.text}
                  onChange={(e) => onUpdateLineText(line.id, e.target.value)}
                  className="w-full bg-transparent text-sm text-zinc-100 focus:outline-none focus:bg-zinc-950/70 rounded px-1.5 py-0.5 -mx-1.5"
                />
                <div className="text-xs text-zinc-500 truncate">
                  Hero: <span className="text-zinc-400">{line.hero}</span>
                  {line.facialExpression ? ` · Expression: ${line.facialExpression}` : ''}
                </div>
                {onApplyBeatVisual && line.visualAlternatives && line.visualAlternatives.length > 0 && (
                  <div className="flex items-center gap-1.5 pt-0.5 overflow-x-auto">
                    <span className="text-[10px] text-zinc-500 flex items-center gap-1 shrink-0 mr-0.5">
                      <ImageIcon className="w-3 h-3 text-amber-400/80" />
                      Swap visual:
                    </span>
                    {line.visualAlternatives.slice(0, 5).map((alt, altIdx) => {
                      const swapKey = `${line.id}:${alt.url}`;
                      const isSwapping = swappingVisualKey === swapKey;
                      return (
                        <button
                          key={`${alt.url}-${altIdx}`}
                          type="button"
                          disabled={swappingVisualKey !== null}
                          onClick={() => void handleSwapAlternativeVisual(line, alt)}
                          title={`Use ${alt.title || 'visual'} (${alt.credit})`}
                          className="relative w-12 h-8 rounded overflow-hidden border border-white/15 hover:border-amber-400 shrink-0 bg-zinc-900 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <img
                            src={`/api/visuals/proxy?url=${encodeURIComponent(alt.thumbUrl || alt.url)}`}
                            alt={alt.title || `Alternative ${altIdx + 1}`}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                          {isSwapping && (
                            <span className="absolute inset-0 bg-black/65 flex items-center justify-center">
                              <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Per-beat Veo animation & voice triggers */}
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {onApplyBeatVideo && (
                  <button
                    type="button"
                    disabled={animatingBeatId !== null}
                    onClick={() => void handleAnimateBeatWithVeo(line)}
                    title={
                      line.videoUrl
                        ? 'Re-generate Veo 3 motion clip for this beat (720p)'
                        : 'Upgrade this beat to real Veo 3 AI motion video (720p, beat-clamped)'
                    }
                    className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
                      line.videoUrl
                        ? 'bg-amber-400/15 border-amber-400/40 text-amber-300 hover:bg-amber-400/25'
                        : 'bg-zinc-900 hover:bg-zinc-800 border-white/10 text-zinc-200'
                    }`}
                  >
                    {animatingBeatId === line.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                    ) : (
                      <Film className="w-3.5 h-3.5 text-amber-400" />
                    )}
                    {animatingBeatId === line.id
                      ? 'Animating...'
                      : line.videoUrl
                      ? 'Veo Active'
                      : 'Animate (Veo)'}
                  </button>
                )}
                {line.audioUrl && (
                  <span className="text-xs text-amber-300 flex items-center gap-1 whitespace-nowrap">
                    <Volume2 className="w-3.5 h-3.5" />
                    Voiced
                  </span>
                )}
                <button
                  type="button"
                  disabled={synthesizingId !== null}
                  onClick={() => handleSynthesizeSingle(line)}
                  className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs text-zinc-200 disabled:text-zinc-600 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isWorking ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Mic className="w-3.5 h-3.5" />
                  )}
                  {line.audioUrl ? 'Re-voice' : 'Voice'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Fact Notes from cinematic-skill */}
      {project.factNotes.length > 0 && (
        <div className="pt-2">
          <h3 className="text-xs font-semibold text-zinc-400 mb-2">
            Verified Fact Notes
          </h3>
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2 text-xs text-zinc-400 leading-relaxed">
            {project.factNotes.map((note, idx) => (
              <li key={idx} className="flex gap-2">
                <span className="font-mono-tabular text-zinc-600 shrink-0">
                  {String(idx + 1).padStart(2, '0')}.
                </span>
                <span>{note}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
