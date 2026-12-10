import React, { useEffect, useState } from 'react';
import { Check, ImagePlus, Loader2, Search, Sparkles, Wand2 } from 'lucide-react';
import { FilmProject, PrintItem } from '../engine/types';
import { readJsonSafe } from '../utils/safeFetchJson';

interface VisualCandidate {
  id: string;
  url: string;
  thumbUrl: string;
  title: string;
  credit: string;
  source: string;
  width?: number;
  height?: number;
}

interface LibraryInfo {
  id: string;
  name: string;
  countLabel: string;
}

interface VisualLibraryBrowserProps {
  activeProject: FilmProject;
  initialTargetItemId?: string | null;
  onApplyImageToBoardItem: (itemId: string, dataUrl: string, credit: string) => void;
  onAddImageToCustomTray: (dataUrl: string) => void;
}

const CURATED_PRESETS = [
  'ISRO Chandrayaan lunar launch',
  'Kerala backwaters heritage architecture',
  'Ancient Indian temple sculpture',
  'Deep space nebula telescope',
  'Classical oil painting dramatic lighting',
  'Vintage documentary street cinema',
  'Rocket launchpad night fire',
  'Taj Mahal Agra sunset',
];

export const VisualLibraryBrowser: React.FC<VisualLibraryBrowserProps> = ({
  activeProject,
  initialTargetItemId,
  onApplyImageToBoardItem,
  onAddImageToCustomTray,
}) => {
  const [libraries, setLibraries] = useState<LibraryInfo[]>([]);
  const [selectedLibrary, setSelectedLibrary] = useState<string>('all');
  const [query, setQuery] = useState<string>(activeProject.title || 'ISRO rocket launch');
  const [results, setResults] = useState<VisualCandidate[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const printItems = activeProject.items.filter(
    (item): item is PrintItem => item.type === 'print'
  );
  const [targetItemId, setTargetItemId] = useState<string>(
    initialTargetItemId || printItems[0]?.id || '__tray__'
  );
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [appliedId, setAppliedId] = useState<string | null>(null);

  // Eden AI Free-Only Cinematic SDXL Generator state
  const [edenConfigured, setEdenConfigured] = useState<boolean>(false);
  const [edenModelLabel, setEdenModelLabel] = useState<string>('OVHcloud SDXL 1.0 (Free · $0.00)');
  const [edenIdea, setEdenIdea] = useState<string>('');
  const [enhancingPrompt, setEnhancingPrompt] = useState<boolean>(false);
  const [generatingEden, setGeneratingEden] = useState<boolean>(false);
  const [edenPreview, setEdenPreview] = useState<{
    imageDataUrl: string;
    credit: string;
    cinematicPrompt: string;
  } | null>(null);
  const [edenApplied, setEdenApplied] = useState<boolean>(false);

  useEffect(() => {
    if (initialTargetItemId && printItems.some((p) => p.id === initialTargetItemId)) {
      setTargetItemId(initialTargetItemId);
    } else {
      setTargetItemId(printItems[0]?.id || '__tray__');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject.id, initialTargetItemId]);

  useEffect(() => {
    fetch('/api/visuals/libraries')
      .then((r) => readJsonSafe<{ libraries?: LibraryInfo[]; edenConfigured?: boolean }>(r))
      .then((d) => {
        if (Array.isArray(d.libraries)) setLibraries(d.libraries);
        if (typeof d.edenConfigured === 'boolean') setEdenConfigured(d.edenConfigured);
      })
      .catch(() => {});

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

  const runSearch = async (searchText: string, lib = selectedLibrary) => {
    if (!searchText.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        q: searchText.trim(),
        library: lib,
        aspectRatio: activeProject.aspectRatio,
      });
      const res = await fetch(`/api/visuals/search?${qs.toString()}`);
      const data = await readJsonSafe<{ results?: VisualCandidate[] }>(res, 'Visual search failed.');
      setResults(Array.isArray(data.results) ? data.results : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not search visual libraries.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runSearch(query, selectedLibrary);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLibrary]);

  const handleApplyVisual = async (cand: VisualCandidate) => {
    setApplyingId(cand.id);
    setError(null);
    try {
      const res = await fetch('/api/visuals/fetch-dataurl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: cand.url, credit: cand.credit }),
      });
      const data = await readJsonSafe<{ imageDataUrl?: string }>(
        res,
        'Could not load full-resolution image.'
      );
      if (!data.imageDataUrl) {
        throw new Error('Could not load full-resolution image.');
      }

      if (targetItemId === '__tray__') {
        onAddImageToCustomTray(data.imageDataUrl);
      } else {
        onApplyImageToBoardItem(targetItemId, data.imageDataUrl, cand.credit);
      }
      setAppliedId(cand.id);
      window.setTimeout(() => setAppliedId((curr) => (curr === cand.id ? null : curr)), 2200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply image.');
    } finally {
      setApplyingId(null);
    }
  };

  const handleEnhanceEdenPrompt = async () => {
    const seed = edenIdea.trim() || query.trim() || activeProject.title;
    if (!seed || enhancingPrompt) return;
    setEnhancingPrompt(true);
    setError(null);
    try {
      const res = await fetch('/api/eden/enhance-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idea: seed,
          storyContext: `${activeProject.title} — ${activeProject.subtitle}`,
          look: activeProject.look,
          aspectRatio: activeProject.aspectRatio,
        }),
      });
      const data = await readJsonSafe<{ enhancedPrompt?: string }>(res, 'Could not enhance prompt.');
      if (data.enhancedPrompt) setEdenIdea(data.enhancedPrompt);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Prompt enhancement failed.');
    } finally {
      setEnhancingPrompt(false);
    }
  };

  const handleGenerateEdenFree = async (e: React.FormEvent) => {
    e.preventDefault();
    const promptText = edenIdea.trim() || query.trim();
    if (!promptText || generatingEden) return;
    setGeneratingEden(true);
    setError(null);
    setEdenApplied(false);
    try {
      const res = await fetch('/api/eden/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: promptText,
          headline: activeProject.title,
          storyContext: activeProject.subtitle,
          look: activeProject.look,
          aspectRatio: activeProject.aspectRatio,
          autoEnhance: promptText.length < 70,
        }),
      });
      const data = await readJsonSafe<{
        imageDataUrl?: string;
        credit?: string;
        cinematicPrompt?: string;
      }>(res, 'Eden AI free image generation failed.');
      if (!data.imageDataUrl) {
        throw new Error('Eden AI free image generation failed.');
      }
      setEdenPreview({
        imageDataUrl: data.imageDataUrl,
        credit: data.credit || 'Eden AI · OVHcloud SDXL (Free)',
        cinematicPrompt: data.cinematicPrompt || promptText,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Eden AI free generation failed.');
    } finally {
      setGeneratingEden(false);
    }
  };

  const handleApplyEdenPreview = () => {
    if (!edenPreview) return;
    if (targetItemId === '__tray__') {
      onAddImageToCustomTray(edenPreview.imageDataUrl);
    } else {
      onApplyImageToBoardItem(targetItemId, edenPreview.imageDataUrl, edenPreview.credit);
    }
    setEdenApplied(true);
    window.setTimeout(() => setEdenApplied(false), 2200);
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-4 border-b border-white/10">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-zinc-100">
            Eden AI Free Cinema &amp; Real Visual Libraries
          </h2>
          <p className="text-sm text-zinc-400 mt-1">
            Generate bespoke storytelling frames with Eden AI’s free-only SDXL engine or search 100M+ real archival photographs &amp; museum artworks and swap any scene in one click.
          </p>
        </div>

        {/* Target Scene Print Picker */}
        <div className="flex items-center gap-2 shrink-0">
          <label htmlFor="target-scene-print" className="text-xs text-zinc-400 whitespace-nowrap">
            Apply Selection To
          </label>
          <select
            id="target-scene-print"
            value={targetItemId}
            onChange={(e) => setTargetItemId(e.target.value)}
            className="rounded-lg bg-[#111114] border border-white/15 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-amber-400/70"
          >
            {printItems.map((item, idx) => (
              <option key={item.id} value={item.id}>
                Scene Print #{idx + 1}: {(item.label || item.caption || item.id).slice(0, 32)}
              </option>
            ))}
            <option value="__tray__">Add to Custom Photo Tray (for next film)</option>
          </select>
        </div>
      </div>

      {/* Eden AI Free-Only Cinematic Generator */}
      <section className="bg-[#111114] border border-amber-400/20 rounded-xl p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-400" />
              Eden AI Cinematic Visual Generator (Free Only)
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Locked strictly to $0.00 free models ({edenModelLabel}). Describe any scene in English, Malayalam, Hindi, or Tamil—Gemini enhances it for cinematography automatically.
            </p>
          </div>
          {!edenConfigured && (
            <span className="text-[11px] text-amber-300 bg-amber-400/10 border border-amber-400/25 rounded-md px-2.5 py-1">
              Add <code className="font-mono-tabular">EDEN_API_KEY</code> in Settings → Secrets
            </span>
          )}
        </div>

        <form onSubmit={handleGenerateEdenFree} className="flex flex-col gap-3">
          <textarea
            rows={2}
            value={edenIdea}
            onChange={(e) => setEdenIdea(e.target.value)}
            placeholder="Describe a cinematic story frame (e.g., '1963 Thumba fishing village at golden hour, ISRO scientists carrying a rocket nosecone on a bicycle along palm-lined beach, 35mm documentary film still')..."
            className="w-full rounded-lg bg-zinc-950 border border-white/10 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-400/70 resize-none"
          />
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void handleEnhanceEdenPrompt()}
              disabled={enhancingPrompt || generatingEden}
              className="px-3.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-medium text-zinc-200 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {enhancingPrompt ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
              ) : (
                <Wand2 className="w-3.5 h-3.5 text-amber-400" />
              )}
              Enhance Prompt for Cinema
            </button>
            <button
              type="submit"
              disabled={generatingEden || (!edenIdea.trim() && !query.trim())}
              className="px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {generatingEden ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Generating Free Eden Visual...
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  Generate with Eden (Free)
                </>
              )}
            </button>
          </div>
        </form>

        {edenPreview && (
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 pt-2 border-t border-white/8 items-center">
            <div className="sm:col-span-4 aspect-[4/3] rounded-lg overflow-hidden bg-zinc-950 border border-white/10">
              <img
                src={edenPreview.imageDataUrl}
                alt="Generated Eden cinematic frame"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="sm:col-span-8 flex flex-col gap-2.5">
              <div className="text-xs font-medium text-amber-300">{edenPreview.credit}</div>
              <p className="text-xs text-zinc-400 line-clamp-3 leading-relaxed">
                {edenPreview.cinematicPrompt}
              </p>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleApplyEdenPreview}
                  className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                    edenApplied
                      ? 'bg-emerald-500 text-zinc-950'
                      : 'bg-zinc-100 hover:bg-white text-zinc-950'
                  }`}
                >
                  {edenApplied ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Applied to Film
                    </>
                  ) : (
                    <>
                      <ImagePlus className="w-3.5 h-3.5" />
                      {targetItemId === '__tray__' ? 'Add to Photo Tray' : 'Use in Selected Scene'}
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Search & Library Filter Bar */}
      <div className="bg-[#111114] border border-white/10 rounded-xl p-5 flex flex-col gap-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(query, selectedLibrary);
          }}
          className="flex flex-wrap items-center gap-2.5"
        >
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search real historical photos, space missions, Indian heritage, fine art paintings..."
              className="w-full rounded-lg bg-zinc-950 border border-white/10 pl-10 pr-4 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-400/70"
            />
          </div>
          <button
            type="submit"
            disabled={loading || !query.trim()}
            className="px-5 py-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 font-semibold text-sm flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Search Libraries
          </button>
        </form>

        {/* Connected Libraries Filter */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(libraries.length > 0
            ? libraries
            : [{ id: 'all', name: 'All Real Libraries', countLabel: '100M+ visuals' }]
          ).map((lib) => (
            <button
              key={lib.id}
              type="button"
              onClick={() => setSelectedLibrary(lib.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                selectedLibrary === lib.id
                  ? 'bg-zinc-100 text-zinc-950'
                  : 'bg-zinc-950 border border-white/8 text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {lib.name}
            </button>
          ))}
        </div>

        {/* Quick Curated Visual Queries */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-zinc-500 mr-1">Explore:</span>
          {CURATED_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => {
                setQuery(preset);
                void runSearch(preset, selectedLibrary);
              }}
              className="px-2.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-white/8 text-zinc-300 text-[11px] cursor-pointer"
            >
              {preset}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p className="text-xs text-red-400 bg-red-950/40 border border-red-500/20 rounded-lg px-4 py-2.5">
          {error}
        </p>
      )}

      {/* Results Contact Sheet */}
      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="aspect-[4/3] rounded-xl bg-[#111114] border border-white/8 animate-pulse"
            />
          ))}
        </div>
      ) : results.length === 0 ? (
        <div className="bg-[#111114] border border-white/10 rounded-xl p-10 text-center text-sm text-zinc-400">
          No matching photos found for “{query}”. Try a broader English keyword like “Kerala”, “Apollo Moon”, or “Mughal painting”.
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {results.map((cand) => {
            const isApplying = applyingId === cand.id;
            const isApplied = appliedId === cand.id;
            return (
              <div
                key={cand.id}
                className="bg-[#111114] border border-white/10 rounded-xl overflow-hidden flex flex-col group"
              >
                <div className="relative aspect-[4/3] bg-zinc-950 overflow-hidden">
                  <img
                    src={`/api/visuals/proxy?url=${encodeURIComponent(cand.thumbUrl || cand.url)}`}
                    alt={cand.title}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                  />
                  <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/80 to-transparent pointer-events-none" />
                  <div className="absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between text-[11px] text-zinc-200">
                    <span className="uppercase tracking-wide font-mono-tabular text-[10px] text-amber-300">
                      {cand.source}
                    </span>
                    {cand.width && cand.height ? (
                      <span className="font-mono-tabular text-[10px] text-zinc-300">
                        {cand.width}×{cand.height}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="p-3 flex flex-col gap-2.5 flex-1 justify-between">
                  <div className="text-xs text-zinc-200 font-medium line-clamp-2 leading-snug">
                    {cand.title}
                  </div>

                  <button
                    type="button"
                    disabled={isApplying}
                    onClick={() => void handleApplyVisual(cand)}
                    className={`w-full py-1.5 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      isApplied
                        ? 'bg-emerald-500 text-zinc-950'
                        : 'bg-zinc-900 hover:bg-amber-400 hover:text-zinc-950 border border-white/10 text-zinc-100'
                    }`}
                  >
                    {isApplying ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Applying...
                      </>
                    ) : isApplied ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Applied to Film
                      </>
                    ) : (
                      <>
                        <ImagePlus className="w-3.5 h-3.5" />
                        {targetItemId === '__tray__' ? 'Add to Photo Tray' : 'Use in Scene'}
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
