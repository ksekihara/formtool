# GitHub 連携・Vercel / Cloudflare フルスタック公開手順

本プロジェクトは **Vercel（静的 SPA + Node.js サーバーレス API + PostgreSQL / Turso）** と **Cloudflare（Workers Static Assets + Worker API + D1）** のどちらでも、フロントエンド（`/admin`, `/s/:slug`）とバックエンド（`/api/*`）を一括で動かせるように構成されています。

> ※ メール通知や共有機能で生成される URL（共同編集リンク・回答用URL・集計URL）は、固定ドメインではなく **実際にアクセスしているページのドメイン（`Origin` / `Host`）** に自動で追従します。

---

## 0. GitHub リポジトリへプッシュする

AI Studio のプレビュー環境には Git リモートが無いため、エクスポートしたプロジェクトフォルダから GitHub へプッシュします。

```bash
git init
git add .
git commit -m "Deploy KikuForm fullstack app"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

---

## 1. Vercel でフロント・バック一括デプロイする場合

`vercel.json` により、**1 つのプロジェクト**としてフロントエンド（`dist/`）とバックエンド（`/api/index.ts` → `server/app.ts`）の両方が同時にデプロイされます。

### 1-1. 永続データベースを用意（必須）
Vercel サーバーレス環境はローカルファイル（SQLite）を永続保持できないため、以下のいずれかを作成します。
- **PostgreSQL を使う場合（推奨）**: Vercel Storage の **Neon / Supabase / Vercel Postgres** を作成し、接続 URL（`POSTGRES_URL` または `DATABASE_URL`）を取得
- **Turso（libSQL）を使う場合**: `TURSO_DATABASE_URL` と `TURSO_AUTH_TOKEN` を取得

※ テーブル（`surveys`, `responses`, `admin_config`, `admin_users`, `survey_collaborators`）は初回 API リクエスト時に自動作成されます。

### 1-2. Vercel 側の設定（Settings → Environment Variables & Build）
1. Vercel ダッシュボードで **Add New → Project** から GitHub リポジトリを選択
2. **Framework Preset** は `Vite`（`Build Command`: `npm run build`、`Output Directory`: `dist`）
   - `vercel.json` の `rewrites` により `/api/*` は `api/index.ts`、それ以外（`/admin`, `/s/*` 等）は `/index.html` へ自動ルーティングされます（`/admin` で 404 が出ない構成）
3. **Environment Variables** に以下を設定:
   - `POSTGRES_URL`（または `DATABASE_URL`、Turso の場合は `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`）
   - `SESSION_SECRET`: 32文字以上のランダム文字列（`openssl rand -hex 32`）
   - `ADMIN_PASSCODE`: 初期オーナー（`sekihara@sekihara-k.jp`）の初期パスワード
   - `SMTP_ENCRYPTION_KEY`: 任意（未設定時は `SESSION_SECRET` を利用）
4. **Deploy** を実行（以後は `git push` で自動更新されます）。

> **注意（Vercel での制限）**: Vercel のサーバーレス関数は常駐 WebSocket サーバーを保持できないため、リアルタイム同時編集の「カーソル/即時プッシュ同期」はオフラインになり、保存・オートセーブ・共有・メール通知など REST API 機能はすべて正常に動作します。

---

## 2. Cloudflare でフロント・バック一括デプロイする場合（Workers + Static Assets + D1）

Cloudflare では **Cloudflare Pages（静的のみ）ではなく Cloudflare Workers（Static Assets 機能付き）** としてデプロイすることで、フロント（`dist/`）とバックエンド（`cloudflare/worker.ts` + D1）が同一ドメインで一括稼働します。

### 2-1. D1 データベース作成と `wrangler.toml` 更新
```bash
npx wrangler login
npx wrangler d1 create kikuform-db
```
表示された `database_id` を `wrangler.toml` の `database_id = "..."` に貼り付けてコミットします。

### 2-2. スキーマ適用とシークレット登録
```bash
# D1 テーブルを作成
npx wrangler d1 execute kikuform-db --remote --file=./schema.sql

# 本番シークレットを登録（対話形式で値を入力）
npx wrangler secret put ADMIN_PASSCODE
npx wrangler secret put SESSION_SECRET
```

### 2-3. デプロイ実行（手動または GitHub Actions / Cloudflare Workers Builds）
- **コマンドで一括デプロイ**:
  ```bash
  npm run build
  npx wrangler deploy
  ```
  `wrangler.toml` の `[build]` と `[assets]`（`not_found_handling = "single-page-application"`, `run_worker_first = ["/api/*"]`）により、`dist/` のフロントエンドと `cloudflare/worker.ts` のバックエンドが同時に公開され、`/admin` への直接アクセスも `/index.html` にフォールバックされます。
- **GitHub Actions 自動デプロイ**:
  GitHub の **Settings → Secrets and variables → Actions** に `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を登録すると、`.github/workflows/deploy.yml` が `main` プッシュ時にビルド・D1 マイグレーション・Workers 公開を自動実行します。
- **Cloudflare ダッシュボードから Git 連携する場合**:
  **Workers & Pages → Create → Workers（Import a repository）** を選び、Build command に `npm run build`、Deploy command に `npx wrangler deploy` を指定してください（Static-only Pages として作成すると `/api/*` バックエンドが動かないためご注意ください）。

---

## 3. 常駐 Node.js サーバーでリアルタイム WebSocket 同時編集も含めて動かす場合

Render / Railway / Fly.io / VPS などの常駐 Node.js 環境では、以下でフロント・バック・WebSocket 同時編集すべてが稼働します。

```bash
npm ci
npm run build
npm start
```

---

## 4. 公開後の確認 URL
- **管理画面**: `https://<あなたのドメイン>/admin`
  - 初期オーナー: `sekihara@sekihara-k.jp` / `ADMIN_PASSCODE` の値（未設定時は初回設定フォームから登録）
- **回答パーマリンク**: `https://<あなたのドメイン>/s/<slug>`
