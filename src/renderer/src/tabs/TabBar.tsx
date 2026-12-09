import { useCallback, useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, Tab, fileNameFromPath } from '../store';
import { getDocumentView } from '../DocumentView';
import { createNewTab, closeTabWithChecks, moveTabToNewWindow } from '../fileActions';
import { isSnotePath, withMarkdownExt, withPdfExt, withSnoteExt } from '../noteFormat';
import { isSsheetPath, withCsvExt, withSsheetExt } from '../sheet/sheetFormat';
import { PopMenu, PopMenuState } from '../ui/PopMenu';
import './tabs.css';

interface TabBarProps {
  paneId: string;
  // The first pane's tab bar sits under the macOS traffic lights.
  clearTrafficLights?: boolean;
  draggingTabId?: string | null;
  tabDragActive?: boolean;
  dropGap?: number | null;
  onTabDragStart?: (tabId: string) => void;
  onTabDragEnd?: () => void;
  onLocalTabDrop?: (tabId: string, clientX: number, clientY: number) => void;
}

const DRAG_THRESHOLD_PX = 5;

// The app's own lossless file name for a tab (.snote note / .ssheet sheet).
function nativeFileName(tab: Tab): string {
  return tab.kind === 'sheet' ? withSsheetExt(tab.fileName) : withSnoteExt(tab.fileName);
}

export function TabBar({
  paneId,
  clearTrafficLights = true,
  draggingTabId,
  tabDragActive = false,
  dropGap = null,
  onTabDragStart,
  onTabDragEnd,
  onLocalTabDrop,
}: TabBarProps): JSX.Element {
  // Shallow-compared: the selector builds a new array each time, which would
  // otherwise re-render every tab bar on any store change.
  const tabs = useStore(
    useShallow((s) => {
      const pane = s.panes.find((p) => p.id === paneId);
      if (!pane) return [];
      return pane.tabIds
        .map((id) => s.tabs.find((t) => t.id === id))
        .filter((t): t is Tab => !!t);
    })
  );
  const activeTabId = useStore(
    (s) => s.panes.find((p) => p.id === paneId)?.activeTabId ?? s.activeTabId
  );
  const setActiveTab = useStore((s) => s.setActiveTab);
  const setActivePane = useStore((s) => s.setActivePane);
  const addTab = useStore((s) => s.addTab);

  const [menu, setMenu] = useState<PopMenuState | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const activeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      activeCleanupRef.current?.();
      activeCleanupRef.current = null;
    };
  }, []);

  // A copy opens as an untitled tab; saving it asks where to put the file.
  const duplicateTab = useCallback(async (tab: Tab) => {
    const content = (await getDocumentView(tab.id)?.buildSnote()) ?? '';
    const id = addTab({ initialMarkdown: content, kind: tab.kind }, paneId);
    useStore.getState().updateTab(id, { restoreDirtyAfterLoad: true });
  }, [addTab, paneId]);

  // Both serializations of a tab's document; the chosen file extension decides
  // which one is written. For a sheet, `markdown` carries the CSV text.
  const contentsOf = useCallback(async (tab: Tab) => {
    const view = getDocumentView(tab.id);
    return {
      markdown: (await view?.buildMarkdown()) ?? '',
      snote: (await view?.buildSnote()) ?? '',
    };
  }, []);

  // Render a specific tab to PDF. Chromium's printToPDF only prints the active
  // pane's visible document, so temporarily activate a background tab and
  // restore the previous selection afterwards.
  const writeTabAsPdf = useCallback(async (tab: Tab, path: string) => {
    const s = useStore.getState();
    const targetPane = s.panes.find((p) => p.tabIds.includes(tab.id));
    const prevActiveTabId = s.activeTabId;
    const prevTargetPaneActiveTabId = targetPane?.activeTabId;
    const switched = s.activeTabId !== tab.id || s.activePaneId !== targetPane?.id;
    if (switched) {
      s.setActiveTab(tab.id);
      await new Promise<void>((resolve) =>
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))
      );
    }
    try {
      await window.api.file.writePdf(path);
    } finally {
      if (switched) {
        const cur = useStore.getState();
        if (prevTargetPaneActiveTabId && prevTargetPaneActiveTabId !== tab.id) {
          cur.setActiveTab(prevTargetPaneActiveTabId);
        }
        if (prevActiveTabId && cur.tabs.some((t) => t.id === prevActiveTabId)) {
          cur.setActiveTab(prevActiveTabId);
        }
      }
    }
  }, []);

  // "另存新檔": export a copy (defaults to the Downloads folder, in the app's own
  // format, Markdown/CSV, or PDF). The tab keeps pointing at its original file.
  const saveAsCopy = useCallback(
    async (tab: Tab) => {
      const r = await window.api.file.saveAs(await contentsOf(tab), nativeFileName(tab));
      if (r.ok && r.format === 'pdf' && r.path) {
        await writeTabAsPdf(tab, r.path);
      }
    },
    [contentsOf, writeTabAsPdf]
  );

  // "匯出文件": export a note as Markdown or PDF (defaults to Downloads).
  // Markdown files default to PDF so the user can export right away, while
  // still allowing Markdown in the format picker. Warns before writing Markdown
  // when the note uses formatting Markdown can't carry.
  const exportDocument = useCallback(
    async (tab: Tab) => {
      const view = getDocumentView(tab.id);
      if (!view) return;
      const alreadyMarkdown = !!tab.filePath && !isSnotePath(tab.filePath);
      const defaultFormat = alreadyMarkdown ? 'pdf' : 'md';
      const suggestedName = alreadyMarkdown ? withPdfExt(tab.fileName) : withMarkdownExt(tab.fileName);
      const picked = await window.api.file.chooseExportPath(suggestedName, defaultFormat);
      if (!picked.ok || !picked.path) return;
      if (picked.format === 'pdf') {
        await writeTabAsPdf(tab, picked.path);
        return;
      }
      const features = view.lossyFeatures();
      if (features.length > 0) {
        const ok = await window.api.file.confirmLossy('export', tab.fileName, features);
        if (!ok) return;
      }
      await window.api.file.writeText(picked.path, await view.buildMarkdown());
    },
    [writeTabAsPdf]
  );

  // "匯出成 CSV 文件": values only (formula results, no colours/styles).
  const exportCsv = useCallback(async (tab: Tab) => {
    const view = getDocumentView(tab.id);
    if (!view) return;
    await window.api.file.exportMarkdown(await view.buildMarkdown(), withCsvExt(tab.fileName));
  }, []);

  // "重新命名": a saved tab renames its file on disk (same folder and
  // extension); an untitled tab only changes its name, which the first save
  // then suggests.
  const commitRename = useCallback(async (tab: Tab, input: string) => {
    setRenamingId(null);
    const ext = tab.filePath?.match(/\.[^./]+$/)?.[0] ?? '';
    let name = input.trim();
    if (ext && name.toLowerCase().endsWith(ext.toLowerCase())) name = name.slice(0, -ext.length).trim();
    // The tab name keeps some extensions (.csv, .txt); compare without it.
    const current =
      ext && tab.fileName.toLowerCase().endsWith(ext.toLowerCase())
        ? tab.fileName.slice(0, -ext.length)
        : tab.fileName;
    if (!name || name === current) return;
    if (/[/:]/.test(name)) {
      window.alert('名稱不能包含「/」或「:」。');
      return;
    }
    const { updateTab } = useStore.getState();
    if (!tab.filePath) {
      updateTab(tab.id, { fileName: name });
      return;
    }
    const r = await window.api.file.rename(tab.filePath, name);
    if (!r.ok || !r.path) {
      window.alert(r.reason === 'exists' ? `同一個資料夾內已有「${name}${ext}」。` : '無法重新命名檔案。');
      return;
    }
    updateTab(tab.id, { filePath: r.path, fileName: fileNameFromPath(r.path, tab.kind) });
  }, []);

  const openContext = useCallback(
    (e: React.MouseEvent, tab: Tab) => {
      e.preventDefault();
      setMenu({
        x: e.clientX,
        y: e.clientY,
        items: [
          { label: '複製分頁', onClick: () => void duplicateTab(tab) },
          { label: '重新命名', onClick: () => setRenamingId(tab.id) },
          { label: '關閉分頁', onClick: () => void closeTabWithChecks(tab.id) },
          { label: '開啟在新視窗', onClick: () => void moveTabToNewWindow(tab.id) },
          { label: '另存新檔…', onClick: () => void saveAsCopy(tab) },
          { label: '全部儲存', onClick: () => void window.api.window.saveAll() },
          tab.kind === 'sheet'
            ? {
                label: '匯出成 CSV 文件…',
                disabled: !!tab.filePath && !isSsheetPath(tab.filePath),
                onClick: () => void exportCsv(tab),
              }
            : {
                label: '匯出文件…',
                onClick: () => void exportDocument(tab),
              },
        ],
      });
    },
    [duplicateTab, saveAsCopy, exportDocument, exportCsv]
  );

  const handleTabPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, tab: Tab) => {
      if (e.button !== 0 || renamingId === tab.id) return;
      if (e.target instanceof Element && e.target.closest('.tab-close, .tab-rename')) return;

      const startX = e.clientX;
      const startY = e.clientY;
      const pointerId = e.pointerId;
      const el = e.currentTarget;
      let started = false;
      let token: string | null = null;
      let rafId: number | null = null;

      const teardown = (): void => {
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
        window.removeEventListener('pointercancel', onCancel, true);
        window.removeEventListener('keydown', onKeyDown, true);
        window.removeEventListener('blur', onCancel);
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (started) {
          try {
            el.releasePointerCapture(pointerId);
          } catch {
            // Capture may already be released.
          }
        }
        activeCleanupRef.current = null;
      };

      const onMove = (ev: PointerEvent): void => {
        if (ev.pointerId !== pointerId) return;
        if (!started) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD_PX) return;
          started = true;
          token = crypto.randomUUID();
          setActiveTab(tab.id);
          onTabDragStart?.(tab.id);
          try {
            el.setPointerCapture(pointerId);
          } catch {
            // ignore
          }
          const rect = el.getBoundingClientRect();
          window.api.window.beginTabDrag({
            token,
            tabId: tab.id,
            title: tab.fileName,
            dirty: tab.dirty,
            width: rect.width,
            height: rect.height,
            offsetX: startX - rect.left,
            offsetY: startY - rect.top,
          });
          return;
        }
        if (rafId !== null || !token) return;
        const currentToken = token;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          window.api.window.updateTabDrag(currentToken);
        });
      };

      const onCancel = (): void => {
        const activeToken = token;
        token = null;
        const wasStarted = started;
        teardown();
        if (wasStarted && activeToken) {
          window.api.window.cancelTabDrag(activeToken);
          onTabDragEnd?.();
        }
      };

      const onKeyDown = (ev: KeyboardEvent): void => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          onCancel();
        }
      };

      const onUp = (ev: PointerEvent): void => {
        if (ev.pointerId !== pointerId) return;
        const activeToken = token;
        token = null;
        const wasStarted = started;
        teardown();
        if (!wasStarted || !activeToken) return;
        onTabDragEnd?.();
        void window.api.window.endTabDrag(activeToken).then((result) => {
          if (result.action === 'local') {
            onLocalTabDrop?.(tab.id, result.clientX, result.clientY);
          }
        });
      };

      activeCleanupRef.current?.();
      activeCleanupRef.current = onCancel;
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onCancel, true);
      window.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('blur', onCancel);
    },
    [onLocalTabDrop, onTabDragEnd, onTabDragStart, renamingId, setActiveTab]
  );

  const showDropLine = dropGap !== null;

  return (
    <div
      className={`tab-bar${clearTrafficLights ? ' clear-traffic-lights' : ''}${tabDragActive ? ' tab-drag-active' : ''}`}
      data-pane-id={paneId}
    >
      <div className="tab-strip">
        {tabs.map((tab, i) => (
          <div className="tab-slot" key={tab.id}>
            {showDropLine && dropGap === i && <div className="tab-drop-line" />}
            <div
              className={`tab${tab.id === activeTabId ? ' active' : ''}${draggingTabId === tab.id ? ' dragging' : ''}`}
              onClick={() => setActiveTab(tab.id)}
              onAuxClick={(e) => {
                if (e.button === 1) void closeTabWithChecks(tab.id);
              }}
              onContextMenu={(e) => openContext(e, tab)}
              onPointerDown={(e) => handleTabPointerDown(e, tab)}
              title={tab.filePath ?? tab.fileName}
            >
              {renamingId === tab.id ? (
                <input
                  className="tab-rename"
                  defaultValue={tab.fileName.replace(/\.csv$/i, '')}
                  aria-label="分頁名稱"
                  autoFocus
                  spellCheck={false}
                  size={Math.max(4, tab.fileName.length + 2)}
                  onFocus={(e) => e.currentTarget.select()}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') {
                      e.currentTarget.value = tab.fileName.replace(/\.csv$/i, '');
                      e.currentTarget.blur();
                    }
                  }}
                  onBlur={(e) => void commitRename(tab, e.currentTarget.value)}
                />
              ) : (
                <span className="tab-name">{tab.fileName}</span>
              )}
              {tab.dirty && <span className="dirty-dot" aria-hidden="true" />}
              <button
                className="tab-close"
                title="關閉分頁"
                onClick={(e) => {
                  e.stopPropagation();
                  void closeTabWithChecks(tab.id);
                }}
              >
                <CloseIcon />
              </button>
            </div>
            {showDropLine && dropGap === tabs.length && i === tabs.length - 1 && (
              <div className="tab-drop-line" />
            )}
          </div>
        ))}
        <button
          className="tab-new"
          title="新分頁"
          onClick={() => {
            setActivePane(paneId);
            createNewTab();
          }}
        >
          <PlusIcon />
        </button>
      </div>
      {menu && <PopMenu state={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

function CloseIcon(): JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}
function PlusIcon(): JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
