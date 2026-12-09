import { app, BrowserWindow, clipboard, ipcMain, dialog, nativeTheme, shell, screen } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { dirname, extname, join } from 'node:path';
import { access, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import Store from 'electron-store';
import { buildMenu } from './menu.js';
import { getPreferences, setPreference } from './preferences.js';
import { getYouTubePreview } from './youtube-preview.js';
import { readImageAsDataUrl } from './images.js';
import { isTabGhostWindow, registerTabTransfers } from './tab-transfer.js';

app.setName('Simple Note');

// A document is written in its plain form only when the target file is a
// Markdown / plain-text / CSV file; everything else (`.snote`, `.ssheet`) gets
// the app's own lossless format. See src/renderer/src/noteFormat.ts and
// src/renderer/src/sheet/sheetFormat.ts. For spreadsheets `markdown` carries
// the CSV text and `snote` the Simple Sheet JSON.
interface NoteContents {
  markdown: string;
  snote: string;
}

function contentForPath(path: string, contents: NoteContents): string {
  const ext = extname(path).toLowerCase();
  return ext === '.md' || ext === '.txt' || ext === '.csv' ? contents.markdown : contents.snote;
}

const NOTE_FILTERS = [
  { name: 'Simple Note', extensions: ['snote'] },
  { name: 'Markdown', extensions: ['md'] },
];

const NOTE_SAVE_AS_FILTERS = [
  { name: 'Simple Note', extensions: ['snote'] },
  { name: 'Markdown', extensions: ['md'] },
  { name: 'PDF', extensions: ['pdf'] },
];

const SHEET_FILTERS = [
  { name: 'Simple Sheet', extensions: ['ssheet'] },
  { name: 'CSV', extensions: ['csv'] },
];

const SHEET_SAVE_AS_FILTERS = [
  { name: 'Simple Sheet', extensions: ['ssheet'] },
  { name: 'CSV', extensions: ['csv'] },
  { name: 'PDF', extensions: ['pdf'] },
];

// Save dialogs offer the formats matching the suggested file's kind.
function filtersFor(name: string | undefined): typeof NOTE_FILTERS {
  return name && /\.(ssheet|csv)$/i.test(name) ? SHEET_FILTERS : NOTE_FILTERS;
}

function saveAsFiltersFor(name: string | undefined): typeof NOTE_FILTERS {
  return name && /\.(ssheet|csv)$/i.test(name) ? SHEET_SAVE_AS_FILTERS : NOTE_SAVE_AS_FILTERS;
}

// Write a file, reporting a failure (read-only folder, missing volume, full
// disk…) to the user instead of rejecting the IPC call, which the renderer
// would otherwise swallow so a failed save looked like nothing happened.
async function writeFileReporting(path: string, data: string | Buffer): Promise<boolean> {
  try {
    if (typeof data === 'string') await writeFile(path, data, 'utf-8');
    else await writeFile(path, data);
    return true;
  } catch (err) {
    console.error('[save] failed:', path, err);
    dialog.showErrorBox(
      '無法儲存檔案',
      `「${path}」寫入失敗：${err instanceof Error ? err.message : String(err)}`
    );
    return false;
  }
}

// `base + ext` if that path is free, otherwise "base 2.ext", "base 3.ext"…
async function freePath(base: string, ext: string): Promise<string> {
  for (let n = 1; ; n += 1) {
    const candidate = n === 1 ? base + ext : `${base} ${n}${ext}`;
    try {
      await access(candidate);
    } catch {
      return candidate;
    }
  }
}

interface WindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
}

const DEFAULT_BOUNDS: WindowBounds = { width: 1024, height: 768 };

const windowStore = new Store<{ bounds: WindowBounds; lastOpenDir?: string }>({
  name: 'window-state',
  defaults: { bounds: DEFAULT_BOUNDS },
});

// True while a Cmd+Q / app.quit() is in progress. Each window's close handler
// always preventDefault()s to run an async dirty-check, which cancels the quit
// sequence. We use this flag to re-issue app.quit() once it's safe to close, so
// the process actually exits instead of lingering as a windowless background
// app (which keeps showing in the Dock / App Switcher).
let isQuitting = false;
let lastActiveWindow: BrowserWindow | null = null;

// Files double-clicked in Finder before the app finished launching. macOS
// delivers them via 'open-file' (argv won't carry the path on GUI launches),
// possibly before app.whenReady — we buffer them and open them as tabs once the
// app is ready.
const coldStartPaths: string[] = [];
// Set once the first window exists. 'open-file' events that land after
// app.isReady() but before that window is created (several files opened at
// once from Finder) still go to coldStartPaths so they share one window.
let initialWindowCreated = false;

// Documents waiting to be loaded into a specific window, keyed by that
// window's webContents id. We can't push the content until the renderer has
// mounted its listeners; it flushes when the renderer sends 'renderer:ready'.
// A Finder open carries only a path (read at delivery time); a tab moved from
// another window carries its serialized content, dirty state and kind.
interface PendingDocument {
  path: string | null;
  content?: string;
  dirty?: boolean;
  kind?: 'editor' | 'sheet';
  fileName?: string;
  frontMatter?: string;
}

const pendingOpenByWebContents = new Map<number, PendingDocument[]>();
const readyWebContents = new Set<number>();
const startupOpenResults = new Map<number, Promise<boolean>>();
const rendererReadyResolvers = new Map<number, () => void>();

function getAppWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed() && !isTabGhostWindow(win));
}

function queueDocumentForWindow(win: BrowserWindow, doc: PendingDocument): void {
  const wcId = win.webContents.id;
  const pending = pendingOpenByWebContents.get(wcId) ?? [];
  pending.push(doc);
  pendingOpenByWebContents.set(wcId, pending);
}

function queuePathForWindow(win: BrowserWindow, path: string): void {
  queueDocumentForWindow(win, { path });
}

async function deliverDocumentToWindow(
  win: BrowserWindow | null,
  doc: PendingDocument
): Promise<boolean> {
  if (!win || win.isDestroyed()) return false;
  let content = doc.content;
  if (content === undefined) {
    if (!doc.path) return false;
    try {
      content = await readFile(doc.path, 'utf-8');
    } catch (err) {
      console.error('Failed to read external file:', doc.path, err);
      return false;
    }
  }
  if (doc.path) {
    win.setRepresentedFilename(doc.path);
    win.setTitle(doc.path.split('/').pop() ?? 'Simple Note');
  }
  win.webContents.send('file:openInTab', {
    path: doc.path,
    content,
    dirty: doc.dirty ?? false,
    kind: doc.kind,
    fileName: doc.fileName,
    frontMatter: doc.frontMatter,
  });
  return true;
}

function deliverPathToWindow(win: BrowserWindow | null, path: string): Promise<boolean> {
  return deliverDocumentToWindow(win, { path });
}

async function flushPendingPaths(win: BrowserWindow | null): Promise<boolean> {
  if (!win || win.isDestroyed()) return false;
  const wcId = win.webContents.id;
  const docs = pendingOpenByWebContents.get(wcId) ?? [];
  pendingOpenByWebContents.delete(wcId);
  let opened = false;
  for (const doc of docs) {
    if (await deliverDocumentToWindow(win, doc)) opened = true;
  }
  return opened;
}

function bringWindowForward(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function openPathInExistingWindow(path: string): void {
  const windows = getAppWindows();
  const lastActive =
    lastActiveWindow && !lastActiveWindow.isDestroyed() ? lastActiveWindow : null;
  const target = BrowserWindow.getFocusedWindow() ?? lastActive ?? windows.at(-1) ?? null;
  if (!target) {
    createWindow(path);
    return;
  }
  bringWindowForward(target);
  if (!readyWebContents.has(target.webContents.id)) {
    queuePathForWindow(target, path);
    return;
  }
  void deliverPathToWindow(target, path);
}

// macOS delivers paths via 'open-file' (and only this — argv won't carry the
// file path on macOS GUI launches). Register inside will-finish-launching so we
// catch the very first event even when launched cold by double-clicking a file.
// Once the app is running, each opened file becomes a new tab in the existing
// window so it never replaces what's already being edited.
app.on('will-finish-launching', () => {
  app.on('open-file', (event, path) => {
    event.preventDefault();
    if (initialWindowCreated) {
      openPathInExistingWindow(path);
    } else {
      coldStartPaths.push(path);
    }
  });
});

// Accept the saved bounds as long as they overlap any connected display at
// all. The previous check rejected perfectly valid bounds whenever the user's
// display setup at restore time differed from save time (e.g. unplugged a
// second monitor) — which silently reset the window to default.
function intersectsAnyDisplay(b: WindowBounds): boolean {
  if (b.x === undefined || b.y === undefined) return false;
  return screen.getAllDisplays().some((d) => {
    const wa = d.workArea;
    const ix = Math.min(b.x! + b.width, wa.x + wa.width) - Math.max(b.x!, wa.x);
    const iy = Math.min(b.y! + b.height, wa.y + wa.height) - Math.max(b.y!, wa.y);
    return ix > 0 && iy > 0;
  });
}

function getRestoredBounds(): WindowBounds {
  const saved = windowStore.get('bounds', DEFAULT_BOUNDS);
  if (intersectsAnyDisplay(saved)) return saved;
  return { width: saved.width, height: saved.height };
}

// Place the first window at its saved bounds; cascade every subsequent window
// down-right from the current one so multiple windows don't stack exactly on
// top of each other.
function getNewWindowBounds(): WindowBounds {
  const ref = BrowserWindow.getFocusedWindow() ?? getAppWindows().at(-1) ?? null;
  if (ref && !ref.isDestroyed()) {
    const b = ref.getNormalBounds();
    const cascaded: WindowBounds = {
      x: (b.x ?? 0) + 30,
      y: (b.y ?? 0) + 30,
      width: b.width,
      height: b.height,
    };
    if (intersectsAnyDisplay(cascaded)) return cascaded;
  }
  return getRestoredBounds();
}

function persistWindowBounds(win: BrowserWindow): void {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized() || win.isFullScreen()) return;
  // On macOS, a zoomed/maximized window keeps its previous size in
  // getNormalBounds(), so persist the actual visible bounds instead.
  windowStore.set('bounds', win.getBounds());
}

function createWindow(
  openPath?: string,
  boundsOverride?: WindowBounds,
  opts?: { deferShow?: boolean }
): BrowserWindow {
  const bounds = boundsOverride ?? getNewWindowBounds();
  const win = new BrowserWindow({
    ...bounds,
    titleBarStyle: 'hiddenInset',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1a1a1a' : '#ffffff',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  const wcId = win.webContents.id;
  if (openPath) queuePathForWindow(win, openPath);

  if (!opts?.deferShow) {
    win.on('ready-to-show', () => {
      win.show();
    });
  }

  win.on('focus', () => {
    lastActiveWindow = win;
  });

  win.on('closed', () => {
    if (lastActiveWindow === win) lastActiveWindow = null;
    pendingOpenByWebContents.delete(wcId);
    readyWebContents.delete(wcId);
    startupOpenResults.delete(wcId);
    rendererReadyResolvers.get(wcId)?.();
    rendererReadyResolvers.delete(wcId);
  });

  let saveTimer: NodeJS.Timeout | null = null;
  const scheduleSave = (): void => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => persistWindowBounds(win), 300);
  };
  win.on('resize', scheduleSave);
  win.on('move', scheduleSave);
  // Synchronous save BEFORE the async dirty-check listener below runs, so the
  // bounds are flushed to disk even if the user cancels close from the dialog.
  win.on('close', () => persistWindowBounds(win));

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // The window only ever shows the app itself. Without this, anything that
  // navigates the page (a file dropped outside a drop target, a plain link)
  // would replace the app and throw away every unsaved tab.
  win.webContents.on('will-navigate', (e, url) => {
    if (url === win.webContents.getURL()) return; // dev-server reload
    e.preventDefault();
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  });

  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'));
  }

  // preventDefault() must run synchronously — once we `await`, the event loop
  // resumes and Electron has already proceeded with the close. Always prevent
  // first, then do the dirty check / dialog asynchronously, and `destroy()`
  // ourselves when it's safe to close.
  let forceClose = false;
  // Close the window for real. During a quit, re-issue app.quit() (our earlier
  // preventDefault cancelled it) so the process exits; otherwise just destroy
  // the window and leave the app running (standard macOS behaviour).
  const proceedClose = (): void => {
    forceClose = true;
    if (isQuitting) {
      app.quit();
    } else {
      win.destroy();
    }
  };
  win.on('close', (e) => {
    if (forceClose) return;
    e.preventDefault();
    void (async () => {
      let dirty = false;
      try {
        // Give the renderer a chance to ask about Markdown-incompatible
        // formatting (and convert those notes to .snote) before the dirty check.
        await win.webContents.executeJavaScript('window.__simpleNote_beforeClose?.() ?? true');
        if (win.isDestroyed()) return;
        dirty = await win.webContents.executeJavaScript('window.__simpleNote_isDirty?.() ?? false');
      } catch (err) {
        // A crashed or unresponsive renderer can't answer; don't leave a window
        // that can never be closed.
        console.error('[close] renderer check failed:', err);
        if (!win.isDestroyed()) proceedClose();
        return;
      }
      if (!dirty) {
        proceedClose();
        return;
      }
      const result = await dialog.showMessageBox(win, {
        type: 'warning',
        buttons: ['儲存', '不儲存', '取消'],
        defaultId: 0,
        cancelId: 2,
        message: '是否要將變更儲存？',
        detail: '若不儲存，所有未儲存的變更會遺失。',
      });
      if (result.response === 0) {
        const saved = await win.webContents
          .executeJavaScript('window.__simpleNote_save?.()')
          .catch(() => false);
        if (saved) {
          proceedClose();
        } else {
          isQuitting = false; // save cancelled / failed — abort any pending quit
        }
      } else if (result.response === 1) {
        proceedClose();
      } else {
        isQuitting = false; // user cancelled — abort any pending quit
      }
    })();
  });

  return win;
}

function sendToFocused(channel: string): void {
  BrowserWindow.getFocusedWindow()?.webContents.send(channel);
}

const openFile = promisify(execFile);
const preparingPrintPreview = new WeakSet<BrowserWindow>();

// Chromium fills the @page margin area with the BrowserWindow's base
// backgroundColor during printToPDF. In dark mode that base is #1a1a1a, which
// turns the PDF margins dark grey/black around the white content box. Force a
// white window background while rendering the PDF and restore afterwards.
async function renderWindowToPdf(win: BrowserWindow): Promise<Buffer> {
  const restoreColor = nativeTheme.shouldUseDarkColors ? '#1a1a1a' : '#ffffff';
  const needsWhite = restoreColor !== '#ffffff';
  if (needsWhite) win.setBackgroundColor('#ffffff');
  try {
    return await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true });
  } finally {
    if (needsWhite && !win.isDestroyed()) {
      win.setBackgroundColor(restoreColor);
    }
  }
}

async function openPrintPreview(win: BrowserWindow): Promise<void> {
  if (preparingPrintPreview.has(win)) return;
  preparingPrintPreview.add(win);
  let directory: string | undefined;

  try {
    // Chromium's macOS print panel does not receive the page count. Paginate
    // first so Preview can show the actual pages and print a selected range.
    const pdf = await renderWindowToPdf(win);
    directory = await mkdtemp(join(app.getPath('temp'), 'simple-note-print-'));
    const path = join(directory, 'Simple Note 列印預覽.pdf');
    await writeFile(path, pdf);
    await openFile('/usr/bin/open', ['-b', 'com.apple.Preview', path]);
  } catch (err) {
    if (directory) {
      await rm(directory, { recursive: true, force: true }).catch((cleanupError) => {
        console.error('[print preview] cleanup failed:', cleanupError);
      });
    }
    console.error('[print preview] failed:', err);
    dialog.showErrorBox('無法開啟列印預覽', String(err instanceof Error ? err.message : err));
  } finally {
    preparingPrintPreview.delete(win);
  }
}

function printFocused(): void {
  const win = BrowserWindow.getFocusedWindow();
  if (!win) return;
  if (process.platform === 'darwin') {
    void openPrintPreview(win);
    return;
  }
  try {
    win.webContents.print({ printBackground: true }, (success, failureReason) => {
      // "Print job canceled" just means the user dismissed the dialog.
      if (!success && failureReason && failureReason !== 'Print job canceled') {
        console.error('[print] failed:', failureReason);
        dialog.showErrorBox('列印失敗', `無法送出列印工作：${failureReason}`);
      }
    });
  } catch (err) {
    console.error('[print] threw:', err);
    dialog.showErrorBox('列印失敗', String(err instanceof Error ? err.message : err));
  }
}

// File → Open…: pick a file and open it as a new TAB in the focused window
// (Obsidian model). With no window open, fall back to spawning a fresh one.
async function openViaDialog(): Promise<void> {
  const focused = BrowserWindow.getFocusedWindow();
  // Since Electron 43 a dialog without defaultPath always starts in Downloads
  // instead of the folder macOS remembered, so remember it ourselves.
  const options = {
    defaultPath: windowStore.get('lastOpenDir'),
    properties: ['openFile' as const],
    filters: [
      {
        name: 'Simple Note / Simple Sheet / Markdown / CSV / Text',
        extensions: ['snote', 'ssheet', 'md', 'csv', 'txt'],
      },
    ],
  };
  const r = focused
    ? await dialog.showOpenDialog(focused, options)
    : await dialog.showOpenDialog(options);
  if (r.canceled || !r.filePaths[0]) return;
  const path = r.filePaths[0];
  windowStore.set('lastOpenDir', dirname(path));
  if (focused && !focused.isDestroyed()) {
    const content = await readFile(path, 'utf-8').catch(() => null);
    if (content !== null) {
      focused.webContents.send('file:openInTab', { path, content });
      return;
    }
  }
  createWindow(path);
}

// File → New: open a fresh tab in the focused window, or a new window if none.
function newTabOrWindow(): void {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !focused.isDestroyed()) {
    focused.webContents.send('menu:new-tab');
  } else {
    createWindow();
  }
}

// Safety net for Cmd+Q / app.quit() paths where a window's close handler may
// race with process exit. Also flags that a quit is underway so close handlers
// re-issue app.quit() after their async dirty-check (see proceedClose).
app.on('before-quit', () => {
  isQuitting = true;
  const ref = BrowserWindow.getFocusedWindow() ?? getAppWindows().at(-1) ?? null;
  if (ref) persistWindowBounds(ref);
});

function imageMimeToExt(mime: string): string {
  switch (mime) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/svg+xml':
      return 'svg';
    default:
      return mime.split('/')[1] ?? 'png';
  }
}

app.whenReady().then(() => {
  registerTabTransfers({
    createDetachedWindow: (doc, bounds) => {
      const win = createWindow(undefined, bounds, { deferShow: true });
      const wcId = win.webContents.id;
      queueDocumentForWindow(win, doc);
      const readyToShow = new Promise<void>((resolve) => {
        win.once('ready-to-show', () => resolve());
      });
      const rendererReady = new Promise<void>((resolve) => {
        rendererReadyResolvers.set(wcId, () => {
          // Give React one tick after receiving file:openInTab to paint the tab.
          setTimeout(resolve, 48);
        });
      });
      const ready = Promise.race([
        Promise.all([readyToShow, rendererReady]).then(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, 1800)),
      ]);
      return { win, ready };
    },
  });
  buildMenu({
    onNew: () => newTabOrWindow(),
    onOpen: () => void openViaDialog(),
    onSave: () => sendToFocused('menu:save'),
    onPrint: () => printFocused(),
    onCommand: (cmd) => BrowserWindow.getFocusedWindow()?.webContents.send('menu:command', cmd),
  });

  ipcMain.handle('prefs:get', () => getPreferences());
  ipcMain.handle('prefs:set', (_e, key: string, value: unknown) => setPreference(key, value));

  // The clipboard module is main-only since Electron 44 (and Promise-based).
  ipcMain.handle('clipboard:readText', () => clipboard.readText());
  ipcMain.handle('clipboard:writeText', (_e, text: string) => clipboard.writeText(String(text)));

  ipcMain.on('sound:playPop', () => {
    if (process.platform !== 'darwin') return;
    const child = spawn('afplay', ['/System/Library/Sounds/Pop.aiff'], { stdio: 'ignore' });
    child.on('error', () => {});
  });

  ipcMain.handle('file:read', async (_e, path: string) => {
    try {
      return { ok: true, content: await readFile(path, 'utf-8') };
    } catch {
      return { ok: false };
    }
  });
  ipcMain.handle('file:readImage', (_e, noteDir: string | null, src: string) =>
    readImageAsDataUrl(noteDir, src)
  );
  // "開啟在新視窗" from a tab's context menu: the renderer hands over the tab's
  // content and closes its own copy, so the tab moves rather than duplicates.
  ipcMain.on('window:moveTab', (_e, doc: PendingDocument) => {
    const win = createWindow();
    queueDocumentForWindow(win, doc);
  });

  // "全部儲存" from a tab's context menu: save every dirty tab in every window,
  // one window at a time so save dialogs for untitled tabs don't overlap.
  ipcMain.handle('window:saveAll', async () => {
    for (const win of getAppWindows()) {
      if (win.isDestroyed()) continue;
      await win.webContents.executeJavaScript('window.__simpleNote_save?.()').catch(() => false);
    }
  });

  ipcMain.on('window:close', (e) => {
    BrowserWindow.fromWebContents(e.sender)?.close();
  });

  ipcMain.handle('youtube:preview', async (_e, videoId: string) => getYouTubePreview(videoId));

  ipcMain.handle(
    'file:save',
    async (e, contents: NoteContents, options: { path: string | null; suggestedName?: string }) => {
      // The renderer is the source of truth for the current file path; main no
      // longer tracks it (with multiple windows there'd be many). Operate on the
      // window that sent the request.
      const win = BrowserWindow.fromWebContents(e.sender);
      let path = options?.path ?? null;
      if (!path) {
        const saveOptions = {
          defaultPath: join(app.getPath('downloads'), options?.suggestedName ?? '未命名筆記.snote'),
          filters: filtersFor(options?.suggestedName),
        };
        const r = win
          ? await dialog.showSaveDialog(win, saveOptions)
          : await dialog.showSaveDialog(saveOptions);
        if (r.canceled || !r.filePath) return { ok: false };
        path = r.filePath;
      }
      if (!(await writeFileReporting(path, contentForPath(path, contents)))) return { ok: false };
      win?.setRepresentedFilename(path);
      win?.setTitle(path.split('/').pop() ?? 'Simple Note');
      win?.setDocumentEdited(false);
      return { ok: true, path };
    }
  );

  // Tab context menu "重新命名": rename the file on disk, keeping its folder and
  // extension. Refuses to overwrite an existing file.
  ipcMain.handle('file:rename', async (_e, path: string, newBase: string) => {
    const target = join(dirname(path), newBase + extname(path));
    if (target === path) return { ok: true, path };
    try {
      await access(target);
      return { ok: false, reason: 'exists' as const };
    } catch {
      // Target is free.
    }
    try {
      await rename(path, target);
      return { ok: true, path: target };
    } catch (err) {
      console.error('[rename] failed:', err);
      return { ok: false, reason: 'failed' as const };
    }
  });

  // "另存新檔": export a copy of the note to an arbitrary location, defaulting to
  // the Downloads folder. Unlike file:save this never rebinds the tab (the
  // renderer keeps its own path), so the window's represented file is untouched.
  // When the user picks PDF, return `{ ok: true, path, format: 'pdf' }` so the
  // renderer can make sure the target tab is visible before calling file:writePdf.
  ipcMain.handle('file:saveAs', async (e, contents: NoteContents, suggestedName?: string) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const name = suggestedName ?? '未命名筆記.snote';
    const saveOptions = {
      defaultPath: join(app.getPath('downloads'), name),
      filters: saveAsFiltersFor(name),
    };
    const r = win
      ? await dialog.showSaveDialog(win, saveOptions)
      : await dialog.showSaveDialog(saveOptions);
    if (r.canceled || !r.filePath) return { ok: false };
    if (extname(r.filePath).toLowerCase() === '.pdf') {
      return { ok: true, path: r.filePath, format: 'pdf' as const };
    }
    if (!(await writeFileReporting(r.filePath, contentForPath(r.filePath, contents)))) {
      return { ok: false };
    }
    return { ok: true, path: r.filePath };
  });

  // "匯出文件": let the user pick a destination and format (Markdown or PDF).
  // Writing happens afterwards via file:writeText or file:writePdf so the
  // renderer can confirm lossy Markdown formatting or activate a background tab
  // before printing to PDF.
  ipcMain.handle(
    'file:chooseExportPath',
    async (e, suggestedName?: string, defaultFormat: 'md' | 'pdf' = 'md') => {
      const win = BrowserWindow.fromWebContents(e.sender);
      const name = suggestedName ?? (defaultFormat === 'pdf' ? '未命名筆記.pdf' : '未命名筆記.md');
      const filters =
        defaultFormat === 'pdf'
          ? [
              { name: 'PDF', extensions: ['pdf'] },
              { name: 'Markdown', extensions: ['md'] },
            ]
          : [
              { name: 'Markdown', extensions: ['md'] },
              { name: 'PDF', extensions: ['pdf'] },
            ];
      const saveOptions = {
        defaultPath: join(app.getPath('downloads'), name),
        filters,
      };
      const r = win
        ? await dialog.showSaveDialog(win, saveOptions)
        : await dialog.showSaveDialog(saveOptions);
      if (r.canceled || !r.filePath) return { ok: false };
      const format = extname(r.filePath).toLowerCase() === '.pdf' ? ('pdf' as const) : ('md' as const);
      return { ok: true, path: r.filePath, format };
    }
  );

  ipcMain.handle('file:writeText', async (_e, path: string, content: string) => {
    if (!(await writeFileReporting(path, content))) return { ok: false };
    return { ok: true, path };
  });

  ipcMain.handle('file:writePdf', async (e, path: string) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win.isDestroyed()) return { ok: false };
    try {
      const pdf = await renderWindowToPdf(win);
      if (!(await writeFileReporting(path, pdf))) return { ok: false };
      return { ok: true, path };
    } catch (err) {
      console.error('[export pdf] failed:', path, err);
      dialog.showErrorBox(
        '無法匯出 PDF',
        `「${path}」產生失敗：${err instanceof Error ? err.message : String(err)}`
      );
      return { ok: false };
    }
  });

  // "匯出成 MD 文件" / "匯出成 CSV 文件": write the plain copy of a `.snote` /
  // `.ssheet` document, defaulting to the Downloads folder. The tab keeps
  // pointing at its own file.
  ipcMain.handle('file:exportMarkdown', async (e, markdown: string, suggestedName?: string) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const name = suggestedName ?? '未命名筆記.md';
    const saveOptions = {
      defaultPath: join(app.getPath('downloads'), name),
      filters: name.toLowerCase().endsWith('.csv')
        ? [{ name: 'CSV', extensions: ['csv'] }]
        : [{ name: 'Markdown', extensions: ['md'] }],
    };
    const r = win
      ? await dialog.showSaveDialog(win, saveOptions)
      : await dialog.showSaveDialog(saveOptions);
    if (r.canceled || !r.filePath) return { ok: false };
    if (!(await writeFileReporting(r.filePath, markdown))) return { ok: false };
    return { ok: true, path: r.filePath };
  });

  // Convert a Markdown note that gained Markdown-incompatible formatting into a
  // `.snote` beside it (a `.csv` sheet with formulas / styling into a
  // `.ssheet`); the original goes to the Trash (recoverable). An unrelated file
  // already using the new name is never overwritten: the copy gets a numbered
  // name instead.
  ipcMain.handle('file:convertToSnote', async (_e, path: string, snote: string) => {
    try {
      const target = /\.csv$/i.test(path)
        ? await freePath(path.replace(/\.csv$/i, ''), '.ssheet')
        : await freePath(path.replace(/\.(md|txt)$/i, ''), '.snote');
      await writeFile(target, snote, 'utf-8');
      if (target !== path) await shell.trashItem(path);
      return { ok: true, path: target };
    } catch (err) {
      console.error('[convert] failed:', err);
      return { ok: false };
    }
  });

  // Ask before losing formatting: on close (offer to convert to .snote) and on
  // Markdown export (the copy will be missing these features).
  ipcMain.handle(
    'file:confirmLossy',
    async (
      e,
      kind: 'convert' | 'export',
      name: string,
      features: string[],
      doc: 'note' | 'sheet' = 'note'
    ) => {
      const win = BrowserWindow.fromWebContents(e.sender);
      const list = features.length > 0 ? features.join('、') : '特殊格式';
      const options =
        kind === 'convert' && doc === 'sheet'
          ? {
              type: 'warning' as const,
              buttons: ['轉存為 .ssheet', '維持 CSV'],
              defaultId: 0,
              cancelId: 1,
              message: `「${name}」含有 CSV 不支援的內容`,
              detail: `此試算表使用了 ${list}，以 CSV 儲存時公式只會留下計算結果，顏色與文字樣式也會遺失。要改存成 Simple Sheet 格式 (.ssheet) 嗎？原本的 .csv 檔會移到垃圾桶。`,
            }
          : kind === 'convert'
          ? {
              type: 'warning' as const,
              buttons: ['轉存為 .snote', '維持 Markdown'],
              defaultId: 0,
              cancelId: 1,
              message: `「${name}」含有 Markdown 不支援的格式`,
              detail: `此文件使用了 ${list}，以 Markdown 儲存會遺失這些內容。要改存成 Simple Note 格式 (.snote) 嗎？原本的 .md 檔會移到垃圾桶。`,
            }
          : {
              type: 'warning' as const,
              buttons: ['繼續匯出', '取消'],
              defaultId: 0,
              cancelId: 1,
              message: `「${name}」含有 Markdown 不支援的格式`,
              detail: `此文件使用了 ${list}，匯出的 .md 檔不會包含這些內容（原始文件不受影響）。`,
            };
      const r = win
        ? await dialog.showMessageBox(win, options)
        : await dialog.showMessageBox(options);
      return r.response === 0;
    }
  );

  // Closing a tab with unsaved changes: 0 = save, 1 = don't save, 2 = cancel.
  ipcMain.handle('file:confirmCloseDirty', async (e, name: string) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const options = {
      type: 'warning' as const,
      buttons: ['儲存', '不儲存', '取消'],
      defaultId: 0,
      cancelId: 2,
      message: `是否要儲存「${name}」的變更？`,
      detail: '若不儲存，這個分頁未儲存的變更會遺失。',
    };
    const r = win
      ? await dialog.showMessageBox(win, options)
      : await dialog.showMessageBox(options);
    return r.response;
  });

  // Save an in-editor image (a data URL) to disk — invoked from the preview
  // lightbox's "另存新檔…" command.
  ipcMain.handle('file:saveImage', async (e, dataUrl: string) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/s.exec(dataUrl);
    if (!m) return { ok: false };
    const ext = imageMimeToExt(m[1]!);
    const saveOptions = {
      defaultPath: `圖片.${ext}`,
      filters: [{ name: 'Image', extensions: [ext] }],
    };
    const r = win
      ? await dialog.showSaveDialog(win, saveOptions)
      : await dialog.showSaveDialog(saveOptions);
    if (r.canceled || !r.filePath) return { ok: false };
    if (!(await writeFileReporting(r.filePath, Buffer.from(m[2]!, 'base64')))) return { ok: false };
    return { ok: true, path: r.filePath };
  });

  ipcMain.on('window:setDirty', (e, dirty: boolean) => {
    BrowserWindow.fromWebContents(e.sender)?.setDocumentEdited(dirty);
  });

  ipcMain.on('window:setTitle', (e, title: string) => {
    BrowserWindow.fromWebContents(e.sender)?.setTitle(title);
  });

  // A window's renderer signals it has mounted listeners; flush the file (if
  // any) that was queued for that specific window.
  ipcMain.handle('renderer:ready', (e) => {
    readyWebContents.add(e.sender.id);
    let result = startupOpenResults.get(e.sender.id);
    if (!result) {
      result = flushPendingPaths(BrowserWindow.fromWebContents(e.sender));
      startupOpenResults.set(e.sender.id, result);
      void result.finally(() => {
        rendererReadyResolvers.get(e.sender.id)?.();
        rendererReadyResolvers.delete(e.sender.id);
      });
    }
    return result;
  });

  // Open files double-clicked before launch as tabs in a single window;
  // otherwise start with a single blank window.
  initialWindowCreated = true;
  if (coldStartPaths.length > 0) {
    const [firstPath, ...restPaths] = coldStartPaths;
    const win = createWindow(firstPath);
    for (const path of restPaths) queuePathForWindow(win, path);
    coldStartPaths.length = 0;
  } else {
    createWindow();
  }

  app.on('activate', () => {
    if (getAppWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
