# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

每次發布與本機安裝的詳細紀錄在 PROGRESS.md，只在修改某功能前想知道過去的改法、同一問題再次出現，或使用者問到某次發布細節時，用 rg 搜尋相關段落，不要整份讀完。

**專案概述**

Simple Note 是一款 macOS 為主的極簡 Block 式筆記桌面應用，採用 Electron + Vite + React + TypeScript 建置，編輯器核心使用 BlockNote (TipTap / ProseMirror)。筆記**預設以 App 專用的 `.snote` 格式儲存**（BlockNote block tree 的 JSON，完整保留紅字、Toggle 與圖片）；`.md` 檔仍可直接開啟並以 Markdown 儲存，但 Markdown 不支援的標記會在存檔時被捨棄。另外內建簡易試算表，可開啟 `.csv` 與 App 專用的 `.ssheet`（見「試算表」一節）。介面語言為繁體中文。

**常用指令**

- `npm run dev`：以 `electron-vite dev` 啟動開發模式（含 HMR），同時跑 main / preload / renderer。
- `npm run build`：使用 `electron-vite build`，輸出 production bundle 到 `out/`。
- `npm start`：執行 `electron-vite preview`，預覽已 build 的版本。
- `npm run pack`：build 後以 `electron-builder --dir` 產生 App 目錄，預設可能自動使用鑰匙圈憑證簽章。需要不簽章的測試版時，明確使用 `CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --dir --mac --arm64 -c.mac.identity=null`。
- `npm run dist`：build 後以 `electron-builder` 產生可散布的安裝檔，輸出到 `dist/`electron-builder 會自動用鑰匙圈裡的 Developer ID 憑證簽章（含 hardened runtime 與時間戳記），但 `notarize` 設為 `false`，發布時要另外把 `dist/mac-universal/Simple Note.app` 壓成 zip 用 `notarytool` 公證再 `stapler staple`。第一次打包需要下載 x64 與 arm64 兩份 Electron（各約 100 MB），會花好幾分鐘。
- `npm run icons`：從根目錄的 `Simple Note.png` 產生 `build/icons/` 內所有平台圖示。`build/icons/` 不在 git 裡，在 worktree 內打包前要先從主 checkout 複製過來（或執行 `npm run icons`），否則 electron-builder 找不到 `icon.icns` 而失敗。
- 建置用的 App 圖示來源是專案根目錄的 `Simple Note.png`。更換該檔後執行 `npm run icons`；App 與其他文件關聯使用 `build/icons/icon.icns`；`.snote` 文件獨立使用已納入版控的 `build/document.icns`（macOS 一般白紙文件圖示），不要刪除其 `fileAssociations.icon` 設定，否則 electron-builder 會自動沿用 App 圖示，發布前需比對打包後資源，避免沿用舊圖示。
- 指定 electron-builder 的 `CSC_NAME` 時使用 `Mu-Hua Wang (7Y3SNMCD34)`，不要加上 `Developer ID Application:` 前綴，否則 builder 會拒絕。正式 App 公證並 staple 後，需重新製作最終 DMG，確保其中包含已附票證的 App；DMG 先以 `hdiutil verify` 驗證，再簽章、公證與 staple。
- 正式 Universal App 可用 `npm run build` 後接 `CSC_NAME='Mu-Hua Wang (7Y3SNMCD34)' npx electron-builder --dir --mac --universal` 產生，再以 `PapayaNotary` 分別公證 App 與最終 DMG。安裝時先完整移除或移走舊的 `/Applications/Simple Note.app` 再以 `ditto` 複製，並驗證安裝版與 DMG 內的 App 都通過 `codesign --verify --deep --strict`、`stapler validate` 與 Gatekeeper。DMG 簽章後不要再執行 `hdiutil verify`。
- Electron 版本為 45（搭配 electron-vite 6、Vite 8、electron-builder 26），最低系統需求 macOS 13。Electron 42 起套件不再於安裝時自動下載執行檔，`package.json` 的 `postinstall` 會執行 `install-electron` 補上；`npm run dev` 出現 `Electron uninstall` 錯誤時手動執行 `npx install-electron` 即可。electron-builder 打包時會自行下載對應版本，不受影響。
- 目前沒有測試框架、ESLint 或 Prettier 設定。`electron-vite build` 只負責轉譯與打包，不會執行 TypeScript 型別檢查；驗證或發布前需另行執行 `npx tsc --noEmit -p tsconfig.web.json` 與 `npx tsc --noEmit -p tsconfig.node.json`。

**進程架構**

整體分為三個 Electron 進程，分別有獨立的 tsconfig 與 Vite 入口（見 `electron.vite.config.ts`）：

- `src/main/`（Node 端，編譯到 `out/main/`）：建立 BrowserWindow、註冊應用選單、處理檔案 IO、偏好設定，以及視窗大小／位置的持久化（用 `electron-store`，並驗證還原後仍在連接的顯示器內）。
- `src/preload/index.ts`（編譯到 `out/preload/`）：唯一允許跨進程的橋接層。透過 `contextBridge.exposeInMainWorld('api', ...)` 把白名單 IPC 包成型別化的 `SimpleNoteAPI`。**新增任何 main 端能力時，要在 preload 的 `SimpleNoteAPI` 介面與 `api` 實作同時加上，否則 renderer 無法存取。** Renderer 的型別直接從 preload 匯入（`src/renderer/src/types.d.ts` 只 `import type { SimpleNoteAPI }`，外加 `window.__simpleNote_*` 幾個全域函式的宣告），不需要另外維護一份型別。
- `src/renderer/`（React，編譯到 `out/renderer/`）：UI 與編輯器。使用 alias `@renderer/*` 指向 `src/renderer/`。
- `sandbox: false`、`contextIsolation: true`、`nodeIntegration: false`。Renderer 嚴禁直接 require Node 模組；所有原生功能都要走 preload。
- Electron 44 起 `clipboard` 模組只能在 main 使用，而且 `readText()`／`writeText()` 回傳 Promise。preload 不可再 `import { clipboard }`；`window.api.clipboard.readText()`／`writeText()` 經 `clipboard:readText`／`clipboard:writeText` 轉給 main，呼叫端一律要 `await`（或 `.then`）。
- Electron 43 起對話框沒給 `defaultPath` 時固定從下載資料夾開始，不再由 macOS 記住上次的位置，所以「開啟…」把上次開檔的資料夾存在 `window-state` 的 `lastOpenDir`。

**IPC 約定**

main 端在 `app.whenReady` 內註冊 handler，命名採 `namespace:action`（例：`prefs:get`、`file:save`、`file:read`）。雙向呼叫用 `ipcMain.handle` / `ipcRenderer.invoke`；單向用 `ipcMain.on` / `ipcRenderer.send`（如 `window:setDirty`）。

選單事件走另一條路：main 端 `menu.ts` 在點擊時 `webContents.send('menu:<cmd>')`，preload 把這些事件聚合成 `window.api.onMenu(handler)`，由 `App.tsx` 在 `useEffect` 內 dispatch。要新增選單命令時，三個地方都要動：`src/main/menu.ts`、`src/preload/index.ts`（加到 `wrap()` 或走 `menu:command`）、`src/renderer/src/App.tsx` 的 switch。

**檔案格式（`.snote` / `.md`，試算表見下節）**

格式的判斷邏輯集中在 `src/renderer/src/noteFormat.ts`：

- `.snote`（預設）：JSON，內容為 `{ format: 'simple-note', version: 2, blocks }`，存一份 BlockNote block tree。由 `DocumentView.buildSnote()` 產生、`loadContent()` 還原（`parseSnote` 回傳 null 就當成 Markdown 解析，所以載入時不需要看副檔名）。舊的雙欄版面（Shift+Cmd+方向鍵把文章推往左／右側）已移除；version 1 的檔案存的是 `columns: { left, middle, right }`，`parseSnote` 會把非空白的欄位依「左、中、右」順序合併成一份（只含空段落的欄位略過），下次存檔就寫成 version 2。
- `.md` / `.txt`：純 Markdown，內容由 `editor.blocksToMarkdownLossy` 產生。
- Markdown 開頭的 YAML front matter（第一行 `---`、第二行是 `key:`）由 `splitFrontMatter` 在載入時切出來存在 `DocumentView` 的 `frontMatterRef`，不進編輯器，`buildMarkdown` 時原文接回最前面。原因是 BlockNote 會把 `---` 解析成分隔線與 setext 標題，存回去變成 `***` 與一長串 `-`，弄壞 Claude Code Skill 的 `SKILL.md` 這類靠 front matter 運作的檔案。因此 front matter 在 App 內看不到也改不了。

Renderer 每次存檔都同時算出兩種內容（`{ markdown, snote }`）交給 main，**由目標檔案的副檔名決定寫入哪一份**（`contentForPath`，`.md`/`.txt`/`.csv` 走純文字那份，其餘走 snote）。`file:save`、`file:saveAs` 都是這個約定，寫入失敗時由 main 的 `writeFileReporting` 跳出錯誤對話框並回傳 `ok: false`；存檔對話框依建議檔名的副檔名決定篩選器（`file:save` 筆記 `.snote`/`.md`、試算表 `.ssheet`/`.csv`；`file:saveAs` 另支援 `.pdf`），筆記新檔／另存預設 `.snote`，對話框預設位置是下載資料夾，未命名筆記以第一個標題當建議檔名。選擇 `.pdf` 時由 renderer 確保目標分頁可見後呼叫 `file:writePdf` 透過 `renderWindowToPdf`（`printToPDF` 前暫時將視窗 `backgroundColor` 設為 `#ffffff` 再還原，避免深色模式下 `@page` 邊界變黑）輸出並還原原作用中分頁。

`lossyFeatures()`（noteFormat.ts）掃描 block tree 找出 Markdown 存不下的東西（紅字、底線、文字顏色／底色、折疊清單、圖片）。用在兩處：

- 關閉含特殊格式的 `.md` 分頁時（`closeTabWithChecks` / 視窗關閉前的 `window.__simpleNote_beforeClose`）詢問是否轉存成 `.snote`；答「轉存」會寫出同名 `.snote`（已有同名檔案時改用「名稱 2.snote」，不覆蓋）並把原 `.md` 移到垃圾桶（`file:convertToSnote`），答「維持 Markdown」則特殊格式就此遺失。
- 分頁右鍵的「匯出文件…」（所有筆記分頁皆可用，支援 `.md` 與 `.pdf`，`.md` 分頁預設選 PDF）透過 `file:chooseExportPath` 選路徑，選 `.md` 時於匯出前提醒並呼叫 `file:writeText`，選 `.pdf` 時走 `file:writePdf`，預設存到下載資料夾。試算表分頁維持「匯出成 CSV 文件…」（`file:exportMarkdown`）。

`file:save` 會記住分頁的檔案路徑，後續按 Cmd+S 不再跳對話框。Renderer 端透過 `window.__simpleNote_isDirty()` / `window.__simpleNote_save()` / `window.__simpleNote_beforeClose()` 三個全域函式，讓 main 在視窗關閉前可依序做格式轉存詢問與未存檔詢問（會檢查 / 儲存所有未存的分頁）。

**試算表 (`src/renderer/src/sheet/`)**

`.ssheet` (Simple Sheet，JSON：`{ format: 'simple-sheet', version, colWidths, cells }`，cells 以 A1 位址為 key，存原始輸入含公式與粗斜體／顏色) 與 `.csv` 以 `kind: 'sheet'` 分頁開啟，由 `SheetView` 渲染 (`makeTab` 依副檔名推斷 kind)。沿用 `DocumentViewHandle`（透過 `registerDocumentView` 註冊），所以存檔、關閉詢問、分頁搬移不用分支：`buildMarkdown` 回傳 CSV、`buildSnote` 回傳 `.ssheet` JSON，main 端 `.csv` 與 `.md` 一樣走純文字那份。`.csv` 行為比照 `.md`：存回 CSV 時公式變計算結果、樣式捨棄，關閉時若用了公式或格式會詢問轉存 `.ssheet`。

- `formula.ts`：手寫公式引擎（文法在檔頭），支援 SUM / AVERAGE / COUNT / COUNTIF / SUMIF / IF 等；插入／刪除列欄與相對貼上時用 `shiftForStructure` / `shiftRelative` 改寫參照。
- 填滿控點 (`.sheet-fill-handle`) 拖曳時沿主要方向延伸選取範圍，以 `shiftRelative` 循環複製來源格；整欄／整列選取不顯示控點，否則一拖就要處理上百萬格。F4 在編輯公式時由 `cycleAbsoluteAt` 切換游標所在參照的 `$`（A1 → $A$1 → A$1 → $A1），範圍兩端一起切換。
- `SheetView` 內的 `.sheet-input` 同時是鍵盤接收器：未編輯時透明地停在作用中儲存格上並保持 focus，讓注音等輸入法直接在格子上組字。快捷鍵一樣用 `e.code`。
- 「檔案 → 新增試算表」(Opt+Cmd+N) 建立試算表；分頁列的 + 號只建立一般筆記。
- 編輯公式時，`formulaRanges()` 找出公式內所有參照，畫成 `.sheet-ref-box` 虛線框；用滑鼠剛點選／拖曳的那一段 (`refPick`) 加 `.marching` 流動虛線（四條 gradient 邊框動畫 background-position），使用者一打字就停止。
- 踩過的坑：
  - 閒置的 `.sheet-input` 疊在作用中儲存格上方，**不可**套 `fill-*` 底色，否則會把格子裡的文字蓋掉（只在編輯時套）。
  - 整欄／整列選取時 `rowCount`/`colCount` 只能「容納」選取範圍 (`range.r2 + 1`)，不能再加緩衝，否則每點一次欄標題表格就長 50 列。
  - `registerDocumentView` 的 cleanup 要比對 handle 是否仍是自己：分頁從筆記切成試算表 (同一個 tab id) 時，新 view 可能先註冊、舊 view 後卸載。
  - Browser pane 模擬按鍵時 `e.code` 是空字串，快捷鍵用 `isKey()`：有 code 比 code，沒有才退回 `e.key`。
- 驗證 UI：`.claude/launch.json` 的 `renderer-only` 只跑 Vite，沒有 preload，`window.api` 不存在會直接壞掉。可暫時在 `src/renderer/` 放一個 harness html，先用 inline script 塞假的 `window.api` (記下 `onOpenInTab` / `onMenu` 的 handler 以便從 console 開檔、送選單命令) 再載入 `./src/main.tsx`，測完刪除。
- 驗證整個 App（含 main 端、多視窗、Finder 開檔）：`npx electron-builder --dir --mac --arm64 -c.mac.identity=null` 快速打包，`open -a "dist/mac-arm64/Simple Note.app" <檔案...> --args --remote-debugging-port=9555` 啟動後，用 Node 的 `fetch('http://127.0.0.1:9555/json')` + `WebSocket` 送 `Runtime.evaluate` 檢查 DOM 與操作。不要用 9333，那個 port 是 Simple Gmail 在用。`open -a` 要給 App 的絕對路徑；已有另一個 Simple Note 在執行時加 `-n`，並加上 `--user-data-dir=<暫存資料夾>`，避免測試動到正式的偏好設定與視窗位置。App 在背景時 `focus()` / `blur()` 不會觸發事件（例如分頁重新命名的輸入框按 Enter 不會送出），測之前先用 System Events 把 App 切到前景。macOS 會把「偏好設定…」自動改名成「設定⋯」，用 System Events 點選單時要用改名後的文字。原生對話框（儲存提醒）可用 System Events 的 `sheet 1 of window 1` 讀文字與按按鈕，但存檔面板讀不到。列印對話框是一個名為「列印」的獨立視窗（subrole 為 AXDialog），不是 sheet，按鈕讀不到名稱，把 App 切到前景後送 Esc（`key code 53`）即可關閉。分頁拖放可用 CDP 模擬：`Input.setInterceptDrags` 開啟後以 `Input.dispatchMouseEvent` 按住分頁並移動，從 `Input.dragIntercepted` 取得 drag data，再用 `Input.dispatchDragEvent`（dragEnter／dragOver／drop）送到目標座標；這樣送出的事件 `isTrusted` 為 true，BlockNote 補送的那份則為 false。

**編輯器核心 (`src/renderer/src/editor/`)**

- Schema（`schema.ts`）：BlockNote 預設 block 加上自訂的 `image`、`toggle`、`divider`，以及自訂 style `redText`（紅字標記）。
- 透過 BlockNote 的 `createBlockNoteExtension` API 注入 ProseMirror plugin（大多在 `Editor.tsx` 的 extensions 陣列），key 都以 `simple-note-` 開頭，例如：
  - `simple-note-select-all`：兩段式 Cmd+A，第一次選整個 block，第二次才全選整份文件。
  - `simple-note-find`：尋找與取代的高亮 (見下節)。
  - `simple-note-block-delete`、`simple-note-codeblock-select`：整塊選取與刪除。
- 空白行的向前 Delete 由 `blockDelete.ts` 的 `deleteForwardEmptyBlock` 處理：BlockNote 的 `getTextCursorPosition().nextBlock` 只包含同層 sibling。空白子清單位於該層最後一項時，必須沿 `getParentBlock` 往上，找祖先的 `getNextBlock`；找到後刪掉空白 leaf，將游標移至下一個區塊開頭，保留下一段原有格式、子區塊與縮排。沒有下一段、目前有內容／子區塊或有文字選取時，交回原本的按鍵處理。
  - `simple-note-heading-enter`：在標題開頭或結尾按 Enter 會留下一般段落，而不是再產生一個標題。
  - 其他：`code-highlight` (lowlight 語法上色)、`code-wrap`、`selection-clamp`、`toggle-keys`、`paste-link`、`youtube`。
- 網址一律保持純文字，不自動變成連結：`link.ts` 關閉 `autolink`、`linkOnPaste` 與 paste rules（`autolink` 也要關，否則貼上網址後按空白鍵又會變成連結）；`pasteLink.ts` 把貼上的連結改成文字，非網頁連結寫成 `[名稱](位址)`，只有夾在文章內、另有顯示文字的連結會保留。
- 路徑中的波浪號（`com~~apple~~CloudDocs`、`iCloud~md~obsidian`）會被 Markdown 解析成刪除線，由 `literalTilde.ts` 處理：兩側都是英數字的 `~`／`~~` 在解析前換成私用字元，解析後再還原。新增 Markdown 解析入口時要走 `Editor.tsx` 的 `parseMarkdown` 或 `editor.pasteMarkdown`，不要直接呼叫 `tryParseMarkdownToBlocks`；複製時另以 `unescapeTildes` 去掉 `text/plain` 裡的 `\~`。
- 鍵盤快捷鍵：Cmd+1 段落、Cmd+2 折疊清單 (toggle)、Cmd+3 項目符號、Cmd+4 程式碼區塊、Cmd+5 checkbox、Shift+Cmd+D 引言、Shift+Cmd+S 刪除線、Shift+Cmd+X inline code、Shift+Opt+Cmd+V 貼成純文字、Opt+Cmd+1/2/3 H1/H2/H3、Opt+Cmd+V 紅字。
- Tab / Shift+Tab 縮排：`useCreateBlockNote` 設了 `tabBehavior: 'prefer-indent'`。格式工具列雖以 `formattingToolbar={false}` 隱藏，但它的 plugin 在有反白文字時仍會標記為 shown，預設行為會因此把 Tab 讓給工具列導覽，導致反白多個清單項目時無法一起升降級。不要移除這個設定。
- 折疊清單是自訂 block `toggle`（`editor/toggle.tsx`）。**注意：不要改用 BlockNote 內建的 `toggleListItem`——在 0.40 版透過 BlockNoteView 渲染時它沒有箭頭、不能折疊（core 的 render 只對 isToggleable 的 heading 加 toggle UI，`toggleListItem` 沒有該 prop），會退化成普通段落。** 我們自繪 `.bn-toggle-wrapper` + `.bn-toggle-button`（沿用 BlockNote CSS：`data-show-children=false` 時隱藏子 `.bn-block-group`），展開/關閉狀態存在 block 的 `open` prop（活在文件模型中，不像 BlockNote 內建的 `ToggleWrapper` 存在 localStorage；存成 `.snote` 時會一併保存；存成 `.md` 則不會）。
- toggle 的 Notion 式互動由 `createToggleKeyboardExtension()`（在 `Editor.tsx` 的 extensions 內）提供：游標在 toggle 標題列按 Enter，展開時在內側新增子 block 並把游標移入、關閉時在下方新增 sibling toggle（像 list item）；Cmd/Ctrl+Enter 切換展開/關閉。**新增 sibling toggle 後必須用 `requestAnimationFrame` 才能把游標移入新 block——它是 React node view，內容 DOM 要等 React 繪製後才存在，同步設游標會失效。** Cmd+2 在 `Editor.tsx` 把目前 block 轉成 `toggle`。
- Toggle 箭頭以 `data-has-content` 區分內容狀態：只有標題、空白子段落時為灰色；有內文、巢狀內容或非文字區塊時，亮色模式為近黑色、暗色模式為亮白色。子區塊變更不一定重新渲染父層 React node view，因此透過 `useEditorChange` 讀取最新 block tree，涵蓋輸入、刪除與復原／重做。
- Toggle 跨 App 剪貼簿（Simple Canvas、Notion）：`editor/toggleClipboard.ts`（與 Simple Canvas 共用同一份，改了要兩邊同步）。BlockNote 輸出外部 HTML 時會把子 block 攤平，所以 `Editor.tsx` 在 copy/cut 時若選取含 toggle，就用 `toggleBlocksToHTML` 把 `text/html` 換成 `<details><summary>`，並加寫 Notion 私有的 `text/_notion-blocks-v3-production` 區塊 JSON（Notion 的 HTML 把 Toggle 輸出成一般 `<ul><li>`，也不認得 `<details>`，只認這份 JSON）。貼上時沒有 `blocknote/html` 才處理：`<details>` 或 Notion JSON 經 `htmlToToggleBlocks` 轉成 block，插在目前 block 之後。
- 左側把手（`editor/sideMenu.tsx`，自繪，不用 BlockNote 的 SideMenu）：拖曳移動 block；單純點一下會把整個 block（含子 block）設成 blockContainer 的 NodeSelection，由 `editor.css` 的 `.bn-block-outer.ProseMirror-selectednode > .bn-block` 反白，之後可直接複製、剪下或刪除。沒有彈出選單。注意 BlockNote 的 `getSelection()` 在這種選取下回傳 undefined，需要時改從 `selection.node.attrs.id` 取 block。把手以 portal 掛在 `<body>` 上，捲動時不會被 `.document-view` 裁切，所以 `blockPosition` 在把手超出 `.document-view` 可視範圍時回傳 null 並隱藏，否則會浮在分頁列上方。
- 框選整塊與整塊刪除：`codeBlockSelect.ts` 的 `WHOLE_BLOCK_TYPES` 同時涵蓋 `codeBlock` 與 `toggle`（被選取覆蓋時加 `.sn-block-selected` 整塊反白），`blockDelete.ts` 也把單一 `toggle` 視為整塊刪除（連同子 block）。**重要：所有 shortcut 都用 `e.code`（物理按鍵）判斷，不要用 `e.key`，因為 macOS 上 Option 會把 `key` 改寫（Opt+V 變 √、Opt+4 變 ¢）導致比對失敗。**
- 框選 Toggle 時，`Decoration.node` 的 `.sn-block-selected` 會掛在外層 `.bn-react-node-view-renderer`，不一定在 `.bn-block-content`。`editor.css` 同時支援兩種位置，使用整行背景反白並移除 BlockNote 預設的藍色外框，避免反白與外框範圍不同。
- BlockNote 的 `[ ]\s` input rule 在轉成 checkbox 後會多留一個空 paragraph，`Editor.tsx` 內有一段 `onChange` 監聽會偵測此 pattern 並 `removeBlocks` + `setTextCursorPosition` 修正。修改 onChange 邏輯時要小心不要重新引入這個 bug。
- 文字拖曳反白放開後還會收到 `click`：若放在 `.page` 或 `.document-view` 的留白處，`onPageClick` 原本會把游標移到文件末尾並清掉反白。`selectionClamp.ts` 只在已形成拖曳時，以 capture 階段攔截緊接的那次點擊，再於下一個事件循環清除；單純點擊、雙擊與後續點擊仍照常處理。只在 `mouseup` 呼叫 `preventDefault()` 無法阻止這次點擊。

**尋找與取代 (`src/renderer/src/find/`)**

Cmd+F 尋找、Opt+Cmd+F 尋找並取代、Cmd+G / Shift+Cmd+G 下一個／上一個（編輯選單命令，經 `DocumentViewHandle.openFind` 等轉給目前分頁）。`FindBar` 只搜尋目前版面上看得到的欄位，依畫面左到右排序；一行以內的選取文字會自動帶入搜尋欄。試算表分頁目前不支援尋找。踩過的坑：跳到某筆結果時不能靠 `tr.scrollIntoView()`，ProseMirror 只在 DOM 選取範圍位於編輯器內時才捲動，而按箭頭或 Enter 時焦點在尋找欄，所以 `setActiveMatch` 在 dispatch 後直接對 `.sn-find-match-active` 呼叫 `scrollIntoView({ block: 'center' })`。

**分頁、分割窗格與視窗**

- 每個分頁是 `store.ts` 的一個 `Tab`，`kind` 為 `editor`（`DocumentView`）或 `sheet`（`SheetView`）。分頁的 view 一直掛著、非作用中時只是隱藏，所以各自保有復原紀錄、游標與捲動位置。App shell 透過 `getDocumentView(tabId)` 取得 `DocumentViewHandle` 操作特定分頁。
- 最多三個分割窗格（`panes`，上限 `MAX_PANES`）：分頁拖曳改用 Pointer Events（`TabBar.tsx` 的 `onPointerDown` + `setPointerCapture`）搭配 main 端 `tab-transfer.ts` 的無邊框透明浮動視窗（`isTabGhostWindow`），不要對分頁使用 HTML5 `draggable`，否則在 macOS 拖到視窗外放開時系統會先播彈回原視窗動畫。main 端所有列舉 App 視窗的邏輯一律走 `getAppWindows()` 排除浮動幽靈視窗，浮動視窗一律以 `focusable: false` 與 `showInactive()` 顯示以免搶走指標擷取；呼叫 `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })` 時務必同時傳入 `skipTransformProcessType: true`，否則 Electron 會把整個 App 轉成 macOS `UIElement`，導致選單列無法切換回 Simple Note。分頁拖放規則集中在 `App.tsx` 的 `paneDropForPoint` 與 `tabDropTargetAt`（由 main 透過 `window:tabDragHover` 派送游標座標）：放在另一個窗格內文區左半側時兩個窗格整組對調位置（`swapPaneTabs`，寬度留在原位）；放在右半側時在該窗格右邊新增一欄（`splitTabBesidePane`，所有窗格重設為等寬），已滿三欄則改成對調；放在自己所在窗格的左／右半側時在該側分割出新窗格（該窗格只剩一個分頁或已滿三欄時不動作）；放在另一個窗格或另一視窗的分頁列則移入該窗格（`moveTabToPane` 或跨視窗合併），來源窗格清空時消失；拖到所有視窗之外放開時，浮動分頁圖示透過 `clip-path` 就地放大填滿目的地螢幕的 `workArea`，同時在背景載入新視窗（單一分頁視窗則直接移動並放大原視窗）。拖曳中 `.split-drop-overlay` 預覽落點，每個窗格的寬度存在 `TabPane.size`（flex-grow），拖曳分隔線只在相鄰兩欄之間調整（`resizePanes`）。分頁移到另一個窗格時 React 會重新掛載 view，所以 `stageTabForPaneMove` 先把內容存進 `initialMarkdown`，並用 `restoreDirtyAfterLoad` 保留 dirty 狀態。
- 未儲存變更統一由 `fileActions.ts` 的 `tabHasUnsavedChanges` 判斷：`dirty` 且已有檔案路徑的文件，即使內容已全部剪下／刪除也必須提示儲存；只有未命名且空白的文件可略過。關閉分頁、視窗關閉檢查與全部儲存共用此判斷，不能只以 `hasContent()` 過濾，否則會漏存清空文件的變更。
- App 沒有側邊欄與儲存庫（已移除）。所有文件都要手動存檔：編輯後分頁出現未存檔圓點，關閉未存檔分頁時 `closeTabWithChecks` 會先詢問儲存／不儲存／取消（`file:confirmCloseDirty`），選「不儲存」時不再做 `.snote` 轉存詢問。圖片從 Finder 拖入時以絕對路徑引用，貼上的圖片以 data URL 存在文件內。從 Finder 拖入文件（`fileActions.ts` 的 `OPENABLE_FILE_RE`：`.snote`／`.ssheet`／`.md`／`.txt`／`.csv`）會開成分頁：放在編輯器上由 `Editor.tsx` 處理，其餘位置由 `App.tsx` 的 window 層 drop 處理並一律取消預設行為；main 端另有 `will-navigate` 防護，避免視窗被導覽到拖入的檔案而丟失所有分頁。
- 啟動時一律只開一個未存檔的空白筆記。從 Finder 雙擊文件或以文件建立新視窗時，main 先將文件放入 `pendingOpenByWebContents`。`App.tsx` 註冊檔案事件後呼叫 `window.api.notifyReady()`（`renderer:ready` 使用 invoke / handle），main 才把排隊的文件送出；原本的空白分頁由 `openFileInTab` 移除。初始化以 ref 保護，避免 React StrictMode 重跑；main 快取每個視窗的啟動結果並在關閉時清除。
- 從 Finder 一次開啟多個檔案時都開在同一個視窗的不同分頁：第一個視窗建立前 (`initialWindowCreated` 為 false) 收到的 `open-file` 都先進 `coldStartPaths`，不能只看 `app.isReady()`，否則 ready 之後、視窗建立之前到達的檔案會各自開新視窗。
- 分頁右鍵「開啟在新視窗」是「移動」：`moveTabToNewWindow` 把分頁的 snote 內容、路徑、dirty 狀態與 kind 經 `window:moveTab` 交給 main 開新視窗（新視窗以 `openDocumentPayload` + `restoreDirtyAfterLoad` 還原），再從原視窗移除該分頁；原視窗只剩它一個分頁時直接關閉原視窗。未命名分頁也可以移動。
- 分頁拖到所有視窗之外放開會變成新視窗（像 Chrome）：`window:endTabDrag` 改為 invoke，main 以 `getCursorScreenPoint` 判斷放開點不在任何視窗內時消耗拖曳 token 並回傳座標，來源 renderer 再呼叫 `moveTabToNewWindow(tabId, at)`，新視窗依 `TEAR_OFF_OFFSET` 讓游標落在第一個分頁上；視窗只有一個分頁時改用 `window:moveToPoint` 移動視窗本身。
- 分頁也能拖到另一個視窗的分頁列合併，依藍色插入線決定位置。`src/main/tab-transfer.ts` 以拖曳 token 找到來源視窗，透過 renderer 的 `snapshotTabForTransfer`／`receiveTransferredTab`／`finishTabTransfer` 完成搬移；目標確認內容載入後才移除來源，來源只剩一個分頁時自動關閉視窗。保留自訂分頁名稱、檔案路徑、dirty、內容、折疊／格式、試算表公式與樣式，以及 Markdown 的 YAML front matter（`initialFrontMatter`，載入後回到 `frontMatterRef`）。跨視窗合併不覆蓋目標原有分頁，也不合併同路徑的文件。拖曳期間 main 廣播 `window:tabDragState`，暫時把所有分頁列的空白區改成 `no-drag`，讓原本可拖動視窗的區域也能接收分頁；放開後恢復。分頁列同樣忽略 BlockNote 重送的非 trusted 拖放事件。
- 分頁右鍵「重新命名」在分頁上就地編輯名稱（Enter 確定、Esc 取消）：已存檔的分頁經 `file:rename` 在同一資料夾改檔名、保留副檔名，已有同名檔案時拒絕；未命名分頁只改 `fileName`，第一次存檔時優先用它當建議檔名（沒改過才用第一個標題）。
- 分頁右鍵「全部儲存」：renderer 呼叫 `window.api.window.saveAll()`（`window:saveAll`），main 逐一對每個視窗執行 `window.__simpleNote_save()`（與關閉視窗時的「儲存」共用），一次只處理一個視窗，讓未命名分頁的存檔對話框不會同時跳出。踩過的坑：`file:save` 會把視窗標題改成剛寫入的檔名，存到背景分頁時標題會錯，所以 `__simpleNote_save` 結束時會把標題與 edited 圓點還原成作用中分頁。
- 啟動時由 `src/renderer/src/main.tsx` 的 `bootstrap()` 先讀取偏好設定還原至 store，完成後才掛載 React。讀取失敗時會記錄錯誤並使用預設設定啟動。

**狀態管理 (`src/renderer/src/store.ts`)**

使用 Zustand，存放分頁、窗格與偏好設定。`dirty` 旗標由編輯器（或試算表）的變更觸發；`fileName` 從 `filePath` 衍生（去掉 `.md` / `.snote` / `.ssheet`，`.csv` 刻意保留，讓使用者看得出是會遺失格式的格式）。`Preferences` 同時定義於 `src/renderer/src/store.ts` 與 `src/main/preferences.ts`，**新增偏好欄位時兩邊都要改**，並且要更新 `App.tsx` 內把 preference 套用到 CSS variable 的 `useEffect`。

**右鍵選單 (`src/renderer/src/context-menu/`)**

編輯器右鍵選單固定只有三項（依序）：移除超連結（整份文件）、轉成純文字（清除選取文字的格式）、在 Google 搜尋。偏好設定面板、中英互譯（OpenRouter）、右鍵選單自訂與其他文字轉換指令都已移除，`src/main/preferences.ts` 啟動時會刪掉舊版存下的 `openRouterApiKey`、`menuCommands` 等欄位。右鍵選單開啟後會用 `useLayoutEffect` 量測尺寸並把位置夾進可視範圍。

- 分頁右鍵選單必須透過 portal 掛在 `document.body`，並明確設定 `-webkit-app-region: no-drag`，避免分頁列的視窗拖曳區攔截選單點擊。

**樣式與排版**

- 全域樣式：`src/renderer/src/theme.css`、`editor.css`。版面寬度／行高／段落間距／清單符號間距／頂端 padding 都是 CSS 變數，由 `App.tsx` 從 preferences 動態設定（`--page-width`、`--line-height`、`--paragraph-spacing`、`--list-marker-gap`、`--top-padding`）。
- 版面寬度、段落間距、清單符號間距、上方留白，以及標題一～三的大小與上／下邊距，都在「微調面板」(`preferences/TweaksPanel.tsx`，應用程式選單 → 微調面板⋯，Opt+Cmd+T)；App 沒有偏好設定面板。面板是沒有遮罩的浮動 div，拖曳標題列移動、CSS `resize: both` 縮放；每列「標題、滑桿、數值」橫排，面板拉寬時以 auto-fill grid 排成多欄，寬度 280px 以下由 container query 把滑桿換到第二行。改動即時寫入 store 並 `prefs.set` 存檔。標題邊距以 `--heading-N-margin-top/bottom` 套在標題的 `.bn-block-content` margin（不可用 padding，側邊把手以內容區頂端定位）。新增空白筆記的第一行一律是內文。
- 「清單符號間距」對應 `listMarkerGap`（預設 4 px，範圍 0～32 px），套用至 Toggle、項目符號、編號與核取方塊。Toggle 的箭頭寬度由父 `.bn-block` 定義 `--sn-toggle-button-size: 24px`，直接子 `.bn-block-group` 的縮排為箭頭寬度加上 `--list-marker-gap`，讓內文與標題文字保持對齊；不可只調整標題的 gap 而保留預設 24 px 子區塊縮排。一般清單的子區塊縮排維持原樣。
- 視窗使用 `titleBarStyle: 'hiddenInset'`，拖曳視窗靠分頁列 `.tab-bar` 的 `-webkit-app-region: drag`（互動元件各自設 `no-drag`）；第一個窗格的分頁列 (`.clear-traffic-lights`) 左側固定讓出 78px 給紅綠燈按鈕。
- 顏色以 `theme.css` `:root` 的 CSS 變數定義，深色模式跟隨系統 `prefers-color-scheme`；試算表另有自己的色票變數（`sheet/sheet.css`）。
