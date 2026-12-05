'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  findSimilarEntry,
  type RoadmapEntry,
  type RoadmapEntryPriority,
  type RoadmapEntryType,
  type RoadmapLocale,
  type RoadmapStatus,
} from '../domain';
import { roadmapEndpoints } from '../endpoints';
import type { RoadmapChrome } from './copy';
import { isDraftEntryKey } from './draft';
import { roadmapRequest } from './request';
import {
  formatCalendarDate,
  RoadmapDetailSidebar,
  RoadmapDetailView,
  statusDefaultNames,
  type RoadmapModalTab,
  type RoadmapOpenSelector,
} from './roadmap-detail-view';
import {
  RoadmapEditForm,
  splitBilingualTitle,
  withLocaleFallback,
} from './roadmap-edit-form';

type RoadmapDetailModalProps = {
  entry: RoadmapEntry;
  allEntries: readonly RoadmapEntry[];
  columnLabels: Partial<Record<RoadmapStatus, string>>;
  statusOptions?: readonly RoadmapStatus[];
  locale: RoadmapLocale;
  chrome: RoadmapChrome;
  canEdit: boolean;
  // 新建列（板配置第一列）：只有落在这一列时，右侧浮条才给出「+」新增入口。
  createStatus?: RoadmapStatus;
  undoStatus?: RoadmapStatus;
  advanceStatus?: RoadmapStatus;
  onClose: () => void;
  onSelectEntry: (entry: RoadmapEntry) => void;
  onEntrySaved: (entry: RoadmapEntry) => void;
  onEntryDeleted: (key: string) => void;
};

export function RoadmapDetailModal({
  entry,
  allEntries,
  columnLabels,
  statusOptions,
  locale,
  chrome,
  canEdit,
  createStatus,
  undoStatus,
  advanceStatus,
  onClose,
  onSelectEntry,
  onEntrySaved,
  onEntryDeleted,
}: RoadmapDetailModalProps) {
  const draftEntry = isDraftEntryKey(entry.key);
  const [activeTab, setActiveTab] = useState<RoadmapModalTab>(draftEntry ? 'editor' : 'activity');
  const [mode, setMode] = useState<'view' | 'create'>(draftEntry ? 'create' : 'view');
  const [saveError, setSaveError] = useState<string | null>(null);
  const isCreate = mode === 'create';

  const defaultBilingualTitle =
    entry.title.en === entry.title.zh
      ? entry.title.en
      : `${entry.title.en} / ${entry.title.zh}`;

  const [editedTitle, setEditedTitle] = useState(defaultBilingualTitle);
  const [editedSummary, setEditedSummary] = useState(entry.summary[locale]);
  const [editedDetail, setEditedDetail] = useState(entry.detail?.[locale] ?? '');
  const [savedToast, setSavedToast] = useState(false);

  const [selectedStatus, setSelectedStatus] = useState<RoadmapStatus>(entry.status);
  const [selectedType, setSelectedType] = useState<RoadmapEntryType>(entry.type ?? 'feature');
  const [selectedPriority, setSelectedPriority] = useState<RoadmapEntryPriority>(entry.priority);
  const [openSelector, setOpenSelector] = useState<RoadmapOpenSelector>(null);

  useEffect(() => {
    const nextTitle =
      entry.title.en === entry.title.zh
        ? entry.title.en
        : `${entry.title.en} / ${entry.title.zh}`;
    setMode(draftEntry ? 'create' : 'view');
    setSaveError(null);
    setEditedTitle(nextTitle);
    setEditedSummary(entry.summary[locale]);
    setEditedDetail(entry.detail?.[locale] ?? '');
    setSavedToast(false);
    setSelectedStatus(entry.status);
    setSelectedType(entry.type ?? 'feature');
    setSelectedPriority(entry.priority);
    setOpenSelector(null);
    if (draftEntry) setActiveTab('editor');
  }, [entry, locale, draftEntry]);

  const currentIndex = allEntries.findIndex((item) => item.key === entry.key);
  const prevEntry = currentIndex > 0 ? allEntries[currentIndex - 1] : undefined;
  const nextEntry =
    currentIndex >= 0 && currentIndex < allEntries.length - 1
      ? allEntries[currentIndex + 1]
      : undefined;

  const similarEntry = isCreate ? null : findSimilarEntry(entry, allEntries);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const isEditingField =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;

      if (event.key === 'Escape') {
        if (openSelector) {
          setOpenSelector(null);
          return;
        }
        onClose();
      } else if (!isEditingField && event.key === 'ArrowUp' && prevEntry) {
        event.preventDefault();
        onSelectEntry(prevEntry);
      } else if (!isEditingField && event.key === 'ArrowDown' && nextEntry) {
        event.preventDefault();
        onSelectEntry(nextEntry);
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose, onSelectEntry, prevEntry, nextEntry, openSelector]);

  const similarBilingualTitle = similarEntry
    ? similarEntry.title.en === similarEntry.title.zh
      ? similarEntry.title.en
      : `${similarEntry.title.en} / ${similarEntry.title.zh}`
    : '';

  const effectiveStatusOptions: readonly RoadmapStatus[] =
    statusOptions && statusOptions.length > 0
      ? statusOptions
      : ['reviewing', 'unstarted', 'active', 'completed'];

  function labelForStatus(status: RoadmapStatus) {
    return status === 'completed'
      ? 'Completed'
      : (columnLabels[status] ?? statusDefaultNames[status]);
  }

  const statusLabel = labelForStatus(selectedStatus);
  const isFirstColumn = createStatus
    ? selectedStatus === createStatus
    : selectedStatus === 'reviewing';
  const isDirty =
    editedTitle !== defaultBilingualTitle ||
    editedSummary !== entry.summary[locale] ||
    editedDetail !== (entry.detail?.[locale] ?? '');

  function reportFailure(error: unknown) {
    const message = error instanceof Error ? error.message : '';
    setSaveError(message ? `${chrome.saveFailed} ${message}` : chrome.saveFailed);
  }

  async function handleSave() {
    const title = splitBilingualTitle(editedTitle);
    const summary = withLocaleFallback(
      isCreate ? undefined : entry.summary,
      editedSummary,
      locale,
    );
    const detailBody =
      editedDetail.trim() === ''
        ? isCreate
          ? {}
          : entry.detail
            ? { detail: null }
            : {}
        : { detail: withLocaleFallback(entry.detail, editedDetail, locale) };

    try {
      const saved = isCreate
        ? await roadmapRequest<{ entry: RoadmapEntry }>(roadmapEndpoints.entries, 'POST', {
            roadmapKey: entry.roadmap,
            status: selectedStatus ?? createStatus ?? entry.status,
            type: selectedType,
            priority: selectedPriority,
            title,
            summary,
            ...detailBody,
          })
        : await roadmapRequest<{ entry: RoadmapEntry }>(
            roadmapEndpoints.entry(entry.key),
            'PATCH',
            { title, summary, ...detailBody },
          );

      setMode('view');
      setSaveError(null);
      setSavedToast(true);
      onEntrySaved(saved.entry);
    } catch (error) {
      reportFailure(error);
    }
  }

  async function handleStatusPick(statusOption: RoadmapStatus) {
    const previous = selectedStatus;

    setSelectedStatus(statusOption);
    setOpenSelector(null);
    if (isCreate || statusOption === entry.status) return;

    try {
      const saved = await roadmapRequest<{ entry: RoadmapEntry }>(
        roadmapEndpoints.entry(entry.key),
        'PATCH',
        { status: statusOption },
      );

      onEntrySaved(saved.entry);
      setSaveError(null);
    } catch (error) {
      setSelectedStatus(previous);
      reportFailure(error);
    }
  }

  async function handleTypePick(typeOption: RoadmapEntryType) {
    const previous = selectedType;

    setSelectedType(typeOption);
    setOpenSelector(null);
    if (isCreate) return;

    try {
      const saved = await roadmapRequest<{ entry: RoadmapEntry }>(
        roadmapEndpoints.entry(entry.key),
        'PATCH',
        { type: typeOption },
      );

      onEntrySaved(saved.entry);
      setSaveError(null);
    } catch (error) {
      setSelectedType(previous);
      reportFailure(error);
    }
  }

  async function handlePriorityPick(priorityOption: RoadmapEntryPriority) {
    const previous = selectedPriority;

    setSelectedPriority(priorityOption);
    setOpenSelector(null);
    if (isCreate) return;

    try {
      const saved = await roadmapRequest<{ entry: RoadmapEntry }>(
        roadmapEndpoints.entry(entry.key),
        'PATCH',
        { priority: priorityOption },
      );

      onEntrySaved(saved.entry);
      setSaveError(null);
    } catch (error) {
      setSelectedPriority(previous);
      reportFailure(error);
    }
  }

  async function handleUndo() {
    if (!undoStatus) return;
    await handleStatusPick(undoStatus);
  }

  async function handleAdvance() {
    if (!advanceStatus) return;
    await handleStatusPick(advanceStatus);
  }

  async function handleDelete() {
    if (!window.confirm(chrome.confirmDelete)) return;

    try {
      await roadmapRequest(roadmapEndpoints.entry(entry.key), 'DELETE');
      onEntryDeleted(entry.key);
    } catch (error) {
      reportFailure(error);
    }
  }

  function enterCreateMode() {
    setMode('create');
    setSelectedStatus(createStatus ?? entry.status);
    setEditedTitle('');
    setEditedSummary('');
    setEditedDetail('');
    setSavedToast(false);
    setSaveError(null);
    setActiveTab('editor');
    setOpenSelector(null);
  }

  function handleResetEditor() {
    if (isCreate) {
      setEditedTitle('');
      setEditedSummary('');
      setEditedDetail('');
    } else {
      setEditedTitle(defaultBilingualTitle);
      setEditedSummary(entry.summary[locale]);
      setEditedDetail(entry.detail?.[locale] ?? '');
    }
    setSavedToast(false);
    setSaveError(null);
  }

  const createdDateText = formatCalendarDate(entry.createdAt, locale);
  const updatedDateText = formatCalendarDate(entry.updatedAt, locale);

  const modalNode = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={editedTitle}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          event.preventDefault();
        }
      }}
      onClick={onClose}
      className="fixed inset-0 z-50 flex transform-gpu items-end justify-center overflow-y-auto bg-black/45 p-0 pt-10 backdrop-blur-[3px] will-change-[opacity] sm:items-start sm:px-6 sm:pt-[calc(var(--navbar-height,64px)+28px)] sm:pb-12 dark:bg-black/72"
    >
      <div
        onClick={(event) => {
          event.stopPropagation();
          if (openSelector) {
            setOpenSelector(null);
          }
        }}
        className="relative flex max-h-[calc(100dvh-2.5rem)] w-full max-w-[920px] flex-col overflow-y-auto rounded-t-[18px] rounded-b-none border border-[var(--roadmap-border,var(--color-border))] bg-[var(--roadmap-modal-bg,var(--color-bg))] shadow-[0_24px_64px_rgba(0,0,0,0.38)] sm:max-h-none sm:overflow-visible sm:rounded-[16px] md:flex-row"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--roadmap-divider,var(--color-border))] px-4 py-2.5 lg:absolute lg:-right-11 lg:top-0 lg:flex-col lg:items-center lg:justify-start lg:gap-2 lg:border-0 lg:p-0">
          <div className="flex items-center gap-2 lg:flex-col">
            <div className="flex overflow-hidden rounded-[8px] border border-[var(--roadmap-border,var(--color-border))] bg-[var(--roadmap-modal-bg,var(--color-bg))] shadow-sm lg:flex-col lg:shadow-md">
              <button
                type="button"
                aria-label="Previous entry"
                disabled={!prevEntry}
                onClick={() => prevEntry && onSelectEntry(prevEntry)}
                className="flex size-8 items-center justify-center border-r border-[var(--roadmap-border,var(--color-border))] text-[var(--color-text-muted)] transition-colors hover:bg-[var(--roadmap-lane-bg)] hover:text-[var(--color-text)] disabled:opacity-35 lg:border-r-0 lg:border-b"
              >
                <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                  <path d="M6 3.5 2.5 7.5h7z" />
                </svg>
              </button>
              <button
                type="button"
                aria-label="Next entry"
                disabled={!nextEntry}
                onClick={() => nextEntry && onSelectEntry(nextEntry)}
                className="flex size-8 items-center justify-center text-[var(--color-text-muted)] transition-colors hover:bg-[var(--roadmap-lane-bg)] hover:text-[var(--color-text)] disabled:opacity-35"
              >
                <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                  <path d="M6 8.5 2.5 4.5h7z" />
                </svg>
              </button>
            </div>

            {canEdit && isFirstColumn && !isCreate && (
              <button
                type="button"
                aria-label={`Add ${statusLabel} entry`}
                title={`Add entry to ${statusLabel}`}
                onClick={enterCreateMode}
                className="flex size-8 items-center justify-center rounded-[8px] border border-[var(--roadmap-border,var(--color-border))] bg-[var(--roadmap-modal-bg,var(--color-bg))] text-[var(--color-text-muted)] shadow-sm transition-colors hover:border-[var(--color-accent-border,var(--roadmap-border-hover))] hover:bg-[var(--roadmap-lane-bg)] hover:text-[var(--color-accent)] lg:shadow-md"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 14 14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M7 2.75v8.5M2.75 7h8.5" />
                </svg>
              </button>
            )}
          </div>

          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex size-8 items-center justify-center rounded-[8px] border border-[var(--roadmap-border,var(--color-border))] bg-[var(--roadmap-modal-bg,var(--color-bg))] text-[var(--color-text-muted)] shadow-sm transition-colors hover:bg-[var(--roadmap-lane-bg)] hover:text-[var(--color-text)] lg:-order-1 lg:shadow-md"
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 14 14"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M3.25 3.25 10.75 10.75M10.75 3.25 3.25 10.75" />
            </svg>
          </button>
        </div>

        <RoadmapDetailView
          editedTitle={editedTitle}
          editedSummary={editedSummary}
          editedDetail={editedDetail}
          similarEntry={similarEntry}
          similarBilingualTitle={similarBilingualTitle}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          canEdit={canEdit}
          locale={locale}
          chrome={chrome}
          statusLabel={statusLabel}
          selectedPriority={selectedPriority}
          createdDateText={createdDateText}
          updatedDateText={updatedDateText}
          onSelectEntry={onSelectEntry}
          editorSlot={
            <RoadmapEditForm
              editedTitle={editedTitle}
              editedSummary={editedSummary}
              editedDetail={editedDetail}
              isCreate={isCreate}
              isDirty={isDirty}
              saveError={saveError}
              savedToast={savedToast}
              onTitleChange={(value) => {
                setEditedTitle(value);
                setSavedToast(false);
              }}
              onSummaryChange={(value) => {
                setEditedSummary(value);
                setSavedToast(false);
              }}
              onDetailChange={(value) => {
                setEditedDetail(value);
                setSavedToast(false);
              }}
              onReset={handleResetEditor}
              onPreviewDetails={() => setActiveTab('details')}
              onSave={() => void handleSave()}
            />
          }
        />

        <RoadmapDetailSidebar
          entry={entry}
          locale={locale}
          chrome={chrome}
          canEdit={canEdit}
          isCreate={isCreate}
          isFirstColumn={isFirstColumn}
          effectiveStatusOptions={effectiveStatusOptions}
          labelForStatus={labelForStatus}
          selectedStatus={selectedStatus}
          selectedType={selectedType}
          selectedPriority={selectedPriority}
          openSelector={openSelector}
          onToggleSelector={(selector) =>
            setOpenSelector((prev) => (prev === selector ? null : selector))
          }
          onStatusPick={(status) => void handleStatusPick(status)}
          onTypePick={(type) => void handleTypePick(type)}
          onPriorityPick={(priority) => void handlePriorityPick(priority)}
          createdDateText={createdDateText}
          advanceStatus={advanceStatus}
          undoStatus={undoStatus}
          onAdvance={() => void handleAdvance()}
          onUndo={() => void handleUndo()}
          onDelete={() => void handleDelete()}
        />
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
