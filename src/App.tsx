import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Image as ImageIcon, Layers, Loader2, Plus, Share2, Stamp as StampIcon } from 'lucide-react';
import { BeatTimeline } from './components/BeatTimeline';
import { CinemaViewport } from './components/CinemaViewport';
import { DirectorPanel } from './components/DirectorPanel';
import { ExportModal, RenderedVideoAsset } from './components/ExportModal';
import { SkillRepoExplorer } from './components/SkillRepoExplorer';
import { VideoEditorStudio } from './components/VideoEditorStudio';
import { VisualLibraryBrowser } from './components/VisualLibraryBrowser';
import { triggerFileDownload } from './engine/exporters';
import { getLanguageByCode } from './engine/languages';
import { PALETTE } from './engine/looks';
import { INITIAL_PROJECTS, syncBeatDurationInProject } from './engine/presets';
import { ProceduralSfxEngine } from './engine/sfx';
import {
  AspectRatio,
  BgmMood,
  BoardItem,
  CaptionStyle,
  FilmProject,
  LookId,
  ScriptLine,
  SocialPostDraft,
} from './engine/types';

type ActiveSection = 'stage' | 'editor' | 'visuals' | 'items' | 'repo';

const STORAGE_PROJECTS_KEY = 'cinematic_studio_custom_projects_v1';
const BUILTIN_PROJECT_IDS = new Set(INITIAL_PROJECTS.map((p) => p.id));

function loadInitialProjects(): FilmProject[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_PROJECTS_KEY);
    if (!raw) return INITIAL_PROJECTS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return INITIAL_PROJECTS;
    const validCustom = parsed.filter(
      (p): p is FilmProject =>
        Boolean(p && typeof p.id === 'string' && Array.isArray(p.lines) && Array.isArray(p.items)) &&
        !BUILTIN_PROJECT_IDS.has(p.id)
    );
    return [...validCustom, ...INITIAL_PROJECTS];
  } catch {
    return INITIAL_PROJECTS;
  }
}

export default function App() {
  const [projects, setProjects] = useState<FilmProject[]>(loadInitialProjects);
  const [activeProjectId, setActiveProjectId] = useState<string>(() => INITIAL_PROJECTS[0].id);
  const [projectRevision, setProjectRevision] = useState<number>(0);
  const [activeSection, setActiveSection] = useState<ActiveSection>('stage');
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [uploadedImages, setUploadedImages] = useState<string[]>([]);
  const [exportOpen, setExportOpen] = useState<boolean>(false);
  const [exportInitialTab, setExportInitialTab] = useState<'post' | 'export'>('post');

  // Real-time WebM export state (revision-stamped so edits automatically invalidate stale exports)
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [renderedVideo, setRenderedVideo] = useState<RenderedVideoAsset | null>(null);
  const autoDownloadOnStopRef = useRef<boolean>(true);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  // Quick board stamp creator state
  const [newStampText, setNewStampText] = useState('CONFIRMED');
  const [visualTargetItemId, setVisualTargetItemId] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sfxRef = useRef<ProceduralSfxEngine | null>(null);
  if (!sfxRef.current) {
    sfxRef.current = new ProceduralSfxEngine();
  }

  const project = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0],
    [projects, activeProjectId]
  );

  // Imperative playhead + active beat tracking (kept strictly outside React state updaters so StrictMode never double-fires or drops beats)
  const playheadRef = useRef<number>(0);
  const prevTimeRef = useRef<number>(0);
  const activeLineIdRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastFrameTsRef = useRef<number>(0);

  const stopRecordingFinalize = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
    setIsRecording(false);
  }, []);

  // Main 60fps playback & audio synchronization loop (Voice + Adaptive BGM + Procedural SFX)
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      sfxRef.current?.stopRoomTone();
      sfxRef.current?.stopBgm();
      sfxRef.current?.stopVoice();
      activeLineIdRef.current = null;
      return;
    }

    let cancelled = false;

    const startSyncLoop = async () => {
      const sfx = sfxRef.current;
      if (!sfx) return;

      await sfx.ensureContextRunning();
      sfx.setMuted(isMuted);
      // Pre-decode all beat audio buffers BEFORE advancing the playhead so Beat 1 & every subsequent beat fire with 0ms lag
      await sfx.preloadVoices(project.lines.map((l) => l.audioUrl));
      if (cancelled) return;

      if (!isMuted) {
        sfx.startRoomTone();
        sfx.startBgm(project.bgmMood || 'documentary');
      }

      const startPos = playheadRef.current;
      prevTimeRef.current = startPos;
      activeLineIdRef.current = null;
      lastFrameTsRef.current = performance.now();

      // Immediately resume/start voiceover if playhead is already inside a beat (e.g., resumed from pause or jumped mid-beat)
      const initialLine = project.lines.find((l) => startPos >= l.start && startPos < l.end);
      if (initialLine) {
        activeLineIdRef.current = initialLine.id;
        if (initialLine.audioUrl && !isMuted) {
          void sfx.playVoiceDataUrl(initialLine.audioUrl, Math.max(0, startPos - initialLine.start));
        }
      }

      const tick = (now: number) => {
        if (cancelled) return;
        const dt = Math.min(0.08, Math.max(0, (now - lastFrameTsRef.current) / 1000));
        lastFrameTsRef.current = now;

        const from = prevTimeRef.current;
        const next = Math.min(project.duration, from + dt);
        prevTimeRef.current = next;
        playheadRef.current = next;

        // 1. Trigger procedural SFX cues crossed during [from, next)
        if (!isMuted) {
          for (const cue of project.cues) {
            if (cue.t >= from && cue.t < next) {
              sfx.triggerCue(cue);
            }
          }
        }

        // 2. State-based voiceover lock: guarantees every single beat plays from exact offset with ZERO silent skips
        const currentLine = project.lines.find((l) => next >= l.start && next < l.end);
        const currentLineId = currentLine ? currentLine.id : null;
        if (currentLineId !== activeLineIdRef.current) {
          activeLineIdRef.current = currentLineId;
          if (currentLine?.audioUrl && !isMuted) {
            void sfx.playVoiceDataUrl(
              currentLine.audioUrl,
              Math.max(0, next - currentLine.start)
            );
          }
        }

        setCurrentTime(next);

        if (next >= project.duration) {
          setIsPlaying(false);
          sfx.stopVoice();
          sfx.stopRoomTone();
          sfx.stopBgm();
          activeLineIdRef.current = null;
          if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
            stopRecordingFinalize();
          }
          return;
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    };

    void startSyncLoop();

    return () => {
      cancelled = true;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      sfxRef.current?.stopVoice();
      sfxRef.current?.stopRoomTone();
      sfxRef.current?.stopBgm();
      activeLineIdRef.current = null;
    };
  }, [isPlaying, project, isMuted, stopRecordingFinalize]);

  // Safely persist user-generated projects to localStorage (graceful fallback if quota is tight)
  useEffect(() => {
    const customProjects = projects.filter((p) => !BUILTIN_PROJECT_IDS.has(p.id)).slice(0, 8);
    try {
      if (customProjects.length === 0) {
        window.localStorage.removeItem(STORAGE_PROJECTS_KEY);
      } else {
        window.localStorage.setItem(STORAGE_PROJECTS_KEY, JSON.stringify(customProjects));
      }
    } catch {
      try {
        // Strip heavy inline audio blobs if quota is exceeded so scripts, layouts & lightweight visuals persist
        const compact = customProjects.slice(0, 4).map((p) => ({
          ...p,
          lines: p.lines.map((l) => ({
            ...l,
            audioUrl: l.audioUrl && l.audioUrl.length < 180_000 ? l.audioUrl : undefined,
          })),
          items: p.items.map((item) =>
            item.type === 'print' && item.imageSrc && item.imageSrc.length > 260_000
              ? { ...item, imageSrc: undefined }
              : item
          ),
        }));
        window.localStorage.setItem(STORAGE_PROJECTS_KEY, JSON.stringify(compact));
      } catch {
        // Ignore storage quota errors silently
      }
    }
  }, [projects]);

  const updateActiveProject = useCallback(
    (updater: (p: FilmProject) => FilmProject) => {
      setProjects((prev) => prev.map((p) => (p.id === activeProjectId ? updater(p) : p)));
      setProjectRevision((r) => r + 1);
    },
    [activeProjectId]
  );

  const seekPlayhead = useCallback((t: number) => {
    sfxRef.current?.stopVoice();
    activeLineIdRef.current = null;
    playheadRef.current = t;
    prevTimeRef.current = t;
    setCurrentTime(t);
  }, []);

  const handlePlayToggle = useCallback(() => {
    sfxRef.current?.ensureContext();
    setIsPlaying((playing) => {
      if (!playing && playheadRef.current >= project.duration - 0.1) {
        playheadRef.current = 0;
        prevTimeRef.current = 0;
        activeLineIdRef.current = null;
        setCurrentTime(0);
      }
      if (playing) {
        sfxRef.current?.stopVoice();
        activeLineIdRef.current = null;
      }
      return !playing;
    });
  }, [project.duration]);

  const handleMuteToggle = useCallback(() => {
    setIsMuted((m) => {
      const next = !m;
      sfxRef.current?.setMuted(next);
      if (next) {
        sfxRef.current?.stopRoomTone();
        sfxRef.current?.stopBgm();
        sfxRef.current?.stopVoice();
        activeLineIdRef.current = null;
      }
      return next;
    });
  }, []);

  const handleSelectProject = useCallback((id: string) => {
    setIsPlaying(false);
    sfxRef.current?.stopVoice();
    sfxRef.current?.stopRoomTone();
    sfxRef.current?.stopBgm();
    activeLineIdRef.current = null;
    playheadRef.current = 0;
    prevTimeRef.current = 0;
    setActiveProjectId(id);
    setProjectRevision((r) => r + 1);
    setCurrentTime(0);
  }, []);

  const handleAddGeneratedProject = useCallback((newProj: FilmProject) => {
    setProjects((prev) => [newProj, ...prev]);
    setActiveProjectId(newProj.id);
    setProjectRevision((r) => r + 1);
    activeLineIdRef.current = null;
    playheadRef.current = 0;
    prevTimeRef.current = 0;
    setCurrentTime(0);
    setActiveSection('stage');
    setIsPlaying(true);
  }, []);

  const handleApplyVisualToBoardItem = useCallback(
    (itemId: string, dataUrl: string, credit: string) => {
      updateActiveProject((p) => ({
        ...p,
        items: p.items.map((item) =>
          item.id === itemId && item.type === 'print'
            ? {
                ...item,
                imageSrc: dataUrl,
                caption: item.caption || credit,
              }
            : item
        ),
      }));
    },
    [updateActiveProject]
  );

  const handleApplyBeatVisual = useCallback(
    (line: ScriptLine, dataUrl: string, credit: string) => {
      updateActiveProject((p) => {
        // Match direct visualItemId first, else nearest print item to the beat start
        let targetId =
          line.visualItemId &&
          p.items.some((it) => it.id === line.visualItemId && it.type === 'print')
            ? line.visualItemId
            : null;
        if (!targetId) {
          const prints = p.items.filter((it) => it.type === 'print');
          if (prints.length > 0) {
            const nearest = prints.reduce((best, cur) =>
              Math.abs(cur.tIn - line.start) < Math.abs(best.tIn - line.start) ? cur : best
            );
            targetId = nearest.id;
          }
        }
        if (!targetId) return p;
        return {
          ...p,
          items: p.items.map((item) =>
            item.id === targetId && item.type === 'print'
              ? { ...item, imageSrc: dataUrl, caption: credit || item.caption }
              : item
          ),
        };
      });
    },
    [updateActiveProject]
  );

  const handleApplyBeatVideo = useCallback(
    (line: ScriptLine, videoUrl: string, posterDataUrl?: string, credit?: string) => {
      updateActiveProject((p) => {
        let targetId =
          line.visualItemId &&
          p.items.some((it) => it.id === line.visualItemId && it.type === 'print')
            ? line.visualItemId
            : null;
        if (!targetId) {
          const prints = p.items.filter((it) => it.type === 'print');
          if (prints.length > 0) {
            const nearest = prints.reduce((best, cur) =>
              Math.abs(cur.tIn - line.start) < Math.abs(best.tIn - line.start) ? cur : best
            );
            targetId = nearest.id;
          }
        }
        return {
          ...p,
          lines: p.lines.map((l) => (l.id === line.id ? { ...l, videoUrl } : l)),
          items: targetId
            ? p.items.map((item) =>
                item.id === targetId && item.type === 'print'
                  ? {
                      ...item,
                      videoSrc: videoUrl,
                      imageSrc: posterDataUrl || item.imageSrc,
                      caption: credit || item.caption,
                    }
                  : item
              )
            : p.items,
        };
      });
    },
    [updateActiveProject]
  );

  const handleStartVideoRecord = useCallback(
    (autoDownload = true) => {
      void (async () => {
        const canvas = canvasRef.current;
        const sfx = sfxRef.current;
        if (!canvas || !sfx) return;

        autoDownloadOnStopRef.current = autoDownload;
        setActiveSection('stage');
        setIsPlaying(false);
        await sfx.ensureContextRunning();
        sfx.setMuted(false);
        setIsMuted(false);
        // Pre-decode every beat voiceover BEFORE starting MediaRecorder so exported video has zero silent gaps
        await sfx.preloadVoices(project.lines.map((l) => l.audioUrl));

        const videoStream = canvas.captureStream(30);
        const audioStream = sfx.getRecordingStream();
        const combined = new MediaStream([
          ...videoStream.getVideoTracks(),
          ...audioStream.getAudioTracks(),
        ]);

        const mimeCandidates = [
          'video/webm;codecs=vp9,opus',
          'video/webm;codecs=vp8,opus',
          'video/webm',
        ];
        const mimeType =
          mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';

        recordedChunksRef.current = [];
        const recorder = new MediaRecorder(combined, {
          mimeType,
          videoBitsPerSecond: 6_000_000,
        });

        const captureProjectId = project.id;
        const captureRevision = projectRevision;
        const slug =
          project.title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/(^-|-$)/g, '') || 'film';
        const filename = `${slug}.webm`;

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            recordedChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = () => {
          const blob = new Blob(recordedChunksRef.current, { type: mimeType });
          setRenderedVideo({
            blob,
            filename,
            projectId: captureProjectId,
            revision: captureRevision,
            mimeType,
          });
          if (autoDownloadOnStopRef.current) {
            triggerFileDownload(filename, blob);
          }
          setIsRecording(false);
        };

        mediaRecorderRef.current = recorder;
        activeLineIdRef.current = null;
        playheadRef.current = 0;
        prevTimeRef.current = 0;
        setCurrentTime(0);
        setIsRecording(true);
        recorder.start(250);
        setIsPlaying(true);
      })();
    },
    [project.id, project.title, project.lines, projectRevision]
  );

  const handleTopDownloadClick = useCallback(() => {
    if (isRecording) {
      stopRecordingFinalize();
      return;
    }
    if (
      renderedVideo &&
      renderedVideo.projectId === project.id &&
      renderedVideo.revision === projectRevision
    ) {
      triggerFileDownload(renderedVideo.filename, renderedVideo.blob);
      return;
    }
    handleStartVideoRecord(true);
  }, [
    isRecording,
    stopRecordingFinalize,
    renderedVideo,
    project.id,
    projectRevision,
    handleStartVideoRecord,
  ]);

  const handleAddStampAtCurrentTime = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStampText.trim()) return;
    // Place stamp near the current camera focus
    const nearestCam =
      project.cameraKeys.reduce((best, k) =>
        Math.abs(k.t - currentTime) < Math.abs(best.t - currentTime) ? k : best
      ) || { x: 0, y: 0 };

    const stampItem: BoardItem = {
      id: `user-stamp-${Date.now()}`,
      type: 'stamp',
      x: nearestCam.x + (Math.random() - 0.5) * 260,
      y: nearestCam.y + (Math.random() - 0.5) * 160,
      text: newStampText.trim().toUpperCase(),
      size: 195,
      rot: -12 + Math.round((Math.random() - 0.5) * 14),
      color: PALETTE.RED,
      shake: true,
      tIn: Number(currentTime.toFixed(2)),
      z: 30,
    };

    updateActiveProject((p) => ({
      ...p,
      items: [...p.items, stampItem],
      shakes: [...p.shakes, { t: stampItem.tIn, amp: 46, dur: 0.34 }],
      cues: [...p.cues, { kind: 'stamp', t: stampItem.tIn, gain: 0.95 }],
    }));
    sfxRef.current?.triggerCue({ kind: 'stamp', t: currentTime, gain: 0.9 });
  };

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#09090B]/92 backdrop-blur-md border-b border-white/10">
        <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveSection('stage')}
            className="font-display text-lg font-bold tracking-tight text-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cinematic Studio
          </button>

          {/* Zone 2: 5 Clean Single-Line Nav Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {(
              [
                { id: 'stage', label: 'Stage' },
                { id: 'editor', label: 'Video Editor' },
                { id: 'visuals', label: 'Visual Library' },
                { id: 'items', label: 'Board Items' },
                { id: 'repo', label: 'Cloned Repo' },
              ] as const
            ).map((nav) => {
              const active = activeSection === nav.id;
              return (
                <button
                  key={nav.id}
                  type="button"
                  onClick={() => setActiveSection(nav.id)}
                  className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-zinc-100 border-amber-400'
                      : 'text-zinc-400 border-transparent hover:text-zinc-100'
                  }`}
                >
                  {nav.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Top Download & Direct Post Actions */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleTopDownloadClick}
              className="px-3.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/15 text-zinc-100 font-semibold text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isRecording ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                  <span>
                    Recording {Math.round((currentTime / Math.max(1, project.duration)) * 100)}%
                  </span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5 text-amber-400" />
                  <span>Download</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setExportInitialTab('post');
                setExportOpen(true);
              }}
              className="px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 font-semibold text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Post / Reels</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main 1440px Widescreen Studio Workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-7 flex flex-col gap-8">
        {/* Mobile section tabs */}
        <div className="flex md:hidden items-center gap-1 p-1 bg-[#111114] border border-white/10 rounded-lg overflow-x-auto">
          {(
            [
              { id: 'stage', label: 'Stage' },
              { id: 'editor', label: 'Video Editor' },
              { id: 'visuals', label: 'Visuals' },
              { id: 'items', label: 'Items' },
              { id: 'repo', label: 'Repo' },
            ] as const
          ).map((nav) => (
            <button
              key={nav.id}
              type="button"
              onClick={() => setActiveSection(nav.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                activeSection === nav.id ? 'bg-zinc-100 text-zinc-950' : 'text-zinc-400'
              }`}
            >
              {nav.label}
            </button>
          ))}
        </div>

        {/* Project Header Metadata (shown on Stage & Board Items views) */}
        {(activeSection === 'stage' || activeSection === 'items') && (
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="max-w-2xl">
              <div className="text-xs text-zinc-400 flex flex-wrap items-center gap-2 mb-1.5">
                <span>{project.category}</span>
                <span aria-hidden="true">·</span>
                <span>{project.language ? getLanguageByCode(project.language).name : 'English'}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">{project.aspectRatio}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">{Math.round(project.duration)}s runtime</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">{project.fps} fps</span>
              </div>
              <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-zinc-100 [text-wrap:balance]">
                {project.title}
              </h1>
              <p className="text-sm text-zinc-400 mt-1.5">{project.subtitle}</p>
            </div>
          </div>
        )}

        {/* STAGE VIEW (Always mounted canvas when on Stage or Items so recording & live scrubbing stay seamless) */}
        {(activeSection === 'stage' || activeSection === 'items') && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
            {/* Primary Focal Anchor: 16:9 Live Cinema Stage */}
            <div className="lg:col-span-8 flex flex-col gap-8">
              <CinemaViewport
                project={project}
                currentTime={currentTime}
                isPlaying={isPlaying}
                isMuted={isMuted}
                sfxEngine={sfxRef.current}
                canvasRef={canvasRef}
                onTimeChange={seekPlayhead}
                onPlayToggle={handlePlayToggle}
                onMuteToggle={handleMuteToggle}
                onLookChange={(look: LookId) =>
                  updateActiveProject((p) => ({ ...p, look }))
                }
                onCaptionStyleChange={(captionStyle: CaptionStyle) =>
                  updateActiveProject((p) => ({ ...p, captionStyle }))
                }
                onAspectRatioChange={(aspectRatio: AspectRatio) =>
                  updateActiveProject((p) => ({ ...p, aspectRatio }))
                }
                onBgmMoodChange={(bgmMood: BgmMood) =>
                  updateActiveProject((p) => ({ ...p, bgmMood }))
                }
              />

              {/* Secondary Pane beneath Stage: Beat Table or Board Items */}
              {activeSection === 'items' ? (
                <section className="flex flex-col gap-5">
                  <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/10">
                    <div>
                      <h2 className="font-display text-lg font-semibold text-zinc-100 flex items-center gap-2">
                        <Layers className="w-4 h-4 text-amber-400" />
                        Evidence Board Items
                      </h2>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        {project.items.length} spatial elements choreographed across the virtual 4K wall
                      </p>
                    </div>

                    <form onSubmit={handleAddStampAtCurrentTime} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={newStampText}
                        onChange={(e) => setNewStampText(e.target.value)}
                        placeholder="Stamp text..."
                        className="w-36 rounded-lg bg-[#111114] border border-white/10 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-amber-400/70"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <StampIcon className="w-3.5 h-3.5" />
                        Slam Stamp at {currentTime.toFixed(1)}s
                      </button>
                    </form>
                  </div>

                  <div className="bg-[#111114] border border-white/10 rounded-xl overflow-hidden divide-y divide-white/8">
                    {project.items.map((item) => {
                      const label =
                        item.type === 'print'
                          ? item.label || item.caption || 'Archival Print'
                          : item.type === 'bigText'
                          ? item.text
                          : item.type === 'stamp'
                          ? item.text
                          : item.type === 'card'
                          ? item.title
                          : item.type === 'counter'
                          ? `${item.prefix || ''}${item.value.toLocaleString()}${item.suffix || ''}`
                          : item.type === 'paperDoc'
                          ? item.headerLines[0]?.text || 'Document'
                          : item.type === 'map'
                          ? item.regionLabel
                          : item.type === 'stringLine'
                          ? 'Red Evidence String'
                          : `Pen Mark (${item.kind})`;

                      return (
                        <div
                          key={item.id}
                          className="px-4 py-3 flex items-center justify-between gap-4 hover:bg-white/[0.02] transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="text-sm text-zinc-100 font-medium truncate">
                              {label}
                            </div>
                            <div className="text-xs text-zinc-500 font-mono-tabular">
                              {item.type} · enters at {item.tIn.toFixed(2)}s
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {item.type === 'print' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setVisualTargetItemId(item.id);
                                  setActiveSection('visuals');
                                }}
                                className="px-3 py-1.5 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-xs text-amber-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <ImageIcon className="w-3.5 h-3.5" />
                                Swap Photo
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                seekPlayhead(Math.min(project.duration, item.tIn + 0.35))
                              }
                              className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs text-zinc-200 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              Cue Frame
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ) : (
                <BeatTimeline
                  project={project}
                  currentTime={currentTime}
                  sfxEngine={sfxRef.current}
                  onJumpToTime={seekPlayhead}
                  onUpdateLineText={(lineId, text) =>
                    updateActiveProject((p) => ({
                      ...p,
                      lines: p.lines.map((l) =>
                        l.id === lineId ? { ...l, text, spoken: text } : l
                      ),
                    }))
                  }
                  onAttachLineAudio={(lineId, audioUrl, durationSec) =>
                    updateActiveProject((p) =>
                      durationSec > 0
                        ? syncBeatDurationInProject(p, lineId, audioUrl, durationSec)
                        : {
                            ...p,
                            lines: p.lines.map((l) =>
                              l.id === lineId ? { ...l, audioUrl } : l
                            ),
                          }
                    )
                  }
                  onUpdateProjectLanguage={(language) =>
                    updateActiveProject((p) => ({ ...p, language }))
                  }
                  onApplyBeatVisual={handleApplyBeatVisual}
                  onApplyBeatVideo={handleApplyBeatVideo}
                />
              )}
            </div>

            {/* Right Sidebar: Story Director & Reels */}
            <aside className="lg:col-span-4">
              <DirectorPanel
                projects={projects}
                activeProjectId={project.id}
                uploadedImages={uploadedImages}
                sfxEngine={sfxRef.current}
                onSelectProject={handleSelectProject}
                onAddGeneratedProject={handleAddGeneratedProject}
                onUploadImages={(urls) =>
                  setUploadedImages((prev) => [...prev, ...urls])
                }
                onRemoveUploadedImage={(idx) =>
                  setUploadedImages((prev) => prev.filter((_, i) => i !== idx))
                }
              />
            </aside>
          </div>
        )}

        {/* WHISPER + FFMPEG SMART VIDEO EDITOR VIEW */}
        {activeSection === 'editor' && (
          <VideoEditorStudio onSendToCinematicStage={handleAddGeneratedProject} />
        )}

        {/* REAL CINEMATIC VISUAL & MUSEUM ART LIBRARY BROWSER */}
        {activeSection === 'visuals' && (
          <VisualLibraryBrowser
            activeProject={project}
            initialTargetItemId={visualTargetItemId}
            onApplyImageToBoardItem={handleApplyVisualToBoardItem}
            onAddImageToCustomTray={(dataUrl) =>
              setUploadedImages((prev) => [...prev, dataUrl])
            }
          />
        )}

        {/* CLONED REPO EXPLORER VIEW */}
        {activeSection === 'repo' && <SkillRepoExplorer />}
      </main>

      {/* Quiet Studio Footer */}
      <footer className="border-t border-white/8 mt-8">
        <div className="max-w-[1440px] mx-auto px-6 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-zinc-500">
          <span>
            Cinematic Film Studio · Adapted from Moh4696/cinematic-skill
          </span>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => setActiveSection('repo')}
              className="hover:text-zinc-300 transition-colors cursor-pointer"
            >
              Inspect Cloned Source
            </button>
            <button
              type="button"
              onClick={() => setExportOpen(true)}
              className="hover:text-zinc-300 transition-colors flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Export Bundle
            </button>
          </div>
        </div>
      </footer>

      <ExportModal
        open={exportOpen}
        initialTab={exportInitialTab}
        project={project}
        projectRevision={projectRevision}
        isRecording={isRecording}
        recordProgress={project.duration > 0 ? currentTime / project.duration : 0}
        renderedVideo={renderedVideo}
        onClose={() => setExportOpen(false)}
        onStartVideoRecord={handleStartVideoRecord}
        onStopVideoRecord={stopRecordingFinalize}
        onUpdateSocialPost={(socialPost: SocialPostDraft) =>
          updateActiveProject((p) => ({ ...p, socialPost }))
        }
      />
    </div>
  );
}
