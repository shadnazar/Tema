import React, { useEffect, useState } from 'react';
import { Check, Copy, FileCode, FolderGit2, Loader2 } from 'lucide-react';
import { readJsonSafe } from '../utils/safeFetchJson';

interface RepoFileEntry {
  path: string;
  size: number;
  category: string;
}

export const SkillRepoExplorer: React.FC = () => {
  const [files, setFiles] = useState<RepoFileEntry[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>('');
  const [fileContent, setFileContent] = useState<string>('');
  const [loadingList, setLoadingList] = useState(true);
  const [loadingFile, setLoadingFile] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  useEffect(() => {
    fetch('/api/skill/files')
      .then((r) => readJsonSafe<{ files?: RepoFileEntry[] }>(r))
      .then((data) => {
        const list: RepoFileEntry[] = data.files || [];
        setFiles(list);
        const preferred =
          list.find((f) => f.path.endsWith('SKILL.md')) ||
          list.find((f) => f.path.endsWith('README.md')) ||
          list[0];
        if (preferred) {
          setSelectedPath(preferred.path);
        }
      })
      .catch(() => setFiles([]))
      .finally(() => setLoadingList(false));
  }, []);

  useEffect(() => {
    if (!selectedPath) return;
    setLoadingFile(true);
    fetch(`/api/skill/file?path=${encodeURIComponent(selectedPath)}`)
      .then((r) => readJsonSafe<{ content?: string; error?: string }>(r))
      .then((data) => {
        setFileContent(data.content || data.error || '');
      })
      .catch(() => setFileContent('Could not read file contents.'))
      .finally(() => setLoadingFile(false));
  }, [selectedPath]);

  const cliSnippet = `python3 cinematic-skill/skills/cinematic-film/scripts/new_project.py wright --example
python3 cinematic-skill/skills/cinematic-film/scripts/render.py --project wright --size 1280x720 --out out/draft.mp4`;

  const handleCopyCli = () => {
    navigator.clipboard?.writeText(cliSnippet).then(() => {
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-white/10">
        <div>
          <h2 className="font-display text-xl font-semibold text-zinc-100 flex items-center gap-2.5">
            <FolderGit2 className="w-5 h-5 text-amber-400" />
            Cloned Repository · cinematic-skill
          </h2>
          <p className="text-sm text-zinc-400 mt-1">
            https://github.com/Moh4696/cinematic-skill.git · {files.length} files cloned into workspace
          </p>
        </div>

        <button
          type="button"
          onClick={handleCopyCli}
          className="px-3.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-medium text-zinc-200 flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          {copiedCmd ? <Check className="w-3.5 h-3.5 text-amber-400" /> : <Copy className="w-3.5 h-3.5" />}
          {copiedCmd ? 'Copied CLI Pipeline' : 'Copy Python Render CLI'}
        </button>
      </div>

      {loadingList ? (
        <div className="py-16 flex items-center justify-center text-zinc-400 text-sm gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading cloned repository...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* File tree sidebar */}
          <div className="lg:col-span-4 bg-[#111114] border border-white/10 rounded-xl overflow-hidden max-h-[600px] overflow-y-auto divide-y divide-white/6">
            {files
              .filter((f) => !f.path.endsWith('.webp'))
              .map((file) => {
                const active = file.path === selectedPath;
                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setSelectedPath(file.path)}
                    className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 text-xs transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-400/12 text-amber-300'
                        : 'text-zinc-300 hover:bg-white/[0.03]'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <FileCode className="w-3.5 h-3.5 shrink-0 text-zinc-500" />
                      <span className="truncate font-mono-tabular">
                        {file.path.replace(/^skills\/cinematic-film\//, '')}
                      </span>
                    </span>
                    <span className="text-[11px] text-zinc-500 font-mono-tabular shrink-0">
                      {(file.size / 1024).toFixed(1)} KB
                    </span>
                  </button>
                );
              })}
          </div>

          {/* Code / Markdown inspector */}
          <div className="lg:col-span-8 bg-[#111114] border border-white/10 rounded-xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between text-xs text-zinc-400 font-mono-tabular">
              <span className="truncate">{selectedPath}</span>
              <span className="shrink-0 text-zinc-500">Read-only source</span>
            </div>
            <div className="p-4 overflow-auto max-h-[550px]">
              {loadingFile ? (
                <div className="py-12 flex items-center justify-center text-zinc-500 text-xs gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Reading file...
                </div>
              ) : (
                <pre className="text-xs leading-relaxed text-zinc-300 font-mono whitespace-pre-wrap break-words">
                  {fileContent}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
