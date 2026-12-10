import React, { useEffect, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Film,
  Instagram,
  Loader2,
  RefreshCw,
  Share2,
  Subtitles,
  UploadCloud,
  X,
  Youtube,
} from 'lucide-react';
import {
  buildCinematicSkillScenePy,
  buildCinematicSkillScriptJson,
  buildSrtCaptions,
  triggerFileDownload,
} from '../engine/exporters';
import { getLanguageByCode } from '../engine/languages';
import { FilmProject, SocialPostDraft } from '../engine/types';
import { readJsonSafe } from '../utils/safeFetchJson';

export interface RenderedVideoAsset {
  blob: Blob;
  filename: string;
  projectId: string;
  revision: number;
  mimeType: string;
}

interface ExportModalProps {
  open: boolean;
  initialTab?: 'post' | 'export';
  project: FilmProject;
  projectRevision: number;
  isRecording: boolean;
  recordProgress: number;
  renderedVideo: RenderedVideoAsset | null;
  onClose: () => void;
  onStartVideoRecord: (autoDownload?: boolean) => void;
  onStopVideoRecord: () => void;
  onUpdateSocialPost: (draft: SocialPostDraft) => void;
}

function encodeUtf8Base64(jsonStr: string): string {
  const bytes = new TextEncoder().encode(jsonStr);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  initialTab = 'post',
  project,
  projectRevision,
  isRecording,
  recordProgress,
  renderedVideo,
  onClose,
  onStartVideoRecord,
  onStopVideoRecord,
  onUpdateSocialPost,
}) => {
  const [activeTab, setActiveTab] = useState<'post' | 'export'>(initialTab);
  const [loadingCopy, setLoadingCopy] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [igCaption, setIgCaption] = useState('');
  const [igHashtags, setIgHashtags] = useState('');
  const [ytTitle, setYtTitle] = useState('');
  const [ytDescription, setYtDescription] = useState('');
  const [ytTags, setYtTags] = useState('');
  const [ytPrivacy, setYtPrivacy] = useState<'unlisted' | 'public' | 'private'>('unlisted');

  const [youtubeConfigured, setYoutubeConfigured] = useState(false);
  const [mp4ExportAvailable, setMp4ExportAvailable] = useState(true);
  const [convertingMp4, setConvertingMp4] = useState(false);
  const [mp4Error, setMp4Error] = useState<string | null>(null);
  const [cachedMp4, setCachedMp4] = useState<{
    projectId: string;
    revision: number;
    blob: Blob;
  } | null>(null);
  const [sessionYtToken, setSessionYtToken] = useState('');
  const [showTokenInput, setShowTokenInput] = useState(false);
  const [publishingYt, setPublishingYt] = useState(false);
  const [ytPublishError, setYtPublishError] = useState<string | null>(null);
  const [ytPublishedUrl, setYtPublishedUrl] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setYtPublishError(null);
      setYtPublishedUrl(null);
      setMp4Error(null);
      fetch('/api/publish/status')
        .then((r) => readJsonSafe<{ youtubeConfigured?: boolean; mp4ExportAvailable?: boolean }>(r))
        .then((d) => {
          setYoutubeConfigured(Boolean(d.youtubeConfigured));
          if (typeof d.mp4ExportAvailable === 'boolean') {
            setMp4ExportAvailable(d.mp4ExportAvailable);
          }
        })
        .catch(() => setYoutubeConfigured(false));
    } else {
      // Clear any transient session token when closing modal
      setSessionYtToken('');
      setShowTokenInput(false);
    }
  }, [open, initialTab]);

  const isShort = project.aspectRatio === '9:16' && project.duration <= 65;
  const langMeta = getLanguageByCode(project.language || 'en');

  const generateSocialCopy = async () => {
    setLoadingCopy(true);
    setCopyError(null);
    try {
      const res = await fetch('/api/film/social-copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: project.title,
          subtitle: project.subtitle,
          language: project.language || 'en',
          aspectRatio: project.aspectRatio,
          duration: Math.round(project.duration),
          lines: project.lines.map((l) => l.text),
        }),
      });
      const data = await readJsonSafe<{
        instagramCaption?: string;
        hashtags?: string[];
        youtubeTitle?: string;
        youtubeDescription?: string;
        youtubeTags?: string[];
      }>(res, 'Could not generate caption copy.');
      const draft: SocialPostDraft = {
        instagramCaption: data.instagramCaption || project.subtitle,
        hashtags: Array.isArray(data.hashtags) ? data.hashtags : ['#Cinematic', '#Reels', '#Shorts'],
        youtubeTitle: data.youtubeTitle || project.title,
        youtubeDescription: data.youtubeDescription || project.subtitle,
        youtubeTags: Array.isArray(data.youtubeTags) ? data.youtubeTags : ['documentary', 'shorts'],
      };
      setIgCaption(draft.instagramCaption);
      setIgHashtags(draft.hashtags.join(' '));
      setYtTitle(draft.youtubeTitle);
      setYtDescription(draft.youtubeDescription);
      setYtTags(draft.youtubeTags.join(', '));
      onUpdateSocialPost(draft);
    } catch (err) {
      setCopyError(err instanceof Error ? err.message : 'Failed to generate caption.');
      // Clean fallback from project metadata
      const fallbackCaption = `${project.title}\n\n${project.subtitle}`;
      const fallbackTags = isShort
        ? '#Reels #Shorts #Documentary #Storytelling #Cinematic'
        : '#Documentary #Cinematic #Storytelling';
      setIgCaption(fallbackCaption);
      setIgHashtags(fallbackTags);
      setYtTitle(isShort ? `${project.title} #Shorts` : project.title);
      setYtDescription(`${project.subtitle}\n\n${project.lines.map((l) => l.text).join(' ')}`);
      setYtTags('documentary, cinematic, shorts, reels');
    } finally {
      setLoadingCopy(false);
    }
  };

  // Populate or generate social copy whenever modal opens for a project
  useEffect(() => {
    if (!open) return;
    if (project.socialPost) {
      setIgCaption(project.socialPost.instagramCaption);
      setIgHashtags(project.socialPost.hashtags.join(' '));
      setYtTitle(project.socialPost.youtubeTitle);
      setYtDescription(project.socialPost.youtubeDescription);
      setYtTags(project.socialPost.youtubeTags.join(', '));
    } else {
      void generateSocialCopy();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project.id]);

  if (!open) return null;

  const slug =
    project.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'cinematic-film';

  const hasReadyVideo = Boolean(
    renderedVideo &&
      renderedVideo.projectId === project.id &&
      renderedVideo.revision === projectRevision
  );
  const hasStaleVideo = Boolean(
    renderedVideo &&
      renderedVideo.projectId === project.id &&
      renderedVideo.revision !== projectRevision
  );
  const videoSizeMb =
    hasReadyVideo && renderedVideo
      ? (renderedVideo.blob.size / (1024 * 1024)).toFixed(1)
      : null;

  const fullInstagramPost = `${igCaption.trim()}\n\n${igHashtags.trim()}`.trim();

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2200);
    } catch {
      // Clipboard fallback ignored silently
    }
  };

  const ensureMp4Blob = async (): Promise<Blob | null> => {
    if (!hasReadyVideo || !renderedVideo) return null;
    if (
      cachedMp4 &&
      cachedMp4.projectId === project.id &&
      cachedMp4.revision === projectRevision
    ) {
      return cachedMp4.blob;
    }
    setConvertingMp4(true);
    setMp4Error(null);
    try {
      const res = await fetch('/api/export/mp4', {
        method: 'POST',
        headers: { 'Content-Type': 'video/webm' },
        body: renderedVideo.blob,
      });
      if (!res.ok) {
        await readJsonSafe(res, 'MP4 conversion failed.');
      }
      const mp4Blob = await res.blob();
      setCachedMp4({ projectId: project.id, revision: projectRevision, blob: mp4Blob });
      return mp4Blob;
    } catch (err) {
      setMp4Error(err instanceof Error ? err.message : 'MP4 conversion failed.');
      return null;
    } finally {
      setConvertingMp4(false);
    }
  };

  const handleDownloadMp4Video = async () => {
    if (!hasReadyVideo || !renderedVideo) {
      onStartVideoRecord(false);
      return;
    }
    const mp4Blob = await ensureMp4Blob();
    if (mp4Blob) {
      triggerFileDownload(`${slug}.mp4`, mp4Blob);
    } else {
      triggerFileDownload(renderedVideo.filename, renderedVideo.blob);
    }
  };

  const handleDownloadReadyVideo = () => {
    if (hasReadyVideo && renderedVideo) {
      triggerFileDownload(renderedVideo.filename, renderedVideo.blob);
    } else {
      onStartVideoRecord(true);
    }
  };

  const handleDirectYouTubePublish = async () => {
    if (!hasReadyVideo || !renderedVideo) {
      setYtPublishError(
        'Render the master video first (click Render Video above), then direct post to YouTube.'
      );
      return;
    }
    if (!youtubeConfigured && !sessionYtToken.trim()) {
      setShowTokenInput(true);
      setYtPublishError(
        'Enter a YouTube OAuth access token below (or add YOUTUBE_ACCESS_TOKEN in Secrets), or use Open YouTube Studio.'
      );
      return;
    }

    setPublishingYt(true);
    setYtPublishError(null);
    setYtPublishedUrl(null);
    try {
      const uploadBlob = mp4ExportAvailable
        ? (await ensureMp4Blob()) || renderedVideo.blob
        : renderedVideo.blob;
      const uploadMime = uploadBlob.type && uploadBlob.type.includes('mp4')
        ? 'video/mp4'
        : renderedVideo.mimeType || 'video/webm';

      const metaPayload = {
        title: ytTitle.trim() || project.title,
        description: ytDescription.trim() || project.subtitle,
        tags: ytTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        privacyStatus: ytPrivacy,
        isShort,
      };

      const headers: Record<string, string> = {
        'Content-Type': uploadMime,
        'X-YouTube-Meta': encodeUtf8Base64(JSON.stringify(metaPayload)),
      };
      if (sessionYtToken.trim()) {
        headers.Authorization = `Bearer ${sessionYtToken.trim()}`;
      }

      const res = await fetch('/api/publish/youtube', {
        method: 'POST',
        headers,
        body: uploadBlob,
      });
      const data = await readJsonSafe<{ url: string }>(res, 'Direct YouTube upload failed.');
      setYtPublishedUrl(data.url);
    } catch (err) {
      setYtPublishError(err instanceof Error ? err.message : 'Direct YouTube upload failed.');
    } finally {
      setPublishingYt(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => !isRecording && !publishingYt && onClose()}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] bg-[#111114] border border-white/12 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="font-display text-lg font-semibold text-zinc-100">
              Download & Direct Post Studio
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              {project.title} · {langMeta.name} · {Math.round(project.duration)}s ·{' '}
              {project.aspectRatio === '9:16' ? '9:16 Vertical Reel/Short' : '16:9 Widescreen HD'}
            </p>
          </div>
          {!isRecording && !publishingYt && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-2 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/5 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Mode Tabs */}
        <div className="px-6 pt-3 border-b border-white/10 flex items-center gap-6 text-xs font-medium shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('post')}
            className={`pb-3 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'post'
                ? 'border-amber-400 text-zinc-100'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Share2 className="w-3.5 h-3.5" />
            Post to Instagram & YouTube
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('export')}
            className={`pb-3 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'export'
                ? 'border-amber-400 text-zinc-100'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            Download Video & Skill Files
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-6 overflow-y-auto flex flex-col gap-5">
          {/* Master Video Render Status Banner */}
          <div className="bg-zinc-950 border border-white/10 rounded-xl p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
                  <Film className="w-4 h-4 text-amber-400" />
                  Master Video (H.264 .mp4 &amp; .webm · Voice + BGM + SFX + Subtitles)
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  {hasReadyVideo
                    ? `Rendered & ready (${videoSizeMb} MB) — download MP4 for Instagram Reels/YouTube or direct post below.`
                    : hasStaleVideo
                    ? `Project was edited since your last render — re-render below to include your latest changes.`
                    : `Captures full ${project.aspectRatio} animation with voiceover, adaptive BGM, and captions.`}
                </p>
              </div>
              {!isRecording && hasReadyVideo && (
                <div className="flex flex-wrap items-center gap-2">
                  {mp4ExportAvailable && (
                    <button
                      type="button"
                      disabled={convertingMp4}
                      onClick={() => void handleDownloadMp4Video()}
                      className="px-3.5 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-zinc-950 font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      {convertingMp4 ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Converting MP4...
                        </>
                      ) : (
                        <>
                          <Download className="w-3.5 h-3.5" />
                          Download MP4 (Reels &amp; YouTube)
                        </>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleDownloadReadyVideo}
                    className="px-3 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs text-zinc-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    .webm ({videoSizeMb} MB)
                  </button>
                  <button
                    type="button"
                    onClick={() => onStartVideoRecord(false)}
                    className="px-2.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
                  >
                    Re-render
                  </button>
                </div>
              )}
            </div>
            {mp4Error && (
              <p className="text-xs text-amber-300 bg-amber-950/35 border border-amber-500/20 rounded-lg px-3 py-2">
                {mp4Error}
              </p>
            )}

            {isRecording ? (
              <div className="flex flex-col gap-2 pt-1">
                <div className="flex items-center justify-between text-xs font-mono-tabular">
                  <span className="text-amber-300 flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Rendering master video with voiceover & BGM...
                  </span>
                  <span className="text-zinc-300">{Math.round(recordProgress * 100)}%</span>
                </div>
                <div className="w-full h-2 bg-zinc-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-amber-400 transition-all duration-150"
                    style={{ width: `${Math.round(recordProgress * 100)}%` }}
                  />
                </div>
                <button
                  type="button"
                  onClick={onStopVideoRecord}
                  className="self-end px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 cursor-pointer"
                >
                  Stop & Finalize Early
                </button>
              </div>
            ) : !hasReadyVideo ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onStartVideoRecord(true)}
                  className="flex-1 py-2.5 px-4 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Render & Download Video ({Math.round(project.duration)}s)
                </button>
                <button
                  type="button"
                  onClick={() => onStartVideoRecord(false)}
                  className="py-2.5 px-3.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-200 font-medium text-xs cursor-pointer"
                >
                  Render Only (for Direct Post)
                </button>
              </div>
            ) : null}
          </div>

          {activeTab === 'post' ? (
            <div className="flex flex-col gap-5">
              {/* Auto-generated Social Copy Header */}
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">
                    Ready-to-Post Captions ({langMeta.name})
                  </h3>
                  <p className="text-xs text-zinc-500">
                    Auto-written from your narration script with hashtags & Shorts metadata
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void generateSocialCopy()}
                  disabled={loadingCopy}
                  className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs text-zinc-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {loadingCopy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  Regenerate Copy
                </button>
              </div>

              {copyError && (
                <p className="text-xs text-amber-300 bg-amber-950/30 border border-amber-500/20 rounded-lg px-3 py-2">
                  {copyError}
                </p>
              )}

              {/* Instagram Reels Card */}
              <div className="bg-zinc-950/90 border border-white/10 rounded-xl p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                    <Instagram className="w-4 h-4 text-pink-400" />
                    Instagram Reel / Post
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText('ig', fullInstagramPost)}
                    className="px-2.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs text-zinc-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedId === 'ig' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        Copied Caption
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy Caption + Tags
                      </>
                    )}
                  </button>
                </div>

                <textarea
                  rows={3}
                  value={igCaption}
                  onChange={(e) => setIgCaption(e.target.value)}
                  placeholder="Instagram Reel caption..."
                  className="w-full rounded-lg bg-zinc-900 border border-white/10 px-3 py-2 text-xs text-zinc-100 leading-relaxed focus:outline-none focus:border-amber-400/70 resize-y"
                />

                <input
                  type="text"
                  value={igHashtags}
                  onChange={(e) => setIgHashtags(e.target.value)}
                  placeholder="#Reels #Documentary #Shorts"
                  className="w-full rounded-lg bg-zinc-900 border border-white/10 px-3 py-2 text-xs text-amber-300/90 focus:outline-none focus:border-amber-400/70"
                />

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={convertingMp4}
                    onClick={() => {
                      void copyText('ig-both', fullInstagramPost);
                      if (mp4ExportAvailable && hasReadyVideo) {
                        void handleDownloadMp4Video();
                      } else {
                        handleDownloadReadyVideo();
                      }
                    }}
                    className="px-3.5 py-2 rounded-lg bg-zinc-100 hover:bg-white disabled:opacity-60 text-zinc-950 font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {copiedId === 'ig-both'
                      ? 'Caption Copied!'
                      : mp4ExportAvailable && hasReadyVideo
                      ? 'Download MP4 + Copy Caption'
                      : 'Download Video + Copy Caption'}
                  </button>

                  <a
                    href="https://www.instagram.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => void copyText('ig', fullInstagramPost)}
                    className="px-3.5 py-2 rounded-lg bg-gradient-to-r from-pink-500 to-amber-500 hover:opacity-95 text-white font-semibold text-xs flex items-center gap-1.5"
                  >
                    <Instagram className="w-3.5 h-3.5" />
                    Open Instagram to Post
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>

              {/* YouTube / YouTube Shorts Direct Post Card */}
              <div className="bg-zinc-950/90 border border-white/10 rounded-xl p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                    <Youtube className="w-4 h-4 text-red-500" />
                    {isShort ? 'YouTube Shorts (9:16 Direct Post)' : 'YouTube Video (Direct Post)'}
                  </div>
                  <select
                    aria-label="YouTube privacy"
                    value={ytPrivacy}
                    onChange={(e) => setYtPrivacy(e.target.value as typeof ytPrivacy)}
                    className="rounded-md bg-zinc-900 border border-white/10 px-2.5 py-1 text-xs text-zinc-200 focus:outline-none focus:border-amber-400/70"
                  >
                    <option value="unlisted">Unlisted (Review First)</option>
                    <option value="public">Public</option>
                    <option value="private">Private</option>
                  </select>
                </div>

                <input
                  type="text"
                  value={ytTitle}
                  onChange={(e) => setYtTitle(e.target.value)}
                  maxLength={95}
                  placeholder="YouTube title..."
                  className="w-full rounded-lg bg-zinc-900 border border-white/10 px-3 py-2 text-xs text-zinc-100 font-medium focus:outline-none focus:border-amber-400/70"
                />

                <textarea
                  rows={3}
                  value={ytDescription}
                  onChange={(e) => setYtDescription(e.target.value)}
                  placeholder="YouTube description..."
                  className="w-full rounded-lg bg-zinc-900 border border-white/10 px-3 py-2 text-xs text-zinc-200 leading-relaxed focus:outline-none focus:border-amber-400/70 resize-y"
                />

                <input
                  type="text"
                  value={ytTags}
                  onChange={(e) => setYtTags(e.target.value)}
                  placeholder="Tags separated by commas (e.g. documentary, shorts, history)"
                  className="w-full rounded-lg bg-zinc-900 border border-white/10 px-3 py-1.5 text-xs text-zinc-300 focus:outline-none focus:border-amber-400/70"
                />

                {!youtubeConfigured && showTokenInput && (
                  <div className="flex flex-col gap-1.5 bg-zinc-900/70 border border-white/8 rounded-lg p-3">
                    <label htmlFor="yt-oauth-token" className="text-[11px] text-zinc-400">
                      Session YouTube OAuth Access Token (youtube.upload scope — memory only, never saved):
                    </label>
                    <input
                      id="yt-oauth-token"
                      type="password"
                      value={sessionYtToken}
                      onChange={(e) => setSessionYtToken(e.target.value)}
                      placeholder="ya29.a0..."
                      className="w-full rounded-md bg-zinc-950 border border-white/10 px-2.5 py-1.5 text-xs font-mono-tabular text-zinc-200 focus:outline-none focus:border-amber-400/70"
                    />
                  </div>
                )}

                {ytPublishError && (
                  <p className="text-xs text-red-400 bg-red-950/35 border border-red-500/20 rounded-lg px-3 py-2">
                    {ytPublishError}
                  </p>
                )}

                {ytPublishedUrl && (
                  <div className="text-xs text-emerald-300 bg-emerald-950/35 border border-emerald-500/25 rounded-lg px-3 py-2.5 flex items-center justify-between gap-2">
                    <span>Published to YouTube!</span>
                    <a
                      href={ytPublishedUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline font-semibold flex items-center gap-1"
                    >
                      Watch on YouTube
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleDirectYouTubePublish()}
                    disabled={publishingYt || isRecording}
                    className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    {publishingYt ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Uploading to YouTube...
                      </>
                    ) : (
                      <>
                        <UploadCloud className="w-3.5 h-3.5" />
                        Direct Post to {isShort ? 'YouTube Shorts' : 'YouTube'}
                      </>
                    )}
                  </button>

                  <a
                    href="https://www.youtube.com/upload"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() =>
                      void copyText('yt', `${ytTitle.trim()}\n\n${ytDescription.trim()}`)
                    }
                    className="px-3.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-100 font-medium text-xs flex items-center gap-1.5"
                  >
                    <Youtube className="w-3.5 h-3.5 text-red-400" />
                    Copy Metadata & Open YouTube Studio
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            </div>
          ) : (
            /* Tab 2: Download & Skill Files */
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() =>
                  triggerFileDownload(`${slug}.srt`, buildSrtCaptions(project), 'text/plain')
                }
                className="p-3.5 rounded-xl bg-zinc-900/80 hover:bg-zinc-900 border border-white/10 text-left flex flex-col gap-1.5 transition-colors cursor-pointer"
              >
                <Subtitles className="w-4 h-4 text-zinc-300" />
                <span className="text-xs font-semibold text-zinc-100">Subtitles (.srt)</span>
                <span className="text-[11px] text-zinc-500">Timed caption track</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  triggerFileDownload(
                    `${slug}_script.json`,
                    buildCinematicSkillScriptJson(project),
                    'application/json'
                  )
                }
                className="p-3.5 rounded-xl bg-zinc-900/80 hover:bg-zinc-900 border border-white/10 text-left flex flex-col gap-1.5 transition-colors cursor-pointer"
              >
                <FileText className="w-4 h-4 text-zinc-300" />
                <span className="text-xs font-semibold text-zinc-100">script.json</span>
                <span className="text-[11px] text-zinc-500">cinematic-skill schema</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  triggerFileDownload(
                    `${slug}_scene.py`,
                    buildCinematicSkillScenePy(project),
                    'text/x-python'
                  )
                }
                className="p-3.5 rounded-xl bg-zinc-900/80 hover:bg-zinc-900 border border-white/10 text-left flex flex-col gap-1.5 transition-colors cursor-pointer"
              >
                <Code2 className="w-4 h-4 text-zinc-300" />
                <span className="text-xs font-semibold text-zinc-100">scene.py</span>
                <span className="text-[11px] text-zinc-500">For offline 4K render.py</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
