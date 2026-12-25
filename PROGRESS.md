**2026-12-25：修復貼上 iCloud 路徑時波浪號變成刪除線、本機安裝**

- `com~~apple~~CloudDocs` 會被 BlockNote 的 Markdown 解析當成刪除線。新增 `literalTilde.ts`，兩側都是英數字的 `~`／`~~` 在解析前先保護、解析後還原，涵蓋貼上與開啟 `.md`；複製時去掉 `text/plain` 裡的 `\~`。副作用：緊貼在英數字之間的刪除線語法（`a~~b~~c`）不再轉換，中文與前後有空格的寫法照常。程式提交 `998355b`。
- 兩組 TypeScript 型別檢查與正式建置通過。以獨立 `user-data-dir` 透過 CDP 模擬 7 種貼上與複製（路徑、清單、Obsidian 路徑、一般刪除線、行內程式碼、網址、HTML）及開啟 `.md`，結果皆符合預期。未測試從 Finder 實際複製貼上。既有筆記裡已變成刪除線的文字不會自動復原。
- arm64 本機版已使用 Developer ID 簽章，略過公證與 DMG。已安裝並開啟，深度嚴格簽章驗證通過，CDHash 為 `b934af6cbb30d246b991277682ac80982c2b7fd5`。

**2026-12-23：貼上連結時保留純文字網址、本機安裝**

- 貼上的連結改為純文字，不再轉成可點擊的連結；輸入網址、把網址貼到選取文字上也一樣。非網頁連結（例如 Simple Base 頁面）寫成 `[名稱](位址)`。夾在文章內、另有顯示文字的連結維持原樣。貼上的 YouTube 網址因此不再自動換成影片標題。程式提交 `bbcfaef`。
- 兩組 TypeScript 型別檢查與正式建置通過。以獨立 `user-data-dir` 透過 CDP 模擬 12 種貼上與輸入情況，結果皆符合預期。未測試從其他 App 實際複製貼上。`.md` 檔重新開啟時，純文字網址是否會被解析成連結未驗證。
- arm64 本機版已使用 Developer ID 簽章，略過公證與 DMG。已安裝並開啟，深度嚴格簽章驗證通過，CDHash 為 `74c8d1d732eec6144c19e1203ac123d8e0456b4d`。

**2026-12-15：修復複製含強制換行段落時多出反斜線、本機安裝**

- 修復 BlockNote 複製含 `<br>`（`Shift+Enter`）段落時，`remark-stringify` 在 `text/plain` 行尾加上 `\` 的問題：於 `Editor.tsx` 的 `copy`／`cut` 事件中清除非程式碼區塊的強制換行反斜線，保留程式碼區塊與段落末尾原本的 `\`。程式提交 `accca40`。
- 兩組 TypeScript 型別檢查與正式建置通過。以獨立 `user-data-dir` 透過 CDP 輸入「第一段」+ `Shift+Enter` +「第二段」並觸發 `copy` 事件，驗證 `text/plain` 為 `"第一段\n第二段\n"`（不再含 `\`）。
- arm64 本機版已使用 Developer ID 簽章，含 hardened runtime 與時間戳記，略過公證與 DMG。已覆蓋安裝至「應用程式」並重新啟動，深度嚴格簽章驗證通過，CDHash 為 `8b11a7be96e1c2a6d819e5fdb8257addf9075416`。

**2026-12-14：簡易表格左側把手對齊、本機安裝**

- 依第一列實際高度置中表格區塊把手，並將按鈕內六個圓點上移 1 px。程式提交 `8d0f41f`、`1eeef2d`。
- 兩組 TypeScript 型別檢查與正式建置通過。以獨立 Electron 隱藏視窗量測空白與多行第一列（35、59 px），兩個把手中心高度差皆為 0 px，並檢視截圖。未測試實際拖曳。
- arm64 本機版已使用 Developer ID 簽章，含 hardened runtime 與時間戳記，略過公證與 DMG。已安裝並開啟，深度嚴格簽章驗證通過，建置版與安裝版 CDHash 均為 `f31817c8d66449cad5e2f6d7f28b2deb0ea1e3c9`。

**2026-12-09：修正深色模式下匯出 PDF 邊界變黑問題、本機安裝**

- 修正：`printToPDF` 在深色模式下會以 `BrowserWindow` 的 `#1a1a1a` 背景填滿 `@page` 邊界區域。改由共用 `renderWindowToPdf` 在產生 PDF 前暫時將視窗 `backgroundColor` 切換為 `#ffffff` 並於完成後還原，同時在 `@media print` 的 `@page` 補上 `background: #ffffff`，涵蓋另存／匯出 PDF 與列印預覽。
- 驗證：兩組 TypeScript 型別檢查與 production build 通過；於 macOS 深色模式下透過 CDP 實際呼叫 `file:writePdf` 並以 `sips` 轉 PNG、`magick` 抽樣四角與左右邊界像素，確認皆為純白 `srgba(255,255,255,1)`。
- 使用 Developer ID 簽署 arm64 本機版本，含 hardened runtime 與時間戳記。已安裝至「應用程式」，安裝版深度嚴格簽章檢查通過，並確認 App 正在執行。本機安裝略過公證與 DMG。CDHash：59a7ee3f132f6cf7838a627194ae35b40fe02033。程式提交：9b180cc。

**2026-12-09：另存新檔支援 PDF、分頁匯出更名為「匯出文件」（支援 MD 與 PDF）、本機安裝**

- 另存新檔對話框新增 PDF 格式選項（筆記提供 Simple Note／Markdown／PDF，試算表提供 Simple Sheet／CSV／PDF）。分頁右鍵選單的「匯出成 MD 文件…」更名為「匯出文件…」，所有筆記分頁皆可使用並於存檔對話框選擇 Markdown 或 PDF（`.md` 分頁預設 PDF）；匯出背景分頁為 PDF 時會暫時切換至該分頁再還原，且列印樣式隱藏微調面板。
- 驗證：兩組 TypeScript 型別檢查與 production build 通過；以獨立 user-data-dir 透過 CDP 驗證 `.md` 分頁右鍵選單顯示未停用的「匯出文件…」，並實測 `file:writePdf` 與 `file:writeText` 成功產出有效 PDF（`%PDF-1.4`）與 Markdown 檔。未以人工點擊原生 Save Dialog 切換 Format 下拉選單。
- 使用 Developer ID 簽署 arm64 本機版本，含 hardened runtime 與時間戳記。已安裝至「應用程式」，安裝版深度嚴格簽章檢查通過，並確認 App 正在執行。本機安裝略過公證與 DMG。CDHash：07523d366ac61a2f6edc2bf1c64464ad5b966b88。程式提交：1cd5379。

**2026-12-09：修正 macOS 列印頁數、本機安裝**

- Simple Note 的 Cmd+P 改為先產生 A4 PDF，再交由 macOS 預覽程式顯示實際總頁數。可在預覽程式使用 Cmd+P 選擇頁面範圍並列印。
- 兩組 TypeScript 型別檢查與 production build 通過。從列印選單產生的測試 PDF，200 段 Markdown 完整排成 8 頁，短文件排成 1 頁。尚未實際送印。
- 使用 Developer ID 簽署 arm64 本機版本，含 hardened runtime 與時間戳記。已安裝至「應用程式」，安裝版深度嚴格簽章檢查通過，並確認 App 正在執行。本機安裝略過公證與 DMG。CDHash：579245f91cddadc371adc13b1556a79e2ad2c7fd。程式提交：ec8581a。

**2026-12-09：微調面板橫排與標題邊距、移除偏好設定與多餘右鍵指令、本機安裝**

- 微調面板每列改為「標題、滑桿、數值」橫排，依版面與標題一～三分組，新增各級標題上／下邊距（0～80 px，預設 0）；面板 280px 以下時滑桿換到第二行。
- 移除偏好設定面板、中英互譯（OpenRouter）與 API Keys，啟動時刪除舊版存下的 `openRouterApiKey` 等欄位；右鍵選單固定為移除超連結、轉成純文字、在 Google 搜尋，其餘轉換指令與編輯選單對應項目、`opencc-js`、`pinyin-pro`、嘸蝦米字典一併刪除。Shift+Cmd+C 複製為提示詞保留。
- 驗證：兩組 TypeScript 型別檢查與 production build 通過；以 CDP 確認微調面板版面、標題邊距 computed margin（40px／20px）、窄面板換行與右鍵選單只剩三項。
- 使用 Developer ID 簽署 arm64 本機版本，含 hardened runtime 與時間戳記，深度嚴格簽章檢查通過，已開啟。本機安裝略過公證與 DMG。CDHash：cf3514e5b2c25534dff42dbd9660b43012a2c289。程式提交：3f604bb。

**2026-12-06：修正拖曳分頁後選單列未切回 Simple Note、本機安裝**

- 修正：`src/main/tab-transfer.ts` 建立浮動幽靈視窗呼叫 `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })` 時補上 `skipTransformProcessType: true`，避免 Electron 把整個 App 轉成 macOS `UIElement` 而失去選單列控制權與 Dock 圖示。
- 驗證：兩組 TypeScript 型別檢查與 production build 通過；比對打包後 App 與文件圖示一致；已開啟測試版並於安裝後重新啟動。未以自動化腳本模擬實體拖曳驗證。
- 使用 Developer ID 簽署 arm64 本機版本，含 hardened runtime 與時間戳記。安裝版深度嚴格簽章檢查通過，已開啟並確認程序正在執行。本機安裝略過公證與 DMG。CDHash：807cb7e4bffb2ef1a7c36d896b1a9cb2979294f5。程式提交：4535661。

**2026-12-06：分頁拖出視窗就地放大成新視窗、本機安裝**

- 修正：分頁拖曳由 HTML5 Drag & Drop 改為 Pointer Events 搭配無邊框透明浮動分頁視窗，消除 macOS 拖到視窗外放開時系統先播彈回原視窗動畫的問題。放開後分頁圖示就地以 `clip-path` 動畫平滑放大填滿目的地螢幕工作區（保留選單列）並無縫銜接新視窗；支援淺色與深色模式與 `prefers-reduced-motion`，同時保留同視窗排序、分割、對調與跨視窗合併功能。
- 驗證：兩組 TypeScript 型別檢查與 production build 通過。未以實體滑鼠跨雙螢幕實測拖曳動畫，已開啟新版供直接測試。
- 使用 Developer ID 簽署 Universal 本機版本，含 hardened runtime 與時間戳記。安裝版深度嚴格簽章檢查通過，已開啟並確認程序正在執行。本機安裝略過公證與 DMG。CDHash：8bfd58d6c3a5c4c2f86dbbbbb7907e1dc8dacece。程式提交：ced1295。

**2026-12-06：複製為提示詞成功提示與 Pop 音效、本機安裝**

- 執行「複製為提示詞」（右鍵選單或 Shift+Cmd+C）並成功寫入剪貼簿後，畫面下方中央顯示「已複製為提示詞」膠囊提示（淡入 150ms、停留 1.3s、淡出 250ms，支援淺色與深色模式，不搶焦點），同時透過 main 端 `afplay` 播放 macOS 系統 Pop 音效。
- 兩組 TypeScript 型別檢查與 production build 通過；安裝版以獨立 user-data-dir 透過 CDP 觸發右鍵「複製為提示詞」，目視截圖確認膠囊提示外觀、位置、剪貼簿內容與自動淡出皆正常。
- 使用 Developer ID 簽署 arm64 本機版本，含 hardened runtime 與時間戳記。安裝版深度嚴格簽章檢查通過，已開啟並確認程序正在執行。本機安裝略過公證與 DMG。CDHash：2ed23d3e1dfcd6d3ecdb633fbf8cceb9afbf04a1。程式提交：fca98c4。

**2026-12-03：收窄筆記右鍵選單、本機安裝**

- 拿掉「複製為提示詞」的快捷鍵提示，保留 Shift+Cmd+C。右鍵選單寬度依可見項目文字決定，自訂名稱過長時可在視窗寬度內換行。
- 兩組 TypeScript 型別檢查、production build 和 git diff --check 通過。未在 App 內目視驗證選單。
- 使用 Developer ID 簽署 Universal 本機版本，含 hardened runtime 與時間戳記。安裝版深度嚴格簽章檢查通過，已開啟並確認程序正在執行。本機安裝略過公證與 DMG。CDHash：816d710e0e31c9f6958ef436b57683287440c7fc。程式提交：41aff93。

**2026-12-03：複製為提示詞、本機安裝**

- 筆記編輯器右鍵新增「複製為提示詞」，快捷鍵為 Shift+Cmd+C。將選取文字複製成純文字，區塊間只加一個換行，保留手動分行和刻意留白。既有右鍵選單設定會自動加入新指令。
- 兩組 TypeScript 型別檢查與 production build 通過。已以 ProseMirror 文件驗證一般段落、手動分行、空白段落、部分選取、巢狀區塊和無選取狀態，並驗證舊版選單設定的合併行為。未手動操作右鍵選單、快捷鍵或貼到 AI Agent。
- 使用 Developer ID 簽署 Universal 本機版本，含 hardened runtime 與時間戳記。安裝版深度嚴格簽章檢查通過，已開啟並確認程序正在執行。本機安裝略過公證與 DMG。CDHash：146480a74b9e337d4dfa0ce6cdb850eaa5412b1c。程式提交：8997190。

**2026-11-27：微調面板快捷鍵 Opt+Cmd+T、本機安裝**

- 應用程式選單的「微調面板⋯」加上快捷鍵 Opt+Cmd+T（原本沒有快捷鍵）。
- 驗證：兩組 TypeScript 型別檢查與 production build 通過。快捷鍵未實際按過。
- 使用 Developer ID 製作 Universal 本機版本，含 hardened runtime 與時間戳記，略過公證與 DMG。安裝版深度嚴格簽章檢查通過並啟動。CDHash：690ffdf502a7e177e7e20a688f107df4711ff389。

**2026-11-23：MD 匯出移除空白行標記、本機安裝**

- 修正：存成或匯出 `.md` 時，筆記中的空白段落不再寫成 `<!-- simple-note:blank-line -->` 註解，改為多輸出空行（k 個空白段落輸出 k + 1 個空行）；載入時原本就會把連續空行還原成空白段落。舊檔內的標記仍可正常讀取。
- 驗證：兩組 TypeScript 型別檢查與 production build 通過。未在 App 內實際匯出並比對檔案內容。
- 使用 Developer ID 製作 Universal 本機版本，含 hardened runtime 與時間戳記，略過公證與 DMG。安裝版深度嚴格簽章檢查通過並啟動。CDHash：bfb24c00fc2a411bc171a61afe0d616473de36ee。程式提交：f253594。

**2026-11-13：分頁拖出視窗外變新視窗、本機安裝**

- 新增：分頁拖到所有視窗之外放開會開成新視窗，游標落在新視窗第一個分頁上；視窗只有一個分頁時改為移動視窗本身。拖到另一個視窗的分頁列合併沿用原本功能。
- 驗證：兩組 TypeScript 型別檢查與 production build 通過。未以實體滑鼠測試拖出與合併。
- 使用 Developer ID 製作 Universal 本機版本，含 hardened runtime 與時間戳記，略過公證與 DMG。安裝版深度嚴格簽章檢查通過並啟動。CDHash：9dd5d6d3f905a92a00ede2b6748a46cd2d5fa6a6。程式提交：62aa7ac。

**2026-11-12：移除數學模式、本機安裝**

- 移除：數學模式整組功能，包含 `src/renderer/src/math/`（parser、evaluator、overlay）、編輯器的 `simple-note-math` plugin、「檢視 → 切換數學模式」選單與 Shift+Cmd+M 快捷鍵、store 的 `mathMode`、只放數學徽章的 `.status-bar`，以及相關 CSS 變數與樣式。文件（CLAUDE.md、AGENTS.md、README）同步刪除相關段落。
- 驗證：兩組 TypeScript 型別檢查與 production build 通過；安裝版以 System Events 確認「檢視」選單只剩縮放、全螢幕與開發者工具。未手動測試編輯器其他功能。
- 使用 Developer ID 製作 Universal 本機版本，含 hardened runtime 與時間戳記，略過公證與 DMG。安裝版深度嚴格簽章檢查通過並啟動。CDHash：ac33701604f5249fdf02517cfd940355b78acbd3。程式提交：38ab48d。

**2026-11-10：分頁選單點擊與未儲存筆記 MD 匯出修正、本機安裝**

- 修正：分頁右鍵選單改透過 portal 掛在 document.body，並明確排除 Electron 視窗拖曳區，避免選單按鈕的滑鼠事件遭攔截。未儲存筆記也能直接匯出 MD，保留特殊格式遺失提醒。
- 驗證：兩組 TypeScript 型別檢查、production build 與 git diff --check 通過。在獨立 Electron 45 測試視窗，以 CDP 滑鼠事件驗證複製分頁、重新命名、全部儲存、MD 匯出選單操作；確認選單掛在 body 且為 no-drag。以原生儲存對話框完成未儲存筆記匯出，核對 MD 含「MD 匯出測試 123」。未逐一測試關閉分頁、開啟在新視窗及另存新檔；未以實體滑鼠重測 macOS 視窗拖曳攔截。
- 使用 Developer ID 製作 Universal 本機版本，含 hardened runtime 與時間戳記，略過公證與 DMG。安裝版深度嚴格簽章檢查通過並啟動；保留舊版於 /private/tmp/Simple Note-before-tab-menu-fix.app。CDHash：ad8270e2514999f648fbf25160e1d0a7d4a2c96f。程式提交：fe19664。

**2026-11-10：Electron 45 本機安裝**

- 內容為提交 d0e1ade：Electron 32.3.3 升級到 45.2.3，preload 的剪貼簿改經 main 的 `clipboard:readText`／`clipboard:writeText` IPC。
- 驗證：兩組 TypeScript 型別檢查與 production build 通過；封裝內 Electron Framework 版號為 45.2.3，app.asar 含剪貼簿 IPC 與 `will-navigate` 防護。升級本身的 CDP 實測在 arm64 測試版完成；簽章後的 Universal 版只確認能啟動且主程序與渲染程序持續執行，未做互動測試。未測試：注音輸入、「開啟…」對話框是否記住資料夾。
- 使用 Developer ID 製作 Universal 本機版本，含 hardened runtime 與時間戳記，依本機模式略過公證與 DMG；/Applications 安裝版深度嚴格簽章檢查通過並已啟動。CDHash：a5d2158f8439563f69ed564dcd598fb8ca01f78d。

**2026-11-10：專案體檢修正、安全更新與本機安裝**

- 修正：「編輯」選單的簡體轉繁體、半形標點轉全形、清除所有格式、字數統計原本送出 `simple-note:command` 後無人接收，現由作用中分頁的 ContextMenu 處理。未命名筆記只含圖片、分隔線、表格或巢狀內容時，關閉前會正確提示儲存。寫檔失敗改為跳出錯誤對話框。轉存 `.snote`／`.ssheet` 遇到同名檔案改用「名稱 2」，不覆蓋。從 Finder 拖入 `.snote`／`.ssheet`／`.md`／`.txt`／`.csv` 到視窗任何位置都會開成分頁，main 端加上 `will-navigate` 防護。試算表刪除被參照的列欄後顯示 `#REF!`。斜線選單「引言」快捷鍵標示改為 ⇧⌘D。
- 效能與清理：DocumentView 與 SheetView 以 memo 包裝，分頁列改用 shallow 比對；`opencc-js`、`pinyin-pro` 與嘸蝦米字典改為第一次使用時才載入，renderer 主程式由 5.0 MB 降到 3.6 MB；移除未使用的程式碼與 `.drag-bar` 樣式，README 改寫。
- 相依套件：`npm audit fix` 把 `prosemirror-view` 升到 1.42.9 (修補貼上內容的 XSS)。`@tiptap/core` 與 `uuid` 的公告受 BlockNote 0.40 限制，尚未解決。
- 驗證：兩組 TypeScript 型別檢查與 production build 通過；arm64 測試版以 CDP 實測選單命令 (簡轉繁、半形轉全形、字數統計)、嘸蝦米查碼、貼上圖片後出現未存檔圓點、拖入 `.csv` 與 `.snote` 開成分頁、`location.href` 導覽被攔下、輸入與貼上 HTML 等基本編輯；以 tsx 測試 `#REF!`。未測試：注音輸入、存檔失敗對話框、拼音查詢、從原生選單實際點選命令。
- 使用 Developer ID 製作 Universal 本機版本 (Electron 32.3.3)，依本機模式略過公證與 DMG；建置時另一個工作階段正在同一資料夾升級 Electron，已解開 app.asar 確認內容為提交 d9cd177。/Applications 安裝版深度嚴格簽章檢查通過並已啟動。CDHash：3e8bdda9f9961ece53ac6e240a249b647bea3d5a。

**2026-11-09：試算表填滿控點與 F4 絕對參照、本機安裝**

- 試算表選取範圍右下角新增 Excel 式填滿控點：拖曳時以灰色虛線框預覽，放開後依主要方向 (上下或左右) 循環複製來源格，公式的相對參照隨位移調整，`$` 鎖定的參照不變，可復原。
- 編輯公式時按 F4 切換游標所在參照：A1 → $A$1 → A$1 → $A1 → A1，範圍 (A1:B3) 兩端一起切換，字串內的文字不受影響。Mac 鍵盤若 F4 被系統功能占用，需搭配 fn。
- 驗證：兩組 TypeScript 型別檢查通過；以 tsx 測試 `cycleAbsoluteAt` 循環與 `shiftRelative`；arm64 測試版以 CDP 實際拖曳 D2 控點到 D5，得到 700、1700、7700、8500，選取變為 D2:D5；在 E2 輸入 =B2*C2 後按兩次 F4 得到 =B2*$C$2、=B2*C$2。未測試向上／向左填滿與雙擊控點 (雙擊無動作)。
- 使用 Developer ID 製作 Universal 本機版本，依本機模式略過公證與 DMG；/Applications 安裝版深度嚴格簽章檢查通過並已啟動。CDHash：c3c753b92af21cbe61aadb33c7fbf3eed110b01d。

**2026-11-06：貼成純文字快捷鍵與本機安裝**

- 將應用程式選單、筆記編輯器與試算表的貼成純文字快捷鍵統一為 Shift + Option + Cmd + V，移除原本自訂的 Shift + Cmd + V 綁定。保留以實體按鍵 code 判斷，避免 Option 改變按鍵字元造成失效。
- 驗證：兩組 TypeScript 型別檢查、production build 與 git diff --check 通過；已確認封裝內選單使用新快捷鍵。未執行實際鍵盤互動測試。
- 使用 Developer ID Application: Mu-Hua Wang (7Y3SNMCD34) 製作 Universal 本機版本，含 hardened runtime 與時間戳記；依本機模式略過公證與 DMG。
- 建置產物與 /Applications/Simple Note.app 的深度嚴格簽章檢查均通過，app.asar 完全一致；已用 open 啟動安裝版，並確認持續執行。CDHash：30e0907a37ce5793759135597fda59a9621ccced。
- 沙箱內 codesign 曾誤報 invalid signature，於沙箱外重新驗證通過。
