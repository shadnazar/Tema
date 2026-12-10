import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { LOOK_LIST } from '../engine/looks';
import { FilmRenderer } from '../engine/renderer';
import { ProceduralSfxEngine } from '../engine/sfx';
import { CameraTrack, FocusTrack } from '../engine/spline';
import { AspectRatio, BgmMood, CaptionStyle, FilmProject, LookId } from '../engine/types';

interface CinemaViewportProps {
  project: FilmProject;
  currentTime: number;
  isPlaying: boolean;
  isMuted: boolean;
  sfxEngine: ProceduralSfxEngine;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  onTimeChange: (t: number) => void;
  onPlayToggle: () => void;
  onMuteToggle: () => void;
  onLookChange: (look: LookId) => void;
  onCaptionStyleChange: (style: CaptionStyle) => void;
  onAspectRatioChange: (ratio: AspectRatio) => void;
  onBgmMoodChange: (mood: BgmMood) => void;
}

function formatTimecode(seconds: number): string {
  const s = Math.max(0, seconds);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const tenths = Math.floor((s - Math.floor(s)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

const CAPTION_OPTIONS: { id: CaptionStyle; label: string }[] = [
  { id: 'documentary', label: 'Modern Glass' },
  { id: 'kinetic', label: 'Kinetic' },
  { id: 'broadcast', label: 'Broadcast' },
  { id: 'minimal', label: 'Minimal' },
  { id: 'none', label: 'Off' },
];

const BGM_OPTIONS: { id: BgmMood; label: string }[] = [
  { id: 'documentary', label: 'Doc Score' },
  { id: 'epic', label: 'Epic' },
  { id: 'science', label: 'Science' },
  { id: 'emotional', label: 'Emotional' },
  { id: 'upbeat', label: 'Upbeat' },
  { id: 'off', label: 'Off' },
];

export const CinemaViewport: React.FC<CinemaViewportProps> = ({
  project,
  currentTime,
  isPlaying,
  isMuted,
  sfxEngine,
  canvasRef,
  onTimeChange,
  onPlayToggle,
  onMuteToggle,
  onLookChange,
  onCaptionStyleChange,
  onAspectRatioChange,
  onBgmMoodChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<FilmRenderer | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  if (!rendererRef.current) {
    rendererRef.current = new FilmRenderer();
  }

  const isPortrait = project.aspectRatio === '9:16';
  const canvasW = isPortrait ? 720 : 1280;
  const canvasH = isPortrait ? 1280 : 720;

  const camTrack = useMemo(() => new CameraTrack(project.cameraKeys), [project.cameraKeys]);
  const focusTrack = useMemo(() => new FocusTrack(project.focusKeys), [project.focusKeys]);

  // Preload project images whenever items change
  useEffect(() => {
    rendererRef.current?.preloadImages(project);
  }, [project]);

  // Render current frame whenever time or project state updates
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !rendererRef.current) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    rendererRef.current.syncVideos(project, currentTime, isPlaying);
    rendererRef.current.renderFrame(
      ctx,
      canvas.width,
      canvas.height,
      project,
      currentTime,
      camTrack,
      focusTrack
    );
  }, [canvasRef, project, currentTime, isPlaying, camTrack, focusTrack, canvasW, canvasH]);

  // Re-render periodically while paused so newly decoded images & Veo video frames appear immediately
  useEffect(() => {
    const timer = window.setInterval(() => {
      const canvas = canvasRef.current;
      if (!canvas || !rendererRef.current || isPlaying) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      rendererRef.current.syncVideos(project, currentTime, false);
      rendererRef.current.renderFrame(
        ctx,
        canvas.width,
        canvas.height,
        project,
        currentTime,
        camTrack,
        focusTrack
      );
    }, 350);
    return () => window.clearInterval(timer);
  }, [canvasRef, project, currentTime, isPlaying, camTrack, focusTrack]);

  const activeLine = useMemo(
    () => project.lines.find((l) => currentTime >= l.start && currentTime <= l.end + 0.15),
    [project.lines, currentTime]
  );

  const handleStepBeat = (dir: -1 | 1) => {
    sfxEngine.stopVoice();
    if (dir === -1) {
      const prev = [...project.lines].reverse().find((l) => l.start < currentTime - 0.35);
      onTimeChange(prev ? prev.start : 0);
    } else {
      const next = project.lines.find((l) => l.start > currentTime + 0.15);
      if (next) onTimeChange(next.start);
    }
  };

  const handleCaptureStill = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.id}_${project.aspectRatio.replace(':', 'x')}_${currentTime.toFixed(1)}s.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleToggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current
        .requestFullscreen?.()
        .then(() => setIsFullscreen(true))
        .catch(() => {});
    } else {
      document
        .exitFullscreen?.()
        .then(() => setIsFullscreen(false))
        .catch(() => {});
    }
  };

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const progressPct =
    project.duration > 0 ? Math.min(100, (currentTime / project.duration) * 100) : 0;

  return (
    <div ref={containerRef} className="flex flex-col gap-4">
      {/* Master Cinema Stage (adapts cleanly between 16:9 widescreen and 9:16 vertical Reels) */}
      <div className="w-full bg-[#050507] rounded-xl border border-white/10 shadow-2xl overflow-hidden flex items-center justify-center relative group">
        <div
          className={`relative overflow-hidden bg-black ${
            isPortrait
              ? 'aspect-[9/16] h-[640px] max-w-full my-3 rounded-lg border border-white/10 shadow-xl'
              : 'aspect-video w-full'
          }`}
        >
          <canvas
            ref={canvasRef}
            width={canvasW}
            height={canvasH}
            onClick={onPlayToggle}
            className="w-full h-full object-contain cursor-pointer block"
          />

          {/* Subtle play prompt overlay when paused at 0 */}
          {!isPlaying && currentTime < 0.08 && (
            <button
              type="button"
              onClick={onPlayToggle}
              aria-label="Play film"
              className="absolute inset-0 flex items-center justify-center bg-black/25 hover:bg-black/15 transition-colors cursor-pointer"
            >
              <span className="w-16 h-16 rounded-full bg-amber-400 text-zinc-950 flex items-center justify-center shadow-xl transition-transform duration-150 hover:scale-105">
                <Play className="w-7 h-7 fill-current ml-0.5" />
              </span>
            </button>
          )}
        </div>

        {/* Top-right utility actions on hover */}
        <div className="absolute top-3 right-3 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity duration-150">
          <button
            type="button"
            onClick={handleCaptureStill}
            title="Save probe still (PNG)"
            className="px-2.5 py-1.5 rounded-lg bg-zinc-950/80 hover:bg-zinc-900 border border-white/15 text-xs font-medium text-zinc-200 flex items-center gap-1.5 backdrop-blur-sm whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" />
            Save Still
          </button>
          <button
            type="button"
            onClick={handleToggleFullscreen}
            title="Toggle fullscreen"
            className="p-1.5 rounded-lg bg-zinc-950/80 hover:bg-zinc-900 border border-white/15 text-zinc-200 backdrop-blur-sm cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize2 className="w-4 h-4" />
            ) : (
              <Maximize2 className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {/* Transport & Scrubber Bar */}
      <div className="bg-[#111114] border border-white/10 rounded-xl px-4 py-3.5 flex flex-col gap-3">
        <div className="relative h-6 flex items-center">
          <div className="w-full h-1.5 bg-zinc-800 rounded-full overflow-hidden relative">
            <div
              className="h-full bg-amber-400 rounded-full"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {project.lines.map((line) => {
            const left = (line.start / Math.max(0.1, project.duration)) * 100;
            return (
              <span
                key={line.id}
                style={{ left: `${left}%` }}
                className="pointer-events-none absolute top-1/2 -translate-y-1/2 w-[2px] h-2.5 bg-zinc-500/70"
              />
            );
          })}

          {project.cues
            .filter((c) => c.kind === 'stamp' || c.kind === 'boom')
            .map((cue, idx) => {
              const left = (cue.t / Math.max(0.1, project.duration)) * 100;
              return (
                <span
                  key={`${cue.kind}-${idx}`}
                  style={{ left: `${left}%` }}
                  className="pointer-events-none absolute top-1/2 -translate-y-1/2 w-[3px] h-3.5 bg-red-500/90 rounded-full"
                />
              );
            })}

          <input
            type="range"
            min={0}
            max={project.duration}
            step={0.05}
            value={currentTime}
            aria-label="Timeline scrubber"
            onChange={(e) => {
              sfxEngine.stopVoice();
              onTimeChange(parseFloat(e.target.value));
            }}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onPlayToggle}
              className="px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 font-semibold text-sm flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current" />
              )}
              {isPlaying ? 'Pause' : 'Play'}
            </button>

            <button
              type="button"
              onClick={() => {
                sfxEngine.stopVoice();
                onTimeChange(0);
              }}
              aria-label="Restart from beginning"
              className="p-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-300 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => handleStepBeat(-1)}
              aria-label="Previous beat"
              className="p-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-300 transition-colors cursor-pointer"
            >
              <SkipBack className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => handleStepBeat(1)}
              aria-label="Next beat"
              className="p-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-300 transition-colors cursor-pointer"
            >
              <SkipForward className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onMuteToggle}
              aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
              className="p-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-300 transition-colors cursor-pointer"
            >
              {isMuted ? (
                <VolumeX className="w-4 h-4 text-zinc-500" />
              ) : (
                <Volume2 className="w-4 h-4 text-amber-400" />
              )}
            </button>

            <div className="pl-2 font-mono-tabular text-xs text-zinc-400 whitespace-nowrap">
              <span className="text-zinc-100 font-medium">{formatTimecode(currentTime)}</span>
              <span className="mx-1.5 text-zinc-600">/</span>
              <span>{formatTimecode(project.duration)}</span>
            </div>
          </div>

          <div className="text-xs text-zinc-400 truncate max-w-md">
            {activeLine ? (
              <span>
                <span className="text-zinc-500 mr-2 font-mono-tabular">
                  Beat {String(activeLine.id).padStart(2, '0')}
                </span>
                <span className="text-zinc-200">{activeLine.hero}</span>
              </span>
            ) : (
              <span>
                {project.lines.length} beats · {project.items.length} items · {canvasW}×{canvasH}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Aspect Ratio, Look & Caption Controls Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-2">
          <span className="text-xs text-zinc-500 font-medium whitespace-nowrap">Frame</span>
          <div className="flex items-center gap-1 p-1 bg-[#111114] border border-white/10 rounded-lg">
            {(['16:9', '9:16'] as const).map((ratio) => (
              <button
                key={ratio}
                type="button"
                onClick={() => onAspectRatioChange(ratio)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  project.aspectRatio === ratio
                    ? 'bg-amber-400 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {ratio}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <span className="text-xs text-zinc-500 font-medium whitespace-nowrap">Look</span>
          <div className="flex items-center gap-1 p-1 bg-[#111114] border border-white/10 rounded-lg">
            {LOOK_LIST.map((lk) => (
              <button
                key={lk.id}
                type="button"
                onClick={() => onLookChange(lk.id)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  project.look === lk.id
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {lk.name}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-zinc-500 font-medium whitespace-nowrap">Captions</span>
          <div className="flex items-center gap-1 p-1 bg-[#111114] border border-white/10 rounded-lg">
            {CAPTION_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onCaptionStyleChange(opt.id)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  project.captionStyle === opt.id
                    ? 'bg-amber-400 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="bgm-mood-select" className="text-xs text-zinc-500 font-medium whitespace-nowrap">
            BGM
          </label>
          <select
            id="bgm-mood-select"
            value={project.bgmMood || 'documentary'}
            onChange={(e) => onBgmMoodChange(e.target.value as BgmMood)}
            className="rounded-lg bg-[#111114] border border-white/10 px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-amber-400/70 cursor-pointer"
          >
            {BGM_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
};
