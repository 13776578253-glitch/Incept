'use client';

import { roadmapEndpoints } from '@incept/roadmap/endpoints';
import { roadmapRequest } from '@incept/roadmap/react';
import type { RoadmapLocale, RoadmapProject } from '@incept/roadmap/domain';
import { SettingsGroup, SettingsRow } from '@incept/ui';
import { Upload } from 'lucide-react';
import { useId, useRef, useState, type FormEvent } from 'react';

type Surface = 'roadmap' | 'atlas';

const surfaceEnabled = (project: RoadmapProject, surface: Surface) =>
  surface === 'atlas' ? project.atlasEnabled : project.roadmapEnabled;

const controlClass = 'w-full rounded-[var(--radius-md,10px)] border border-[var(--color-border-input)] bg-[var(--color-bg)] px-3 py-2 text-[length:var(--text-sm)] text-[var(--color-text)] focus-visible:outline-2 focus-visible:outline-[var(--color-ring-focus)]';
const buttonClass = 'inline-flex min-h-8 cursor-pointer items-center justify-center gap-1.5 rounded-[var(--radius-md,10px)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-[length:var(--text-xs)] font-medium text-[var(--color-text)] transition-colors hover:bg-[var(--color-row-bg)] focus-visible:outline-2 focus-visible:outline-[var(--color-ring-focus)] disabled:cursor-not-allowed disabled:opacity-50';

export function RoadmapImportSettings({ projects, language, returnTo, onImported }: {
  projects: readonly RoadmapProject[];
  language: RoadmapLocale;
  returnTo?: string | null;
  onImported?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const titleId = useId();
  const [projectKey, setProjectKey] = useState('');
  const [surface, setSurface] = useState<Surface>('roadmap');
  const [file, setFile] = useState<File | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importedCount, setImportedCount] = useState<number | null>(null);
  const [error, setError] = useState('');
  const isZh = language === 'zh';
  const availableProjects = projects.filter((project) => project.roadmapEnabled || project.atlasEnabled);
  const selectedProject = availableProjects.find((project) => project.key === projectKey);
  const importTitle = isZh ? '路线图条目导入' : 'Roadmap entry import';

  function openImport() {
    const [path, query] = returnTo?.split('?', 2) ?? [];
    const fromRoadmap = new URLSearchParams(/^\/(?:zh\/|en\/)?roadmap$/.test(path ?? '') ? query : undefined);
    const preferredSurface = fromRoadmap.get('surface') === 'atlas' ? 'atlas' : 'roadmap';
    const project = availableProjects.find((item) => item.key === fromRoadmap.get('project')) ?? availableProjects[0];
    if (!project) return;
    form.current?.reset();
    setProjectKey(project.key);
    setSurface(surfaceEnabled(project, preferredSurface) ? preferredSurface : project.atlasEnabled ? 'atlas' : 'roadmap');
    setFile(null);
    setImportedCount(null);
    setError('');
    dialog.current?.showModal();
  }

  async function importEntries(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || !selectedProject || !surfaceEnabled(selectedProject, surface) || isImporting) return;
    setIsImporting(true);
    setError('');
    setImportedCount(null);
    try {
      let manifest: unknown;
      try {
        manifest = JSON.parse(await file.text());
      } catch {
        setError(isZh ? '无法读取 JSON，请检查文件格式' : 'Could not read the file as JSON');
        return;
      }
      const query = new URLSearchParams({ projectKey, surface });
      const result = await roadmapRequest<{ entries: unknown[] }>(`${roadmapEndpoints.import}?${query}`, 'POST', manifest);
      setImportedCount(result.entries.length);
      form.current?.reset();
      setFile(null);
      onImported?.();
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : '';
      setError(detail === 'reauthentication_required'
        ? (isZh ? '请先在账户设置验证身份，再重新导入' : 'Verify your identity in Account settings before retrying')
        : detail || (isZh ? '导入失败，请重试' : 'Import failed. Please retry'));
    } finally {
      setIsImporting(false);
    }
  }

  return (
    <>
      <SettingsGroup title={isZh ? '数据导入' : 'Data import'}>
        <SettingsRow
          id="projects-import"
          title={importTitle}
          description={isZh ? '从 JSON 文件批量追加条目到所选项目的路线图或规划图' : 'Append entries from a JSON file to the selected project’s Roadmap or Planning Board'}
          hint={availableProjects.length === 0 ? (isZh ? '请先创建项目' : 'Create a project first') : undefined}
          control={
            <button type="button" aria-haspopup="dialog" onClick={openImport} disabled={availableProjects.length === 0} className={buttonClass}>
              <Upload aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" strokeWidth={1.75} />
              {isZh ? '打开导入' : 'Open import'}
            </button>
          }
        />
      </SettingsGroup>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onCancel={(event) => { if (isImporting) event.preventDefault(); }}
        className="fixed inset-0 m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-[16px] border border-[var(--color-border-subtle)] bg-[var(--color-surface-card)] p-0 text-[var(--color-text)] shadow-[var(--shadow-nav-dropdown)] backdrop:bg-black/40 backdrop:backdrop-blur-[2px]"
      >
        <form ref={form} onSubmit={(event) => void importEntries(event)} className="space-y-4 p-5" aria-busy={isImporting}>
          <h3 id={titleId} className="text-[length:var(--text-lg)] font-semibold">{importTitle}</h3>
          <label className="block space-y-1.5 text-[length:var(--text-sm)]">
            <span>{isZh ? '目标项目' : 'Target project'}</span>
            <select className={controlClass} value={projectKey} disabled={isImporting} onChange={(event) => {
              const project = availableProjects.find((item) => item.key === event.target.value);
              if (!project) return;
              setProjectKey(project.key);
              if (!surfaceEnabled(project, surface)) setSurface(project.atlasEnabled ? 'atlas' : 'roadmap');
              setImportedCount(null);
              setError('');
            }}>
              {availableProjects.map((project) => <option key={project.key} value={project.key}>{project.name[language]}</option>)}
            </select>
          </label>
          <label className="block space-y-1.5 text-[length:var(--text-sm)]">
            <span>{isZh ? '目标看板' : 'Target board'}</span>
            <select className={controlClass} value={surface} disabled={isImporting} onChange={(event) => {
              setSurface(event.target.value === 'atlas' ? 'atlas' : 'roadmap');
              setImportedCount(null);
              setError('');
            }}>
              <option value="roadmap" disabled={!selectedProject?.roadmapEnabled}>{isZh ? '路线图' : 'Roadmap'}</option>
              <option value="atlas" disabled={!selectedProject?.atlasEnabled}>{isZh ? '规划图' : 'Planning Board'}</option>
            </select>
          </label>
          <label className="block space-y-1.5 text-[length:var(--text-sm)]">
            <span>{isZh ? 'JSON 文件' : 'JSON file'}</span>
            <input type="file" accept=".json,application/json" disabled={isImporting} className={`${controlClass} file:mr-2 file:cursor-pointer file:rounded-md file:border-0 file:bg-[var(--color-surface)] file:px-2 file:py-0.5 file:text-[var(--color-text)]`} onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setImportedCount(null);
              setError('');
            }} />
          </label>
          {error ? <p role="alert" className="wrap-break-word text-[length:var(--text-sm)] text-[var(--badge-rose-fg)]">{error}</p> : null}
          {importedCount !== null ? <p role="status" className="text-[length:var(--text-sm)] text-[var(--badge-emerald-fg)]">
            {isZh ? `已追加 ${importedCount} 个条目` : `Entries appended: ${importedCount}`}
          </p> : null}
          <div className="flex justify-end gap-2">
            <button type="button" className={buttonClass} disabled={isImporting} onClick={() => dialog.current?.close()}>{isZh ? '关闭' : 'Close'}</button>
            <button type="submit" className={buttonClass} disabled={!file || !selectedProject || isImporting}>
              {isImporting ? (isZh ? '导入中…' : 'Importing…') : (isZh ? '导入' : 'Import')}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
