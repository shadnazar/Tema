import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { promisify } from 'util';
import { GoogleGenAI, Type } from '@google/genai';
import { fetchVerifiedImageAsDataUrl, searchAllVisualLibraries } from './visualLibrary';
import { generateVeoBeatVideo } from './veoMovieEngine';

const execFileAsync = promisify(execFile);

export const EDITOR_TMP_DIR = '/tmp/cinematic-editor';
export const WHISPER_REPO_DIR = path.resolve(process.cwd(), 'vendor/whisper');

const ALLOWED_MEDIA_EXTS = new Set([
  '.mp4',
  '.mov',
  '.mkv',
  '.webm',
  '.m4v',
  '.avi',
  '.mp3',
  '.wav',
  '.m4a',
]);

export interface MediaProbeInfo {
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

export interface WhisperSegment {
  id: number;
  start: number;
  end: number;
  text: string;
}

export interface ClipCutSegment {
  start: number;
  end: number;
  role: 'hook' | 'setup' | 'evidence' | 'climax' | 'close';
  text: string;
}

export interface ClipOverlayCue {
  atOffsetSec: number;
  durationSec: number;
  headline: string;
  visualQuery: string;
  imageUrl?: string;
  veoVideoUrl?: string;
  credit?: string;
}

export interface PlannedVideoClip {
  id: string;
  title: string;
  hook: string;
  rationale: string;
  bgmMood: 'documentary' | 'epic' | 'science' | 'emotional' | 'upbeat';
  estimatedDuration: number;
  segments: ClipCutSegment[];
  overlays: ClipOverlayCue[];
}

export interface RenderedClipOutput {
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

export interface EditorJob {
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
  sourcePath: string;
  sourceExt: string;
  posterFileName?: string;
  totalBytes: number;
  receivedBytes: number;
  probe?: MediaProbeInfo;
  language?: string;
  transcriptionEngine?: string;
  transcriptText?: string;
  segments?: WhisperSegment[];
  silences?: { start: number; end: number }[];
  plannedClips?: PlannedVideoClip[];
  renderedClips?: RenderedClipOutput[];
  error?: string;
  createdAt: number;
}

const jobs = new Map<string, EditorJob>();

const JOB_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
let lastCleanupAt = 0;

export function cleanupExpiredEditorJobs(force = false) {
  const now = Date.now();
  if (!force && now - lastCleanupAt < 10 * 60 * 1000) return;
  lastCleanupAt = now;

  // Prune stale in-memory job records
  for (const [id, j] of jobs.entries()) {
    if (now - j.createdAt > JOB_TTL_MS && j.status !== 'rendering' && j.status !== 'transcribing') {
      jobs.delete(id);
    }
  }

  // Prune orphaned or expired directories on disk in /tmp/cinematic-editor
  try {
    if (!fs.existsSync(EDITOR_TMP_DIR)) return;
    for (const entry of fs.readdirSync(EDITOR_TMP_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const fullPath = path.join(EDITOR_TMP_DIR, entry.name);
      const activeJob = jobs.get(entry.name);
      if (activeJob && (activeJob.status === 'rendering' || activeJob.status === 'transcribing')) {
        continue;
      }
      try {
        const stat = fs.statSync(fullPath);
        if (now - stat.mtimeMs > JOB_TTL_MS) {
          fs.rmSync(fullPath, { recursive: true, force: true });
        }
      } catch {
        // Ignore single entry cleanup failures
      }
    }
  } catch {
    // Ignore root cleanup failures
  }
}

export function ensureEditorRoot() {
  if (!fs.existsSync(EDITOR_TMP_DIR)) {
    fs.mkdirSync(EDITOR_TMP_DIR, { recursive: true });
  }
  cleanupExpiredEditorJobs();
}

export function isValidJobId(jobId: string): boolean {
  return /^[a-f0-9-]{36}$/.test(jobId);
}

export function resolveJobPath(jobId: string, fileName = ''): string {
  if (!isValidJobId(jobId)) {
    throw new Error('Invalid job identifier.');
  }
  const jobDir = path.resolve(EDITOR_TMP_DIR, jobId);
  if (!jobDir.startsWith(EDITOR_TMP_DIR + path.sep)) {
    throw new Error('Invalid job directory.');
  }
  if (!fileName) return jobDir;
  if (fileName.includes('..') || fileName.includes('/') || fileName.includes('\\')) {
    throw new Error('Invalid file name.');
  }
  const target = path.resolve(jobDir, fileName);
  if (!target.startsWith(jobDir + path.sep)) {
    throw new Error('Invalid target path.');
  }
  return target;
}

export function getJob(jobId: string): EditorJob | undefined {
  if (!isValidJobId(jobId)) return undefined;
  return jobs.get(jobId);
}

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024 * 1024; // 4 GB cap

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

export function createUploadJob(originalFileName: string, totalBytes: number): EditorJob {
  ensureEditorRoot();
  const id = crypto.randomUUID();
  const rawExt = path.extname(originalFileName || '.mp4').toLowerCase();
  const safeExt = ALLOWED_MEDIA_EXTS.has(rawExt) ? rawExt : '.mp4';
  const dir = resolveJobPath(id);
  fs.mkdirSync(dir, { recursive: true });
  const sourcePath = resolveJobPath(id, `source${safeExt}`);
  // Touch file immediately so parallel positional chunk writers can open with 'r+'
  fs.writeFileSync(sourcePath, Buffer.alloc(0));

  const job: EditorJob = {
    id,
    status: 'uploading',
    stageDetail: 'Receiving parallel video streams...',
    progressPct: 0,
    sourceName: path.basename(originalFileName || `video${safeExt}`).slice(0, 120),
    sourcePath,
    sourceExt: safeExt,
    totalBytes: Math.max(0, Number(totalBytes) || 0),
    receivedBytes: 0,
    createdAt: Date.now(),
  };
  jobs.set(id, job);
  return job;
}

export async function appendUploadChunk(
  jobId: string,
  chunkBuf: Buffer,
  offset?: number
): Promise<EditorJob> {
  const job = getJob(jobId);
  if (!job) throw new Error('Upload session not found.');

  if (typeof offset === 'number' && Number.isFinite(offset) && offset >= 0) {
    if (offset + chunkBuf.length > MAX_UPLOAD_BYTES) {
      throw new Error('File exceeds the 4 GB studio upload limit.');
    }
    const fh = await fs.promises.open(job.sourcePath, 'r+');
    try {
      await fh.write(chunkBuf, 0, chunkBuf.length, offset);
    } finally {
      await fh.close();
    }
  } else {
    if (job.receivedBytes + chunkBuf.length > MAX_UPLOAD_BYTES) {
      throw new Error('File exceeds the 4 GB studio upload limit.');
    }
    await fs.promises.appendFile(job.sourcePath, chunkBuf);
  }

  job.receivedBytes = Math.min(
    job.totalBytes > 0 ? job.totalBytes : MAX_UPLOAD_BYTES,
    job.receivedBytes + chunkBuf.length
  );
  job.progressPct =
    job.totalBytes > 0 ? Math.min(99, Math.round((job.receivedBytes / job.totalBytes) * 100)) : 50;
  return job;
}

export function extractGoogleDriveFileId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host !== 'drive.google.com' &&
      host !== 'docs.google.com' &&
      host !== 'drive.usercontent.google.com'
    ) {
      return null;
    }

    const fileMatch = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]{10,80})/);
    if (fileMatch) return fileMatch[1];

    const idParam = parsed.searchParams.get('id');
    if (idParam && /^[a-zA-Z0-9_-]{10,80}$/.test(idParam)) return idParam;

    return null;
  } catch {
    return null;
  }
}

export async function probeMediaFile(filePath: string): Promise<MediaProbeInfo> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v',
    'quiet',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    filePath,
  ]);
  const parsed = JSON.parse(stdout || '{}') as {
    format?: { duration?: string; bit_rate?: string; size?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      r_frame_rate?: string;
    }>;
  };
  const vStream = (parsed.streams || []).find((s) => s.codec_type === 'video');
  const aStream = (parsed.streams || []).find((s) => s.codec_type === 'audio');
  let fps = 30;
  if (vStream?.r_frame_rate) {
    const [num, den] = vStream.r_frame_rate.split('/').map(Number);
    if (num > 0 && den > 0) fps = Math.round((num / den) * 100) / 100;
  }
  const stat = fs.statSync(filePath);
  return {
    duration: Number(parsed.format?.duration) || 0,
    width: vStream?.width || 0,
    height: vStream?.height || 0,
    fps,
    videoCodec: vStream?.codec_name || 'none',
    audioCodec: aStream?.codec_name || 'none',
    bitrateKbps: Math.round((Number(parsed.format?.bit_rate) || 0) / 1000),
    sizeBytes: stat.size,
    hasAudio: Boolean(aStream),
    hasVideo: Boolean(vStream),
  };
}

export async function extractPosterFrame(job: EditorJob): Promise<void> {
  if (!job.probe?.hasVideo) return;
  const posterName = 'poster.jpg';
  const posterPath = resolveJobPath(job.id, posterName);
  const seekSec = Math.min(3, Math.max(0.2, (job.probe.duration || 1) * 0.12));
  try {
    await execFileAsync('ffmpeg', [
      '-y',
      '-ss',
      seekSec.toFixed(2),
      '-i',
      job.sourcePath,
      '-vframes',
      '1',
      '-q:v',
      '3',
      '-vf',
      'scale=720:-2',
      posterPath,
    ]);
    if (fs.existsSync(posterPath)) {
      job.posterFileName = posterName;
    }
  } catch {
    // Non-critical poster extraction
  }
}

export async function finalizeSourceJob(job: EditorJob): Promise<EditorJob> {
  job.status = 'probing';
  job.stageDetail = 'Inspecting video codecs, resolution & audio streams with FFprobe...';
  job.progressPct = 95;
  const probe = await probeMediaFile(job.sourcePath);
  if (!probe.hasVideo && !probe.hasAudio) {
    throw new Error('The uploaded file is not a recognized video or audio format.');
  }
  job.probe = probe;
  await extractPosterFrame(job);
  job.status = 'ready';
  job.stageDetail = 'Video ready for Whisper listening & structural cutting.';
  job.progressPct = 100;
  return job;
}

export function startGoogleDriveImportJob(driveUrl: string): EditorJob {
  const fileId = extractGoogleDriveFileId(driveUrl);
  if (!fileId) {
    throw new Error(
      'Please paste a valid Google Drive share link (e.g. https://drive.google.com/file/d/.../view).'
    );
  }
  ensureEditorRoot();
  const id = crypto.randomUUID();
  const dir = resolveJobPath(id);
  fs.mkdirSync(dir, { recursive: true });
  const sourcePath = resolveJobPath(id, 'source.mp4');

  const job: EditorJob = {
    id,
    status: 'downloading',
    stageDetail: 'Connecting to Google Drive for huge-file streaming download...',
    progressPct: 2,
    sourceName: `drive-${fileId.slice(0, 10)}.mp4`,
    sourcePath,
    sourceExt: '.mp4',
    totalBytes: 0,
    receivedBytes: 0,
    createdAt: Date.now(),
  };
  jobs.set(id, job);

  // Stream in background so HTTP response returns immediately with jobId for live polling
  void (async () => {
    try {
      const downloadUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
        fileId
      )}&export=download&confirm=t`;
      const resp = await fetch(downloadUrl, {
        headers: { 'User-Agent': 'CinematicFilmStudio/2.0' },
        redirect: 'follow',
      });
      if (!resp.ok || !resp.body) {
        throw new Error(`Google Drive returned HTTP ${resp.status}. Make sure the file is shared as "Anyone with the link".`);
      }

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) {
        throw new Error(
          'Google Drive returned a login or permission page. Set link sharing to "Anyone with the link (Viewer)" and retry.'
        );
      }

      const contentDisp = resp.headers.get('content-disposition') || '';
      const nameMatch = contentDisp.match(/filename\*?=(?:UTF-8'')?"?([^";\n]+)"?/i);
      if (nameMatch?.[1]) {
        job.sourceName = decodeURIComponent(nameMatch[1]).slice(0, 120);
      }

      const contentLength = Number(resp.headers.get('content-length') || 0);
      job.totalBytes = contentLength;
      job.stageDetail = 'Streaming file from Google Drive...';

      const nodeStream = Readable.fromWeb(resp.body as unknown as import('stream/web').ReadableStream);
      const writer = fs.createWriteStream(sourcePath);

      nodeStream.on('data', (chunk: Buffer) => {
        job.receivedBytes += chunk.length;
        if (job.totalBytes > 0) {
          job.progressPct = Math.min(92, Math.round((job.receivedBytes / job.totalBytes) * 92));
        } else {
          job.progressPct = Math.min(88, 10 + Math.floor(job.receivedBytes / (2 * 1024 * 1024)));
        }
        job.stageDetail = `Downloading from Drive (${(job.receivedBytes / (1024 * 1024)).toFixed(1)} MB)...`;
      });

      await pipeline(nodeStream, writer);
      await finalizeSourceJob(job);
    } catch (err) {
      job.status = 'error';
      job.error = err instanceof Error ? err.message : 'Google Drive download failed.';
      job.stageDetail = job.error;
    }
  })();

  return job;
}

async function detectSilences(filePath: string): Promise<{ start: number; end: number }[]> {
  try {
    const { stderr } = await execFileAsync('ffmpeg', [
      '-i',
      filePath,
      '-af',
      'silencedetect=noise=-32dB:d=0.55',
      '-f',
      'null',
      '-',
    ]);
    const silences: { start: number; end: number }[] = [];
    let currentStart: number | null = null;
    for (const line of (stderr || '').split('\n')) {
      const sMatch = line.match(/silence_start:\s*([0-9.]+)/);
      if (sMatch) currentStart = Number(sMatch[1]);
      const eMatch = line.match(/silence_end:\s*([0-9.]+)/);
      if (eMatch && currentStart !== null) {
        silences.push({ start: currentStart, end: Number(eMatch[1]) });
        currentStart = null;
      }
    }
    return silences;
  } catch {
    return [];
  }
}

async function hasLocalPythonWhisper(): Promise<boolean> {
  try {
    await execFileAsync('python3', ['-c', 'import whisper'], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

export async function getEditorEngineStatus() {
  let ffmpegVersion = '';
  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-version'], { timeout: 3000 });
    ffmpegVersion = (stdout || '').split('\n')[0] || 'ffmpeg installed';
  } catch {
    ffmpegVersion = '';
  }

  const whisperRepoCloned = fs.existsSync(path.join(WHISPER_REPO_DIR, 'whisper', 'transcribe.py'));
  const localPyWhisper = whisperRepoCloned ? await hasLocalPythonWhisper() : false;

  return {
    ffmpegAvailable: Boolean(ffmpegVersion),
    ffmpegVersion,
    whisperRepoUrl: 'https://github.com/openai/whisper.git',
    whisperRepoCloned,
    localPythonWhisperAvailable: localPyWhisper,
    transcriptionMode: localPyWhisper
      ? 'OpenAI Whisper (Local Python) + FFmpeg'
      : 'OpenAI Whisper Pipeline (Cloned Repo + FFmpeg 16kHz Chunking + Gemini Audio Transcribe)',
  };
}

const TRANSCRIPT_SEGMENT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    detectedLanguage: { type: Type.STRING },
    segments: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          start: { type: Type.NUMBER, description: 'Start timestamp in seconds relative to this audio clip.' },
          end: { type: Type.NUMBER, description: 'End timestamp in seconds relative to this audio clip.' },
          text: { type: Type.STRING, description: 'Exact spoken words in the original language.' },
        },
        required: ['start', 'end', 'text'],
      },
    },
  },
  required: ['detectedLanguage', 'segments'],
};

/**
 * Extracts clean 16kHz mono speech audio via FFmpeg (chunked in 5-minute blocks for huge multi-hour videos)
 * and transcribes with exact timestamps using either cloned local OpenAI Whisper or Gemini Audio Transcription.
 */
export async function transcribeJobWithWhisper(
  job: EditorJob,
  ai: GoogleGenAI,
  withRetry: <T>(models: string[], fn: (m: string) => Promise<T>) => Promise<T>,
  languageHint = 'auto',
  audioAi?: GoogleGenAI
): Promise<EditorJob> {
  job.status = 'transcribing';
  job.progressPct = 10;
  job.stageDetail = 'Extracting 16kHz mono speech track with FFmpeg...';

  const duration = job.probe?.duration || 0;
  const audioFullPath = resolveJobPath(job.id, 'speech_16k.mp3');

  await execFileAsync('ffmpeg', [
    '-y',
    '-threads',
    '0',
    '-i',
    job.sourcePath,
    '-vn',
    '-ac',
    '1',
    '-ar',
    '16000',
    '-b:a',
    '32k',
    audioFullPath,
  ]);

  job.progressPct = 22;
  job.stageDetail = 'Running silence detection & Whisper speech transcription in parallel...';
  // Start silence detection concurrently so it never blocks Whisper audio listening!
  const silencePromise = detectSilences(audioFullPath).then((s) => {
    job.silences = s;
  });

  // If local OpenAI Whisper Python environment is installed, invoke vendor/whisper directly!
  const localWhisper = await hasLocalPythonWhisper();
  if (localWhisper) {
    try {
      job.stageDetail = 'Listening to audio with local OpenAI Whisper (vendor/whisper)...';
      const outDir = resolveJobPath(job.id);
      const args = [
        '-m',
        'whisper',
        audioFullPath,
        '--model',
        'base',
        '--output_format',
        'json',
        '--output_dir',
        outDir,
      ];
      if (languageHint && languageHint !== 'auto') {
        args.push('--language', languageHint);
      }
      await execFileAsync('python3', args, {
        env: { ...process.env, PYTHONPATH: WHISPER_REPO_DIR },
      });
      const jsonPath = resolveJobPath(job.id, 'speech_16k.json');
      if (fs.existsSync(jsonPath)) {
        const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as {
          language?: string;
          text?: string;
          segments?: Array<{ id?: number; start: number; end: number; text: string }>;
        };
        await silencePromise;
        job.language = raw.language || languageHint;
        job.transcriptionEngine = 'OpenAI Whisper (Local Python)';
        job.segments = (raw.segments || []).map((s, idx) => ({
          id: idx + 1,
          start: Number(s.start.toFixed(2)),
          end: Number(s.end.toFixed(2)),
          text: s.text.trim(),
        }));
        job.transcriptText = job.segments.map((s) => s.text).join(' ');
        job.status = 'ready';
        job.progressPct = 100;
        job.stageDetail = `Whisper transcribed ${job.segments.length} timestamped segments.`;
        return job;
      }
    } catch {
      // Seamlessly fall through to FFmpeg + Gemini Audio Whisper-format timestamped pipeline
    }
  }

  // Split long audio into 90-second MP3 chunks (~360 KB each) for tighter speech timestamps & transcribe 3 in parallel!
  const chunkSec = 90;
  const totalChunks = Math.max(1, Math.ceil(Math.max(1, duration) / chunkSec));
  const chunkIndices = Array.from({ length: totalChunks }, (_, i) => i);
  let chunksCompleted = 0;
  let detectedLang = languageHint;

  const langInstruction =
    languageHint && languageHint !== 'auto'
      ? `The primary spoken language is likely ${languageHint}. Transcribe verbatim in the exact spoken script.`
      : 'Auto-detect the exact spoken language (supports Malayalam, Hindi, Tamil, Telugu, English, and all world languages) and transcribe verbatim in native script.';

  const chunkSegmentLists = await runWithConcurrency(chunkIndices, 3, async (c) => {
    const offsetSec = c * chunkSec;
    const chunkPath = resolveJobPath(job.id, `chunk_${c}.mp3`);
    await execFileAsync('ffmpeg', [
      '-y',
      '-ss',
      String(offsetSec),
      '-t',
      String(chunkSec),
      '-i',
      audioFullPath,
      '-c',
      'copy',
      chunkPath,
    ]);

    const chunkBuf = fs.readFileSync(chunkPath);
    fs.rmSync(chunkPath, { force: true });
    if (chunkBuf.length < 256) return [] as Array<{ start: number; end: number; text: string }>;

    const base64Audio = chunkBuf.toString('base64');
    const chunkDur = Math.min(chunkSec, Math.max(1, duration - offsetSec));
    const localSegs: Array<{ start: number; end: number; text: string }> = [];

    try {
      const response = await withRetry(
        ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
        (model) =>
          ai.models.generateContent({
            model,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: 'audio/mp3',
                    data: base64Audio,
                  },
                },
                {
                  text: `Act as OpenAI Whisper large-v3. Listen carefully to this ${chunkDur.toFixed(
                    1
                  )}-second audio clip and produce accurate sentence/clause-level timestamped transcript segments from 0.0 to ${chunkDur.toFixed(
                    1
                  )} seconds. ${langInstruction} Every segment must have accurate start/end timestamps in seconds and never overlap.`,
                },
              ],
            },
            config: {
              responseMimeType: 'application/json',
              responseSchema: TRANSCRIPT_SEGMENT_SCHEMA,
            },
          })
      );

      const parsed = JSON.parse((response.text || '{}').trim()) as {
        detectedLanguage?: string;
        segments?: Array<{ start: number; end: number; text: string }>;
      };
      if (parsed.detectedLanguage && detectedLang === 'auto') {
        detectedLang = parsed.detectedLanguage;
      }
      for (const s of parsed.segments || []) {
        const text = String(s.text || '').trim();
        if (!text) continue;
        const absStart = Math.max(
          0,
          Math.min(duration || offsetSec + chunkSec, offsetSec + Number(s.start || 0))
        );
        const absEnd = Math.max(
          absStart + 0.35,
          Math.min(duration || offsetSec + chunkSec, offsetSec + Number(s.end || s.start + 2))
        );
        localSegs.push({
          start: Number(absStart.toFixed(2)),
          end: Number(absEnd.toFixed(2)),
          text,
        });
      }
    } catch {
      const txClient = audioAi || ai;
      const txResp = await withRetry(['gemini-3.5-transcribe'], (model) =>
        txClient.interactions.create({
          model,
          input: [
            { type: 'audio', data: base64Audio, mime_type: 'audio/mp3' },
            { type: 'text', text: `Transcribe this audio verbatim. ${langInstruction}` },
          ],
        })
      );
      const rawText = (txResp.output_text || '').trim();
      if (rawText) {
        const sentences = rawText.split(/(?<=[.!?।])\s+/).filter(Boolean);
        const sliceDur = chunkDur / Math.max(1, sentences.length);
        sentences.forEach((sent, idx) => {
          localSegs.push({
            start: Number((offsetSec + idx * sliceDur).toFixed(2)),
            end: Number((offsetSec + (idx + 1) * sliceDur).toFixed(2)),
            text: sent.trim(),
          });
        });
      }
    }

    chunksCompleted++;
    job.progressPct = Math.min(95, 25 + Math.round((chunksCompleted / totalChunks) * 70));
    job.stageDetail = `Whisper parallel listening (${chunksCompleted} / ${totalChunks})...`;
    return localSegs;
  });

  await silencePromise;

  let segCounter = 1;
  const allSegments: WhisperSegment[] = [];
  for (const list of chunkSegmentLists) {
    for (const s of list) {
      allSegments.push({ id: segCounter++, start: s.start, end: s.end, text: s.text });
    }
  }

  job.language = detectedLang;
  job.transcriptionEngine = 'Whisper Parallel Pipeline (FFmpeg 16kHz + Gemini Speech Timestamping)';
  job.segments = allSegments;
  job.transcriptText = allSegments.map((s) => s.text).join(' ');
  job.status = 'ready';
  job.progressPct = 100;
  job.stageDetail = `Heard ${allSegments.length} timestamped speech segments (${detectedLang}).`;
  return job;
}

const CLIP_PLAN_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    clips: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: 'Compelling clip title in the video language.' },
          hook: { type: Type.STRING, description: '1-line hook summarizing why viewers stay.' },
          rationale: { type: Type.STRING, description: 'Why this structural cut is logically complete.' },
          bgmMood: { type: Type.STRING, description: 'documentary | epic | science | emotional | upbeat' },
          segments: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                start: { type: Type.NUMBER, description: 'Exact start second from the transcript.' },
                end: { type: Type.NUMBER, description: 'Exact end second from the transcript.' },
                role: { type: Type.STRING, description: 'hook | setup | evidence | climax | close' },
                text: { type: Type.STRING, description: 'Spoken text covered by this cut segment.' },
              },
              required: ['start', 'end', 'role', 'text'],
            },
          },
          overlays: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                atOffsetSec: { type: Type.NUMBER, description: 'Seconds from start of this cut clip when cinematic B-roll/visual appears.' },
                durationSec: { type: Type.NUMBER, description: 'Duration of the visual overlay (2.5 to 4.5s).' },
                headline: { type: Type.STRING, description: 'Short 2-5 word documentary lower-third/card title.' },
                visualQuery: { type: Type.STRING, description: 'Crisp 2-5 word ENGLISH search query for real historical/cinematic photo.' },
              },
              required: ['atOffsetSec', 'durationSec', 'headline', 'visualQuery'],
            },
          },
        },
        required: ['title', 'hook', 'rationale', 'bgmMood', 'segments', 'overlays'],
      },
    },
  },
  required: ['clips'],
};

export async function planLogicalVideoCuts(params: {
  job: EditorJob;
  ai: GoogleGenAI;
  withRetry: <T>(models: string[], fn: (m: string) => Promise<T>) => Promise<T>;
  strategy: 'multi-clip' | 'single-highlight' | 'chapters';
  maxClips: number;
  targetClipSec: number;
  combineCinematicVisuals: boolean;
  userDirection?: string;
}): Promise<PlannedVideoClip[]> {
  const { job, ai, withRetry, strategy, maxClips, targetClipSec, combineCinematicVisuals, userDirection } = params;
  if (!job.segments || job.segments.length === 0) {
    throw new Error('Please run Whisper audio listening first so cuts align strictly to speech.');
  }

  job.status = 'planning';
  job.stageDetail = 'Architecting strict structural & logical video cuts...';
  job.progressPct = 35;

  const totalDur = job.probe?.duration || job.segments[job.segments.length - 1].end;
  const clampedMaxClips = Math.max(1, Math.min(8, Number(maxClips) || 3));

  const transcriptLines = job.segments
    .map((s) => `[${s.start.toFixed(2)}s - ${s.end.toFixed(2)}s] ${s.text}`)
    .join('\n')
    .slice(0, 26000);

  const silenceText = (job.silences || [])
    .slice(0, 40)
    .map((s) => `${s.start.toFixed(1)}-${s.end.toFixed(1)}s`)
    .join(', ');

  const strategyPrompt =
    strategy === 'single-highlight'
      ? `Produce 1 tightly structured master edit (~${targetClipSec}s) that removes rambling, filler, and dead air by stitching the strongest Hook -> Setup -> Evidence -> Climax -> Close segments in logical narrative order.`
      : strategy === 'chapters'
      ? `Divide the full video into up to ${clampedMaxClips} sequential, self-contained logical chapters (~${targetClipSec}s each) with clean openings and conclusions.`
      : `Discover up to ${clampedMaxClips} distinct, viral-ready standalone videos (~${targetClipSec}s each) from this footage. Every generated video must stand completely on its own with a crisp opening hook, logical development, and clean ending — NEVER cutting mid-sentence or leaving cliffhangers.`;

  const response = await withRetry(
    ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
    (model) =>
      ai.models.generateContent({
        model,
        contents: `You are an elite documentary film editor. Analyze this Whisper timestamped transcript (total duration: ${totalDur.toFixed(
          1
        )}s) and design strictly structured, logically coherent video cuts.

Strategy: ${strategyPrompt}
${userDirection?.trim() ? `Director's Note: ${userDirection.trim().slice(0, 400)}` : ''}
Detected Natural Pauses: ${silenceText || 'None'}

TIMESTAMPED TRANSCRIPT:
${transcriptLines}

STRICT EDITING RULES:
1. Every segment "start" and "end" MUST align to exact sentence boundaries from the transcript (0 <= start < end <= ${totalDur.toFixed(
          2
        )}). Never cut mid-sentence.
2. Each clip may combine 1 to 5 clean non-overlapping segments to create a tight Hook -> Context -> Proof -> Climax -> Takeaway arc.
3. For each clip, design ${
          combineCinematicVisuals ? '2 to 4' : '1 to 2'
        } high-precision "overlays" with vivid ENGLISH "visualQuery" terms so real cinematic photography / archival art from our visual libraries can be fused seamlessly over B-roll moments.
4. Choose the most fitting "bgmMood" from: documentary, epic, science, emotional, upbeat.`,
        config: {
          systemInstruction:
            'You are a master documentary editor specializing in logical, zero-fluff video restructuring and multi-clip extraction.',
          responseMimeType: 'application/json',
          responseSchema: CLIP_PLAN_SCHEMA,
        },
      })
  );

  const parsed = JSON.parse((response.text || '{}').trim()) as {
    clips?: Array<{
      title: string;
      hook: string;
      rationale: string;
      bgmMood: string;
      segments: ClipCutSegment[];
      overlays: ClipOverlayCue[];
    }>;
  };

  const validMoods = new Set(['documentary', 'epic', 'science', 'emotional', 'upbeat']);
  const validRoles = new Set(['hook', 'setup', 'evidence', 'climax', 'close']);

  const snapBoundaryToSilence = (
    t: number,
    edge: 'start' | 'end',
    maxDelta = 0.8
  ): number => {
    const silences = job.silences || [];
    if (silences.length === 0) return t;
    let best = t;
    let bestDist = maxDelta + 0.001;
    for (const s of silences) {
      // For segment start, snap near end of silence (just before speech starts); for end, snap near start of silence (just after speech ends)
      const anchor = edge === 'start' ? Math.max(s.start, s.end - 0.08) : Math.min(s.end, s.start + 0.12);
      const dist = Math.abs(anchor - t);
      if (dist < bestDist) {
        bestDist = dist;
        best = anchor;
      }
    }
    return best;
  };

  const planned: PlannedVideoClip[] = [];
  for (let i = 0; i < (parsed.clips || []).length && i < clampedMaxClips; i++) {
    const raw = parsed.clips![i];
    const cleanSegs: ClipCutSegment[] = [];
    for (const seg of raw.segments || []) {
      const rawStart = Math.max(0, Math.min(totalDur - 0.5, Number(seg.start) || 0));
      const rawEnd = Math.max(rawStart + 0.8, Math.min(totalDur, Number(seg.end) || rawStart + 3));
      const snappedStart = Math.max(0, Math.min(totalDur - 0.5, snapBoundaryToSilence(rawStart, 'start')));
      const snappedEnd = Math.max(
        snappedStart + 0.7,
        Math.min(totalDur, snapBoundaryToSilence(rawEnd, 'end'))
      );
      if (snappedEnd - snappedStart < 0.6) continue;
      cleanSegs.push({
        start: Number(snappedStart.toFixed(2)),
        end: Number(snappedEnd.toFixed(2)),
        role: (validRoles.has(seg.role) ? seg.role : 'setup') as ClipCutSegment['role'],
        text: String(seg.text || '').trim(),
      });
    }
    if (cleanSegs.length === 0) continue;

    const estDur = cleanSegs.reduce((acc, s) => acc + (s.end - s.start), 0);
    const overlays: ClipOverlayCue[] = (raw.overlays || []).slice(0, 4).map((ov) => ({
      atOffsetSec: Math.max(0.5, Math.min(Math.max(1, estDur - 2), Number(ov.atOffsetSec) || 2)),
      durationSec: Math.max(2, Math.min(5, Number(ov.durationSec) || 3)),
      headline: String(ov.headline || raw.title).slice(0, 64),
      visualQuery: String(ov.visualQuery || raw.title).slice(0, 80),
    }));

    // Pre-fetch real visual library image URLs in PARALLEL when cinematic fusion is enabled
    if (combineCinematicVisuals && overlays.length > 0) {
      const usedUrls = new Set<string>();
      await runWithConcurrency(overlays, 4, async (ov) => {
        const cands = await searchAllVisualLibraries({
          query: ov.visualQuery,
          library: 'all',
          aspectRatio: '9:16',
          limit: 4,
        });
        const fresh = cands.find((c) => !usedUrls.has(c.url)) || cands[0];
        if (fresh) {
          ov.imageUrl = fresh.url;
          ov.credit = fresh.credit;
          usedUrls.add(fresh.url);
        }
      });
    }

    planned.push({
      id: `clip-${i + 1}`,
      title: String(raw.title || `Cut ${i + 1}`).slice(0, 96),
      hook: String(raw.hook || '').slice(0, 180),
      rationale: String(raw.rationale || '').slice(0, 220),
      bgmMood: (validMoods.has(raw.bgmMood) ? raw.bgmMood : 'documentary') as PlannedVideoClip['bgmMood'],
      estimatedDuration: Number(estDur.toFixed(2)),
      segments: cleanSegs,
      overlays,
    });
  }

  job.plannedClips = planned;
  job.status = 'ready';
  job.progressPct = 100;
  job.stageDetail = `Designed ${planned.length} logically structured video ${planned.length === 1 ? 'cut' : 'cuts'}.`;
  return planned;
}

/**
 * Sample-Accurate Parallel FFmpeg Renderer (Zero Silent Audio Gaps & Zero A/V Drift):
 * - Renders multiple clips in parallel (concurrency 2) with multi-threaded H.264 (-preset veryfast -threads 0).
 * - Single-segment 'lossless': fast stream-copied video with sample-aligned AAC audio so non-keyframe cuts never mute.
 * - Multi-segment cuts, 'cinema-1080p', 'reels-9x16', and 'hybrid-cinematic': ONE single-pass filter_complex using
 *   exact trim+setpts AND atrim+asetpts+aresample+concat=n=N:v=1:a=1 (plus overlays in the same pass!) so every
 *   single millisecond of speech locks frame-for-frame to visuals with zero silent boundaries and zero double-encoding!
 */
export async function renderPlannedClipsWithFFmpeg(params: {
  job: EditorJob;
  clips: PlannedVideoClip[];
  qualityMode: 'lossless' | 'cinema-1080p' | 'reels-9x16' | 'hybrid-cinematic';
  veoBrollEnabled?: boolean;
  ai?: GoogleGenAI;
}): Promise<RenderedClipOutput[]> {
  const { job, clips, qualityMode, veoBrollEnabled = false, ai } = params;
  if (!clips || clips.length === 0) {
    throw new Error('Select at least one planned clip to render.');
  }

  job.status = 'rendering';
  job.progressPct = 5;
  job.stageDetail = veoBrollEnabled
    ? `Generating credit-safe 4s Veo AI motion B-roll & FFmpeg rendering ${clips.length} video${clips.length > 1 ? 's' : ''}...`
    : `Sample-accurate FFmpeg rendering ${clips.length} video${clips.length > 1 ? 's' : ''} in parallel...`;

  const srcW = job.probe?.width || 1280;
  const srcH = job.probe?.height || 720;
  const srcHasAudio = Boolean(job.probe?.hasAudio);
  const totalDur = job.probe?.duration || 99999;
  let completedClips = 0;

  const outputs = await runWithConcurrency(clips, 2, async (clip, i) => {
    const safeSlug =
      clip.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '')
        .slice(0, 40) || `clip-${i + 1}`;
    const outFileName = `cut_${i + 1}_${safeSlug}.mp4`;
    const outPath = resolveJobPath(job.id, outFileName);

    const validSegs = (clip.segments || [])
      .map((seg) => {
        const start = Math.max(0, Math.min(totalDur - 0.3, Number(seg.start) || 0));
        const end = Math.max(start + 0.5, Math.min(totalDur, Number(seg.end) || start + 2));
        return { start, end, dur: end - start };
      })
      .filter((s) => s.dur >= 0.45);

    if (validSegs.length === 0) {
      throw new Error(`Clip "${clip.title}" has no valid cut segments.`);
    }

    // Download hybrid overlays + optional credit-safe 4s Veo AI motion B-roll BEFORE running our single-pass FFmpeg composite
    let downloadedOverlays: Array<{
      mediaPath: string;
      isVideo: boolean;
      cleanup: boolean;
      atOffsetSec: number;
      durationSec: number;
    }> = [];

    const wantsOverlayPass =
      qualityMode === 'hybrid-cinematic' || (veoBrollEnabled && qualityMode === 'reels-9x16');

    if (wantsOverlayPass) {
      // Credit-smart Veo AI Motion B-Roll: max 1 short 4s 720p clip on the primary hero overlay per video!
      let veoInjectedIdx = -1;
      if (veoBrollEnabled && ai) {
        const heroOv = (clip.overlays || [])[0];
        const brollPrompt = heroOv
          ? `Cinematic motion B-roll cutaway illustrating "${heroOv.headline}": ${heroOv.visualQuery}.`
          : `Cinematic documentary motion B-roll illustrating "${clip.title}": ${clip.hook || clip.rationale}.`;
        try {
          job.stageDetail = `Generating 4s Veo AI motion B-roll for "${clip.title}"...`;
          const veoRes = await generateVeoBeatVideo({
            ai,
            prompt: brollPrompt,
            motionDirection: 'Smooth cinematic tracking shot with rich atmospheric movement',
            aspectRatio: qualityMode === 'reels-9x16' ? '9:16' : '16:9',
            durationSec: 4,
            resolution: '720p',
          });
          const offsetSec = heroOv ? Math.max(1.5, heroOv.atOffsetSec) : Math.min(3.5, Math.max(1, (clip.estimatedDuration || 12) * 0.25));
          downloadedOverlays.push({
            mediaPath: veoRes.filePath,
            isVideo: true,
            cleanup: false, // managed by VEO_MEDIA_ROOT TTL
            atOffsetSec: offsetSec,
            durationSec: veoRes.durationSec,
          });
          if (heroOv) {
            heroOv.veoVideoUrl = veoRes.videoUrl;
            heroOv.credit = veoRes.credit;
            veoInjectedIdx = 0;
          }
        } catch {
          // Non-fatal: fall back seamlessly to standard image overlay if Veo fails
        }
      }

      if (qualityMode === 'hybrid-cinematic') {
        const overlayItems = (clip.overlays || [])
          .map((ov, idx) => ({ ov, idx }))
          .filter(({ ov, idx }) => idx !== veoInjectedIdx && Boolean(ov.imageUrl));
        const fetchedOverlays = await runWithConcurrency(overlayItems, 4, async ({ ov, idx }) => {
          if (!ov.imageUrl) return null;
          const fetched = await fetchVerifiedImageAsDataUrl(ov.imageUrl);
          if (!fetched) return null;
          const b64 = fetched.dataUrl.split(',')[1];
          if (!b64) return null;
          const imgPath = resolveJobPath(job.id, `ov_${i}_${idx}.jpg`);
          fs.writeFileSync(imgPath, Buffer.from(b64, 'base64'));
          return {
            mediaPath: imgPath,
            isVideo: false,
            cleanup: true,
            atOffsetSec: ov.atOffsetSec,
            durationSec: ov.durationSec,
          };
        });
        for (const item of fetchedOverlays) {
          if (item) downloadedOverlays.push(item);
        }
      }
    }

    try {
      // Fast path: single-segment lossless cut — exact seek with clean A/V alignment
      if (qualityMode === 'lossless' && validSegs.length === 1) {
        const seg = validSegs[0];
        const args = [
          '-y',
          '-threads',
          '0',
          '-ss',
          seg.start.toFixed(3),
          '-i',
          job.sourcePath,
          '-t',
          seg.dur.toFixed(3),
          '-c:v',
          'copy',
        ];
        if (srcHasAudio) {
          args.push(
            '-c:a',
            'aac',
            '-b:a',
            '192k',
            '-ar',
            '48000',
            '-af',
            'aresample=async=1:first_pts=0'
          );
        } else {
          args.push('-an');
        }
        args.push('-avoid_negative_ts', 'make_zero', '-movflags', '+faststart', outPath);
        await execFileAsync('ffmpeg', args);
      } else {
        // Unified single-pass sample-accurate filter_complex for ALL multi-segment, 1080p, 9:16, and hybrid-cinematic cuts!
        const inputs: string[] = ['-y', '-threads', '0', '-i', job.sourcePath];
        downloadedOverlays.forEach((ov) => inputs.push('-i', ov.mediaPath));

        const filterParts: string[] = [];
        const concatInputs: string[] = [];

        // Output geometry filter for reels-9x16
        const targetRatio = 9 / 16;
        const srcRatio = srcW / Math.max(1, srcH);
        const reelsScaleFilter =
          srcRatio > targetRatio
            ? ',crop=ih*9/16:ih,scale=1080:1920:flags=bilinear'
            : ',scale=1080:1920:force_original_aspect_ratio=increase:flags=bilinear,crop=1080:1920';
        const perSegScale = qualityMode === 'reels-9x16' ? reelsScaleFilter : '';

        validSegs.forEach((seg, sIdx) => {
          const vLabel = `[v${sIdx}]`;
          filterParts.push(
            `[0:v]trim=start=${seg.start.toFixed(3)}:end=${seg.end.toFixed(3)},setpts=PTS-STARTPTS${perSegScale}${vLabel}`
          );
          if (srcHasAudio) {
            const aLabel = `[a${sIdx}]`;
            const fadeOutStart = Math.max(0.02, seg.dur - 0.015).toFixed(3);
            filterParts.push(
              `[0:a]atrim=start=${seg.start.toFixed(3)}:end=${seg.end.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000:async=1:first_pts=0,afade=t=in:st=0:d=0.015,afade=t=out:st=${fadeOutStart}:d=0.015${aLabel}`
            );
            concatInputs.push(vLabel, aLabel);
          } else {
            concatInputs.push(vLabel);
          }
        });

        let videoOutLabel = '[v0]';
        let audioOutLabel = srcHasAudio ? '[a0]' : '';

        if (validSegs.length > 1) {
          videoOutLabel = '[vcat]';
          if (srcHasAudio) {
            audioOutLabel = '[acat]';
            filterParts.push(
              `${concatInputs.join('')}concat=n=${validSegs.length}:v=1:a=1${videoOutLabel}${audioOutLabel}`
            );
          } else {
            filterParts.push(
              `${concatInputs.join('')}concat=n=${validSegs.length}:v=1:a=0${videoOutLabel}`
            );
          }
        }

        // Chain Veo motion B-roll cutaways & picture-in-picture overlays in the EXACT SAME single pass!
        if (downloadedOverlays.length > 0) {
          const outW = qualityMode === 'reels-9x16' ? 1080 : srcW;
          const outH = qualityMode === 'reels-9x16' ? 1920 : srcH;
          const boxW = Math.max(240, Math.round(outW * 0.44));
          const boxH = Math.max(180, Math.round(outH * 0.36));
          let curVideo = videoOutLabel;

          downloadedOverlays.forEach((ov, idx) => {
            const inIdx = idx + 1;
            const scaledLabel = `[ov${idx}]`;
            const nextLabel = idx === downloadedOverlays.length - 1 ? '[vfinal]' : `[vov${idx}]`;
            const tStart = ov.atOffsetSec.toFixed(2);
            const tEnd = (ov.atOffsetSec + ov.durationSec).toFixed(2);

            if (ov.isVideo) {
              // Full-frame cinematic Veo B-roll cutaway with exact timestamp alignment
              filterParts.push(
                `[${inIdx}:v]scale=${outW}:${outH}:force_original_aspect_ratio=increase:flags=bilinear,crop=${outW}:${outH},setpts=PTS-STARTPTS+${tStart}/TB${scaledLabel}`
              );
              filterParts.push(
                `${curVideo}${scaledLabel}overlay=0:0:eof_action=pass:enable='between(t,${tStart},${tEnd})'${nextLabel}`
              );
            } else {
              filterParts.push(
                `[${inIdx}:v]scale=${boxW}:${boxH}:force_original_aspect_ratio=increase:flags=bilinear,crop=${boxW}:${boxH},pad=iw+16:ih+16:8:8:color=#F4EFE4${scaledLabel}`
              );
              filterParts.push(
                `${curVideo}${scaledLabel}overlay=W-w-36:36:enable='between(t,${tStart},${tEnd})'${nextLabel}`
              );
            }
            curVideo = nextLabel;
          });
          videoOutLabel = curVideo;
        }

        const crf = qualityMode === 'lossless' ? '16' : qualityMode === 'hybrid-cinematic' ? '19' : '18';
        const args = [
          ...inputs,
          '-filter_complex',
          filterParts.join(';'),
          '-map',
          videoOutLabel,
        ];

        if (srcHasAudio && audioOutLabel) {
          args.push(
            '-map',
            audioOutLabel,
            '-c:a',
            'aac',
            '-b:a',
            '192k',
            '-ar',
            '48000',
            '-ac',
            '2'
          );
        } else {
          args.push('-an');
        }

        args.push(
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          crf,
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          '+faststart',
          outPath
        );

        await execFileAsync('ffmpeg', args);
      }
    } finally {
      for (const ov of downloadedOverlays) {
        if (ov.cleanup) {
          fs.rmSync(ov.mediaPath, { force: true });
        }
      }
    }

    const outProbe = await probeMediaFile(outPath);
    completedClips++;
    job.progressPct = Math.min(96, Math.round((completedClips / clips.length) * 95));
    job.stageDetail = `Rendered ${completedClips} / ${clips.length} videos with locked A/V sync...`;

    return {
      clipId: clip.id,
      title: clip.title,
      fileName: outFileName,
      mediaUrl: `/api/editor/media/${job.id}/${encodeURIComponent(outFileName)}`,
      downloadUrl: `/api/editor/media/${job.id}/${encodeURIComponent(outFileName)}?download=1`,
      sizeBytes: outProbe.sizeBytes,
      duration: outProbe.duration,
      qualityMode,
      hook: clip.hook,
      segments: clip.segments,
      overlays: clip.overlays,
      bgmMood: clip.bgmMood,
    } satisfies RenderedClipOutput;
  });

  job.renderedClips = outputs;
  job.status = 'ready';
  job.progressPct = 100;
  job.stageDetail = `Rendered ${outputs.length} high-quality A/V-synced MP4 video${outputs.length > 1 ? 's' : ''} ready to play, download, or send to Cinematic Stage.`;
  return outputs;
}
