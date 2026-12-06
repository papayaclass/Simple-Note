import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore, useActiveTab, MAX_PANES } from './store';
import { DocumentView, getDocumentView } from './DocumentView';
import { SheetView } from './sheet/SheetView';
import { TabBar } from './tabs/TabBar';
import {
  OPENABLE_FILE_RE,
  openDocumentPayload,
  openFileInTab,
  createNewTab,
  createNewSheet,
  stageTabForPaneMove,
  closeTabWithChecks,
  tabHasUnsavedChanges,
  convertLossyMarkdownTabs,
  snapshotTabForTransfer,
  snapshotTabForDetach,
  receiveTransferredTab,
  finishTabTransfer,
} from './fileActions';
import { PreferencesPanel } from './preferences/Panel';
import { TweaksPanel } from './preferences/TweaksPanel';
import { ImageLightbox } from './ImageLightbox';
import { StatusHud } from './StatusHud';
import { YouTubePreviewHover } from './editor/youtubePreview';
import { reconcileMenuCommands } from './context-menu/commands';
import './preferences/panel.css';

// Matches `.workspace-shell.split .editor-pane { min-width }` in theme.css.
const MIN_PANE_WIDTH = 220;

// What dropping a dragged tab on a pane's content does. The left half of
// another pane swaps the two panes; the right half opens the tab in a new pane
// to the right of it, or swaps when all columns are in use. On the tab's own
// pane, either half splits the tab out to that side. `left`/`width` place the
// preview overlay in workspace coordinates.
interface PaneDrop {
  kind: 'swap' | 'split';
  sourceId: string;
  targetId: string;
  side: 'left' | 'right';
  left: number;
  width: number;
}

function paneDropForPoint(
  workspace: HTMLElement,
  target: EventTarget,
  clientX: number,
  tabId: string
): PaneDrop | null {
  if (!(target instanceof Element) || target.closest('.tab-bar')) return null;
  const paneEl = target.closest<HTMLElement>('.editor-pane');
  const targetId = paneEl?.dataset.paneId;
  if (!paneEl || !targetId || !workspace.contains(paneEl)) return null;
  const { panes } = useStore.getState();
  const source = panes.find((p) => p.tabIds.includes(tabId));
  if (!source) return null;
  const rect = paneEl.getBoundingClientRect();
  const x = rect.left - workspace.getBoundingClientRect().left;
  const side = clientX < rect.left + rect.width / 2 ? 'left' : 'right';
  const half = { left: side === 'left' ? x : x + rect.width / 2, width: rect.width / 2 };
  const full = { left: x, width: rect.width };
  const canSplit = panes.length < MAX_PANES;
  if (source.id === targetId) {
    if (!canSplit || source.tabIds.length <= 1) return null;
    return { kind: 'split', sourceId: source.id, targetId, side, ...half };
  }
  if (side === 'right' && canSplit) {
    return { kind: 'split', sourceId: source.id, targetId, side, ...half };
  }
  return { kind: 'swap', sourceId: source.id, targetId, side, ...full };
}

const samePaneDrop = (a: PaneDrop | null, b: PaneDrop | null) =>
  a === b ||
  (!!a && !!b && a.kind === b.kind && a.targetId === b.targetId && a.side === b.side &&
    a.left === b.left && a.width === b.width);

function tabDropTargetAt(clientX: number, clientY: number): { paneId: string; index: number } | null {
  const el = document.elementFromPoint(clientX, clientY);
  const bar = el?.closest<HTMLElement>('.tab-bar');
  const paneId = bar?.dataset.paneId;
  if (!bar || !paneId) return null;
  const tabEls = bar.querySelectorAll<HTMLElement>('.tab');
  for (let i = 0; i < tabEls.length; i += 1) {
    const rect = tabEls[i].getBoundingClientRect();
    if (clientX < rect.left + rect.width / 2) return { paneId, index: i };
  }
  return { paneId, index: tabEls.length };
}

export function App(): JSX.Element {
  const tabs = useStore((s) => s.tabs);
  const panes = useStore((s) => s.panes);
  const activePaneId = useStore((s) => s.activePaneId);
  const activeTab = useActiveTab();
  const resizePanes = useStore((s) => s.resizePanes);
  const setActiveTab = useStore((s) => s.setActiveTab);
  const splitTabBesidePane = useStore((s) => s.splitTabBesidePane);
  const swapPaneTabs = useStore((s) => s.swapPaneTabs);
  const preferences = useStore((s) => s.preferences);
  const setPreferences = useStore((s) => s.setPreferences);
  const setPrefsOpen = useStore((s) => s.setPrefsPanelOpen);
  const wordCountPopover = useStore((s) => s.wordCountPopover);
  const setWordCountPopover = useStore((s) => s.setWordCountPopover);
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const [tabDragActive, setTabDragActive] = useState(false);
  const [tabDropTarget, setTabDropTarget] = useState<{ paneId: string; index: number } | null>(null);
  const [splitDrop, setSplitDrop] = useState<PaneDrop | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const startupInitialized = useRef(false);

  const tabById = useMemo(() => new Map(tabs.map((tab) => [tab.id, tab])), [tabs]);

  const handleLocalTabDrop = useCallback(
    (tabId: string, clientX: number, clientY: number) => {
      const target = tabDropTargetAt(clientX, clientY);
      if (target) {
        void (async () => {
          const s = useStore.getState();
          if (!s.tabs.some((t) => t.id === tabId)) return;
          const source = s.panes.find((p) => p.tabIds.includes(tabId));
          if (source?.id !== target.paneId) await stageTabForPaneMove(tabId);
          useStore.getState().moveTabToPane(tabId, target.paneId, target.index);
        })();
        return;
      }
      const workspace = workspaceRef.current;
      const el = document.elementFromPoint(clientX, clientY);
      if (!workspace || !el) return;
      const drop = paneDropForPoint(workspace, el, clientX, tabId);
      if (!drop) return;
      if (drop.kind === 'swap') {
        swapPaneTabs(drop.sourceId, drop.targetId);
      } else {
        void (async () => {
          await stageTabForPaneMove(tabId);
          splitTabBesidePane(tabId, drop.targetId, drop.side);
        })();
      }
    },
    [splitTabBesidePane, swapPaneTabs]
  );

  // Dragging a divider trades width between the two panes it separates; the
  // other pane (in a three-column split) keeps its size.
  const handleSplitDividerPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, leftId: string, rightId: string) => {
      if (e.button !== 0) return;
      const workspace = workspaceRef.current;
      const divider = e.currentTarget;
      const leftEl = divider.previousElementSibling;
      const rightEl = divider.nextElementSibling;
      if (!workspace || !leftEl || !rightEl) return;
      const panesNow = useStore.getState().panes;
      const leftPane = panesNow.find((p) => p.id === leftId);
      const rightPane = panesNow.find((p) => p.id === rightId);
      if (!leftPane || !rightPane) return;
      e.preventDefault();
      e.stopPropagation();
      const start = leftEl.getBoundingClientRect().left;
      const total = rightEl.getBoundingClientRect().right - start;
      const sizeSum = leftPane.size + rightPane.size;
      if (total <= MIN_PANE_WIDTH * 2) return;
      divider.setPointerCapture(e.pointerId);
      workspace.classList.add('resizing-split');
      document.body.style.cursor = 'col-resize';

      const onMove = (ev: PointerEvent): void => {
        const leftPx = Math.min(total - MIN_PANE_WIDTH, Math.max(MIN_PANE_WIDTH, ev.clientX - start));
        const frac = leftPx / total;
        resizePanes(leftId, sizeSum * frac, rightId, sizeSum * (1 - frac));
      };
      const onUp = (): void => {
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
        workspace.classList.remove('resizing-split');
        document.body.style.cursor = '';
        try {
          divider.releasePointerCapture(e.pointerId);
        } catch {
          // ignore — capture may already be released
        }
      };
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
    },
    [resizePanes]
  );

  const activatePane = useCallback(
    (paneId: string) => {
      const pane = useStore.getState().panes.find((p) => p.id === paneId);
      if (pane) setActiveTab(pane.activeTabId);
    },
    [setActiveTab]
  );

  // Apply CSS variables from preferences.
  useEffect(() => {
    const r = document.documentElement.style;
    r.setProperty('--page-width', `${preferences.pageWidth}px`);
    r.setProperty('--line-height', `${preferences.lineHeight}`);
    r.setProperty('--paragraph-spacing', `${preferences.paragraphSpacing}px`);
    r.setProperty('--list-marker-gap', `${preferences.listMarkerGap}px`);
    r.setProperty('--top-padding', `${preferences.topPadding}px`);
    r.setProperty('--heading-1-size', `${preferences.heading1Scale}em`);
    r.setProperty('--heading-2-size', `${preferences.heading2Scale}em`);
    r.setProperty('--heading-3-size', `${preferences.heading3Scale}em`);
    r.setProperty('--side-menu-block-height', `${preferences.lineHeight}em`);
    r.setProperty('--side-menu-heading-1-height', `${preferences.heading1Scale * 1.25}em`);
    r.setProperty('--side-menu-heading-2-height', `${preferences.heading2Scale * 1.3}em`);
    r.setProperty('--side-menu-heading-3-height', `${preferences.heading3Scale * 1.35}em`);
    document.documentElement.setAttribute('data-code-wrap', preferences.codeWrap ? 'true' : 'false');
  }, [preferences]);

  // Preferences are restored before mount; normalize the command list, then
  // tell main this window is ready for any queued Finder opens. Without one the
  // window keeps its starter tab: a blank, unsaved note.
  useEffect(() => {
    // StrictMode remounts effects; initialization must only run once per window.
    if (startupInitialized.current) return;
    startupInitialized.current = true;
    (async () => {
      const stored = useStore.getState().preferences;
      const menuCommands = reconcileMenuCommands(stored.menuCommands);
      const menuCommandsChanged =
        JSON.stringify(menuCommands) !== JSON.stringify(stored.menuCommands ?? []);
      setPreferences({ ...stored, menuCommands });
      // Persist registry additions immediately so they become real rows in the
      // customizable preferences list, not temporary context-menu-only items.
      if (menuCommandsChanged) await window.api.prefs.set('menuCommands', menuCommands);
      await window.api.notifyReady();
    })();
  }, [setPreferences]);

  // Keep the OS window title / edited-dot in sync with the active tab.
  useEffect(() => {
    window.api.window.setDirty(activeTab.dirty);
    window.api.window.setTitle(activeTab.fileName);
  }, [activeTab.dirty, activeTab.fileName]);

  // Expose dirty/save for native close confirmation, across all tabs.
  useEffect(() => {
    // Runs before main's dirty check: offers to convert any Markdown note that
    // picked up formatting Markdown can't store.
    window.__simpleNote_beforeClose = async () => {
      await convertLossyMarkdownTabs();
      return true;
    };
    window.__simpleNote_isDirty = () =>
      useStore.getState().tabs.some(tabHasUnsavedChanges);
    window.__simpleNote_save = async () => {
      let allOk = true;
      for (const t of useStore.getState().tabs) {
        if (tabHasUnsavedChanges(t)) {
          const ok = await getDocumentView(t.id)?.save();
          if (!ok) allOk = false;
        }
      }
      // file:save retitles the window after whichever tab it wrote; put the
      // active tab's title back.
      const s = useStore.getState();
      const active = s.tabs.find((t) => t.id === s.activeTabId);
      if (active) {
        window.api.window.setTitle(active.fileName);
        window.api.window.setDirty(active.dirty);
      }
      return allOk;
    };
    return () => {
      delete window.__simpleNote_beforeClose;
      delete window.__simpleNote_isDirty;
      delete window.__simpleNote_save;
    };
  });

  // Documents pushed in by main (Finder open / File → Open / a tab moved from
  // another window) open as tabs.
  useEffect(() => {
    return window.api.onOpenInTab((doc) => void openDocumentPayload(doc));
  }, []);

  // Files dragged in from Finder and dropped anywhere the editor doesn't handle
  // them itself (tab bar, a spreadsheet, the page margins): open the documents
  // as tabs. Always cancelling the default also keeps Chromium from navigating
  // the window to the dropped file.
  useEffect(() => {
    const carriesFiles = (e: DragEvent): boolean =>
      !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
    const onDragOver = (e: DragEvent): void => {
      if (carriesFiles(e)) e.preventDefault();
    };
    const onDrop = (e: DragEvent): void => {
      if (!e.isTrusted || !carriesFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      for (const file of Array.from(e.dataTransfer!.files)) {
        let path = '';
        try {
          path = window.api.file.getPathForFile(file);
        } catch {
          // Not a file on disk.
        }
        if (path && OPENABLE_FILE_RE.test(path)) void openFileInTab(path, undefined, { autoFocus: true });
      }
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  useEffect(() => {
    window.__simpleNote_snapshotTab = snapshotTabForTransfer;
    window.__simpleNote_snapshotTabForDetach = snapshotTabForDetach;
    window.__simpleNote_tabDropTargetAt = tabDropTargetAt;
    window.__simpleNote_receiveTab = receiveTransferredTab;
    window.__simpleNote_finishTabTransfer = finishTabTransfer;
    const offState = window.api.onTabDragState(setTabDragActive);
    const offHover = window.api.onTabDragHover((info) => {
      if (!info) {
        setTabDropTarget(null);
        setSplitDrop(null);
        return;
      }
      const target = tabDropTargetAt(info.clientX, info.clientY);
      if (target) {
        setTabDropTarget((prev) =>
          prev && prev.paneId === target.paneId && prev.index === target.index ? prev : target
        );
        setSplitDrop(null);
        return;
      }
      setTabDropTarget(null);
      const workspace = workspaceRef.current;
      if (info.isSource && workspace) {
        const el = document.elementFromPoint(info.clientX, info.clientY);
        const drop = el ? paneDropForPoint(workspace, el, info.clientX, info.tabId) : null;
        setSplitDrop((prev) => (samePaneDrop(prev, drop) ? prev : drop));
      } else {
        setSplitDrop(null);
      }
    });
    return () => {
      offState();
      offHover();
      delete window.__simpleNote_snapshotTab;
      delete window.__simpleNote_snapshotTabForDetach;
      delete window.__simpleNote_tabDropTargetAt;
      delete window.__simpleNote_receiveTab;
      delete window.__simpleNote_finishTabTransfer;
    };
  }, []);

  // Wire menu commands.
  useEffect(() => {
    const off = window.api.onMenu((cmd) => {
      const s = useStore.getState();
      const id = s.activeTabId;
      switch (cmd) {
        case 'save':
          void getDocumentView(id)?.save();
          break;
        case 'new-tab':
          createNewTab();
          break;
        case 'new-sheet':
          createNewSheet();
          break;
        case 'close-tab-or-window':
          if (s.tabs.length > 1) void closeTabWithChecks(id);
          else window.api.window.close();
          break;
        case 'preferences':
          setPrefsOpen(true);
          break;
        case 'tweaks': {
          s.setTweaksPanelOpen(!s.tweaksPanelOpen);
          break;
        }
        case 'find':
          getDocumentView(id)?.openFind(false);
          break;
        case 'find-replace':
          getDocumentView(id)?.openFind(true);
          break;
        case 'find-next':
          getDocumentView(id)?.findNext();
          break;
        case 'find-prev':
          getDocumentView(id)?.findPrev();
          break;
        case 'paste-plain':
          getDocumentView(id)?.pastePlainText();
          break;
        case 'remove-paragraph-breaks':
          getDocumentView(id)?.removeParagraphBreaks();
          break;
        case 's2t':
        case 'half2full':
        case 'clear-format':
        case 'word-count':
          window.dispatchEvent(new CustomEvent('simple-note:command', { detail: cmd }));
          break;
      }
    });
    return off;
  }, [setPrefsOpen]);

  return (
    <div className="window-root">
      <div className="main-area">
        <div
          className={`workspace-shell${panes.length > 1 ? ' split' : ''}`}
          ref={workspaceRef}
        >
          {panes.map((pane, index) => (
            <Fragment key={pane.id}>
              {index > 0 && (
                <div
                  className="split-divider"
                  role="separator"
                  aria-orientation="vertical"
                  onPointerDown={(e) =>
                    handleSplitDividerPointerDown(e, panes[index - 1].id, pane.id)
                  }
                />
              )}
              <section
                className={`editor-pane${pane.id === activePaneId ? ' active-pane' : ''}`}
                data-pane-id={pane.id}
                style={
                  panes.length > 1
                    ? { flexGrow: pane.size, flexBasis: 0 }
                    : undefined
                }
              >
                <TabBar
                  paneId={pane.id}
                  clearTrafficLights={index === 0}
                  draggingTabId={draggedTabId}
                  tabDragActive={tabDragActive}
                  dropGap={tabDropTarget?.paneId === pane.id ? tabDropTarget.index : null}
                  onTabDragStart={(tabId) => setDraggedTabId(tabId)}
                  onTabDragEnd={() => {
                    setDraggedTabId(null);
                    setTabDropTarget(null);
                    setSplitDrop(null);
                  }}
                  onLocalTabDrop={handleLocalTabDrop}
                />
                <div
                  className="tab-content"
                  onPointerDownCapture={() => activatePane(pane.id)}
                  onFocusCapture={() => activatePane(pane.id)}
                >
                  {pane.tabIds.map((tabId) => {
                    const t = tabById.get(tabId);
                    if (!t) return null;
                    return t.kind === 'sheet' ? (
                      <SheetView key={t.id} tabId={t.id} active={t.id === pane.activeTabId} />
                    ) : (
                      <DocumentView key={t.id} tabId={t.id} active={t.id === pane.activeTabId} />
                    );
                  })}
                </div>
              </section>
            </Fragment>
          ))}
          {splitDrop && (
            <div
              className="split-drop-overlay"
              style={{ left: splitDrop.left + 6, width: Math.max(0, splitDrop.width - 12) }}
            />
          )}
        </div>
      </div>

      <PreferencesPanel />
      <TweaksPanel />
      <ImageLightbox />
      <StatusHud />
      <YouTubePreviewHover />
      {wordCountPopover && (
        <div className="word-count-popover">
          <div className="word-count-row">
            <span>字元數</span>
            <span>{wordCountPopover.chars}</span>
          </div>
          <div className="word-count-row">
            <span>不含空白</span>
            <span>{wordCountPopover.charsNoSpace}</span>
          </div>
          <div className="word-count-row">
            <span>中文字</span>
            <span>{wordCountPopover.chinese}</span>
          </div>
          <div className="word-count-row">
            <span>英文字 (words)</span>
            <span>{wordCountPopover.count}</span>
          </div>
          <button className="word-count-close" onClick={() => setWordCountPopover(null)}>
            完成
          </button>
        </div>
      )}
    </div>
  );
}
