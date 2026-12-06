import { app, BrowserWindow, ipcMain, screen } from 'electron';
import type { OpenDocumentPayload, TabDragEndResult, TabDragStartPayload } from '../preload';

export interface DetachedWindowHandle {
  win: BrowserWindow;
  ready: Promise<void>;
}

export interface TabTransferHooks {
  createDetachedWindow: (
    doc: OpenDocumentPayload,
    bounds: Electron.Rectangle
  ) => DetachedWindowHandle;
}

const GHOST_PAD = 24;
const MORPH_DURATION_MS = 240;

const ghostWindows = new WeakSet<BrowserWindow>();

export function isTabGhostWindow(win: BrowserWindow): boolean {
  return ghostWindows.has(win);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildGhostHtml(
  title: string,
  dirty: boolean,
  pillW: number,
  pillH: number,
  pad: number
): string {
  const safeTitle = escapeHtml(title || '未命名');
  const dot = dirty ? '<span class="dirty-dot"></span>' : '';
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  :root {
    --bg: #ffffff;
    --chrome-bg: #f3f3f1;
    --fg: #1a1a1a;
    --hr: rgba(0, 0, 0, 0.08);
    --pill-shadow: 0 8px 24px rgba(0, 0, 0, 0.14), 0 1px 4px rgba(0, 0, 0, 0.08);
    --pill-shadow-detached: 0 14px 36px rgba(0, 0, 0, 0.18), 0 3px 8px rgba(0, 0, 0, 0.10);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #1a1a1a;
      --chrome-bg: #242424;
      --fg: #e8e8e8;
      --hr: rgba(255, 255, 255, 0.1);
      --pill-shadow: 0 10px 28px rgba(0, 0, 0, 0.48), 0 2px 6px rgba(0, 0, 0, 0.3);
      --pill-shadow-detached: 0 16px 40px rgba(0, 0, 0, 0.58), 0 4px 10px rgba(0, 0, 0, 0.35);
    }
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: transparent;
    user-select: none;
    -webkit-user-select: none;
    font-family: -apple-system, BlinkMacSystemFont, 'Helvetica Neue', 'PingFang TC', 'Heiti TC', sans-serif;
  }
  #surface {
    display: none;
    position: fixed;
    inset: 0;
    background: var(--bg);
    border-radius: 10px;
    box-shadow: inset 0 0 0 1px var(--hr);
    overflow: hidden;
    will-change: clip-path, opacity;
  }
  .surface-bar {
    height: 38px;
    background: var(--chrome-bg);
    border-bottom: 1px solid var(--hr);
  }
  #pill {
    position: fixed;
    left: ${pad}px;
    top: ${pad}px;
    width: ${pillW}px;
    height: ${pillH}px;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 12px;
    border-radius: 7px;
    background: var(--bg);
    color: var(--fg);
    font-size: 13px;
    font-weight: 500;
    line-height: 1;
    border: 1px solid var(--hr);
    box-shadow: var(--pill-shadow);
    white-space: nowrap;
    overflow: hidden;
    transition: transform 140ms cubic-bezier(0.16, 1, 0.3, 1), box-shadow 140ms ease;
    will-change: transform, opacity;
  }
  #pill[data-detached="true"] {
    transform: scale(1.03);
    box-shadow: var(--pill-shadow-detached);
  }
  .title {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .dirty-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #2563eb;
    flex: 0 0 auto;
  }
  @media (prefers-color-scheme: dark) {
    .dirty-dot { background: #60a5fa; }
  }
</style>
</head>
<body>
  <div id="surface"><div class="surface-bar"></div></div>
  <div id="pill"><span class="title">${safeTitle}</span>${dot}</div>
  <script>
    window.__setDetached = (detached) => {
      const pill = document.getElementById('pill');
      if (pill) pill.dataset.detached = detached ? 'true' : 'false';
    };
    window.__expand = (relX, relY, pillW, pillH, targetW, targetH) => {
      const pill = document.getElementById('pill');
      const surface = document.getElementById('surface');
      if (!pill || !surface) return;
      let started = false;
      const startMorph = () => {
        if (started) return;
        started = true;
        window.removeEventListener('resize', onResize);
        const left = Math.max(0, Math.min(targetW - pillW, relX));
        const top = Math.max(0, Math.min(targetH - pillH, relY));
        const right = Math.max(0, targetW - (left + pillW));
        const bottom = Math.max(0, targetH - (top + pillH));

        pill.style.transition = 'none';
        pill.style.left = left + 'px';
        pill.style.top = top + 'px';
        pill.style.transform = 'scale(1)';

        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (reduced) {
          surface.style.clipPath = 'inset(0px 0px 0px 0px round 10px)';
          surface.style.opacity = '0';
          surface.style.display = 'block';
          void surface.offsetWidth;
          surface.style.transition = 'opacity 120ms ease-out';
          surface.style.opacity = '1';
          pill.style.transition = 'opacity 100ms ease-out';
          pill.style.opacity = '0';
          return;
        }

        surface.style.display = 'block';
        surface.style.opacity = '1';
        surface.style.clipPath = 'inset(' + top + 'px ' + right + 'px ' + bottom + 'px ' + left + 'px round 7px)';
        void surface.offsetWidth;
        requestAnimationFrame(() => {
          surface.style.transition = 'clip-path ${MORPH_DURATION_MS}ms cubic-bezier(0.16, 1, 0.3, 1)';
          surface.style.clipPath = 'inset(0px 0px 0px 0px round 10px)';
          pill.style.transition = 'opacity 120ms ease-out';
          pill.style.opacity = '0';
        });
      };
      const onResize = () => {
        if (window.innerWidth >= targetW - 4 && window.innerHeight >= targetH - 4) {
          startMorph();
        }
      };
      if (window.innerWidth >= targetW - 4 && window.innerHeight >= targetH - 4) {
        startMorph();
      } else {
        window.addEventListener('resize', onResize);
        setTimeout(startMorph, 48);
      }
    };
    window.__fadeOut = () => {
      document.body.style.transition = 'opacity 80ms ease-out';
      document.body.style.opacity = '0';
    };
  </script>
</body>
</html>`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface ActiveDrag {
  token: string;
  tabId: string;
  source: BrowserWindow;
  pillW: number;
  pillH: number;
  offsetX: number;
  offsetY: number;
  ghost: BrowserWindow | null;
  ghostReady: boolean;
  detached: boolean;
  hoveredWindow: BrowserWindow | null;
}

// Pointer-driven tab drag coordinator. Replaces HTML5 Drag & Drop for tabs so
// macOS never plays its cancel/slide-back animation when a tab is released
// outside every window. Instead, the floating tab pill expands in-place into
// the destination display's workArea.
export function registerTabTransfers(hooks: TabTransferHooks): void {
  let drag: ActiveDrag | null = null;
  const focusOrder: BrowserWindow[] = [];

  const promoteFocus = (win: BrowserWindow): void => {
    if (isTabGhostWindow(win)) return;
    const idx = focusOrder.indexOf(win);
    if (idx !== -1) focusOrder.splice(idx, 1);
    focusOrder.unshift(win);
  };

  const getAppWindows = (): BrowserWindow[] =>
    BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && !isTabGhostWindow(w));

  const broadcastDragState = (active: boolean): void => {
    for (const win of getAppWindows()) {
      win.webContents.send('window:tabDragState', active);
    }
  };

  const clearHover = (win: BrowserWindow | null): void => {
    if (win && !win.isDestroyed()) {
      win.webContents.send('window:tabDragHover', null);
    }
  };

  const destroyGhost = (ghost: BrowserWindow | null): void => {
    if (ghost && !ghost.isDestroyed()) ghost.destroy();
  };

  const cleanupDrag = (keepGhost = false): BrowserWindow | null => {
    const current = drag;
    if (!current) return null;
    drag = null;
    clearHover(current.hoveredWindow);
    broadcastDragState(false);
    if (keepGhost) return current.ghost;
    destroyGhost(current.ghost);
    return null;
  };

  const findWindowAt = (point: Electron.Point): BrowserWindow | null => {
    const seen = new Set<BrowserWindow>();
    const ordered: BrowserWindow[] = [];
    for (const w of focusOrder) {
      if (!w.isDestroyed() && !isTabGhostWindow(w)) {
        seen.add(w);
        ordered.push(w);
      }
    }
    for (const w of getAppWindows()) {
      if (!seen.has(w)) ordered.push(w);
    }
    for (const win of ordered) {
      if (!win.isVisible() || win.isMinimized()) continue;
      const b = win.getBounds();
      if (point.x >= b.x && point.x < b.x + b.width && point.y >= b.y && point.y < b.y + b.height) {
        return win;
      }
    }
    return null;
  };

  const positionGhost = (current: ActiveDrag, point: Electron.Point): void => {
    const ghost = current.ghost;
    if (!ghost || ghost.isDestroyed()) return;
    const width = current.pillW + GHOST_PAD * 2;
    const height = current.pillH + GHOST_PAD * 2;
    ghost.setBounds({
      x: Math.round(point.x - current.offsetX - GHOST_PAD),
      y: Math.round(point.y - current.offsetY - GHOST_PAD),
      width,
      height,
    });
  };

  const updateDragAtCursor = (current: ActiveDrag): void => {
    const point = screen.getCursorScreenPoint();
    positionGhost(current, point);

    const target = findWindowAt(point);
    const detached = target === null;
    if (detached !== current.detached) {
      current.detached = detached;
      if (current.ghost && !current.ghost.isDestroyed() && current.ghostReady) {
        void current.ghost.webContents
          .executeJavaScript(`window.__setDetached?.(${detached ? 'true' : 'false'})`)
          .catch(() => {});
      }
    }

    if (current.hoveredWindow && current.hoveredWindow !== target) {
      clearHover(current.hoveredWindow);
    }
    current.hoveredWindow = target;

    if (target && !target.isDestroyed()) {
      const cb = target.getContentBounds();
      target.webContents.send('window:tabDragHover', {
        token: current.token,
        tabId: current.tabId,
        isSource: target === current.source,
        clientX: point.x - cb.x,
        clientY: point.y - cb.y,
      });
    }
  };

  const dismissGhostSmoothly = async (ghost: BrowserWindow | null): Promise<void> => {
    if (!ghost || ghost.isDestroyed()) return;
    await ghost.webContents.executeJavaScript('window.__fadeOut?.()').catch(() => {});
    await delay(90);
    destroyGhost(ghost);
  };

  app.on('browser-window-created', (_event, win) => {
    if (isTabGhostWindow(win)) return;
    promoteFocus(win);
    win.on('focus', () => promoteFocus(win));
    win.on('closed', () => {
      const idx = focusOrder.indexOf(win);
      if (idx !== -1) focusOrder.splice(idx, 1);
      if (drag?.source === win) cleanupDrag(false);
    });
  });

  ipcMain.on('window:beginTabDrag', (event, payload: TabDragStartPayload) => {
    const source = BrowserWindow.fromWebContents(event.sender);
    if (!source || !payload || typeof payload.token !== 'string' || typeof payload.tabId !== 'string') {
      return;
    }
    cleanupDrag(false);

    const pillW = Math.max(80, Math.min(240, Math.round(payload.width || 140)));
    const pillH = Math.max(24, Math.min(40, Math.round(payload.height || 28)));
    const offsetX = Math.max(0, Math.min(pillW, Math.round(payload.offsetX || pillW / 2)));
    const offsetY = Math.max(0, Math.min(pillH, Math.round(payload.offsetY || pillH / 2)));

    const point = screen.getCursorScreenPoint();
    const ghost = new BrowserWindow({
      x: Math.round(point.x - offsetX - GHOST_PAD),
      y: Math.round(point.y - offsetY - GHOST_PAD),
      width: pillW + GHOST_PAD * 2,
      height: pillH + GHOST_PAD * 2,
      frame: false,
      transparent: true,
      hasShadow: false,
      focusable: false,
      alwaysOnTop: true,
      resizable: true,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      show: false,
      enableLargerThanScreen: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    ghostWindows.add(ghost);
    ghost.setIgnoreMouseEvents(true);
    ghost.setAlwaysOnTop(true, 'screen-saver');
    // skipTransformProcessType: true prevents Electron from turning the app into
    // a macOS UIElement (which hides the Dock icon and drops menu bar ownership).
    ghost.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });

    const current: ActiveDrag = {
      token: payload.token,
      tabId: payload.tabId,
      source,
      pillW,
      pillH,
      offsetX,
      offsetY,
      ghost,
      ghostReady: false,
      detached: false,
      hoveredWindow: null,
    };
    drag = current;
    broadcastDragState(true);

    ghost.webContents.once('did-finish-load', () => {
      if (drag !== current || ghost.isDestroyed()) return;
      current.ghostReady = true;
      positionGhost(current, screen.getCursorScreenPoint());
      ghost.showInactive();
      if (current.detached) {
        void ghost.webContents.executeJavaScript('window.__setDetached?.(true)').catch(() => {});
      }
    });

    const html = buildGhostHtml(payload.title, !!payload.dirty, pillW, pillH, GHOST_PAD);
    void ghost.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

    updateDragAtCursor(current);
  });

  ipcMain.on('window:updateTabDrag', (event, token: string) => {
    if (!drag || drag.token !== token || drag.source.webContents !== event.sender) return;
    updateDragAtCursor(drag);
  });

  ipcMain.on('window:cancelTabDrag', (event, token: string) => {
    if (!drag || drag.token !== token || drag.source.webContents !== event.sender) return;
    cleanupDrag(false);
  });

  ipcMain.handle('window:endTabDrag', async (event, token: string): Promise<TabDragEndResult> => {
    const current = drag;
    if (!current || current.token !== token || current.source.webContents !== event.sender) {
      return { action: 'none' };
    }

    const point = screen.getCursorScreenPoint();
    const target = findWindowAt(point);

    // 1. Released inside the source window: let the renderer handle reorder / split / swap.
    if (target === current.source) {
      cleanupDrag(false);
      const cb = target.getContentBounds();
      return { action: 'local', clientX: point.x - cb.x, clientY: point.y - cb.y };
    }

    // 2. Released over another Simple Note window: merge if over its tab bar.
    if (target && !target.isDestroyed()) {
      cleanupDrag(false);
      const cb = target.getContentBounds();
      const clientX = point.x - cb.x;
      const clientY = point.y - cb.y;
      try {
        const dropTarget: { paneId: string; index: number } | null =
          await target.webContents.executeJavaScript(
            `window.__simpleNote_tabDropTargetAt?.(${clientX}, ${clientY}) ?? null`
          );
        if (!dropTarget) return { action: 'none' };
        if (current.source.isDestroyed()) return { action: 'none' };
        const snapshot: OpenDocumentPayload | null =
          await current.source.webContents.executeJavaScript(
            `window.__simpleNote_snapshotTab?.(${JSON.stringify(current.tabId)}) ?? null`
          );
        if (!snapshot || target.isDestroyed()) return { action: 'none' };
        const received: boolean = await target.webContents.executeJavaScript(
          `window.__simpleNote_receiveTab?.(${JSON.stringify(snapshot)}, ${JSON.stringify(dropTarget.paneId)}, ${dropTarget.index}) ?? false`
        );
        if (!received) return { action: 'none' };
        if (!current.source.isDestroyed()) {
          const finished: { empty: boolean } | null =
            await current.source.webContents.executeJavaScript(
              `window.__simpleNote_finishTabTransfer?.(${JSON.stringify(current.tabId)}, ${JSON.stringify(snapshot)}) ?? null`
            );
          if (!finished) return { action: 'none' };
          if (finished.empty) current.source.close();
        }
        if (!target.isDestroyed()) {
          if (target.isMinimized()) target.restore();
          target.show();
          target.focus();
        }
        return { action: 'merged' };
      } catch (error) {
        console.error('Failed to merge tab between windows:', error);
        return { action: 'none' };
      }
    }

    // 3. Released outside every Simple Note window: expand the floating tab pill
    // in-place to fill the destination display's workArea and become a new window.
    const ghost = cleanupDrag(true);
    const workArea = screen.getDisplayNearestPoint(point).workArea;
    const relX = Math.round(point.x - current.offsetX - workArea.x);
    const relY = Math.round(point.y - current.offsetY - workArea.y);

    // Kick off the GPU-composited expansion immediately so there is zero pause
    // between releasing the mouse and the pill blooming to fill the screen.
    let morphPromise: Promise<void> = Promise.resolve();
    if (ghost && !ghost.isDestroyed() && current.ghostReady) {
      ghost.showInactive();
      await ghost.webContents
        .executeJavaScript(
          `window.__expand?.(${relX}, ${relY}, ${current.pillW}, ${current.pillH}, ${workArea.width}, ${workArea.height})`
        )
        .catch(() => {});
      if (!ghost.isDestroyed()) ghost.setBounds(workArea);
      morphPromise = delay(MORPH_DURATION_MS + 16);
    } else {
      destroyGhost(ghost);
    }

    try {
      if (current.source.isDestroyed()) {
        destroyGhost(ghost);
        return { action: 'none' };
      }
      const detachInfo: { doc: OpenDocumentPayload; isOnlyTab: boolean } | null =
        await current.source.webContents.executeJavaScript(
          `window.__simpleNote_snapshotTabForDetach?.(${JSON.stringify(current.tabId)}) ?? null`
        );
      if (!detachInfo) {
        destroyGhost(ghost);
        return { action: 'none' };
      }

      if (detachInfo.isOnlyTab) {
        // Window has only this tab: move and expand the window itself to workArea.
        await morphPromise;
        if (!current.source.isDestroyed()) {
          current.source.setBounds(workArea);
          if (current.source.isMinimized()) current.source.restore();
          current.source.show();
          current.source.focus();
        }
        await delay(32);
        await dismissGhostSmoothly(ghost);
        return { action: 'detach' };
      }

      // Create the new window at workArea in parallel while the morph animates.
      const { win: newWin, ready } = hooks.createDetachedWindow(detachInfo.doc, workArea);

      // Remove the tab from the source window right away.
      if (!current.source.isDestroyed()) {
        await current.source.webContents
          .executeJavaScript(
            `window.__simpleNote_finishTabTransfer?.(${JSON.stringify(current.tabId)}, ${JSON.stringify(detachInfo.doc)}) ?? null`
          )
          .catch(() => {});
      }

      await Promise.all([morphPromise, ready]);
      if (!newWin.isDestroyed()) {
        newWin.setBounds(workArea);
        newWin.show();
        newWin.focus();
      }
      await delay(32);
      await dismissGhostSmoothly(ghost);
      return { action: 'detach' };
    } catch (error) {
      console.error('Failed to detach tab into new window:', error);
      destroyGhost(ghost);
      return { action: 'none' };
    }
  });
}
