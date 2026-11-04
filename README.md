# PDF Studio (DarkModePDF)

多機能なPDFユーティリティアプリです。PDFのスマートダークモード変換、パスワード保護・解除、結合、ページ抽出、ページ回転などを端末ローカルで高速に実行できます。

---

## 📱 最新版 APK のダウンロード（Android実機インストール用）

以下のリンクをスマートフォンのブラウザでタップすると、直接最新のAPKファイルをダウンロードしてインストールできます：

👉 **[PDFStudio-latest-arm64.apk をダウンロード (約43MB)](https://github.com/g0083/DarkModePDF/raw/main/releases/PDFStudio-latest-arm64.apk)**

> [!NOTE]
> - 対応端末: Android 7.0 (API 24) 以上（Pixel, Galaxy, Xperia, AQUOS, Xiaomi, OPPO等の現代のAndroid端末全般・arm64-v8a対応）
> - 初回インストール時は「提供元不明のアプリのインストールを許可」を有効にしてください。

---

## ✨ 主な機能

- 🌙 **スマートダークモード変換**:
  - 画像や図形の色を保持したまま、白背景を黒に、黒文字を白に美しく反転。
  - 標準モード（すべて反転）、ラスタライズモードも選択可能。
  - リアルタイムプレビュー対応。
- ✂️ **ページ抽出（Split）**:
  - PDF全ページのプレビューを見ながら、タップで抽出したいページを視覚的にチェック選択。
  - すべて選択 / 選択解除のクイック操作。
- 📑 **PDF結合（Merge）**:
  - 複数のPDFを追加し、▲ ▼ ボタンで並び替えながら1つのPDFに統合。
- 🔄 **ページ回転（Rotate）**:
  - プレビューを見ながら90度単位で向きを回転。
- 🔓 **パスワード解除（Unlock）**:
  - パスワード保護されたPDFのセキュリティロックを解除。
- 🔒 **パスワード保護（Protect）**:
  - パスワードを設定して暗号化保存。
- 🕒 **変換履歴 & 共有**:
  - 変換済みファイルを履歴からワンタップで保存・共有。

---

## 🛠 技術スタック

- **React Native / Expo** (Expo Router, expo-file-system, expo-document-picker)
- **TypeScript**
- **pdf-lib** / **pako** (ローカルでのPDF解析・圧縮解除・再構築)
- **react-native-pdf** (リアルタイムプレビュー)
- **react-native-pdf-thumbnail** (サムネイル生成)
