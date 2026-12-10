import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Clapperboard,
  Download,
  Film,
  HardDrive,
  Headphones,
  Layers,
  Link2,
  Loader2,
  Scissors,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { LANGUAGES } from '../engine/languages';
import { buildProjectFromBlueprint, GeneratedFilmPayload } from '../engine/presets';
import { AspectRatio, FilmProject, LookId } from '../engine/types';
import { fetchJsonWithAsyncTask, readJsonSafe } from '../utils/safeFetchJson';

interface MediaProbeInfo {
  duration: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string;
  audioCodec: string;
  bitrateKbps: number;
  sizeBytes: number;
  hasAudio: boolean;
  hasVideo: boolean;
}

interface WhisperSegment {
  id: number;
  start: number;
  end: number;
  text: string;
}

interface ClipCutSegment {
  start: number;
  end: number;
  role: 'hook' | 'setup' | 'evidence' | 'climax' | 'close';
  text: string;
}

interface ClipOverlayCue {
  atOffsetSec: number;
  durationSec: number;
  headline: string;
  visualQuery: string;
  imageUrl?: string;
  credit?: string;
}

interface PlannedVideoClip {
  id: string;
  title: string;
  hook: string;
  rationale: string;
  bgmMood: 'documentary' | 'epic' | 'science' | 'emotional' | 'upbeat';
  estimatedDuration: number;
  segments: ClipCutSegment[];
  overlays: ClipOverlayCue[];
}

interface RenderedClipOutput {
  clipId: string;
  title: string;
  fileName: string;
  mediaUrl: string;
  downloadUrl: string;
  sizeBytes: number;
  duration: number;
  qualityMode: 'lossless' | 'cinema-1080p' | 'reels-9x16' | 'hybrid-cinematic';
  hook: string;
  segments: ClipCutSegment[];
  overlays: ClipOverlayCue[];
  bgmMood: PlannedVideoClip['bgmMood'];
}

interface EditorJob {
  id: string;
  status:
    | 'uploading'
    | 'downloading'
    | 'probing'
    | 'ready'
    | 'transcribing'
    | 'planning'
    | 'rendering'
    | 'error';
  stageDetail: string;
  progressPct: number;
  sourceName: string;
  sourceExt: string;
  posterFileName?: string;
  totalBytes: number;
  receivedBytes: number;
  probe?: MediaProbeInfo;
  language?: string;
  transcriptionEngine?: string;
  transcriptText?: string;
  segments?: WhisperSegment[];
  plannedClips?: PlannedVideoClip[];
  renderedClips?: RenderedClipOutput[];
  error?: string;
}

interface EngineStatus {
  ffmpegAvailable: boolean;
  ffmpegVersion: string;
  whisperRepoUrl: string;
  whisperRepoCloned: boolean;
  transcriptionMode: string;
}

interface VideoEditorStudioProps {
  onSendToCinematicStage: (project: FilmProject) => void;
}

function fmtSec(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function fmtSize(bytes: number): string {
  if (!bytes) return '0 MB';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const VideoEditorStudio: React.FC<VideoEditorStudioProps> = ({
  onSendToCinematicStage,
}) => {
  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null);
  const [ingestMode, setIngestMode] = useState<'upload' | 'drive'>('upload');
  const [driveUrl, setDriveUrl] = useState('');
  const [job, setJob] = useState<EditorJob | null>(null);
  const [uploadPct, setUploadPct] = useState<number>(0);
  const [uploadSpeedMbps, setUploadSpeedMbps] = useState<number>(0);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [languageHint, setLanguageHint] = useState<string>('auto');
  const [strategy, setStrategy] = useState<'multi-clip' | 'single-highlight' | 'chapters'>(
    'multi-clip'
  );
  const [maxClips, setMaxClips] = useState<number>(3);
  const [targetClipSec, setTargetClipSec] = useState<number>(30);
  const [qualityMode, setQualityMode] = useState<
    'lossless' | 'cinema-1080p' | 'reels-9x16' | 'hybrid-cinematic'
  >('lossless');
  const [combineCinematicVisuals, setCombineCinematicVisuals] = useState<boolean>(true);
  const [veoBrollEnabled, setVeoBrollEnabled] = useState<boolean>(false);
  const [userDirection, setUserDirection] = useState<string>('');

  const [editableClips, setEditableClips] = useState<PlannedVideoClip[]>([]);
  const [selectedClipIds, setSelectedClipIds] = useState<Record<string, boolean>>({});
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [fusingClipId, setFusingClipId] = useState<string | null>(null);
  const [veoEditingClipId, setVeoEditingClipId] = useState<string | null>(null);
  const [veoEditPreset, setVeoEditPreset] = useState<string>('cinema-grade');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const sourceVideoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    fetch('/api/editor/engine-status')
      .then((r) => readJsonSafe<EngineStatus>(r, 'Could not load editor engine status.'))
      .then((d) => setEngineStatus(d))
      .catch(() => {});
  }, []);

  // Poll job while downloading from Google Drive or running async server tasks (Whisper / FFmpeg)
  useEffect(() => {
    if (!job) return;
    if (
      job.status !== 'downloading' &&
      job.status !== 'probing' &&
      job.status !== 'transcribing' &&
      job.status !== 'planning' &&
      job.status !== 'rendering'
    ) {
      setBusyAction((curr) => (curr === 'transcribing' || curr === 'rendering' ? null : curr));
      return;
    }

    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/editor/job/${job.id}`);
        if (!res.ok) return;
        const data = await readJsonSafe<{ job?: EditorJob }>(res);
        if (data.job) {
          setJob(data.job);
          if (data.job.status === 'error') {
            setError(data.job.error || 'Operation failed.');
            setBusyAction(null);
          } else if (data.job.status === 'ready') {
            setBusyAction((curr) => (curr === 'transcribing' || curr === 'rendering' ? null : curr));
          }
        }
      } catch {
        // Keep polling through brief network/gateway blips
      }
    }, 1200);

    return () => window.clearInterval(timer);
  }, [job?.id, job?.status]);

  // High-speed 4x parallel 8 MB positional chunk streaming (supports huge 500MB–4GB files rapidly)
  const handleLocalFileSelected = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setIsUploading(true);
    setUploadPct(0);
    setUploadSpeedMbps(0);
    setEditableClips([]);

    try {
      const initRes = await fetch('/api/editor/upload/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, totalBytes: file.size }),
      });
      const initData = await readJsonSafe<{ jobId: string; job: EditorJob }>(
        initRes,
        'Could not initialize upload.'
      );

      const jobId: string = initData.jobId;
      setJob(initData.job);

      const chunkSize = 8 * 1024 * 1024; // 8 MB chunks
      const offsets: number[] = [];
      for (let off = 0; off < file.size; off += chunkSize) {
        offsets.push(off);
      }

      const startedAt = performance.now();
      let uploadedBytes = 0;
      let cursor = 0;
      const concurrency = Math.min(4, Math.max(1, offsets.length));

      const uploadWorker = async () => {
        while (true) {
          const idx = cursor++;
          if (idx >= offsets.length) break;
          const off = offsets[idx];
          const slice = file.slice(off, Math.min(file.size, off + chunkSize));
          let lastErr: Error | null = null;
          let uploadedOk = false;
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              const chunkRes = await fetch(
                `/api/editor/upload/chunk?jobId=${encodeURIComponent(jobId)}&offset=${off}`,
                {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/octet-stream' },
                  body: slice,
                }
              );
              if (chunkRes.ok) {
                uploadedOk = true;
                break;
              }
              try {
                await readJsonSafe(chunkRes, `Chunk upload failed (HTTP ${chunkRes.status}).`);
              } catch (e) {
                lastErr = e instanceof Error ? e : new Error(`Chunk upload failed (HTTP ${chunkRes.status}).`);
              }
            } catch (e) {
              lastErr = e instanceof Error ? e : new Error('Network error during chunk upload.');
            }
            if (attempt < 2) {
              await new Promise((r) => setTimeout(r, attempt === 0 ? 500 : 1500));
            }
          }
          if (!uploadedOk) {
            throw lastErr || new Error('Chunk upload failed after 3 attempts.');
          }
          uploadedBytes += slice.size;
          const elapsedSec = Math.max(0.1, (performance.now() - startedAt) / 1000);
          setUploadSpeedMbps(Number((uploadedBytes / (1024 * 1024) / elapsedSec).toFixed(1)));
          setUploadPct(Math.min(99, Math.round((uploadedBytes / Math.max(1, file.size)) * 100)));
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => uploadWorker()));

      const completeRes = await fetch('/api/editor/upload/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId }),
      });
      const completeData = await readJsonSafe<{ job: EditorJob }>(
        completeRes,
        'FFprobe inspection failed.'
      );

      setUploadPct(100);
      setJob(completeData.job);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleImportDrive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!driveUrl.trim()) return;
    setError(null);
    setEditableClips([]);
    try {
      const res = await fetch('/api/editor/import-drive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ driveUrl: driveUrl.trim() }),
      });
      const data = await readJsonSafe<{ job: EditorJob }>(res, 'Google Drive import failed.');
      setJob(data.job);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Drive import failed.');
    }
  };

  const handleTranscribe = async () => {
    if (!job || busyAction) return;
    setError(null);
    setBusyAction('transcribing');
    setJob((prev) =>
      prev
        ? {
            ...prev,
            status: 'transcribing',
            stageDetail: 'Extracting 16kHz speech with FFmpeg & listening with Whisper...',
            progressPct: 10,
          }
        : prev
    );
    try {
      const res = await fetch('/api/editor/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId: job.id, language: languageHint, asyncMode: true }),
      });
      const data = await readJsonSafe<{ job: EditorJob; started?: boolean }>(
        res,
        'Whisper audio transcription failed.'
      );
      setJob(data.job);
      // If server completed synchronously (asyncMode=false), clear busy right away; otherwise polling tracks completion
      if (!data.started && data.job.status !== 'transcribing') {
        setBusyAction(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Whisper transcription failed.');
      setBusyAction(null);
    }
  };

  const handlePlanCuts = async () => {
    if (!job || busyAction) return;
    setError(null);
    setBusyAction('planning');
    setJob((prev) =>
      prev
        ? {
            ...prev,
            status: 'planning',
            stageDetail: 'Structuring logical multi-clip cuts & matching real visual library plates...',
            progressPct: 35,
          }
        : prev
    );
    try {
      const data = await fetchJsonWithAsyncTask<{ job: EditorJob; clips?: PlannedVideoClip[] }>(
        '/api/editor/plan-clips',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jobId: job.id,
            strategy,
            maxClips,
            targetClipSec,
            combineCinematicVisuals,
            userDirection,
            asyncTask: true,
          }),
        },
        {
          fallbackError: 'Could not plan logical cuts.',
          onProgress: (detail) =>
            setJob((prev) => (prev ? { ...prev, stageDetail: detail } : prev)),
        }
      );
      setJob(data.job);
      const clips: PlannedVideoClip[] = data.clips || [];
      setEditableClips(clips);
      const sel: Record<string, boolean> = {};
      clips.forEach((c) => {
        sel[c.id] = true;
      });
      setSelectedClipIds(sel);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cut planning failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRenderCuts = async () => {
    if (!job || busyAction) return;
    const chosen = editableClips.filter((c) => selectedClipIds[c.id]);
    if (chosen.length === 0) {
      setError('Select at least one planned video clip to render.');
      return;
    }
    setError(null);
    setBusyAction('rendering');
    setJob((prev) =>
      prev
        ? {
            ...prev,
            status: 'rendering',
            stageDetail: `Cutting ${chosen.length} video${chosen.length > 1 ? 's' : ''} with FFmpeg (${qualityMode})...`,
            progressPct: 12,
          }
        : prev
    );
    try {
      const effectiveMode =
        veoBrollEnabled && qualityMode === 'lossless' ? 'hybrid-cinematic' : qualityMode;
      const res = await fetch('/api/editor/render-clips', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobId: job.id,
          clips: chosen,
          qualityMode: effectiveMode,
          veoBrollEnabled,
          asyncMode: true,
        }),
      });
      const data = await readJsonSafe<{ job: EditorJob; started?: boolean }>(
        res,
        'FFmpeg render failed.'
      );
      setJob(data.job);
      if (!data.started && data.job.status !== 'rendering') {
        setBusyAction(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'FFmpeg render failed.');
      setBusyAction(null);
    }
  };

  const VEO_EDIT_PRESETS: Record<string, { label: string; instruction: string }> = {
    'cinema-grade': {
      label: '35mm Cinema',
      instruction:
        'Re-light and enhance this video into a theatrical 35mm cinema motion picture with rich depth of field, warm key lighting, cool shadow contrast, and silky smooth camera movement',
    },
    '3d-animated': {
      label: '3D Movie',
      instruction:
        'Transform this footage into a stylized theatrical 3D animated feature film with expressive character facial animation, lush volumetric lighting, and crisp movie rendering',
    },
    'crayon-sketch': {
      label: 'Crayon Film',
      instruction:
        'Restyle this video into a lively hand-drawn Crayon Capital animated explainer on warm cream sketchbook paper with expressive black ink lines and red/yellow wax crayon shading',
    },
    'dramatic-noir': {
      label: 'Dramatic Light',
      instruction:
        'Apply dramatic theatrical chiaroscuro rim lighting, golden atmospheric glow, and crisp cinematic motion stabilization while keeping faces sharp and expressive',
    },
  };

  const handleVeoEditClip = async (clip: RenderedClipOutput) => {
    if (!job || veoEditingClipId) return;
    setVeoEditingClipId(clip.clipId);
    setError(null);
    try {
      const preset = VEO_EDIT_PRESETS[veoEditPreset] || VEO_EDIT_PRESETS['cinema-grade'];
      const aspectRatio: '9:16' | '16:9' =
        clip.qualityMode === 'reels-9x16' ||
        (job.probe && job.probe.height > job.probe.width)
          ? '9:16'
          : '16:9';
      const data = await fetchJsonWithAsyncTask<{ job?: EditorJob }>(
        '/api/editor/veo-edit-clip',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jobId: job.id,
            fileName: clip.fileName,
            instruction: preset.instruction,
            styleLabel: `Veo ${preset.label}`,
            aspectRatio,
            maxDurationSec: 6,
            asyncTask: true,
          }),
        },
        { fallbackError: 'Veo cinema edit failed.' }
      );
      if (data.job) {
        setJob(data.job);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Veo video-to-video edit failed.');
    } finally {
      setVeoEditingClipId(null);
    }
  };

  const handleSendClipToStage = async (
    clip: PlannedVideoClip | RenderedClipOutput,
    aspectRatio: AspectRatio
  ) => {
    if (!job || fusingClipId) return;
    const clipId = 'clipId' in clip ? clip.clipId : clip.id;
    setFusingClipId(clipId);
    setError(null);

    const payloadClip: PlannedVideoClip =
      'clipId' in clip
        ? {
            id: clip.clipId,
            title: clip.title,
            hook: clip.hook,
            rationale: `FFmpeg cut (${clip.qualityMode}) combined with Cinematic Evidence-Wall`,
            bgmMood: clip.bgmMood,
            estimatedDuration: clip.duration,
            segments: clip.segments,
            overlays: clip.overlays,
          }
        : clip;

    try {
      const res = await fetch('/api/editor/clip-to-cinematic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobId: job.id,
          clip: payloadClip,
          aspectRatio,
          look: 'wall' as LookId,
        }),
      });
      const data = await readJsonSafe<{
        blueprint: GeneratedFilmPayload;
        beatAudio?: Array<{ audioUrl?: string; duration?: number }>;
        beatVisuals?: Array<{ imageDataUrl?: string; credit?: string }>;
      }>(res, 'Could not combine clip with Cinematic Stage.');
      const built = buildProjectFromBlueprint(data.blueprint as GeneratedFilmPayload, {
        aspectRatio,
        beatAudio: data.beatAudio || [],
        beatVisuals: data.beatVisuals || [],
      });
      onSendToCinematicStage(built);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not fuse clip with Cinematic Stage.');
    } finally {
      setFusingClipId(null);
    }
  };

  const updateSegmentTime = (
    clipId: string,
    segIdx: number,
    field: 'start' | 'end',
    val: number
  ) => {
    setEditableClips((prev) =>
      prev.map((c) => {
        if (c.id !== clipId) return c;
        const nextSegs = c.segments.map((s, idx) =>
          idx === segIdx ? { ...s, [field]: Math.max(0, Number(val) || 0) } : s
        );
        const est = nextSegs.reduce((sum, s) => sum + Math.max(0, s.end - s.start), 0);
        return { ...c, segments: nextSegs, estimatedDuration: Number(est.toFixed(1)) };
      })
    );
  };

  const removeSegment = (clipId: string, segIdx: number) => {
    setEditableClips((prev) =>
      prev.map((c) => {
        if (c.id !== clipId || c.segments.length <= 1) return c;
        const nextSegs = c.segments.filter((_, idx) => idx !== segIdx);
        const est = nextSegs.reduce((sum, s) => sum + Math.max(0, s.end - s.start), 0);
        return { ...c, segments: nextSegs, estimatedDuration: Number(est.toFixed(1)) };
      })
    );
  };

  const seekSourceVideo = (sec: number) => {
    if (sourceVideoRef.current) {
      sourceVideoRef.current.currentTime = Math.max(0, sec);
      sourceVideoRef.current.play().catch(() => {});
    }
  };

  const sourceMediaUrl =
    job && job.probe ? `/api/editor/media/${job.id}/source${job.sourceExt}` : null;

  return (
    <div className="flex flex-col gap-7">
      {/* Section Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-4 border-b border-white/10">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-zinc-100">
            Whisper + FFmpeg Smart Video Editor
          </h2>
          <p className="text-sm text-zinc-400 mt-1">
            Upload huge raw files (up to 4 GB) or paste a Google Drive link — listen with OpenAI Whisper, cut strictly & logically into 1 or multiple lossless MP4 videos, and fuse with Cinematic Visuals.
          </p>
        </div>

        {engineStatus && (
          <div className="text-xs text-zinc-400 flex flex-wrap items-center gap-2 font-mono-tabular shrink-0">
            <span>{engineStatus.ffmpegAvailable ? 'FFmpeg Ready' : 'FFmpeg Unavailable'}</span>
            <span aria-hidden="true">·</span>
            <span>{engineStatus.whisperRepoCloned ? 'openai/whisper Connected' : 'Whisper'}</span>
          </div>
        )}
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
        {/* Left Column (7 cols): Source Video, Ingest, Whisper Transcript & Rendered Multi-Clip Output */}
        <div className="lg:col-span-7 flex flex-col gap-6">
          {/* Step 1: Huge File Chunked Upload OR Google Drive Streaming Link */}
          <section className="bg-[#111114] border border-white/10 rounded-xl p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-zinc-100">
                1. Import Source Footage (Huge Files or Drive Link)
              </h3>
              <div className="flex items-center gap-1 p-1 bg-zinc-950 border border-white/10 rounded-lg">
                <button
                  type="button"
                  onClick={() => setIngestMode('upload')}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    ingestMode === 'upload'
                      ? 'bg-amber-400 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  Local File (Up to 4 GB)
                </button>
                <button
                  type="button"
                  onClick={() => setIngestMode('drive')}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    ingestMode === 'drive'
                      ? 'bg-amber-400 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  Google Drive Link
                </button>
              </div>
            </div>

            {ingestMode === 'upload' ? (
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0] || null;
                  void handleLocalFileSelected(file);
                }}
                className="border border-dashed border-white/15 hover:border-amber-400/50 rounded-xl p-6 bg-zinc-950/70 flex flex-col items-center justify-center gap-3 text-center transition-colors"
              >
                <Upload className="w-6 h-6 text-amber-400" />
                <div>
                  <p className="text-sm font-medium text-zinc-100">
                    Drop any huge MP4, MOV, MKV, or WEBM file here
                  </p>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Streams directly in 8 MB parallel chunks to FFmpeg disk storage with zero browser memory bloat
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isUploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 rounded-lg bg-zinc-100 hover:bg-white disabled:opacity-50 text-zinc-950 font-semibold text-xs cursor-pointer"
                >
                  {isUploading ? `Uploading ${uploadPct}%...` : 'Choose Video File'}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/*,audio/*"
                  className="hidden"
                  onChange={(e) => void handleLocalFileSelected(e.target.files?.[0] || null)}
                />
              </div>
            ) : (
              <form onSubmit={handleImportDrive} className="flex flex-col gap-3">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Link2 className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="url"
                      value={driveUrl}
                      onChange={(e) => setDriveUrl(e.target.value)}
                      placeholder="https://drive.google.com/file/d/.../view?usp=sharing"
                      className="w-full rounded-lg bg-zinc-950 border border-white/10 pl-9 pr-3 py-2.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-400/70"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!driveUrl.trim() || job?.status === 'downloading'}
                    className="px-4 py-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Import Drive Video
                  </button>
                </div>
                <p className="text-[11px] text-zinc-500">
                  Set the Google Drive file sharing to <span className="text-zinc-300">Anyone with the link</span> — huge multi-GB videos stream directly to FFmpeg automatically.
                </p>
              </form>
            )}

            {/* Live Progress Bar for Upload / Drive Download / Whisper / FFmpeg */}
            {(isUploading ||
              (job &&
                ['downloading', 'probing', 'transcribing', 'planning', 'rendering'].includes(
                  job.status
                ))) && (
              <div className="bg-zinc-950 border border-amber-400/25 rounded-lg p-3.5 flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-amber-300 font-medium flex items-center gap-2 truncate">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span className="truncate">
                      {isUploading
                        ? `Parallel 4× streaming (${uploadPct}%${uploadSpeedMbps > 0 ? ` · ${uploadSpeedMbps} MB/s` : ''})...`
                        : job?.stageDetail}
                    </span>
                  </span>
                  <span className="font-mono-tabular text-zinc-300 shrink-0 ml-2">
                    {isUploading ? uploadPct : job?.progressPct || 0}%
                  </span>
                </div>
                <div className="w-full h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-amber-400 transition-all duration-200"
                    style={{ width: `${isUploading ? uploadPct : job?.progressPct || 0}%` }}
                  />
                </div>
              </div>
            )}

            {error && (
              <p className="text-xs text-red-400 bg-red-950/40 border border-red-500/20 rounded-lg px-3 py-2.5">
                {error}
              </p>
            )}

            {/* Loaded Source Video Player & FFprobe Codec Telemetry */}
            {job && job.probe && sourceMediaUrl && (
              <div className="flex flex-col gap-3 pt-2 border-t border-white/8">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-zinc-100 flex items-center gap-1.5 truncate">
                    <HardDrive className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="truncate">{job.sourceName}</span>
                  </span>
                  <span className="font-mono-tabular text-zinc-400">
                    {job.probe.width}×{job.probe.height} · {job.probe.fps} fps ·{' '}
                    {fmtSec(job.probe.duration)} · {fmtSize(job.probe.sizeBytes)} ·{' '}
                    {job.probe.videoCodec}/{job.probe.audioCodec}
                  </span>
                </div>
                <video
                  ref={sourceVideoRef}
                  src={sourceMediaUrl}
                  controls
                  preload="metadata"
                  className="w-full max-h-[380px] rounded-lg bg-black border border-white/10"
                />
              </div>
            )}
          </section>

          {/* Whisper Timestamped Transcript Viewer */}
          {job?.segments && job.segments.length > 0 && (
            <section className="bg-[#111114] border border-white/10 rounded-xl p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">
                    Whisper Timestamped Transcript
                  </h3>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    {job.segments.length} segments · {job.language || 'auto'} · Click any sentence to jump video
                  </p>
                </div>
                <span className="text-[11px] font-mono-tabular text-zinc-400">
                  {job.transcriptionEngine}
                </span>
              </div>

              <div className="max-h-72 overflow-y-auto divide-y divide-white/8 border border-white/8 rounded-lg bg-zinc-950/60">
                {job.segments.map((seg) => (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={() => seekSourceVideo(seg.start)}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-white/[0.03] flex items-start gap-3 transition-colors cursor-pointer"
                  >
                    <span className="font-mono-tabular text-[11px] text-amber-300 shrink-0 pt-0.5">
                      {fmtSec(seg.start)}–{fmtSec(seg.end)}
                    </span>
                    <span className="text-xs text-zinc-200 leading-relaxed">{seg.text}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Rendered High-Quality MP4 Output Gallery (Supports Multiple Generated Videos!) */}
          {job?.renderedClips && job.renderedClips.length > 0 && (
            <section className="bg-[#111114] border border-amber-400/25 rounded-xl p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
                    <Film className="w-4 h-4 text-amber-400" />
                    Generated Videos ({job.renderedClips.length} Ready)
                  </h3>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Play, download full-quality MP4, or combine with the Cinematic Evidence-Wall Stage
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5">
                {job.renderedClips.map((clip, idx) => (
                  <div
                    key={clip.clipId}
                    className="bg-zinc-950 border border-white/10 rounded-xl p-4 flex flex-col gap-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-zinc-100">
                          {idx + 1}. {clip.title}
                        </div>
                        <div className="text-xs text-zinc-400 mt-0.5 font-mono-tabular">
                          {fmtSec(clip.duration)} · {fmtSize(clip.sizeBytes)} · {clip.qualityMode}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <a
                          href={clip.downloadUrl}
                          download={clip.fileName}
                          className="px-3.5 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download MP4
                        </a>
                        <button
                          type="button"
                          disabled={fusingClipId === clip.clipId}
                          onClick={() => void handleSendClipToStage(clip, '9:16')}
                          className="px-3.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/15 text-zinc-100 font-medium text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                        >
                          {fusingClipId === clip.clipId ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                          ) : (
                            <Clapperboard className="w-3.5 h-3.5 text-amber-400" />
                          )}
                          Combine with Cinematic Stage (9:16)
                        </button>
                      </div>
                    </div>

                    <video
                      src={clip.mediaUrl}
                      controls
                      preload="metadata"
                      className="w-full max-h-[340px] rounded-lg bg-black border border-white/8"
                    />

                    {/* Credit-Safe Veo 3 Video-to-Video Cinema Stylizer (6s 720p Hero Cut + Original Audio Muxed) */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/8">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-medium text-zinc-400">Veo 3 Cinema Edit:</span>
                        <select
                          aria-label="Veo cinema edit style"
                          value={veoEditPreset}
                          onChange={(e) => setVeoEditPreset(e.target.value)}
                          className="rounded-md bg-zinc-900 border border-white/10 px-2 py-1 text-[11px] text-zinc-200 focus:outline-none focus:border-amber-400/70"
                        >
                          <option value="cinema-grade">35mm Cinema Grade</option>
                          <option value="3d-animated">3D Animated Movie</option>
                          <option value="crayon-sketch">Crayon Sketchbook Film</option>
                          <option value="dramatic-noir">Dramatic Rim Lighting</option>
                        </select>
                      </div>
                      <button
                        type="button"
                        disabled={veoEditingClipId !== null}
                        onClick={() => void handleVeoEditClip(clip)}
                        className="px-3 py-1.5 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-amber-300 font-medium text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        {veoEditingClipId === clip.clipId ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Styling with Veo 3...
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-3.5 h-3.5" />
                            Apply Veo Edit (6s · 720p)
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Right Column (5 cols): Whisper Listening, Structural Multi-Clip Controls & Cut Plan Editor */}
        <aside className="lg:col-span-5 flex flex-col gap-6">
          {/* Step 2: Whisper Audio Listening */}
          <section className="bg-[#111114] border border-white/10 rounded-xl p-5 flex flex-col gap-3.5">
            <h3 className="text-sm font-semibold text-zinc-100">
              2. Hear Video with Whisper
            </h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Extracts 16 kHz speech tracks via FFmpeg, detects natural pauses, and generates timestamped transcripts so cuts never break a sentence.
            </p>

            <div>
              <label htmlFor="whisper-lang" className="block text-xs text-zinc-400 mb-1">
                Spoken Language Hint
              </label>
              <select
                id="whisper-lang"
                value={languageHint}
                onChange={(e) => setLanguageHint(e.target.value)}
                className="w-full rounded-lg bg-zinc-950 border border-white/10 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-amber-400/70"
              >
                <option value="auto">Auto-Detect Language (Recommended)</option>
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.name}>
                    {l.name} ({l.nativeName})
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              disabled={!job?.probe || Boolean(busyAction) || job.status === 'downloading'}
              onClick={() => void handleTranscribe()}
              className="w-full py-2.5 px-4 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {busyAction === 'transcribing' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Listening with Whisper...
                </>
              ) : (
                <>
                  <Headphones className="w-4 h-4" />
                  {job?.segments?.length ? 'Re-Listen with Whisper' : 'Hear Video with Whisper'}
                </>
              )}
            </button>
          </section>

          {/* Step 3: Structural & Logical Multi-Clip Architect */}
          <section className="bg-[#111114] border border-white/10 rounded-xl p-5 flex flex-col gap-4">
            <h3 className="text-sm font-semibold text-zinc-100">
              3. Logical Cut Architecture & Multi-Video Generator
            </h3>

            <div className="grid grid-cols-3 gap-1 p-1 bg-zinc-950 border border-white/10 rounded-lg">
              {(
                [
                  { id: 'multi-clip', label: 'Multi-Videos' },
                  { id: 'single-highlight', label: '1 Master Cut' },
                  { id: 'chapters', label: 'Chapters' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStrategy(opt.id)}
                  className={`py-1.5 px-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    strategy === opt.id
                      ? 'bg-zinc-100 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="clip-len" className="block text-xs text-zinc-400 mb-1">
                  Target Clip Length
                </label>
                <select
                  id="clip-len"
                  value={targetClipSec}
                  onChange={(e) => setTargetClipSec(Number(e.target.value))}
                  className="w-full rounded-lg bg-zinc-950 border border-white/10 px-2.5 py-2 text-xs text-zinc-100 focus:outline-none focus:border-amber-400/70"
                >
                  <option value={20}>20 seconds</option>
                  <option value={30}>30 seconds</option>
                  <option value={60}>1 minute</option>
                  <option value={90}>90 seconds</option>
                  <option value={180}>3 minutes</option>
                </select>
              </div>

              <div>
                <label htmlFor="max-clips" className="block text-xs text-zinc-400 mb-1">
                  Videos to Generate
                </label>
                <select
                  id="max-clips"
                  value={strategy === 'single-highlight' ? 1 : maxClips}
                  disabled={strategy === 'single-highlight'}
                  onChange={(e) => setMaxClips(Number(e.target.value))}
                  className="w-full rounded-lg bg-zinc-950 border border-white/10 px-2.5 py-2 text-xs text-zinc-100 disabled:text-zinc-500 focus:outline-none focus:border-amber-400/70"
                >
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={n}>
                      Up to {n} {n === 1 ? 'video' : 'videos'}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="quality-mode" className="block text-xs text-zinc-400 mb-1">
                FFmpeg Quality & Visual Fusion Mode
              </label>
              <select
                id="quality-mode"
                value={qualityMode}
                onChange={(e) => setQualityMode(e.target.value as typeof qualityMode)}
                className="w-full rounded-lg bg-zinc-950 border border-white/10 px-2.5 py-2 text-xs text-zinc-100 focus:outline-none focus:border-amber-400/70"
              >
                <option value="lossless">Lossless Original Stream Copy (-c copy · Zero Loss)</option>
                <option value="hybrid-cinematic">
                  Hybrid Cinematic (FFmpeg + Real Visual Library Overlays · CRF 18)
                </option>
                <option value="reels-9x16">9:16 Reels / Shorts Smart Crop (1080×1920 · CRF 18)</option>
                <option value="cinema-1080p">Original Aspect Frame-Accurate Master (CRF 18)</option>
              </select>
            </div>

            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={combineCinematicVisuals}
                onChange={(e) => setCombineCinematicVisuals(e.target.checked)}
                className="accent-amber-400 rounded cursor-pointer"
              />
              <span>Auto-curate real cinematic visual plates from our libraries for each cut</span>
            </label>

            <label className="flex items-start gap-2 text-xs text-zinc-300 bg-zinc-950/80 border border-amber-400/20 rounded-lg p-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={veoBrollEnabled}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setVeoBrollEnabled(checked);
                  if (checked && qualityMode === 'lossless') {
                    setQualityMode('hybrid-cinematic');
                  }
                }}
                className="accent-amber-400 rounded mt-0.5 cursor-pointer shrink-0"
              />
              <span className="leading-snug">
                <strong className="text-amber-300 font-semibold">Veo 3 AI Motion B-Roll Cutaway</strong>
                <span className="block text-[11px] text-zinc-400 mt-0.5">
                  Generates 1 credit-safe 4s 720p Veo motion shot per video &amp; fuses it seamlessly in FFmpeg while keeping original speech audio locked.
                </span>
              </span>
            </label>

            <textarea
              rows={2}
              value={userDirection}
              onChange={(e) => setUserDirection(e.target.value)}
              placeholder="Optional editing instruction (e.g. Extract the 3 best stories, cut filler pauses)..."
              className="w-full rounded-lg bg-zinc-950 border border-white/10 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-400/70 resize-none"
            />

            <button
              type="button"
              disabled={!job?.segments?.length || Boolean(busyAction)}
              onClick={() => void handlePlanCuts()}
              className="w-full py-2.5 px-4 rounded-lg bg-zinc-100 hover:bg-white disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {busyAction === 'planning' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Structuring Logical Cuts...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  Plan Logical Structure & Cuts
                </>
              )}
            </button>
          </section>

          {/* Step 4: Planned Clips Review & FFmpeg Batch Cut */}
          {editableClips.length > 0 && (
            <section className="bg-[#111114] border border-white/10 rounded-xl p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-zinc-100">
                  4. Planned Cuts ({editableClips.length})
                </h3>
                <span className="text-xs text-zinc-400 font-mono-tabular">
                  {Object.values(selectedClipIds).filter(Boolean).length} selected
                </span>
              </div>

              <div className="flex flex-col gap-3 max-h-[460px] overflow-y-auto pr-1">
                {editableClips.map((clip) => {
                  const checked = Boolean(selectedClipIds[clip.id]);
                  return (
                    <div
                      key={clip.id}
                      className={`rounded-xl p-3.5 border flex flex-col gap-2.5 transition-colors ${
                        checked
                          ? 'bg-zinc-950 border-amber-400/40'
                          : 'bg-zinc-950/40 border-white/8 opacity-65'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedClipIds((prev) => ({ ...prev, [clip.id]: !prev[clip.id] }))
                          }
                          className="flex items-start gap-2 text-left cursor-pointer"
                        >
                          <span
                            className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                              checked
                                ? 'bg-amber-400 border-amber-400 text-zinc-950'
                                : 'border-zinc-600'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                          </span>
                          <div>
                            <div className="text-xs font-semibold text-zinc-100">{clip.title}</div>
                            <div className="text-[11px] text-zinc-400 mt-0.5">{clip.hook}</div>
                          </div>
                        </button>
                        <span className="text-[11px] font-mono-tabular text-amber-300 shrink-0">
                          {fmtSec(clip.estimatedDuration)}
                        </span>
                      </div>

                      {/* Editable structural cut segments */}
                      <div className="flex flex-col gap-1.5 pt-1 border-t border-white/8">
                        {clip.segments.map((seg, sIdx) => (
                          <div
                            key={sIdx}
                            className="flex items-center gap-1.5 text-[11px] text-zinc-300"
                          >
                            <span className="uppercase text-[10px] text-zinc-500 w-14 shrink-0">
                              {seg.role}
                            </span>
                            <input
                              type="number"
                              step={0.1}
                              value={seg.start}
                              onChange={(e) =>
                                updateSegmentTime(clip.id, sIdx, 'start', parseFloat(e.target.value))
                              }
                              aria-label="Start second"
                              className="w-16 rounded bg-zinc-900 border border-white/10 px-1.5 py-0.5 font-mono-tabular text-zinc-200"
                            />
                            <span className="text-zinc-600">–</span>
                            <input
                              type="number"
                              step={0.1}
                              value={seg.end}
                              onChange={(e) =>
                                updateSegmentTime(clip.id, sIdx, 'end', parseFloat(e.target.value))
                              }
                              aria-label="End second"
                              className="w-16 rounded bg-zinc-900 border border-white/10 px-1.5 py-0.5 font-mono-tabular text-zinc-200"
                            />
                            <span className="truncate flex-1 text-zinc-400">{seg.text}</span>
                            {clip.segments.length > 1 && (
                              <button
                                type="button"
                                onClick={() => removeSegment(clip.id, sIdx)}
                                aria-label="Remove segment"
                                className="p-1 text-zinc-500 hover:text-red-400 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>

                      {/* Matched real visual library thumbnails */}
                      {clip.overlays.some((o) => o.imageUrl) && (
                        <div className="flex items-center gap-2 pt-1 overflow-x-auto">
                          {clip.overlays
                            .filter((o) => o.imageUrl)
                            .map((ov, oIdx) => (
                              <div
                                key={oIdx}
                                className="w-16 h-11 rounded overflow-hidden border border-white/10 shrink-0 bg-zinc-900"
                                title={`${ov.headline} (${ov.credit || 'Library'})`}
                              >
                                <img
                                  src={`/api/visuals/proxy?url=${encodeURIComponent(ov.imageUrl!)}`}
                                  alt={ov.headline}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              </div>
                            ))}
                        </div>
                      )}

                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[11px] text-zinc-500 truncate">{clip.rationale}</span>
                        <button
                          type="button"
                          disabled={fusingClipId === clip.id}
                          onClick={() => void handleSendClipToStage(clip, '9:16')}
                          className="text-[11px] font-medium text-amber-300 hover:text-amber-200 flex items-center gap-1 whitespace-nowrap shrink-0 ml-2 cursor-pointer"
                        >
                          <Layers className="w-3 h-3" />
                          To Cinematic Stage
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => void handleRenderCuts()}
                className="w-full py-2.5 px-4 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {busyAction === 'rendering' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Cutting with FFmpeg...
                  </>
                ) : (
                  <>
                    <Scissors className="w-4 h-4" />
                    Cut & Generate Videos (FFmpeg)
                  </>
                )}
              </button>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
};
