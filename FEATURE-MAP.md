# RekAI 機能地図（FEATURE-MAP）

測定基準: 2026-12-14、基礎コミット `7bf14f683e8933c79aa02f8aef430e5e877eb8e8` の現行コード。識別子は `index.html` / `sw.js` / `desktop/main.js` / `tests/` に対する grep で実在を確認した。初期 state は日本語だが、未保存時は `navigator.language` に応じて `langSel` の 5 言語へ切り替わる。

## 1. 機能一覧

### 利用者向け機能

| 機能 | 到達方法 / 入口 | 操作対象の識別子 | 備考 |
|---|---|---|---|
| UI 言語切替 | 右上の「言語」セレクト | `langSel`, `applyI18n`, `REKAI.LANGS`, `REKAI.STRINGS` | 日本語・English・Español・中文・한국어。選択は `rekai.lang.v1` に保存。未保存時は `navigator.language` の先頭 2 文字、非対応なら英語。 |
| 接続先の手動設定 | 右上「設定」→ プリセット / URL / モデル / APIキー →「保存」 | `openSettingsBtn`, `settingsDlg`, `presetSel`, `endpointInput`, `modelInput`, `apiKeyInput`, `saveSettingsBtn`, `closeSettingsBtn`, `validateSettings` | OpenAI 互換 `/chat/completions` を持つ接続先。設定は `rekai.settings.v1` にだけ保存。URL は http/https 形式だけを検証し、接続先の信頼性は利用者設定に委ねる。 |
| 接続先プリセット | 設定ダイアログの「プリセット」 | `presetSel`, `REKAI.PRESETS`, `presetById` | `custom`, `pasture`, `ollama`, `lmstudio`, `openai`。custom 以外を選ぶと endpoint を入力し、プリセットにモデルがあれば model も入力する。 |
| ローカル AI 自動検出 | 設定ダイアログの「自動で探す」 | `detectBtn`, `detectBusy`, `detectResult`, `runDetection`, `probeCandidate`, `detectCandidates`, `buildModelsUrl`, `parseModelsResponse`, `pickModel` | Pasture → Ollama → LM Studio の順。ループバックの `/models` を GET するだけで APIキーは付けない。1 候補あたり 2.5 秒。見つけただけでは保存しない。 |
| 検出結果の採用 | 自動検出結果の「この接続先を使う」 | `renderDetect`, `applyDetected`, `saveSettingsFromForm` | 表示された endpoint / model をフォームへ入れ、そのまま保存してダイアログを閉じる。 |
| 未検出時の導入手順とコマンドコピー | 「自動で探す」で何も見つからなかったときの案内 | `renderDetect`, `localSetupCommands`, `cmdRow` | `ollama pull llama3.2-vision`, `lms server start --cors` 等を表示。コピーボタンは動的生成で固定 id は無い。 |
| 送信前確認のオン/オフ | 設定ダイアログの「送信前に、送る内容を確認する」 | `confirmInput`, `confirmBeforeSend`, `REKAI.confirmEnabled` | 既定はオン。オフにすると「調べる」直後に送信する。 |
| 画面取り込み | 「画面を取り込む」 | `captureBtn`, `captureScreen`, `screenVideo`, `toSourceCanvas` | `getDisplayMedia({ video: true, audio: false })` で 1 フレームだけ取得し、350 ms 待って canvas 化後に全トラック停止。失敗時は理由を表示。OS/ブラウザの画面選択 UI の操作数は環境依存。 |
| 画像選択 / 撮影 | 「画像を選ぶ／撮る」→ OS のファイル選択 | `pickBtn`, `fileInput`, `takeImageBlob`, `blobToSource`, `setSource` | `input type="file" accept="image/*"`。モバイルでは撮影もブラウザ/OS が提示し得る。20 MiB 上限の共通入口を通る。 |
| 画像貼り付け | 画像をコピーした状態で Ctrl+V / ⌘V | `document.addEventListener('paste', ...)`, `takeImageBlob` | 専用ボタンや要素 id は無い。clipboard 内の最初の `image/*` を共通入口へ送る。 |
| 他アプリからの共有（PWA） | インストール済み PWA に対し OS の共有シートから画像/テキストを共有 | `manifest.webmanifest` の `share_target`, `sw.js` の `handleShare`, `registerServiceWorker`, `consumeShared`, `sharedQuestionText` | Service Worker が `/share-target` への POST を端末内 Cache API の受信箱に置き、アプリが 1 回だけ消費して削除。画像は通常取り込みと同じ経路。テキストは質問欄に入る。`file://` やデスクトップ版では無効。 |
| 画像を外す | 「画像を外す」 | `clearImageBtn`, `setImage` | プレビューと送信画像を消し、メモリ内の切り出し元フレームも破棄。 |
| 送信範囲の切り出し | 「範囲を選ぶ」→ 画像上をドラッグ | `cropBtn`, `preview`, `cropBox`, `onCropDown`, `onCropMove`, `onCropUp`, `selectionToSource`, `encodeView` | 切り出しは端末内。送るのは選択範囲だけ。縦横 12 px 未満のドラッグは無効。ネストした切り出しは現在の view 基準。 |
| 切り出し解除 | 「全体に戻す」 | `uncropBtn`, `encodeView` | 切り出し後だけ有効。送信画像を全フレーム（最大辺 1280 px へ縮小したもの）へ戻す。 |
| テキスト質問 | 「質問する」のテキスト欄 | `question` | 画像ありで空欄のまま送ると `defaultQuestion`（画像内容を尋ねる文）を使う。手入力質問にはアプリ側の明示的な長さ上限は無い。 |
| 音声入力 | 「音声で入力」/「音声入力を止める」 | `micBtn`, `toggleMic`, `SpeechRecognition`, `webkitSpeechRecognition`, `REKAI.SPEECH_LANG` | ブラウザの Web Speech API。`interimResults=false`, `maxAlternatives=1`。認識結果は質問欄へ追加。ブラウザ依存で外部処理される場合があり、Electron では使えないことがある。 |
| 質問送信 | 「調べる」 | `askBtn`, `ask`, `buildRequestBody`, `buildChatUrl`, `buildHeaders`, `send` | 設定未完了ならエラーを出して設定を開く。OpenAI 互換 endpoint へ POST。画像ありでは text/image part を持つ `content` 配列、画像なしでは文字列。 |
| 送信前の内容確認 | 「調べる」後の「送信内容の確認」ダイアログ | `confirmDlg`, `confirmList`, `confirmImg`, `confirmSendBtn`, `confirmCancelBtn`, `openConfirm`, `describeOutgoing`, `confirmSend` | 実際に組み立てた request body から、URL・ローカル/外部・非暗号化 http 警告・model・画像とサイズ・質問・文脈履歴件数・APIキー有無を表示。「送信する」まで通信しない。キャンセル時は `sendCanceled`。 |
| 送信中キャンセル | 送信中に表示される「やめる」 | `cancelAskBtn`, `cancelAsk`, `AbortController`, `askFailureKind` | ユーザー中断は timeout や失敗として扱わず、履歴にも残さない。 |
| 回答表示 | 「回答」カード | `answer`, `parseChatResponse`, `send` | 回答は `textContent` で表示。空回答・形式不正・HTTP/API エラーは status に理由を表示。 |
| 回答読み上げ / 停止 | 「読み上げる」「止める」 | `speakBtn`, `stopSpeakBtn`, `speak`, `stopSpeak`, `speechSynthesis` | 最新回答を UI 言語に対応する speech lang で読み上げ。ブラウザ/OS 依存。 |
| 履歴の自動保存と表示 | 回答成功後、「履歴」カード | `historyList`, `historyEmpty`, `renderHistory`, `makeEntry`, `trimHistory`, `saveHistory` | 質問・回答・時刻だけを `rekai.history.v1` に保存。画像は保存しない。新しい順に表示。 |
| 履歴消去 | 「履歴を消す」 | `clearHistoryBtn` | メモリと `rekai.history.v1` を空にし、壊れた履歴の退避キーも削除する。 |
| 履歴書き出し | 「履歴を書き出す」 | `exportHistoryBtn`, `exportHistory`, `REKAI.exportHistory`, `historyFileName` | 端末内ダウンロード。形式 `rekai-history`, version 1 の JSON。ファイル名は `rekai-history-YYYY-MM-DD.json`。 |
| 履歴読み込み | 「履歴を読み込む」→ JSON 選択 | `importHistoryBtn`, `historyFileInput`, `importHistoryFile`, `parseHistoryFile`, `mergeHistory` | 既存履歴と重複排除して timestamp 順に統合。最終的に 50 件上限。追加件数と実際に残った件数が違う場合は両方を表示。 |
| 壊れた履歴の部分復旧 / 退避 | 起動時に自動 | `loadStoredHistory`, `parseStoredHistory`, `backupCorruptHistory`, `HISTORY_CORRUPT_BACKUP_KEY` | JSON 破損・配列でない・不正要素がある場合、読める要素だけで起動。元の文字列を `rekai.history.v1.corrupt-backup` に退避し、退避成否を表示。 |
| 状態・エラー通知 | 画面上部の通知領域 | `status`, `showStatus`, `showError`, `errorText`, `classifyHttpError`, `ERROR_KEY` | network/auth/not-found/rate-limit/server/bad-request/timeout/bad-response/empty-answer 等を黙らず表示。 |
| 端末内保存・テレメトリなし | 全体の動作条件 | `REKAI.config`, `storageGet`, `storageSet`, `storageRemove`, `LS_SETTINGS`, `LS_HISTORY`, `LS_LANG` | 設定・履歴・言語は localStorage のみ。`REKAI.config` は `singleFile`, `zeroDep`, `localFirst`, `zeroTelemetry`。外部スクリプトなし。 |
| PWA インストール / オフライン起動 | http/https 配信されたアプリをブラウザからインストール | `manifest.webmanifest`, `registerServiceWorker`, `sw.js`, `APP_SHELL`, `SHELL_CACHE` | Service Worker は http/https のときだけ登録。シェルはネットワーク優先でキャッシュし、失敗時は cache を使う。 |
| デスクトップアプリ起動 | `npm start` | `desktop/main.js`, `createWindow`, `APP_FILE`, `APP_URL` | `index.html` を無改造で Electron に読む。初期ウィンドウ 1100×950。配布形態は Windows portable `.exe` / macOS `.zip` / Linux `.AppImage`。 |
| デスクトップ版の隔離・遷移制御 | デスクトップ版として起動したとき自動 | `hardenSession`, `MEDIA_PERMISSIONS`, `isAppUrl`, `openExternalIfWeb` | contextIsolation 有効、nodeIntegration 無効、sandbox 有効、preload なし。権限は `media` / `display-capture` のみ。新規ウィンドウと外部遷移を止め、http/https は OS の既定ブラウザへ渡す。二重起動は既存窓を前面化。 |
| デスクトップ版ビルド | `npm run dist:win` / `dist:mac` / `dist:linux` | `package.json` の `scripts` と `build` | electron-builder を使用。出力先 `dist-desktop/`。この地図ではビルド成果物の実測はしていない。 |

### 検証・開発用の入口（利用者機能ではない）

| 入口 | 識別子 | 備考 |
|---|---|---|
| 核ロジック名前空間 | `window.REKAI` / Node テスト内の `R` | `index.html` の `REKAI CORE` 区間。リクエスト組み立て、応答パース、設定検証、履歴、i18n などの純ロジック。 |
| UI 検証フック | `window.RekAIApp` | `state`, `setImageDataUrl`, `ask`, `cancelAsk`, `detect`, `consumeShared`, `version` を公開。自動検証とデバッグ用。 |
| 単体テスト | `tests/run-tests.js` | 依存ゼロ。`node tests/run-tests.js` または `npm test`。CI で Node 20/22 に実行される。 |
| Electron 実 UI 検証 | `tests/electron-verify.js` | CI では実行されない。モック応答で設定→画像→確認→回答を検証し、crop・履歴・share も触る。実行すると `docs/screenshot-*.png` を書き換える。 |

## 2. 核の流れ（最初の成功まで）

ここでの「最初の成功」は、初回起動状態から、画像つきの質問に対する最初の回答が `answer` に表示され、画像を含まない履歴が 1 件できることとする。

### 実測値（このレーンで実行）

条件: Linux + xvfb、Electron 45.3.4、`index.html` を実ウィンドウで表示。ネットワーク境界だけをモックし、Ollama 相当の `/models` と `/chat/completions` を返した。実 AI・実 OS ピッカーは使っていない。クリップボードには `icon-192.png` を置き、貼り付け操作で取り込んだ。操作は DOM の click / Electron `webContents.paste()` で発火した自動 UI 操作であり、人間のマウス移動量は測っていない。

| # | 実測した操作 | 識別子 | 結果 |
|---:|---|---|---|
| 1 | 「設定」を押す | `openSettingsBtn` | `settingsDlg` が開く |
| 2 | 「自動で探す」を押す | `detectBtn` | Ollama 相当の endpoint と `llama3.2-vision` が見つかる |
| 3 | 検出結果の「この接続先を使う」を押す | `renderDetect` が生成する button / `applyDetected` | 設定保存、ダイアログが閉じる |
| 4 | 画像を貼り付ける | document paste listener / `takeImageBlob` | 画像が JPEG 化され preview に出る |
| 5 | 質問を空欄のまま「調べる」を押す | `askBtn`, `ask` | `defaultQuestion` が使われ、送信前確認が開く（まだ送信なし） |
| 6 | 「送信する」を押す | `confirmSendBtn`, `confirmSend`, `send` | モック回答が表示され、履歴 1 件が画像なしで保存される |

**実測操作数: 6 操作**。所要時間はモック環境で `elapsed_ms=1056`、確認 9 件中 9 件合格。コピー元画像を OS 側でクリップボードへ入れる操作と AI の実応答時間は含まない。

### 設計上の値（コードと wiring からの計数）

| 経路 | 設計上の操作数 | 計数条件 / 未検証部分 |
|---|---:|---|
| 初回・自動検出・貼り付け | 6 | 上の実測と同じ経路。人間操作でも、画像が既にクリップボードにある・自動検出が成功・確認ダイアログ既定オン・空欄質問を使うなら同数のはず。実ブラウザでは未検証。 |
| 初回・手動プリセット・貼り付け | 6 | 「設定」→プリセット選択→「保存」→貼り付け→「調べる」→「送信する」。custom endpoint を手入力する場合は endpoint/model の入力行数だけ増える（APIキーも入れるならさらに +1）。 |
| 初回・自動検出・画面取り込み | 6 + OS/ブラウザの画面選択 | 「設定」→「自動で探す」→「この接続先を使う」→「画面を取り込む」→「調べる」→「送信する」。画面共有ピッカーの操作数は OS/ブラウザ依存で未検証。 |
| 設定済み・画像貼り付け | 3 | 貼り付け→「調べる」→「送信する」。送信前確認をオフにしていれば 2。 |
| 質問を入力する場合 | 上記 +1 | テキスト入力を 1 操作として数える。音声入力を使う場合は音声開始/停止の扱いが環境依存なので未計測。 |

## 3. 上限と定数

| 定数 / 値 | 実効値 | 識別子・根拠 | 備考 |
|---|---:|---|---|
| アプリ版数 | 1.0.0 | `REKAI.version` | この地図では変更しない。 |
| 送信画像の最大辺 | 1280 px | `REKAI.MAX_IMAGE_EDGE`, `encodeView` | 縮小のみで拡大しない。JPEG 化し quality は `0.85` のリテラル。 |
| 切り出し元フレームの最大辺 | 3840 px | `REKAI.MAX_SOURCE_EDGE`, `toSourceCanvas` | メモリ内だけ。永続化しない。 |
| 切り出し最小ドラッグ | 縦横 12 px | `REKAI.MIN_CROP_PX`, `selectionToSource` | プレビュー表示 px。どちらかが 12 px 未満なら無効。 |
| 画像入力バイト上限 | 20 MiB = 20,971,520 bytes | `REKAI.MAX_SHARE_IMAGE_BYTES`, `sw.js` の `MAX_SHARE_IMAGE_BYTES`, `shareImageAcceptable` | 共有だけでなくファイル選択・貼り付けも同じ関数を通るため実効上限は同じ。ちょうど 20 MiB は受理、0 byte・20 MiB+1・非 `image/` は拒否。 |
| 共有テキストの質問欄 prefill 上限 | 2,000 UTF-16 code units | `REKAI.SHARE_QUESTION_MAX`, `sharedQuestionText` | title/text/url を改行連結して切り詰める。サロゲートペアを壊さない。 |
| 手入力質問の長さ | アプリ側の明示上限なし | `question`（`maxlength` なし） | 接続先・ブラウザ・メモリ側の制約は未確認。共有 prefill の 2,000 上限とは別。 |
| 履歴保持件数 | 50 件 | `REKAI.MAX_HISTORY`, `trimHistory` | 古い方を落とす。export は現在保持している件数だけ。 |
| 履歴 q/a それぞれの長さ | 10,000 UTF-16 code units | `REKAI.MAX_HISTORY_TEXT_LENGTH`, `truncateText` | 切り詰めは surrogate pair を分断しない（末尾 high surrogate を落とす）。 |
| 文脈として送る履歴 | 最大 3 ターン | `REKAI.HISTORY_CONTEXT_TURNS`, `buildRequestBody` | 1 ターンは user/assistant の組。現在の質問を含めると messages は最大 7 件（設計上の導出値）。 |
| 質問送信 timeout | 120,000 ms（120 秒） | `REKAI.REQUEST_TIMEOUT_MS`, `send` | timeout とユーザー cancel は `askFailureKind` で区別。 |
| 自動検出 timeout | 2,500 ms / 候補 | `REKAI.DETECT_TIMEOUT_MS`, `probeCandidate` | Pasture → Ollama → LM Studio。直列。全体最長は設計上 7.5 秒 + 通信/描画時間。 |
| 自動検出対象 | 3 件 | `REKAI.DETECT_CANDIDATE_IDS` | `pasture`, `ollama`, `lmstudio`。OpenAI は自動検出しない。 |
| vision 判定ヒント | 12 個 | `REKAI.VISION_HINTS`, `looksVisionCapable` | `vision`, `llava`, `multimodal`, `-vl`, `vl-`, `moondream`, `minicpm-v`, `pixtral`, `gpt-4o`, `gemma3`, `cogvlm`, `internvl`。ヒューリスティックで能力保証ではない。 |
| 履歴ファイル上限 | 5 MiB = 5,242,880 bytes | `REKAI.MAX_HISTORY_FILE_BYTES`, `importHistoryFile`, `parseHistoryFile` | UI は `file.size` を byte で事前拒否。parser は `text.length` を同じ数値で比較する。parse 時の件数上限は無く、merge 後に 50 件へ揃う。 |
| 履歴ファイル形式 | `rekai-history` / version 1 | `REKAI.HISTORY_FILE_FORMAT`, `HISTORY_FILE_VERSION` | 形式違い・version 違い・空・JSON 不正は読み込まない。 |
| 画面取り込み待ち | 350 ms | `captureScreen` 内の `setTimeout` | video の実フレーム露出待ち。OS ピッカー待ち時間ではない。 |
| 音声認識 | alternatives 1、途中結果なし | `toggleMic` の `maxAlternatives`, `interimResults` | Web Speech API 依存。デスクトップ版では失敗し得る。 |
| プリセット endpoint | 5 件 | `REKAI.PRESETS` | Pasture `http://localhost:8080/v1`、Ollama `http://localhost:11434/v1`、LM Studio `http://localhost:1234/v1`、OpenAI `https://api.openai.com/v1`、custom 空。 |
| 既定モデル例 | 2 件 | `REKAI.PRESETS` | Ollama `llama3.2-vision`、OpenAI `gpt-4o-mini`。Pasture/LM Studio/custom は空。 |
| 送信前確認 | 既定オン | `confirmBeforeSend: true`, `confirmInput checked`, `confirmEnabled` | `false` のときだけ確認を省略。 |
| localStorage キー | 常時 3 件 + 退避 1 件 | `rekai.settings.v1`, `rekai.history.v1`, `rekai.lang.v1`, `rekai.history.v1.corrupt-backup` | 退避キーは履歴破損時だけ使われる。画像はいずれにも保存しない設計。 |
| PWA 共有受信箱 | cache 1 件、key 2 件 | `SHARE_INBOX_CACHE`, `SHARE_IMAGE_KEY`, `SHARE_META_KEY` | cache 名 `rekai-share-inbox`、key は `__rekai_shared_image` / `__rekai_shared_meta`。消費時に削除。 |
| share target path | `/share-target` | `SHARE_ACTION_SUFFIX`, manifest `share_target.action` | POST multipart。GET は対象外。 |
| Service Worker 版 | `1.0.0+1` | `SW_VERSION`, `SHELL_CACHE` | shell cache 名は `rekai-shell-1.0.0+1`。`APP_SHELL` は 6 エントリ。 |
| Electron 初期窓 | 1100 × 950 px | `createWindow` | `desktop/main.js` の固定値。 |
| Electron 許可権限 | 2 種 | `MEDIA_PERMISSIONS` | `media` と `display-capture` のみ許可。他は拒否。 |

## 4. 確かめ方

### この地図の識別子と定数を再確認する

```bash
# UI id の実在確認
rg -n 'id="(langSel|openSettingsBtn|captureBtn|pickBtn|clearImageBtn|cropBtn|uncropBtn|question|micBtn|askBtn|cancelAskBtn|answer|speakBtn|stopSpeakBtn|clearHistoryBtn|exportHistoryBtn|importHistoryBtn|settingsDlg|detectBtn|confirmDlg)"' index.html

# 主要関数の実在確認
rg -n 'function (captureScreen|takeImageBlob|consumeShared|ask|openConfirm|send|cancelAsk|renderHistory|exportHistory|importHistoryFile|toggleMic|speak|stopSpeak|openSettings|saveSettingsFromForm|runDetection|renderDetect|applyDetected)' index.html

# 上限値の実在確認
rg -n 'MAX_IMAGE_EDGE|MAX_SOURCE_EDGE|MIN_CROP_PX|MAX_HISTORY_TEXT_LENGTH|HISTORY_CONTEXT_TURNS|REQUEST_TIMEOUT_MS|DETECT_TIMEOUT_MS|SHARE_QUESTION_MAX|MAX_SHARE_IMAGE_BYTES|MAX_HISTORY_FILE_BYTES' index.html sw.js
```

### テストで再測定する

```bash
node tests/run-tests.js   # または npm test
```

2026-12-14 に基礎コミットで実行した結果は `RekAI tests: 511 passed, 0 failed`。この地図追加後にも同じコマンドを実行し、`511 passed, 0 failed` を確認した。2026-12-16 の JPEG SOF 走査修正後は `576 passed, 0 failed`、2026-12-17 の JPEG 走査上限追加後は `587 passed, 0 failed`、2026-12-20 の BMP OS/2 v2 短縮ヘッダ修正後は `599 passed, 0 failed` を確認した。2026-12-20 の第223波（BMFF box size・JPEG 走査・履歴 merge・AVIF sparse 走査・decode 後 pixel cap 修正）後は `633 passed, 0 failed` を確認した。2026-12-20 の第259波（設定破損・送信/検証・共有 cache・画面 capture 修正）後は `672 passed, 0 failed` を確認した。CI は Node 20/22 で同じ `node tests/run-tests.js` を実行する。

実 UI の再検証には `tests/electron-verify.js` がある。Electron 実行環境を用意し、例として `xvfb-run -a <electron-binary> tests/electron-verify.js` で実行する。これは CI 対象外で、実行すると `docs/screenshot-confirm.png`, `docs/screenshot-en.png`, `docs/screenshot-ja.png` を書き換える点に注意する。実 API には接続しない。

### 最初の成功までの操作数を数え直す

1. 初回状態にする（`rekai.settings.v1`, `rekai.history.v1`, `rekai.lang.v1` が無い状態）。
2. ローカル AI を起動するか、OpenAI 互換 `/models` `/chat/completions` を返すモックを用意する。
3. 画像を事前にクリップボードへ入れる。
4. アプリで次を数えながら行う: `openSettingsBtn` → `detectBtn` → 検出結果の利用ボタン → 貼り付け → `askBtn` → `confirmSendBtn`。
5. `answer` に回答、`historyList` に 1 件、localStorage に `data:image` が無いことを確認する。

このレーンでは上記を Electron 実ウィンドウで自動発火して 6 操作を実測した。実測値はモック応答での到達確認であり、実モデルの回答品質・応答時間・実 OS の画面共有ピッカー・実 OS 共有シート・実音声入力/読み上げは未検証。デスクトップ版ビルド成果物も未検証。

### ファイル存在の不変条件

追加前の grep では、`tests/` がルートのファイル一覧や `FEATURE-MAP.md` の不在を固定している形は見つからなかった。存在確認があるのは `manifest.webmanifest`、manifest が参照する icon、`sw.js`、および Electron 検証が自分で書いた `docs/screenshot-*.png` に限られる。したがって `FEATURE-MAP.md` 追加自体を拒否する不変条件は無いと判断した。
