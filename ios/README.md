# 関原賢樹　集計システム（iOSネイティブアプリ）

SwiftUI（iOS 17以降）で構築されたネイティブiOSアプリです。Web版のREST API（`/api/*`）に直接接続し、管理者向けの集計・QR照合・設定、および回答者向けのフォーム送信・電子署名・PDF直接署名に対応しています。

## 主な機能

- **管理者ログイン・初期設定**: Keychainにセッショントークンを安全に保存し、`Bearer` 認証でAPIへ接続
- **フォーム一覧**: ステータス別フィルタ、検索、公開URLコピー、ステータス変更、削除
- **集計・個別回答・出力**: Swift Chartsによる日別推移・選択肢・評価グラフ、署名画像・署名済みPDFプレビュー、CSV/Excelダウンロードと共有（QuickLook / ShareSheet）
- **QR照合・真贋確認**: AVFoundationカメラ読み取り、写真ライブラリ（Vision）、PDF内QRコード解析、手入力照合
- **回答フォーム**: セクション分岐、全質問形式、チャンク分割ファイルアップロード、手書き／テキスト電子サイン、PDF直接署名（指定枠・自由配置）
- **設定**: アカウント表示名変更、電子印鑑・発行者サイン・発行者情報の編集、接続先サーバーURL変更、ログアウト

## ビルド・実機インストール手順（macOS / Xcode）

> 注意: Linux環境ではXcodeビルド・署名を行えないため、macOS上で以下を実行してください。

### 方法1: XcodeGenを使う（推奨）

```bash
cd ios
brew install xcodegen   # 未インストールの場合
xcodegen generate
open SekiharaSurveyApp.xcodeproj
```

### 方法2: Xcodeで手動作成する場合

1. Xcode で **File > New > Project > iOS > App** を作成（Interface: `SwiftUI`, Language: `Swift`, Bundle ID: `jp.sekihara.survey`）。
2. `ios/SekiharaSurveyApp/` 配下のフォルダ・Swiftファイル・`Assets.xcassets`・`Info.plist` をプロジェクトへ追加。
3. **Signing & Capabilities** でご自身の Apple Developer Team を選択。
4. Deployment Target を **iOS 17.0** に設定し、実機またはシミュレータで **Run**。

## 初期設定

- 初回起動時のデフォルト接続先は `https://ais-pre-lh7twbzljjxpjkazipgfzb-121454634921.asia-northeast1.run.app` です。
- ログイン画面の「接続先サーバー設定」またはログイン後の「設定」タブから任意のサーバーURLへ変更できます。
- カメラQRスキャン・写真読み取りを使う際は、iOSの権限ダイアログを許可してください（シミュレータでは画像／PDF読み取りまたは手動入力で動作確認できます）。
