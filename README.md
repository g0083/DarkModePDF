# PDF Studio (DarkModePDF)

**PDFファイル自体をダークモード化して書き出せる**、100%端末ローカル処理の多機能PDFツールボックスです。
Androidアプリ版（React Native / Expo）と、インストール不要ですぐに使える **Web / PWA版（React / Vite）** の両方を提供しており、デザイン・変換コア・全8ツールの機能を統一しています。

## 開発の背景（なぜ作ったか）

PDFをダークモード表示で **閲覧するだけ** のビューアアプリは以前から数多く存在していましたが、**PDFファイルそのものをダークモード化して新しいPDFとして出力できるアプリ** はほとんどありませんでした。

PDF本体を黒背景・白文字に変換して書き出せるようにすることで、普段使っている **任意のノートアプリ**（Goodnotes・Samsung Notes・OneNote・Notability など）や好きなPDFリーダーにそのまま取り込み、ノートへの書き込み・学習・閲覧をダークモードのまま行えるようになります。この「閲覧に閉じないダークモード化」を起点に、日常のPDF作業をローカル完結で行える8つのツールへ拡張しました。

## Web / PWA版（ブラウザですぐに使う）

インストール不要で、PC・スマートフォンのブラウザから全8ツールを利用できます。すべての処理はブラウザ内で完結し、PDFファイルが外部サーバーへ送信されることはありません。

- **Web / PWA版を開く**: [https://g0083.github.io/DarkModePDFonWEBandPWA/](https://g0083.github.io/DarkModePDFonWEBandPWA/)
- **Web / PWA公開リポジトリ**: [g0083/DarkModePDFonWEBandPWA](https://github.com/g0083/DarkModePDFonWEBandPWA)
- **主な特徴**:
  - モバイルアプリ版と同じ **Swiss Minimal / Bento Utility** デザイン・全8ツールを搭載
  - **PWA対応**: ホーム画面へ追加してオフライン動作可能
  - **ブラウザ内履歴（IndexedDB）**: 変換したPDF・画像をブラウザ内に保持し、履歴画面から直接プレビュー・再ダウンロード・共有が可能
  - **アプリ内戻るナビゲーション**: 端末・ブラウザの「戻る」操作でもページ離脱せずアプリ内の前画面／モーダル終了として動作
  - **広告なし**: 画面を遮るバナー広告を無効化したクリーンな表示

## Android版 APK のダウンロード

Android実機へ直接インストールする場合は、以下のAPKを利用できます。

- **[PDFStudio-latest-arm64.apk をダウンロード](https://github.com/g0083/DarkModePDF/raw/main/releases/PDFStudio-latest-arm64.apk)**

> [!NOTE]
> - 対応端末: Android 7.0 (API 24) 以上（arm64-v8a対応）
> - 初回インストール時は端末設定で「提供元不明のアプリのインストール」を許可してください。

## 主な機能（モバイル版・Web版共通）

### 8つのツール（PDF 7 + 画像圧縮 1）
1. **ダークモード変換（Dark Mode）**
   - **スマート（推奨）**: 画像・図形の色を保持したまま、背景を黒・文字を白へ高精度に反転（トークナイザによる色演算子解析、CropBox原点対応、Form XObject再帰処理）。
   - **標準**: テキストと画像をすべて反転（`/ImageMask`・`/Indexed`・`/ICCBased` 安全処理対応）。
   - **ラスタライズ**: ページを画像化して反転し、特殊なレイアウト崩れを防止（Android版はネイティブ `PdfPageRenderer`、Web版は `pdf.js` + Canvas で高速描画）。
   - **単一・一括変換 & プレビュー**: 単一ファイル時は横スクロール全ページプレビュー、複数ファイル時はファイル一覧からタップして全画面横スクロールプレビューを確認可能。
2. **PDFを画像に変換（PDF to Image）**
   - 出力形式: **JPEG / PNG（可逆圧縮）/ WebP**
   - 解像度: **100 / 150 / 200 / 300 DPI**、画質: **10%〜100%**
   - サムネイル一覧から対象ページを視覚的に選択し、生成後はズーム対応の拡大プレビュー・個別保存／一括保存・共有が可能。
3. **画像圧縮（Image Compress）**
   - 複数画像（JPEG / PNG / WebP）をまとめてリサイズ・再エンコードし、ファイルサイズを削減。
   - 最大解像度: **元のサイズ / 500 / 1000 / 2000 px（長辺）**、出力形式: **JPEG / PNG / WebP**、画質: **10%〜100%**。
   - PDF to Image と同じ結果画面で、ズームプレビュー、個別／一括保存、共有に対応。元の容量と出力容量を表示し、容量が増えた場合も明示します。
   - 最大50枚、1枚30MB・6400万画素、入力／出力は各合計100MBまで。出力は長辺4096px・1600万画素以内です。「元のサイズ」にもこの上限が適用されます。
   - 非対応の出力形式はエラーとして通知し、別形式に無断で変更しません。PNGでは品質調整ができず、再圧縮で容量が増える場合があります。
4. **PDF結合（Merge）**
   - 複数PDFを追加して順序を上下に入れ替えながら1つに統合。
   - **ファイル別のページ選択プレビュー** を備え、各PDFから必要なページだけを選んで結合可能。
5. **ページ抽出（Split）**
   - サムネイル一覧・拡大プレビューを確認しながら、必要なページだけを選択して新しいPDFとして書き出し。
6. **ページ回転（Rotate）**
   - `+90° / +180° / +270°` の回転角を選択すると、横スクロール全ページプレビューへ即座に反映して確認可能。
7. **パスワード解除（Unlock）**
   - RC4 / AES-128 / AES-256 で暗号化されたPDFをパスワード入力で復号。入力後のライブ横スクロールプレビューに対応。
8. **パスワード保護（Protect）**
   - 横スクロールで内容を確認しながら、パスワードを設定してPDFを暗号化保存。

### UI・使いやすさ
- **Swiss Minimal / Bento Utility デザイン**: モノトーンサーフェス＋単色アクセントによる視認性の高いBentoグリッド構成。
- **テーマ切替**: 設定画面から **端末設定（デフォルト）／ライト／ダーク** を即時切替・永続化。
- **変換履歴の直接プレビュー・再共有**: ホームの「すべて見る」またはヘッダーアイコンから専用履歴画面を開き、変換済みPDF・画像の直接プレビュー、再共有／保存、個別削除・一括消去が可能。
- **統一された戻る操作**: 全サブ画面に「戻る」ボタンを配置し、Android端末の戻る操作・Webブラウザの戻る操作のどちらにも対応。

## リポジトリ構成

```text
DarkModePDF/
├── app/                # モバイル版画面 (Expo Router スタック構成)
├── components/         # モバイル版UIコンポーネント (AppHeader, HorizontalPdfPreview, ZoomableImage 等)
├── theme/              # モバイル版テーマコンテキスト & トークン
├── utils/              # モバイル版PDF処理アダプタ・設定ストレージ
├── plugins/            # AndroidネイティブPDFレンダラー Expo Config Plugin
├── shared/             # モバイル版・Web版 共通コア
│   ├── pdfCore.ts          # 純粋Uint8Array PDF変換・結合・抽出・回転エンジン
│   ├── customPdfDecrypt.ts # RC4 / AES-128 / AES-256 復号エンジン
│   └── tokens.ts           # 共通カラーパレット・余白・ツール型定義
├── web-app/            # Web / PWA版ソースコード (React + TypeScript + Vite + Tailwind CSS)
└── html/               # web-app の本番ビルド出力 (DarkModePDFonWEBandPWA へ配信)
```

## 技術スタック

- **共通コア (`shared/`)**: TypeScript, `pdf-lib`, `pako`, `@pdfsmaller/pdf-decrypt`, `@pdfsmaller/pdf-encrypt`, `aes-js`
- **モバイル版**: React Native, Expo (Expo Router), `react-native-pdf`, `react-native-pdf-thumbnail`, `react-native-gesture-handler`, `react-native-reanimated`, カスタムAndroidネイティブモジュール (`PdfPageRendererModule`)
- **Web / PWA版**: React 19, Vite, Tailwind CSS v4, `react-pdf` (`pdfjs-dist`), `react-dropzone`, IndexedDB, Service Worker

## 開発・ビルド手順

### モバイル版（Expo / Android）
```bash
npm install
npx tsc --noEmit
npx expo lint
npm run android
```

画像圧縮の回帰テストは、ルートで `npm run test:images` を実行します。共通の縮小計算に加え、アプリ／Webアダプタの正常処理・異常処理・一時データ解放をモック環境で検証します。実機のコーデック動作は別途確認が必要です。

### Web / PWA版（`web-app/`）
```bash
cd web-app
npm install
npm run dev      # ローカル開発サーバー
npm run build    # TypeScript検証 + ../html へ本番ビルド
npm run lint     # ESLint検証
```
